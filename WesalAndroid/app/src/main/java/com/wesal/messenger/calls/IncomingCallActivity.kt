package com.wesal.messenger.calls

import android.app.NotificationManager
import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material3.*
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.wesal.messenger.core.theme.WesalColors
import com.wesal.messenger.core.theme.WesalTheme
import com.wesal.messenger.core.util.LocalWesalStrings
import com.wesal.messenger.core.util.ScreenshotProtectionPolicy
import com.wesal.messenger.data.local.AppUserSettings
import com.wesal.messenger.data.local.UserPreferencesDataStore
import com.wesal.messenger.domain.model.CallStatus
import com.wesal.messenger.domain.repository.CallRepository
import com.wesal.messenger.domain.repository.UserRepository
import com.wesal.messenger.presentation.components.WesalAvatar
import com.wesal.messenger.presentation.components.WesalNameWithBadge
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.launch
import javax.inject.Inject

@AndroidEntryPoint
class IncomingCallActivity : AppCompatActivity() {

    @Inject lateinit var callRepository: CallRepository
    @Inject lateinit var userRepository: UserRepository
    @Inject lateinit var prefs: UserPreferencesDataStore
    private var ringtone: Ringtone? = null
    private var vibrator: Vibrator? = null
    @Volatile
    private var ringingStopped = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_SECURE)
        // Round 27 (owner screenshot rule): admins (10001/10002,
        // resolved on-device) are exempt in EVERY window — the
        // FLAG_SECURE half follows the ONE decision (applySecureFlag)
        // live; FLAG_KEEP_SCREEN_ON is untouched. Fail-secure until
        // the verdict arrives.
        lifecycleScope.launch {
            userRepository.observeIsAdminOnDevice().collect { isAdmin ->
                if (ScreenshotProtectionPolicy.applySecureFlag(isAdmin, true)) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                }
            }
        }

        val callId = intent.getStringExtra(EXTRA_CALL_ID).orEmpty()
        val callerUid = intent.getStringExtra(EXTRA_CALLER_UID).orEmpty()
        // Round 9 (item 5): a present-but-BLANK extra must fall back too — the
        // old `?: "WESAL User"` only covered a MISSING extra, so a blank caller
        // name rendered as an empty identity line on the ringing screen.
        val callerName = intent.getStringExtra(EXTRA_CALLER_NAME)?.takeIf { it.isNotBlank() } ?: "WESAL User"
        val callerAvatar = intent.getStringExtra(EXTRA_CALLER_AVATAR).orEmpty()
        val callerVerified = intent.getBooleanExtra(EXTRA_CALLER_VERIFIED, false)
        val isVideo = intent.getBooleanExtra(EXTRA_IS_VIDEO, false)

        if (callId.isBlank()) {
            finish()
            return
        }

        // This screen is now the single ringing source: cancel the heads-up notification first
        // so the audible fallback channel (used when the full-screen intent could not fire)
        // never rings at the same time as this activity's own ringtone.
        cancelIncomingNotification(callId)
        startRingingAndVibration()
        // Notify caller genuinely that this callee device is actively ringing now
        lifecycleScope.launch {
            callRepository.acknowledgeIncomingRing(callId)
        }

        lifecycleScope.launch {
            callRepository.observeCall(callId).collect { call ->
                if (call != null && (call.status == CallStatus.ENDED || call.status == CallStatus.MISSED || call.status == CallStatus.REJECTED)) {
                    stopRingingAndVibration()
                    cancelIncomingNotification(callId)
                    finish()
                }
            }
        }

        setContent {
            val settings by prefs.settingsFlow.collectAsStateWithLifecycle(initialValue = AppUserSettings())
            WesalTheme(
                darkTheme = settings.darkTheme,
                languageTag = settings.languageTag,
                fontScale = settings.fontScale
            ) {
                val palette = WesalColors.current
                val strings = LocalWesalStrings.current

                // Keep user on incoming call screen until answered or rejected
                BackHandler { }

                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(palette.background)
                        .padding(horizontal = 32.dp, vertical = 64.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        Text(
                            text = if (isVideo) strings.incomingVideoCall else strings.incomingVoiceCall,
                            style = MaterialTheme.typography.titleMedium,
                            color = palette.turquoise
                        )
                        Spacer(Modifier.height(16.dp))
                        WesalAvatar(imageUrl = callerAvatar, name = callerName, size = 128.dp)
                        WesalNameWithBadge(
                            name = callerName,
                            isVerified = callerVerified,
                            style = MaterialTheme.typography.headlineLarge,
                            color = palette.textPrimary
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceEvenly
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            FloatingActionButton(
                                onClick = {
                                    stopRingingAndVibration()
                                    cancelIncomingNotification(callId)
                                    lifecycleScope.launch {
                                        callRepository.updateCallStatus(callId, CallStatus.REJECTED)
                                        finish()
                                    }
                                },
                                containerColor = palette.error,
                                contentColor = Color.White,
                                shape = CircleShape,
                                modifier = Modifier.size(72.dp)
                            ) {
                                Icon(Icons.Default.CallEnd, contentDescription = strings.rejectContactRequest, modifier = Modifier.size(32.dp))
                            }
                            Text(
                                text = strings.rejectContactRequest,
                                style = MaterialTheme.typography.labelLarge,
                                color = palette.textPrimary
                            )
                        }

                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            FloatingActionButton(
                                onClick = {
                                    stopRingingAndVibration()
                                    cancelIncomingNotification(callId)
                                    startActivity(
                                        CallActivity.createIncomingAnswerIntent(
                                            this@IncomingCallActivity,
                                            callId = callId,
                                            peerName = callerName,
                                            peerAvatar = callerAvatar,
                                            isVideo = isVideo,
                                            peerVerified = callerVerified,
                                            peerUid = callerUid
                                        )
                                    )
                                    finish()
                                },
                                containerColor = palette.emerald,
                                contentColor = palette.onPrimary,
                                shape = CircleShape,
                                modifier = Modifier.size(72.dp)
                            ) {
                                Icon(Icons.Default.Call, contentDescription = strings.acceptContactRequest, modifier = Modifier.size(32.dp))
                            }
                            Text(
                                text = strings.acceptContactRequest,
                                style = MaterialTheme.typography.labelLarge,
                                color = palette.textPrimary
                            )
                        }
                    }
                }
            }
        }
    }

    private fun startRingingAndVibration() {
        ringingStopped = false
        lifecycleScope.launch {
            val savedRingtoneUri = runCatching { prefs.getCallRingtoneUriForCurrentAccount() }.getOrDefault("")
            if (ringingStopped || isFinishing || isDestroyed) return@launch
            runCatching {
                val defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                val targetUri = savedRingtoneUri.takeIf { it.isNotBlank() }?.let { runCatching { Uri.parse(it) }.getOrNull() }
                    ?: defaultUri
                // Round 10 (item 3): the old chain could resolve to NULL on
                // devices where the saved tone is a dead SAF uri AND no
                // default TYPE_RINGTONE is set — the ringing screen then
                // appeared in complete silence (owner: "الرنين ما اشتغلش").
                // Fallback chain now guarantees an audible tone whenever the
                // device has ANY system ringtone/notification sound: saved →
                // default ringtone → default notification tone → first
                // ringtone in the system RingtoneManager cursor.
                val resolvedRingtone = RingtoneManager.getRingtone(this@IncomingCallActivity, targetUri)
                    ?: RingtoneManager.getRingtone(this@IncomingCallActivity, defaultUri)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                        ?.let { RingtoneManager.getRingtone(this@IncomingCallActivity, it) }
                    ?: runCatching {
                        val manager = RingtoneManager(this@IncomingCallActivity)
                        manager.setType(RingtoneManager.TYPE_RINGTONE)
                        if (manager.cursor.count > 0) manager.getRingtone(0) else null
                    }.getOrNull()
                if (resolvedRingtone == null) {
                    android.util.Log.e("IncomingCall", "No ringtone could be resolved on this device (saved/default/notification/cursor all empty)")
                }
                if (!ringingStopped && !isFinishing && !isDestroyed) {
                    ringtone = resolvedRingtone?.apply {
                        audioAttributes = AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                            isLooping = true
                        }
                        play()
                    }
                }
            }
        }
        runCatching {
            val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                getSystemService(VibratorManager::class.java)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(VIBRATOR_SERVICE) as? Vibrator
            }
            vibrator = vib
            val pattern = longArrayOf(0L, 600L, 400L, 600L, 1000L)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vib?.vibrate(VibrationEffect.createWaveform(pattern, 0))
            } else {
                @Suppress("DEPRECATION")
                vib?.vibrate(pattern, 0)
            }
        }
    }

    private fun stopRingingAndVibration() {
        ringingStopped = true
        runCatching { ringtone?.stop() }
        runCatching { vibrator?.cancel() }
    }

    private fun cancelIncomingNotification(callId: String) {
        if (callId.isNotBlank()) {
            getSystemService(NotificationManager::class.java)?.cancel(callId.hashCode())
        }
    }

    override fun onDestroy() {
        stopRingingAndVibration()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_CALL_ID = "extra_call_id"
        const val EXTRA_CALLER_UID = "extra_caller_uid"
        const val EXTRA_CALLER_NAME = "extra_caller_name"
        const val EXTRA_CALLER_AVATAR = "extra_caller_avatar"
        const val EXTRA_CALLER_VERIFIED = "extra_caller_verified"
        const val EXTRA_IS_VIDEO = "extra_is_video"
    }
}
