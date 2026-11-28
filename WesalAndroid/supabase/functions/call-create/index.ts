// POST { idToken, call: { callId, calleeId, callerName, …,
//        isVideo, offerSdp, startedAtMs } } -> { ok, callId, existed }
//
// Failover stage 4: creates the signaling row for a plane-homed
// call. The caller is ALWAYS the verified token uid (a client can
// never create a call in someone else's name); the row mirrors the
// Firestore calls/{callId} document field-for-field so the client
// mapper is a transliteration. Idempotent on call_id: a retry of a
// landed create returns existed=true; a call_id owned by someone
// else is a hard conflict.

import {
  jsonError,
  jsonOk,
  readJsonBody,
  serviceClient,
  verifyFirebaseIdToken,
} from "../_shared/phone.ts";
import { bumpPlaneStats, isValidId } from "../_shared/msg.ts";

const MAX_SDP_CHARS = 200_000;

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

  const call = (body.call ?? {}) as Record<string, unknown>;
  const callId = String(call.callId || "");
  const calleeId = String(call.calleeId || "");
  const offerSdp = str(call.offerSdp, MAX_SDP_CHARS);
  if (!isValidId(callId) || !isValidId(calleeId) || calleeId === uid) {
    return jsonError(400, "invalid_call", "callId/calleeId invalid");
  }
  if (offerSdp.length === 0) {
    return jsonError(400, "invalid_call", "offerSdp required");
  }

  const supabase = serviceClient();
  const row = {
    call_id: callId,
    caller_id: uid,
    callee_id: calleeId,
    caller_name: str(call.callerName, 200),
    caller_avatar_url: str(call.callerAvatarUrl, 2_000),
    caller_verified: call.callerVerified === true,
    callee_name: str(call.calleeName, 200),
    callee_avatar_url: str(call.calleeAvatarUrl, 2_000),
    callee_verified: call.calleeVerified === true,
    is_video: call.isVideo === true,
    status: "CONNECTING",
    offer_sdp: offerSdp,
    started_at_ms: num(call.startedAtMs) || Date.now(),
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase.from("call_signals").insert(row);
  if (error) {
    if ((error as { code?: string }).code === "23505") {
      const { data } = await supabase
        .from("call_signals")
        .select("caller_id")
        .eq("call_id", callId)
        .maybeSingle();
      if (data && String(data.caller_id) === uid) {
        return jsonOk({ callId, existed: true });
      }
      return jsonError(409, "call_id_taken", "call id owned by another call");
    }
    return jsonError(500, "store_unavailable", "Call store unavailable");
  }

  await bumpPlaneStats(supabase, "call-create");
  return jsonOk({ callId, existed: false });
});
