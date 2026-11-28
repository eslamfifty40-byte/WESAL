package com.wesal.messenger

import com.wesal.messenger.core.util.BackendHealthStore
import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.MessagePlaneRouter
import com.wesal.messenger.core.util.MirrorMergeLogic
import com.wesal.messenger.core.util.PlaneSwitchLogic
import com.wesal.messenger.domain.model.MessagePlanePreference
import com.wesal.messenger.domain.model.PresenceRow
import com.wesal.messenger.domain.model.WesalUser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 26: the plane-switch repair. Pins the three properties the
 * owner's r25 verdict demanded of the «تحويل» screen:
 *
 *  1. The preference round-trip per class: the wire value a control
 *     writes is the value the stored-preference resolution returns
 *     (the LOCAL pick wins over the cached fleet value) and the
 *     value the class's router resolves — UI → store → router can
 *     never drift.
 *  2. The mark: a tap marks the tapped wire immediately
 *     (optimistic preference), and an unrecognized wire marks
 *     nothing.
 *  3. The switch: an explicit pin beats the health store for
 *     messages (r25 let a DOWN mark veto an explicit «Supabase»
 *     pick); «تلقائي» keeps the health rules. For presence, the
 *     SUPABASE pin makes the plane's presence speak first in the
 *     merge (r25: AUTO and SUPABASE were identical); calls already
 *     honored pins in r25 and stay pinned here as a regression
 *     guard.
 */
class R26LogicTest {

    private val healthy = BackendHealthStore.State()
    private val supabaseDown = BackendHealthStore.State(
        supabase = BackendHealthStore.BackendHealth(
            health = BackendHealthStore.Health.DOWN,
            sinceMs = 1_000L,
            nextProbeMs = 61_000L
        )
    )
    private val firestoreDead = BackendHealthStore.State(
        firestore = BackendHealthStore.BackendHealth(
            health = BackendHealthStore.Health.QUOTA_DEAD,
            sinceMs = 1_000L,
            nextProbeMs = 2_000L
        )
    )

    private val wires = listOf("auto", "firestore", "supabase")

    // ------------------------------------------------------------------
    // 1) Round-trip per class: write wire → stored resolution → router
    // ------------------------------------------------------------------

    @Test
    fun messagePlaneRoundTripPerWireValue() {
        for (wire in wires) {
            // The control writes exactly this wire…
            val normalized = MessagePlaneRouter.normalizeWireValue(wire)
            assertEquals(wire, normalized)
            // …the stored-preference resolution returns it even while
            // the cached fleet value still says something else (the
            // local pick is the UI's source of truth)…
            val pref = PlaneSwitchLogic.resolvedPreference(
                desiredWire = wire,
                docWire = "firestore",
                normalize = MessagePlaneRouter::normalizeWireValue
            )
            if (wire == "firestore") {
                assertEquals("firestore", pref.selectedWire)
            } else {
                assertEquals(wire, pref.selectedWire)
                assertFalse(pref.fleetSynced)
            }
            // …and the router resolves the same pick.
            val config = MessagePlaneRouter.configFromPlaneValue(pref.selectedWire)
            when (wire) {
                "auto" -> {
                    assertTrue(config.auto)
                    assertEquals(MessagePlaneRouter.Store.SUPABASE, config.primary)
                }
                "firestore" ->
                    assertEquals(MessagePlaneRouter.Store.FIRESTORE, config.primary)
                "supabase" ->
                    assertEquals(MessagePlaneRouter.Store.SUPABASE, config.primary)
            }
        }
    }

