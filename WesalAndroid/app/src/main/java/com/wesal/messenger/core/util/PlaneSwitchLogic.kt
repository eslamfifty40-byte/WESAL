package com.wesal.messenger.core.util

import com.wesal.messenger.domain.model.MessagePlanePreference

/**
 * Round 26: the pure state rules behind the dedicated «تحويل»
 * (plane switch) screen — the ONE place that decides what the
 * switch UI shows, so the marking behaviour is unit-testable and
 * cannot drift between the screen, the repository and the routers.
 *
 * The r25 defect this pins down: the selection the UI marks must be
 * the ON-DEVICE stored preference (the admin's local pick first,
 * the cached fleet value second), never a live Firestore listener —
 * and a tap must move the mark immediately, before any network work
 * resolves (the fleet write is background best-effort).
 */
object PlaneSwitchLogic {

    /**
     * Resolves the preference a surface displays from the two stored
     * values: the admin's outstanding local pick ([desiredWire])
     * wins; the last-seen fleet value ([docWire]) is next; the
     * designed default («تلقائي») is last. [normalize] is the owning
     * router's wire parser (MessagePlaneRouter / ClassPlaneRouter —
     * both accept exactly "auto" / "firestore" / "supabase").
     * [fleetSynced] is true only when a fleet value exists and no
     * local pick disagrees with it.
     */
    fun resolvedPreference(
        desiredWire: String?,
        docWire: String?,
        normalize: (String?) -> String?
    ): MessagePlanePreference {
        val desired = normalize(desiredWire)
        val docValue = normalize(docWire)
        return MessagePlanePreference(
            selectedWire = desired ?: docValue ?: MessagePlaneRouter.WIRE_AUTO,
            fleetSynced = docValue != null && (desired == null || desired == docValue)
        )
    }

    /**
     * The mark the instant a row is tapped: the tapped wire becomes
     * the selection NOW (same frame), and the posture line honestly
     * reads "not yet fleet-wide" until the repository confirms.
     * An unrecognized wire leaves the current preference untouched —
     * a control must never mark a value the router cannot resolve.
     */
    fun optimisticPreference(
        current: MessagePlanePreference,
        wireValue: String,
        normalize: (String?) -> String?
    ): MessagePlanePreference {
        val normalized = normalize(wireValue) ?: return current
        return current.copy(selectedWire = normalized, fleetSynced = false)
    }

    /** True when [wireValue] is the option a row should render as marked. */
    fun isMarked(preference: MessagePlanePreference, wireValue: String): Boolean =
        preference.selectedWire == wireValue

    // ------------------------------------------------------------------
    // Round 27: the no-stomp rules (owner verdict on r26: a saved pick
    // reverted to «تلقائي» on re-entry). An explicit LOCAL pick is
    // authoritative on its device; stored state may move TOWARD the
    // pick, never over it.
    // ------------------------------------------------------------------

    /**
     * True when a fleet-doc value may SEED the local preference: only
     * when NO local pick exists. A stored value that does not parse
     * ([normalize] → null) is no pick at all, so seeding stays open.
     * The doc is written FROM a local pick; it never writes OVER one.
     */
    fun docSeedApplies(
        desiredWire: String?,
        normalize: (String?) -> String?
    ): Boolean = normalize(desiredWire) == null

    /**
     * True when the settle for a completed fleet write of
     * [writtenWire] may run (cache the value + clear the desired):
     * only while the outstanding local pick is STILL exactly the
     * value that was written. If the admin has since picked something
     * else (the desired now names a different wire), the stale settle
     * must not clear the newer pick or cache the older value over it —
     * the newer pick's own write/settle follows in its turn.
     */
    fun settleApplies(
        currentDesiredWire: String?,
        writtenWire: String,
        normalize: (String?) -> String?
    ): Boolean {
        val written = normalize(writtenWire) ?: return false
        return normalize(currentDesiredWire) == written
    }

    // ------------------------------------------------------------------
    // Round 27: the per-card staged-vs-saved model behind the «حفظ»
    // (Save) button. Tapping an option moves ONLY the staged value;
    // the saved value (the repository's stored preference) changes
    // only through a successful save. Leaving the screen without
    // saving changes nothing; a refused save keeps the saved value
    // and reverts the staging to it.
    // ------------------------------------------------------------------

    /** One card's state: the committed [savedWire] + the [stagedWire] being edited. */
    data class PlaneCardState(
        val savedWire: String,
        val stagedWire: String,
        val fleetSynced: Boolean = false
    )

    /** A card's opening state: staged starts exactly at the saved value. */
    fun cardStateFrom(preference: MessagePlanePreference): PlaneCardState =
        PlaneCardState(
            savedWire = preference.selectedWire,
            stagedWire = preference.selectedWire,
            fleetSynced = preference.fleetSynced
        )

    /**
     * A tap on an option: moves the STAGED value only — the saved
     * value is untouched until «حفظ» commits. An unrecognized wire
     * stages nothing (the same garbage-proofing as the r26 mark).
     */
    fun stagePick(
        state: PlaneCardState,
        wireValue: String,
        normalize: (String?) -> String?
    ): PlaneCardState {
        val normalized = normalize(wireValue) ?: return state
        return state.copy(stagedWire = normalized)
    }

    /** True when the staged value differs from the saved one (Save is meaningful). */
    fun hasUnsavedPick(state: PlaneCardState): Boolean =
        state.stagedWire != state.savedWire

    /**
     * A successful save: the repository's returned preference becomes
     * BOTH the saved and the staged value — re-entering the screen
     * (or re-reading the store) shows exactly this pick.
     */
    fun commitSaved(
        state: PlaneCardState,
        saved: MessagePlanePreference
    ): PlaneCardState = cardStateFrom(saved)

    /** A refused save: the saved value stands; the staging reverts to it. */
    fun revertStaged(state: PlaneCardState): PlaneCardState =
        state.copy(stagedWire = state.savedWire)
}
