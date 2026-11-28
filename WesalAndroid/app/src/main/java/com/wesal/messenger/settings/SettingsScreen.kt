package com.wesal.messenger.settings

import com.wesal.messenger.core.util.ErrorCopy
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import coil.imageLoader
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import coil.compose.AsyncImage
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.wesal.messenger.core.theme.WesalColors
import com.wesal.messenger.core.theme.WesalPersonalAccentPreset
import com.wesal.messenger.core.theme.WesalPersonalSurfacePreset
import com.wesal.messenger.core.util.Constants
import com.wesal.messenger.core.util.DateTimeUtils
import com.wesal.messenger.core.util.LocalWesalStrings
import com.wesal.messenger.core.util.LocaleManager
import com.wesal.messenger.core.util.NeonColorPreset
import com.wesal.messenger.core.util.SubscriptionRequestLogic
import com.wesal.messenger.core.util.VerificationSealType
import com.wesal.messenger.core.util.WesalFrameLibrary
import com.wesal.messenger.data.local.AppUserSettings
import com.wesal.messenger.data.local.UserPreferencesDataStore
import com.wesal.messenger.domain.model.AdminPermissions
import com.wesal.messenger.domain.model.MessagePlanePreference
import com.wesal.messenger.domain.model.ChatListSyncState
import com.wesal.messenger.domain.model.ChatListSyncStatus
import com.wesal.messenger.domain.model.DeviceSession
import com.wesal.messenger.domain.model.GroupAddPrivacy
import com.wesal.messenger.domain.model.PrivacySettings
import com.wesal.messenger.domain.model.PrivacyVisibility
import com.wesal.messenger.domain.model.SavedWesalAccount
import com.wesal.messenger.notifications.ToneFileImporter
import com.wesal.messenger.domain.model.SubscriptionRequest
import com.wesal.messenger.domain.model.WesalUser
import com.wesal.messenger.domain.repository.AuthRepository
import com.wesal.messenger.domain.repository.ChatRepository
import com.wesal.messenger.domain.repository.UserRepository
import com.wesal.messenger.notifications.BatteryExemptionCard
import com.wesal.messenger.presentation.components.WesalAvatar
import com.wesal.messenger.presentation.components.WesalNameWithBadge
import com.wesal.messenger.presentation.components.WesalQrCodeBox
import com.wesal.messenger.presentation.components.WesalVerifiedBadge
import com.wesal.messenger.presentation.components.wesalImageModel
import com.wesal.messenger.presentation.components.wesalNeonTextStyle
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import javax.inject.Inject
import com.wesal.messenger.presentation.components.wesalFieldColors

