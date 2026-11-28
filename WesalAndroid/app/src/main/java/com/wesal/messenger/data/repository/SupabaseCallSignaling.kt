package com.wesal.messenger.data.repository

import com.google.firebase.auth.FirebaseAuth
import com.wesal.messenger.core.util.CallPlaneLogic
import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.domain.model.CallRecord
import com.wesal.messenger.domain.model.CallStatus
import com.wesal.messenger.domain.model.PlaneCallRow
import com.wesal.messenger.domain.model.PlaneIceCandidate
import com.wesal.messenger.domain.model.WesalUser
import com.wesal.messenger.domain.repository.UserRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/** Plane row → the [CallRecord] the whole call stack already speaks. */
internal fun PlaneCallRow.toCallRecord(): CallRecord = CallRecord(
    callId = callId,
    callerId = callerId,
    callerName = callerName,
    callerAvatarUrl = callerAvatarUrl,
    callerVerified = callerVerified,
    calleeId = calleeId,
    calleeName = calleeName,
    calleeAvatarUrl = calleeAvatarUrl,
    calleeVerified = calleeVerified,
    isVideo = isVideo,
    status = CallStatus.fromRaw(status),
    calleeRingingAck = calleeRingingAck,
    ringingAt = ringingAtMs,
    offerSdp = offerSdp,
    answerSdp = answerSdp,
    iceRestartGeneration = iceRestartGeneration,
    iceRestartRequestedAt = iceRestartRequestedAtMs,
    startedAt = startedAtMs,
    endedAt = endedAtMs,
    durationSeconds = durationSeconds
)

/**
 * Failover stage 4 (r25): the Supabase signaling arm — everything
 * [RoutedCallRepository] needs to run a call whose home is the plane.
 * Mirrors [CallRepositoryImpl]'s semantics operation for operation
 * (same caller stamp chain, same lifecycle transitions); only the
 * transport differs.
 *
 * The plane has no realtime channel in this design (the design's
 * connection-ceiling objection stands), so observation is polling:
 * [ClassPlaneRouter.CALL_SIGNAL_POLL_MS] for an open call, and the
 * listener service's backoff poll for the callee inbox. A plane call
 * therefore signals a beat slower than a Firestore listener call —
 * which is exactly why AUTO keeps Firestore primary while it is
 * healthy and the plane is the outage home.
 *
 * Known cosmetic limit vs the Firestore arm: a plane call writes no
 * Firestore chat call-log line («📞 مكالمة…») — that log lives in the
 * chats store and its write path is Firestore-only. The call itself,
 * its history row on the calls surface aside, is unaffected.
 */
