// POST { idToken, isOnline, lastSeenMs, activityType, activityChatId }
//   -> { ok }
//
// Failover stage 3A: the presence write arm. The client's
// PresenceWriteGate already decides WHEN a presence write may happen
// (change-only + <=5 min heartbeat); this function is only the
// transport — one upsert of the caller's own presence_state row.
// heartbeat_ms tracks the last ONLINE heartbeat (the read side's
// freshness evidence); an offline stamp moves last_seen_ms but leaves
// the previous heartbeat in place, mirroring the Firestore doc
// semantics (lastHeartbeatAt is stamped 0 on exit there — readers key
// freshness on it only while isOnline, so both shapes agree).

import {
  jsonError,
  jsonOk,
  readJsonBody,
  serviceClient,
  verifyFirebaseIdToken,
} from "../_shared/phone.ts";
import { bumpPlaneStats } from "../_shared/msg.ts";

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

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

  const isOnline = body.isOnline === true;
  const lastSeenMs = num(body.lastSeenMs) || Date.now();
  // Activity fields follow the Firestore write's merge semantics:
  // an ABSENT activity field means "not stamped by this write" and
  // preserves the row's current activity; an explicit value
  // (including the offline "NONE" clearing stamp) replaces it.
  const hasActivity = typeof body.activityType === "string" ||
    typeof body.activityChatId === "string";

  const supabase = serviceClient();
  let heartbeatMs = isOnline ? lastSeenMs : 0;
  let activityType = str(body.activityType, 32);
  let activityChatId = str(body.activityChatId, 200);
  if (!isOnline || !hasActivity) {
    const { data } = await supabase
      .from("presence_state")
      .select("heartbeat_ms, activity_type, activity_chat_id")
      .eq("firebase_uid", uid)
      .maybeSingle();
    if (!isOnline) {
      heartbeatMs = typeof data?.heartbeat_ms === "number"
        ? data.heartbeat_ms
        : 0;
    }
    if (!hasActivity) {
      activityType = String(data?.activity_type || "");
      activityChatId = String(data?.activity_chat_id || "");
    }
  }

  const { error } = await supabase
    .from("presence_state")
    .upsert(
      {
        firebase_uid: uid,
        is_online: isOnline,
        last_seen_ms: lastSeenMs,
        heartbeat_ms: heartbeatMs,
        activity_type: activityType,
        activity_chat_id: activityChatId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "firebase_uid" },
    );
  if (error) {
    return jsonError(500, "store_unavailable", "Presence store unavailable");
  }

  await bumpPlaneStats(supabase, "presence-set");
  return jsonOk({});
});