    @Test
    fun classPlaneRoundTripPerWireValue() {
        for (trafficClass in ClassPlaneRouter.TrafficClass.entries) {
            for (wire in wires) {
                val normalized = ClassPlaneRouter.normalizeWireValue(wire)
                assertEquals(wire, normalized)
                val pref = PlaneSwitchLogic.resolvedPreference(
                    desiredWire = wire,
                    docWire = "supabase",
                    normalize = ClassPlaneRouter::normalizeWireValue
                )
                if (wire == "supabase") {
                    assertEquals("supabase", pref.selectedWire)
                } else {
                    assertEquals(wire, pref.selectedWire)
                    assertFalse(pref.fleetSynced)
                }
                // Router side: the same wire parses to the posture the
                // pick names, and wireName(posture) writes it back —
                // the chain is closed.
                val config = ClassPlaneRouter.configFromWire(pref.selectedWire)
                assertEquals(wire, ClassPlaneRouter.wireName(config.posture))
                // The class consultations keyed on that posture:
                when (trafficClass) {
                    ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES -> {
                        assertEquals(
                            wire != "firestore",
                            ClassPlaneRouter.presenceMirrorArmed(config)
                        )
                        assertEquals(
                            wire == "supabase",
                            ClassPlaneRouter.presencePlanePrimary(config)
                        )
                    }
                    ClassPlaneRouter.TrafficClass.CALL_SIGNALING -> {
                        val order = ClassPlaneRouter.callCreateOrder(config, healthy)
                        when (wire) {
                            "firestore" -> assertEquals(
                                listOf(MessagePlaneRouter.Store.FIRESTORE), order
                            )
                            "supabase" -> assertEquals(
                                MessagePlaneRouter.Store.SUPABASE, order.first()
                            )
                            else -> assertEquals(
                                MessagePlaneRouter.Store.FIRESTORE, order.first()
                            )
                        }
                    }
                }
            }
        }
    }

    @Test
    fun storedResolutionFallsBackToFleetThenAuto() {
        // No local pick: the fleet value shows, marked as synced.
        val fromFleet = PlaneSwitchLogic.resolvedPreference(
            desiredWire = null,
            docWire = "supabase",
            normalize = MessagePlaneRouter::normalizeWireValue
        )
        assertEquals("supabase", fromFleet.selectedWire)
        assertTrue(fromFleet.fleetSynced)
        // Nothing stored anywhere: the designed default, unsynced.
        val fromNothing = PlaneSwitchLogic.resolvedPreference(
            desiredWire = null,
            docWire = null,
            normalize = MessagePlaneRouter::normalizeWireValue
        )
        assertEquals("auto", fromNothing.selectedWire)
        assertFalse(fromNothing.fleetSynced)
        // Garbage in the store can never surface as a selection.
        val fromGarbage = PlaneSwitchLogic.resolvedPreference(
            desiredWire = "banana",
            docWire = "also-not-a-plane",
            normalize = ClassPlaneRouter::normalizeWireValue
        )
        assertEquals("auto", fromGarbage.selectedWire)
    }

    // ------------------------------------------------------------------
    // 2) The mark: optimistic, wire-keyed, garbage-proof
    // ------------------------------------------------------------------

    @Test
    fun tapMarksImmediatelyFromLocalState() {
        val before = MessagePlanePreference(selectedWire = "auto", fleetSynced = true)
        val after = PlaneSwitchLogic.optimisticPreference(
            before, "supabase", MessagePlaneRouter::normalizeWireValue
        )
        assertEquals("supabase", after.selectedWire)
        assertTrue(PlaneSwitchLogic.isMarked(after, "supabase"))
        assertFalse(PlaneSwitchLogic.isMarked(after, "auto"))
        // Honest posture: a fresh local pick is not fleet-wide yet.
        assertFalse(after.fleetSynced)
    }

    @Test
    fun tapWithGarbageWireMarksNothing() {
        val before = MessagePlanePreference(selectedWire = "firestore", fleetSynced = true)
        val after = PlaneSwitchLogic.optimisticPreference(
            before, "not-a-server", ClassPlaneRouter::normalizeWireValue
        )
        assertSame(before, after)
    }

    // ------------------------------------------------------------------
    // 3) The switch: explicit pins beat health; auto keeps health rules
    // ------------------------------------------------------------------

