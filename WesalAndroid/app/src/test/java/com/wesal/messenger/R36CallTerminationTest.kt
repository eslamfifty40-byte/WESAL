package com.wesal.messenger

import com.wesal.messenger.core.util.CallTimeoutLogic
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round-36 ghost-call coverage. Owner report on r35 (photo of the
 * CALLEE's phone): her answered session sat at
 * «انقطع الاتصال — جاري إعادة المحاولة...» unboundedly, and the end
 * action did not tear the session down.
 *
 * The watchdog half of that defect is pure: pre-r36 the media-failure
 * watchdog restarted a fresh 25 s delay on EVERY ICE/connection state
 * transition (collectLatest), so an ICE restart cycle that kept
 * flapping (FAILED → CHECKING → DISCONNECTED → FAILED …) starved the
 * countdown forever. The r36 rule is a persistent deadline:
 * [CallTimeoutLogic.mediaBadSince] pins the episode start at the first
 * bad observation and [CallTimeoutLogic.mediaFailureDue] fires at
 * start + grace no matter how many transitions happened in between.
 */
class R36CallTerminationTest {

    private val grace = CallTimeoutLogic.MEDIA_FAILURE_GRACE_MS

    // ------------------------------------------------------------ episode start pinning

    @Test
    fun badSince_firstBadObservationStartsTheClock() {
        assertEquals(1_000L, CallTimeoutLogic.mediaBadSince(null, isBadNow = true, nowMs = 1_000L))
    }

    @Test
    fun badSince_goodObservationKeepsClockClear() {
        assertNull(CallTimeoutLogic.mediaBadSince(null, isBadNow = false, nowMs = 1_000L))
    }

    @Test
    fun badSince_flappingBadObservationsKeepTheOriginalStart() {
        var since = CallTimeoutLogic.mediaBadSince(null, isBadNow = true, nowMs = 0L)
        // ICE restart cycle: a transition every 5 s, always "bad" overall.
        for (t in 5_000L..120_000L step 5_000L) {
            since = CallTimeoutLogic.mediaBadSince(since, isBadNow = true, nowMs = t)
        }
        assertEquals(0L, since)
    }

    @Test
    fun badSince_recoveryClearsAndNextEpisodeStartsFresh() {
        var since = CallTimeoutLogic.mediaBadSince(null, isBadNow = true, nowMs = 0L)
        since = CallTimeoutLogic.mediaBadSince(since, isBadNow = false, nowMs = 10_000L)
        assertNull(since)
        since = CallTimeoutLogic.mediaBadSince(since, isBadNow = true, nowMs = 50_000L)
        assertEquals(50_000L, since)
    }

    // ------------------------------------------------------------ deadline

    @Test
    fun failureDue_neverWhenNoEpisode() {
        assertFalse(CallTimeoutLogic.mediaFailureDue(null, nowMs = 999_999L))
    }

    @Test
    fun failureDue_falseBeforeGraceTrueAtAndAfter() {
        assertFalse(CallTimeoutLogic.mediaFailureDue(0L, nowMs = grace - 1))
        assertTrue(CallTimeoutLogic.mediaFailureDue(0L, nowMs = grace))
        assertTrue(CallTimeoutLogic.mediaFailureDue(0L, nowMs = grace + 60_000L))
    }

    @Test
    fun failureDue_flappingEpisodeStillDiesOnTheOriginalDeadline() {
        // The r35 ghost call, replayed: bad from t=0, flapping every
        // 5 s. Under the pre-r36 restart-per-transition rule the
        // countdown never completed; under the persistent deadline it
        // must be due exactly at t = grace.
        var since: Long? = null
        var dueAt: Long? = null
        for (t in 0L..120_000L step 5_000L) {
            since = CallTimeoutLogic.mediaBadSince(since, isBadNow = true, nowMs = t)
            if (dueAt == null && CallTimeoutLogic.mediaFailureDue(since, t)) {
                dueAt = t
            }
        }
        assertEquals(grace, dueAt)
    }
}