@HiltViewModel
class SettingsViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val authRepository: AuthRepository,
    private val userRepository: UserRepository,
    private val chatRepository: ChatRepository,
    private val prefs: UserPreferencesDataStore
) : ViewModel() {

    val currentUser: StateFlow<WesalUser?> = userRepository.observeCurrentUser()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    val isSuperAdmin: StateFlow<Boolean> = userRepository.observeIsSuperAdmin()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), false)

    val adminPermissions: StateFlow<AdminPermissions> = userRepository.observeMyAdminPermissions()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), AdminPermissions(active = false))

    // Round 23: the message-plane switch (admins 10001/10002 only —
    // the section renders only for them). Backed by the SAME
    // repository control as the admin-panel card, so the two surfaces
    // can never diverge. Opening Settings also re-asserts an
    // outstanding pick into the fleet doc.
    private val _messagePlanePreference = MutableStateFlow(MessagePlanePreference())
    val messagePlanePreference: StateFlow<MessagePlanePreference> =
        _messagePlanePreference.asStateFlow()

    // Round 24: the switch card's visibility gate, answered from
    // ON-DEVICE knowledge of the signed-in account (repository:
    // account vault / profile snapshot / Firestore cache). The live
    // `currentUser` flow cannot be the only source: its own-doc
    // listener emits null the moment Firestore errors (quota death),
    // which hid the card from the owner in exactly the conditions
    // the switch exists for.
    private val _isPlaneAdmin = MutableStateFlow(false)
    val isPlaneAdmin: StateFlow<Boolean> = _isPlaneAdmin.asStateFlow()

    init {
        viewModelScope.launch {
            runCatching { userRepository.bootstrapAndReassertMessagePlane() }
            refreshMessagePlanePreference()
        }
        viewModelScope.launch {
            // Round 25 (owner addition): the per-class controls ride
            // the same maintenance beat as the message switch.
            runCatching { userRepository.bootstrapAndReassertClassPlanes() }
            refreshClassPlanePreferences()
        }
        viewModelScope.launch {
            runCatching { userRepository.isPlaneAdminOnDevice() }
                .onSuccess { _isPlaneAdmin.value = it }
        }
    }

    fun refreshMessagePlanePreference() {
        viewModelScope.launch {
            runCatching { userRepository.messagePlanePreference() }
                .onSuccess { _messagePlanePreference.value = it }
        }
    }

    fun setMessagePlane(wireValue: String, isEnglish: Boolean) {
        viewModelScope.launch {
            userRepository.setMessagePlanePreference(wireValue)
                .onSuccess { pref ->
                    _messagePlanePreference.value = pref
                    showMessage(
                        when {
                            pref.fleetSynced ->
                                if (isEnglish) "Message server updated for everyone ✓"
                                else "تم تفعيل خادم الرسائل للكل ✓"
                            else ->
                                if (isEnglish) "Active on your device now — it will apply to everyone as soon as Firebase accepts writes"
                                else "مفعّل على جهازك الآن — هيتعمم على الكل أول ما فايربيز يقبل الكتابة"
                        }
                    )
                }
                .onFailure { e ->
                    showMessage(
                        ErrorCopy.friendly(
                            e,
                            if (isEnglish) "Could not switch the message server"
                            else "تعذر تبديل خادم الرسائل"
                        )
                    )
                }
        }
    }

    // Round 25 (owner addition): the per-class plane switches —
    // presence+profiles and call signaling get the SAME control as
    // messages (same repository methods, same on-device gate), so
    // every traffic class can be flipped from Settings too.
    private val _presencePlanePreference = MutableStateFlow(MessagePlanePreference())
    val presencePlanePreference: StateFlow<MessagePlanePreference> =
        _presencePlanePreference.asStateFlow()

    private val _callPlanePreference = MutableStateFlow(MessagePlanePreference())
    val callPlanePreference: StateFlow<MessagePlanePreference> =
        _callPlanePreference.asStateFlow()

    fun refreshClassPlanePreferences() {
        viewModelScope.launch {
            runCatching {
                userRepository.classPlanePreference(
                    com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES
                )
            }.onSuccess { _presencePlanePreference.value = it }
            runCatching {
                userRepository.classPlanePreference(
                    com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass.CALL_SIGNALING
                )
            }.onSuccess { _callPlanePreference.value = it }
        }
    }

    fun setClassPlane(
        trafficClass: com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass,
        wireValue: String,
        isEnglish: Boolean
    ) {
        val names = when (trafficClass) {
            com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES ->
                (if (isEnglish) "presence & profiles server" else "خادم الحضور والملفات")
            com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass.CALL_SIGNALING ->
                (if (isEnglish) "call signaling server" else "خادم إشارات المكالمات")
        }
        viewModelScope.launch {
            userRepository.setClassPlanePreference(trafficClass, wireValue)
                .onSuccess { pref ->
                    when (trafficClass) {
                        com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES ->
                            _presencePlanePreference.value = pref
                        com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass.CALL_SIGNALING ->
                            _callPlanePreference.value = pref
                    }
                    showMessage(
                        when {
                            pref.fleetSynced ->
                                if (isEnglish) "The $names was updated for everyone ✓"
                                else "تم تفعيل $names للكل ✓"
                            else ->
                                if (isEnglish) "Active on your device now — it will apply to everyone as soon as Firebase accepts writes"
                                else "مفعّل على جهازك الآن — هيتعمم على الكل أول ما فايربيز يقبل الكتابة"
                        }
                    )
                }
                .onFailure { e ->
                    showMessage(
                        ErrorCopy.friendly(
                            e,
                            if (isEnglish) "Could not switch the $names"
                            else "تعذر تبديل $names"
                        )
                    )
                }
        }
    }

    val mySubscriptionRequests: StateFlow<List<SubscriptionRequest>> = userRepository.observeMySubscriptionRequests()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val appSettings: StateFlow<AppUserSettings> = prefs.settingsFlow
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), AppUserSettings())

    // §13.4 (round-4) + review M-4: the sessions refresh key restarts BOTH the
    // data flow below and the sync-state flow further down. It used to restart
    // only the sync-state collection — which just replayed the repository's
    // shared ERROR — while the dead Firestore listener behind `sessions` was
    // never re-subscribed, so the dialog's Retry could never recover.
    private val sessionsRefreshKey = MutableStateFlow(0)

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    val sessions: StateFlow<List<DeviceSession>> = sessionsRefreshKey
        .flatMapLatest { userRepository.observeSessions() }
        // §3.5 dedupe: legacy builds created duplicate session docs for one physical
        // device (pre stable-ID). Group by device identity (deviceName — the only
        // device key the session model carries) and keep the most recently active
        // entry per device, preferring the current session when present.
        .map { list ->
            list.groupBy { it.deviceName.trim().lowercase() }
                .values
                .map { group ->
                    group.firstOrNull { it.isCurrent }
                        ?: group.maxByOrNull { it.lastActiveAt }
                        ?: group.first()
                }
                .sortedByDescending { it.lastActiveAt }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val savedAccounts: StateFlow<List<SavedWesalAccount>> = authRepository.observeSavedAccounts()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val isSwitchingAccount = MutableStateFlow(false)
    val isDeletingAccount = MutableStateFlow(false)
    val isSubmittingSubscription = MutableStateFlow(false)
    val statusMessage = MutableStateFlow<String?>(null)
    val sessionLinkToken = MutableStateFlow<String?>(null)

    // §13.4 (round-4): sessions sync state, collected alongside the sessions list
    // so the sessions dialog can render LOADING / ERROR + retry instead of a
    // silently empty list. The state itself is driven by the repository's
    // sessions listener, so when Retry bumps the refresh key and the data flow
    // above re-subscribes, the fresh listener drives LOADING → READY/ERROR
    // into this flow (review M-4).
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    val sessionsSyncState: StateFlow<ChatListSyncState> = sessionsRefreshKey
        .flatMapLatest { userRepository.observeSessionsSyncState() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), ChatListSyncState())

    fun retrySessionsSync() {
        sessionsRefreshKey.value += 1
    }

    // §2.4: per-account dismissal of the battery-exemption card (DataStore flag).
    val batteryExemptionCardDismissed: StateFlow<Boolean> = prefs.batteryExemptionCardDismissedFlow()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), true)

    fun setBatteryExemptionCardDismissed(dismissed: Boolean) {
        viewModelScope.launch { prefs.setBatteryExemptionCardDismissed(dismissed) }
    }

    fun submitSubscriptionRequest(
        requestType: String,
        desiredSeal: String,
        idUri: Uri,
        note: String,
        desiredFrameId: String = "",
        desiredGlowColor: String = "",
        isEn: Boolean,
        onSuccess: () -> Unit
    ) {
        viewModelScope.launch {
            isSubmittingSubscription.value = true
            userRepository.submitSubscriptionRequest(
                requestType = requestType,
                desiredSeal = desiredSeal,
                idUri = idUri,
                note = note,
                desiredFrameId = desiredFrameId,
                desiredGlowColor = desiredGlowColor
            )
                .onSuccess {
                    isSubmittingSubscription.value = false
                    // Round 12: fixed human strings from the pure logic —
                    // success states plainly that the request arrived and is
                    // pending review.
                    statusMessage.value = SubscriptionRequestLogic.submitSuccessMessage(isEn)
                    onSuccess()
                }
                .onFailure {
                    isSubmittingSubscription.value = false
                    // Round 12 (DEVICE-PROVEN): err.localizedMessage surfaced
                    // the raw English Storage error ("Object does not exist
                    // at location.") in the Settings banner. This flow NEVER
                    // shows exception text — one human message for any cause.
                    statusMessage.value = SubscriptionRequestLogic.submitFailureMessage(isEn)
                }
        }
    }

    fun hasHiddenChatsPassword(): Boolean {
        val uid = authRepository.currentUserId.orEmpty()
        return prefs.hasHiddenChatsPassword(uid)
    }

    fun getHiddenChatsRecoveryQuestion(): String {
        val uid = authRepository.currentUserId.orEmpty()
        return prefs.getHiddenChatsRecoveryQuestion(uid)
    }

    fun setupHiddenChatsPassword(
        currentPassword: String,
        newPassword: String,
        recoveryQuestion: String,
        recoveryAnswer: String,
        isEn: Boolean
    ): Boolean {
        val uid = authRepository.currentUserId.orEmpty()
        if (uid.isBlank()) return false
        if (!prefs.secureVaultAvailable) {
            // Fail closed: without the Keystore-backed encrypted store the password
            // hash is never persisted (spec §8.4) — say so instead of pretending.
            statusMessage.value = if (isEn) {
                "Secure storage is unavailable on this device, so the hidden-chats password cannot be saved safely"
            } else {
                "التخزين الآمن غير متاح على هذا الجهاز، لذا لا يمكن حفظ كلمة مرور المحادثات المخفية بأمان"
            }
            return false
        }
        val cleanNew = prefs.normalizeHiddenPinInput(newPassword)
        if (prefs.hasHiddenChatsPassword(uid) && !prefs.verifyHiddenChatsPassword(uid, currentPassword)) {
            statusMessage.value = if (isEn) "Current password is incorrect" else "كلمة المرور الحالية غير صحيحة"
            return false
        }
        if (cleanNew.length < 4 || !cleanNew.any { it.isLetterOrDigit() }) {
            statusMessage.value = if (isEn) "Use at least 4 letters or numbers" else "استخدم 4 حروف أو أرقام على الأقل"
            return false
        }
        prefs.setHiddenChatsPassword(uid, cleanNew, recoveryQuestion, recoveryAnswer)
        statusMessage.value = if (isEn) "Hidden chats password saved" else "تم حفظ كلمة مرور المحادثات المخفية"
        return true
    }

    fun resetHiddenChatsWithRecovery(answer: String, isEn: Boolean): Boolean {
        val uid = authRepository.currentUserId.orEmpty()
        if (!prefs.verifyHiddenChatsRecoveryAnswer(uid, answer)) {
            statusMessage.value = if (isEn) "Recovery answer does not match" else "إجابة سؤال الاستعادة غير صحيحة"
            return false
        }
        viewModelScope.launch {
            prefs.clearHiddenChatsProtectionAndUnhideAll(uid)
            statusMessage.value = if (isEn) "Hidden chats unlocked and reset" else "تمت إعادة تعيين القفل وإظهار المحادثات المخفية"
        }
        return true
    }

    fun forceResetHiddenChats(isEn: Boolean) {
        val uid = authRepository.currentUserId.orEmpty()
        viewModelScope.launch {
            prefs.clearHiddenChatsProtectionAndUnhideAll(uid)
            statusMessage.value = if (isEn) "Lock cleared and hidden chats restored" else "تم حذف كلمة المرور وإظهار جميع المحادثات"
        }
    }

    fun removeSavedAccount(uid: String) {
        viewModelScope.launch { authRepository.removeSavedAccount(uid) }
    }

    fun switchToGoogleIdToken(idToken: String, isEn: Boolean, onComplete: (Boolean) -> Unit) {
        viewModelScope.launch {
            isSwitchingAccount.value = true
            // Hard ceiling: switching must resolve in place — success, failure, or a timeout
            // message — never the previous endless switching spinner that needed a restart.
            // 20s matches the AuthViewModel ceiling now that sign-in returns right after
            // authentication + the skeleton check.
            val result = withTimeoutOrNull(20_000L) {
                authRepository.signInWithGoogleIdToken(idToken)
            }
            when {
                result == null -> {
                    isSwitchingAccount.value = false
                    statusMessage.value = if (isEn) {
                        "Switching timed out — check your connection and try again"
                    } else {
                        "انتهت مهلة التبديل، تحقق من الاتصال وحاول مرة أخرى"
                    }
                }
                result.isSuccess -> {
                    isSwitchingAccount.value = false
                    statusMessage.value = if (isEn) "Account switched successfully" else "تم تبديل الحساب بنجاح"
                    onComplete(result.getOrNull() ?: false)
                }
                else -> {
                    isSwitchingAccount.value = false
                    statusMessage.value = ErrorCopy.friendly(result.exceptionOrNull(), if (isEn) "Failed to switch Google account" else "تعذر تبديل حساب Google")
                }
            }
        }
    }

    /**
     * Fast email-account switch (§3.2) using the credential kept by "حفظ الدخول".
     * Returns false when the account has NO stored credential — the caller then falls
     * back to the add-account/prefill flow. When it returns true the switch runs here:
     * bounded sign-out of the current account, then sign-in (which now returns right
     * after authentication + the skeleton check), all under a 20s ceiling.
     */
    fun switchToSavedEmailAccount(
        account: SavedWesalAccount,
        isEn: Boolean,
        onComplete: (Boolean) -> Unit
    ): Boolean {
        val password = WesalCredentialVault.passwordForEmail(context, account.email)
        if (password.isNullOrEmpty()) return false
        viewModelScope.launch {
            isSwitchingAccount.value = true
            prefs.setHiddenChatsUnlockedSession(false)
            val result = withTimeoutOrNull(20_000L) {
                runCatching { authRepository.signOut() }
                authRepository.signInWithEmail(account.email, password)
            }
            when {
                result == null -> {
                    isSwitchingAccount.value = false
                    statusMessage.value = if (isEn) {
                        "Switching timed out — check your connection and try again"
                    } else {
                        "انتهت مهلة التبديل، تحقق من الاتصال وحاول مرة أخرى"
                    }
                }
                result.isSuccess -> {
                    isSwitchingAccount.value = false
                    statusMessage.value = if (isEn) "Account switched successfully" else "تم تبديل الحساب بنجاح"
                    onComplete(result.getOrNull() ?: false)
                }
                else -> {
                    isSwitchingAccount.value = false
                    statusMessage.value = ErrorCopy.friendly(result.exceptionOrNull(), if (isEn) "Failed to switch account" else "تعذر تبديل الحساب")
                }
            }
        }
        return true
    }

    fun openSupportChatWith10001(isEn: Boolean, onOpenChat: (String) -> Unit) {
        // Round 13 (Item C): open DIRECTLY like it used to — when the
        // deterministic chat id is already known on this device, navigate
        // NOW and let the ensure + personalized welcome finish in the
        // background. Only the first-ever open (admin uid not yet cached)
        // still resolves over the network before navigating.
        val cachedId = chatRepository.cachedSupportChatId(Constants.OWNER_ADMIN_NUMERIC_ID)
        if (cachedId != null) {
            chatRepository.ensureSupportChatInBackground(Constants.OWNER_ADMIN_NUMERIC_ID)
            onOpenChat(cachedId)
            return
        }
        viewModelScope.launch {
            chatRepository.openSupportChatByNumericId(Constants.OWNER_ADMIN_NUMERIC_ID)
                .onSuccess(onOpenChat)
                .onFailure { err ->
                    statusMessage.value = ErrorCopy.friendly(err, if (isEn) "Unable to reach WESAL Support" else "تعذر فتح محادثة إدارة WESAL")
                }
        }
    }

    fun updatePrivacy(settings: PrivacySettings) {
        viewModelScope.launch { userRepository.updatePrivacySettings(settings) }
    }

    fun setDarkTheme(enabled: Boolean) {
        viewModelScope.launch { prefs.setDarkTheme(enabled) }
    }

    fun setFontScale(scale: Float) {
        viewModelScope.launch { prefs.setFontScale(scale) }
    }

    fun setLanguage(tag: String) {
        viewModelScope.launch {
            prefs.setLanguage(tag)
            LocaleManager.setAppLanguage(tag)
        }
    }

    fun setPersonalAccentPreset(key: String) {
        viewModelScope.launch { prefs.setPersonalAccentPreset(key) }
    }

    fun setPersonalSurfacePreset(key: String) {
        viewModelScope.launch { prefs.setPersonalSurfacePreset(key) }
    }

    fun updateNotificationPrefs(messages: Boolean? = null, groups: Boolean? = null, calls: Boolean? = null, stories: Boolean? = null) {
        viewModelScope.launch { prefs.setNotificationPreference(messages, groups, calls, stories) }
    }

    fun setNotificationToneUri(uriString: String) {
        viewModelScope.launch { prefs.setNotificationToneUri(uriString) }
    }

    fun setCallRingtoneUri(uriString: String) {
        viewModelScope.launch { prefs.setCallRingtoneUri(uriString) }
    }

    fun updateGroupAddPrivacy(privacy: GroupAddPrivacy) {
        viewModelScope.launch { userRepository.updateGroupAddPrivacy(privacy) }
    }

    fun revokeSession(sessionId: String) {
        viewModelScope.launch { userRepository.revokeSession(sessionId) }
    }

    fun revokeAllOtherSessions(isEn: Boolean) {
        viewModelScope.launch {
            userRepository.revokeAllOtherSessions()
                .onSuccess {
                    statusMessage.value = if (isEn) "All other sessions ended" else "تم إنهاء جميع الجلسات الأخرى"
                }
                .onFailure { err -> statusMessage.value = ErrorCopy.friendly(err) }
        }
    }

    fun createSessionLinkToken() {
        viewModelScope.launch {
            userRepository.createSessionLinkToken()
                .onSuccess { sessionLinkToken.value = it }
                .onFailure { err -> statusMessage.value = ErrorCopy.friendly(err) }
        }
    }

    fun clearSessionLinkToken() {
        sessionLinkToken.value = null
    }

    fun unblockUser(uid: String) {
        viewModelScope.launch { userRepository.unblockUser(uid) }
    }

    // R17 (G-31, §6.5): the blocked-users dialog must never render raw
    // Firebase UIDs as bare text. Each blocked UID resolves once to its
    // account (name / @publicId / numeric ID); an account that no longer
    // resolves (deleted) renders as "blocked user" and can still be
    // unblocked by UID — the UID itself is never displayed.
    private val _blockedUserDetails = MutableStateFlow<Map<String, WesalUser?>>(emptyMap())
    val blockedUserDetails: StateFlow<Map<String, WesalUser?>> = _blockedUserDetails.asStateFlow()

    fun loadBlockedUserDetails(uids: List<String>) {
        val missing = uids.filter { it !in _blockedUserDetails.value }
        if (missing.isEmpty()) return
        viewModelScope.launch {
            val resolved = missing.associateWith { uid ->
                runCatching { userRepository.getUserOnce(uid) }.getOrNull()
            }
            _blockedUserDetails.value = _blockedUserDetails.value + resolved
        }
    }

    private val clearableCacheDirNames = listOf(
        "image_cache",
        "decrypted_media",
        "shared_qr",
        "camera_captures",
        "cropped_media",
        "media_cache"
    )

    fun getCacheSizeMb(): String {
        val dirBytes = clearableCacheDirNames.sumOf { name ->
            folderSize(File(context.cacheDir, name))
        }
        val tmpBytes = context.cacheDir.listFiles()
            ?.filter { it.isFile && (it.name.endsWith(".tmp", true) || it.name.startsWith("wesal_", true)) }
            ?.sumOf { it.length() } ?: 0L
        return String.format("%.2f MB", (dirBytes + tmpBytes) / (1024f * 1024f))
    }

    fun clearMediaCache(isEn: Boolean) {
        clearableCacheDirNames.forEach { name ->
            runCatching { File(context.cacheDir, name).deleteRecursively() }
        }
        context.cacheDir.listFiles()
            ?.filter { it.isFile && (it.name.endsWith(".tmp", true) || it.name.startsWith("wesal_", true)) }
            ?.forEach { runCatching { it.delete() } }
        runCatching { context.imageLoader.memoryCache?.clear() }
        statusMessage.value = if (isEn) "Cache cleared" else "تم مسح ذاكرة التخزين المؤقتة"
    }

    fun showMessage(msg: String) {
        statusMessage.value = msg
    }

    fun signOut(onSignedOut: () -> Unit) {
        viewModelScope.launch {
            prefs.setHiddenChatsUnlockedSession(false)
            // Bounded (the repository also bounds its server cleanup): signing out locally
            // must always complete and navigate away. 8s is generous now that the
            // repository's own cleanup caps at 6s and its token delete at 3s.
            withTimeoutOrNull(8_000L) { authRepository.signOut() }
            onSignedOut()
        }
    }

    fun deleteAccountPermanently(password: String?, googleIdToken: String?, isEn: Boolean, onDeleted: () -> Unit) {
        viewModelScope.launch {
            isDeletingAccount.value = true
            authRepository.deleteAccountPermanently(
                passwordForReauth = password?.takeIf { it.isNotBlank() },
                googleIdTokenForReauth = googleIdToken?.takeIf { it.isNotBlank() }
            ).onSuccess {
                isDeletingAccount.value = false
                prefs.setHiddenChatsUnlockedSession(false)
                onDeleted()
            }.onFailure { err ->
                isDeletingAccount.value = false
                statusMessage.value = ErrorCopy.friendly(err, if (isEn) "Unable to delete account" else "تعذر حذف الحساب؛ تأكد من إعادة التحقق من الهوية")
            }
        }
    }

    private fun folderSize(dir: File): Long {
        if (!dir.exists()) return 0L
        return dir.listFiles()?.sumOf { if (it.isDirectory) folderSize(it) else it.length() } ?: 0L
    }
}

