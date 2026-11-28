// POST { idToken, mode: "inbox" } -> { ok, calls: [callRow…] }
// POST { idToken, mode: "call", callId, afterCandidateSeq,
//        listenForCaller } -> { ok, call: callRow|null,
//        candidates: [candidate…], maxSeq }
//
// Failover stage 4: the signaling read arm.
//  - inbox: the callee's currently-ringing plane calls — the
//    listener service's wakeup poll and the in-app incoming-call
//    merge source. Server pre-filters to the last 5 minutes; the
//    client applies the exact actionable rule the Firestore path
//    uses (isActionableIncomingCall, 90 s window) so both planes
//    judge ringing identically.
//  - call: one call's row plus the remote side's ICE candidates
//    after the caller's seq cursor — the poll behind
//    observeCall / observeRemoteIceCandidates for plane calls.
// Participant checks: inbox rows are the caller's own by
// construction; the call mode requires participation.

import {
  jsonError,
  jsonOk,
  readJsonBody,
  serviceClient,
  verifyFirebaseIdToken,
} from "../_shared/phone.ts";
import { bumpPlaneStats, isValidId } from "../_shared/msg.ts";

const INBOX_PREFILTER_MS = 300_000;
const MAX_CANDIDATES = 200;

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function callRow(row: Record<string, unknown>) {
  return {
    callId: String(row.call_id || ""),
    callerId: String(row.caller_id || ""),
    callerName: String(row.caller_name || ""),
    callerAvatarUrl: String(row.caller_avatar_url || ""),
    callerVerified: row.caller_verified === true,
    calleeId: String(row.callee_id || ""),
    calleeName: String(row.callee_name || ""),
    calleeAvatarUrl: String(row.callee_avatar_url || ""),
    calleeVerified: row.callee_verified === true,
    isVideo: row.is_video === true,
    status: String(row.status || "ENDED"),
    calleeRingingAck: row.callee_ringing_ack === true,
    ringingAtMs: num(row.ringing_at_ms),
    offerSdp: String(row.offer_sdp || ""),
    answerSdp: String(row.answer_sdp || ""),
    iceRestartGeneration: num(row.ice_restart_generation),
    iceRestartRequestedAtMs: num(row.ice_restart_requested_at_ms),
    startedAtMs: num(row.started_at_ms),
    endedAtMs: num(row.ended_at_ms),
    durationSeconds: num(row.duration_seconds),
  };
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

  const supabase = serviceClient();
  const mode = String(body.mode || "");

  if (mode === "inbox") {
    const { data, error } = await supabase
      .from("call_signals")
      .select("*")
      .eq("callee_id", uid)
      .in("status", ["CONNECTING", "RINGING"])
      .gte("started_at_ms", Date.now() - INBOX_PREFILTER_MS)
      .order("started_at_ms", { ascending: false })
      .limit(10);
    if (error) {
      return jsonError(500, "store_unavailable", "Call store unavailable");
    }
    await bumpPlaneStats(supabase, "call-poll");
    return jsonOk({
      calls: (data ?? []).map((r) => callRow(r as Record<string, unknown>)),
    });
  }

  if (mode === "call") {
    const callId = String(body.callId || "");
    if (!isValidId(callId)) {
      return jsonError(400, "invalid_call", "callId invalid");
    }
    const { data: call, error: loadError } = await supabase
      .from("call_signals")
      .select("*")
      .eq("call_id", callId)
      .maybeSingle();
    if (loadError) {
      return jsonError(500, "store_unavailable", "Call store unavailable");
    }
    if (!call) return jsonOk({ call: null, candidates: [], maxSeq: 0 });
    if (String(call.caller_id) !== uid && String(call.callee_id) !== uid) {
      return jsonError(403, "not_a_participant", "Not a call participant");
    }
    const afterSeq = num(body.afterCandidateSeq);
    const listenForCaller = body.listenForCaller === true;
    const { data: cands, error: candError } = await supabase
      .from("call_candidates")
      .select("*")
      .eq("call_id", callId)
      .eq("from_caller", listenForCaller)
      .gt("seq", afterSeq)
      .order("seq", { ascending: true })
      .limit(MAX_CANDIDATES);
    if (candError) {
      return jsonError(500, "store_unavailable", "Call store unavailable");
    }
    const candidates = (cands ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        seq: num(row.seq),
        sdpMid: String(row.sdp_mid || ""),
        sdpMLineIndex: num(row.sdp_mline_index),
        candidate: String(row.candidate || ""),
      };
    });
    await bumpPlaneStats(supabase, "call-poll");
    return jsonOk({
      call: callRow(call as Record<string, unknown>),
      candidates,
      maxSeq: candidates.length > 0
        ? candidates[candidates.length - 1].seq
        : afterSeq,
    });
  }

  return jsonError(400, "invalid_mode", "mode must be inbox or call");
});
