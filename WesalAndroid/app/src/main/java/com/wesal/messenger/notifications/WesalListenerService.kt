package com.wesal.messenger.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.wesal.messenger.MainActivity
import com.wesal.messenger.R
import com.wesal.messenger.calls.CallActionReceiver
import com.wesal.messenger.calls.CallActivity
import com.wesal.messenger.calls.IncomingCallActivity
import com.wesal.messenger.core.util.BackendHealthStore
import com.wesal.messenger.core.util.CallTimeoutLogic
import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.Constants
import com.wesal.messenger.core.util.MessagePlaneRouter
import com.wesal.messenger.data.local.AppUserSettings
import com.wesal.messenger.data.local.UserPreferencesDataStore
import com.wesal.messenger.data.repository.isActionableIncomingCall
import com.wesal.messenger.data.repository.toCallRecord
import com.wesal.messenger.domain.model.CallStatus
import com.wesal.messenger.domain.repository.ChatRepository
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject

/**
 * Persistent listener service: the no-push-server notification path.
 *
 * Cloud Functions cannot be deployed on this Firebase project, so nothing can send
 * FCM data messages and [WesalFirebaseMessagingService] never fires while the app is
 * dead. This service is the free, server-less substitute: while the user is signed in
 * it keeps exactly two Firestore listeners alive —
 *
 *  1. incoming calls for the current user (same query as
 *     `CallRepositoryImpl.observeIncomingCalls`), surfaced as the same full-screen /
 *     audible incoming-call notification the FCM path posts, reusing
 *     [IncomingCallActivity] and [CallActionReceiver];
 *  2. the user's chats list, diffed on `lastMessageTime`/`lastMessageSenderId`, so a
 *     genuinely new incoming message posts a normal message notification.
 *
 * Privacy/behaviour rules mirror the FCM path and the chat list:
 *  - hidden chats never produce a notification (not even a silent one);
 *  - per-chat muted chats (`mutedBy`) and — when the user keeps archived chats
 *    muted — archived chats are skipped;
 *  - the user's own messages never notify;
 *  - the per-type global toggles (messages / groups / calls) are respected;
 *  - while the app is in the foreground nothing is posted: the in-app UI already
 *    surfaces incoming calls (MainViewModel.incomingCall) and unread badges.
 *
 * Battery: two listeners, no polling, no partial wake locks. The service stops on
 * sign-out and rebinds its listeners when the signed-in account changes.
 */
@AndroidEntryPoint
class WesalListenerService : Service() {

    @Inject lateinit var auth: FirebaseAuth
    @Inject lateinit var firestore: FirebaseFirestore
    @Inject lateinit var prefs: UserPreferencesDataStore
    @Inject lateinit var callRepository: com.wesal.messenger.domain.repository.CallRepository
    @Inject lateinit var chatRepository: ChatRepository

    /** Failover stage 4 (r25): the Supabase call-signaling plane arm + the call-home registry. */
    @Inject lateinit var callSignaling: com.wesal.messenger.data.repository.SupabaseCallSignaling
    @Inject lateinit var callHomeRegistry: com.wesal.messenger.data.repository.CallHomeRegistry

    /** Failover stage 2 (§6): the Supabase-plane inbox poller job + its connectivity trigger. */
    private var planePollerJob: Job? = null
    private var planeConnectivityCallback: android.net.ConnectivityManager.NetworkCallback? = null

    /** Failover stage 4 (r25): the plane call poller job + its own seen/acked tracking sets. */
    private var planeCallPollerJob: Job? = null
    private val planeSeenCallIds = mutableSetOf<String>()
    private val planeRingAckedCallIds = mutableSetOf<String>()

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var latestSettings: AppUserSettings = AppUserSettings()

    private var authStateListener: FirebaseAuth.AuthStateListener? = null
    private var boundUid: String? = null
    private var callsRegistration: ListenerRegistration? = null
    private var chatsRegistration: ListenerRegistration? = null

    /** Call ids that already produced (or deliberately skipped) a notification. Main-thread confined. */
    private val seenCallIds = mutableSetOf<String>()

