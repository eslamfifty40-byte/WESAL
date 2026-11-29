package com.wesal.messenger.core.util

import com.wesal.messenger.domain.model.PresenceRow
import com.wesal.messenger.domain.model.ProfileMirrorRow
import com.wesal.messenger.domain.model.WesalUser

/**
 * Failover stage 3A (r25): how a Firestore user, its Supabase profile
 * mirror and its plane presence row combine into the user the UI
 * renders. Pure decisions, mirroring the merge discipline of the
 * message plane (MessageMergeLogic): each field group comes from the
 * home that can currently speak for it, and presence comes from
 * whichever home stamped it most recently.
 *
 * Rules:
 *  - Identity/display fields: the Firestore doc wins whenever it
 *    exists (it is the registry of record); the mirror supplies them
 *    only when Firestore cannot (quota-dead read, missing cache).
 *  - Presence (isOnline / lastSeen / heartbeat / activity): the
 *    fresher stamp wins, compared on max(heartbeat, lastSeen) per
 *    home. The plane value passes through the same freshness window
 *    the Firestore read path applies
 *    ([PresenceWriteGate.isWithinFreshnessWindow]) before it may
 *    call a user online.
 *  - The owner's own privacy choices ride the mirror
 *    (onlineHidden / lastSeenHidden — written from the owner's full
 *    profile at mirror time): when set, the merged presence is
 *    forced offline / last-seen-less regardless of source, the same
 *    outcome the read paths produce from privacySettings today.
 */
object MirrorMergeLogic {

    /** The freshness-comparable stamp of a Firestore user's presence. */
    fun firestorePresenceStamp(user: WesalUser): Long =
        maxOf(user.lastHeartbeatAt, user.lastSeen)

    /** The freshness-comparable stamp of a plane presence row. */
    fun planePresenceStamp(presence: PresenceRow): Long =
        maxOf(presence.heartbeatMs, presence.lastSeenMs)

    /** Plane presence → the effective online flag, window-checked like the Firestore path. */
    fun effectivePlaneOnline(presence: PresenceRow, nowMs: Long): Boolean =
        presence.isOnline &&
            PresenceWriteGate.isWithinFreshnessWindow(presence.heartbeatMs, nowMs)

    /**
     * A displayable user built purely from the mirror + presence —
     * the outage shape of a profile. Registry-truth fields the mirror
     * deliberately does not carry (ban state, phone fields, privacy
     * settings, blocked lists) keep their model defaults: the mirror
     * renders a profile, it never grants or denies anything.
     */
    fun userFromMirror(
        mirror: ProfileMirrorRow,
        presence: PresenceRow?,
        nowMs: Long
    ): WesalUser {
        var user = WesalUser(
            uid = mirror.uid,
            displayName = mirror.displayName,
            publicId = mirror.publicId,
            numericId = mirror.numericId,
            bio = mirror.bio,
            photoUrl = mirror.photoUrl,
            coverUrl = mirror.coverUrl,
            isVerified = mirror.isVerified,
            verificationType = mirror.verificationType,
            verificationGlowColor = mirror.verificationGlowColor,
            verificationGlowEnabled = mirror.verificationGlowEnabled,
            verificationGlowIntensity = mirror.verificationGlowIntensity,
            frameId = mirror.frameId,
            frameExpiresAt = mirror.frameExpiresAt,
            glowBlend = mirror.glowBlend,
            iconId = mirror.iconId,
            iconUrl = mirror.iconUrl,
            neonColor = mirror.neonColor,
            neonEnabled = mirror.neonEnabled,
            neonGlowIntensity = mirror.neonGlowIntensity,
            nameplateColor = mirror.nameplateColor,
            photoUserFramed = mirror.photoUserFramed,
            photoRemovedBg = mirror.photoRemovedBg,
            profileCompleted = mirror.profileCompleted
        )
        if (presence != null && presence.uid == mirror.uid) {
            user = applyPresence(user, presence, mirror, nowMs)
        }
        return user
    }

    /**
     * The read-path merge: Firestore user when it exists (display and
     * registry fields untouched), with the presence group replaced by
     * the plane's when the plane's stamp is fresher. A null Firestore
     * user falls back to the mirror-built user; both null stays null.
     *
     * Round 26: [planePrimary] (the class's explicit SUPABASE pin —
     * ClassPlaneRouter.presencePlanePrimary) makes a present plane
     * presence row speak first WITHOUT the fresher-stamp comparison;
     * the freshness window inside [applyPresence] still decides
     * whether that row may call the user online. AUTO keeps the
     * fresher-stamp rule (planePrimary = false, the default).
     */
    fun merge(
        firestore: WesalUser?,
        mirror: ProfileMirrorRow?,
        presence: PresenceRow?,
        nowMs: Long,
        planePrimary: Boolean = false
    ): WesalUser? {
        if (firestore == null) {
            return mirror?.let { userFromMirror(it, presence, nowMs) }
        }
        if (presence == null || presence.uid != firestore.uid) return firestore
        if (!planePrimary &&
            planePresenceStamp(presence) <= firestorePresenceStamp(firestore)
        ) {
            return firestore
        }
        return applyPresence(firestore, presence, mirror, nowMs)
    }

    /**
     * Applies a plane presence row onto [user]. The mirror's privacy
     * flags (when the mirror is for the same user) force the hidden
     * shape: online reads as offline and last-seen is zeroed, exactly
     * what the Firestore read paths render for NOBODY visibility.
     */
    private fun applyPresence(
        user: WesalUser,
        presence: PresenceRow,
        mirror: ProfileMirrorRow?,
        nowMs: Long
    ): WesalUser {
        val flags = mirror?.takeIf { it.uid == user.uid }
        val onlineHidden = flags?.onlineHidden == true
        val lastSeenHidden = flags?.lastSeenHidden == true
        return user.copy(
            isOnline = !onlineHidden && effectivePlaneOnline(presence, nowMs),
            lastSeen = if (lastSeenHidden) 0L else presence.lastSeenMs,
            lastHeartbeatAt = presence.heartbeatMs,
            lastActivityType = presence.activityType,
            lastActivityChatId = presence.activityChatId
        )
    }
}
