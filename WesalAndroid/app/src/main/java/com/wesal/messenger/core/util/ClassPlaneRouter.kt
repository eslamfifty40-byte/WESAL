package com.wesal.messenger.core.util

/**
 * Failover stages 3A + 4 (r25): per-class routing for the traffic
 * classes that gained a Supabase home after messages — presence +
 * profile reads, and call signaling.
 *
 * The owner's binding condition for the full migration (2026-11-28):
 * the app must never be tied to a single service — every class keeps
 * BOTH homes in play, one primary and one automatic fallback, so no
 * single quota can hold the whole app hostage. This router owns the
 * per-class decisions; [MessagePlaneRouter] keeps owning messages
 * (and the owner's Settings switch) untouched.
 *
 * Postures come from the fleet doc `system_config/message_plane`'s
 * per-class fields (`presencePlane` / `callPlane`), hydrated like the
 * message plane's value (DataStore cache at startup + live listener).
 * The fields are kill switches, not feature flags: absent or
 * unrecognized means AUTO, the designed dual-home behaviour.
 *
 * Class postures under AUTO:
 *  - PRESENCE_PROFILES: Firestore stays a writer (its presence stamp
 *    and the registry-adjacent user doc are the soak truth for older
 *    clients) and the Supabase mirror arm runs alongside it — mirror
 *    writes at the same PresenceWriteGate cadence, merged reads with
 *    the fresher stamp winning. While Firestore is dead the mirror
 *    is simply the only live home; nothing about the Firestore path
 *    changes.
 *  - CALL_SIGNALING: Firestore is primary (its listeners ring in
 *    ~1 s, which a poll cannot); the plane arm engages on failure —
 *    a call whose Firestore create dies with an infrastructure error
 *    is created on the plane instead, and the incoming-call pollers
 *    run while Firestore is unroutable or a plane call is known.
 *    A plane-homed call can therefore ring during an outage, where
 *    tonight's app cannot ring at all; while Firestore is healthy
 *    the plane arm spends zero invocations.
 *
 * Pure decisions over [BackendHealthStore.State] + the class config;
 * the process-wide live configs below are storage only, mirroring
 * [MessagePlaneRouter]'s shape.
 */
object ClassPlaneRouter {

    enum class TrafficClass { PRESENCE_PROFILES, CALL_SIGNALING }

    enum class Posture { AUTO, FIRESTORE, SUPABASE }

    data class ClassConfig(val posture: Posture = Posture.AUTO)

    /** In-call signaling poll cadence for plane-homed calls (state + candidates). */
    const val CALL_SIGNAL_POLL_MS: Long = 1_500L

    /** Incoming-call discovery poll while Firestore signaling is unroutable. */
    const val CALL_INBOX_POLL_OUTAGE_MS: Long = 10_000L

    /** Discovery poll cadence while merely engaged (mirrors the msg-inbox poller). */
    const val CALL_INBOX_POLL_ACTIVE_MS: Long = 90_000L
    const val CALL_INBOX_POLL_IDLE_MS: Long = 300_000L
    const val CALL_INBOX_BACKOFF_AFTER_MS: Long = 3_600_000L

    /** Disengaged pollers re-check their gate at this cadence, at zero invocation cost. */
    const val POLLER_DISENGAGED_MS: Long = 60_000L

    /**
     * Parses a per-class fleet-doc field. "firestore" pins the class
     * to Firestore (kill switch); "supabase" pins the plane primary
     * where the class supports it; anything else — including a
     * missing field — is AUTO.
     */
    fun configFromWire(raw: String?): ClassConfig =
        when (raw?.trim()?.lowercase()) {
            "firestore" -> ClassConfig(Posture.FIRESTORE)
            "supabase" -> ClassConfig(Posture.SUPABASE)
            else -> ClassConfig(Posture.AUTO)
        }

    fun wireName(posture: Posture): String = when (posture) {
        Posture.AUTO -> MessagePlaneRouter.WIRE_AUTO
        Posture.FIRESTORE -> "firestore"
        Posture.SUPABASE -> "supabase"
    }

    /**
     * Strict wire parsing for the admin controls (round 25 owner
     * addition): the three values the UI may write — "auto" /
     * "firestore" / "supabase" — or null for anything else. Unlike
     * [configFromWire] (which defaults garbage to AUTO for fleet-doc
     * tolerance), a control write must never silently reinterpret an
     * invalid pick. The accepted set is exactly [wireName]'s range,
     * so UI → DataStore → fleet doc → router can never drift.
     */
    fun normalizeWireValue(raw: String?): String? =
        when (raw?.trim()?.lowercase()) {
            "auto" -> "auto"
            "firestore" -> "firestore"
            "supabase" -> "supabase"
            else -> null
        }

    // ------------------------------------------------------------------
    // Presence + profiles class
    // ------------------------------------------------------------------

