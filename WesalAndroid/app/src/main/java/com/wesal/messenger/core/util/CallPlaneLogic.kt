package com.wesal.messenger.core.util

import com.google.firebase.firestore.FirebaseFirestoreException
import com.wesal.messenger.domain.model.CallRecord
import com.wesal.messenger.domain.model.CallStatus
import com.wesal.messenger.domain.model.PlaneIceCandidate

/**
 * Failover stage 4 (r25): the pure decisions of the call-signaling
 * plane arm — which failures may reroute a call, when a call is
 * finished, how polled ICE candidates merge against the seq cursor,
 * and which plane's ringing call the UI shows when both planes can
 * speak. The transport (SupabaseCallClient) and the routing
 * (RoutedCallRepository) stay thin over these.
 */
object CallPlaneLogic {

    /** Statuses after which no signaling for the call may change anything. */
    fun isTerminal(status: CallStatus): Boolean =
        status == CallStatus.ENDED ||
            status == CallStatus.REJECTED ||
            status == CallStatus.MISSED

    /**
     * Whether a Firestore signaling failure is an INFRASTRUCTURE
     * failure (the backend did not answer) rather than a verdict
     * about the caller — the design §3.2 pair, keyed by code NAME via
     * [BackendHealthStore.isFirestoreInfraCode], exactly as the
     * health store keys its own reports. Only these failures may
     * reroute a call to the other home: a PERMISSION_DENIED must
     * surface as tonight's honest failure, never be laundered into a
     * plane call the rules meant to refuse.
     */
    fun isInfraFailure(error: Throwable?): Boolean {
        val codeName = (error as? FirebaseFirestoreException)?.code?.name
        return BackendHealthStore.isFirestoreInfraCode(codeName)
    }

    /**
     * Merges one polled candidate page against the reader's seq
     * cursor: returns the candidates strictly newer than the cursor
     * (in seq order — the function's order is authoritative) and the
     * advanced cursor. Re-polled rows at or below the cursor are
     * dropped, so a candidate is applied to the peer connection
     * exactly once.
     */
    fun freshCandidates(
        cursor: Long,
        page: List<PlaneIceCandidate>
    ): Pair<List<PlaneIceCandidate>, Long> {
        val fresh = page.filter { it.seq > cursor && it.candidate.isNotBlank() }
            .sortedBy { it.seq }
        val advanced = maxOf(cursor, page.maxOfOrNull { it.seq } ?: cursor)
        return fresh to advanced
    }

    /**
     * The incoming call the UI rings for when both planes report
     * one: the most recently started actionable call wins; a tie
     * keeps the Firestore call (the primary home). A call lives on
     * exactly one home by construction, so in practice at most one
     * side is non-null — this only arbitrates the discovery overlap
     * window.
     */
    fun pickIncoming(firestore: CallRecord?, plane: CallRecord?): CallRecord? =
        when {
            firestore == null -> plane
            plane == null -> firestore
            plane.startedAt > firestore.startedAt -> plane
            else -> firestore
        }
}