    /**
     * Round 11 (item 3): call ids whose ringing acknowledgement this service
     * has already stamped. Until now ONLY IncomingCallActivity acked — so
     * when the full-screen intent could not fire (Android 14+ background
     * restrictions) and the call was presented by THIS service's
     * notification alone, the call doc stayed CONNECTING forever and the
     * caller's honest state never advanced to «يرن». The service IS a
     * callee-side presentation surface, so it acks on first sight of an
     * actionable call — before the foreground/settings checks below,
     * because the ack means "the callee side received the call", not
     * "a notification was posted".
     */
    private val ringAckedCallIds = mutableSetOf<String>()

    /** Last observed (lastMessageTime, lastMessageSenderId) per chat. Main-thread confined. */
    private val chatBaseline = mutableMapOf<String, Pair<Long, String>>()
    private var chatsBaselineReady = false

    private val userNameCache = ConcurrentHashMap<String, String>()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureSystemChannel()
        startForegroundNotification()
        serviceScope.launch {
            prefs.settingsFlow.collect { latestSettings = it }
        }
        val listener = FirebaseAuth.AuthStateListener { fa ->
            onAuthChanged(fa.currentUser?.uid)
        }
        authStateListener = listener
        auth.addAuthStateListener(listener)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (auth.currentUser == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    override fun onDestroy() {
        authStateListener?.let { runCatching { auth.removeAuthStateListener(it) } }
        authStateListener = null
        removeListeners()
        serviceScope.cancel()
        super.onDestroy()
    }

    // ------------------------------------------------------------------ auth / binding

    private fun onAuthChanged(uid: String?) {
        if (uid == null) {
            removeListeners()
            boundUid = null
            stopSelf()
            return
        }
        if (uid == boundUid) return
        bindListeners(uid)
    }

    private fun bindListeners(uid: String) {
        removeListeners()
        boundUid = uid
        seenCallIds.clear()
        ringAckedCallIds.clear()
        planeSeenCallIds.clear()
        planeRingAckedCallIds.clear()
        chatBaseline.clear()
        chatsBaselineReady = false
        userNameCache.clear()

        // R6 FIX: same rules-provability bug as CallRepositoryImpl.observeIncomingCalls —
        // the calls read rule is `uid in resource.data.participants`, which a
        // `calleeId == uid` LIST query cannot prove, so this listener was rejected with
        // PERMISSION_DENIED and silently swallowed (err -> return), meaning NO
        // background incoming-call notification/ring ever fired. Query on the
        // array-contains constraint the rule can prove and filter callee/status
        // client-side in handleCallsSnapshot instead.
        callsRegistration = firestore.collection(Constants.COLLECTION_CALLS)
            .whereArrayContains("participants", uid)
            .addSnapshotListener { snap, err ->
                if (err != null || snap == null) {
                    if (err != null) {
                        android.util.Log.e("WesalListener", "calls listener error: ${err.message}", err)
                    }
                    return@addSnapshotListener
                }
                handleCallsSnapshot(uid, snap.documents)
            }

        chatsRegistration = firestore.collection(Constants.COLLECTION_CHATS)
            .whereArrayContains("participantIds", uid)
            .addSnapshotListener { snap, err ->
                if (err != null || snap == null) return@addSnapshotListener
                handleChatsSnapshot(uid, snap.documents)
            }

        // Failover stage 2 (§6): background notifications for messages
        // homed on the Supabase plane — the Firestore chats listener
        // above never sees them.
        startPlaneInboxPoller(uid)

        // Failover stage 4 (r25): background ringing for calls homed
        // on the Supabase plane — the Firestore calls listener above
        // never sees them either.
        startPlaneCallPoller(uid)
    }

    private fun removeListeners() {
        runCatching { callsRegistration?.remove() }
        runCatching { chatsRegistration?.remove() }
        callsRegistration = null
        chatsRegistration = null
        planePollerJob?.cancel()
        planePollerJob = null
        planeCallPollerJob?.cancel()
        planeCallPollerJob = null
        planeConnectivityCallback?.let { callback ->
            runCatching {
                (getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager)
                    ?.unregisterNetworkCallback(callback)
            }
        }
        planeConnectivityCallback = null
    }

    // ------------------------------------------------------------------ incoming calls

    private data class RingingCall(
        val callId: String,
        val callerId: String,
        val callerName: String,
        val callerAvatar: String,
        val callerVerified: Boolean,
        val isVideo: Boolean
    )

    private fun handleCallsSnapshot(uid: String, docs: List<com.google.firebase.firestore.DocumentSnapshot>) {
        val cutoff = System.currentTimeMillis() - CALL_RING_WINDOW_MS
        val ringing = docs.mapNotNull { doc ->
            val startedAt = doc.getLong("startedAt") ?: 0L
            val callerId = doc.getString("callerId").orEmpty()
            // R6: the query now returns every call I participate in (see bindListeners);
            // only calls actually addressed to me and still ringing are actionable here.
            if (doc.getString("calleeId").orEmpty() != uid) return@mapNotNull null
            val statusRaw = doc.getString("status").orEmpty()
            if (statusRaw != CallStatus.CONNECTING.raw && statusRaw != CallStatus.RINGING.raw) {
                return@mapNotNull null
            }
            if (startedAt < cutoff || callerId.isBlank() || callerId == uid) return@mapNotNull null
            RingingCall(
                callId = doc.id,
                callerId = callerId,
                callerName = doc.getString("callerName").orEmpty(),
                callerAvatar = doc.getString("callerAvatarUrl").orEmpty(),
                callerVerified = doc.getBoolean("callerVerified") ?: false,
                isVideo = doc.getBoolean("isVideo") ?: false
            )
        }
        processRingingCalls(ringing, seenCallIds, ringAckedCallIds)
    }

    /**
     * The shared ringing tail behind [handleCallsSnapshot] and the
     * stage-4 plane call poller: ring-ack every actionable call on
     * first sight, cancel the notifications of calls that stopped
     * ringing, and present the rest — through the very same
     * notification path for both homes. Each source passes its OWN
     * seen/acked sets so a call's lifecycle on one home never cancels
     * or double-presents the other home's calls.
     */
    private fun processRingingCalls(
        ringing: List<RingingCall>,
        seenSet: MutableSet<String>,
        ackedSet: MutableSet<String>
    ) {
        val currentIds = ringing.map { it.callId }.toSet()

        // Round 11 (item 3): stamp the callee-side ringing ack for every
        // actionable call the moment this service first sees it — the
        // caller's «جاري الاتصال» → «يرن» transition depends on it, and the
        // repository transaction is idempotent (CONNECTING → RINGING only,
        // callee-only), so a duplicate ack from IncomingCallActivity is a
        // no-op.
        for (call in ringing) {
            if (ackedSet.add(call.callId)) {
                serviceScope.launch {
                    runCatching { callRepository.acknowledgeIncomingRing(call.callId) }
                }
            }
        }
        ackedSet.retainAll(currentIds)

        // Calls that stopped ringing (answered, rejected, timed out, caller hung up):
        // their notification must go away.
        val manager = getSystemService(NotificationManager::class.java)
        for (endedId in seenSet - currentIds) {
            runCatching { manager?.cancel(endedId.hashCode()) }
        }
        seenSet.retainAll(currentIds)

        for (call in ringing) {
            if (call.callId in seenSet) continue
            seenSet += call.callId
            if (!latestSettings.notificationsCalls) continue
            if (isAppInForeground()) continue // MainActivity drives the in-app ringing UI.
            val ringtoneUri = latestSettings.callRingtoneUri.trim()
            if (call.callerName.isNotBlank()) {
                showIncomingCallNotification(call, ringtoneUri)
            } else {
                // Round 9 (item 5): the call doc carried no caller name (older
                // caller build, or a caller doc with blank displayName/publicId)
                // — resolve the name from the caller's user doc (same cached
                // lookup the chat notifications use) instead of ringing with a
                // blank identity.
                serviceScope.launch {
                    val resolved = resolveUserName(call.callerId)
                    showIncomingCallNotification(call.copy(callerName = resolved), ringtoneUri)
                }
            }
        }
    }

    // ------------------------------------------------------------------
    // Failover stage 4 (r25): Supabase-plane call poller.
    //
    // Calls homed on the Supabase signaling plane never touch a
    // Firestore call doc, so the calls listener above cannot ring
    // them. While the call class is ENGAGED on the plane (Firestore
    // signaling unroutable, a plane call known on this device, or
    // the class pinned to the plane) this loop polls the call inbox
    // on the ClassPlaneRouter cadence — 10 s during an outage, so a
    // call placed into a quota-dead Firestore still rings inside the
    // 60 s no-answer window — and feeds the rows through the very
    // same processRingingCalls tail as the Firestore listener. While
    // disengaged the loop only re-checks the gate once a minute:
    // zero function invocations on a healthy day.
    // ------------------------------------------------------------------

    private fun startPlaneCallPoller(uid: String) {
        planeCallPollerJob?.cancel()
        planeCallPollerJob = serviceScope.launch {
            var unchangedMs = 0L
            while (isActive) {
                val config = ClassPlaneRouter.currentConfig(
                    ClassPlaneRouter.TrafficClass.CALL_SIGNALING
                )
                val health = BackendHealthStore.currentState()
                val engaged = ClassPlaneRouter.callPollEngaged(
                    config, health, callHomeRegistry.hasAnyPlaneCall()
                )
                if (!engaged) {
                    delay(ClassPlaneRouter.POLLER_DISENGAGED_MS)
                    continue
                }
                val changed = runCatching { pollPlaneCallsOnce(uid) }
                    .getOrDefault(false)
                val interval = ClassPlaneRouter.callInboxPollIntervalMs(health, unchangedMs)
                unchangedMs = if (changed) 0L else unchangedMs + interval
                delay(interval)
            }
        }
    }

    /**
     * One plane-call poll round. Returns true when the actionable
     * ringing set is non-empty (keeps the cadence tight). Every row
     * addressed to me is home-registered BEFORE the ack/presentation
     * tail runs — both route through the registry.
     */
    private suspend fun pollPlaneCallsOnce(uid: String): Boolean {
        val rows = callSignaling.pollInboxRows()
        val now = System.currentTimeMillis()
        val ringing = rows.mapNotNull { row ->
            if (row.calleeId != uid) return@mapNotNull null
            if (!callHomeRegistry.isPlaneCall(row.callId)) {
                callHomeRegistry.registerPlaneCall(
                    callId = row.callId,
                    peerUid = row.callerId,
                    isCaller = false,
                    startedAtMs = row.startedAtMs
                )
            }
            val record = row.toCallRecord()
            if (!isActionableIncomingCall(
                    calleeId = record.calleeId,
                    callerId = record.callerId,
                    status = record.status,
                    startedAt = record.startedAt,
                    uid = uid,
                    nowMs = now
                )
            ) {
                return@mapNotNull null
            }
            RingingCall(
                callId = row.callId,
                callerId = row.callerId,
                callerName = row.callerName,
                callerAvatar = row.callerAvatarUrl,
                callerVerified = row.callerVerified,
                isVideo = row.isVideo
            )
        }
        processRingingCalls(ringing, planeSeenCallIds, planeRingAckedCallIds)
        return ringing.isNotEmpty()
    }

    /** Mirrors the FCM path: exactly one audible ringing source per call. */
    private fun showIncomingCallNotification(call: RingingCall, customRingtoneUri: String) {
        val notifId = call.callId.hashCode()
        val callIntent = Intent(this, IncomingCallActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(IncomingCallActivity.EXTRA_CALL_ID, call.callId)
            putExtra(IncomingCallActivity.EXTRA_CALLER_UID, call.callerId)
            putExtra(IncomingCallActivity.EXTRA_CALLER_NAME, call.callerName)
            putExtra(IncomingCallActivity.EXTRA_CALLER_AVATAR, call.callerAvatar)
            putExtra(IncomingCallActivity.EXTRA_CALLER_VERIFIED, call.callerVerified)
            putExtra(IncomingCallActivity.EXTRA_IS_VIDEO, call.isVideo)
        }
        val fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            notifId,
            callIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val answerIntent = CallActivity.createIncomingAnswerIntent(
            context = this,
            callId = call.callId,
            peerName = call.callerName,
            peerAvatar = call.callerAvatar,
            isVideo = call.isVideo,
            peerVerified = call.callerVerified,
            peerUid = call.callerId
        ).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val answerPendingIntent = PendingIntent.getActivity(
            this,
            notifId + 1,
            answerIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val rejectIntent = Intent(this, CallActionReceiver::class.java).apply {
            action = CallActionReceiver.ACTION_REJECT_CALL
            putExtra(CallActionReceiver.EXTRA_CALL_ID, call.callId)
        }
        val rejectPendingIntent = PendingIntent.getBroadcast(
            this,
            notifId + 2,
            rejectIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val manager = getSystemService(NotificationManager::class.java) ?: return

        val fullScreenAvailable = canUseFullScreenIntent(manager)
        val builder = if (fullScreenAvailable) {
            // Silent channel: IncomingCallActivity opens and plays the ringtone itself.
            NotificationCompat.Builder(this, Constants.CHANNEL_CALLS)
                .setSilent(true)
                .setFullScreenIntent(fullScreenPendingIntent, true)
        } else {
            // The notification itself rings on the (possibly per-tone) audible channel.
            NotificationCompat.Builder(this, ToneChannels.ensureAudibleCallChannel(this, customRingtoneUri))
                .setContentIntent(fullScreenPendingIntent)
                .setTimeoutAfter(INCOMING_CALL_RING_TIMEOUT_MS)
                .apply {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                        val uri = customRingtoneUri.takeIf { it.isNotBlank() }
                            ?.let { runCatching { Uri.parse(it) }.getOrNull() }
                            ?: android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE)
                        setSound(uri)
                    }
                }
        }
        val notification = builder
            .setSmallIcon(R.drawable.ic_wesal_notification)
            .setContentTitle(call.callerName.ifBlank { getString(R.string.app_name) })
            .setContentText(if (call.isVideo) "مكالمة فيديو واردة" else "مكالمة صوتية واردة")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "رفض", rejectPendingIntent)
            .addAction(android.R.drawable.ic_menu_call, "رد", answerPendingIntent)
            .build()

        if (!fullScreenAvailable) {
            // Round 12 (addendum A): a notification sound plays exactly
            // ONCE unless FLAG_INSISTENT is set — the no-FSI fallback was
            // a single beep followed by silence. With the flag, the
            // ringtone loops until the call is answered, rejected or the
            // ring timeout ends the notification, like a real call.
            notification.flags = notification.flags or android.app.Notification.FLAG_INSISTENT
        }

        runCatching { manager.notify(notifId, notification) }
    }

