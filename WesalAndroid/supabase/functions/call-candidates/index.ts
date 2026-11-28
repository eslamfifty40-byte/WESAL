// POST { idToken, callId, candidates: [{ sdpMid, sdpMLineIndex,
//        candidate, fromCaller }] } -> { ok, inserted }
//
// Failover stage 4: batched ICE candidate appends for a plane-homed
// call. The client batches (the Firestore path writes per candidate;
// the plane protects the invocation budget instead). A sender may
// only append candidates for its OWN side of the call — the
// fromCaller flag must match the verified caller's role, so neither
// side can spoof the other's candidates.

import {
  jsonError,
  jsonOk,
  readJsonBody,
  serviceClient,
  verifyFirebaseIdToken,
} from "../_shared/phone.ts";
import { bumpPlaneStats, isValidId } from "../_shared/msg.ts";

const MAX_BATCH = 50;
const MAX_CANDIDATE_CHARS = 4_000;

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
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
  if (!isValidId(callId)) {
    return jsonError(400, "invalid_call", "callId invalid");
  }
  const raw = Array.isArray(body.candidates) ? body.candidates : [];
  if (raw.length === 0) return jsonOk({ inserted: 0 });

  const supabase = serviceClient();
  const { data: call, error: loadError } = await supabase
    .from("call_signals")
    .select("caller_id, callee_id, status")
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
  if (["ENDED", "REJECTED", "MISSED"].includes(String(call.status || ""))) {
    return jsonOk({ inserted: 0 });
  }

  const rows = raw.slice(0, MAX_BATCH).map((c) => {
    const cand = (c ?? {}) as Record<string, unknown>;
    return {
      call_id: callId,
      // The sender's role is authoritative — a client-supplied
      // fromCaller that disagrees is rewritten, never trusted.
      from_caller: isCaller,
      sdp_mid: str(cand.sdpMid, 64),
      sdp_mline_index: typeof cand.sdpMLineIndex === "number"
        ? Math.floor(cand.sdpMLineIndex)
        : 0,
      candidate: str(cand.candidate, MAX_CANDIDATE_CHARS),
    };
  }).filter((r) => r.candidate.length > 0);

  if (rows.length === 0) return jsonOk({ inserted: 0 });
  const { error } = await supabase.from("call_candidates").insert(rows);
  if (error) {
    return jsonError(500, "store_unavailable", "Call store unavailable");
  }

  await bumpPlaneStats(supabase, "call-candidates");
  return jsonOk({ inserted: rows.length });
});