@Composable
fun SettingsScreen(
    onOpenProfile: () -> Unit,
    onOpenAccountShare: () -> Unit = {},
    onOpenAdminPanel: () -> Unit = {},
    onOpenChat: (String) -> Unit = {},
    onOpenHiddenChatsTab: () -> Unit = {},
    onSignedOut: () -> Unit,
    onOpenAddAccount: (prefillEmail: String?) -> Unit = {},
    onAccountSwitched: (isNewProfile: Boolean) -> Unit = {},
    viewModel: SettingsViewModel = hiltViewModel()
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val activity = context as? Activity
    val scope = rememberCoroutineScope()

    val user by viewModel.currentUser.collectAsStateWithLifecycle()
    val blockedUserDetails by viewModel.blockedUserDetails.collectAsStateWithLifecycle()
    val isSuperAdmin by viewModel.isSuperAdmin.collectAsStateWithLifecycle()
    val adminPermissions by viewModel.adminPermissions.collectAsStateWithLifecycle()
    val messagePlanePreference by viewModel.messagePlanePreference.collectAsStateWithLifecycle()
    val presencePlanePreference by viewModel.presencePlanePreference.collectAsStateWithLifecycle()
    val callPlanePreference by viewModel.callPlanePreference.collectAsStateWithLifecycle()
    val isPlaneAdmin by viewModel.isPlaneAdmin.collectAsStateWithLifecycle()
    val mySubscriptionRequests by viewModel.mySubscriptionRequests.collectAsStateWithLifecycle()
    val appSettings by viewModel.appSettings.collectAsStateWithLifecycle()
    val sessions by viewModel.sessions.collectAsStateWithLifecycle()
    val sessionsSyncState by viewModel.sessionsSyncState.collectAsStateWithLifecycle()
    val batteryCardDismissed by viewModel.batteryExemptionCardDismissed.collectAsStateWithLifecycle()
    val savedAccounts by viewModel.savedAccounts.collectAsStateWithLifecycle()
    val isSwitchingAccount by viewModel.isSwitchingAccount.collectAsStateWithLifecycle()
    val isDeletingAccount by viewModel.isDeletingAccount.collectAsStateWithLifecycle()
    val isSubmittingSubscription by viewModel.isSubmittingSubscription.collectAsStateWithLifecycle()
    val statusMessage by viewModel.statusMessage.collectAsStateWithLifecycle()
    val sessionLinkToken by viewModel.sessionLinkToken.collectAsStateWithLifecycle()

    var showPrivacyDialog by remember { mutableStateOf(false) }
    var showHiddenLockDialog by remember { mutableStateOf(false) }
    var showNotifDialog by remember { mutableStateOf(false) }
    var showSessionsDialog by remember { mutableStateOf(false) }
    var showBlockedDialog by remember { mutableStateOf(false) }
    var showAccountsDialog by remember { mutableStateOf(false) }
    var showSubscriptionsDialog by remember { mutableStateOf(false) }
    var showSupportDialog by remember { mutableStateOf(false) }
    var showSignOutConfirm by remember { mutableStateOf(false) }
    var showDeleteAccountDialog by remember { mutableStateOf(false) }
    var showDeletionInfoDialog by remember { mutableStateOf(false) }
    var cacheText by remember { mutableStateOf(viewModel.getCacheSizeMb()) }

    val notifTonePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { res ->
        if (res.resultCode == Activity.RESULT_OK && res.data != null) {
            val picked: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                res.data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                res.data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)
            }
            viewModel.setNotificationToneUri(picked?.toString().orEmpty())
        }
    }

    val callRingtonePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { res ->
        if (res.resultCode == Activity.RESULT_OK && res.data != null) {
            val picked: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                res.data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                res.data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)
            }
            viewModel.setCallRingtoneUri(picked?.toString().orEmpty())
        }
    }

    // §2.5 «إضافة من ملفاتي»: SAF audio import for both tones. The picked file is
    // copied into the app-private tones dir and a persistable read grant is taken
    // (see ToneFileImporter); the persisted choice is the picked content URI.
    val notifToneFilePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val persisted = withContext(Dispatchers.IO) {
                    ToneFileImporter.importTone(context, uri, isCall = false)
                }
                viewModel.setNotificationToneUri(persisted)
            }
        }
    }

    val callToneFilePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val persisted = withContext(Dispatchers.IO) {
                    ToneFileImporter.importTone(context, uri, isCall = true)
                }
                viewModel.setCallRingtoneUri(persisted)
            }
        }
    }

    fun fetchGoogleTokenAndRun(onToken: (String) -> Unit, onNoCredential: () -> Unit = {}) {
        if (activity == null) return
        scope.launch {
            try {
                val webClientResId = activity.resources.getIdentifier("default_web_client_id", "string", activity.packageName)
                val serverClientId = if (webClientResId != 0) activity.getString(webClientResId) else ""
                if (serverClientId.isBlank()) {
                    viewModel.showMessage(if (strings.isEnglish) "Google OAuth Client ID missing" else "معرّف Google OAuth غير متوفر")
                    return@launch
                }
                val credentialManager = CredentialManager.create(activity)
                runCatching { credentialManager.clearCredentialState(ClearCredentialStateRequest()) }
                suspend fun fetch(onlyAuthorized: Boolean): GoogleIdTokenCredential {
                    val option = GetGoogleIdOption.Builder()
                        .setFilterByAuthorizedAccounts(onlyAuthorized)
                        .setAutoSelectEnabled(false)
                        .setServerClientId(serverClientId)
                        .build()
                    val req = GetCredentialRequest.Builder().addCredentialOption(option).build()
                    val res = credentialManager.getCredential(activity, req)
                    return GoogleIdTokenCredential.createFrom(res.credential.data)
                }
                val cred = try {
                    fetch(true)
                } catch (_: NoCredentialException) {
                    fetch(false)
                }
                onToken(cred.idToken)
            } catch (_: GetCredentialCancellationException) {
                viewModel.showMessage(if (strings.isEnglish) "Cancelled" else "تم الإلغاء")
            } catch (_: NoCredentialException) {
                onNoCredential()
            } catch (e: Exception) {
                viewModel.showMessage(ErrorCopy.friendly(e, "Error"))
            }
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.background)
            .padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        contentPadding = PaddingValues(vertical = 12.dp)
    ) {
        statusMessage?.let { msg ->
            item {
                Surface(color = palette.emerald.copy(alpha = 0.16f), shape = RoundedCornerShape(10.dp)) {
                    Text(msg, color = palette.emerald, modifier = Modifier.padding(12.dp))
                }
            }
        }

        // User Profile Card (Cover backdrop behind centered avatar, neon Name, ID & @username underneath)
        item {
            Surface(
                color = palette.surface,
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(onClick = onOpenProfile)
            ) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    val coverUrl = user?.coverUrl.orEmpty()
                    // Cover strip (round-3 layout): the cover photo gets its own band
                    // at the TOP of the card and the avatar band moves BELOW it —
                    // previously the framed avatar was drawn over the centre of the
                    // cover (owner's screenshot: the crest sat on his face and the
                    // cover was unreadable). QR/edit buttons live inside this strip.
                    // Round 11 (item 6): the strip grows 120dp -> 190dp so the
                    // cover reads as a real header, not a sliver (the card is
                    // already full-width; the round-9 Fit/solid-backdrop rule
                    // is unchanged).
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(190.dp)
                            .clip(RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp))
                            // Round 9 (item 9): solid backdrop for the Fit
                            // cover's leftover band space (no blur ghost).
                            .background(palette.surfaceElevated)
                    ) {
                    if (coverUrl.isNotBlank()) {
                        // Round 9 (item 9 — SUPERSEDES the round-7 Crop
                        // instruction): the COMPLETE cover photo shows via
                        // ContentScale.Fit, uncropped and undistorted; the
                        // solid surfaceElevated band fills the rest. NO
                        // blurred ghost copy and NO scrim (round-7 rejection
                        // stands).
                        AsyncImage(
                            model = wesalImageModel(coverUrl),
                            contentDescription = null,
                            modifier = Modifier.fillMaxSize(),
                            contentScale = ContentScale.Fit
                        )
                    }
                        Box(modifier = Modifier.fillMaxWidth().padding(18.dp)) {
                            IconButton(
                                onClick = onOpenAccountShare,
                                modifier = Modifier.align(Alignment.TopStart).size(34.dp)
                            ) {
                                Icon(Icons.Default.QrCode2, contentDescription = strings.shareAccountQr, tint = palette.iconTint)
                            }
                            Icon(
                                imageVector = Icons.Default.Edit,
                                contentDescription = strings.edit,
                                tint = palette.iconTint,
                                modifier = Modifier.align(Alignment.TopEnd).size(20.dp)
                            )
                        }
                    }

                    val isNeonOn = user?.neonEnabled != false
                    val activeNeonColor = if (isNeonOn) user?.neonColor.orEmpty() else ""
                    val activeGlow = user?.neonGlowIntensity ?: 0.7f
                    // Avatar band fully BELOW the cover strip (round 5, FIX 2):
                    // the old -30.dp offset pulled the framed avatar up OVER the
                    // cover's bottom edge — the owner's screenshot complaint.
                    // Now a clear 14.dp gap strip separates cover bottom from
                    // frame top (the cutout head pop-out renders into that gap),
                    // on the plain card surface, so no scrim is needed behind
                    // the name/ID text.
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = 16.dp, end = 16.dp, top = 14.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        WesalAvatar(
                            imageUrl = user?.photoUrl.orEmpty(),
                            name = user?.displayName ?: "WESAL",
                            size = 76.dp,
                            frameId = user?.frameId.orEmpty(),
                            frameExpiresAt = user?.frameExpiresAt ?: 0L,
                            isCutout = user?.photoRemovedBg == true,
                            isUserFramed = user?.photoUserFramed == true,
                            iconUrl = WesalFrameLibrary.resolveIconUrl(user?.iconId, user?.iconUrl.orEmpty()),
                            neonColor = activeNeonColor,
                            neonGlowIntensity = activeGlow
                        )
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            WesalNameWithBadge(
                                name = user?.displayName?.ifBlank { if (strings.isEnglish) "Complete your name" else "أكمل اسمك" }
                                    ?: strings.loading,
                                isVerified = user?.isVerified == true,
                                style = MaterialTheme.typography.titleLarge,
                                color = palette.textPrimary,
                                fontWeight = FontWeight.Bold,
                                verificationType = user?.verificationType ?: "BLUE",
                                verificationGlowColor = user?.verificationGlowColor.orEmpty(),
                                verificationGlowEnabled = user?.verificationGlowEnabled != false,
                                verificationGlowIntensity = user?.verificationGlowIntensity ?: 0.7f,
                                neonColor = activeNeonColor,
                                neonGlowIntensity = activeGlow,
                                neonEnabled = isNeonOn,
                                iconUrl = WesalFrameLibrary.resolveIconUrl(user?.iconId, user?.iconUrl.orEmpty())
                            )
                            Surface(
                                color = palette.emerald.copy(alpha = 0.18f),
                                shape = CircleShape,
                                border = BorderStroke(1.2.dp, palette.emerald),
                                modifier = Modifier
                                    .size(28.dp)
                                    .clip(CircleShape)
                                    .clickable { showAccountsDialog = true }
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = Icons.Default.Add,
                                        contentDescription = strings.switchAccount,
                                        tint = palette.emerald,
                                        modifier = Modifier.size(18.dp)
                                    )
                                }
                            }
                        }
                        val numericLabel = user?.numericId?.takeIf { it.isNotBlank() }?.let { "ID: $it" }
                        val idLabel = user?.publicId?.takeIf { it.isNotBlank() }?.let { "@$it" }
                        val idLine = listOfNotNull(numericLabel, idLabel).joinToString("  •  ")
                        if (idLine.isNotBlank()) {
                            Text(
                                text = idLine,
                                style = wesalNeonTextStyle(
                                    baseStyle = MaterialTheme.typography.labelLarge,
                                    neonColorKey = activeNeonColor,
                                    glowIntensity = activeGlow,
                                    fallbackColor = palette.turquoise
                                ),
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        val hiddenPhone = user?.privacySettings?.hidePhoneNumber == true
                        val contactLine = if (!hiddenPhone) {
                            user?.phoneNumber?.takeIf { it.isNotBlank() }
                        } else {
                            null
                        }
                        if (!contactLine.isNullOrBlank()) {
                            Text(
                                text = contactLine,
                                style = MaterialTheme.typography.labelSmall,
                                color = palette.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        // Round 6 (item 5): the bio line renders the account's
                        // bio verbatim directly under the "ID: … • @…" line.
                        // When the account's bio IS its own handle (e.g. bio
                        // "eslamahmed" with publicId "eslamahmed") that line is
                        // a pure duplicate of the @handle already shown in the
                        // ID line — suppress ONLY that exact duplicate; any
                        // real bio text still shows unchanged.
                        val bioLine = user?.bio?.takeIf { bio ->
                            bio.isNotBlank() &&
                                bio.trim().removePrefix("@") != user?.publicId?.trim().orEmpty()
                        }
                        if (!bioLine.isNullOrBlank()) {
                            Text(
                                text = bioLine,
                                style = MaterialTheme.typography.bodySmall,
                                color = palette.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
        }

        item {
            SettingsRow(
                Icons.Default.AccountCircle,
                if (strings.isEnglish) "Account & Profile" else "الحساب والملف الشخصي",
                if (strings.isEnglish) "Name, @username, cover photo & business hours" else "الاسم، المعرف، الغلاف، الهاتف، وساعات العمل"
            ) {
                onOpenProfile()
            }
            SettingsRow(
                Icons.Default.QrCode2,
                strings.shareAccountQr,
                if (strings.isEnglish) "Share WESAL QR card and official link" else "بطاقة التعريف الشخصية ورمز QR"
            ) {
                onOpenAccountShare()
            }
            SettingsRow(
                Icons.Default.Lock,
                if (strings.isEnglish) "Privacy & Security" else "الخصوصية والأمان",
                if (strings.isEnglish) "Phone, birth date, visits, last seen & receipts" else "إخفاء الهاتف، الميلاد، الزيارات، وآخر ظهور"
            ) {
                showPrivacyDialog = true
            }
            SettingsRow(
                Icons.Default.EnhancedEncryption,
                if (strings.isEnglish) "Hidden Chats Password" else "كلمة مرور المحادثات المخفية",
                if (viewModel.hasHiddenChatsPassword()) {
                    if (strings.isEnglish) "Protected (${appSettings.hiddenChatIds.size} hidden)" else "مفعّلة (${appSettings.hiddenChatIds.size} محادثة مخفية)"
                } else {
                    if (strings.isEnglish) "Set password lock for hidden chats" else "تعيين قفل كلمة مرور للمحادثات المخفية"
                }
            ) {
                showHiddenLockDialog = true
            }
            SettingsRow(
                Icons.Default.Notifications,
                if (strings.isEnglish) "Notifications" else "الإشعارات",
                if (strings.isEnglish) "Messages, groups, calls, and stories" else "الرسائل، المجموعات، المكالمات، والحالات"
            ) {
                showNotifDialog = true
            }
            SettingsRow(
                icon = Icons.Default.DarkMode,
                title = strings.darkThemeTitle,
                subtitle = if (appSettings.darkTheme) strings.darkMode else strings.lightMode,
                trailing = {
                    Switch(
                        checked = appSettings.darkTheme,
                        onCheckedChange = viewModel::setDarkTheme
                    )
                }
            )
            SettingsRow(
                icon = Icons.Default.Language,
                title = strings.languageTitle,
                subtitle = if (appSettings.languageTag == "ar") strings.arabicLabel else strings.englishLabel,
                onClick = {
                    viewModel.setLanguage(if (appSettings.languageTag == "ar") "en" else "ar")
                }
            )
            Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
                Text(
                    text = if (strings.isEnglish) "Font Size (${(appSettings.fontScale * 100).toInt()}%)" else "حجم الخط (${(appSettings.fontScale * 100).toInt()}%)",
                    color = palette.textPrimary
                )
                Slider(
                    value = appSettings.fontScale,
                    onValueChange = viewModel::setFontScale,
                    valueRange = 0.85f..1.3f,
                    colors = SliderDefaults.colors(thumbColor = palette.turquoise, activeTrackColor = palette.emerald)
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = if (strings.isEnglish) "Personal App Accent Color" else "لون التطبيق الشخصي",
                    color = palette.textPrimary,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 6.dp)
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    WesalPersonalAccentPreset.entries.forEach { preset ->
                        val selected = WesalPersonalAccentPreset.fromKey(appSettings.personalAccentPreset) == preset
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (selected) palette.surfaceElevated else palette.surface,
                            border = BorderStroke(
                                width = if (selected) 1.8.dp else 1.dp,
                                color = if (selected) Color(preset.emeraldHex) else palette.border
                            ),
                            modifier = Modifier.clickable { viewModel.setPersonalAccentPreset(preset.key) }
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(16.dp)
                                        .clip(CircleShape)
                                        .background(
                                            Brush.linearGradient(
                                                listOf(Color(preset.emeraldHex), Color(preset.turquoiseHex))
                                            )
                                        )
                                )
                                Text(
                                    text = if (strings.isEnglish) preset.labelEn else preset.labelAr,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = palette.textPrimary,
                                    maxLines = 1
                                )
                            }
                        }
                    }
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    text = if (strings.isEnglish) "Personal Background & Surface Theme" else "خلفية وأسطح الواجهة",
                    color = palette.textPrimary,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 6.dp)
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    WesalPersonalSurfacePreset.entries.forEach { preset ->
                        val selected = WesalPersonalSurfacePreset.fromKey(appSettings.personalSurfacePreset) == preset
                        val swatchColor = Color(if (appSettings.darkTheme) preset.darkSurfaceHex else preset.lightSurfaceHex)
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (selected) palette.surfaceElevated else palette.surface,
                            border = BorderStroke(
                                width = if (selected) 1.8.dp else 1.dp,
                                color = if (selected) palette.turquoise else palette.border
                            ),
                            modifier = Modifier.clickable { viewModel.setPersonalSurfacePreset(preset.key) }
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(16.dp)
                                        .clip(CircleShape)
                                        .background(swatchColor)
                                        .border(1.dp, palette.border, CircleShape)
                                )
                                Text(
                                    text = if (strings.isEnglish) preset.labelEn else preset.labelAr,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = palette.textPrimary,
                                    maxLines = 1
                                )
                            }
                        }
                    }
                }
            }
            // §2.5: the old WesalTones rows that used to live here were DEAD — they wrote
            // to plain SharedPreferences that nothing in the app reads, so picking a tone
            // changed nothing audible. They were removed; the one live picker is the
            // per-account DataStore "Notification Preferences" dialog (SoundPickerCards
            // backed by setNotificationToneUri/setCallRingtoneUri) in this same screen.
            SettingsRow(
                Icons.Default.Storage,
                if (strings.isEnglish) "Build version" else "نسخة التطبيق",
                com.wesal.messenger.BuildConfig.BUILD_STAMP
            ) {
                // AUDIT-C: was an empty {} handler — a visibly tappable row
                // that did nothing. Surface the stamp in the status banner.
                viewModel.showMessage(com.wesal.messenger.BuildConfig.BUILD_STAMP)
            }
            SettingsRow(
                Icons.Default.Storage,
                if (strings.isEnglish) "Storage Cache" else "إدارة التخزين",
                if (strings.isEnglish) "Cache: $cacheText (Tap to clear)" else "الملفات المؤقتة: $cacheText (اضغط للمسح)"
            ) {
                viewModel.clearMediaCache(strings.isEnglish)
                cacheText = viewModel.getCacheSizeMb()
            }
            SettingsRow(
                Icons.Default.Devices,
                if (strings.isEnglish) "Devices & Sessions" else "الأجهزة والجلسات",
                if (strings.isEnglish) "${sessions.size} active sessions" else "${sessions.size} جلسة نشطة"
            ) {
                showSessionsDialog = true
            }
            SettingsRow(
                Icons.Default.Block,
                if (strings.isEnglish) "Blocked Users" else "قائمة الحظر",
                if (strings.isEnglish) "${user?.blockedUsers?.size ?: 0} blocked" else "${user?.blockedUsers?.size ?: 0} مستخدم محظور"
            ) {
                showBlockedDialog = true
            }

            SettingsRow(
                icon = Icons.Default.VerifiedUser,
                title = if (strings.isEnglish) "Subscriptions & Verification Requests" else "الاشتراكات وطلبات التوثيق",
                subtitle = if (mySubscriptionRequests.any { it.status == "PENDING" }) {
                    if (strings.isEnglish) "Pending review — tap to view status" else "لديك طلب قيد المراجعة — اضغط للمتابعة"
                } else {
                    if (strings.isEnglish) "Request verified badge with official ID" else "اطلب توثيق حسابك والشارات عبر صورة الهوية الرسمية"
                },
                tint = palette.verifiedBlue
            ) {
                showSubscriptionsDialog = true
            }

            SettingsRow(
                icon = Icons.Default.Support,
                title = strings.supportHelpTitle,
                subtitle = strings.submitTicketTitle,
                tint = palette.turquoise
            ) {
                showSupportDialog = true
            }

            // Sec 24/25 & User Binding Admin Rule: 10001 Support In-App Chat (replaces external WhatsApp developer link)
            SettingsRow(
                icon = Icons.Default.SupportAgent,
                title = strings.contactWesalAdmin,
                subtitle = strings.contactWesalAdminSubtitle,
                tint = palette.emerald
            ) {
                viewModel.openSupportChatWith10001(strings.isEnglish, onOpenChat)
            }

            // Round 18: «نشر حالة رسمية» used to live here (round 12);
            // by owner order (2026-11-28) it moved INTO the admin panel
            // (AdminSection.OFFICIAL_STORY) so regular users never see
            // the entry at all — not even an admin-gated one.

            // Sec 12 & Sec 51 & User Binding Admin Rule: "إدارة WESAL" for Super Admins (10001 / 10002) & delegated moderators
            if (isSuperAdmin || adminPermissions.hasAnyAccess()) {
                val adminBadgeLabel = when {
                    user?.numericId == Constants.OWNER_ADMIN_NUMERIC_ID ->
                        if (strings.isEnglish) "WESAL Owner Console (ID: 10001)" else "لوحة تحكم المالك والإدارة الشاملة (ID: 10001)"
                    user?.numericId == Constants.SECONDARY_ADMIN_NUMERIC_ID ->
                        if (strings.isEnglish) "WESAL Super Admin Console (ID: 10002)" else "لوحة تحكم الإدارة الكاملة (ID: 10002)"
                    adminPermissions.isFullSuperAdmin ->
                        if (strings.isEnglish) "WESAL Super Admin Console" else "لوحة تحكم الإدارة الشاملة"
                    else ->
                        if (strings.isEnglish) "WESAL Assistant Moderator Console" else "لوحة تحكم المشرف المساعد"
                }
                Surface(
                    color = palette.verifiedBlue.copy(alpha = 0.10f),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, palette.verifiedBlue.copy(alpha = 0.45f)),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 6.dp)
                        .clickable(onClick = onOpenAdminPanel)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        Icon(Icons.Default.AdminPanelSettings, contentDescription = null, tint = palette.verifiedBlue)
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = strings.adminVerificationTitle,
                                style = MaterialTheme.typography.titleMedium,
                                color = palette.verifiedBlue,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = adminBadgeLabel,
                                style = MaterialTheme.typography.bodySmall,
                                color = palette.textSecondary
                            )
                        }
                        Icon(Icons.Default.ChevronRight, contentDescription = null, tint = palette.verifiedBlue)
                    }
                }
            }

            // Round 23 (owner request 2026-11-28): the message-plane
            // switch in Settings — admins 10001/10002 ONLY. When the
            // «quota finished» wall hits, the owner flips the message
            // backend himself from here, «من غير كود»: the pick applies
            // on his device immediately (even while Firestore writes
            // are quota-dead) and generalizes to the fleet once the
            // config doc write lands. The automatic router remains the
            // primary mechanism in «تلقائي».
            // Round 24: the gate is the on-device verdict OR the live
            // profile's numeric ID — the live flow alone nulls out
            // under a dead Firestore and hid this card from the owner
            // on r23 in exactly the quota conditions it exists for.
            if (isPlaneAdmin || (user?.numericId ?: "") in Constants.ADMIN_NUMERIC_IDS) {
                Surface(
                    color = palette.surface,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 6.dp)
                ) {
                    Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(Icons.Default.SwapHoriz, contentDescription = null, tint = palette.turquoise)
                            Text(
                                text = if (strings.isEnglish) "Message server" else "خادم الرسائل",
                                style = MaterialTheme.typography.titleMedium,
                                color = palette.textPrimary,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1
                            )
                        }
                        Text(
                            text = if (strings.isEnglish)
                                "Automatic failover always runs. Pick a server only to override it manually."
                            else
                                "التحويل التلقائي بين الخوادم شغال دايماً. اختار خادم بس لو عايز تفرضه يدوياً.",
                            style = MaterialTheme.typography.bodySmall,
                            color = palette.textSecondary,
                            modifier = Modifier.padding(top = 4.dp)
                        )
                        val planeOptions = listOf(
                            Triple(
                                "auto",
                                if (strings.isEnglish) "Automatic" else "تلقائي",
                                if (strings.isEnglish) "The system routes to the working server" else "النظام بيحوّل للخادم الشغال"
                            ),
                            Triple(
                                "firestore",
                                "Firebase",
                                if (strings.isEnglish) "Messages on Firebase first" else "الرسائل على فايربيز أولاً"
                            ),
                            Triple(
                                "supabase",
                                "Supabase",
                                if (strings.isEnglish) "Messages on Supabase first" else "الرسائل على Supabase أولاً"
                            )
                        )
                        planeOptions.forEach { (wire, label, hint) ->
                            val selected = messagePlanePreference.selectedWire == wire
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { viewModel.setMessagePlane(wire, strings.isEnglish) }
                                    .padding(vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                Icon(
                                    if (selected) Icons.Default.RadioButtonChecked else Icons.Default.RadioButtonUnchecked,
                                    contentDescription = null,
                                    tint = if (selected) palette.emerald else palette.iconTint
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = label,
                                        style = MaterialTheme.typography.titleSmall,
                                        color = palette.textPrimary,
                                        maxLines = 1
                                    )
                                    Text(
                                        text = hint,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = palette.textSecondary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                if (selected) {
                                    Icon(Icons.Default.Check, contentDescription = null, tint = palette.emerald)
                                }
                            }
                        }
                        Text(
                            text = if (messagePlanePreference.fleetSynced) {
                                if (strings.isEnglish) "Active for everyone" else "مفعّل للكل"
                            } else {
                                if (strings.isEnglish)
                                    "Active on your device now — it will apply to everyone as soon as Firebase accepts writes"
                                else
                                    "مفعّل على جهازك الآن — هيتعمم على الكل أول ما فايربيز يقبل الكتابة"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = if (messagePlanePreference.fleetSynced) palette.emerald else palette.warning,
                            modifier = Modifier.padding(top = 4.dp)
                        )
                    }
                }
                // Round 25 (owner addition): the same three-state
                // control for the other two traffic classes —
                // presence+profiles and call signaling — behind the
                // same on-device admin gate, driving the same shared
                // repository control as the admin-panel cards.
                ClassPlaneSwitchCard(
                    title = if (strings.isEnglish) "Presence & profiles server" else "خادم الحضور والملفات",
                    subtitle = if (strings.isEnglish)
                        "Automatic failover always runs. Pick a server only to override it manually."
                    else
                        "التحويل التلقائي بين الخوادم شغال دايماً. اختار خادم بس لو عايز تفرضه يدوياً.",
                    autoHint = if (strings.isEnglish) "The system routes to the working server" else "النظام بيحوّل للخادم الشغال",
                    firestoreHint = if (strings.isEnglish) "Presence & profiles on Firebase first" else "الحضور والملفات على فايربيز أولاً",
                    supabaseHint = if (strings.isEnglish) "Presence & profiles on Supabase first" else "الحضور والملفات على Supabase أولاً",
                    preference = presencePlanePreference,
                    isEnglish = strings.isEnglish,
                    onPick = { wire ->
                        viewModel.setClassPlane(
                            com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES,
                            wire,
                            strings.isEnglish
                        )
                    }
                )
                ClassPlaneSwitchCard(
                    title = if (strings.isEnglish) "Call signaling server" else "خادم إشارات المكالمات",
                    subtitle = if (strings.isEnglish)
                        "Automatic failover always runs. Pick a server only to override it manually."
                    else
                        "التحويل التلقائي بين الخوادم شغال دايماً. اختار خادم بس لو عايز تفرضه يدوياً.",
                    autoHint = if (strings.isEnglish) "The system routes to the working server" else "النظام بيحوّل للخادم الشغال",
                    firestoreHint = if (strings.isEnglish) "Call signaling on Firebase first" else "إشارات المكالمات على فايربيز أولاً",
                    supabaseHint = if (strings.isEnglish) "Call signaling on Supabase first" else "إشارات المكالمات على Supabase أولاً",
                    preference = callPlanePreference,
                    isEnglish = strings.isEnglish,
                    onPick = { wire ->
                        viewModel.setClassPlane(
                            com.wesal.messenger.core.util.ClassPlaneRouter.TrafficClass.CALL_SIGNALING,
                            wire,
                            strings.isEnglish
                        )
                    }
                )
            }

            SettingsRow(
                icon = Icons.AutoMirrored.Filled.ExitToApp,
                title = strings.signOut,
                subtitle = if (strings.isEnglish) "End current device session" else "إنهاء الجلسة على هذا الجهاز",
                tint = palette.error,
                onClick = { showSignOutConfirm = true }
            )

            // Sec 40: Permanent Account Deletion directly below Sign Out
            SettingsRow(
                icon = Icons.Default.DeleteForever,
                title = if (strings.isEnglish) "Permanently Delete Account" else "إزالة الحساب نهائيًا",
                subtitle = if (strings.isEnglish) "Permanently erase account & unlink WESAL data" else "حذف الحساب نهائيًا من WESAL (يتطلب إعادة تأكيد)",
                tint = palette.error,
                onClick = { showDeleteAccountDialog = true }
            )
        }
    }

    if (showSignOutConfirm) {
        AlertDialog(
            onDismissRequest = { showSignOutConfirm = false },
            containerColor = palette.surface,
            title = { Text(strings.signOutConfirmTitle, color = palette.textPrimary) },
            text = { Text(strings.signOutConfirmMessage, color = palette.textSecondary) },
            confirmButton = {
                Button(
                    onClick = {
                        showSignOutConfirm = false
                        viewModel.signOut(onSignedOut)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.error)
                ) { Text(strings.signOut) }
            },
            dismissButton = {
                TextButton(onClick = { showSignOutConfirm = false }) { Text(strings.cancel) }
            }
        )
    }

    if (showDeleteAccountDialog) {
        var passwordForReauth by remember { mutableStateOf("") }
        var confirmedUnderstanding by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { if (!isDeletingAccount) showDeleteAccountDialog = false },
            containerColor = palette.surface,
            title = {
                Text(
                    text = if (strings.isEnglish) "Permanently Delete Account" else "إزالة الحساب نهائيًا",
                    color = palette.error,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = if (strings.isEnglish) {
                            "Warning: This action permanently deletes your account, releases your @username, and cannot be undone."
                        } else {
                            "تنبيه هام: حذف الحساب نهائي ولا يمكن التراجع عنه، وسيتم إخفاء حسابك وإلغاء جميع الجلسات النشطة وتحرير معرفك."
                        },
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.bodyMedium
                    )
                    OutlinedTextField(
                        colors = wesalFieldColors(),
                        value = passwordForReauth,
                        onValueChange = { passwordForReauth = it },
                        label = { Text(if (strings.isEnglish) "Password (if email login)" else "كلمة المرور (لحسابات البريد)") },
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    // §10.5: the same deletion/retention disclosure, linked from
                    // the delete-account confirmation itself.
                    TextButton(onClick = { showDeletionInfoDialog = true }) {
                        Text(
                            if (strings.isEnglish) "Deletion & data retention — what exactly is deleted?" else "الحذف والاحتفاظ بالبيانات — ما الذي يُحذف بالضبط؟",
                            color = palette.turquoise,
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = confirmedUnderstanding, onCheckedChange = { confirmedUnderstanding = it })
                        Text(
                            text = if (strings.isEnglish) "I understand this is permanent" else "أؤكد رغبتي في حذف الحساب نهائيًا",
                            style = MaterialTheme.typography.bodySmall,
                            color = palette.textPrimary
                        )
                    }
                    if (isDeletingAccount) {
                        LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = palette.error)
                    }
                }
            },
            confirmButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        enabled = confirmedUnderstanding && !isDeletingAccount,
                        onClick = {
                            fetchGoogleTokenAndRun(
                                onToken = { idToken ->
                                    viewModel.deleteAccountPermanently(null, idToken, strings.isEnglish) {
                                        showDeleteAccountDialog = false
                                        onSignedOut()
                                    }
                                },
                                onNoCredential = {
                                    viewModel.showMessage(if (strings.isEnglish) "Use password or try Google re-auth" else "أدخل كلمة المرور أو أعد المصادقة بـ Google")
                                }
                            )
                        }
                    ) {
                        Text("Google", color = palette.turquoise)
                    }
                    Button(
                        enabled = confirmedUnderstanding && !isDeletingAccount,
                        onClick = {
                            viewModel.deleteAccountPermanently(passwordForReauth, null, strings.isEnglish) {
                                showDeleteAccountDialog = false
                                onSignedOut()
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.error)
                    ) { Text(if (strings.isEnglish) "Delete Forever" else "حذف نهائي") }
                }
            },
            dismissButton = {
                TextButton(enabled = !isDeletingAccount, onClick = { showDeleteAccountDialog = false }) {
                    Text(strings.cancel)
                }
            }
        )
    }

    // §10.5 deletion & data-retention disclosure (plain language, bilingual).
    // Linked from Settings → Privacy and from the delete-account confirmation.
    if (showDeletionInfoDialog) {
        AlertDialog(
            onDismissRequest = { showDeletionInfoDialog = false },
            containerColor = palette.surface,
            title = {
                Text(
                    if (strings.isEnglish) "Deletion & data retention" else "الحذف والاحتفاظ بالبيانات",
                    color = palette.textPrimary,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = if (strings.isEnglish) "What account deletion removes" else "ما الذي يزيله حذف الحساب",
                        color = palette.textPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = "عند حذف حسابك نهائيًا يتم حذف ملفك الشخصي وصورتك وبيانات حسابك، وتسجيل خروجك من كل الأجهزة، وتحرير اسم المستخدم الخاص بك، ولا يمكن التراجع عن الحذف.",
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.bodySmall
                    )
                    Text(
                        text = "Deleting your account permanently removes your profile, photo and account data, signs you out on every device, releases your @username, and cannot be undone.",
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.bodySmall
                    )
                    Text(
                        text = if (strings.isEnglish) "What we keep, and why" else "ما الذي نحتفظ به ولماذا",
                        color = palette.textPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = "نحتفظ بسجل مختصر (علامة حذف) وببصمات مشفّرة لمعرّفاتك (مثل البريد والهاتف) فقط، لمنع إساءة الاستخدام ومنع الحسابات المحظورة من إعادة التسجيل. لا نحتفظ بمحتوى محادثاتك أو ملفاتك لهذا الغرض.",
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.bodySmall
                    )
                    Text(
                        text = "We keep only a minimal tombstone record and hashed identifiers (such as email/phone hashes) to prevent abuse and stop banned accounts from re-registering. We do not keep your chat content or files for this.",
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.bodySmall
                    )
                    Text(
                        text = if (strings.isEnglish) "Messages in other people's chats" else "الرسائل داخل محادثات الآخرين",
                        color = palette.textPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = "الرسائل التي أرسلتها داخل محادثات أشخاص آخرين لا تُحذف من أجهزتهم أو من سجل محادثاتهم عند حذف حسابك؛ تبقى ظاهرة لديهم كرسائل من حساب محذوف.",
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.bodySmall
                    )
                    Text(
                        text = "Messages you sent inside other people's chats are NOT deleted from their devices or their chat history when you delete your account; they remain visible to them as messages from a deleted account.",
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.bodySmall
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = { showDeletionInfoDialog = false }) { Text(strings.close) }
            }
        )
    }

    if (showHiddenLockDialog) {
        val hasExisting = remember(showHiddenLockDialog) { viewModel.hasHiddenChatsPassword() }
        val existingQ = remember(showHiddenLockDialog) { viewModel.getHiddenChatsRecoveryQuestion() }
        var currentPass by remember { mutableStateOf("") }
        var newPass by remember { mutableStateOf("") }
        var showPassChars by remember { mutableStateOf(false) }
        var recoveryQ by remember { mutableStateOf(existingQ.ifBlank { if (strings.isEnglish) "Your favorite city?" else "ما اسم مدينتك المفضلة؟" }) }
        var recoveryA by remember { mutableStateOf("") }
        var recoveryMode by remember { mutableStateOf(false) }
        var resetAnswer by remember { mutableStateOf("") }

        AlertDialog(
            onDismissRequest = { showHiddenLockDialog = false },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Hidden Chats Security" else "أمان المحادثات المخفية", color = palette.textPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = if (strings.isEnglish) {
                            "Stored locally using salted PBKDF2 + Android Keystore. Forgetting the password without recovery will require unhiding all hidden chats."
                        } else {
                            "يُحفظ التشفير محليًا عبر Android Keystore. إذا نسيت كلمة المرور بدون سؤال الاستعادة ستحتاج لإلغاء إخفاء جميع المحادثات عند إعادة الضبط."
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = palette.textSecondary
                    )
                    // Spec §8.2: hidden chats unlock ONLY by typing the password into
                    // the chats search box. Settings manages the password itself
                    // (set/change/recovery below) — there is deliberately no
                    // "open hidden chats" entry point here anymore.
                    Text(
                        text = if (strings.isEnglish) {
                            "To open your hidden chats, type the password in the chats search box."
                        } else {
                            "لفتح المحادثات المخفية اكتب كلمة المرور في مربع بحث المحادثات."
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = palette.turquoise
                    )
                    if (!recoveryMode) {
                        if (hasExisting) {
                            OutlinedTextField(
                                colors = wesalFieldColors(),
                                value = currentPass,
                                onValueChange = { currentPass = it },
                                label = { Text(if (strings.isEnglish) "Current Password" else "كلمة المرور الحالية") },
                                visualTransformation = if (showPassChars) VisualTransformation.None else PasswordVisualTransformation(),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                trailingIcon = {
                                    IconButton(onClick = { showPassChars = !showPassChars }) {
                                        Icon(
                                            if (showPassChars) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                            contentDescription = null,
                                            tint = palette.textSecondary
                                        )
                                    }
                                },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                        OutlinedTextField(
                            colors = wesalFieldColors(),
                            value = newPass,
                            onValueChange = { newPass = it },
                            label = { Text(if (strings.isEnglish) "New Password (letters/numbers)" else "كلمة المرور الجديدة (حروف وأرقام)") },
                            visualTransformation = if (showPassChars) VisualTransformation.None else PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                            trailingIcon = {
                                IconButton(onClick = { showPassChars = !showPassChars }) {
                                    Icon(
                                        if (showPassChars) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                        contentDescription = null,
                                        tint = palette.textSecondary
                                    )
                                }
                            },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            colors = wesalFieldColors(),
                            value = recoveryQ,
                            onValueChange = { recoveryQ = it },
                            label = { Text(if (strings.isEnglish) "Recovery Question" else "سؤال الاستعادة") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            colors = wesalFieldColors(),
                            value = recoveryA,
                            onValueChange = { recoveryA = it },
                            label = { Text(if (strings.isEnglish) "Recovery Answer" else "إجابة سؤال الاستعادة") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        if (hasExisting) {
                            TextButton(onClick = { recoveryMode = true }) {
                                Text(if (strings.isEnglish) "Forgot password? Recover or Reset" else "نسيت كلمة المرور؟ استعادة / مسح القفل", color = palette.warning)
                            }
                        }
                    } else {
                        if (existingQ.isNotBlank()) {
                            Text(existingQ, color = palette.turquoise, fontWeight = FontWeight.SemiBold)
                            OutlinedTextField(
                                colors = wesalFieldColors(),
                                value = resetAnswer,
                                onValueChange = { resetAnswer = it },
                                label = { Text(if (strings.isEnglish) "Answer" else "إجابتك") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Button(
                                onClick = {
                                    if (viewModel.resetHiddenChatsWithRecovery(resetAnswer, strings.isEnglish)) {
                                        showHiddenLockDialog = false
                                    }
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) { Text(if (strings.isEnglish) "Verify & Unlock" else "تحقق وفك القفل") }
                        }
                        OutlinedButton(
                            onClick = {
                                viewModel.forceResetHiddenChats(strings.isEnglish)
                                showHiddenLockDialog = false
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(if (strings.isEnglish) "Clear Lock & Unhide All" else "مسح القفل وإظهار جميع المحادثات", color = palette.error)
                        }
                    }
                }
            },
            confirmButton = {
                if (!recoveryMode) {
                    Button(
                        onClick = {
                            if (viewModel.setupHiddenChatsPassword(currentPass, newPass, recoveryQ, recoveryA, strings.isEnglish)) {
                                showHiddenLockDialog = false
                            }
                        }
                    ) { Text(strings.save) }
                }
            },
            dismissButton = {
                TextButton(onClick = { showHiddenLockDialog = false }) { Text(strings.close) }
            }
        )
    }

    if (showAccountsDialog) {
        // Real switcher (§3.2): email accounts with a stored "حفظ الدخول" credential
        // switch in place; Google accounts re-authenticate; accounts without a stored
        // credential fall back to the add-account flow with the email prefilled.
        AccountSwitcherDialog(
            accounts = savedAccounts,
            currentUid = user?.uid,
            isSwitching = isSwitchingAccount,
            onDismiss = { showAccountsDialog = false },
            onSwitch = { acc ->
                when {
                    acc.provider == "google" -> {
                        fetchGoogleTokenAndRun(
                            onToken = { token ->
                                showAccountsDialog = false
                                viewModel.switchToGoogleIdToken(token, strings.isEnglish, onAccountSwitched)
                            },
                            onNoCredential = {
                                showAccountsDialog = false
                                onOpenAddAccount(null)
                            }
                        )
                    }
                    viewModel.switchToSavedEmailAccount(acc, strings.isEnglish, onAccountSwitched) -> {
                        showAccountsDialog = false
                    }
                    else -> {
                        showAccountsDialog = false
                        onOpenAddAccount(acc.email.takeIf { it.isNotBlank() })
                    }
                }
            },
            onAddAccount = {
                showAccountsDialog = false
                onOpenAddAccount(null)
            },
            onRemove = { acc -> viewModel.removeSavedAccount(acc.uid) }
        )
    }

    if (showPrivacyDialog && user != null) {
        var ps by remember { mutableStateOf(user!!.privacySettings) }
        var groupAddPrivacy by remember { mutableStateOf(user!!.groupAddPrivacy) }
        AlertDialog(
            onDismissRequest = { showPrivacyDialog = false },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Privacy Settings" else "إعدادات الخصوصية", color = palette.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    PrivacyCycleRow(if (strings.isEnglish) "Last Seen" else "آخر ظهور", ps.lastSeenVisibility) { ps = ps.copy(lastSeenVisibility = it) }
                    PrivacyCycleRow(if (strings.isEnglish) "Online Status" else "حالة الاتصال", ps.onlineVisibility) { ps = ps.copy(onlineVisibility = it) }
                    PrivacyCycleRow(if (strings.isEnglish) "Profile Photo" else "صورة الحساب", ps.profilePhotoVisibility) { ps = ps.copy(profilePhotoVisibility = it) }
                    PrivacyCycleRow(if (strings.isEnglish) "Stories" else "الحالات", ps.storiesVisibility) { ps = ps.copy(storiesVisibility = it) }
                    HorizontalDivider(color = palette.border)
                    Text(
                        text = strings.groupAddPrivacyTitle,
                        color = palette.textPrimary,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        GroupAddPrivacy.entries.forEach { mode ->
                            val label = when (mode) {
                                GroupAddPrivacy.EVERYONE -> strings.whoCanAddEveryone
                                GroupAddPrivacy.CONTACTS -> strings.whoCanAddContacts
                                GroupAddPrivacy.NOBODY -> strings.whoCanAddNobody
                            }
                            FilterChip(
                                selected = groupAddPrivacy == mode,
                                onClick = { groupAddPrivacy = mode },
                                label = { Text(label, maxLines = 1) }
                            )
                        }
                    }
                    HorizontalDivider(color = palette.border)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (strings.isEnglish) "Read Receipts" else "إيصالات القراءة", color = palette.textPrimary)
                        Switch(checked = ps.readReceiptsEnabled, onCheckedChange = { ps = ps.copy(readReceiptsEnabled = it) })
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(strings.hidePhoneNumberTitle, color = palette.textPrimary)
                        Switch(checked = ps.hidePhoneNumber, onCheckedChange = { ps = ps.copy(hidePhoneNumber = it) })
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (strings.isEnglish) "Hide Birth Date" else "إخفاء تاريخ الميلاد", color = palette.textPrimary)
                        Switch(checked = ps.hideBirthDate, onCheckedChange = { ps = ps.copy(hideBirthDate = it) })
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (strings.isEnglish) "Hide Profile Photo from Others" else "إخفاء الصورة الشخصية عن الآخرين", color = palette.textPrimary)
                        Switch(checked = ps.hideAvatarPhoto, onCheckedChange = { ps = ps.copy(hideAvatarPhoto = it) })
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (strings.isEnglish) "Hide Cover Photo from Others" else "إخفاء صورة الغلاف عن الآخرين", color = palette.textPrimary)
                        Switch(checked = ps.hideCoverPhoto, onCheckedChange = { ps = ps.copy(hideCoverPhoto = it) })
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (strings.isEnglish) "Record Profile Visits" else "تسجيل زوار الحساب", color = palette.textPrimary)
                        Switch(checked = ps.recordProfileVisits, onCheckedChange = { ps = ps.copy(recordProfileVisits = it) })
                    }
                    // FIX 3 (round 5): screenshot / screen-recording protection
                    // for chat screens (FLAG_SECURE). Default ON. Hidden chats
                    // and view-once media stay protected even when this is OFF
                    // (see ScreenshotProtectionPolicy).
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (strings.isEnglish) "Protect chats from screenshots" else "حماية المحادثات من تصوير الشاشة", color = palette.textPrimary)
                        Switch(checked = ps.screenshotProtectionEnabled, onCheckedChange = { ps = ps.copy(screenshotProtectionEnabled = it) })
                    }
                    HorizontalDivider(color = palette.border)
                    // §10.5: deletion & retention disclosure entry (privacy section).
                    OutlinedButton(
                        onClick = { showDeletionInfoDialog = true },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.DeleteForever, contentDescription = null, tint = palette.error, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(
                            if (strings.isEnglish) "Deletion & data retention" else "الحذف والاحتفاظ بالبيانات",
                            color = palette.error
                        )
                    }
                }
            },
            confirmButton = {
                Button(onClick = {
                    viewModel.updatePrivacy(ps)
                    viewModel.updateGroupAddPrivacy(groupAddPrivacy)
                    showPrivacyDialog = false
                }) { Text(strings.save) }
            },
            dismissButton = {
                TextButton(onClick = { showPrivacyDialog = false }) { Text(strings.close) }
            }
        )
    }

    if (showNotifDialog) {
        var activePreviewTone by remember { mutableStateOf<Ringtone?>(null) }
        var previewKind by remember { mutableStateOf<String?>(null) }

        fun stopActivePreview() {
            runCatching { activePreviewTone?.stop() }
            activePreviewTone = null
            previewKind = null
        }

        fun togglePreview(kind: String, rawUri: String, defaultType: Int) {
            if (previewKind == kind) {
                stopActivePreview()
                return
            }
            stopActivePreview()
            val targetUri = rawUri.takeIf { it.isNotBlank() }?.let { runCatching { Uri.parse(it) }.getOrNull() }
                ?: RingtoneManager.getDefaultUri(defaultType)
            runCatching {
                val ring = RingtoneManager.getRingtone(context, targetUri)
                if (ring != null) {
                    ring.play()
                    activePreviewTone = ring
                    previewKind = kind
                }
            }
        }

        fun resolveSoundTitle(rawUri: String, defaultType: Int): String {
            if (rawUri.isBlank()) return strings.defaultSoundLabel
            return runCatching {
                val uri = Uri.parse(rawUri)
                RingtoneManager.getRingtone(context, uri)?.getTitle(context)?.takeIf { it.isNotBlank() }
            }.getOrNull() ?: strings.defaultSoundLabel
        }

        DisposableEffect(Unit) {
            onDispose { stopActivePreview() }
        }

        AlertDialog(
            onDismissRequest = {
                stopActivePreview()
                showNotifDialog = false
            },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Notification Preferences" else "تفضيلات الإشعارات", color = palette.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    // §2.4: one-time battery-exemption card (renders nothing when
                    // the app is already exempt or the card was dismissed).
                    BatteryExemptionCard(
                        dismissed = batteryCardDismissed,
                        onDismiss = { viewModel.setBatteryExemptionCardDismissed(true) }
                    )
                    NotifSwitchRow(if (strings.isEnglish) "Chat Messages" else "رسائل الدردشة", appSettings.notificationsMessages) {
                        viewModel.updateNotificationPrefs(messages = it)
                    }
                    NotifSwitchRow(if (strings.isEnglish) "Group Messages" else "رسائل المجموعات", appSettings.notificationsGroups) {
                        viewModel.updateNotificationPrefs(groups = it)
                    }
                    NotifSwitchRow(if (strings.isEnglish) "Incoming Calls" else "المكالمات الواردة", appSettings.notificationsCalls) {
                        viewModel.updateNotificationPrefs(calls = it)
                    }
                    NotifSwitchRow(if (strings.isEnglish) "New Stories" else "الحالات الجديدة", appSettings.notificationsStories) {
                        viewModel.updateNotificationPrefs(stories = it)
                    }

                    HorizontalDivider(color = palette.border)

                    // Per-account Notification Tone Picker
                    SoundPickerCard(
                        title = strings.notificationToneTitle,
                        currentTitle = resolveSoundTitle(appSettings.notificationToneUri, RingtoneManager.TYPE_NOTIFICATION),
                        isPreviewing = previewKind == "NOTIF",
                        hasCustomTone = appSettings.notificationToneUri.isNotBlank(),
                        onPick = {
                            stopActivePreview()
                            val existing = appSettings.notificationToneUri.takeIf { it.isNotBlank() }?.let { Uri.parse(it) }
                                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                            val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER).apply {
                                putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_NOTIFICATION)
                                putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, strings.notificationToneTitle)
                                putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true)
                                putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
                                putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, existing)
                            }
                            notifTonePicker.launch(intent)
                        },
                        onPreviewToggle = {
                            togglePreview("NOTIF", appSettings.notificationToneUri, RingtoneManager.TYPE_NOTIFICATION)
                        },
                        onReset = {
                            stopActivePreview()
                            viewModel.setNotificationToneUri("")
                        },
                        onImport = {
                            stopActivePreview()
                            notifToneFilePicker.launch(arrayOf("audio/*"))
                        }
                    )

                    // Per-account Call Ringtone Picker
                    SoundPickerCard(
                        title = strings.callRingtoneTitle,
                        currentTitle = resolveSoundTitle(appSettings.callRingtoneUri, RingtoneManager.TYPE_RINGTONE),
                        isPreviewing = previewKind == "CALL",
                        hasCustomTone = appSettings.callRingtoneUri.isNotBlank(),
                        onPick = {
                            stopActivePreview()
                            val existing = appSettings.callRingtoneUri.takeIf { it.isNotBlank() }?.let { Uri.parse(it) }
                                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                            val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER).apply {
                                putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_RINGTONE)
                                putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, strings.callRingtoneTitle)
                                putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true)
                                putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
                                putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, existing)
                            }
                            callRingtonePicker.launch(intent)
                        },
                        onPreviewToggle = {
                            togglePreview("CALL", appSettings.callRingtoneUri, RingtoneManager.TYPE_RINGTONE)
                        },
                        onReset = {
                            stopActivePreview()
                            viewModel.setCallRingtoneUri("")
                        },
                        onImport = {
                            stopActivePreview()
                            callToneFilePicker.launch(arrayOf("audio/*"))
                        }
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    stopActivePreview()
                    showNotifDialog = false
                }) { Text(strings.close) }
            }
        )
    }

    if (showSessionsDialog) {
        AlertDialog(
            onDismissRequest = { showSessionsDialog = false; viewModel.clearSessionLinkToken() },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Active Sessions" else "الأجهزة والجلسات النشطة", color = palette.textPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    // §13.4: sessions sync state — LOADING shows progress, ERROR
                    // shows the message with a Retry that restarts collection;
                    // READY falls through to the existing list unchanged.
                    when (sessionsSyncState.status) {
                        ChatListSyncStatus.LOADING -> {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    color = palette.turquoise,
                                    strokeWidth = 2.dp
                                )
                                Text(
                                    if (strings.isEnglish) "Loading sessions…" else "جارٍ تحميل الجلسات…",
                                    color = palette.textSecondary,
                                    style = MaterialTheme.typography.bodySmall
                                )
                            }
                        }
                        ChatListSyncStatus.ERROR -> {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    sessionsSyncState.errorMessage?.takeIf { it.isNotBlank() }
                                        ?: if (strings.isEnglish) "Could not load sessions" else "تعذر تحميل الجلسات",
                                    color = palette.error,
                                    style = MaterialTheme.typography.bodySmall
                                )
                                OutlinedButton(
                                    onClick = { viewModel.retrySessionsSync() },
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text(if (strings.isEnglish) "Retry" else "إعادة المحاولة", color = palette.turquoise)
                                }
                            }
                        }
                        ChatListSyncStatus.READY -> Unit
                    }
                    LazyColumn(modifier = Modifier.heightIn(max = 220.dp)) {
                        items(sessions, key = { it.sessionId }) { session ->
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = session.deviceName + if (session.isCurrent) (if (strings.isEnglish) " (This Device)" else " (هذا الجهاز)") else "",
                                        color = palette.textPrimary,
                                        fontWeight = FontWeight.Medium
                                    )
                                    Text(
                                        text = "${session.osVersion} • ${DateTimeUtils.formatChatListTime(session.lastActiveAt)}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = palette.textSecondary
                                    )
                                }
                                if (!session.isCurrent) {
                                    TextButton(onClick = { viewModel.revokeSession(session.sessionId) }) {
                                        Text(if (strings.isEnglish) "Revoke" else "إنهاء", color = palette.error)
                                    }
                                }
                            }
                        }
                    }
                    if (sessions.size > 1) {
                        OutlinedButton(
                            onClick = { viewModel.revokeAllOtherSessions(strings.isEnglish) },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(if (strings.isEnglish) "End All Other Sessions" else "إنهاء جميع الجلسات الأخرى", color = palette.error)
                        }
                    }
                    OutlinedButton(
                        onClick = { viewModel.createSessionLinkToken() },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.QrCode2, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (strings.isEnglish) "Generate 5-Min Link Token" else "رمز ربط جهاز جديد (صالح 5 دقائق)", color = palette.turquoise)
                    }
                    sessionLinkToken?.let { tok ->
                        // §3.6 (round-4): the session-link token is a live login
                        // credential — it must NEVER be rendered as selectable or
                        // copyable text. QR code + system share sheet only. The
                        // shared payload is exactly what the old tap-to-copy
                        // action put on the clipboard: the raw token itself.
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            WesalQrCodeBox(payload = tok, size = 180.dp)
                            Text(
                                text = if (strings.isEnglish) "Single-use • Scan or share to link the new device" else "استخدام لمرة واحدة • امسح الرمز أو شاركه لربط الجهاز الجديد",
                                style = MaterialTheme.typography.labelSmall,
                                color = palette.textSecondary
                            )
                            OutlinedButton(
                                onClick = {
                                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                        type = "text/plain"
                                        putExtra(Intent.EXTRA_TEXT, tok)
                                    }
                                    context.startActivity(
                                        Intent.createChooser(
                                            shareIntent,
                                            if (strings.isEnglish) "Share link token" else "مشاركة رمز الربط"
                                        )
                                    )
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Icon(Icons.Default.Share, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(if (strings.isEnglish) "Share" else "مشاركة", color = palette.turquoise)
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showSessionsDialog = false; viewModel.clearSessionLinkToken() }) { Text(strings.close) }
            }
        )
    }

    if (showBlockedDialog) {
        val blocked = user?.blockedUsers.orEmpty()
        LaunchedEffect(blocked) { viewModel.loadBlockedUserDetails(blocked) }
        AlertDialog(
            onDismissRequest = { showBlockedDialog = false },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Blocked Users" else "المستخدمون المحظورون", color = palette.textPrimary) },
            text = {
                if (blocked.isEmpty()) {
                    Text(if (strings.isEnglish) "No blocked users" else "لا يوجد مستخدمون محظورون", color = palette.textSecondary)
                } else {
                    LazyColumn(modifier = Modifier.heightIn(max = 250.dp)) {
                        items(blocked) { uid ->
                            // R17 (G-31, §6.5): never render the raw
                            // Firebase UID — show the account's name /
                            // @publicId / numeric ID, or a plain "blocked
                            // user" label when it no longer resolves.
                            val details = blockedUserDetails[uid]
                            val label = details?.displayName?.takeIf { it.isNotBlank() }
                                ?: details?.publicId?.takeIf { it.isNotBlank() }?.let { "@$it" }
                                ?: if (strings.isEnglish) "Blocked user" else "مستخدم محظور"
                            val idLine = details?.numericId?.takeIf { it.isNotBlank() }
                                ?.let { if (strings.isEnglish) "WESAL ID: $it" else "معرّف وصال: $it" }
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(label, color = palette.textPrimary)
                                    if (idLine != null) {
                                        Text(idLine, color = palette.textSecondary, style = MaterialTheme.typography.labelSmall)
                                    }
                                }
                                TextButton(onClick = { viewModel.unblockUser(uid) }) {
                                    Text(if (strings.isEnglish) "Unblock" else "إلغاء الحظر", color = palette.turquoise)
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { showBlockedDialog = false }) { Text(strings.close) } }
        )
    }

    if (showSubscriptionsDialog) {
        var selectedSeal by remember { mutableStateOf(VerificationSealType.BLUE) }
        var selectedGlow by remember { mutableStateOf(NeonColorPreset.NONE) }
        var selectedFrameId by remember { mutableStateOf("") }
        var cutoutPreview by remember { mutableStateOf(user?.photoRemovedBg == true) }
        var idPhotoUri by remember { mutableStateOf<Uri?>(null) }
        var requestNote by remember { mutableStateOf("") }
        // Round 5: the «إطارات متحركة» set is requestable/selectable in the same
        // subscription flow as the customer frames, under the same grant rules.
        val customerFrames = remember {
            WesalFrameLibrary.pickerItems("CUSTOMER", includeHiddenAndDeleted = false) +
                WesalFrameLibrary.pickerItems("ANIMATED", includeHiddenAndDeleted = false)
        }
        val idPicker = rememberLauncherForActivityResult(
            ActivityResultContracts.PickVisualMedia()
        ) { uri ->
            if (uri != null) idPhotoUri = uri
        }

        AlertDialog(
            onDismissRequest = { if (!isSubmittingSubscription) showSubscriptionsDialog = false },
            containerColor = palette.surface,
            title = {
                Text(
                    text = if (strings.isEnglish) "Subscriptions & Verification Requests" else "الاشتراكات وطلبات التوثيق",
                    color = palette.textPrimary,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Surface(
                        color = palette.emerald.copy(alpha = 0.12f),
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, palette.emerald.copy(alpha = 0.35f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = if (strings.isEnglish) {
                                "Preview below only. Badges, frames, and glow colors activate on your profile only after Super Admin review and approval."
                            } else {
                                "المعاينة أدناه للتجربة فقط؛ لا يتم تفعيل الشارة أو الإطار أو لون النيون على حسابك إلا بعد موافقة الإدارة وتوثيق الهوية."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = palette.textPrimary,
                            modifier = Modifier.padding(10.dp)
                        )
                    }

                    // Live preview of requested badge + frame + glow + cutout
                    Surface(
                        color = palette.surfaceElevated,
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        // Round 12 (item 4): the name gets its OWN full-width
                        // line (the r10 admin-row pattern) — squeezed beside
                        // the avatar it ellipsized mid-name («اسلام احمد شح...»)
                        // on the owner's device. The header row now carries
                        // only the caption + identity line.
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                WesalAvatar(
                                    imageUrl = user?.photoUrl.orEmpty(),
                                    name = user?.displayName ?: "WESAL",
                                    size = 58.dp,
                                    frameId = selectedFrameId,
                                    frameExpiresAt = 0L,
                                    isCutout = cutoutPreview,
                                    // Round 13 (Addendum F): pass the same
                                    // flag every real surface passes, so the
                                    // preview is truthful for opaque
                                    // user-framed photos too (cutouts now
                                    // render identically either way — the
                                    // unified bounds geometry).
                                    isUserFramed = user?.photoUserFramed == true,
                                    iconUrl = WesalFrameLibrary.resolveIconUrl(user?.iconId, user?.iconUrl.orEmpty()),
                                    neonColor = selectedGlow.key,
                                    neonGlowIntensity = 0.85f
                                )
                                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text(
                                        text = if (strings.isEnglish) "Live Preview" else "معاينة حية للطلب",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = palette.turquoise
                                    )
                                    val identityLine = listOfNotNull(
                                        user?.publicId?.takeIf { it.isNotBlank() }?.let { "@$it" },
                                        user?.numericId?.takeIf { it.isNotBlank() }?.let { "ID: $it" }
                                    ).joinToString(" • ")
                                    if (identityLine.isNotBlank()) {
                                        Text(
                                            text = identityLine,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = palette.textSecondary,
                                            maxLines = 1,
                                            softWrap = false
                                        )
                                    }
                                }
                            }
                            WesalNameWithBadge(
                                name = user?.displayName?.ifBlank { "WESAL User" } ?: "WESAL User",
                                isVerified = true,
                                verificationType = selectedSeal.key,
                                verificationGlowColor = selectedGlow.key,
                                verificationGlowEnabled = true,
                                verificationGlowIntensity = 0.85f,
                                neonColor = selectedGlow.key,
                                neonEnabled = selectedGlow != NeonColorPreset.NONE,
                                neonGlowIntensity = 0.85f,
                                fontWeight = FontWeight.Bold,
                                iconUrl = WesalFrameLibrary.resolveIconUrl(user?.iconId, user?.iconUrl.orEmpty()),
                                maxNameLines = 2,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    }

                    Text(
                        text = if (strings.isEnglish) "Desired Verification Badge:" else "الشارة المطلوبة:",
                        style = MaterialTheme.typography.labelMedium,
                        color = palette.textPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        VerificationSealType.entries.forEach { seal ->
                            FilterChip(
                                selected = selectedSeal == seal,
                                onClick = { selectedSeal = seal },
                                leadingIcon = {
                                    WesalVerifiedBadge(
                                        size = 16.dp,
                                        verificationType = seal.key,
                                        verificationGlowColor = selectedGlow.key
                                    )
                                },
                                label = { Text(if (strings.isEnglish) seal.labelEn else seal.labelAr, maxLines = 1) }
                            )
                        }
                    }

                    Text(
                        text = if (strings.isEnglish) "Glow Color (30 Colors):" else "لون التوهج والإضاءة (30 لون):",
                        style = MaterialTheme.typography.labelMedium,
                        color = palette.textPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        NeonColorPreset.entries.forEach { preset ->
                            val isSel = selectedGlow == preset
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = if (isSel) palette.surfaceElevated else palette.surface,
                                border = BorderStroke(
                                    width = if (isSel) 2.dp else 1.dp,
                                    color = if (isSel) preset.glowColor else palette.border
                                ),
                                modifier = Modifier.clickable { selectedGlow = preset }
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(14.dp)
                                            .clip(CircleShape)
                                            .background(preset.glowColor)
                                            .border(1.dp, palette.border, CircleShape)
                                    )
                                    Text(
                                        text = if (strings.isEnglish) preset.labelEn else preset.labelAr,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = palette.textPrimary,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }

                    Text(
                        text = if (strings.isEnglish) "Desired Frame (Optional):" else "الإطار المطلوب (اختياري):",
                        style = MaterialTheme.typography.labelMedium,
                        color = palette.textPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        FilterChip(
                            selected = selectedFrameId.isBlank(),
                            onClick = { selectedFrameId = "" },
                            label = { Text(if (strings.isEnglish) "No Frame" else "بدون إطار", maxLines = 1) }
                        )
                        customerFrames.forEach { item ->
                            val isSel = selectedFrameId == item.id
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = palette.surfaceElevated,
                                border = BorderStroke(
                                    width = if (isSel) 2.dp else 1.dp,
                                    color = if (isSel) palette.emerald else palette.border
                                ),
                                modifier = Modifier
                                    .size(52.dp)
                                    .clickable { selectedFrameId = item.id }
                            ) {
                                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(4.dp)) {
                                    if (item.imageUrl.isNotBlank()) {
                                        AsyncImage(
                                            model = wesalImageModel(item.imageUrl),
                                            contentDescription = item.title,
                                            modifier = Modifier.fillMaxSize(),
                                            contentScale = ContentScale.Fit
                                        )
                                    } else {
                                        androidx.compose.foundation.Image(
                                            painter = androidx.compose.ui.res.painterResource(id = item.resId),
                                            contentDescription = item.title,
                                            modifier = Modifier.fillMaxSize(),
                                            contentScale = ContentScale.Fit
                                        )
                                    }
                                }
                            }
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = if (strings.isEnglish) "Preview Transparent Cutout" else "معاينة الصورة المفرغة بدون خلفية",
                            style = MaterialTheme.typography.bodySmall,
                            color = palette.textPrimary,
                            modifier = Modifier.weight(1f)
                        )
                        Switch(checked = cutoutPreview, onCheckedChange = { cutoutPreview = it })
                    }

                    OutlinedButton(
                        onClick = {
                            idPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        },
                        enabled = !isSubmittingSubscription,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.Badge, contentDescription = null, tint = palette.turquoise)
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = if (idPhotoUri == null) {
                                if (strings.isEnglish) "Attach Official ID Photo (Required)" else "إرفاق صورة الهوية الرسمية (إلزامي)"
                            } else {
                                if (strings.isEnglish) "Change Attached ID Photo ✓" else "تغيير صورة الهوية المرفقة ✓"
                            },
                            color = palette.turquoise
                        )
                    }

                    if (idPhotoUri != null) {
                        AsyncImage(
                            model = wesalImageModel(idPhotoUri.toString()),
                            contentDescription = null,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(130.dp)
                                .clip(RoundedCornerShape(10.dp)),
                            contentScale = ContentScale.Crop
                        )
                    }

                    OutlinedTextField(
                        colors = wesalFieldColors(),
                        value = requestNote,
                        onValueChange = { requestNote = it },
                        label = { Text(if (strings.isEnglish) "Reason / Notes (Optional)" else "ملاحظة أو سبب الطلب (اختياري)") },
                        minLines = 2,
                        maxLines = 3,
                        modifier = Modifier.fillMaxWidth()
                    )

                    if (isSubmittingSubscription) {
                        LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = palette.emerald)
                    }

                    if (mySubscriptionRequests.isNotEmpty()) {
                        HorizontalDivider(color = palette.border)
                        Text(
                            text = if (strings.isEnglish) "Your Previous Requests (${mySubscriptionRequests.size})" else "طلباتك السابقة (${mySubscriptionRequests.size})",
                            style = MaterialTheme.typography.labelLarge,
                            color = palette.textPrimary,
                            fontWeight = FontWeight.Bold
                        )
                        mySubscriptionRequests.take(5).forEach { req ->
                            val statusColor = when (req.status) {
                                "APPROVED" -> palette.emerald
                                "REJECTED" -> palette.error
                                else -> palette.warning
                            }
                            val statusLabel = when (req.status) {
                                "APPROVED" -> if (strings.isEnglish) "Approved" else "تمت الموافقة"
                                "REJECTED" -> if (strings.isEnglish) "Rejected" else "مرفوض"
                                else -> if (strings.isEnglish) "Pending Review" else "قيد المراجعة"
                            }
                            Surface(
                                color = palette.surfaceElevated,
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, statusColor.copy(alpha = 0.4f)),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            WesalVerifiedBadge(
                                                size = 15.dp,
                                                verificationType = req.desiredSeal,
                                                verificationGlowColor = req.desiredGlowColor
                                            )
                                            Text(req.desiredSeal, color = palette.textPrimary, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelMedium)
                                        }
                                        Text(statusLabel, color = statusColor, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                                    }
                                    val extras = listOfNotNull(
                                        req.desiredFrameId.takeIf { it.isNotBlank() }?.let { if (strings.isEnglish) "Frame: $it" else "الإطار: $it" },
                                        req.desiredGlowColor.takeIf { it.isNotBlank() && it != "NONE" }?.let { if (strings.isEnglish) "Glow: $it" else "التوهج: $it" }
                                    ).joinToString(" • ")
                                    if (extras.isNotBlank()) {
                                        Text(extras, color = palette.textSecondary, style = MaterialTheme.typography.labelSmall)
                                    }
                                    if (req.adminResponse.isNotBlank()) {
                                        Text(
                                            text = if (strings.isEnglish) "Admin: ${req.adminResponse}" else "رد الإدارة: ${req.adminResponse}",
                                            color = palette.turquoise,
                                            style = MaterialTheme.typography.bodySmall
                                        )
                                    }
                                    Text(
                                        text = DateTimeUtils.formatChatListTime(req.createdAt),
                                        color = palette.textMuted,
                                        style = MaterialTheme.typography.labelSmall
                                    )
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = idPhotoUri != null && !isSubmittingSubscription,
                    onClick = {
                        val uri = idPhotoUri ?: return@Button
                        viewModel.submitSubscriptionRequest(
                            requestType = "VERIFICATION_${selectedSeal.key}",
                            desiredSeal = selectedSeal.key,
                            idUri = uri,
                            note = requestNote,
                            desiredFrameId = selectedFrameId,
                            desiredGlowColor = selectedGlow.key,
                            isEn = strings.isEnglish
                        ) {
                            idPhotoUri = null
                            requestNote = ""
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.emerald)
                ) {
                    Text(if (strings.isEnglish) "Submit Request" else "إرسال الطلب")
                }
            },
            dismissButton = {
                TextButton(enabled = !isSubmittingSubscription, onClick = { showSubscriptionsDialog = false }) {
                    Text(strings.close)
                }
            }
        )
    }

    if (showSupportDialog) {
        WesalSupportTicketsDialog(
            onDismiss = { showSupportDialog = false },
            onOpenDirectAdminChat = { viewModel.openSupportChatWith10001(strings.isEnglish, onOpenChat) }
        )
    }
}

