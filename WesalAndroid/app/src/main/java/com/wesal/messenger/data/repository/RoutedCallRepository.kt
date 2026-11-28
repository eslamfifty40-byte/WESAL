package com.wesal.messenger.data.repository

import com.google.firebase.auth.FirebaseAuth
import com.wesal.messenger.core.util.BackendHealthStore
import com.wesal.messenger.core.util.CallPlaneLogic
import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.MessagePlaneRouter
import com.wesal.messenger.domain.model.CallRecord
import com.wesal.messenger.domain.model.CallStatus
import com.wesal.messenger.domain.model.ScheduledCallRecord
import com.wesal.messenger.domain.model.WesalUser
import com.wesal.messenger.domain.repository.CallRepository
import kotlinx.coroutines.delay
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Failover stage 4 (r25): the call-signaling router — the composite
 * [CallRepository] the app actually injects. [CallRepositoryImpl]
 * remains the Firestore arm, untouched; [SupabaseCallSignaling] is
 * the plane arm; [CallHomeRegistry] remembers which home each live
 * call lives on.
 *
 * The owner's binding condition for the migration: no traffic class
 * may depend on a single service. For calls the arrangement is:
 *  - AUTO (default): Firestore is primary (its listener rings in
 *    ~1–2 s; a poll cannot). A create that fails with a definitive
 *    infrastructure error — quota death, unavailable — falls through
 *    to the plane, and the health store's stickiness makes later
 *    creates go plane-first while Firestore is known-dead. A create
 *    that merely TIMES OUT never falls through: a timed-out write
 *    may still land, and a ghost Firestore copy of the call could
 *    ring the callee twice. The controller's setup timeout owns
 *    that case, exactly as before this router existed — so on its
 *    worst day a plane-routed call behaves like tonight's, never
 *    worse.
 *  - Every later operation for a call routes by its recorded home.
 *  - Incoming discovery merges both homes: the Firestore listener
 *    (unchanged) plus the plane inbox poller, engaged only while
 *    Firestore is unroutable, a plane call is known, or the class
 *    is pinned to the plane — zero plane invocations on a healthy
 *    Firestore day.
 *  - History / scheduled calls / history deletes stay Firestore —
 *    they are records, not signaling.
 */
