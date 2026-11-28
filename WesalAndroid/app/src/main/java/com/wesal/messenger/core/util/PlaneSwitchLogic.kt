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
}