    /** Android 14+ can deny full-screen intents; before that the declared permission suffices. */
    private fun canUseFullScreenIntent(manager: NotificationManager): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
            runCatching { manager.canUseFullScreenIntent() }.getOrDefault(true)
    }

    // ------------------------------------------------------------------ new messages

    private fun handleChatsSnapshot(uid: String, docs: List<com.google.firebase.firestore.DocumentSnapshot>) {
        val settings = latestSettings
        val now = System.currentTimeMillis()
        val presentIds = mutableSetOf<String>()

        for (doc in docs) {
            val chatId = doc.id
            @Suppress("UNCHECKED_CAST")
            val deletedBy = (doc.get("deletedForUsers") as? List<String>).orEmpty()
            if (deletedBy.contains(uid)) {
                chatBaseline.remove(chatId)
                continue
            }
            presentIds += chatId

            val lastTime = doc.getLong("lastMessageTime") ?: 0L
            val lastSenderId = doc.getString("lastMessageSenderId").orEmpty()
            val previous = chatBaseline[chatId]
            chatBaseline[chatId] = lastTime to lastSenderId

            // The first snapshot after (re)binding only establishes the baseline.
            // After that, a chat notifies when its latest message is new: either the
            // chat itself just appeared with a fresh incoming message, or its
            // lastMessageTime strictly advanced past the baseline with someone
            // else as the sender.
            if (!chatsBaselineReady) continue
            val isNewIncoming = if (previous == null) {
                lastSenderId.isNotBlank() && lastSenderId != uid
            } else {
                lastTime > previous.first && lastSenderId.isNotBlank() && lastSenderId != uid
            }
            if (!isNewIncoming) continue
            if (now - lastTime > MESSAGE_FRESH_WINDOW_MS) continue

            // Privacy + preference gates (mirror the FCM path and the chat list).
            if (settings.hiddenChatIds.contains(chatId)) continue
            @Suppress("UNCHECKED_CAST")
            val mutedBy = (doc.get("mutedBy") as? Map<String, Boolean>).orEmpty()
            if (mutedBy[uid] == true) continue
            @Suppress("UNCHECKED_CAST")
            val archivedBy = (doc.get("archivedBy") as? Map<String, Boolean>).orEmpty()
            if (archivedBy[uid] == true && settings.archiveKeepMutedChats) continue

            val isGroup = doc.getBoolean("isGroup") ?: false
            if (isGroup && !settings.notificationsGroups) continue
            if (!isGroup && !settings.notificationsMessages) continue
            if (isAppInForeground()) continue

            val rawPreview = doc.getString("lastMessagePreview").orEmpty()
            val preview = if (rawPreview == "رسالة مشفرة") "رسالة سابقة" else rawPreview
            @Suppress("UNCHECKED_CAST")
            val participantIds = (doc.get("participantIds") as? List<String>).orEmpty()
            val peerUid = participantIds.firstOrNull { it != uid }.orEmpty()
            val groupName = doc.getString("groupName").orEmpty()

            serviceScope.launch {
                val title: String
                val body: String
                if (isGroup) {
                    title = groupName.ifBlank { "مجموعة وصال" }
                    val senderName = resolveUserName(lastSenderId)
                    body = when {
                        preview.isBlank() -> if (senderName.isNotBlank()) "$senderName أرسل رسالة" else "رسالة جديدة"
                        senderName.isNotBlank() -> "$senderName: $preview"
                        else -> preview
                    }
                } else {
                    title = resolveUserName(peerUid).ifBlank { "وصال" }
                    body = preview.ifBlank { "رسالة جديدة" }
                }
                showMessageNotification(chatId, title, body, settings.notificationToneUri.trim())
            }
        }

        // Chats that vanished from the list (left/deleted) lose their baseline.
        chatBaseline.keys.retainAll(presentIds)
        chatsBaselineReady = true
    }

    // ------------------------------------------------------------------
    // Failover stage 2 (§6): Supabase-plane inbox poller.
    //
    // Messages homed on the Supabase plane never touch a Firestore chat
    // doc, so the chats listener above cannot see them. While the
    // plane is ENGAGED for this account this loop polls msg-inbox
    // (90 s → 5 min backoff), diffs rows against the persisted
    // baseline, and notifies through the very same
    // showMessageNotification path + suppression gates as the
    // Firestore listener. While the plane is dark (not engaged) the
    // loop only re-checks the gate once a minute — zero function
    // invocations, per the §4.4 budget rule.
    // ------------------------------------------------------------------

    private fun startPlaneInboxPoller(uid: String) {
        planePollerJob?.cancel()
        if (planeConnectivityCallback == null) {
            val callback = object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) {
                    // Connectivity regain → immediate poll: restarting
                    // the loops runs their first iteration at once.
                    boundUid?.let {
                        startPlaneInboxPoller(it)
                        startPlaneCallPoller(it)
                    }
                }
            }
            planeConnectivityCallback = callback
            runCatching {
                (getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager)
                    ?.registerDefaultNetworkCallback(callback)
            }
        }
        planePollerJob = serviceScope.launch {
            var unchangedMs = 0L
            var firstPoll = true
            while (isActive) {
                if (!planePollerEngaged()) {
                    delay(PLANE_POLLER_DISENGAGED_MS)
                    continue
                }
                val changed = runCatching { pollPlaneInboxOnce(uid, firstPoll) }
                    .getOrDefault(false)
                firstPoll = false
                val interval = if (unchangedMs < PLANE_POLLER_BACKOFF_AFTER_MS) {
                    PLANE_POLLER_ACTIVE_MS
                } else {
                    PLANE_POLLER_IDLE_MS
                }
                unchangedMs = if (changed) 0L else unchangedMs + interval
                delay(interval)
            }
        }
    }

    private suspend fun planePollerEngaged(): Boolean {
        if (runCatching { prefs.planeEngaged() }.getOrDefault(false)) return true
        val health = BackendHealthStore.currentState()
        if (!BackendHealthStore.isRoutable(health, BackendHealthStore.Backend.FIRESTORE)) {
            return true
        }
        return MessagePlaneRouter.effectivePrimary(
            MessagePlaneRouter.currentConfig(), health
        ) == MessagePlaneRouter.Store.SUPABASE
    }

    /**
     * One poll round: fetch the inbox (via the repository, which also
     * publishes it for the chats-list merge + summary repair), diff
     * against the persisted baseline, notify for genuinely new last
     * messages. Returns true when any row changed.
     */
    private suspend fun pollPlaneInboxOnce(uid: String, isFirst: Boolean): Boolean {
        val rows = runCatching { chatRepository.refreshPlaneInbox() }
            .getOrDefault(emptyList())
        if (rows.isEmpty()) return false
        val baseline = runCatching { prefs.inboxBaseline() }.getOrDefault(emptyMap())
        val notified = runCatching { prefs.notifiedMessageIds() }.getOrDefault(emptySet())
        val newBaseline = HashMap<String, String>(rows.size)
        var changed = false
        val now = System.currentTimeMillis()
        val settings = latestSettings
        for (row in rows) {
            val lastId = row.lastMessageId.orEmpty()
            newBaseline[row.chatId] = "$lastId|${row.unreadCount}"
            val previousId = baseline[row.chatId]?.substringBefore('|')
            if (previousId == lastId) continue
            changed = true
            // Notify only for a genuinely new last message: never on
            // the first poll after (re)bind (baseline only — the same
            // rule as the Firestore listener's first snapshot), never
            // for my own sends, never twice for the same message.
            if (isFirst) continue
            if (lastId.isBlank() || lastId in notified) continue
            val senderId = row.lastMessageSenderId.orEmpty()
            if (senderId.isBlank() || senderId == uid) continue
            if (row.unreadCount <= 0) continue
            val stampMs = row.lastMessageServerTsMs.takeIf { it > 0L }
                ?: row.lastMessageClientTs
            if (stampMs > 0L && now - stampMs > PLANE_FRESH_WINDOW_MS) continue
            // The §5.2 rule-4 summary co-write can ALSO surface this
            // message through the Firestore chats listener. If that
            // listener's baseline already advanced to this message,
            // it owns the notification — skip here.
            val fsBaseline = chatBaseline[row.chatId]
            if (fsBaseline != null && fsBaseline.first >= stampMs &&
                fsBaseline.second == senderId
            ) {
                continue
            }
            if (settings.hiddenChatIds.contains(row.chatId)) continue
            if (!settings.notificationsMessages) continue
            if (isAppInForeground()) continue
            // Muted chats stay silent (best-effort doc read — during
            // the outage this poller exists for, the read fails and
            // the notification proceeds rather than being swallowed).
            val muted = runCatching {
                @Suppress("UNCHECKED_CAST")
                val mutedBy = firestore.collection(Constants.COLLECTION_CHATS)
                    .document(row.chatId).get().await()
                    .get("mutedBy") as? Map<String, Boolean>
                mutedBy?.get(uid) == true
            }.getOrDefault(false)
            if (muted) continue
            val preview = if (row.lastMessagePreview == "رسالة مشفرة") {
                "رسالة سابقة"
            } else {
                row.lastMessagePreview
            }
            val title = resolveUserName(senderId).ifBlank { "وصال" }
            showMessageNotification(
                row.chatId,
                title,
                preview.ifBlank { "رسالة جديدة" },
                settings.notificationToneUri.trim()
            )
            runCatching { prefs.addNotifiedMessageIds(listOf(lastId)) }
        }
        runCatching { prefs.setInboxBaseline(newBaseline) }
        return changed
    }

    private fun showMessageNotification(chatId: String, title: String, body: String, customToneUri: String) {
        val channelId = ToneChannels.ensureMessageChannel(this, customToneUri)
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("chatId", chatId)
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            chatId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.drawable.ic_wesal_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(pendingIntent)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O && customToneUri.isNotBlank()) {
            runCatching { Uri.parse(customToneUri) }.getOrNull()?.let { builder.setSound(it) }
        }
        val manager = getSystemService(NotificationManager::class.java) ?: return
        runCatching { manager.notify(chatId.hashCode(), builder.build()) }
    }

    private suspend fun resolveUserName(userUid: String): String {
        if (userUid.isBlank()) return ""
        userNameCache[userUid]?.let { return it }
        val name = runCatching {
            firestore.collection(Constants.COLLECTION_USERS)
                .document(userUid)
                .get()
                .await()
                .getString("displayName")
                .orEmpty()
        }.getOrDefault("")
        if (name.isNotBlank()) userNameCache[userUid] = name
        return name
    }

    // ------------------------------------------------------------------ foreground plumbing

    private fun isAppInForeground(): Boolean = runCatching {
        ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    }.getOrDefault(false)

    /**
     * The Application creates the channels deferred to the first idle moment, but
     * this service can start from the boot receiver before that runs — so it makes
     * sure the channels it posts on exist, with the same attributes the Application
     * uses (re-creating an existing channel is a no-op and never overrides it).
     */
    private fun ensureSystemChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        runCatching {
            if (manager.getNotificationChannel(Constants.CHANNEL_SYSTEM) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(
                        Constants.CHANNEL_SYSTEM,
                        getString(R.string.channel_system_name),
                        NotificationManager.IMPORTANCE_LOW
                    )
                )
            }
            if (manager.getNotificationChannel(Constants.CHANNEL_MESSAGES) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(
                        Constants.CHANNEL_MESSAGES,
                        getString(R.string.channel_messages_name),
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        enableLights(true)
                        lightColor = 0xFF00E5FF.toInt()
                        enableVibration(true)
                    }
                )
            }
            if (manager.getNotificationChannel(Constants.CHANNEL_CALLS) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(
                        Constants.CHANNEL_CALLS,
                        getString(R.string.channel_calls_name),
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        enableLights(true)
                        lightColor = 0xFF00C853.toInt()
                        enableVibration(false)
                        setSound(null, null)
                        lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
                    }
                )
            }
            if (manager.getNotificationChannel(Constants.CHANNEL_CALLS_AUDIBLE) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(
                        Constants.CHANNEL_CALLS_AUDIBLE,
                        getString(R.string.channel_calls_name),
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        enableLights(true)
                        lightColor = 0xFF00C853.toInt()
                        enableVibration(true)
                        vibrationPattern = longArrayOf(0L, 600L, 400L, 600L, 1000L)
                        setSound(
                            android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE),
                            android.media.AudioAttributes.Builder()
                                .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build()
                        )
                        lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
                    }
                )
            }
        }
    }

    private fun startForegroundNotification() {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            FOREGROUND_NOTIFICATION_ID,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(this, Constants.CHANNEL_SYSTEM)
            .setSmallIcon(R.drawable.ic_wesal_notification)
            .setContentTitle("وصال متصل")
            .setContentText("الخدمة شغالة في الخلفية عشان توصلك الرسائل والمكالمات فوراً")
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
        val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
        } else {
            0
        }
        runCatching {
            ServiceCompat.startForeground(this, FOREGROUND_NOTIFICATION_ID, notification, fgsType)
        }
    }

    companion object {
        private const val FOREGROUND_NOTIFICATION_ID = 7101

        /** Matches observeIncomingCalls' freshness window. */
        private const val CALL_RING_WINDOW_MS = 90_000L

        /** Matches the app's no-answer window (CallTimeoutLogic), plus a small grace period. */
        private const val INCOMING_CALL_RING_TIMEOUT_MS = CallTimeoutLogic.NO_ANSWER_TIMEOUT_MS + 5_000L

        /** Messages older than this when first observed are treated as history, not news. */
        private const val MESSAGE_FRESH_WINDOW_MS = 120_000L

        // Failover stage 2 (§6): plane inbox poller — 90 s cadence,
        // backing off to 5 min after 1 h without change; the freshness
        // window is calibrated for a poller (the baseline diff already
        // prevents stale replays; this only guards ancient backlogs).
        private const val PLANE_POLLER_ACTIVE_MS = 90_000L
        private const val PLANE_POLLER_IDLE_MS = 300_000L
        private const val PLANE_POLLER_BACKOFF_AFTER_MS = 3_600_000L
        private const val PLANE_POLLER_DISENGAGED_MS = 60_000L
        private const val PLANE_FRESH_WINDOW_MS = 600_000L

        fun start(context: Context) {
            runCatching {
                androidx.core.content.ContextCompat.startForegroundService(
                    context,
                    Intent(context, WesalListenerService::class.java)
                )
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, WesalListenerService::class.java)) }
        }
    }
}
