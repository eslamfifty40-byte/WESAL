package com.wesal.messenger

import com.wesal.messenger.core.util.BackendHealthStore
import com.wesal.messenger.core.util.CallPlaneLogic
import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.MessagePlaneRouter
import com.wesal.messenger.core.util.MirrorMergeLogic
import com.wesal.messenger.domain.model.CallRecord
import com.wesal.messenger.domain.model.CallStatus
import com.wesal.messenger.domain.model.PlaneIceCandidate
import com.wesal.messenger.domain.model.PresenceRow
import com.wesal.messenger.domain.model.ProfileMirrorRow
import com.wesal.messenger.domain.model.WesalUser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 25 (failover stages 3A + 4): the per-class router decisions,
 * the profile/presence mirror merge, and the call-plane decisions.
 *
 * Owner's binding condition for the full migration (2026-11-28):
 * the app must never be tied to a single service — every traffic
 * class keeps a primary home AND an automatic fallback home. These
 * tests pin the decisions that implement it for the two new classes:
 * presence/profiles (mirror arm alongside Firestore) and call
 * signaling (Firestore primary, plane on infrastructure failure).
 */
class R25LogicTest {

    private val healthy = BackendHealthStore.State()
    private val firestoreDead = BackendHealthStore.State(
        firestore = BackendHealthStore.BackendHealth(
            health = BackendHealthStore.Health.QUOTA_DEAD,
            sinceMs = 1_000L,
            nextProbeMs = 2_000L
        )
    )

    private fun config(posture: ClassPlaneRouter.Posture) =
        ClassPlaneRouter.ClassConfig(posture)

    // ------------------------------------------------------------------
    // ClassPlaneRouter — wire parsing + kill switches
    // ------------------------------------------------------------------

    @Test
    fun classConfigParsesWireValues() {
        assertEquals(
            ClassPlaneRouter.Posture.FIRESTORE,
            ClassPlaneRouter.configFromWire("firestore").posture
        )
        assertEquals(
            ClassPlaneRouter.Posture.SUPABASE,
            ClassPlaneRouter.configFromWire(" Supabase ").posture
        )
        assertEquals(
            ClassPlaneRouter.Posture.AUTO,
            ClassPlaneRouter.configFromWire("auto").posture
        )
        // Absent or unrecognized = AUTO (the designed dual-home default).
        assertEquals(ClassPlaneRouter.Posture.AUTO, ClassPlaneRouter.configFromWire(null).posture)
        assertEquals(ClassPlaneRouter.Posture.AUTO, ClassPlaneRouter.configFromWire("").posture)
        assertEquals(ClassPlaneRouter.Posture.AUTO, ClassPlaneRouter.configFromWire("banana").posture)
    }

    @Test
    fun adminControlWireValuesRoundTripExactly() {
        // The admin controls (Settings cards + admin-panel cards) may
        // write exactly three values; the strict normalizer the
        // repository applies must accept exactly wireName's range,
        // and every accepted value must parse back to its posture —
        // UI → DataStore → fleet doc → router with zero name drift.
        for (posture in ClassPlaneRouter.Posture.entries) {
            val wire = ClassPlaneRouter.wireName(posture)
            assertEquals(wire, ClassPlaneRouter.normalizeWireValue(wire))
            assertEquals(posture, ClassPlaneRouter.configFromWire(wire).posture)
        }
        assertEquals("auto", ClassPlaneRouter.normalizeWireValue(" AUTO "))
        assertNull(ClassPlaneRouter.normalizeWireValue(null))
        assertNull(ClassPlaneRouter.normalizeWireValue(""))
        assertNull(ClassPlaneRouter.normalizeWireValue("banana"))
        assertNull(ClassPlaneRouter.normalizeWireValue("firebase"))
    }

