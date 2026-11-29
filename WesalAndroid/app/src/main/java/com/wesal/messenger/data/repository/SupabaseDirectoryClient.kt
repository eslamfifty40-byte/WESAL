package com.wesal.messenger.data.repository

import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.MirrorPublishLogic
import com.wesal.messenger.domain.model.PresenceRow
import com.wesal.messenger.domain.model.ProfileMirrorRow
import com.wesal.messenger.domain.model.WesalUser
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * HTTPS client for the stage-3A directory plane (`profile-mirror`,
 * `presence-set`, `presence-get`), over the shared
 * [SupabaseFunctionCaller] transport — the same §5.1 health contract
 * as the message plane. All failures surface as
 * [SupabasePlaneException]; callers (DirectoryMirrorSync, the read
 * paths) treat every failure as "the mirror cannot speak right now"
 * and fall back to Firestore / cache, never to an error surface.
 */
@Singleton
class SupabaseDirectoryClient @Inject constructor(
    private val caller: SupabaseFunctionCaller
) {

    /** Upserts the caller's OWN profile mirror (the function keys the row by the verified uid). */
    suspend fun upsertOwnMirror(user: WesalUser) {
        // The mirror is peer-readable display data, so the owner's
        // own avatar-privacy choice is baked in at write time (the
        // same rule the chat-preview path applies to the Firestore
        // doc): a hidden avatar never enters the mirror at all.
        val avatarHidden = user.privacySettings.hideAvatarPhoto ||
            user.privacySettings.profilePhotoVisibility ==
            com.wesal.messenger.domain.model.PrivacyVisibility.NOBODY
        // Round 30 (MirrorPublishLogic): media values the deployed
        // profile-mirror function would truncate into corrupt
        // payloads (legacy inline data: URIs over its 2,000-char text
        // cap) are published as "" — the mirror honestly has no photo
        // for this user — never as a broken half-string. Storage URLs
        // (every current avatar) pass through verbatim.
        val profile = JSONObject()
            .put("profileCompleted", user.profileCompleted)
            .put("phoneHash", user.phoneHash)
            .put("displayName", user.displayName)
            .put(
                "photoUrl",
                if (avatarHidden) "" else MirrorPublishLogic.mirrorSafeMediaUrl(user.photoUrl)
            )
            .put("coverUrl", MirrorPublishLogic.mirrorSafeMediaUrl(user.coverUrl))
            .put("publicId", user.publicId)
            .put("numericId", user.numericId)
            // Round 32 (additive): the account's registration time
            // from its Firestore doc, for the admin-directory stats.
            // The function treats it as write-stable (max wins), so
            // publishing 0 can never erase a stored value.
            .put("createdAtMs", user.createdAt)
            .put("bio", user.bio)
            .put("isVerified", user.isVerified)
            .put("verificationType", user.verificationType)
            .put("verificationGlowColor", user.verificationGlowColor)
            .put("verificationGlowEnabled", user.verificationGlowEnabled)
            .put("verificationGlowIntensity", user.verificationGlowIntensity.toDouble())
            .put("frameId", user.frameId)
            .put("frameExpiresAt", user.frameExpiresAt)
            // Round 34 (additive): the glow-blend key. The deployed
            // profile-mirror function ignores unknown fields until its
            // next server pass maps glow_blend — Firestore stays the
            // field's home meanwhile (see FIXLOG_R34).
            .put("glowBlend", user.glowBlend)
            .put("iconId", user.iconId)
            .put("iconUrl", MirrorPublishLogic.mirrorSafeMediaUrl(user.iconUrl))
            .put("neonColor", user.neonColor)
            .put("neonEnabled", user.neonEnabled)
            .put("neonGlowIntensity", user.neonGlowIntensity.toDouble())
            .put("nameplateColor", user.nameplateColor)
            .put("photoUserFramed", user.photoUserFramed)
            .put("photoRemovedBg", user.photoRemovedBg)
            .put(
                "onlineHidden",
                user.privacySettings.onlineVisibility ==
                    com.wesal.messenger.domain.model.PrivacyVisibility.NOBODY
            )
            .put(
                "lastSeenHidden",
                user.privacySettings.lastSeenVisibility ==
                    com.wesal.messenger.domain.model.PrivacyVisibility.NOBODY
            )
        val body = JSONObject()
            .put("op", "upsert")
            .put("profile", profile)
        caller.callFunction("profile-mirror", body, readTimeoutMs = 15_000,
            trafficClass = ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES)
    }

    /** Mirror rows for [uids] (≤100 server-side). Peers' rows carry no gate fields. */
    suspend fun fetchMirrors(uids: List<String>): List<ProfileMirrorRow> {
        if (uids.isEmpty()) return emptyList()
        val body = JSONObject()
            .put("op", "get")
            .put("uids", JSONArray(uids.distinct().take(100)))
        val json = caller.callFunction("profile-mirror", body, readTimeoutMs = 15_000,
            trafficClass = ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES)
        val rows = ArrayList<ProfileMirrorRow>()
        val arr = json.optJSONArray("rows") ?: return rows
        for (i in 0 until arr.length()) {
            val row = arr.optJSONObject(i) ?: continue
            rows += ProfileMirrorRow(
                uid = row.optString("uid"),
                displayName = row.optString("displayName"),
                photoUrl = row.optString("photoUrl"),
                coverUrl = row.optString("coverUrl"),
                publicId = row.optString("publicId"),
                numericId = row.optString("numericId"),
                bio = row.optString("bio"),
                isVerified = row.optBoolean("isVerified"),
                verificationType = row.optString("verificationType").ifBlank { "BLUE" },
                verificationGlowColor = row.optString("verificationGlowColor"),
                verificationGlowEnabled = row.optBoolean("verificationGlowEnabled", true),
                verificationGlowIntensity = row.optDouble("verificationGlowIntensity", 0.7).toFloat(),
                frameId = row.optString("frameId"),
                frameExpiresAt = row.optLong("frameExpiresAt"),
                glowBlend = row.optString("glowBlend"),
                iconId = row.optString("iconId"),
                iconUrl = row.optString("iconUrl"),
                neonColor = row.optString("neonColor"),
                neonEnabled = row.optBoolean("neonEnabled"),
                neonGlowIntensity = row.optDouble("neonGlowIntensity", 0.7).toFloat(),
                nameplateColor = row.optString("nameplateColor"),
                photoUserFramed = row.optBoolean("photoUserFramed"),
                photoRemovedBg = row.optBoolean("photoRemovedBg"),
                onlineHidden = row.optBoolean("onlineHidden"),
                lastSeenHidden = row.optBoolean("lastSeenHidden"),
                profileCompleted = row.optBoolean("profileCompleted"),
                phoneHash = row.optString("phoneHash"),
                createdAtMs = row.optLong("createdAtMs"),
                updatedAtMs = row.optLong("updatedAtMs")
            )
        }
        return rows
    }

    /**
     * One presence stamp for the caller (the function keys the row by
     * the verified uid). A null activity means "this write does not
     * stamp activity" — the function preserves the row's current
     * activity, mirroring the Firestore write's merge semantics.
     */
    suspend fun setPresence(
        isOnline: Boolean,
        lastSeenMs: Long,
        activityType: String?,
        activityChatId: String?
    ) {
        val body = JSONObject()
            .put("isOnline", isOnline)
            .put("lastSeenMs", lastSeenMs)
        if (activityType != null) body.put("activityType", activityType)
        if (activityChatId != null) body.put("activityChatId", activityChatId)
        caller.callFunction("presence-set", body, readTimeoutMs = 10_000,
            trafficClass = ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES)
    }

    /** Batched presence rows for [uids] (≤200 server-side). */
    suspend fun fetchPresence(uids: List<String>): List<PresenceRow> {
        if (uids.isEmpty()) return emptyList()
        val body = JSONObject()
            .put("uids", JSONArray(uids.distinct().take(200)))
        val json = caller.callFunction("presence-get", body, readTimeoutMs = 15_000,
            trafficClass = ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES)
        val rows = ArrayList<PresenceRow>()
        val arr = json.optJSONArray("rows") ?: return rows
        for (i in 0 until arr.length()) {
            val row = arr.optJSONObject(i) ?: continue
            rows += PresenceRow(
                uid = row.optString("uid"),
                isOnline = row.optBoolean("isOnline"),
                lastSeenMs = row.optLong("lastSeenMs"),
                heartbeatMs = row.optLong("heartbeatMs"),
                activityType = row.optString("activityType"),
                activityChatId = row.optString("activityChatId"),
                updatedAtMs = row.optLong("updatedAtMs")
            )
        }
        return rows
    }
}