/**
 * Round 25 (owner addition): one per-class plane switch card for
 * Settings — the message card's exact shape, parameterized by class,
 * so presence+profiles and call signaling present the identical
 * three-state control (تلقائي / Firebase / Supabase) with the
 * identical honest fleet-sync line. The wire values written here
 * ("auto" / "firestore" / "supabase") are exactly the set
 * ClassPlaneRouter.normalizeWireValue accepts — no drift possible.
 */
@Composable
private fun ClassPlaneSwitchCard(
    title: String,
    subtitle: String,
    autoHint: String,
    firestoreHint: String,
    supabaseHint: String,
    preference: MessagePlanePreference,
    isEnglish: Boolean,
    onPick: (String) -> Unit
) {
    val palette = WesalColors.current
    Surface(
        color = palette.surface,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp)
    ) {
        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(Icons.Default.SwapHoriz, contentDescription = null, tint = palette.turquoise)
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleMedium,
                    color = palette.textPrimary,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1
                )
            }
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = palette.textSecondary,
                modifier = Modifier.padding(top = 4.dp)
            )
            val planeOptions = listOf(
                Triple("auto", if (isEnglish) "Automatic" else "تلقائي", autoHint),
                Triple("firestore", "Firebase", firestoreHint),
                Triple("supabase", "Supabase", supabaseHint)
            )
            planeOptions.forEach { (wire, label, hint) ->
                val selected = preference.selectedWire == wire
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onPick(wire) }
                        .padding(vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Icon(
                        if (selected) Icons.Default.RadioButtonChecked else Icons.Default.RadioButtonUnchecked,
                        contentDescription = null,
                        tint = if (selected) palette.emerald else palette.iconTint
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = label,
                            style = MaterialTheme.typography.titleSmall,
                            color = palette.textPrimary,
                            maxLines = 1
                        )
                        Text(
                            text = hint,
                            style = MaterialTheme.typography.bodySmall,
                            color = palette.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (selected) {
                        Icon(Icons.Default.Check, contentDescription = null, tint = palette.emerald)
                    }
                }
            }
            Text(
                text = if (preference.fleetSynced) {
                    if (isEnglish) "Active for everyone" else "مفعّل للكل"
                } else {
                    if (isEnglish)
                        "Active on your device now — it will apply to everyone as soon as Firebase accepts writes"
                    else
                        "مفعّل على جهازك الآن — هيتعمم على الكل أول ما فايربيز يقبل الكتابة"
                },
                style = MaterialTheme.typography.bodySmall,
                color = if (preference.fleetSynced) palette.emerald else palette.warning,
                modifier = Modifier.padding(top = 4.dp)
            )
        }
    }
}