    /**
     * The mirror arm (mirror writes + read fallback) runs in AUTO and
     * SUPABASE postures; the FIRESTORE posture is the kill switch.
     * Health is deliberately NOT consulted here: the directory client
     * applies the §5.1 health contract per call (fast-fail while the
     * plane is DOWN and no probe is due), so a dark or dead plane
     * costs a bounded number of probes and Firestore carries the
     * class alone — tonight's behaviour.
     */
    fun presenceMirrorArmed(config: ClassConfig): Boolean =
        config.posture != Posture.FIRESTORE

    /**
     * Round 26: whether the plane is the PRIMARY home for this
     * class's presence — true only under an explicit SUPABASE
     * posture. In r25 AUTO and SUPABASE were behaviorally identical
     * here (mirror armed, fresher stamp wins), so the owner's
     * «Supabase» pick for presence/profiles switched nothing. Under
     * the pin, a plane presence row speaks FIRST for a user (the
     * merge applies it without the fresher-stamp comparison; the
     * freshness window still gates "online"), while «تلقائي» keeps
     * the fresher-stamp rule and «Firestore» keeps the kill switch.
     */
    fun presencePlanePrimary(config: ClassConfig): Boolean =
        config.posture == Posture.SUPABASE

    // ------------------------------------------------------------------
    // Call signaling class
    // ------------------------------------------------------------------

    /**
     * The ordered homes a NEW call tries. The first entry is
     * attempted; an infrastructure failure on it falls through to the
     * second (the composite repository owns that retry). Under AUTO
     * with a healthy Firestore this is [FIRESTORE, SUPABASE]; with
     * Firestore already known-dead the wasted Firestore attempt (and
     * its setup timeout) is skipped entirely.
     */
    fun callCreateOrder(
        config: ClassConfig,
        health: BackendHealthStore.State
    ): List<MessagePlaneRouter.Store> {
        val firestoreRoutable = BackendHealthStore.isRoutable(
            health, BackendHealthStore.Backend.FIRESTORE
        )
        return when (config.posture) {
            Posture.FIRESTORE -> listOf(MessagePlaneRouter.Store.FIRESTORE)
            Posture.SUPABASE -> listOf(
                MessagePlaneRouter.Store.SUPABASE,
                MessagePlaneRouter.Store.FIRESTORE
            )
            Posture.AUTO -> if (firestoreRoutable) {
                listOf(
                    MessagePlaneRouter.Store.FIRESTORE,
                    MessagePlaneRouter.Store.SUPABASE
                )
            } else {
                listOf(
                    MessagePlaneRouter.Store.SUPABASE,
                    MessagePlaneRouter.Store.FIRESTORE
                )
            }
        }
    }

    /**
     * Whether the incoming-call discovery pollers (listener service +
     * the routed repository's incoming flow) may spend invocations:
     * the class is not pinned to Firestore, AND (a plane call is
     * known to this device, OR the plane is the pinned primary, OR
     * Firestore signaling is currently unroutable). On a healthy day
     * with no plane calls this is false — zero invocations, exactly
     * the stage-2 engagement discipline.
     */
    fun callPollEngaged(
        config: ClassConfig,
        health: BackendHealthStore.State,
        hasKnownPlaneCall: Boolean
    ): Boolean {
        if (config.posture == Posture.FIRESTORE) return false
        if (hasKnownPlaneCall) return true
        if (config.posture == Posture.SUPABASE) return true
        return !BackendHealthStore.isRoutable(
            health, BackendHealthStore.Backend.FIRESTORE
        )
    }

    /**
     * Discovery poll cadence. While Firestore is unroutable the poll
     * is the ONLY ring path, so it tightens to
     * [CALL_INBOX_POLL_OUTAGE_MS] — a callee is found well inside the
     * 60 s no-answer window. Otherwise it mirrors the msg-inbox
     * poller: 90 s, backing off to 5 min after an hour without
     * change. The outage cadence is bounded by the outage itself.
     */
    fun callInboxPollIntervalMs(
        health: BackendHealthStore.State,
        unchangedMs: Long
    ): Long {
        val firestoreRoutable = BackendHealthStore.isRoutable(
            health, BackendHealthStore.Backend.FIRESTORE
        )
        if (!firestoreRoutable) return CALL_INBOX_POLL_OUTAGE_MS
        return if (unchangedMs < CALL_INBOX_BACKOFF_AFTER_MS) {
            CALL_INBOX_POLL_ACTIVE_MS
        } else {
            CALL_INBOX_POLL_IDLE_MS
        }
    }

    // ---- process-wide live configs (storage only; decisions stay pure) ----

    @Volatile
    private var livePresenceProfiles: ClassConfig = ClassConfig()

    @Volatile
    private var liveCallSignaling: ClassConfig = ClassConfig()

    fun currentConfig(trafficClass: TrafficClass): ClassConfig = when (trafficClass) {
        TrafficClass.PRESENCE_PROFILES -> livePresenceProfiles
        TrafficClass.CALL_SIGNALING -> liveCallSignaling
    }

    fun hydrateConfig(trafficClass: TrafficClass, config: ClassConfig) {
        when (trafficClass) {
            TrafficClass.PRESENCE_PROFILES -> livePresenceProfiles = config
            TrafficClass.CALL_SIGNALING -> liveCallSignaling = config
        }
    }
}
