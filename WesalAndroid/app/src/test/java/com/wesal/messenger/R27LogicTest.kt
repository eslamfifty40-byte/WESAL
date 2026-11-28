package com.wesal.messenger

import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.MessagePlaneRouter
import com.wesal.messenger.core.util.PlaneSwitchLogic
import com.wesal.messenger.core.util.ScreenshotProtectionPolicy
import com.wesal.messenger.domain.model.MessagePlanePreference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 27: the two owner orders on r26, pinned as pure logic.
 *
 *  A) The persistence no-stomp rules (his picks reverted to
 *     «تلقائي» on re-entry): a fleet-doc value may seed the local
 *     preference ONLY when no local pick exists, and the settle for
 *     a completed fleet write (cache + clear desired) may run ONLY
 *     while the outstanding pick is still the value that was
 *     written — a stale settle can never clear a newer pick.
 *
 *  B) The staged-vs-saved card model behind the per-class «حفظ»
 *     buttons: staging never moves the saved value; a save commits
 *     staged → saved; a refusal keeps the saved value and reverts
 *     the staging to it.
 *
 *  C) The admin screenshot exemption: applySecureFlag is the ONE
 *     FLAG_SECURE decision — admins never secured (any toggle),
 *     non-admins exactly as before.
 */
class R27LogicTest {

    private val wires = listOf("auto", "firestore", "supabase")

    // ------------------------------------------------------------------
    // A) No-stomp: doc seeding
    // ------------------------------------------------------------------

    @Test
    fun docSeedsOnlyWhenNoLocalPickExists() {
        for (wire in wires) {
            assertFalse(
                "an existing local pick ($wire) must block doc seeding (messages)",
                PlaneSwitchLogic.docSeedApplies(wire, MessagePlaneRouter::normalizeWireValue)
            )
            assertFalse(
                "an existing local pick ($wire) must block doc seeding (classes)",
                PlaneSwitchLogic.docSeedApplies(wire, ClassPlaneRouter::normalizeWireValue)
            )
        }
        // No pick stored: seeding is open.
        assertTrue(PlaneSwitchLogic.docSeedApplies(null, MessagePlaneRouter::normalizeWireValue))
        assertTrue(PlaneSwitchLogic.docSeedApplies(null, ClassPlaneRouter::normalizeWireValue))
        // Blank/garbage in the store is no pick at all: seeding stays open.
        assertTrue(PlaneSwitchLogic.docSeedApplies("", MessagePlaneRouter::normalizeWireValue))
        assertTrue(PlaneSwitchLogic.docSeedApplies("banana", ClassPlaneRouter::normalizeWireValue))
    }

    // ------------------------------------------------------------------
    // A) No-stomp: the settle guard
    // ------------------------------------------------------------------

    @Test
    fun settleRunsOnlyWhileThePickIsStillTheWrittenValue() {
        // The write carried the current pick: settle.
        assertTrue(
            PlaneSwitchLogic.settleApplies(
                currentDesiredWire = "supabase",
                writtenWire = "supabase",
                normalize = MessagePlaneRouter::normalizeWireValue
            )
        )
        assertTrue(
            PlaneSwitchLogic.settleApplies(
                currentDesiredWire = "auto",
                writtenWire = "auto",
                normalize = ClassPlaneRouter::normalizeWireValue
            )
        )
        // A NEWER pick landed after the write launched: the stale
        // settle must NOT run (it would clear the newer desired and
        // cache the older value over it).
        assertFalse(
            PlaneSwitchLogic.settleApplies(
                currentDesiredWire = "firestore",
                writtenWire = "supabase",
                normalize = MessagePlaneRouter::normalizeWireValue
            )
        )
        assertFalse(
            PlaneSwitchLogic.settleApplies(
                currentDesiredWire = "supabase",
                writtenWire = "firestore",
                normalize = ClassPlaneRouter::normalizeWireValue
            )
        )
        // Desired already gone (settled elsewhere): nothing to settle.
        assertFalse(
            PlaneSwitchLogic.settleApplies(
                currentDesiredWire = null,
                writtenWire = "supabase",
                normalize = MessagePlaneRouter::normalizeWireValue
            )
        )
        // A garbage written value can never settle anything.
        assertFalse(
            PlaneSwitchLogic.settleApplies(
                currentDesiredWire = "supabase",
                writtenWire = "banana",
                normalize = MessagePlaneRouter::normalizeWireValue
            )
        )
    }

    @Test
    fun newerPickSurvivesTheOlderWritesLateSettle() {
        // The owner's sequence, at the logic level: pick «supabase»
        // (desired=supabase, its fleet write launches, quota-dead so
        // it lands LATE), then pick «firestore» (desired=firestore).
        // The supabase write finally succeeds and its settle asks to
        // run — the guard refuses, and the stored resolution keeps
        // showing the NEWER pick over the older cached value.
        assertFalse(
            PlaneSwitchLogic.settleApplies(
                currentDesiredWire = "firestore",
                writtenWire = "supabase",
                normalize = MessagePlaneRouter::normalizeWireValue
            )
        )
        val pref = PlaneSwitchLogic.resolvedPreference(
            desiredWire = "firestore",
            docWire = "supabase",
            normalize = MessagePlaneRouter::normalizeWireValue
        )
        assertEquals("firestore", pref.selectedWire)
        assertFalse(pref.fleetSynced)
        // And the firestore write's own settle DOES apply when its
        // turn comes (desired still names it).
        assertTrue(
            PlaneSwitchLogic.settleApplies(
                currentDesiredWire = "firestore",
                writtenWire = "firestore",
                normalize = MessagePlaneRouter::normalizeWireValue
            )
        )
    }