@Composable
private fun SoundPickerCard(
    title: String,
    currentTitle: String,
    isPreviewing: Boolean,
    hasCustomTone: Boolean,
    onPick: () -> Unit,
    onPreviewToggle: () -> Unit,
    onReset: () -> Unit,
    onImport: (() -> Unit)? = null
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current
    Surface(
        color = palette.surfaceElevated,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(onClick = onPick),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(title, color = palette.textPrimary, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
                    Text(currentTitle, color = palette.turquoise, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Icon(Icons.Default.MusicNote, contentDescription = null, tint = palette.turquoise)
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = onPreviewToggle,
                    modifier = Modifier.weight(1f),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Icon(
                        imageVector = if (isPreviewing) Icons.Default.Stop else Icons.Default.PlayArrow,
                        contentDescription = null,
                        tint = palette.emerald,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = if (isPreviewing) strings.stopPreview else strings.previewSound,
                        color = palette.emerald,
                        style = MaterialTheme.typography.labelSmall,
                        maxLines = 1
                    )
                }
                if (hasCustomTone) {
                    OutlinedButton(
                        onClick = onReset,
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                    ) {
                        Text(strings.resetDefaultSound, color = palette.textSecondary, style = MaterialTheme.typography.labelSmall, maxLines = 1)
                    }
                }
            }
            if (onImport != null) {
                OutlinedButton(
                    onClick = onImport,
                    modifier = Modifier.fillMaxWidth(),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.FolderOpen,
                        contentDescription = null,
                        tint = palette.turquoise,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = if (strings.isEnglish) "Add from my files" else "إضافة من ملفاتي",
                        color = palette.turquoise,
                        style = MaterialTheme.typography.labelSmall,
                        maxLines = 1
                    )
                }
            }
        }
    }
}

