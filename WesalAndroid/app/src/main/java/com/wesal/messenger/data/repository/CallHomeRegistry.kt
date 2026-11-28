package com.wesal.messenger.data.repository

import com.wesal.messenger.core.util.MessagePlaneRouter
import com.wesal.messenger.data.local.UserPreferencesDataStore
import com.wesal.messenger.domain.model.PlaneCallHome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Failover stage 4 (r25): which home each live call lives on.
 *
 * A call exists on exactly ONE home (Firestore or the Supabase
 * plane) for its whole life — the create path picks the home and
 * every later operation for that call routes by this registry.
 * Firestore is the implicit default: only plane calls are recorded.
 *
 * The registry is persisted per account (DataStore) because a call
 * must keep routing correctly across a process restart mid-ring:
 * the listener service may be respawned while a plane call is still
 * ringing, and a Firestore lookup for that call id would find
 * nothing. Terminal transitions prune the entry; stale entries are
 * age-pruned by the store itself.
 */
@Singleton
class CallHomeRegistry @Inject constructor(
    private val prefs: UserPreferencesDataStore
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val homes = ConcurrentHashMap<String, PlaneCallHome>()

    @Volatile
    private var hydrated = false

    /** Loads the persisted plane-call homes once (idempotent, cheap after). */
    private suspend fun ensureHydrated() {
        if (hydrated) return
        synchronized(this) {
            if (hydrated) return
            hydrated = true
        }
        runCatching {
            for (home in prefs.planeCallHomes().values) {
                homes[home.callId] = home
            }
        }
    }

    /** Records [callId] as a plane call (memory immediately, disk async). */
    fun registerPlaneCall(callId: String, peerUid: String, isCaller: Boolean, startedAtMs: Long) {
        if (callId.isBlank()) return
        val home = PlaneCallHome(
            callId = callId,
            peerUid = peerUid,
            isCaller = isCaller,
            startedAtMs = startedAtMs
        )
        homes[callId] = home
        scope.launch { runCatching { prefs.putPlaneCallHome(home) } }
    }

    /** The home for [callId]; FIRESTORE unless the call is a known plane call. */
    suspend fun homeOf(callId: String): MessagePlaneRouter.Store {
        if (callId.isBlank()) return MessagePlaneRouter.Store.FIRESTORE
        ensureHydrated()
        return if (homes.containsKey(callId)) {
            MessagePlaneRouter.Store.SUPABASE
        } else {
            MessagePlaneRouter.Store.FIRESTORE
        }
    }

    /** Synchronous best-effort check for hot paths that already hydrated. */
    fun isPlaneCall(callId: String): Boolean = homes.containsKey(callId)

    /** Any live plane call known (drives the listener poller's engagement). */
    suspend fun hasAnyPlaneCall(): Boolean {
        ensureHydrated()
        return homes.isNotEmpty()
    }

    /** The recorded home entry (peer/direction), or null for Firestore calls. */
    suspend fun entry(callId: String): PlaneCallHome? {
        ensureHydrated()
        return homes[callId]
    }

    /** Drops a call's home (terminal transition / cleanup). */
    fun forget(callId: String) {
        if (homes.remove(callId) != null) {
            scope.launch { runCatching { prefs.removePlaneCallHome(callId) } }
        }
    }
}