    @Test
    fun presenceMirrorArmIsKilledOnlyByFirestorePosture() {
        assertTrue(ClassPlaneRouter.presenceMirrorArmed(config(ClassPlaneRouter.Posture.AUTO)))
        assertTrue(ClassPlaneRouter.presenceMirrorArmed(config(ClassPlaneRouter.Posture.SUPABASE)))
        assertFalse(ClassPlaneRouter.presenceMirrorArmed(config(ClassPlaneRouter.Posture.FIRESTORE)))
    }

    // ------------------------------------------------------------------
    // ClassPlaneRouter — call create order
    // ------------------------------------------------------------------

    @Test
    fun callCreateOrderAutoPrefersFirestoreWhileHealthy() {
        assertEquals(
            listOf(MessagePlaneRouter.Store.FIRESTORE, MessagePlaneRouter.Store.SUPABASE),
            ClassPlaneRouter.callCreateOrder(config(ClassPlaneRouter.Posture.AUTO), healthy)
        )
    }

    @Test
    fun callCreateOrderAutoSkipsKnownDeadFirestore() {
        // The stickiness dividend: no wasted Firestore attempt (and
        // no setup timeout) once the health store knows it is dead.
        assertEquals(
            listOf(MessagePlaneRouter.Store.SUPABASE, MessagePlaneRouter.Store.FIRESTORE),
            ClassPlaneRouter.callCreateOrder(config(ClassPlaneRouter.Posture.AUTO), firestoreDead)
        )
    }

    @Test
    fun callCreateOrderHonoursPins() {
        assertEquals(
            listOf(MessagePlaneRouter.Store.FIRESTORE),
            ClassPlaneRouter.callCreateOrder(config(ClassPlaneRouter.Posture.FIRESTORE), firestoreDead)
        )
        assertEquals(
            listOf(MessagePlaneRouter.Store.SUPABASE, MessagePlaneRouter.Store.FIRESTORE),
            ClassPlaneRouter.callCreateOrder(config(ClassPlaneRouter.Posture.SUPABASE), healthy)
        )
    }

    // ------------------------------------------------------------------
    // ClassPlaneRouter — poller engagement + cadence
    // ------------------------------------------------------------------

    @Test
    fun callPollEngagementRules() {
        val auto = config(ClassPlaneRouter.Posture.AUTO)
        // Healthy day, no plane calls: disengaged (zero invocations).
        assertFalse(ClassPlaneRouter.callPollEngaged(auto, healthy, hasKnownPlaneCall = false))
        // A known plane call keeps the poller alive.
        assertTrue(ClassPlaneRouter.callPollEngaged(auto, healthy, hasKnownPlaneCall = true))
        // Firestore signaling dead: the poller is the only ring path.
        assertTrue(ClassPlaneRouter.callPollEngaged(auto, firestoreDead, hasKnownPlaneCall = false))
        // The kill switch wins over everything.
        assertFalse(
            ClassPlaneRouter.callPollEngaged(
                config(ClassPlaneRouter.Posture.FIRESTORE), firestoreDead, hasKnownPlaneCall = true
            )
        )
        // A supabase-pinned class polls even on healthy days.
        assertTrue(
            ClassPlaneRouter.callPollEngaged(
                config(ClassPlaneRouter.Posture.SUPABASE), healthy, hasKnownPlaneCall = false
            )
        )
    }

    @Test
    fun callInboxPollCadenceTightensDuringOutage() {
        assertEquals(
            ClassPlaneRouter.CALL_INBOX_POLL_OUTAGE_MS,
            ClassPlaneRouter.callInboxPollIntervalMs(firestoreDead, unchangedMs = 0L)
        )
        assertEquals(
            ClassPlaneRouter.CALL_INBOX_POLL_ACTIVE_MS,
            ClassPlaneRouter.callInboxPollIntervalMs(healthy, unchangedMs = 0L)
        )
        assertEquals(
            ClassPlaneRouter.CALL_INBOX_POLL_IDLE_MS,
            ClassPlaneRouter.callInboxPollIntervalMs(
                healthy, unchangedMs = ClassPlaneRouter.CALL_INBOX_BACKOFF_AFTER_MS
            )
        )
    }