@Singleton
class SupabaseCallSignaling @Inject constructor(
    private val auth: FirebaseAuth,
    private val userRepository: UserRepository,
    private val client: SupabaseCallClient
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    // ------------------------------------------------------------------
    // Create — mirrors CallRepositoryImpl.initiateCall's stamping
    // ------------------------------------------------------------------

    /**
     * Creates the call on the plane and returns its id. The caller
     * stamp follows the round-11 chain exactly (parsed own doc via
     * [UserRepository.getUserOnce] — which itself falls back to the
     * directory mirror under quota death — through
     * [resolveCallerStampName], never blank). The raw-snapshot
     * fallback leg of the Firestore chain is intentionally absent:
     * under the conditions this arm exists for, that read is dead
     * anyway, and getUserOnce already merges every on-device source.
     */
    suspend fun initiateCall(callee: WesalUser, isVideo: Boolean, offerSdp: String): String {
        val callerUid = auth.currentUser?.uid ?: error("Not authenticated")
        val callerUser = runCatching { userRepository.getUserOnce(callerUid) }.getOrNull()
        val stampedCallerName = resolveCallerStampName(
            displayName = callerUser?.displayName?.takeIf { it.isNotBlank() },
            publicId = callerUser?.publicId?.takeIf { it.isNotBlank() }
        )
        val calleeHandle = callee.publicId.takeIf { it.isNotBlank() }?.let { "@$it" }.orEmpty()
        val callId = UUID.randomUUID().toString()
        val payload = JSONObject()
        payload.put("callId", callId)
        payload.put("calleeId", callee.uid)
        payload.put("callerName", stampedCallerName)
        payload.put("callerAvatarUrl", callerUser?.photoUrl.orEmpty())
        payload.put("callerVerified", callerUser?.isVerified ?: false)
        payload.put("calleeName", callee.displayName.ifBlank { calleeHandle.ifBlank { "WESAL User" } })
        payload.put("calleeAvatarUrl", callee.photoUrl)
        payload.put("calleeVerified", callee.isVerified)
        payload.put("isVideo", isVideo)
        payload.put("offerSdp", offerSdp)
        payload.put("startedAtMs", System.currentTimeMillis())
        client.createCall(payload)
        return callId
    }

    // ------------------------------------------------------------------
    // Lifecycle mutations
    // ------------------------------------------------------------------

    /** Callee-side ring ack: CONNECTING → RINGING + ack + ringing stamp (server-guarded). */
    suspend fun acknowledgeRing(callId: String) {
        client.updateCall(
            callId, "ackRing",
            mapOf("ringingAtMs" to System.currentTimeMillis())
        )
    }

    /** Callee answer: answer SDP + ACTIVE (server rejects once terminal). */
    suspend fun submitAnswer(callId: String, answerSdp: String) {
        client.updateCall(callId, "answer", mapOf("answerSdp" to answerSdp))
    }

    /** Caller ICE-restart offer via the guarded atomic RPC (bumps generation server-side). */
    suspend fun submitRestartOffer(callId: String, offerSdp: String) {
        client.updateCall(callId, "restartOffer", mapOf("offerSdp" to offerSdp))
    }

    /** Participant restart request: stamps iceRestartRequestedAtMs (server no-ops on terminal). */
    suspend fun requestIceRestart(callId: String) {
        client.updateCall(
            callId, "requestRestart",
            mapOf("requestedAtMs" to System.currentTimeMillis())
        )
    }

    /** Status write incl. duration; terminal stamps endedAt + clears SDPs server-side. */
    suspend fun updateStatus(callId: String, status: CallStatus, durationSeconds: Long) {
        client.updateCall(
            callId, "status",
            mapOf("status" to status.raw, "durationSeconds" to durationSeconds)
        )
    }

    // ------------------------------------------------------------------
    // ICE candidates — batched writes, polled reads
    // ------------------------------------------------------------------

    private class CandidateSink {
        val queue = ArrayDeque<PlaneIceCandidate>()
        var flushJob: Job? = null
    }

    private val sinks = ConcurrentHashMap<String, CandidateSink>()

    /**
     * Queues a local candidate; flushed in batches (800 ms / 10) —
     * the same order of cadence as the Firestore arm's per-candidate
     * writes, at a fraction of the invocations. [fromCaller] is the
     * sender's role as the interface reports it; the function
     * re-derives the role from the token and never trusts this value.
     * Failures are swallowed after the attempt, exactly like the
     * Firestore arm (a lost batch is recovered by ICE retransmits /
     * restart, never by blocking the call).
     */
    fun addCandidate(
        callId: String,
        sdpMid: String,
        sdpMLineIndex: Int,
        candidate: String,
        @Suppress("UNUSED_PARAMETER") fromCaller: Boolean
    ) {
        val sink = sinks.computeIfAbsent(callId) { CandidateSink() }
        synchronized(sink) {
            sink.queue.addLast(
                PlaneIceCandidate(
                    sdpMid = sdpMid,
                    sdpMLineIndex = sdpMLineIndex,
                    candidate = candidate
                )
            )
            if (sink.flushJob?.isActive != true) {
                val immediate = sink.queue.size >= CANDIDATE_BATCH_MAX
                sink.flushJob = scope.launch {
                    if (!immediate) delay(CANDIDATE_BATCH_DELAY_MS)
                    flushCandidates(callId, sink)
                }
            }
        }
    }

    private suspend fun flushCandidates(callId: String, sink: CandidateSink) {
        while (true) {
            val batch: List<PlaneIceCandidate> = synchronized(sink) {
                if (sink.queue.isEmpty()) return
                val take = minOf(sink.queue.size, CANDIDATE_BATCH_MAX)
                List(take) { sink.queue.removeFirst() }
            }
            val sent = runCatching { client.addCandidates(callId, batch) }.isSuccess
            if (!sent) return
        }
    }

    /** Drops a call's batching state (terminal). */
    fun forgetCall(callId: String) {
        sinks.remove(callId)?.let { sink ->
            synchronized(sink) {
                sink.flushJob?.cancel()
                sink.queue.clear()
            }
        }
    }

    // ------------------------------------------------------------------
    // Observation — polling flows
    // ------------------------------------------------------------------

    /**
     * Polls one call's row. Emits on change; on a terminal row emits
     * it once and completes; when the row disappears after being seen
     * (defensive — the functions never delete rows) emits a
     * synthesized ENDED and completes; a row that never appears emits
     * null once (the doc-missing semantics of the Firestore arm).
     * Transport errors are swallowed and retried on the next tick —
     * the flow never throws into the call controller.
     */
    fun observeCall(callId: String): Flow<CallRecord?> = flow {
        var last: CallRecord? = null
        var seenRow = false
        while (true) {
            val result = runCatching {
                client.pollCall(callId, afterSeq = 0L, listenForCaller = true)
            }.getOrNull()
            if (result == null) {
                delay(ClassPlaneRouter.CALL_SIGNAL_POLL_MS)
                continue
            }
            val row = result.call
            if (row == null) {
                if (seenRow) {
                    last?.let { emit(it.copy(status = CallStatus.ENDED)) }
                } else {
                    emit(null)
                }
                return@flow
            }
            seenRow = true
            val record = row.toCallRecord()
            if (record != last) {
                emit(record)
                last = record
            }
            if (CallPlaneLogic.isTerminal(record.status)) {
                return@flow
            }
            delay(ClassPlaneRouter.CALL_SIGNAL_POLL_MS)
        }
    }

    /**
     * Polls the peer's candidates for one call. [listenForCaller]
     * selects which side's candidates to stream — the same rule as
     * the Firestore arm. Emits (sdpMid, sdpMLineIndex, candidate)
     * triples, deduped by the server sequence cursor.
     */
    fun observeRemoteCandidates(
        callId: String,
        listenForCaller: Boolean
    ): Flow<Triple<String, Int, String>> = flow {
        var cursor = 0L
        while (true) {
            val result = runCatching {
                client.pollCall(callId, afterSeq = cursor, listenForCaller = listenForCaller)
            }.getOrNull()
            if (result == null) {
                delay(ClassPlaneRouter.CALL_SIGNAL_POLL_MS)
                continue
            }
            val (fresh, advanced) = CallPlaneLogic.freshCandidates(cursor, result.candidates)
            cursor = advanced
            for (candidate in fresh) {
                emit(Triple(candidate.sdpMid, candidate.sdpMLineIndex, candidate.candidate))
            }
            val row = result.call
            if (row == null) {
                if (cursor > 0L) return@flow
            } else if (CallPlaneLogic.isTerminal(CallStatus.fromRaw(row.status))) {
                return@flow
            }
            delay(ClassPlaneRouter.CALL_SIGNAL_POLL_MS)
        }
    }

    /** The listener service's inbox poll (raw rows; the service maps + judges them). */
    suspend fun pollInboxRows(): List<PlaneCallRow> = client.pollInbox()

    private companion object {
        const val CANDIDATE_BATCH_MAX: Int = 10
        const val CANDIDATE_BATCH_DELAY_MS: Long = 800L
    }
}
