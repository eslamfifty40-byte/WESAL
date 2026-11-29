package com.wesal.messenger.data.repository

import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.domain.model.PlaneCallRow
import com.wesal.messenger.domain.model.PlaneIceCandidate
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Failover stage 4 (r25): the Supabase call-signaling plane client —
 * the call-plane sibling of [SupabaseMessageClient], built on the
 * same §5.1 health contract transport ([SupabaseFunctionCaller],
 * which injects the Firebase ID token into every body).
 *
 * All transport goes through the deployed Pattern-A Edge Functions
 * (call-create / call-update / call-candidates / call-poll), which
 * verify the token server-side and write with the service role; the
 * client never touches a table directly.
 *
 * DARK-SAFE: until the functions are deployed, every call here fails
 * with a plane error that the health store turns into the DOWN
 * fast-fail — the routed repository treats the plane as absent and
 * the Firestore path behaves exactly as before.
 */
@Singleton
class SupabaseCallClient @Inject constructor(
    private val caller: SupabaseFunctionCaller
) {

    /** One call-poll page: the call row (null once gone) plus its new candidates. */
    data class PollResult(
        val call: PlaneCallRow?,
        val candidates: List<PlaneIceCandidate>,
        val maxSeq: Long
    )

    /**
     * Creates the call row on the plane (body: { call: {...} }, the
     * function's contract). Returns the raw response root:
     * { callId, existed } — `existed = true` means the same call id
     * was already there from THIS caller (idempotent retry), which
     * the routed repository treats as success.
     */
    suspend fun createCall(callPayload: JSONObject): JSONObject {
        val body = JSONObject()
        body.put("call", callPayload)
        return caller.callFunction("call-create", body,
            trafficClass = ClassPlaneRouter.TrafficClass.CALL_SIGNALING)
    }

    /** One lifecycle mutation (op: ackRing / answer / restartOffer / requestRestart / status). */
    suspend fun updateCall(callId: String, op: String, fields: Map<String, Any?>): JSONObject {
        val body = JSONObject()
        body.put("callId", callId)
        body.put("op", op)
        for ((key, value) in fields) {
            when (value) {
                null -> body.put(key, JSONObject.NULL)
                is Boolean -> body.put(key, value)
                is Number -> body.put(key, value)
                else -> body.put(key, value.toString())
            }
        }
        return caller.callFunction("call-update", body,
            trafficClass = ClassPlaneRouter.TrafficClass.CALL_SIGNALING)
    }

    /** Appends a batch of local ICE candidates (server stamps the sender's true role). */
    suspend fun addCandidates(callId: String, batch: List<PlaneIceCandidate>): JSONObject {
        val arr = JSONArray()
        for (c in batch) {
            val item = JSONObject()
            item.put("sdpMid", c.sdpMid)
            item.put("sdpMLineIndex", c.sdpMLineIndex)
            item.put("candidate", c.candidate)
            arr.put(item)
        }
        val body = JSONObject()
        body.put("callId", callId)
        body.put("candidates", arr)
        return caller.callFunction("call-candidates", body,
            trafficClass = ClassPlaneRouter.TrafficClass.CALL_SIGNALING)
    }

    /** The callee inbox: recent CONNECTING/RINGING rows addressed to the caller. */
    suspend fun pollInbox(): List<PlaneCallRow> {
        val body = JSONObject()
        body.put("mode", "inbox")
        val root = caller.callFunction("call-poll", body,
            trafficClass = ClassPlaneRouter.TrafficClass.CALL_SIGNALING)
        val arr = root.optJSONArray("calls") ?: return emptyList()
        val out = ArrayList<PlaneCallRow>(arr.length())
        for (i in 0 until arr.length()) {
            arr.optJSONObject(i)?.let { out.add(it.toPlaneCallRow()) }
        }
        return out
    }

    /**
     * One call's state + the peer-side candidates newer than
     * [afterSeq]. `call` is null when the row is gone — the routed
     * repository maps that to the terminal ENDED emission.
     */
    suspend fun pollCall(
        callId: String,
        afterSeq: Long,
        listenForCaller: Boolean
    ): PollResult {
        val body = JSONObject()
        body.put("mode", "call")
        body.put("callId", callId)
        body.put("afterCandidateSeq", afterSeq)
        body.put("listenForCaller", listenForCaller)
        val root = caller.callFunction("call-poll", body,
            trafficClass = ClassPlaneRouter.TrafficClass.CALL_SIGNALING)
        val call = root.optJSONObject("call")?.toPlaneCallRow()
        val arr = root.optJSONArray("candidates")
        val candidates = ArrayList<PlaneIceCandidate>()
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                candidates.add(
                    PlaneIceCandidate(
                        seq = item.optLong("seq", 0L),
                        sdpMid = item.optString("sdpMid", ""),
                        sdpMLineIndex = item.optInt("sdpMLineIndex", 0),
                        candidate = item.optString("candidate", "")
                    )
                )
            }
        }
        return PollResult(
            call = call,
            candidates = candidates,
            maxSeq = root.optLong("maxSeq", afterSeq)
        )
    }

    companion object {
        /** JSONObject → [PlaneCallRow]; keys are the call-poll function's row contract. */
        internal fun JSONObject.toPlaneCallRow(): PlaneCallRow = PlaneCallRow(
            callId = optString("callId", ""),
            callerId = optString("callerId", ""),
            callerName = optString("callerName", ""),
            callerAvatarUrl = optString("callerAvatarUrl", ""),
            callerVerified = optBoolean("callerVerified", false),
            calleeId = optString("calleeId", ""),
            calleeName = optString("calleeName", ""),
            calleeAvatarUrl = optString("calleeAvatarUrl", ""),
            calleeVerified = optBoolean("calleeVerified", false),
            isVideo = optBoolean("isVideo", false),
            status = optString("status", "ENDED"),
            calleeRingingAck = optBoolean("calleeRingingAck", false),
            ringingAtMs = optLong("ringingAtMs", 0L),
            offerSdp = optString("offerSdp", ""),
            answerSdp = optString("answerSdp", ""),
            iceRestartGeneration = optLong("iceRestartGeneration", 0L),
            iceRestartRequestedAtMs = optLong("iceRestartRequestedAtMs", 0L),
            startedAtMs = optLong("startedAtMs", 0L),
            endedAtMs = optLong("endedAtMs", 0L),
            durationSeconds = optLong("durationSeconds", 0L)
        )
    }
}