    // ------------------------------------------------------------------
    // MirrorMergeLogic
    // ------------------------------------------------------------------

    private val now = 1_700_000_000_000L

    private fun mirror(
        uid: String = "peer1",
        onlineHidden: Boolean = false,
        lastSeenHidden: Boolean = false
    ) = ProfileMirrorRow(
        uid = uid,
        displayName = "Mirrored Name",
        photoUrl = "https://example.invalid/p.jpg",
        publicId = "mirrored",
        numericId = "424242",
        isVerified = true,
        onlineHidden = onlineHidden,
        lastSeenHidden = lastSeenHidden,
        updatedAtMs = now
    )

    private fun presence(
        uid: String = "peer1",
        isOnline: Boolean = true,
        lastSeenMs: Long = now - 30_000L,
        heartbeatMs: Long = now - 30_000L
    ) = PresenceRow(
        uid = uid,
        isOnline = isOnline,
        lastSeenMs = lastSeenMs,
        heartbeatMs = heartbeatMs,
        activityType = "CHAT",
        activityChatId = "dm_x"
    )

    @Test
    fun mirrorBuildsDisplayableUserWhenFirestoreAbsent() {
        val user = MirrorMergeLogic.merge(null, mirror(), presence(), now)
        assertEquals("Mirrored Name", user?.displayName)
        assertEquals("424242", user?.numericId)
        assertEquals(true, user?.isVerified)
        assertEquals(true, user?.isOnline)
        assertEquals(now - 30_000L, user?.lastSeen)
        assertEquals("CHAT", user?.lastActivityType)
    }

    @Test
    fun mirrorWithoutPresenceIsOffline() {
        val user = MirrorMergeLogic.merge(null, mirror(), null, now)
        assertEquals(false, user?.isOnline)
        assertEquals(0L, user?.lastSeen)
    }

    @Test
    fun bothAbsentStaysNull() {
        assertNull(MirrorMergeLogic.merge(null, null, presence(), now))
    }

    @Test
    fun fresherPlanePresenceWinsOverFirestore() {
        val firestore = WesalUser(
            uid = "peer1",
            displayName = "Firestore Name",
            isOnline = false,
            lastSeen = now - 3_600_000L,
            lastHeartbeatAt = now - 3_600_000L
        )
        val merged = MirrorMergeLogic.merge(firestore, mirror(), presence(), now)
        // Display stays Firestore's (registry of record)…
        assertEquals("Firestore Name", merged?.displayName)
        // …presence comes from the fresher plane stamp.
        assertEquals(true, merged?.isOnline)
        assertEquals(now - 30_000L, merged?.lastSeen)
    }

    @Test
    fun stalerPlanePresenceNeverOverridesFirestore() {
        val firestore = WesalUser(
            uid = "peer1",
            isOnline = true,
            lastSeen = now - 10_000L,
            lastHeartbeatAt = now - 10_000L
        )
        val stale = presence(lastSeenMs = now - 7_200_000L, heartbeatMs = now - 7_200_000L)
        val merged = MirrorMergeLogic.merge(firestore, mirror(), stale, now)
        assertSame(firestore, merged)
    }

    @Test
    fun stalePlaneHeartbeatCannotCallUserOnline() {
        // The plane stamp is newer than Firestore's, but its own
        // heartbeat is outside the freshness window: offline, with
        // the plane's lastSeen kept.
        val firestore = WesalUser(uid = "peer1", lastSeen = 0L, lastHeartbeatAt = 0L)
        val old = presence(
            isOnline = true,
            lastSeenMs = now - 3_600_000L,
            heartbeatMs = now - 3_600_000L
        )
        val merged = MirrorMergeLogic.merge(firestore, mirror(), old, now)
        assertEquals(false, merged?.isOnline)
        assertEquals(now - 3_600_000L, merged?.lastSeen)
    }

