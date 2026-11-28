// POST { idToken, callId, op, … } -> { ok, … }
//
// Failover stage 4: every signaling mutation for a plane-homed call
// except candidate appends (call-candidates). The caller must be one
// of the call's two participants; role-restricted ops mirror the
// Firestore path's transaction guards one-for-one:
//   ackRing       callee only; CONNECTING -> RINGING + ack stamp
//                 (CallRepositoryImpl.acknowledgeIncomingRing).
//   answer        callee only; stores the answer, status -> ACTIVE
//                 (submitAnswer).
//   restartOffer  caller only; atomic guarded transition via
//                 rpc_call_restart_offer (submitRestartOffer).
//   requestRestart participant; stamps ice_restart_requested_at_ms
//                 (requestIceRestart).
//   status        participant; ACTIVE/ENDED/REJECTED/MISSED writes
//                 (updateCallStatus) — terminal stamps clear the SDP
//                 blobs and delete the call's candidates, mirroring
//                 the Firestore cleanup.

import {
  jsonError,
  jsonOk,
  readJsonBody,
  serviceClient,
  verifyFirebaseIdToken,
} from "../_shared/phone.ts";
import { bumpPlaneStats, isValidId } from "../_shared/msg.ts";

const MAX_SDP_CHARS = 200_000;
const TERMINAL = ["ENDED", "REJECTED", "MISSED"];

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return jsonError(405, "method_not_allowed", "POST only");
  }
  const body = await readJsonBody(req);
  if (!body) return jsonError(400, "invalid_body", "JSON body required");

  const uid = await verifyFirebaseIdToken(String(body.idToken || ""));
  if (!uid) {
    return jsonError(
      401,
      "unauthenticated",
      "Firebase ID token missing or invalid",
    );
  }

  const callId = String(body.callId || "");
  const op = String(body.op || "");
  if (!isValidId(callId)) {
    return jsonError(400, "invalid_call", "callId invalid");
  }

  const supabase = serviceClient();
  const { data: call, error: loadError } = await supabase
    .from("call_signals")
    .select("*")
    .eq("call_id", callId)
    .maybeSingle();
  if (loadError) {
    return jsonError(500, "store_unavailable", "Call store unavailable");
  }
  if (!call) return jsonError(404, "call_not_found", "No such call");

  const isCaller = String(call.caller_id) === uid;
  const isCallee = String(call.callee_id) === uid;
  if (!isCaller && !isCallee) {
    return jsonError(403, "not_a_participant", "Not a call participant");
  }
  const status = String(call.status || "");
  const nowIso = new Date().toISOString();

  async function update(patch: Record<string, unknown>) {
    const { error } = await supabase
      .from("call_signals")
      .update({ ...patch, updated_at: nowIso })
      .eq("call_id", callId);
    if (error) {
      return jsonError(500, "store_unavailable", "Call store unavailable");
    }
    return null;
  }

  switch (op) {
    case "ackRing": {
      if (!isCallee) {
        return jsonError(403, "not_a_participant", "Only the callee acks");
      }
      if (status !== "CONNECTING") return jsonOk({ applied: false });
      const failed = await update({
        status: "RINGING",
        callee_ringing_ack: true,
        ringing_at_ms: num(body.ringingAtMs) || Date.now(),
      });
      if (failed) return failed;
      break;
    }
    case "answer": {
      if (!isCallee) {
        return jsonError(403, "not_a_participant", "Only the callee answers");
      }
      const answerSdp = str(body.answerSdp, MAX_SDP_CHARS);
      if (!answerSdp) {
        return jsonError(400, "invalid_call", "answerSdp required");
      }
      if (TERMINAL.includes(status)) {
        return jsonError(409, "call_ended", "Call already finished");
      }
      const failed = await update({
        answer_sdp: answerSdp,
        status: "ACTIVE",
      });
      if (failed) return failed;
      break;
    }
    case "restartOffer": {
      if (!isCaller) {
        return jsonError(403, "not_a_participant", "Only the caller re-offers");
      }
      const offerSdp = str(body.offerSdp, MAX_SDP_CHARS);
      if (!offerSdp) {
        return jsonError(400, "invalid_call", "offerSdp required");
      }
      const { data: gen, error: rpcError } = await supabase.rpc(
        "rpc_call_restart_offer",
        { p_call_id: callId, p_caller: uid, p_offer: offerSdp },
      );
      if (rpcError) {
        return jsonError(500, "store_unavailable", "Call store unavailable");
      }
      if (typeof gen !== "number" || gen < 0) {
        return jsonError(409, "call_not_restartable", "Call cannot restart");
      }
      await bumpPlaneStats(supabase, "call-update");
      return jsonOk({ generation: gen });
    }
    case "requestRestart": {
      if (TERMINAL.includes(status)) return jsonOk({ applied: false });
      const failed = await update({
        ice_restart_requested_at_ms: num(body.requestedAtMs) || Date.now(),
      });
      if (failed) return failed;
      break;
    }
    case "status": {
      const next = String(body.status || "");
      if (!["ACTIVE", ...TERMINAL].includes(next)) {
        return jsonError(400, "invalid_status", "status not writable here");
      }
      const patch: Record<string, unknown> = {
        status: next,
        duration_seconds: num(body.durationSeconds),
      };
      if (TERMINAL.includes(next)) {
        patch.ended_at_ms = Date.now();
        // Signaling blobs are consumed only while the call is live —
        // the Firestore path clears them in the same terminal write.
        patch.offer_sdp = "";
        patch.answer_sdp = "";
      }
      const failed = await update(patch);
      if (failed) return failed;
      if (TERMINAL.includes(next)) {
        await supabase
          .from("call_candidates")
          .delete()
          .eq("call_id", callId);
      }
      break;
    }
    default:
      return jsonError(400, "invalid_op", "unknown op");
  }

  await bumpPlaneStats(supabase, "call-update");
  return jsonOk({ applied: true });
});
