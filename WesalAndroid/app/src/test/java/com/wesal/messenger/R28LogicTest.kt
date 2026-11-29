package com.wesal.messenger

import com.wesal.messenger.core.util.BackendHealthStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * Round 28: the pin-aware plane attempt gate
 * ([BackendHealthStore.planeCallDecision]).
 *
 * The r27 field failure: the owner's explicit Supabase picks were
 * saved («مفعّل للكل») yet traffic never reached the plane — both
 * transports fast-failed with zero network traffic while the health
 * store carried a Supabase DOWN mark and the probe was not due,
 * vetoing r26's "explicit pin attempted first regardless of health"
 * at the network layer. These tests pin the corrected contract:
 * healthy → NORMAL; down + probe due → PROBE; down + not due + no
 * pin → BLOCKED (the pre-r28 behaviour, kept for unpinned traffic);
 * down + not due + pin → PROBE, rate-limited by
 * [BackendHealthStore.PIN_ATTEMPT_MIN_INTERVAL_MS].
 */
class R28LogicTest {

    private fun ms(iso: String): Long = Instant.parse(iso).toEpochMilli()

    private val healthy = BackendHealthStore.State()

    /** Supabase DOWN at [t0]; first probe due one ladder rung later. */
    private fun downAt(t0: Long): BackendHealthStore.State =
        BackendHealthStore.onSupabaseFailure(healthy, t0)

    @Test
    fun healthyPlaneCallsAreNormal_pinOrNot() {
        val t0 = ms("2026-11-29T00:30:00Z")
        assertEquals(
            BackendHealthStore.PlaneCallDecision.NORMAL,
            BackendHealthStore.planeCallDecision(healthy, t0, explicitPin = false, lastPinAttemptMs = 0L)
        )
        assertEquals(
            BackendHealthStore.PlaneCallDecision.NORMAL,
            BackendHealthStore.planeCallDecision(healthy, t0, explicitPin = true, lastPinAttemptMs = 0L)
        )
    }

    @Test
    fun downAndProbeDue_probesWithoutAnyPin() {
        val t0 = ms("2026-11-29T00:30:00Z")
        val s = downAt(t0)
        val due = s.supabase.nextProbeMs
        assertEquals(
            BackendHealthStore.PlaneCallDecision.PROBE,
            BackendHealthStore.planeCallDecision(s, due, explicitPin = false, lastPinAttemptMs = 0L)
        )
        assertEquals(
            BackendHealthStore.PlaneCallDecision.PROBE,
            BackendHealthStore.planeCallDecision(s, due + 1, explicitPin = false, lastPinAttemptMs = 0L)
        )
    }

    @Test
    fun downNotDue_noPin_staysBlocked() {
        // The pre-r28 fast-fail, preserved for unpinned traffic: a
        // dead plane is never hammered by background callers.
        val t0 = ms("2026-11-29T00:30:00Z")
        val s = downAt(t0)
        assertEquals(
            BackendHealthStore.PlaneCallDecision.BLOCKED,
            BackendHealthStore.planeCallDecision(s, t0 + 1_000L, explicitPin = false, lastPinAttemptMs = 0L)
        )
    }

    @Test
    fun downNotDue_explicitPin_forcesAProbe() {
        // The r28 fix itself: the owner's saved Supabase pin must
        // reach the network even inside a not-due window.
        val t0 = ms("2026-11-29T00:30:00Z")
        val s = downAt(t0)
        assertEquals(
            BackendHealthStore.PlaneCallDecision.PROBE,
            BackendHealthStore.planeCallDecision(s, t0 + 1_000L, explicitPin = true, lastPinAttemptMs = 0L)
        )
    }

    @Test
    fun pinForcedProbesAreRateLimited() {
        // Advance the store to the ladder's 15-minute rung so the
        // scheduled probe stays NOT due across the whole window this
        // test exercises — only the pin allowance can open the gate.
        val t0 = ms("2026-11-29T00:30:00Z")
        var s = downAt(t0)
        s = BackendHealthStore.onProbeResult(
            s, BackendHealthStore.Backend.SUPABASE, success = false, nowMs = t0 + 60_000L
        )
        s = BackendHealthStore.onProbeResult(
            s, BackendHealthStore.Backend.SUPABASE, success = false, nowMs = t0 + 360_000L
        )
        val windowStart = t0 + 400_000L
        assertTrue(windowStart < s.supabase.nextProbeMs)
        // First pin-forced probe inside the window: allowed.
        assertEquals(
            BackendHealthStore.PlaneCallDecision.PROBE,
            BackendHealthStore.planeCallDecision(
                s, windowStart, explicitPin = true, lastPinAttemptMs = 0L
            )
        )
        // Inside the minimum interval after that forced attempt:
        // blocked again (pollers cannot spin against a dead plane).
        assertEquals(
            BackendHealthStore.PlaneCallDecision.BLOCKED,
            BackendHealthStore.planeCallDecision(
                s,
                windowStart + BackendHealthStore.PIN_ATTEMPT_MIN_INTERVAL_MS - 1,
                explicitPin = true,
                lastPinAttemptMs = windowStart
            )
        )
        // At the interval boundary: another forced probe is allowed.
        assertEquals(
            BackendHealthStore.PlaneCallDecision.PROBE,
            BackendHealthStore.planeCallDecision(
                s,
                windowStart + BackendHealthStore.PIN_ATTEMPT_MIN_INTERVAL_MS,
                explicitPin = true,
                lastPinAttemptMs = windowStart
            )
        )
    }

    @Test
    fun pinNeverResurrectsAFirestoreDecision() {
        // The gate is Supabase-only: a Firestore QUOTA_DEAD mark does
        // not change the Supabase decision (healthy plane → NORMAL).
        val t0 = ms("2026-11-29T00:30:00Z")
        val s = BackendHealthStore.onFirestoreCode(healthy, "RESOURCE_EXHAUSTED", t0)
        assertEquals(
            BackendHealthStore.PlaneCallDecision.NORMAL,
            BackendHealthStore.planeCallDecision(s, t0, explicitPin = false, lastPinAttemptMs = 0L)
        )
    }

    @Test
    fun failedPinProbeAdvancesTheLadderAndSuccessHeals() {
        // The outcome recording the transports use for forced probes
        // is the ordinary probe path: failure advances the ladder,
        // success restores HEALTHY (after which calls are NORMAL and
        // the pin allowance is moot).
        val t0 = ms("2026-11-29T00:30:00Z")
        var s = downAt(t0)
        val stepBefore = s.supabase.probeStep
        s = BackendHealthStore.onProbeResult(
            s, BackendHealthStore.Backend.SUPABASE, success = false, nowMs = t0 + 70_000L
        )
        assertEquals(stepBefore + 1, s.supabase.probeStep)
        assertEquals(BackendHealthStore.Health.DOWN, s.supabase.health)
        s = BackendHealthStore.onProbeResult(
            s, BackendHealthStore.Backend.SUPABASE, success = true, nowMs = t0 + 200_000L
        )
        assertEquals(BackendHealthStore.Health.HEALTHY, s.supabase.health)
        assertEquals(
            BackendHealthStore.PlaneCallDecision.NORMAL,
            BackendHealthStore.planeCallDecision(s, t0 + 200_000L, explicitPin = true, lastPinAttemptMs = 0L)
        )
    }
}
