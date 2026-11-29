// POST { idToken, op: "upsert", profile: {…} }
//   -> { ok }
// POST { idToken, op: "get", uids: […] }
//   -> { ok, rows: [mirrorRow…] }
//
// Failover stage 3A (FAILOVER_DESIGN.md §3.4/§7): the profile mirror.
// profile_mirrors began as the cold-login bootstrap mirror
// (completeness + gate fields only); stage 3A adds the DISPLAY
// columns so profiles can render while Firestore reads are
// quota-dead. Upserts are SELF-only (the row key is the verified
// caller uid — a client can only ever mirror itself, the design's
// scope discipline). Reads: any signed-in user may read peers'
// display columns (the same visibility Firestore user docs have
// today), but phone_hash and profile_completed are returned ONLY to
// the row's owner — the hash is a gate field, not display data.

import {
  jsonError,
  jsonOk,
  readJsonBody,
  serviceClient,
  verifyFirebaseIdToken,
} from "../_shared/phone.ts";
import { bumpPlaneStats, isValidId } from "../_shared/msg.ts";

const MAX_GET_UIDS = 100;
const MAX_TEXT = 2_000;
// PREPARED in r30, NOT YET DEPLOYED (ships with the next function
// deploy): media fields (photo/cover/icon) get a payload-sized cap.
// The 2,000-char text cap truncates legacy inline `data:image/...`
// photo payloads (pre-round-4 profiles; those strings run to
// hundreds of thousands of chars) into corrupt half-strings no
// renderer can decode. The profile_mirrors columns are `text`
// (uncapped), so this constant is the only gate. Until this deploys,
// the client withholds over-cap media from the mirror entirely
// (MirrorPublishLogic) — rows stay renderable-or-blank, never
// corrupt.
const MAX_MEDIA_TEXT = 500_000;

function str(value: unknown, max = MAX_TEXT): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function bool(value: unknown): boolean {
  return value === true;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function tsMs(value: unknown): number {
  if (typeof value !== "string") return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function displayRow(row: Record<string, unknown>) {
  return {
    uid: String(row.firebase_uid || ""),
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
    onlineHidden: row.online_hidden === true,
    lastSeenHidden: row.last_seen_hidden === true,
    // Round 32 (additive): the account's Firestore registration time,
    // published by the owner's own client; 0 on rows published before
    // r32. Consumed by the admin-directory stats; harmless to older
    // clients, which ignore unknown fields.
    createdAtMs: typeof row.created_at_ms === "number" ? row.created_at_ms : 0,
    updatedAtMs: tsMs(row.updated_at),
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
  const op = String(body.op || "");

  if (op === "upsert") {
    const profile = (body.profile ?? {}) as Record<string, unknown>;
    const phoneHash = str(profile.phoneHash, 64);
    // Round 32 (additive): registration time is write-stable — a
    // publish carrying 0 (a client whose Firestore doc read lacked
    // the field) must never erase a value an earlier publish stored,
    // so the stored value only ever moves UP to the max seen.
    let createdAtMs = num(profile.createdAtMs);
    if (createdAtMs > 0) {
      const { data: existing } = await supabase
        .from("profile_mirrors")
        .select("created_at_ms")
        .eq("firebase_uid", uid)
        .maybeSingle();
      const stored = existing && typeof existing.created_at_ms === "number"
        ? existing.created_at_ms
        : 0;
      if (stored > createdAtMs) createdAtMs = stored;
    } else {
      const { data: existing } = await supabase
        .from("profile_mirrors")
        .select("created_at_ms")
        .eq("firebase_uid", uid)
        .maybeSingle();
      createdAtMs = existing && typeof existing.created_at_ms === "number"
        ? existing.created_at_ms
        : 0;
    }
    const row: Record<string, unknown> = {
      firebase_uid: uid,
      profile_completed: bool(profile.profileCompleted),
      // The hash is self-asserted (it mirrors the caller's own
      // Firestore doc field); a malformed value is dropped, never
      // stored — the registry stays the verification authority.
      phone_hash: /^[0-9a-f]{64}$/.test(phoneHash) ? phoneHash : "",
      display_name: str(profile.displayName, 200),
      photo_url: str(profile.photoUrl, MAX_MEDIA_TEXT),
      cover_url: str(profile.coverUrl, MAX_MEDIA_TEXT),
      public_id: str(profile.publicId, 100),
      numeric_id: str(profile.numericId, 32),
      bio: str(profile.bio, 500),
      is_verified: bool(profile.isVerified),
      verification_type: str(profile.verificationType, 32) || "BLUE",
      verification_glow_color: str(profile.verificationGlowColor, 64),
      verification_glow_enabled: profile.verificationGlowEnabled !== false,
      verification_glow_intensity: num(profile.verificationGlowIntensity) ||
        0.7,
      frame_id: str(profile.frameId, 100),
      frame_expires_at: num(profile.frameExpiresAt),
      icon_id: str(profile.iconId, 100),
      icon_url: str(profile.iconUrl, MAX_MEDIA_TEXT),
      neon_color: str(profile.neonColor, 64),
      neon_enabled: bool(profile.neonEnabled),
      neon_glow_intensity: num(profile.neonGlowIntensity) || 0.7,
      nameplate_color: str(profile.nameplateColor, 64),
      photo_user_framed: bool(profile.photoUserFramed),
      photo_removed_bg: bool(profile.photoRemovedBg),
      online_hidden: bool(profile.onlineHidden),
      last_seen_hidden: bool(profile.lastSeenHidden),
      created_at_ms: createdAtMs,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase
      .from("profile_mirrors")
      .upsert(row, { onConflict: "firebase_uid" });
    if (error) {
      return jsonError(500, "store_unavailable", "Profile store unavailable");
    }
    await bumpPlaneStats(supabase, "profile-mirror");
    return jsonOk({});
  }

  if (op === "get") {
    const rawUids = Array.isArray(body.uids) ? body.uids : [];
    const uids = rawUids.filter((u) => isValidId(u)).slice(0, MAX_GET_UIDS);
    if (uids.length === 0) return jsonOk({ rows: [] });
    const { data, error } = await supabase
      .from("profile_mirrors")
      .select("*")
      .in("firebase_uid", uids);
    if (error) {
      return jsonError(500, "store_unavailable", "Profile store unavailable");
    }
    const rows = (data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      const base = displayRow(row);
      // Gate fields ride along ONLY on the caller's own row (the
      // §3.4 cold-login path); peers never receive them.
      if (String(row.firebase_uid || "") === uid) {
        return {
          ...base,
          profileCompleted: row.profile_completed === true,
          phoneHash: String(row.phone_hash || ""),
        };
      }
      return base;
    });
    await bumpPlaneStats(supabase, "profile-mirror");
    return jsonOk({ rows });
  }

  return jsonError(400, "invalid_op", "op must be upsert or get");
});
