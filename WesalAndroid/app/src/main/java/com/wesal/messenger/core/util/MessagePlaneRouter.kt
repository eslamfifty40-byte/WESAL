package com.wesal.messenger.core.util

/**
 * Failover design §5.1/§5.2: pure routing decisions for the dual-backend
 * message plane, over [BackendHealthStore] state + the plane config.
 *
 * Stage 2 posture — the router is ACTIVE. Send paths, merged reads and
 * outbox replay all consult these decisions (the config now comes from
 * `system_config/message_plane`, hydrated into [currentConfig]). The
 * dark-launch property is preserved by the config, not by observation:
 * with the doc absent or `plane="firestore"` and Firestore healthy,
 * every decision resolves to Firestore and behavior is byte-identical
 * to the pre-plane app; Supabase carries traffic only when the doc
 * flips the primary or Firestore's health fails.
 */
object MessagePlaneRouter {

    enum class Store { FIRESTORE, SUPABASE }

    /**
     * The plane config the router consults.
     *
     * Round 23: [auto] marks the «تلقائي» posture — the designed
     * failover default (design §5.1/§9.3): no admin-pinned preference;
     * the system runs the failover design as intended, i.e. Supabase
     * carries message traffic while it is routable (it has no daily
     * cap) and Firestore is the fallback. [primary] therefore carries
     * SUPABASE for an auto config; the flag exists so surfaces can
     * tell "the system posture" apart from an admin's explicit
     * Supabase pin, and so later stages can extend auto per data kind.
     * Routing math is [effectivePrimary] either way — health always
     * rules: a down primary falls to the other store.
     */
    data class PlaneConfig(
        val primary: Store = Store.FIRESTORE,
        val auto: Boolean = false,
        /**
         * Round 26: true only when [primary] came from an admin's
         * EXPLICIT wire pick ("firestore" / "supabase" via
         * [configFromPlaneValue]). The dark default (missing doc)
         * and bare constructions stay health-ruled — the stage-2
         * semantics the router tests pin.
         */
        val explicit: Boolean = false
    )

    /** Wire value of the «تلقائي» posture in the plane doc / cache. */
    const val WIRE_AUTO: String = "auto"

    fun other(store: Store): Store = when (store) {
        Store.FIRESTORE -> Store.SUPABASE
        Store.SUPABASE -> Store.FIRESTORE
    }

    private fun backendOf(store: Store): BackendHealthStore.Backend = when (store) {
        Store.FIRESTORE -> BackendHealthStore.Backend.FIRESTORE
        Store.SUPABASE -> BackendHealthStore.Backend.SUPABASE
    }

    /**
     * The effective primary for new writes.
     *
     * Round 26 (owner verdict on r25: «مش بيتحول عليه»): an
     * admin's EXPLICIT pin ([PlaneConfig.explicit] — a config parsed
     * from an actual "firestore" / "supabase" pick) is honored as
     * the first attempt regardless of the health store — a plane
     * once marked DOWN by a single transport failure no longer
     * silently vetoes the owner's explicit «Supabase» pick until a
     * probe happens to succeed. The pin is an attempt ORDER, not a
     * death pact: the send path's per-send discovery (ChatRepository
     * §5.2 rule 3) still falls through to the other store on an
     * infrastructure failure, so a pinned-but-dead store costs one
     * failed attempt, never a lost message. «تلقائي» and the dark
     * default keep the r23–r25 health rules below: the configured
     * primary while it is routable; else the other store while IT
     * is routable; else the configured primary (attempts then
     * discover and report, exactly as they do today — design §5.1).
     */
    fun effectivePrimary(config: PlaneConfig, health: BackendHealthStore.State): Store {
        if (config.explicit) return config.primary
        if (BackendHealthStore.isRoutable(health, backendOf(config.primary))) {
            return config.primary
        }
        val fallback = other(config.primary)
        if (BackendHealthStore.isRoutable(health, backendOf(fallback))) {
            return fallback
        }
        return config.primary
    }

    /**
     * §5.2 rule 5: outbox replay re-runs the router instead of
     * remembering the store originally chosen. The store a previous
     * attempt targeted (the [PendingOutboxMessage.attemptedStore] hint)
     * is where the existence check runs while that store is routable —
     * a message that landed there must not be re-sent anywhere.
     * Otherwise the current effective primary decides.
     */
    fun replayTarget(
        attemptedStore: Store?,
        config: PlaneConfig,
        health: BackendHealthStore.State
    ): Store {
        if (attemptedStore != null &&
            BackendHealthStore.isRoutable(health, backendOf(attemptedStore))
        ) {
            return attemptedStore
        }
        return effectivePrimary(config, health)
    }

    /** Wire name persisted on [com.wesal.messenger.domain.model.PendingOutboxMessage.attemptedStore]. */
    fun wireName(store: Store): String = when (store) {
        Store.FIRESTORE -> "firestore"
        Store.SUPABASE -> "supabase"
    }

    fun storeFromWire(name: String?): Store? = when (name?.trim()?.lowercase()) {
        "firestore" -> Store.FIRESTORE
        "supabase" -> Store.SUPABASE
        else -> null
    }

    /**
     * Normalizes a raw plane wire value (doc field, DataStore cache,
     * switch selection) to one of "auto" / "firestore" / "supabase",
     * or null when unrecognized.
     */
    fun normalizeWireValue(raw: String?): String? =
        when (raw?.trim()?.lowercase()) {
            WIRE_AUTO -> WIRE_AUTO
            "firestore" -> "firestore"
            "supabase" -> "supabase"
            else -> null
        }

    /**
     * Parses the `system_config/message_plane` doc's `plane` field
     * (§9.3). Anything unrecognized — including a missing doc, the
     * dark-launch state — means Firestore primary: the plane lights
     * only on an explicit value. Round 23 adds "auto" (§9.3's router
     * mode): the designed failover posture, Supabase-preferred under
     * the same health rules as an explicit Supabase pin.
     */
    fun configFromPlaneValue(raw: String?): PlaneConfig =
        when (normalizeWireValue(raw)) {
            WIRE_AUTO -> PlaneConfig(primary = Store.SUPABASE, auto = true)
            // Round 26: an admin's explicit wire pick is a PIN
            // (explicit = true) — effectivePrimary honors it ahead
            // of the health store. Anything unrecognized stays the
            // health-ruled dark default.
            "supabase" -> PlaneConfig(primary = Store.SUPABASE, explicit = true)
            "firestore" -> PlaneConfig(primary = Store.FIRESTORE, explicit = true)
            else -> PlaneConfig(primary = Store.FIRESTORE)
        }

    // ---- process-wide live config (storage only; decisions stay pure) ----
    //
    // Stage 2: the config is fed from `system_config/message_plane`
    // (read at startup, listened to by UserRepositoryImpl, cached in
    // DataStore for cold starts) and hydrated here so every consumer —
    // repositories, the outbox replay sites, the listener service —
    // routes on the same value without re-reading the doc.

    @Volatile
    private var liveConfig: PlaneConfig = PlaneConfig()

    fun currentConfig(): PlaneConfig = liveConfig

    /** Restores/feeds the live config (startup cache + doc listener). */
    fun hydrateConfig(config: PlaneConfig) {
        liveConfig = config
    }
}
