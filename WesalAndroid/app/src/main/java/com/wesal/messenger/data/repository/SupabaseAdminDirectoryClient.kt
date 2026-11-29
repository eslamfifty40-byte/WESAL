package com.wesal.messenger.data.repository

import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.domain.model.AdminMirrorStats
import com.wesal.messenger.domain.model.WesalUser
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Round 32: HTTPS client for the `admin-directory` Edge Function —
 * the admin panel's outage mirror (statistics + account lists served
 * from profile_mirrors / presence_state). Same transport and §5.1
 * health contract as the directory plane ([SupabaseDirectoryClient]):
 * every failure surfaces as [SupabasePlaneException] and callers
 * treat it as "the mirror cannot speak right now".
 *
 * The function enforces the two-admin-uid allowlist SERVER-side
 * (10001 / 10002); a non-admin caller gets 403, which surfaces here
 * as a failure exactly like any other — this client is only ever
 * invoked from admin-panel load paths after a Firestore load failed.
 *
 * Rows are mapped onto [WesalUser] with DISPLAY/identity fields only
 * (plus registration time and presence) — the same fields the admin
 * UI already shows admins from Firestore. No phone number or hash
 * exists in the payload, by server design.
 */
@Singleton
class SupabaseAdminDirectoryClient @Inject constructor(
    private val caller: SupabaseFunctionCaller
) {

    /** Mirror statistics; throws [SupabasePlaneException] on any failure. */
    suspend fun fetchStats(): AdminMirrorStats {
        val body = JSONObject().put("action", "stats")
        val json = caller.callFunction(
            "admin-directory", body, readTimeoutMs = 20_000,
            trafficClass = ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES
        )
        val s = json.optJSONObject("stats")
            ?: throw SupabasePlaneException("store_unavailable", 0, "admin-directory: missing stats")
        return AdminMirrorStats(
            totalAccounts = s.optInt("totalAccounts"),
            onlineNowCount = s.optInt("onlineNowCount"),
            offlineCount = s.optInt("offlineCount"),
            newTodayCount = s.optInt("newTodayCount"),
            newTwoDaysCount = s.optInt("newTwoDaysCount"),
            newWeekCount = s.optInt("newWeekCount"),
            newMonthCount = s.optInt("newMonthCount"),
            activeTodayCount = s.optInt("activeTodayCount"),
            activeWeekCount = s.optInt("activeWeekCount"),
            activeMonthCount = s.optInt("activeMonthCount"),
            verifiedCount = s.optInt("verifiedCount"),
            generatedAtMs = s.optLong("generatedAtMs")
        )
    }

    /**
     * One page of mirror accounts (server clamps limit to 1..100),
     * newest registrations first; [query] searches name / publicId,
     * or numericId when it is all digits. Throws
     * [SupabasePlaneException] on any failure.
     */
    suspend fun fetchUsers(limit: Int, offset: Int, query: String): List<WesalUser> {
        val body = JSONObject()
            .put("action", "users")
            .put("limit", limit)
            .put("offset", offset)
        if (query.isNotBlank()) body.put("query", query)
        val json = caller.callFunction(
            "admin-directory", body, readTimeoutMs = 20_000,
            trafficClass = ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES
        )
        val arr = json.optJSONArray("rows") ?: return emptyList()
        val users = ArrayList<WesalUser>(arr.length())
        for (i in 0 until arr.length()) {
            val row = arr.optJSONObject(i) ?: continue
            users += WesalUser(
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
                createdAt = row.optLong("createdAtMs"),
                isOnline = row.optBoolean("isOnline"),
                lastSeen = row.optLong("lastSeenMs"),
                lastHeartbeatAt = row.optLong("heartbeatMs")
            )
        }
        return users
    }
}
