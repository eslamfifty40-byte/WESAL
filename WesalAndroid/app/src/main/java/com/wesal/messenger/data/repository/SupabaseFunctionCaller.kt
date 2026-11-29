package com.wesal.messenger.data.repository

import com.google.firebase.auth.FirebaseAuth
import com.wesal.messenger.core.util.BackendHealthStore
import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.Constants
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Failure reported by a Supabase plane function (stages 3A/4). Same
 * shape as [SupabaseMessageException]: [errorCode] is the function's
 * stable machine code; callers branch on the code, never on text.
 */
class SupabasePlaneException(
    val errorCode: String,
    val httpStatus: Int,
    message: String = ""
) : Exception(message)

/**
 * The shared transport for the stage-3A/4 plane functions
 * (directory + call signaling), carrying the exact §5.1 health
 * contract [SupabaseMessageClient] established for the message
 * plane:
 * - transport failure / HTTP 5xx / `store_unavailable` reports to
 *   [BackendHealthStore] (Supabase DOWN, short probe ladder);
 * - while DOWN and the next probe is not yet due, calls fail fast
 *   with `store_unavailable` WITHOUT touching the network; a call
 *   made when a probe IS due acts as the probe and records its
 *   outcome;
 * - a 401 is NOT a health event: the Firebase token is
 *   force-refreshed once and the call retried once.
 *
 * The message client is deliberately NOT refactored onto this class:
 * it shipped in r23/r24 and its behaviour is frozen; this caller is
 * the same contract, independently implemented for the new planes.
 */
@Singleton
class SupabaseFunctionCaller @Inject constructor(
    private val auth: FirebaseAuth
) {

    private val functionsBase = Constants.SUPABASE_BASE_URL + "/functions/v1"

    /** Round 28: this transport's last pin-forced probe stamp (see
     * [BackendHealthStore.planeCallDecision]). */
    @Volatile
    private var lastPinAttemptMs: Long = 0L

    private companion object {
        /** Round 28: bound on the Firebase ID-token await. */
        const val TOKEN_FETCH_TIMEOUT_MS: Long = 10_000L
    }

    private data class HttpResult(val status: Int, val body: String)

    private fun request(
        function: String,
        jsonBody: JSONObject,
        token: String,
        readTimeoutMs: Int
    ): HttpResult {
        val c = URL("$functionsBase/$function").openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 10_000
            c.readTimeout = readTimeoutMs
            c.requestMethod = "POST"
            c.setRequestProperty("Authorization", "Bearer ${Constants.SUPABASE_ANON_KEY}")
            c.setRequestProperty("apikey", Constants.SUPABASE_ANON_KEY)
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            val payload = JSONObject(jsonBody.toString()).put("idToken", token)
            c.doOutput = true
            c.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val body = runCatching {
                stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
            }.getOrNull().orEmpty()
            return HttpResult(code, body)
        } finally {
            c.disconnect()
        }
    }

    private fun parseObject(body: String): JSONObject =
        runCatching { JSONObject(body) }.getOrDefault(JSONObject())

    private suspend fun freshToken(forceRefresh: Boolean): String {
        val user = auth.currentUser ?: throw SupabasePlaneException(
            "unauthenticated", 401, "Not signed in"
        )
        // Round 28: bounded await — a wedged FirebaseAuth token task
        // must surface as store-unavailable (callers fall back),
        // never hang the caller forever.
        val token = withTimeoutOrNull(TOKEN_FETCH_TIMEOUT_MS) {
            user.getIdToken(forceRefresh).await().token
        } ?: throw SupabasePlaneException(
            "store_unavailable", 0, "ID token fetch timed out"
        )
        return token
    }

    /**
     * One plane call with the §5.1 health contract applied. Returns
     * the function's `{ok:true, …}` body on success.
     * @throws SupabasePlaneException on every failure shape.
     */
    suspend fun callFunction(
        function: String,
        body: JSONObject,
        readTimeoutMs: Int = 20_000,
        trafficClass: ClassPlaneRouter.TrafficClass? = null
    ): JSONObject = withContext(Dispatchers.IO) {
        // Round 28: pin-aware gate, same rule as the message
        // transport ([BackendHealthStore.planeCallDecision]). The
        // caller's class decides whose pin counts; an unclassed call
        // accepts any live Supabase pin (the two r25 arms share this
        // transport and a pin for either must reach the network).
        val health = BackendHealthStore.currentState()
        val nowMs = System.currentTimeMillis()
        val explicitPin = when (trafficClass) {
            null ->
                ClassPlaneRouter.currentConfig(
                    ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES
                ).posture == ClassPlaneRouter.Posture.SUPABASE ||
                    ClassPlaneRouter.currentConfig(
                        ClassPlaneRouter.TrafficClass.CALL_SIGNALING
                    ).posture == ClassPlaneRouter.Posture.SUPABASE
            else ->
                ClassPlaneRouter.currentConfig(trafficClass).posture ==
                    ClassPlaneRouter.Posture.SUPABASE
        }
        val decision = BackendHealthStore.planeCallDecision(
            health, nowMs, explicitPin, lastPinAttemptMs
        )
        if (decision == BackendHealthStore.PlaneCallDecision.BLOCKED) {
            throw SupabasePlaneException("store_unavailable", 0, "Supabase down; probe not due")
        }
        val probing = decision == BackendHealthStore.PlaneCallDecision.PROBE
        if (probing && !BackendHealthStore.probeDue(
                health, BackendHealthStore.Backend.SUPABASE, nowMs
            )
        ) {
            lastPinAttemptMs = nowMs
        }

        fun onStoreFailure() {
            if (probing) {
                BackendHealthStore.recordProbeResult(
                    BackendHealthStore.Backend.SUPABASE, false
                )
            } else {
                BackendHealthStore.reportSupabaseFailure()
            }
        }

        var token = freshToken(forceRefresh = false)
        var retriedAuth = false
        while (true) {
            val res = try {
                request(function, body, token, readTimeoutMs)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                onStoreFailure()
                throw SupabasePlaneException("store_unavailable", 0, e.message.orEmpty())
            }
            val json = parseObject(res.body)
            val code = json.optString("error")
            when {
                res.status == 200 && json.optBoolean("ok") -> {
                    if (probing) {
                        BackendHealthStore.recordProbeResult(
                            BackendHealthStore.Backend.SUPABASE, true
                        )
                    }
                    return@withContext json
                }
                res.status == 401 || code == "unauthenticated" -> {
                    if (retriedAuth) {
                        throw SupabasePlaneException(
                            "unauthenticated", 401, json.optString("message")
                        )
                    }
                    retriedAuth = true
                    token = freshToken(forceRefresh = true)
                }
                res.status >= 500 || code == "store_unavailable" -> {
                    onStoreFailure()
                    throw SupabasePlaneException(
                        code.ifBlank { "store_unavailable" }, res.status,
                        json.optString("message")
                    )
                }
                else -> throw SupabasePlaneException(
                    code.ifBlank { "server_error" }, res.status, json.optString("message")
                )
            }
        }
        @Suppress("UNREACHABLE_CODE")
        throw SupabasePlaneException("server_error", 0)
    }
}