@Composable
private fun SettingsRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    subtitle: String,
    tint: Color = WesalColors.current.iconTint,
    trailing: (@Composable () -> Unit)? = null,
    onClick: () -> Unit = {}
) {
    val palette = WesalColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Icon(icon, contentDescription = null, tint = tint)
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = palette.textPrimary)
            Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = palette.textSecondary)
        }
        trailing?.invoke()
    }
}

@Composable
private fun PrivacyCycleRow(
    label: String,
    value: PrivacyVisibility,
    onChange: (PrivacyVisibility) -> Unit
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current
    val labelText = when (value) {
        PrivacyVisibility.EVERYONE -> if (strings.isEnglish) "Everyone" else "الجميع"
        PrivacyVisibility.CONTACTS -> if (strings.isEnglish) "Contacts" else "جهات الاتصال"
        PrivacyVisibility.NOBODY -> if (strings.isEnglish) "Nobody" else "لا أحد"
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable {
                val next = when (value) {
                    PrivacyVisibility.EVERYONE -> PrivacyVisibility.CONTACTS
                    PrivacyVisibility.CONTACTS -> PrivacyVisibility.NOBODY
                    PrivacyVisibility.NOBODY -> PrivacyVisibility.EVERYONE
                }
                onChange(next)
            }
            .padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(label, color = palette.textPrimary)
        Text(labelText, color = palette.turquoise, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun NotifSwitchRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val palette = WesalColors.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, color = palette.textPrimary)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