    @Test
    fun explicitSupabasePinBeatsPlaneDownMark() {
        // r25 defect: primary=SUPABASE (explicit) + plane marked
        // DOWN → effectivePrimary silently stayed on Firestore.
        // Built through the production path: the config the router
        // actually holds after an admin picks «Supabase».
        val pinned = MessagePlaneRouter.configFromPlaneValue("supabase")
        assertTrue(pinned.explicit)
        assertEquals(
            MessagePlaneRouter.Store.SUPABASE,
            MessagePlaneRouter.effectivePrimary(pinned, supabaseDown)
        )
    }

    @Test
    fun explicitFirestorePinBeatsQuotaDeath() {
        val pinned = MessagePlaneRouter.configFromPlaneValue("firestore")
        assertTrue(pinned.explicit)
        assertEquals(
            MessagePlaneRouter.Store.FIRESTORE,
            MessagePlaneRouter.effectivePrimary(pinned, firestoreDead)
        )
    }

    @Test
    fun bareConfigKeepsStage2HealthRules() {
        // A config that did NOT come from an admin's pick (the dark
        // default shape) stays health-ruled — the stage-2 semantics
        // MessagePlaneRouterTest pins must not move.
        val bare = MessagePlaneRouter.PlaneConfig(MessagePlaneRouter.Store.SUPABASE)
        assertFalse(bare.explicit)
        assertEquals(
            MessagePlaneRouter.Store.FIRESTORE,
            MessagePlaneRouter.effectivePrimary(bare, supabaseDown)
        )
    }

    @Test
    fun autoPostureKeepsHealthRules() {
        val auto = MessagePlaneRouter.configFromPlaneValue(MessagePlaneRouter.WIRE_AUTO)
        assertTrue(auto.auto)
        // Healthy: the auto primary (Supabase) carries.
        assertEquals(
            MessagePlaneRouter.Store.SUPABASE,
            MessagePlaneRouter.effectivePrimary(auto, healthy)
        )
        // Plane down: health still rules under «تلقائي».
        assertEquals(
            MessagePlaneRouter.Store.FIRESTORE,
            MessagePlaneRouter.effectivePrimary(auto, supabaseDown)
        )
        // Firestore dead: the auto primary carries.
        assertEquals(
            MessagePlaneRouter.Store.SUPABASE,
            MessagePlaneRouter.effectivePrimary(auto, firestoreDead)
        )
    }

    // ------------------------------------------------------------------
    // 3b) Presence: the SUPABASE pin makes the plane speak first
    // ------------------------------------------------------------------

    private val now = 1_700_000_000_000L

    private fun firestorePeer() = WesalUser(
        uid = "peer1",
        displayName = "Firestore Name",
        isOnline = true,
        lastSeen = now - 10_000L,
        lastHeartbeatAt = now - 10_000L
    )

    private fun stalerPlanePresence() = PresenceRow(
        uid = "peer1",
        isOnline = false,
        lastSeenMs = now - 120_000L,
        heartbeatMs = now - 120_000L,
        activityType = "",
        activityChatId = ""
    )

    @Test
    fun autoMergeKeepsFresherFirestorePresence() {
        // r25 semantics under «تلقائي»: the staler plane row loses.
        val firestore = firestorePeer()
        val merged = MirrorMergeLogic.merge(
            firestore, null, stalerPlanePresence(), now, planePrimary = false
        )
        assertSame(firestore, merged)
    }

    @Test
    fun supabasePinMergeLetsPlanePresenceSpeakFirst() {
        // Under the explicit pin the plane row applies even though
        // Firestore's stamp is fresher: presence fields come from
        // the plane; display/registry fields stay Firestore's.
        val merged = MirrorMergeLogic.merge(
            firestorePeer(), null, stalerPlanePresence(), now, planePrimary = true
        )
        assertEquals("Firestore Name", merged?.displayName)
        assertEquals(false, merged?.isOnline)
        assertEquals(now - 120_000L, merged?.lastSeen)
        assertEquals(now - 120_000L, merged?.lastHeartbeatAt)
    }
}
