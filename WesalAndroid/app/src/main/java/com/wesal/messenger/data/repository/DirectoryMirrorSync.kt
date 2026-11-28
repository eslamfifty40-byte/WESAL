package com.wesal.messenger.data.repository

import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.MirrorMergeLogic
import com.wesal.messenger.domain.model.PresenceRow
import com.wesal.messenger.domain.model.ProfileMirrorRow
import com.wesal.messenger.domain.model.WesalUser
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Failover stage 3A (r25): the directory plane's sync engine — the
 * single place that talks to [SupabaseDirectoryClient] on behalf of
 * the repositories, so the read/write paths stay thin and every
 * failure is absorbed here (a mirror that cannot speak is a fallback
 * that stays silent, never an error surface).
 *
 * Write side:
 *  - [publishOwnProfile]: the own-profile mirror upsert, deduped on
 *    a display-field fingerprint — the snapshot refresh points in
 *    UserRepositoryImpl call it on every own-doc emission, and only
 *    an actual display change (or the first call of a process)
 *    spends an invocation.
 *  - [publishPresence]: the plane presence stamp. Callers invoke it
 *    at the exact moments PresenceWriteGate already approved a
 *    Firestore presence write — the gate stays the single cadence
 *    decision point; this only changes which meters the stamp lands
 *    on (both, while the class is armed).
 *
 * Read side: short-TTL in-memory caches over the batched fetches, so
 * a chats-list rebuild during an outage costs one directory round
 * per TTL window, not one per row. Every fetch returns null/empty on
 * any failure (dark plane, dead plane, offline) — the merge decides
 * what that means, the sync layer never throws into a read path.
 */
@Singleton
class DirectoryMirrorSync @Inject constructor(
    private val client: SupabaseDirectoryClient
) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var lastMirrorFingerprint: String = ""

    private data class CachedRow<T>(val value: T, val fetchedAtMs: Long)

    private val mirrorCache = ConcurrentHashMap<String, CachedRow<ProfileMirrorRow>>()
    private val presenceCache = ConcurrentHashMap<String, CachedRow<PresenceRow>>()

    private fun classArmed(): Boolean = ClassPlaneRouter.presenceMirrorArmed(
        ClassPlaneRouter.currentConfig(ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES)
    )

    // ------------------------------------------------------------------
    // Writes (fire-and-forget; never throw, never block the caller)
    // ------------------------------------------------------------------

    fun publishOwnProfile(user: WesalUser) {
        if (user.uid.isBlank() || !classArmed()) return
        val fingerprint = mirrorFingerprint(user)
        if (fingerprint == lastMirrorFingerprint) return
        lastMirrorFingerprint = fingerprint
        scope.launch {
            runCatching { client.upsertOwnMirror(user) }
                .onFailure {
                    // A failed upsert must not mark the fingerprint as
                    // published: the next own-doc emission retries.
                    if (lastMirrorFingerprint == fingerprint) {
                        lastMirrorFingerprint = ""
                    }
                }
        }
    }

    fun publishPresence(
        isOnline: Boolean,
        lastSeenMs: Long,
        activityType: String?,
        activityChatId: String?
    ) {
        if (!classArmed()) return
        scope.launch {
            runCatching {
                client.setPresence(isOnline, lastSeenMs, activityType, activityChatId)
            }
        }
    }

    /** The fields whose change justifies a mirror upsert (presence fields excluded by design). */
    private fun mirrorFingerprint(user: WesalUser): String = listOf(
        user.uid,
        user.displayName,
        user.photoUrl,
        user.coverUrl,
        user.publicId,
        user.numericId,
        user.bio,
        user.isVerified.toString(),
        user.verificationType,
        user.verificationGlowColor,
        user.verificationGlowEnabled.toString(),
        user.verificationGlowIntensity.toString(),
        user.frameId,
        user.frameExpiresAt.toString(),
        user.iconId,
        user.iconUrl,
        user.neonColor,
        user.neonEnabled.toString(),
        user.neonGlowIntensity.toString(),
        user.nameplateColor,
        user.photoUserFramed.toString(),
        user.photoRemovedBg.toString(),
        user.profileCompleted.toString(),
        user.phoneHash,
        user.privacySettings.onlineVisibility.key,
        user.privacySettings.lastSeenVisibility.key,
        user.privacySettings.profilePhotoVisibility.key,
        user.privacySettings.hideAvatarPhoto.toString()
    ).joinToString("|")

    // ------------------------------------------------------------------
    // Reads (null/empty on any failure)
    // ------------------------------------------------------------------

    /** The mirror + presence for one user, merged — the read paths' one call. */
    suspend fun fetchMergedUser(
        uid: String,
        firestoreUser: WesalUser?,
        nowMs: Long = System.currentTimeMillis()
    ): WesalUser? {
        if (uid.isBlank() || !classArmed()) return firestoreUser
        val mirror = fetchMirror(uid, nowMs)
        val presence = fetchPresence(uid, nowMs)
        if (mirror == null && presence == null) return firestoreUser
        // Round 26: an explicit SUPABASE pin for this class makes the
        // plane's presence speak first in the merge (see
        // ClassPlaneRouter.presencePlanePrimary).
        val planePrimary = ClassPlaneRouter.presencePlanePrimary(
            ClassPlaneRouter.currentConfig(ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES)
        )
        return MirrorMergeLogic.merge(firestoreUser, mirror, presence, nowMs, planePrimary)
    }

    suspend fun fetchMirror(uid: String, nowMs: Long = System.currentTimeMillis()): ProfileMirrorRow? {
        mirrorCache[uid]?.let { cached ->
            if (nowMs - cached.fetchedAtMs < CACHE_TTL_MS) return cached.value
        }
        val row = runCatching { client.fetchMirrors(listOf(uid)) }
            .getOrDefault(emptyList())
            .firstOrNull { it.uid == uid }
            ?: return null
        mirrorCache[uid] = CachedRow(row, nowMs)
        return row
    }

    suspend fun fetchPresence(uid: String, nowMs: Long = System.currentTimeMillis()): PresenceRow? {
        presenceCache[uid]?.let { cached ->
            if (nowMs - cached.fetchedAtMs < CACHE_TTL_MS) return cached.value
        }
        val row = runCatching { client.fetchPresence(listOf(uid)) }
            .getOrDefault(emptyList())
            .firstOrNull { it.uid == uid }
            ?: return null
        presenceCache[uid] = CachedRow(row, nowMs)
        return row
    }

    companion object {
        /** Read-side cache window: bounds outage-time directory spend per user. */
        const val CACHE_TTL_MS: Long = 30_000L
    }
}
