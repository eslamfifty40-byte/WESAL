package com.wesal.messenger.core.util

import com.wesal.messenger.domain.model.AdminDashboardStats
import com.wesal.messenger.domain.model.AdminMirrorStats
import com.wesal.messenger.domain.model.WesalUser

/**
 * Round 32: the pure fallback decisions behind the admin panel's
 * outage mirror.
 *
 * The r32 field failure (owner's screenshots, 2026-11-29 08:12):
 * during a Firestore quota-dead morning the admin panel rendered
 * every statistic as 0 and every account list as empty — the
 * Firestore loads had FAILED, but the failure was swallowed into a
 * zeroed stats object / an empty list, so "we could not load
 * anything" rendered as the fabricated claim "there are no
 * accounts". These rules pin the corrected contract:
 *
 *  - A Firestore value that LOADED always wins — the mirror is
 *    consulted only when the Firestore load FAILED (signalled by a
 *    null load result, never by an empty one: an empty-but-loaded
 *    result is a real answer and is shown as-is).
 *  - The mirror fills only what it can honestly support. The mirror
 *    holds no ban / moderation / deletion fields by design, so in
 *    mirror mode those statistics are marked UNAVAILABLE (the UI
 *    renders «—»), never a fabricated 0.
 *  - If BOTH sources fail, the result is an explicit unavailable
 *    state — the UI shows an honest "could not load" note instead of
 *    numbers.
 */
object AdminMirrorFallbackLogic {

    /** One admin statistic, for per-field availability marking. */
    enum class StatField {
        TOTAL, ONLINE, OFFLINE,
        NEW_TODAY, NEW_TWO_DAYS, NEW_WEEK, NEW_MONTH,
        ACTIVE_TODAY, ACTIVE_WEEK, ACTIVE_MONTH,
        VERIFIED, BANNED, HIDDEN, DELETED
    }

    /** Statistics the directory mirror cannot honestly support. */
    val MIRROR_UNSUPPORTED_FIELDS: Set<StatField> = setOf(
        StatField.BANNED, StatField.HIDDEN, StatField.DELETED
    )

    val ALL_FIELDS: Set<StatField> = StatField.entries.toSet()

    /**
     * What the statistics section should render: the winning
     * [stats], whether they came from the mirror, and the fields
     * that must render as unavailable («—») rather than as numbers.
     */
    data class StatsDisplay(
        val stats: AdminDashboardStats,
        val fromMirror: Boolean,
        val unavailableFields: Set<StatField>
    )

    /**
     * Merges the two statistics loads. A null [firestore] means the
     * Firestore load FAILED; a null [mirror] means the mirror load
     * failed (or was never attempted). Returns null only when both
     * failed — the caller renders the honest unavailable state.
     */
    fun statsDisplay(
        firestore: AdminDashboardStats?,
        mirror: AdminMirrorStats?
    ): StatsDisplay? {
        if (firestore != null) {
            return StatsDisplay(
                stats = firestore,
                fromMirror = false,
                unavailableFields = emptySet()
            )
        }
        if (mirror == null) return null
        return StatsDisplay(
            stats = AdminDashboardStats(
                totalAccounts = mirror.totalAccounts,
                onlineNowCount = mirror.onlineNowCount,
                offlineCount = mirror.offlineCount,
                newTodayCount = mirror.newTodayCount,
                newTwoDaysCount = mirror.newTwoDaysCount,
                newWeekCount = mirror.newWeekCount,
                newMonthCount = mirror.newMonthCount,
                activeTodayCount = mirror.activeTodayCount,
                activeWeekCount = mirror.activeWeekCount,
                activeMonthCount = mirror.activeMonthCount,
                // Not carried by AdminMirrorStats at all — the values
                // below are placeholders the UI never renders as
                // numbers because the fields are marked unavailable.
                bannedCount = 0,
                deletedCount = 0,
                hiddenCount = 0,
                verifiedCount = mirror.verifiedCount
            ),
            fromMirror = true,
            unavailableFields = MIRROR_UNSUPPORTED_FIELDS
        )
    }

    /** Where an admin users list came from. */
    enum class ListSource { FIRESTORE, MIRROR, UNAVAILABLE }

    /** What the accounts/users list should render. */
    data class UsersDisplay(
        val users: List<WesalUser>,
        val source: ListSource
    )

    /**
     * Merges the two users-list loads under the same contract as
     * [statsDisplay]: a null [firestore] means the Firestore load
     * FAILED (an empty non-null list is a loaded answer and wins);
     * a null [mirror] means the mirror load failed. Both null →
     * [ListSource.UNAVAILABLE] with an empty list the UI must label
     * as a load failure, never as "no accounts".
     */
    fun usersDisplay(
        firestore: List<WesalUser>?,
        mirror: List<WesalUser>?
    ): UsersDisplay {
        if (firestore != null) return UsersDisplay(firestore, ListSource.FIRESTORE)
        if (mirror != null) return UsersDisplay(mirror, ListSource.MIRROR)
        return UsersDisplay(emptyList(), ListSource.UNAVAILABLE)
    }
}
