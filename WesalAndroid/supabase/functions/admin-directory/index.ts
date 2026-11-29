// POST { idToken, action: "stats" }
//   -> { ok, stats: { totalAccounts, onlineNowCount, offlineCount,
//        newTodayCount, newTwoDaysCount, newWeekCount, newMonthCount,
//        activeTodayCount, activeWeekCount, activeMonthCount,
//        verifiedCount, generatedAtMs } }
// POST { idToken, action: "users", limit?, offset?, query? }
//   -> { ok, rows: [adminUserRow…], total }
//
// Round 32: the admin panel's outage mirror. On a Firestore
// quota-dead morning the admin panel used to render every statistic
// as 0 and every account list as empty — fabricated zeros, because
// the panel reads Firestore only. This function serves the SAME
// numbers from the Supabase directory mirror (profile_mirrors +
// presence_state) so the panel can fall back to real data while
// Firestore is unreachable.
//
// Access is ADMIN-ONLY, enforced HERE, server-side: the caller's
// verified Firebase uid must be one of the two admin accounts
// (numeric IDs 10001 / 10002). Everyone else gets 403 — the client
// gate is a convenience, never the authority.
//
// Honesty rules baked into the numbers:
//  - The mirror only contains accounts whose clients have published
//    a profile mirror (r25+); totals are "accounts in the mirror",
//    NOT the Firestore registry total. Firestore stays the registry
//    of record; the client labels mirror-sourced numbers as such.
//  - Ban / deleted / hidden-from-search counts are NOT served: the
//    mirror deliberately carries no ban or moderation fields
//    (FAILOVER_DESIGN.md §3.4 — gate fields never enter the mirror).
//    The client marks those statistics unavailable in mirror mode
//    instead of showing a fabricated 0.
//  - "Registered" windows read the mirror's created_at_ms column
//    (r32, additive): the account's Firestore createdAt, published
//    by the owner's own client. Rows published before r32 carry 0
//    and are excluded from every window, exactly like the Firestore
//    path excludes docs with createdAt = 0.
//  - "Online now" mirrors the app's read-side rule
//    (PresenceWriteGate.isWithinFreshnessWindow): is_online = true
//    AND a heartbeat inside max(PRESENCE_ONLINE_TTL_MS = 75s,
//    FRESHNESS_WINDOW_MS = 360s) = 360s. Rows whose heartbeat was
//    never stamped (heartbeat_ms = 0) do NOT count — presence-set
//    stamps the heartbeat on every online write, so a 0 here means
//    the row was never really online on the plane.
//  - "Active" windows read presence_state.last_seen_ms (the plane
//    copy of the Firestore lastSeen the panel counts today).
//  - NO phone numbers, phone hashes, or any field the admin UI does
//    not already show admins from Firestore are ever returned.

import {
  jsonError,
  jsonOk,
  readJsonBody,
  serviceClient,
  verifyFirebaseIdToken,
} from "../_shared/phone.ts";
import { bumpPlaneStats } from "../_shared/msg.ts";

// The two admin Firebase uids (numeric IDs 10001 and 10002).
const ADMIN_UIDS = new Set([
  "fxKvKnbnksPqZyO7rQjTzxIKzzP2", // 10001 — owner / WESALadmin
  "D6Z812za9ZNUW0kAt7SaFD3a9UN2", // 10002 — secondary admin
]);

const DAY_MS = 24 * 60 * 60 * 1000;
// PresenceWriteGate read-side freshness: max(75_000, 300_000 + 60_000).
const ONLINE_FRESHNESS_MS = 360_000;

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 50;