    @Test
    fun mirrorPrivacyFlagsHidePresence() {
        val onlineHidden = MirrorMergeLogic.merge(
            null, mirror(onlineHidden = true), presence(), now
        )
        assertEquals(false, onlineHidden?.isOnline)
        val seenHidden = MirrorMergeLogic.merge(
            null, mirror(lastSeenHidden = true), presence(), now
        )
        assertEquals(0L, seenHidden?.lastSeen)
        // Online state itself is not a last-seen field: it survives.
        assertEquals(true, seenHidden?.isOnline)
    }

    @Test
    fun presenceForAnotherUserIsIgnored() {
        val firestore = WesalUser(uid = "peer1", displayName = "Firestore Name")
        val merged = MirrorMergeLogic.merge(firestore, mirror(), presence(uid = "someone-else"), now)
        assertSame(firestore, merged)
    }

    // ------------------------------------------------------------------
    // CallPlaneLogic
    // ------------------------------------------------------------------

    @Test
    fun terminalStatusesAreFinal() {
        assertTrue(CallPlaneLogic.isTerminal(CallStatus.ENDED))
        assertTrue(CallPlaneLogic.isTerminal(CallStatus.REJECTED))
        assertTrue(CallPlaneLogic.isTerminal(CallStatus.MISSED))
        assertFalse(CallPlaneLogic.isTerminal(CallStatus.CONNECTING))
        assertFalse(CallPlaneLogic.isTerminal(CallStatus.RINGING))
        assertFalse(CallPlaneLogic.isTerminal(CallStatus.ACTIVE))
    }

    @Test
    fun infraFailureRejectsNonFirestoreErrors() {
        // The code-NAME mapping itself is BackendHealthStore's own
        // tested surface; here: anything that is not a Firestore
        // exception is never an infrastructure failure.
        assertFalse(CallPlaneLogic.isInfraFailure(null))
        assertFalse(CallPlaneLogic.isInfraFailure(IllegalStateException("boom")))
    }

    @Test
    fun freshCandidatesDedupeBySeqCursor() {
        val page = listOf(
            PlaneIceCandidate(seq = 3L, candidate = "c3"),
            PlaneIceCandidate(seq = 4L, candidate = "c4"),
            PlaneIceCandidate(seq = 5L, candidate = "")
        )
        val (fresh, cursor) = CallPlaneLogic.freshCandidates(cursor = 3L, page = page)
        // seq 3 already applied; seq 5 is blank and dropped but the
        // cursor still advances past it (it will never become valid).
        assertEquals(listOf("c4"), fresh.map { it.candidate })
        assertEquals(5L, cursor)
    }

    @Test
    fun freshCandidatesSortAndAdvance() {
        val page = listOf(
            PlaneIceCandidate(seq = 9L, candidate = "c9"),
            PlaneIceCandidate(seq = 7L, candidate = "c7")
        )
        val (fresh, cursor) = CallPlaneLogic.freshCandidates(cursor = 0L, page = page)
        assertEquals(listOf("c7", "c9"), fresh.map { it.candidate })
        assertEquals(9L, cursor)
        val (none, sameCursor) = CallPlaneLogic.freshCandidates(cursor = 9L, page = page)
        assertTrue(none.isEmpty())
        assertEquals(9L, sameCursor)
    }

    @Test
    fun pickIncomingPrefersNewestThenFirestore() {
        val older = CallRecord(callId = "a", startedAt = 100L)
        val newer = CallRecord(callId = "b", startedAt = 200L)
        assertEquals("b", CallPlaneLogic.pickIncoming(older, newer)?.callId)
        assertEquals("b", CallPlaneLogic.pickIncoming(newer, older)?.callId)
        val tieFs = CallRecord(callId = "fs", startedAt = 100L)
        val tiePl = CallRecord(callId = "pl", startedAt = 100L)
        assertEquals("fs", CallPlaneLogic.pickIncoming(tieFs, tiePl)?.callId)
        assertNull(CallPlaneLogic.pickIncoming(null, null))
        assertEquals("b", CallPlaneLogic.pickIncoming(null, newer)?.callId)
    }
}
