// POST { idToken, uids: […] } -> { ok, rows: [presenceRow…] }
//
// Failover stage 3A: batched presence reads. Presence is directory
// data with the same visibility as Firestore user docs today; any
// signed-in user may read it. The owner's own privacy choices are
// NOT filtered here — they are carried by the profile mirror's
// online_hidden / last_seen_hidden flags and applied by the client's
// merge (MirrorMergeLogic), exactly as the Firestore read paths
// apply privacySettings today.

import {
  jsonError,
  jsonOk,
  readJsonBody,
  serviceClient,
  verifyFirebaseIdToken,
} from "../_shared/phone.ts";
import { bumpPlaneStats, isValidId } from "../_shared/msg.ts";

const MAX_UIDS = 200;

function tsMs(value: unknown): number {
  if (typeof value !== "string") return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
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

  const rawUids = Array.isArray(body.uids) ? body.uids : [];
  const uids = rawUids.filter((u) => isValidId(u)).slice(0, MAX_UIDS);
  if (uids.length === 0) return jsonOk({ rows: [] });

  const supabase = serviceClient();
  const { data, error } = await supabase
    .from("presence_state")
    .select("*")
    .in("firebase_uid", uids);
  if (error) {
    return jsonError(500, "store_unavailable", "Presence store unavailable");
  }

  const rows = (data ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      uid: String(row.firebase_uid || ""),
      isOnline: row.is_online === true,
      lastSeenMs: typeof row.last_seen_ms === "number" ? row.last_seen_ms : 0,
      heartbeatMs: typeof row.heartbeat_ms === "number"
        ? row.heartbeat_ms
        : 0,
      activityType: String(row.activity_type || ""),
      activityChatId: String(row.activity_chat_id || ""),
      updatedAtMs: tsMs(row.updated_at),
    };
  });

  await bumpPlaneStats(supabase, "presence-get");
  return jsonOk({ rows });
});
