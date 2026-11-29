package com.wesal.messenger

import com.wesal.messenger.core.util.AdminMirrorFallbackLogic
import com.wesal.messenger.domain.model.AdminDashboardStats
import com.wesal.messenger.domain.model.AdminMirrorStats
import com.wesal.messenger.domain.model.WesalUser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 32: the admin-panel mirror fallback decisions
 * ([AdminMirrorFallbackLogic]) behind the لوحة الأدمن outage fix.
 *
 * The r32 field failure (2026-11-29 08:12): on a Firestore
 * quota-dead morning the admin panel rendered every statistic as 0
 * and the account lists as empty — the Firestore loads had FAILED
 * but the failures were swallowed into a zeroed stats object / an
 * empty list, so "nothing could be loaded" rendered as the
 * fabricated claim "there are no accounts". These tests pin the
 * corrected contract: a loaded Firestore value always wins (even a
 * loaded all-zeros answer); the mirror fills only on FAILURE and
 * only the fields it can honestly support; both-failed is an
 * explicit unavailable state, never a number.
 */
class R32LogicTest {

    private val firestoreStats = AdminDashboardStats(
        totalAccounts = 120,
        onlineNowCount = 7,
        offlineCount = 113,
        newTodayCount = 3,
        newTwoDaysCount = 5,
        newWeekCount = 11,
        newMonthCount = 20,
        activeTodayCount = 40,
        activeWeekCount = 80,
        activeMonthCount = 100,
        bannedCount = 2,
        deletedCount = 1,
        hiddenCount = 4,
        verifiedCount = 9
    )

    private val mirrorStats = AdminMirrorStats(
        totalAccounts = 110,
        onlineNowCount = 6,
        offlineCount = 104,
        newTodayCount = 2,
        newTwoDaysCount = 4,
        newWeekCount = 10,
        newMonthCount = 18,
        activeTodayCount = 35,
        activeWeekCount = 70,
        activeMonthCount = 95,
        verifiedCount = 8,
        generatedAtMs = 123456789L
    )

    // ---- statsDisplay -------------------------------------------------

    @Test
    fun firestoreLoaded_winsOverMirror_withNoUnavailableFields() {
        val display = AdminMirrorFallbackLogic.statsDisplay(firestoreStats, mirrorStats)
        assertEquals(firestoreStats, display?.stats)
        assertFalse(display!!.fromMirror)
        assertTrue(display.unavailableFields.isEmpty())
    }

    @Test
    fun firestoreLoadedZeros_stillWin_theyAreALoadedAnswerNotAFailure() {
        // A zeroed stats object produced by a SUCCESSFUL walk over a
        // genuinely empty collection is a real answer; the failure
        // signal is null, never the values.
        val display = AdminMirrorFallbackLogic.statsDisplay(AdminDashboardStats(), mirrorStats)
        assertEquals(AdminDashboardStats(), display?.stats)
        assertFalse(display!!.fromMirror)
    }

    @Test
    fun firestoreFailed_mirrorFillsSupportedFields_andMarksTheRestUnavailable() {
        val display = AdminMirrorFallbackLogic.statsDisplay(null, mirrorStats)
        assertTrue(display!!.fromMirror)
        assertEquals(110, display.stats.totalAccounts)
        assertEquals(6, display.stats.onlineNowCount)
        assertEquals(104, display.stats.offlineCount)
        assertEquals(2, display.stats.newTodayCount)
        assertEquals(4, display.stats.newTwoDaysCount)
        assertEquals(10, display.stats.newWeekCount)
        assertEquals(18, display.stats.newMonthCount)
        assertEquals(35, display.stats.activeTodayCount)
        assertEquals(70, display.stats.activeWeekCount)
        assertEquals(95, display.stats.activeMonthCount)
        assertEquals(8, display.stats.verifiedCount)
        assertEquals(
            setOf(
                AdminMirrorFallbackLogic.StatField.BANNED,
                AdminMirrorFallbackLogic.StatField.HIDDEN,
                AdminMirrorFallbackLogic.StatField.DELETED
            ),
            display.unavailableFields
        )
    }

    @Test
    fun bothFailed_returnsNull_neverAFabricatedZero() {
        assertNull(AdminMirrorFallbackLogic.statsDisplay(null, null))
    }

    @Test
    fun mirrorLoadedButEmpty_isShownAsMirrorZeros_notUnavailable() {
        // The mirror answering "0 accounts mirrored" is a loaded
        // answer (e.g. before any r25+ client has published); it is
        // shown, labelled as mirror-sourced — distinct from failure.
        val display = AdminMirrorFallbackLogic.statsDisplay(null, AdminMirrorStats())
        assertTrue(display!!.fromMirror)
        assertEquals(0, display.stats.totalAccounts)
        assertEquals(
            AdminMirrorFallbackLogic.MIRROR_UNSUPPORTED_FIELDS,
            display.unavailableFields
        )
    }

    @Test
    fun unsupportedSet_isExactlyBanHiddenDeleted() {
        assertEquals(
            setOf(
                AdminMirrorFallbackLogic.StatField.BANNED,
                AdminMirrorFallbackLogic.StatField.HIDDEN,
                AdminMirrorFallbackLogic.StatField.DELETED
            ),
            AdminMirrorFallbackLogic.MIRROR_UNSUPPORTED_FIELDS
        )
        assertEquals(
            AdminMirrorFallbackLogic.StatField.entries.toSet(),
            AdminMirrorFallbackLogic.ALL_FIELDS
        )
    }

    // ---- usersDisplay ---------------------------------------------------

    private val firestoreUsers = listOf(WesalUser(uid = "a", displayName = "Firestore A"))
    private val mirrorUsers = listOf(WesalUser(uid = "b", displayName = "Mirror B"))

    @Test
    fun users_firestoreLoaded_wins() {
        val display = AdminMirrorFallbackLogic.usersDisplay(firestoreUsers, mirrorUsers)
        assertEquals(AdminMirrorFallbackLogic.ListSource.FIRESTORE, display.source)
        assertEquals(firestoreUsers, display.users)
    }

    @Test
    fun users_firestoreLoadedEmpty_stillWins_itIsALoadedAnswer() {
        val display = AdminMirrorFallbackLogic.usersDisplay(emptyList(), mirrorUsers)
        assertEquals(AdminMirrorFallbackLogic.ListSource.FIRESTORE, display.source)
        assertTrue(display.users.isEmpty())
    }

    @Test
    fun users_firestoreFailed_mirrorFills() {
        val display = AdminMirrorFallbackLogic.usersDisplay(null, mirrorUsers)
        assertEquals(AdminMirrorFallbackLogic.ListSource.MIRROR, display.source)
        assertEquals(mirrorUsers, display.users)
    }

    @Test
    fun users_bothFailed_isUnavailable_notAnEmptyUserBase() {
        val display = AdminMirrorFallbackLogic.usersDisplay(null, null)
        assertEquals(AdminMirrorFallbackLogic.ListSource.UNAVAILABLE, display.source)
        assertTrue(display.users.isEmpty())
    }
}