@Singleton
class RoutedCallRepository @Inject constructor(
    private val auth: FirebaseAuth,
    private val firestoreArm: CallRepositoryImpl,
    private val signaling: SupabaseCallSignaling,
    private val registry: CallHomeRegistry
) : CallRepository {

    // ------------------------------------------------------------------
    // Create — the one place a home is chosen
    // ------------------------------------------------------------------

    override suspend fun initiateCall(
        callee: WesalUser,
        isVideo: Boolean,
        offerSdp: String
    ): Result<String> {
        val config = ClassPlaneRouter.currentConfig(
            ClassPlaneRouter.TrafficClass.CALL_SIGNALING
        )
        val health = BackendHealthStore.currentState()
        val order = ClassPlaneRouter.callCreateOrder(config, health)
        var firestoreFailure: Throwable? = null
        var planeFailure: Throwable? = null
        for (store in order) {
            when (store) {
                MessagePlaneRouter.Store.FIRESTORE -> {
                    val result = firestoreArm.initiateCall(callee, isVideo, offerSdp)
                    if (result.isSuccess) return result
                    val error = result.exceptionOrNull()
                    firestoreFailure = error
                    if (!CallPlaneLogic.isInfraFailure(error)) return result
                }
                MessagePlaneRouter.Store.SUPABASE -> {
                    val created = runCatching {
                        signaling.initiateCall(callee, isVideo, offerSdp)
                    }
                    if (created.isSuccess) {
                        val callId = created.getOrThrow()
                        registry.registerPlaneCall(
                            callId = callId,
                            peerUid = callee.uid,
                            isCaller = true,
                            startedAtMs = System.currentTimeMillis()
                        )
                        return Result.success(callId)
                    }
                    planeFailure = created.exceptionOrNull()
                }
            }
        }
        return Result.failure(
            firestoreFailure ?: planeFailure
                ?: IllegalStateException("call create failed on all homes")
        )
    }

    // ------------------------------------------------------------------
    // Observation
    // ------------------------------------------------------------------

    override fun observeCall(callId: String): Flow<CallRecord?> = flow {
        if (registry.homeOf(callId) == MessagePlaneRouter.Store.SUPABASE) {
            emitAll(signaling.observeCall(callId))
        } else {
            emitAll(firestoreArm.observeCall(callId))
        }
    }

    override fun observeRemoteIceCandidates(
        callId: String,
        listenForCaller: Boolean
    ): Flow<Triple<String, Int, String>> = flow {
        if (registry.homeOf(callId) == MessagePlaneRouter.Store.SUPABASE) {
            emitAll(signaling.observeRemoteCandidates(callId, listenForCaller))
        } else {
            emitAll(firestoreArm.observeRemoteIceCandidates(callId, listenForCaller))
        }
    }

    override fun observeIncomingCalls(): Flow<CallRecord?> = channelFlow {
        var firestoreLatest: CallRecord? = null
        var planeLatest: CallRecord? = null
        var lastEmitted: CallRecord? = null
        var emittedOnce = false
        val emitLock = Any()
        fun emitMerged() {
            // Two child collectors race here; the merge state is
            // guarded so emissions stay strictly deduped.
            synchronized(emitLock) {
                val merged = CallPlaneLogic.pickIncoming(firestoreLatest, planeLatest)
                if (!emittedOnce || merged != lastEmitted) {
                    emittedOnce = true
                    lastEmitted = merged
                    trySend(merged)
                }
            }
        }
        val firestoreJob = launch {
            firestoreArm.observeIncomingCalls().collect {
                firestoreLatest = it
                emitMerged()
            }
        }
        val planeJob = launch {
            var unchangedMs = 0L
            while (isActive) {
                val config = ClassPlaneRouter.currentConfig(
                    ClassPlaneRouter.TrafficClass.CALL_SIGNALING
                )
                val health = BackendHealthStore.currentState()
                val engaged = ClassPlaneRouter.callPollEngaged(
                    config, health, registry.hasAnyPlaneCall()
                )
                if (!engaged) {
                    delay(ClassPlaneRouter.POLLER_DISENGAGED_MS)
                    continue
                }
                val uid = auth.currentUser?.uid
                val rows = runCatching { signaling.pollInboxRows() }
                    .getOrDefault(emptyList())
                if (uid != null) {
                    // Register every plane call addressed to me on
                    // sight — the ring ack (from the activity or the
                    // listener service) routes by this registry.
                    for (row in rows) {
                        if (row.calleeId == uid && !registry.isPlaneCall(row.callId)) {
                            registry.registerPlaneCall(
                                callId = row.callId,
                                peerUid = row.callerId,
                                isCaller = false,
                                startedAtMs = row.startedAtMs
                            )
                        }
                    }
                    val now = System.currentTimeMillis()
                    val best = rows.mapNotNull { row ->
                        val record = row.toCallRecord()
                        if (isActionableIncomingCall(
                                calleeId = record.calleeId,
                                callerId = record.callerId,
                                status = record.status,
                                startedAt = record.startedAt,
                                uid = uid,
                                nowMs = now
                            )
                        ) {
                            record
                        } else {
                            null
                        }
                    }.maxByOrNull { it.startedAt }
                    val changed = best?.callId != planeLatest?.callId
                    planeLatest = best
                    emitMerged()
                    val interval = ClassPlaneRouter.callInboxPollIntervalMs(health, unchangedMs)
                    unchangedMs = if (changed) 0L else unchangedMs + interval
                    delay(interval)
                } else {
                    delay(ClassPlaneRouter.POLLER_DISENGAGED_MS)
                }
            }
        }
        awaitClose {
            firestoreJob.cancel()
            planeJob.cancel()
        }
    }

    // ------------------------------------------------------------------
    // Home-routed mutations
    // ------------------------------------------------------------------

    override suspend fun acknowledgeIncomingRing(callId: String): Result<Unit> =
        if (registry.homeOf(callId) == MessagePlaneRouter.Store.SUPABASE) {
            runCatching { signaling.acknowledgeRing(callId) }
        } else {
            firestoreArm.acknowledgeIncomingRing(callId)
        }

    override suspend fun submitAnswer(callId: String, answerSdp: String): Result<Unit> =
        if (registry.homeOf(callId) == MessagePlaneRouter.Store.SUPABASE) {
            runCatching { signaling.submitAnswer(callId, answerSdp) }
        } else {
            firestoreArm.submitAnswer(callId, answerSdp)
        }

    override suspend fun submitRestartOffer(callId: String, offerSdp: String): Result<Unit> =
        if (registry.homeOf(callId) == MessagePlaneRouter.Store.SUPABASE) {
            runCatching { signaling.submitRestartOffer(callId, offerSdp) }
        } else {
            firestoreArm.submitRestartOffer(callId, offerSdp)
        }

    override suspend fun requestIceRestart(callId: String): Result<Unit> =
        if (registry.homeOf(callId) == MessagePlaneRouter.Store.SUPABASE) {
            runCatching { signaling.requestIceRestart(callId) }
        } else {
            firestoreArm.requestIceRestart(callId)
        }

    override suspend fun addIceCandidate(
        callId: String,
        sdpMid: String,
        sdpMLineIndex: Int,
        candidate: String,
        fromCaller: Boolean
    ) {
        if (registry.homeOf(callId) == MessagePlaneRouter.Store.SUPABASE) {
            signaling.addCandidate(callId, sdpMid, sdpMLineIndex, candidate, fromCaller)
        } else {
            firestoreArm.addIceCandidate(callId, sdpMid, sdpMLineIndex, candidate, fromCaller)
        }
    }

    override suspend fun updateCallStatus(
        callId: String,
        status: CallStatus,
        durationSeconds: Long
    ) {
        if (registry.homeOf(callId) == MessagePlaneRouter.Store.SUPABASE) {
            // Best-effort like the Firestore arm (which swallows its
            // own failures); local cleanup happens regardless.
            runCatching { signaling.updateStatus(callId, status, durationSeconds) }
            if (CallPlaneLogic.isTerminal(status)) {
                signaling.forgetCall(callId)
                registry.forget(callId)
            }
        } else {
            firestoreArm.updateCallStatus(callId, status, durationSeconds)
        }
    }

    // ------------------------------------------------------------------
    // Records, not signaling — Firestore home, unchanged
    // ------------------------------------------------------------------

    override fun observeCallHistory(): Flow<List<CallRecord>> =
        firestoreArm.observeCallHistory()

    override suspend fun deleteCallForMe(callId: String): Result<Unit> =
        firestoreArm.deleteCallForMe(callId)

    override suspend fun deleteCallsForMe(callIds: List<String>): Result<Unit> =
        firestoreArm.deleteCallsForMe(callIds)

    override suspend fun clearCallHistoryForMe(): Result<Unit> =
        firestoreArm.clearCallHistoryForMe()

    override fun observeScheduledCalls(): Flow<List<ScheduledCallRecord>> =
        firestoreArm.observeScheduledCalls()

    override suspend fun scheduleCall(
        peer: WesalUser,
        isVideo: Boolean,
        scheduledAt: Long,
        note: String
    ): Result<ScheduledCallRecord> =
        firestoreArm.scheduleCall(peer, isVideo, scheduledAt, note)

    override suspend fun deleteScheduledCall(scheduleId: String): Result<Unit> =
        firestoreArm.deleteScheduledCall(scheduleId)
}