    // ------------------------------------------------------------------
    // B) The staged-vs-saved card model
    // ------------------------------------------------------------------

    @Test
    fun cardOpensStagedExactlyAtTheSavedPick() {
        val state = PlaneSwitchLogic.cardStateFrom(
            MessagePlanePreference(selectedWire = "supabase", fleetSynced = true)
        )
        assertEquals("supabase", state.savedWire)
        assertEquals("supabase", state.stagedWire)
        assertTrue(state.fleetSynced)
        assertFalse(PlaneSwitchLogic.hasUnsavedPick(state))
    }

    @Test
    fun stagingMovesOnlyTheStagedValue() {
        val opened = PlaneSwitchLogic.cardStateFrom(
            MessagePlanePreference(selectedWire = "auto", fleetSynced = true)
        )
        val staged = PlaneSwitchLogic.stagePick(
            opened, "supabase", ClassPlaneRouter::normalizeWireValue
        )
        // The saved value is untouched until «حفظ».
        assertEquals("auto", staged.savedWire)
        assertEquals("supabase", staged.stagedWire)
        assertTrue(PlaneSwitchLogic.hasUnsavedPick(staged))
        // Staging back to the saved value leaves nothing to save.
        val backAgain = PlaneSwitchLogic.stagePick(
            staged, "auto", ClassPlaneRouter::normalizeWireValue
        )
        assertFalse(PlaneSwitchLogic.hasUnsavedPick(backAgain))
        // A garbage wire stages nothing.
        val garbage = PlaneSwitchLogic.stagePick(
            opened, "not-a-server", ClassPlaneRouter::normalizeWireValue
        )
        assertSame(opened, garbage)
    }

    @Test
    fun saveCommitsStagedToSaved() {
        val opened = PlaneSwitchLogic.cardStateFrom(
            MessagePlanePreference(selectedWire = "auto", fleetSynced = false)
        )
        val staged = PlaneSwitchLogic.stagePick(
            opened, "firestore", MessagePlaneRouter::normalizeWireValue
        )
        // The repository setter returns the committed preference;
        // committing it makes saved AND staged the pick — re-entering
        // the screen (cardStateFrom over the same stored preference)
        // shows exactly it.
        val committed = PlaneSwitchLogic.commitSaved(
            staged, MessagePlanePreference(selectedWire = "firestore", fleetSynced = false)
        )
        assertEquals("firestore", committed.savedWire)
        assertEquals("firestore", committed.stagedWire)
        assertFalse(PlaneSwitchLogic.hasUnsavedPick(committed))
        val reopened = PlaneSwitchLogic.cardStateFrom(
            MessagePlanePreference(selectedWire = "firestore", fleetSynced = false)
        )
        assertEquals(committed, reopened)
    }

    @Test
    fun refusedSaveKeepsTheSavedValue() {
        val opened = PlaneSwitchLogic.cardStateFrom(
            MessagePlanePreference(selectedWire = "supabase", fleetSynced = true)
        )
        val staged = PlaneSwitchLogic.stagePick(
            opened, "firestore", MessagePlaneRouter::normalizeWireValue
        )
        val refused = PlaneSwitchLogic.revertStaged(staged)
        assertEquals("supabase", refused.savedWire)
        assertEquals("supabase", refused.stagedWire)
        assertFalse(PlaneSwitchLogic.hasUnsavedPick(refused))
    }

    // ------------------------------------------------------------------
    // C) The admin screenshot exemption (the ONE FLAG_SECURE decision)
    // ------------------------------------------------------------------

    @Test
    fun adminIsNeverSecuredWhateverTheToggle() {
        assertFalse(ScreenshotProtectionPolicy.applySecureFlag(isAdmin = true, protectionToggleOn = true))
        assertFalse(ScreenshotProtectionPolicy.applySecureFlag(isAdmin = true, protectionToggleOn = false))
    }

    @Test
    fun nonAdminKeepsThePreviousBehavior() {
        assertTrue(ScreenshotProtectionPolicy.applySecureFlag(isAdmin = false, protectionToggleOn = true))
        assertFalse(ScreenshotProtectionPolicy.applySecureFlag(isAdmin = false, protectionToggleOn = false))
    }

    @Test
    fun exemptionComposesWithTheChatPolicy() {
        // Non-admin, toggle OFF, hidden chat: still secured (the
        // round-5 always-on cases survive the composition).
        val hiddenDecision = ScreenshotProtectionPolicy.shouldSecureChat(
            toggleEnabled = false, isHiddenChat = true, viewOnceViewerOpen = false
        )
        assertTrue(hiddenDecision)
        assertTrue(ScreenshotProtectionPolicy.applySecureFlag(false, hiddenDecision))
        // The same hidden chat for an admin: exempt — the owner can
        // screenshot the problem and send it.
        assertFalse(ScreenshotProtectionPolicy.applySecureFlag(true, hiddenDecision))
        // Non-admin, toggle OFF, ordinary chat: unsecured, as today.
        val plainDecision = ScreenshotProtectionPolicy.shouldSecureChat(
            toggleEnabled = false, isHiddenChat = false, viewOnceViewerOpen = false
        )
        assertFalse(ScreenshotProtectionPolicy.applySecureFlag(false, plainDecision))
    }
}