function tsMs(value: unknown): number {
  if (typeof value !== "string") return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

// deno-lint-ignore no-explicit-any
type Query = any;

async function countOf(query: Query): Promise<number | null> {
  const { count, error } = await query;
  if (error) return null;
  return typeof count === "number" ? count : 0;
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
  if (!ADMIN_UIDS.has(uid)) {
    return jsonError(403, "forbidden", "Admin accounts only");
  }

  const supabase = serviceClient();
  const action = String(body.action || "");
  const now = Date.now();

  if (action === "stats") {
    const mirrors = () =>
      supabase.from("profile_mirrors").select("*", { count: "exact", head: true });
    const presence = () =>
      supabase.from("presence_state").select("*", { count: "exact", head: true });

    const total = await countOf(mirrors());
    const verified = await countOf(mirrors().eq("is_verified", true));
    const newToday = await countOf(
      mirrors().gt("created_at_ms", 0).gte("created_at_ms", now - DAY_MS),
    );
    const newTwoDays = await countOf(
      mirrors().gt("created_at_ms", 0).gte("created_at_ms", now - 2 * DAY_MS),
    );
    const newWeek = await countOf(
      mirrors().gt("created_at_ms", 0).gte("created_at_ms", now - 7 * DAY_MS),
    );
    const newMonth = await countOf(
      mirrors().gt("created_at_ms", 0).gte("created_at_ms", now - 30 * DAY_MS),
    );
    const online = await countOf(
      presence()
        .eq("is_online", true)
        .gt("heartbeat_ms", 0)
        .gte("heartbeat_ms", now - ONLINE_FRESHNESS_MS),
    );
    const activeToday = await countOf(
      presence().gt("last_seen_ms", 0).gte("last_seen_ms", now - DAY_MS),
    );
    const activeWeek = await countOf(
      presence().gt("last_seen_ms", 0).gte("last_seen_ms", now - 7 * DAY_MS),
    );
    const activeMonth = await countOf(
      presence().gt("last_seen_ms", 0).gte("last_seen_ms", now - 30 * DAY_MS),
    );

    const counts = [
      total, verified, newToday, newTwoDays, newWeek, newMonth,
      online, activeToday, activeWeek, activeMonth,
    ];
    if (counts.some((c) => c === null)) {
      return jsonError(500, "store_unavailable", "Directory store unavailable");
    }
    const totalN = total ?? 0;
    const onlineN = online ?? 0;

    await bumpPlaneStats(supabase, "admin-directory");
    return jsonOk({
      stats: {
        totalAccounts: totalN,
        onlineNowCount: onlineN,
        offlineCount: Math.max(0, totalN - onlineN),
        newTodayCount: newToday ?? 0,
        newTwoDaysCount: newTwoDays ?? 0,
        newWeekCount: newWeek ?? 0,
        newMonthCount: newMonth ?? 0,
        activeTodayCount: activeToday ?? 0,
        activeWeekCount: activeWeek ?? 0,
        activeMonthCount: activeMonth ?? 0,
        verifiedCount: verified ?? 0,
        generatedAtMs: now,
      },
    });
  }

  if (action === "users") {
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, Math.floor(num(body.limit)) || DEFAULT_LIMIT),
    );
    const offset = Math.max(0, Math.floor(num(body.offset)));
    const query = String(body.query || "").trim().slice(0, 80);

    const applySearch = (q: Query): Query => {
      if (!query) return q;
      if (/^\d+$/.test(query)) return q.eq("numeric_id", query);
      const safe = query.replace(/[%_\\]/g, " ").trim();
      if (!safe) return q;
      return q.or(
        `display_name.ilike.%${safe}%,public_id.ilike.%${safe}%`,
      );
    };

    const total = await countOf(
      applySearch(
        supabase.from("profile_mirrors").select("*", { count: "exact", head: true }),
      ),
    );
    if (total === null) {
      return jsonError(500, "store_unavailable", "Directory store unavailable");
    }

    const { data, error } = await applySearch(
      supabase.from("profile_mirrors").select("*"),
    )
      .order("created_at_ms", { ascending: false })
      .order("updated_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) {
      return jsonError(500, "store_unavailable", "Directory store unavailable");
    }

    const page = (data ?? []) as Record<string, unknown>[];
    const uids = page.map((r) => String(r.firebase_uid || "")).filter(Boolean);

    // Presence for just this page, merged in — same visibility the
    // Firestore list gives the panel today (online flag + last seen).
    const presenceByUid = new Map<string, Record<string, unknown>>();
    if (uids.length > 0) {
      const { data: pData, error: pError } = await supabase
        .from("presence_state")
        .select("*")
        .in("firebase_uid", uids);
      if (pError) {
        return jsonError(500, "store_unavailable", "Presence store unavailable");
      }
      for (const r of (pData ?? []) as Record<string, unknown>[]) {
        presenceByUid.set(String(r.firebase_uid || ""), r);
      }
    }

    const rows = page.map((row) => {
      const rowUid = String(row.firebase_uid || "");
      const p = presenceByUid.get(rowUid);
      const heartbeatMs = p && typeof p.heartbeat_ms === "number"
        ? p.heartbeat_ms
        : 0;
      const rawOnline = p?.is_online === true && heartbeatMs > 0 &&
        now - heartbeatMs <= ONLINE_FRESHNESS_MS;
      // The owner's own presence-privacy choices ride the mirror
      // (online_hidden / last_seen_hidden) exactly as the profile
      // paths honour them: a hidden online state renders offline,
      // a hidden last-seen renders as 0.
      const onlineHidden = row.online_hidden === true;
      const lastSeenHidden = row.last_seen_hidden === true;
      return {
        uid: rowUid,
        displayName: String(row.display_name || ""),
        photoUrl: String(row.photo_url || ""),
        coverUrl: String(row.cover_url || ""),
        publicId: String(row.public_id || ""),
        numericId: String(row.numeric_id || ""),
        bio: String(row.bio || ""),
        isVerified: row.is_verified === true,
        verificationType: String(row.verification_type || "BLUE"),
        verificationGlowColor: String(row.verification_glow_color || ""),
        verificationGlowEnabled: row.verification_glow_enabled !== false,
        verificationGlowIntensity:
          typeof row.verification_glow_intensity === "number"
            ? row.verification_glow_intensity
            : 0.7,
        frameId: String(row.frame_id || ""),
        frameExpiresAt:
          typeof row.frame_expires_at === "number" ? row.frame_expires_at : 0,
        iconId: String(row.icon_id || ""),
        iconUrl: String(row.icon_url || ""),
        neonColor: String(row.neon_color || ""),
        neonEnabled: row.neon_enabled === true,
        neonGlowIntensity: typeof row.neon_glow_intensity === "number"
          ? row.neon_glow_intensity
          : 0.7,
        nameplateColor: String(row.nameplate_color || ""),
        photoUserFramed: row.photo_user_framed === true,
        photoRemovedBg: row.photo_removed_bg === true,
        createdAtMs: typeof row.created_at_ms === "number"
          ? row.created_at_ms
          : 0,
        isOnline: onlineHidden ? false : rawOnline,
        lastSeenMs: lastSeenHidden
          ? 0
          : (p && typeof p.last_seen_ms === "number" ? p.last_seen_ms : 0),
        heartbeatMs,
        updatedAtMs: tsMs(row.updated_at),
      };
    });

    await bumpPlaneStats(supabase, "admin-directory");
    return jsonOk({ rows, total });
  }

  return jsonError(400, "invalid_action", "action must be stats or users");
});
