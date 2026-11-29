package com.wesal.messenger.profile

import com.wesal.messenger.core.util.ErrorCopy
import androidx.lifecycle.ViewModel
import android.Manifest
import android.app.Activity
import android.app.DatePickerDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import coil.compose.AsyncImage
import com.wesal.messenger.authentication.CountryCatalog
import com.wesal.messenger.core.network.NetworkMonitor
import com.wesal.messenger.core.theme.WesalColors
import com.wesal.messenger.core.util.DateTimeUtils
import com.wesal.messenger.core.util.LocalWesalStrings
import com.wesal.messenger.core.util.NeonColorPreset
import com.wesal.messenger.core.util.PhoneOtpLogic
import com.wesal.messenger.core.util.PhoneUtils
import com.wesal.messenger.core.util.FrameGlowBlend
import com.wesal.messenger.core.util.FramePickerLogic
import com.wesal.messenger.core.util.OfficialChatLockLogic
import com.wesal.messenger.core.util.WesalFrameCatalog
import com.wesal.messenger.core.util.WesalFrameLibrary
import androidx.compose.foundation.border
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.wesal.messenger.core.util.WesalShareUtils
import com.wesal.messenger.crop.CropActivity
import com.wesal.messenger.core.util.FramedAvatarPathLogic
import com.wesal.messenger.domain.model.BusinessDayHours
import com.wesal.messenger.domain.model.BusinessDaySlot
import com.wesal.messenger.domain.model.BusinessHoursSchedule
import com.wesal.messenger.domain.model.CountryCode
import com.wesal.messenger.domain.model.PrivacySettings
import com.wesal.messenger.domain.model.ProfileVisitor
import com.wesal.messenger.domain.model.WesalUser
import com.wesal.messenger.domain.repository.AuthRepository
import com.wesal.messenger.domain.repository.UserRepository
import com.wesal.messenger.media.AvatarCropHelper
import com.wesal.messenger.media.AvatarPreviewConfirmDialog
import com.wesal.messenger.media.AvatarSourceBottomSheet
import com.wesal.messenger.presentation.components.WesalAvatar
import com.wesal.messenger.presentation.components.pageBleed
import com.wesal.messenger.presentation.components.WesalNameWithBadge
import com.wesal.messenger.presentation.components.WhatsAppOtpHandoffHint
import com.wesal.messenger.presentation.components.WhatsAppOtpNotArrivedHint
import com.wesal.messenger.presentation.components.WhatsAppOtpSameNumberHint
import com.wesal.messenger.presentation.components.WhatsAppOtpManualFallback
import com.wesal.messenger.presentation.components.rememberWhatsAppOtpHandoff
import com.wesal.messenger.presentation.components.WesalRoyalNameplateBanner
import com.wesal.messenger.presentation.components.saveImageUrlToGallery
import com.wesal.messenger.presentation.components.wesalImageModel
import com.wesal.messenger.presentation.components.wesalNeonTextStyle
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.LocalDate
import java.util.Calendar
import java.util.Locale
import javax.inject.Inject

data class ProfileUiStatus(
    val isSaving: Boolean = false,
    val message: String? = null,
    val isError: Boolean = false,
    val navigateBackOnSuccess: Boolean = false
)

/**
 * Round 6: the profile phone section's verification sub-flow. Saving an
 * UNVERIFIED number now starts a real OTP verification (the old save only
 * wrote the number to Firestore and never sent a code, so no code-entry UI
 * could ever appear — and its unbounded Firestore awaits could spin
 * forever). [step] 1 means a code was sent to [sentE164] and the section
 * shows the code-entry row; errors ride [ProfileUiStatus.message] like the
 * rest of this screen (already Arabic via the repository's error mapping).
 */
data class ProfilePhoneOtpState(
    val step: Int = 0,
    val sentE164: String = "",
    // Round 12 (addendum 9): delivery channel of the current OTP, so the
    // code-entry state can show the WhatsApp not-arrived hint only when
    // the code actually went out on WhatsApp.
    val sentChannel: String = "",
    val isBusy: Boolean = false,
    val infoMessage: String? = null
)

@HiltViewModel
class ProfileViewModel @Inject constructor(
    private val userRepository: UserRepository,
    private val authRepository: AuthRepository,
    private val networkMonitor: NetworkMonitor
) : ViewModel() {

    private val _phoneOtpState = MutableStateFlow(ProfilePhoneOtpState())
    val phoneOtpState: StateFlow<ProfilePhoneOtpState> = _phoneOtpState.asStateFlow()

    val currentUser: StateFlow<WesalUser?> = userRepository.observeCurrentUser()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    // R17 (G-29): the visitors listener used to swallow its error into an
    // empty list. The retry key re-subscribes the listener after a
    // failure (Firestore drops it on error); the error flow surfaces
    // the reason in the visitors sheet instead of "no visits".
    private val _visitorsRetryKey = MutableStateFlow(0)

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    val profileVisitors: StateFlow<List<ProfileVisitor>> = _visitorsRetryKey
        .flatMapLatest { userRepository.observeProfileVisitors() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val profileVisitorsError: StateFlow<String?> = userRepository.observeProfileVisitorsError()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    fun retryProfileVisitors() {
        _visitorsRetryKey.value += 1
    }

    private val _uiStatus = MutableStateFlow(ProfileUiStatus())
    val uiStatus: StateFlow<ProfileUiStatus> = _uiStatus.asStateFlow()

    fun clearMessage() {
        _uiStatus.update { it.copy(message = null, isError = false, navigateBackOnSuccess = false) }
    }

    fun saveFullProfile(
        displayName: String,
        bio: String,
        publicId: String,
        photoUri: Uri?,
        coverUri: Uri?,
        birthDate: String,
        hideBirthDate: Boolean,
        facebookUrl: String,
        instagramUrl: String,
        businessHours: BusinessHoursSchedule,
        isEn: Boolean,
        navigateBackAfterSave: Boolean = true
    ) {
        if (displayName.trim().length < 2) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "Display name must be at least 2 characters" else "الاسم الظاهر يجب أن يكون حرفين على الأقل",
                isError = true
            )
            return
        }
        if ((photoUri != null || coverUri != null) && !networkMonitor.isCurrentlyConnected()) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "No internet to upload photo" else "لا يوجد اتصال بالإنترنت لرفع الصورة",
                isError = true
            )
            return
        }
        viewModelScope.launch {
            _uiStatus.value = ProfileUiStatus(isSaving = true)
            userRepository.updateProfile(
                displayName = displayName,
                bio = bio,
                publicId = publicId,
                photoUri = photoUri,
                coverUri = coverUri,
                birthDate = birthDate.takeIf { it.isNotBlank() },
                hideBirthDate = hideBirthDate,
                facebookUrl = facebookUrl.trim(),
                instagramUrl = instagramUrl.trim(),
                businessHours = businessHours
            ).onSuccess {
                _uiStatus.value = ProfileUiStatus(
                    message = if (isEn) "Profile saved" else "تم حفظ الملف الشخصي بنجاح",
                    isError = false,
                    navigateBackOnSuccess = navigateBackAfterSave
                )
            }.onFailure { err ->
                _uiStatus.value = ProfileUiStatus(
                    message = ErrorCopy.friendly(err, if (isEn) "Failed to save profile" else "تعذر حفظ التعديلات"),
                    isError = true,
                    navigateBackOnSuccess = false
                )
            }
        }
    }

    /**
     * Round 34: the user's glow-blend choice (multi-colour nebula blends for
     * the framed avatar's disc backdrop; "" = the frame's own colours).
     * Free personalization — no grant involved.
     */
    fun applyMyGlowBlend(blendKey: String, isEn: Boolean) {
        if (currentUser.value == null) return
        viewModelScope.launch {
            _uiStatus.value = ProfileUiStatus(isSaving = true)
            userRepository.setOwnGlowBlend(blendKey)
                .onSuccess {
                    _uiStatus.value = ProfileUiStatus(
                        message = if (isEn) "Glow updated" else "تم تحديث التوهج",
                        isError = false,
                        navigateBackOnSuccess = false
                    )
                }
                .onFailure { err ->
                    _uiStatus.value = ProfileUiStatus(
                        message = ErrorCopy.friendly(err, if (isEn) "Failed to update the glow" else "تعذر تحديث التوهج"),
                        isError = true,
                        navigateBackOnSuccess = false
                    )
                }
        }
    }

    /**
     * §5.6 within the owner's admin-grant model: the user may re-apply any frame an
     * admin already granted them, or remove it ("بدون إطار"). The write goes through
     * setOwnFrame, which (like firestore.rules) only accepts a blank id or an id in
     * the caller's grantedFrameIds. r35 exception: admin accounts are offered the
     * whole built-in catalog in the picker, and a first wear is routed through
     * the admin grant write below so it is permitted under both gates.
     */
    fun applyMyFrame(frameId: String, isEn: Boolean) {
        val me = currentUser.value ?: return
        viewModelScope.launch {
            _uiStatus.value = ProfileUiStatus(isSaving = true)
            // r35: an admin account wearing a built-in frame for the FIRST
            // time (not yet in his grantedFrameIds) goes through the admin
            // grant write (setAccountFrame on his own uid): it sets the
            // frame AND records the grant in one write. The plain self-pick
            // path (setOwnFrame) is grant-gated in firestore.rules — its
            // carve-out has no admin arm — so routing first wears through
            // the grant write makes them succeed under both gates; later
            // re-applies find the grant recorded and take the normal path.
            val clean = frameId.trim()
            val isAdminAccount = OfficialChatLockLogic.isAdminNumericId(me.numericId)
            val firstAdminWear = isAdminAccount && clean.isNotBlank() &&
                clean != me.frameId && clean !in me.grantedFrameIds
            val result = if (firstAdminWear) {
                userRepository.setAccountFrame(me.uid, clean, 0L, if (isEn) "Permanent" else "دائم")
            } else {
                userRepository.setOwnFrame(frameId)
            }
            result
                .onSuccess {
                    _uiStatus.value = ProfileUiStatus(
                        message = if (frameId.isBlank()) {
                            if (isEn) "Frame removed" else "تمت إزالة الإطار"
                        } else {
                            if (isEn) "Frame applied" else "تم تطبيق الإطار"
                        },
                        isError = false,
                        navigateBackOnSuccess = false
                    )
                }
                .onFailure { err ->
                    _uiStatus.value = ProfileUiStatus(
                        message = ErrorCopy.friendly(err, if (isEn) "Failed to update the frame" else "تعذر تحديث الإطار"),
                        isError = true,
                        navigateBackOnSuccess = false
                    )
                }
        }
    }

    // bgRemoved: the crop flow's own verdict (CropActivity EXTRA_BG_REMOVED), threaded
    // through from the crop launcher instead of being dropped there. The repository
    // writer re-derives photoRemovedBg from its alpha probe of the saved file; since
    // CropActivity writes a transparent PNG exactly when this verdict is true (and its
    // output is now alpha-trimmed, so the probe's samples always see the transparency),
    // the two agree — the verdict is carried into the save call so the authoritative
    // signal is owned end to end by the flow that produced it.
    fun saveImages(photoUri: Uri?, coverUri: Uri?, isEn: Boolean, bgRemoved: Boolean = false, userFramed: Boolean = false) {
        if (!networkMonitor.isCurrentlyConnected()) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "No internet to upload photo" else "لا يوجد اتصال بالإنترنت لرفع الصورة",
                isError = true
            )
            return
        }
        viewModelScope.launch {
            _uiStatus.value = ProfileUiStatus(isSaving = true)
            userRepository.updateProfileImages(photoUri, coverUri, photoUserFramed = userFramed)
                .onSuccess {
                    _uiStatus.value = ProfileUiStatus(
                        message = if (isEn) "Photo saved" else "تم حفظ الصورة على حسابك",
                        isError = false
                    )
                }
                .onFailure { err ->
                    _uiStatus.value = ProfileUiStatus(
                        message = (if (isEn) "Photo not saved: " else "لم يتم حفظ الصورة: ") + (ErrorCopy.friendly(err, "")),
                        isError = true
                    )
                }
        }
    }

    fun updateCountryPhone(country: CountryCode, localPhone: String, isEn: Boolean) {
        if (!networkMonitor.isCurrentlyConnected()) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "No internet connection" else "لا يوجد اتصال بالإنترنت لتحديث رقم الهاتف",
                isError = true
            )
            return
        }
        val check = PhoneUtils.validateForCountry(country, localPhone)
        if (!check.isValid || check.e164.isNullOrBlank()) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) check.errorEn else check.errorAr,
                isError = true
            )
            return
        }
        val e164 = check.e164
        // Already-verified same number (complete mirror): a plain re-save is
        // all that is needed — no new code. Anything else must go through
        // OTP verification below (owner rule: an unverified number is stored
        // unverified and only the code proves it).
        val user = currentUser.value
        val alreadyVerified = user != null &&
            PhoneOtpLogic.isCompleteVerificationMirror(user.isPhoneVerified, user.phoneNumber, user.phoneHash) &&
            PhoneUtils.normalizeToE164(user.phoneNumber) == e164
        viewModelScope.launch {
            _uiStatus.value = ProfileUiStatus(isSaving = true)
            // Bounded (20s): updatePhoneValidated awaits Firestore directly,
            // and a wedged stream used to leave this spinner running forever
            // with no error and no code ever sent.
            val saveResult = withTimeoutOrNull(20_000L) { userRepository.updatePhoneValidated(e164) }
                ?: Result.failure(
                    IllegalStateException(
                        if (isEn) "Saving the number timed out — check your connection and try again"
                        else "انتهت مهلة حفظ الرقم — تحقق من الإنترنت وحاول مرة أخرى"
                    )
                )
            if (saveResult.isFailure) {
                _uiStatus.value = ProfileUiStatus(
                    message = ErrorCopy.friendly(saveResult.exceptionOrNull(), if (isEn) "Phone number unavailable" else "تعذر حفظ رقم الهاتف"),
                    isError = true
                )
                return@launch
            }
            if (alreadyVerified) {
                _uiStatus.value = ProfileUiStatus(
                    message = if (isEn) "Phone number saved" else "تم حفظ رقم الهاتف بنجاح",
                    isError = false
                )
                return@launch
            }
            // Start verification for the current signed-in account (the
            // for-current-user send — NEVER the login send, which would swap
            // the session to a new anonymous account).
            _phoneOtpState.update { it.copy(isBusy = true, infoMessage = null) }
            val sendResult = withTimeoutOrNull(60_000L) { authRepository.sendPhoneOtpForCurrentUser(e164) }
                ?: Result.failure(
                    IllegalStateException(
                        if (isEn) "Sending the code timed out — try again"
                        else "انتهت مهلة إرسال الكود — حاول مرة أخرى"
                    )
                )
            sendResult
                .onSuccess { channel ->
                    _phoneOtpState.value = ProfilePhoneOtpState(
                        step = 1,
                        sentE164 = e164,
                        sentChannel = channel,
                        infoMessage = if (isEn) {
                            "A verification code was sent to ${PhoneOtpLogic.maskPhoneForDisplay(e164)}" +
                                if (channel.equals("whatsapp", ignoreCase = true)) {
                                    " — if it doesn't arrive, see the note below"
                                } else {
                                    ""
                                }
                        } else {
                            // Round 12 (addendum 9): no guaranteed-delivery claim.
                            "تم إرسال كود التحقق على ${PhoneOtpLogic.channelDisplayNameAr(channel)} " +
                                "لرقم ${PhoneOtpLogic.maskPhoneForDisplay(e164)} — اكتبه هنا عشان توثّق الرقم" +
                                if (channel.equals("whatsapp", ignoreCase = true)) {
                                    " — لو الكود موصلش، شوف التعليمات اللي تحت"
                                } else {
                                    ""
                                }
                        }
                    )
                    _uiStatus.value = ProfileUiStatus(message = null)
                }
                .onFailure { err ->
                    _phoneOtpState.update { it.copy(isBusy = false) }
                    _uiStatus.value = ProfileUiStatus(
                        // The repository already maps backend codes to the
                        // phone screens' Arabic via
                        // PhoneOtpLogic.arabicMessageForErrorCode.
                        message = ErrorCopy.friendly(err, if (isEn) "Could not send the verification code" else "تعذر إرسال كود التحقق"),
                        isError = true
                    )
                }
        }
    }

    /** Confirms the code sent by [updateCountryPhone]'s verification step. */
    fun verifyProfilePhoneOtp(codeRaw: String, isEn: Boolean) {
        val state = _phoneOtpState.value
        if (state.isBusy || state.sentE164.isBlank()) return
        val code = PhoneOtpLogic.sanitizeOtpInput(codeRaw)
        if (!PhoneOtpLogic.isCompleteOtp(code)) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "Enter the full 6-digit code" else "اكتب كود التحقق كامل (٦ أرقام)",
                isError = true
            )
            return
        }
        if (!networkMonitor.isCurrentlyConnected()) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "No internet connection" else "لا يوجد اتصال بالإنترنت",
                isError = true
            )
            return
        }
        viewModelScope.launch {
            _phoneOtpState.update { it.copy(isBusy = true) }
            val result = withTimeoutOrNull(60_000L) {
                authRepository.verifyPhoneOtpForCurrentUser(state.sentE164, code)
            } ?: Result.failure(
                IllegalStateException(
                    if (isEn) "Verifying the code timed out — try again"
                    else "انتهت مهلة التحقق من الكود — حاول مرة أخرى"
                )
            )
            result
                .onSuccess {
                    // The backend bound the number in the registry and the
                    // repository mirrored phoneNumber + isPhoneVerified +
                    // phoneHash into Firestore in one merge write.
                    _phoneOtpState.value = ProfilePhoneOtpState()
                    _uiStatus.value = ProfileUiStatus(
                        message = if (isEn) "Your number is verified ✓" else "تمام! رقمك اتوثّق بنجاح ✓",
                        isError = false
                    )
                }
                .onFailure { err ->
                    _phoneOtpState.update { it.copy(isBusy = false) }
                    _uiStatus.value = ProfileUiStatus(
                        message = ErrorCopy.friendly(err, if (isEn) "Could not verify the code" else "تعذر التحقق من الكود"),
                        isError = true
                    )
                }
        }
    }

    fun resendProfilePhoneOtp(isEn: Boolean) {
        val state = _phoneOtpState.value
        if (state.isBusy || state.sentE164.isBlank()) return
        viewModelScope.launch {
            _phoneOtpState.update { it.copy(isBusy = true) }
            val result = withTimeoutOrNull(60_000L) {
                authRepository.sendPhoneOtpForCurrentUser(state.sentE164)
            } ?: Result.failure(
                IllegalStateException(
                    if (isEn) "Resending the code timed out — try again"
                    else "انتهت مهلة إرسال الكود — حاول مرة أخرى"
                )
            )
            result
                .onSuccess { channel ->
                    _phoneOtpState.update {
                        it.copy(
                            isBusy = false,
                            sentChannel = channel,
                            infoMessage = if (isEn) {
                                "A new code was sent to ${PhoneOtpLogic.maskPhoneForDisplay(state.sentE164)}"
                            } else {
                                "تم إرسال كود جديد على ${PhoneOtpLogic.channelDisplayNameAr(channel)} " +
                                    "لرقم ${PhoneOtpLogic.maskPhoneForDisplay(state.sentE164)}" +
                                    if (channel.equals("whatsapp", ignoreCase = true)) {
                                        " — لو الكود موصلش، شوف التعليمات اللي تحت"
                                    } else {
                                        ""
                                    }
                            }
                        )
                    }
                }
                .onFailure { err ->
                    _phoneOtpState.update { it.copy(isBusy = false) }
                    _uiStatus.value = ProfileUiStatus(
                        message = ErrorCopy.friendly(err, if (isEn) "Could not resend the code" else "تعذر إعادة إرسال الكود"),
                        isError = true
                    )
                }
        }
    }

    fun cancelProfilePhoneOtp() {
        _phoneOtpState.value = ProfilePhoneOtpState()
    }

    fun removeOptionalPhone(isEn: Boolean) {
        if (!networkMonitor.isCurrentlyConnected()) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "No internet connection" else "لا يوجد اتصال بالإنترنت",
                isError = true
            )
            return
        }
        viewModelScope.launch {
            _uiStatus.value = ProfileUiStatus(isSaving = true)
            userRepository.removeOptionalPhone()
                .onSuccess {
                    _uiStatus.value = ProfileUiStatus(
                        message = if (isEn) "Phone number removed" else "تمت إزالة رقم الهاتف",
                        isError = false
                    )
                }
                .onFailure { err ->
                    _uiStatus.value = ProfileUiStatus(message = ErrorCopy.friendly(err, "Error"), isError = true)
                }
        }
    }

    fun updatePrivacy(settings: PrivacySettings) {
        viewModelScope.launch {
            // Audit B4: the Result was discarded — a failed privacy write left
            // the switch visually flipped with nothing saved (placebo toggle).
            // The switch state derives from the observed user doc, so on
            // failure it snaps back on its own; surface WHY via uiStatus.
            userRepository.updatePrivacySettings(settings)
                .onFailure { err ->
                    _uiStatus.value = ProfileUiStatus(
                        message = ErrorCopy.friendly(err, "تعذر حفظ إعدادات الخصوصية"),
                        isError = true
                    )
                }
        }
    }

    fun removePhoto(isEn: Boolean) {
        if (!networkMonitor.isCurrentlyConnected()) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "No internet connection" else "لا يوجد اتصال بالإنترنت",
                isError = true
            )
            return
        }
        viewModelScope.launch {
            _uiStatus.value = ProfileUiStatus(isSaving = true)
            userRepository.removeProfilePhoto()
                .onSuccess {
                    _uiStatus.value = ProfileUiStatus(
                        message = if (isEn) "Photo removed" else "تم حذف الصورة الشخصية",
                        isError = false
                    )
                }
                .onFailure { err ->
                    _uiStatus.value = ProfileUiStatus(message = ErrorCopy.friendly(err, "Error"), isError = true)
                }
        }
    }

    fun removeCover(isEn: Boolean) {
        if (!networkMonitor.isCurrentlyConnected()) {
            _uiStatus.value = ProfileUiStatus(
                message = if (isEn) "No internet connection" else "لا يوجد اتصال بالإنترنت",
                isError = true
            )
            return
        }
        viewModelScope.launch {
            _uiStatus.value = ProfileUiStatus(isSaving = true)
            userRepository.removeProfileCover()
                .onSuccess {
                    _uiStatus.value = ProfileUiStatus(
                        message = if (isEn) "Cover removed" else "تم حذف صورة الغلاف",
                        isError = false
                    )
                }
                .onFailure { err ->
                    _uiStatus.value = ProfileUiStatus(message = ErrorCopy.friendly(err, "Error"), isError = true)
                }
        }
    }

    fun clearVisitors(isEn: Boolean) {
        viewModelScope.launch {
            userRepository.clearProfileVisitors()
                .onSuccess {
                    _uiStatus.value = ProfileUiStatus(
                        message = if (isEn) "Visitors list cleared" else "تم مسح سجل زوار الحساب",
                        isError = false
                    )
                }
                .onFailure { err ->
                    _uiStatus.value = ProfileUiStatus(message = ErrorCopy.friendly(err, "Error"), isError = true)
                }
        }
    }

    // The self-customization entry point was removed with the ProfileScreen picker
    // (owner rule 2026-11-27): nameplate colour / icon changes now go through the admin
    // panel only (AdminVerificationViewModel.applyNameplateColor / applyIcon), and
    // UserRepositoryImpl.updateSelfCustomization refuses them for non-owner accounts.
}

private enum class PendingCropKind {
    AVATAR,
    COVER
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileScreen(
    onBack: () -> Unit,
    onOpenAccountShare: () -> Unit = {},
    onOpenUserProfile: (String) -> Unit = {},
    viewModel: ProfileViewModel = hiltViewModel()
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val uiScope = rememberCoroutineScope()
    val user by viewModel.currentUser.collectAsStateWithLifecycle()
    val visitors by viewModel.profileVisitors.collectAsStateWithLifecycle()
    val visitorsError by viewModel.profileVisitorsError.collectAsStateWithLifecycle()
    val uiStatus by viewModel.uiStatus.collectAsStateWithLifecycle()
    val phoneOtpState by viewModel.phoneOtpState.collectAsStateWithLifecycle()
    var profileOtpInput by remember { mutableStateOf("") }

    BackHandler(onBack = onBack)

    // Keep user edits preserved on validation error; only initialize once per uid load
    var initializedForUid by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var bio by remember { mutableStateOf("") }
    var publicId by remember { mutableStateOf("") }
    var selectedCountry by remember { mutableStateOf(CountryCatalog.defaultEgypt) }
    var localPhone by remember { mutableStateOf("") }
    // Round 9 (item 4-revised): «تأكيد الرقم» IS the WhatsApp handoff — the
    // press opens WhatsApp with «ابدأ» prefilled; on return, the save+verify
    // (updateCountryPhone) fires automatically with the current field values.
    val whatsAppHandoff = rememberWhatsAppOtpHandoff {
        viewModel.updateCountryPhone(selectedCountry, localPhone, strings.isEnglish)
    }
    var birthDateIso by remember { mutableStateOf("") }
    var hideBirthDate by remember { mutableStateOf(false) }
    var facebookUrl by remember { mutableStateOf("") }
    var instagramUrl by remember { mutableStateOf("") }
    var businessHours by remember { mutableStateOf(BusinessHoursSchedule()) }

    LaunchedEffect(user?.uid, user?.profileCompleted) {
        val loaded = user ?: return@LaunchedEffect
        if (initializedForUid != loaded.uid) {
            initializedForUid = loaded.uid
            name = loaded.displayName
            bio = loaded.bio
            publicId = loaded.publicId
            // Round 6: fall back to the legacy phoneDigits field when
            // phoneNumber is blank (older writers) so the owner's number
            // still pre-fills here.
            val prefillE164 = PhoneOtpLogic.verificationPrefillE164(loaded.phoneNumber, loaded.phoneDigits)
            val (country, local) = CountryCatalog.detectFromE164(prefillE164 ?: loaded.phoneNumber)
            selectedCountry = country
            localPhone = local
            birthDateIso = loaded.birthDate
            hideBirthDate = loaded.privacySettings.hideBirthDate
            facebookUrl = loaded.facebookUrl
            instagramUrl = loaded.instagramUrl
            businessHours = loaded.businessHours
        }
    }

    LaunchedEffect(uiStatus.message, uiStatus.navigateBackOnSuccess) {
        val msg = uiStatus.message ?: return@LaunchedEffect
        if (uiStatus.navigateBackOnSuccess && !uiStatus.isError) {
            Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
            viewModel.clearMessage()
            onBack()
        } else {
            delay(3400L)
            viewModel.clearMessage()
        }
    }

    var selectedAvatarUri by remember { mutableStateOf<Uri?>(null) }
    var selectedCoverUri by remember { mutableStateOf<Uri?>(null) }
    // If a save failed, drop the local preview so the screen never shows a photo that was not really saved.
    // Round 9 (item 7b): also drop it after a SUCCESSFUL save — the confirm dialog
    // already persisted the photo, and a lingering local Uri would make the main
    // profile Save re-upload the same file through the full-profile path (which
    // also resets the photoUserFramed verdict the crop flow just stamped).
    LaunchedEffect(uiStatus.message, uiStatus.isError) {
        if (uiStatus.message != null) {
            selectedAvatarUri = null
            selectedCoverUri = null
        }
    }
    var activeCropKind by remember { mutableStateOf(PendingCropKind.AVATAR) }
    var pendingRawUri by remember { mutableStateOf<Uri?>(null) }
    var pendingPreviewUri by remember { mutableStateOf<Uri?>(null) }
    // The crop flow's background-removed verdict for the pending preview (EXTRA_BG_REMOVED).
    var pendingCropBgRemoved by remember { mutableStateOf(false) }
    // Round 9 (item 7): the crop flow's manual-framing verdict (EXTRA_USER_FRAMED).
    var pendingCropUserFramed by remember { mutableStateOf(false) }
    var cameraTempUri by remember { mutableStateOf<Uri?>(null) }
    var showSourceSheetFor by remember { mutableStateOf<PendingCropKind?>(null) }
    var showDeleteAvatarConfirm by remember { mutableStateOf(false) }
    var showDeleteCoverConfirm by remember { mutableStateOf(false) }
    var showCountryPicker by remember { mutableStateOf(false) }
    var showMyFramePicker by remember { mutableStateOf(false) }
    var showBusinessHoursEditor by remember { mutableStateOf(false) }
    var showVisitorsSheet by remember { mutableStateOf(false) }

    val inputColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = palette.textPrimary,
        unfocusedTextColor = palette.textPrimary,
        focusedLabelColor = palette.turquoise,
        unfocusedLabelColor = palette.textSecondary,
        focusedPlaceholderColor = palette.textMuted,
        unfocusedPlaceholderColor = palette.textMuted,
        focusedBorderColor = palette.turquoise,
        unfocusedBorderColor = palette.border,
        cursorColor = palette.turquoise
    )

    val cropLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            AvatarCropHelper.getCropOutput(result.data)?.let { croppedUri ->
                // Pass the crop's own bg-removed verdict through to the save call
                // (previously EXTRA_BG_REMOVED was dropped here and the flag had to be
                // re-derived downstream from a file probe).
                pendingCropBgRemoved = AvatarCropHelper.isBackgroundRemoved(result.data)
                pendingCropUserFramed = AvatarCropHelper.isUserFramed(result.data)
                pendingPreviewUri = croppedUri
            }
        }
    }

    fun launchCropFor(kind: PendingCropKind, sourceUri: Uri) {
        activeCropKind = kind
        pendingRawUri = sourceUri
        // Round 34 (owner: circular crop for round frames, square crop for
        // diamond frames): the avatar crop guide follows the worn frame's
        // measured aperture shape.
        val wornApertureShape = if (kind == PendingCropKind.AVATAR) {
            WesalFrameLibrary.resolve(user?.frameId, user?.frameExpiresAt ?: 0L)?.apertureShape
        } else {
            null
        }
        val mode = when {
            kind == PendingCropKind.COVER -> CropActivity.MODE_COVER_16_9
            FramedAvatarPathLogic.avatarCropUsesSquareGuide(wornApertureShape) -> CropActivity.MODE_SQUARE
            else -> CropActivity.MODE_CIRCLE_AVATAR
        }
        val activeFrameGlow = WesalFrameLibrary.resolve(user?.frameId, user?.frameExpiresAt ?: 0L)?.glow
        val activeNeonGlow = NeonColorPreset.fromKey(user?.neonColor).takeIf { it != NeonColorPreset.NONE }?.glowColor
        val glowHex = (activeFrameGlow ?: activeNeonGlow)?.toArgb()?.toLong()
        cropLauncher.launch(AvatarCropHelper.createCropIntent(context, sourceUri, mode, glowColorHex = glowHex))
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) {
            launchCropFor(activeCropKind, uri)
        }
    }

    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { success ->
        val captured = cameraTempUri
        if (success && captured != null) {
            launchCropFor(activeCropKind, captured)
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            val uri = AvatarCropHelper.createCameraPhotoUri(context)
            cameraTempUri = uri
            cameraLauncher.launch(uri)
        } else {
            Toast.makeText(
                context,
                if (strings.isEnglish) "Camera permission required" else "يرجى منح صلاحية الكاميرا",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    fun launchCameraFlow(kind: PendingCropKind) {
        activeCropKind = kind
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            val uri = AvatarCropHelper.createCameraPhotoUri(context)
            cameraTempUri = uri
            cameraLauncher.launch(uri)
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    fun openBirthDatePicker() {
        val cal = Calendar.getInstance()
        val initial = runCatching { LocalDate.parse(birthDateIso) }.getOrNull()
        val initYear = initial?.year ?: (cal.get(Calendar.YEAR) - 20)
        val initMonth = initial?.monthValue?.minus(1) ?: cal.get(Calendar.MONTH)
        val initDay = initial?.dayOfMonth ?: cal.get(Calendar.DAY_OF_MONTH)
        DatePickerDialog(
            context,
            { _, year, month, dayOfMonth ->
                birthDateIso = String.format(Locale.US, "%04d-%02d-%02d", year, month + 1, dayOfMonth)
            },
            initYear,
            initMonth,
            initDay
        ).apply {
            datePicker.maxDate = System.currentTimeMillis()
        }.show()
    }

    fun openExternalUrl(rawUrl: String) {
        val clean = rawUrl.trim().let {
            if (it.startsWith("http://", true) || it.startsWith("https://", true)) it else "https://$it"
        }
        runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(clean)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }.onFailure {
            Toast.makeText(
                context,
                if (strings.isEnglish) "Invalid link" else "تعذر فتح الرابط",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    Scaffold(
        containerColor = palette.background,
        topBar = {
            TopAppBar(
                title = { Text(if (strings.isEnglish) "Profile" else "الملف الشخصي", color = palette.textPrimary) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = strings.back, tint = palette.textPrimary)
                    }
                },
                actions = {
                    IconButton(onClick = onOpenAccountShare) {
                        Icon(Icons.Default.QrCode2, contentDescription = strings.shareAccountQr, tint = palette.turquoise)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.surface)
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(palette.background)
                .padding(padding)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            // Cover Banner + framed avatar header: (a) round 7 — the cover
            // is ONE clean image (NO blurred ghost backdrop and NO scrim —
            // the owner rejected both outright); round 9 (item 9) supersedes
            // the round-7 Crop fill: the photo now shows COMPLETE via
            // ContentScale.Fit over the solid band backdrop; (b) the framed
            // avatar block sits fully BELOW the cover with a clear gap strip
            // between cover bottom and frame top (the cutout head pop-out
            // renders into that gap) on the plain surface colour;
            // (c) inside the frame, WesalAvatar's opaque frame-coloured glow
            // disc guarantees the cover never shows through the aperture.
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            // Round 11 (item 6): the cover gets a much
                            // larger presence — full-bleed width (pageBleed
                            // breaks out of the 20dp page padding) and a
                            // taller 4:3 band instead of 16:9. The round-9
                            // rule is unchanged: the photo shows COMPLETE
                            // via ContentScale.Fit over the solid backdrop,
                            // never cropped, no ghost, no scrim.
                            .pageBleed(20.dp)
                            .aspectRatio(4f / 3f)
                            .clip(RoundedCornerShape(16.dp))
                            .background(palette.surfaceElevated)
                            .clickable(enabled = !uiStatus.isSaving) {
                                activeCropKind = PendingCropKind.COVER
                                showSourceSheetFor = PendingCropKind.COVER
                            }
                    ) {
                        val coverPreview = selectedCoverUri?.toString() ?: user?.coverUrl.orEmpty()
                        if (coverPreview.isNotBlank()) {
                            // Round 9 (item 9 — SUPERSEDES the round-7 Crop
                            // instruction): the owner wants the COMPLETE
                            // cover photo visible, never cropped — "عايز
                            // أخليها كاملة ما يبقاش مقصوصة". ContentScale.Fit
                            // shows the whole photo undistorted; the band's
                            // solid surfaceElevated backdrop (on the Box
                            // above) fills any leftover space. The round-7
                            // rejection of the blurred ghost copy still
                            // stands — no blur, no second copy, no scrim.
                            AsyncImage(
                                model = wesalImageModel(coverPreview),
                                contentDescription = null,
                                modifier = Modifier.fillMaxSize(),
                                contentScale = ContentScale.Fit
                            )
                        } else {
                            Column(
                                modifier = Modifier.fillMaxSize(),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Center
                            ) {
                                Icon(Icons.Default.Wallpaper, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(30.dp))
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = if (strings.isEnglish) "Tap to add cover photo (16:9)" else "اضغط لإضافة صورة غلاف (16:9)",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = palette.textSecondary
                                )
                            }
                        }

                        Row(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .padding(8.dp),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Surface(
                                color = palette.background.copy(alpha = 0.72f),
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.clickable(enabled = !uiStatus.isSaving) {
                                    activeCropKind = PendingCropKind.COVER
                                    showSourceSheetFor = PendingCropKind.COVER
                                }
                            ) {
                                Icon(
                                    Icons.Default.AddPhotoAlternate,
                                    contentDescription = null,
                                    tint = palette.turquoise,
                                    modifier = Modifier.padding(6.dp).size(18.dp)
                                )
                            }
                            if (coverPreview.isNotBlank()) {
                                Surface(
                                    color = palette.background.copy(alpha = 0.72f),
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.clickable(enabled = !uiStatus.isSaving) {
                                        uiScope.launch {
                                            saveImageUrlToGallery(context, coverPreview, "WESAL_COVER")
                                                .onSuccess {
                                                    Toast.makeText(
                                                        context,
                                                        if (strings.isEnglish) "Cover saved to gallery ✓" else "تم حفظ صورة الغلاف في المعرض ✓",
                                                        Toast.LENGTH_SHORT
                                                    ).show()
                                                }
                                                .onFailure { err ->
                                                    Toast.makeText(
                                                        context,
                                                        ErrorCopy.friendly(err, "Error"),
                                                        Toast.LENGTH_SHORT
                                                    ).show()
                                                }
                                        }
                                    }
                                ) {
                                    Icon(
                                        Icons.Default.Download,
                                        contentDescription = if (strings.isEnglish) "Save cover" else "حفظ الغلاف",
                                        tint = palette.emerald,
                                        modifier = Modifier.padding(6.dp).size(18.dp)
                                    )
                                }
                                Surface(
                                    color = palette.background.copy(alpha = 0.72f),
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.clickable(enabled = !uiStatus.isSaving) {
                                        showDeleteCoverConfirm = true
                                    }
                                ) {
                                    Icon(
                                        Icons.Default.DeleteOutline,
                                        contentDescription = null,
                                        tint = palette.error,
                                        modifier = Modifier.padding(6.dp).size(18.dp)
                                    )
                                }
                            }
                        }
                    }
                    // FIX 2 (b): clear gap strip between the cover's bottom
                    // edge and the framed avatar block below it. The avatar
                    // (118dp nominal, ~163dp framed footprint) now lives
                    // entirely under this gap — it no longer overlaps or
                    // covers any part of the cover photo, and the cutout
                    // head pop-out renders upward into this strip.
                    Spacer(Modifier.height(20.dp))

                Box(
                    modifier = Modifier
                        .clickable(enabled = !uiStatus.isSaving) {
                            activeCropKind = PendingCropKind.AVATAR
                            showSourceSheetFor = PendingCropKind.AVATAR
                        },
                    contentAlignment = Alignment.BottomEnd
                ) {
                    WesalAvatar(
                        imageUrl = selectedAvatarUri?.toString() ?: user?.photoUrl.orEmpty(),
                        name = name.ifBlank { "WESAL" },
                        size = 118.dp,
                        frameId = user?.frameId.orEmpty(),
                        frameExpiresAt = user?.frameExpiresAt ?: 0L,
                        glowBlend = user?.glowBlend.orEmpty(),
                        isCutout = user?.photoRemovedBg == true,
                        isUserFramed = user?.photoUserFramed == true,
                        iconUrl = WesalFrameLibrary.resolveIconUrl(user?.iconId, user?.iconUrl.orEmpty()),
                        neonColor = if (user?.neonEnabled != false) user?.neonColor.orEmpty() else "",
                        neonGlowIntensity = user?.neonGlowIntensity ?: 0.7f
                    )
                    Surface(
                        color = palette.surface,
                        shape = CircleShape,
                        border = BorderStroke(1.dp, palette.turquoise.copy(alpha = 0.55f)),
                        tonalElevation = 4.dp,
                        modifier = Modifier.offset(x = (-6).dp, y = (-6).dp)
                    ) {
                        Icon(
                            Icons.Default.Edit,
                            contentDescription = strings.edit,
                            tint = palette.turquoise,
                            modifier = Modifier.padding(6.dp).size(16.dp)
                        )
                    }
                }
            }

            if (user != null) {
                val activeNeon = user!!.neonColor
                val activeGlow = user!!.neonGlowIntensity
                WesalRoyalNameplateBanner(
                    displayName = name.ifBlank { "@$publicId" },
                    numericId = user?.numericId.orEmpty(),
                    isVerified = user?.isVerified == true,
                    verificationType = user!!.verificationType,
                    verificationGlowColor = user?.verificationGlowColor.orEmpty(),
                    verificationGlowEnabled = user?.verificationGlowEnabled != false,
                    verificationGlowIntensity = user?.verificationGlowIntensity ?: 0.7f,
                    neonColor = activeNeon,
                    neonGlowIntensity = activeGlow,
                    neonEnabled = user?.neonEnabled != false,
                    nameplateColorKey = user?.nameplateColor ?: "CRIMSON",
                    iconUrl = WesalFrameLibrary.resolveIconUrl(user?.iconId, user?.iconUrl.orEmpty())
                )
                if (publicId.isNotBlank()) {
                    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                        Text(
                            text = "@${publicId.trim()}",
                            style = wesalNeonTextStyle(
                                baseStyle = MaterialTheme.typography.titleMedium,
                                neonColorKey = if (user?.neonEnabled != false) activeNeon else "",
                                glowIntensity = activeGlow,
                                fallbackColor = palette.turquoise
                            ),
                            fontWeight = FontWeight.Bold
                        )
                    }
                }

                // Frame / Neon / Seal active summary badge if any customization is granted
                val activeFrame = WesalFrameLibrary.resolve(user?.frameId, user?.frameExpiresAt ?: 0L)
                val activeFrameTitleAr = activeFrame?.id?.let { WesalFrameLibrary.docs[it] }?.titleAr?.takeIf { it.isNotBlank() }
                    ?: WesalFrameCatalog.allFrames.firstOrNull { it.id == activeFrame?.id }?.titleAr ?: activeFrame?.id.orEmpty()
                val activeNeonPreset = NeonColorPreset.fromKey(user?.neonColor)
                if (user?.isVerified == true || activeFrame != null || activeNeonPreset != NeonColorPreset.NONE) {
                    Surface(
                        color = palette.surface,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            if (user?.isVerified == true) {
                                val expLabel = if ((user?.verificationExpiresAt ?: 0L) > 0L) {
                                    DateTimeUtils.formatChatListTime(user!!.verificationExpiresAt)
                                } else {
                                    if (strings.isEnglish) "Permanent" else "دائم"
                                }
                                Text(
                                    text = if (strings.isEnglish) "Verified (${user!!.verificationType}) • $expLabel" else "التوثيق: شارة ${user!!.verificationType} • $expLabel",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = palette.emerald
                                )
                            }
                            if (activeFrame != null) {
                                Text(
                                    text = if (strings.isEnglish) "Active Frame: $activeFrameTitleAr" else "الإطار المفعّل: $activeFrameTitleAr",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = palette.turquoise
                                )
                            }
                            if (activeNeonPreset != NeonColorPreset.NONE) {
                                Text(
                                    text = if (strings.isEnglish) "Neon Text: ${activeNeonPreset.labelEn}" else "لون النيون: ${activeNeonPreset.labelAr}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = palette.textSecondary
                                )
                            }
                        }
                    }
                }

                // Owner rule (2026-11-27): nameplate colour + animated icon are granted ONLY
                // from the admin panel (admins 10001/10002) — the self-service picker that
                // used to live here was removed. Users keep whatever an admin granted them;
                // this read-only note just explains where it comes from.
                if (user?.iconId?.isNotBlank() == true ||
                    !user?.nameplateColor.isNullOrBlank() && user?.nameplateColor != "CRIMSON"
                ) {
                    Text(
                        text = if (strings.isEnglish) {
                            "Your name colour and icon are set by WESAL admins"
                        } else {
                            "لون اسمك وأيقونتك يحددهما إدارة WESAL من لوحة الإدارة"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = palette.textSecondary
                    )
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(
                    enabled = !uiStatus.isSaving,
                    onClick = {
                        activeCropKind = PendingCropKind.AVATAR
                        showSourceSheetFor = PendingCropKind.AVATAR
                    }
                ) {
                    Icon(Icons.Default.AddAPhoto, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(if (strings.isEnglish) "Change Avatar" else "تغيير الصورة", color = palette.turquoise)
                }

                val avatarPreview = selectedAvatarUri?.toString() ?: user?.photoUrl.orEmpty()
                if (avatarPreview.isNotBlank()) {
                    OutlinedButton(
                        enabled = !uiStatus.isSaving,
                        onClick = {
                            uiScope.launch {
                                saveImageUrlToGallery(context, avatarPreview, "WESAL_AVATAR")
                                    .onSuccess {
                                        Toast.makeText(
                                            context,
                                            if (strings.isEnglish) "Photo saved ✓" else "تم حفظ الصورة في المعرض ✓",
                                            Toast.LENGTH_SHORT
                                        ).show()
                                    }
                                    .onFailure { err ->
                                        Toast.makeText(context, ErrorCopy.friendly(err, "Error"), Toast.LENGTH_SHORT).show()
                                    }
                            }
                        }
                    ) {
                        Icon(Icons.Default.Download, contentDescription = null, tint = palette.emerald, modifier = Modifier.size(18.dp))
                    }
                    OutlinedButton(enabled = !uiStatus.isSaving, onClick = { showDeleteAvatarConfirm = true }) {
                        Icon(Icons.Default.DeleteOutline, contentDescription = null, tint = palette.error, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(4.dp))
                        Text(if (strings.isEnglish) "Remove" else "حذف", color = palette.error)
                    }
                }
            }

            OutlinedButton(
                onClick = onOpenAccountShare,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, palette.turquoise.copy(alpha = 0.55f))
            ) {
                Icon(Icons.Default.QrCode2, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(strings.shareAccountQr, color = palette.turquoise, fontWeight = FontWeight.Bold)
            }

            // §5.6: "My Frame" — re-apply a granted frame or remove it (admin-grant model:
            // frames themselves are granted from the admin panel only).
            if (user != null) {
                OutlinedButton(
                    onClick = { showMyFramePicker = true },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, palette.border)
                ) {
                    Icon(Icons.Default.Image, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(if (strings.isEnglish) "My Frame" else "إطاري", color = palette.textPrimary, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = if (user?.frameId.isNullOrBlank()) {
                            if (strings.isEnglish) "(none)" else "(بدون إطار)"
                        } else {
                            if (strings.isEnglish) "(active)" else "(مفعّل)"
                        },
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.labelMedium
                    )
                }
            }

            // Basic Profile Fields
            OutlinedTextField(
                colors = inputColors,
                value = name,
                onValueChange = { name = it },
                label = { Text(if (strings.isEnglish) "Display Name" else "الاسم الظاهر") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                shape = RoundedCornerShape(12.dp)
            )

            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                OutlinedTextField(
                    colors = inputColors,
                    value = publicId,
                    onValueChange = { raw ->
                        publicId = raw.lowercase().filter { it in 'a'..'z' || it in '0'..'9' || it == '_' }
                    },
                    label = { Text("WESAL ID (@username)") },
                    prefix = { Text("@", color = palette.turquoise, fontWeight = FontWeight.Bold) },
                    leadingIcon = { Icon(Icons.Default.AlternateEmail, contentDescription = null, tint = palette.turquoise) },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp)
                )
            }

            if (publicId.isNotBlank()) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = {
                            // §6.4: the "Copy ID" button copies the NUMERIC WESAL ID only.
                            // (Copying the @username lives on the @handle row itself.)
                            val numericId = user?.numericId.orEmpty().trim()
                            if (numericId.isNotBlank()) {
                                clipboard.setText(AnnotatedString(numericId))
                                Toast.makeText(context, "ID: $numericId", Toast.LENGTH_SHORT).show()
                            } else {
                                Toast.makeText(
                                    context,
                                    if (strings.isEnglish) "Numeric ID is not available yet" else "المعرف الرقمي غير متاح بعد",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (strings.isEnglish) "Copy ID" else "نسخ المعرف", color = palette.turquoise)
                    }
                    OutlinedButton(
                        onClick = {
                            WesalShareUtils.shareViaWhatsApp(
                                context,
                                WesalShareUtils.buildInviteMessage(publicId, isEnglish = strings.isEnglish)
                            )
                        },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Icon(Icons.Default.Share, contentDescription = null, tint = palette.emerald, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(strings.inviteViaWhatsApp, color = palette.emerald)
                    }
                }
            }

            OutlinedTextField(
                colors = inputColors,
                value = bio,
                onValueChange = { bio = it },
                label = { Text(if (strings.isEnglish) "Bio" else "الوصف الشخصي") },
                modifier = Modifier.fillMaxWidth(),
                maxLines = 3,
                shape = RoundedCornerShape(12.dp)
            )

            // Birth Date + Independent Hide Birth Date Switch
            Surface(
                color = palette.surface,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { openBirthDatePicker() },
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Icon(Icons.Default.Cake, contentDescription = null, tint = palette.turquoise)
                            Column {
                                Text(if (strings.isEnglish) "Birth Date" else "تاريخ الميلاد", style = MaterialTheme.typography.labelMedium, color = palette.textSecondary)
                                Text(
                                    text = birthDateIso.ifBlank { if (strings.isEnglish) "Tap to select" else "اضغط لتحديد التاريخ" },
                                    color = palette.textPrimary,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                        Icon(Icons.Default.CalendarMonth, contentDescription = null, tint = palette.turquoise)
                    }
                    HorizontalDivider(color = palette.border)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = if (strings.isEnglish) "Hide birth date from others" else "إخفاء تاريخ الميلاد عن المستخدمين الآخرين",
                            style = MaterialTheme.typography.bodySmall,
                            color = palette.textPrimary,
                            modifier = Modifier.weight(1f)
                        )
                        Switch(checked = hideBirthDate, onCheckedChange = { hideBirthDate = it })
                    }
                }
            }

            // Facebook & Instagram Social Links (Sec 28)
            Surface(
                color = palette.surface,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = if (strings.isEnglish) "Social Links" else "روابط التواصل الاجتماعي",
                        style = MaterialTheme.typography.titleMedium,
                        color = palette.textPrimary,
                        fontWeight = FontWeight.Bold
                    )
                    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                        OutlinedTextField(
                            colors = inputColors,
                            value = facebookUrl,
                            onValueChange = { facebookUrl = it },
                            label = { Text("Facebook URL") },
                            placeholder = { Text("https://facebook.com/username") },
                            trailingIcon = {
                                if (facebookUrl.isNotBlank()) {
                                    Row {
                                        IconButton(onClick = { openExternalUrl(facebookUrl) }) {
                                            Icon(Icons.Default.OpenInNew, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(onClick = { facebookUrl = "" }) {
                                            Icon(Icons.Default.Close, contentDescription = null, tint = palette.error, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                }
                            },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp)
                        )
                        OutlinedTextField(
                            colors = inputColors,
                            value = instagramUrl,
                            onValueChange = { instagramUrl = it },
                            label = { Text("Instagram URL") },
                            placeholder = { Text("https://instagram.com/username") },
                            trailingIcon = {
                                if (instagramUrl.isNotBlank()) {
                                    Row {
                                        IconButton(onClick = { openExternalUrl(instagramUrl) }) {
                                            Icon(Icons.Default.OpenInNew, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(onClick = { instagramUrl = "" }) {
                                            Icon(Icons.Default.Close, contentDescription = null, tint = palette.error, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                }
                            },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp)
                        )
                    }
                }
            }

            // Business Hours Editor Summary Card (Sec 29)
            Surface(
                color = palette.surface,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { showBusinessHoursEditor = true }
            ) {
                Row(
                    modifier = Modifier.padding(14.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.weight(1f)) {
                        Icon(Icons.Default.Schedule, contentDescription = null, tint = palette.turquoise)
                        Column {
                            Text(
                                text = if (strings.isEnglish) "Business Hours" else "ساعات العمل التجارية",
                                color = palette.textPrimary,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = if (businessHours.enabled) {
                                    val label = businessHours.businessName.ifBlank { if (strings.isEnglish) "Active Schedule" else "جدول ساعات العمل مفعل" }
                                    "$label • ${businessHours.timeZoneId}"
                                } else {
                                    if (strings.isEnglish) "Disabled (Tap to configure)" else "غير مفعل (اضغط لتحديد المواعيد)"
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = if (businessHours.enabled) palette.emerald else palette.textSecondary
                            )
                        }
                    }
                    Icon(Icons.Default.Edit, contentDescription = strings.edit, tint = palette.turquoise)
                }
            }

            Button(
                enabled = !uiStatus.isSaving,
                onClick = {
                    viewModel.saveFullProfile(
                        displayName = name,
                        bio = bio,
                        publicId = publicId,
                        photoUri = selectedAvatarUri,
                        coverUri = selectedCoverUri,
                        birthDate = birthDateIso,
                        hideBirthDate = hideBirthDate,
                        facebookUrl = facebookUrl,
                        instagramUrl = instagramUrl,
                        businessHours = businessHours,
                        isEn = strings.isEnglish,
                        navigateBackAfterSave = true
                    )
                },
                modifier = Modifier.fillMaxWidth().height(50.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.emerald, contentColor = palette.onAccent),
                shape = RoundedCornerShape(14.dp)
            ) {
                if (uiStatus.isSaving) {
                    CircularProgressIndicator(modifier = Modifier.size(22.dp), color = palette.onAccent)
                } else {
                    Text(strings.save, fontWeight = FontWeight.Bold)
                }
            }

            // Profile Visitors Section (Sec 23)
            user?.let { current ->
                Surface(
                    color = palette.surface,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Icon(Icons.Default.Visibility, contentDescription = null, tint = palette.turquoise)
                                Text(
                                    text = if (strings.isEnglish) "Who Visited My Profile" else "من زار حسابي",
                                    color = palette.textPrimary,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                            if (current.isVerified) {
                                TextButton(onClick = { showVisitorsSheet = true }) {
                                    Text(
                                        text = if (strings.isEnglish) "View (${visitors.size})" else "عرض (${visitors.size})",
                                        color = palette.turquoise,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            } else {
                                Surface(color = palette.surfaceElevated, shape = RoundedCornerShape(8.dp)) {
                                    Text(
                                        text = if (strings.isEnglish) "${visitors.size} visits" else "${visitors.size} زيارة",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = palette.turquoise,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                    )
                                }
                            }
                        }
                        if (!current.isVerified) {
                            Text(
                                text = if (strings.isEnglish) {
                                    "Detailed visitor names are available only to verified WESAL accounts."
                                } else {
                                    "تظهر أسماء وحسابات الزوار بالتفصيل للحسابات الموثقة فقط؛ ويظهر هنا إجمالي عدد الزيارات."
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = palette.textSecondary
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = if (strings.isEnglish) "Allow recording my profile visits" else "تفعيل تسجيل زيارات الحساب",
                                style = MaterialTheme.typography.bodySmall,
                                color = palette.textPrimary,
                                modifier = Modifier.weight(1f)
                            )
                            Switch(
                                checked = current.privacySettings.recordProfileVisits,
                                onCheckedChange = { enabled ->
                                    viewModel.updatePrivacy(current.privacySettings.copy(recordProfileVisits = enabled))
                                }
                            )
                        }
                    }
                }
            }

            // Email intentionally omitted from ProfileScreen per privacy requirement

            // International Phone Section (Sec 9: Country + Local Box, NO "رقم موثوق" icon/badge).
            // Round 6: saving an UNVERIFIED number now starts OTP verification inline
            // (ProfileViewModel.updateCountryPhone → sendPhoneOtpForCurrentUser) and the
            // code-entry row below appears; a verified number just re-saves.
            Surface(
                color = palette.surface,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.Phone, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                        Text(strings.phoneNumberLabel, style = MaterialTheme.typography.titleMedium, color = palette.textPrimary, fontWeight = FontWeight.Bold)
                    }

                    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            OutlinedButton(
                                onClick = { showCountryPicker = true },
                                modifier = Modifier.height(54.dp),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.turquoise.copy(alpha = 0.55f))
                            ) {
                                Text("${selectedCountry.flagEmoji} ${selectedCountry.dialCode}", color = palette.textPrimary, fontWeight = FontWeight.Bold)
                                Icon(Icons.Default.ArrowDropDown, contentDescription = null, tint = palette.turquoise)
                            }
                            OutlinedTextField(
                                colors = inputColors,
                                value = localPhone,
                                onValueChange = { raw -> localPhone = raw.filter { it.isDigit() } },
                                label = { Text(if (strings.isEnglish) "Local Number" else "الرقم المحلي") },
                                placeholder = { Text(if (selectedCountry.iso == "EG") "01012345678" else "5xxxxxxxx") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp)
                            )
                        }
                    }

                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            enabled = !uiStatus.isSaving && !phoneOtpState.isBusy && localPhone.isNotBlank(),
                            onClick = whatsAppHandoff,
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = palette.turquoise, contentColor = palette.onAccent)
                        ) {
                            if (uiStatus.isSaving || phoneOtpState.isBusy) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    color = palette.onAccent,
                                    strokeWidth = 2.dp
                                )
                            } else {
                                Text(
                                    if (strings.isEnglish) "Confirm Number" else "تأكيد الرقم",
                                    fontWeight = FontWeight.Bold,
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }
                        if (!user?.phoneNumber.isNullOrBlank()) {
                            OutlinedButton(
                                enabled = !uiStatus.isSaving,
                                onClick = {
                                    localPhone = ""
                                    viewModel.removeOptionalPhone(strings.isEnglish)
                                },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text(strings.delete, color = palette.error)
                            }
                        }
                    }

                    if (phoneOtpState.step == 0) {
                        WhatsAppOtpHandoffHint()
                        WhatsAppOtpSameNumberHint()
                        WhatsAppOtpManualFallback(
                            enabled = !uiStatus.isSaving && !phoneOtpState.isBusy && localPhone.isNotBlank()
                        ) { viewModel.updateCountryPhone(selectedCountry, localPhone, strings.isEnglish) }
                    }

                    // Round 6: OTP code entry for the verification started by
                    // «حفظ الرقم» above. Errors surface via the screen's
                    // uiStatus toast/text path (Arabic, backend-mapped).
                    if (phoneOtpState.step == 1) {
                        phoneOtpState.infoMessage?.let { info ->
                            Text(info, color = palette.textSecondary, style = MaterialTheme.typography.bodySmall)
                        }
                        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                            OutlinedTextField(
                                colors = inputColors,
                                value = profileOtpInput,
                                onValueChange = { raw -> profileOtpInput = PhoneOtpLogic.sanitizeOtpInput(raw) },
                                label = { Text(if (strings.isEnglish) "Verification code" else "كود التحقق") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp)
                            )
                        }
                        // Round 9 (owner screenshot + his general rule «مش عايز أي
                        // كتابة تبقى مكسورة»): the three actions shared ONE row, so
                        // «تأكيد الكود» was squeezed into a tall narrow box with its
                        // label stacked letter-by-letter. Stacked now: the primary
                        // action full-width, the two secondary actions on their own
                        // row — every label on one full line (maxLines = 1).
                        // Round 12 (addendum 9): not-arrived hint with the
                        // handoff button on the code-entry state itself.
                        if (phoneOtpState.sentChannel.equals("whatsapp", ignoreCase = true)) {
                            WhatsAppOtpNotArrivedHint { whatsAppHandoff() }
                        }
                        Button(
                            enabled = !phoneOtpState.isBusy && profileOtpInput.length == PhoneOtpLogic.OTP_LENGTH,
                            onClick = { viewModel.verifyProfilePhoneOtp(profileOtpInput, strings.isEnglish) },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = palette.turquoise, contentColor = palette.onAccent)
                        ) {
                            Text(
                                if (strings.isEnglish) "Verify" else "تأكيد الكود",
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                enabled = !phoneOtpState.isBusy,
                                onClick = { viewModel.resendProfilePhoneOtp(strings.isEnglish) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text(
                                    if (strings.isEnglish) "Resend" else "إعادة إرسال",
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                            OutlinedButton(
                                enabled = !phoneOtpState.isBusy,
                                onClick = {
                                    profileOtpInput = ""
                                    viewModel.cancelProfilePhoneOtp()
                                },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text(
                                    if (strings.isEnglish) "Change number" else "تغيير الرقم",
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }
                    }

                    HorizontalDivider(color = palette.border)

                    user?.privacySettings?.let { ps ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(strings.hidePhoneNumberTitle, color = palette.textPrimary, fontWeight = FontWeight.SemiBold)
                                Text(strings.hidePhoneNumberSubtitle, style = MaterialTheme.typography.labelSmall, color = palette.textSecondary)
                            }
                            Switch(
                                checked = ps.hidePhoneNumber,
                                onCheckedChange = { hide -> viewModel.updatePrivacy(ps.copy(hidePhoneNumber = hide)) }
                            )
                        }
                    }
                }
            }

            uiStatus.message?.let { msg ->
                Surface(
                    color = (if (uiStatus.isError) palette.error else palette.emerald).copy(alpha = 0.14f),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = msg,
                        color = if (uiStatus.isError) palette.error else palette.emerald,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        }
    }

    pendingPreviewUri?.let { previewUri ->
        AvatarPreviewConfirmDialog(
            imageUri = previewUri,
            isCircular = activeCropKind == PendingCropKind.AVATAR,
            frameId = if (activeCropKind == PendingCropKind.AVATAR) user?.frameId.orEmpty() else "",
            frameExpiresAt = user?.frameExpiresAt ?: 0L,
            glowBlend = if (activeCropKind == PendingCropKind.AVATAR) user?.glowBlend.orEmpty() else "",
            previewIsCutout = pendingCropBgRemoved,
            previewIsUserFramed = pendingCropUserFramed,
            previewName = user?.displayName.orEmpty(),
            onConfirm = {
                if (activeCropKind == PendingCropKind.COVER) {
                    selectedCoverUri = previewUri
                    pendingPreviewUri = null
                    viewModel.saveImages(photoUri = null, coverUri = previewUri, isEn = strings.isEnglish)
                } else {
                    selectedAvatarUri = previewUri
                    pendingPreviewUri = null
                    viewModel.saveImages(
                        photoUri = previewUri,
                        coverUri = null,
                        isEn = strings.isEnglish,
                        bgRemoved = pendingCropBgRemoved,
                        userFramed = pendingCropUserFramed
                    )
                    pendingCropBgRemoved = false
                    pendingCropUserFramed = false
                }
            },
            onRecrop = {
                pendingPreviewUri = null
                pendingCropBgRemoved = false
                pendingCropUserFramed = false
                pendingRawUri?.let { raw -> launchCropFor(activeCropKind, raw) }
            },
            onCancel = {
                pendingPreviewUri = null
                pendingCropBgRemoved = false
                pendingCropUserFramed = false
            }
        )
    }

    if (showMyFramePicker) {
        val myUser = user
        val currentFrameId = myUser?.frameId.orEmpty()
        // Granted frames ONLY for regular users (owner's admin-grant model):
        // every frame an admin has ever granted this account (grantedFrameIds
        // on the user doc) plus the frame currently worn, plus "no frame"
        // below — never the whole library.
        // r35: ADMIN accounts (numericId 10001/10002) additionally see EVERY
        // built-in frame — a newly shipped built-in (r34's admin_40..54,
        // diamond_01..19) was invisible even to the admins themselves until
        // somebody granted it, because this list was grants-only for
        // everyone. Construction lives in FramePickerLogic (deduped by id).
        val isAdminAccount = OfficialChatLockLogic.isAdminNumericId(myUser?.numericId)
        val grantedFrameIds = FramePickerLogic.myFramePickerIds(
            grantedFrameIds = myUser?.grantedFrameIds ?: emptyList(),
            currentFrameId = currentFrameId,
            isAdminAccount = isAdminAccount,
            allBuiltinIds = WesalFrameCatalog.allFrames.map { it.id }
        )
        AlertDialog(
            onDismissRequest = { showMyFramePicker = false },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "My Frame" else "إطاري", color = palette.textPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = if (isAdminAccount) {
                            if (strings.isEnglish) {
                                "You are an admin: every built-in frame is available to you, including the newest ones."
                            } else {
                                "أنت مشرف: كل الإطارات المدمجة متاحة لك، بما فيها أحدث الإطارات."
                            }
                        } else if (strings.isEnglish) {
                            "Frames are granted by WESAL admins. You can re-apply your granted frame or remove it."
                        } else {
                            "الإطارات تمنحها إدارة WESAL. يمكنك إعادة تطبيق إطارك الممنوح أو إزالته."
                        },
                        color = palette.textSecondary,
                        style = MaterialTheme.typography.bodySmall
                    )
                    // Round 34: the glow-blend chooser — multi-colour nebula
                    // blends for the glow INSIDE the frame's opening, behind
                    // the photo. Default = the frame's own colours. Tapping a
                    // blend saves at once and the previews below re-render.
                    Text(
                        text = if (strings.isEnglish) "Background glow" else "توهج الخلفية",
                        color = palette.textPrimary,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Bold
                    )
                    val currentBlend = FrameGlowBlend.fromKey(myUser?.glowBlend)
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        FrameGlowBlend.pickerBlends.forEach { blend ->
                            val selected = blend == currentBlend
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (selected) palette.turquoise.copy(alpha = 0.18f) else palette.surfaceElevated)
                                    .clickable { viewModel.applyMyGlowBlend(blend.key, strings.isEnglish) }
                                    .padding(8.dp)
                            ) {
                                if (blend == FrameGlowBlend.FRAME_DEFAULT) {
                                    Box(
                                        modifier = Modifier
                                            .size(36.dp)
                                            .clip(CircleShape)
                                            .background(palette.surface)
                                    )
                                } else {
                                    AsyncImage(
                                        model = blend.nebulaResId,
                                        contentDescription = null,
                                        modifier = Modifier.size(36.dp).clip(CircleShape),
                                        contentScale = ContentScale.Crop
                                    )
                                }
                                Text(
                                    text = if (strings.isEnglish) blend.labelEn else blend.labelAr,
                                    color = if (selected) palette.turquoise else palette.textSecondary,
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }
                        }
                    }
                    grantedFrameIds.forEach { fid ->
                        val title = WesalFrameLibrary.docs[fid]?.titleAr?.takeIf { it.isNotBlank() }
                            ?: WesalFrameCatalog.allFrames.firstOrNull { it.id == fid }?.titleAr
                            ?: fid
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(palette.surfaceElevated)
                                .clickable {
                                    showMyFramePicker = false
                                    viewModel.applyMyFrame(fid, strings.isEnglish)
                                }
                                .padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            WesalAvatar(
                                imageUrl = myUser?.photoUrl.orEmpty(),
                                name = myUser?.displayName.orEmpty(),
                                size = 44.dp,
                                frameId = fid,
                                frameExpiresAt = myUser?.frameExpiresAt ?: 0L,
                                glowBlend = myUser?.glowBlend.orEmpty()
                            )
                            Text(title, color = palette.textPrimary, modifier = Modifier.weight(1f))
                            if (fid == currentFrameId) {
                                Icon(Icons.Default.CheckCircle, contentDescription = null, tint = palette.emerald, modifier = Modifier.size(20.dp))
                            }
                        }
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.surfaceElevated)
                            .clickable {
                                showMyFramePicker = false
                                viewModel.applyMyFrame("", strings.isEnglish)
                            }
                            .padding(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        WesalAvatar(
                            imageUrl = myUser?.photoUrl.orEmpty(),
                            name = myUser?.displayName.orEmpty(),
                            size = 44.dp,
                            frameId = "",
                            glowBlend = myUser?.glowBlend.orEmpty()
                        )
                        Text(if (strings.isEnglish) "No frame" else "بدون إطار", color = palette.textPrimary, modifier = Modifier.weight(1f))
                        if (currentFrameId.isBlank()) {
                            Icon(Icons.Default.CheckCircle, contentDescription = null, tint = palette.emerald, modifier = Modifier.size(20.dp))
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { showMyFramePicker = false }) { Text(strings.cancel) }
            }
        )
    }

    if (showCountryPicker) {
        var searchQuery by remember { mutableStateOf("") }
        val filtered = remember(searchQuery) { CountryCatalog.search(searchQuery) }
        AlertDialog(
            onDismissRequest = { showCountryPicker = false },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Select Country" else "اختر الدولة", color = palette.textPrimary) },
            text = {
                Column(modifier = Modifier.fillMaxWidth().heightIn(max = 400.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        colors = inputColors,
                        value = searchQuery,
                        onValueChange = { searchQuery = it },
                        placeholder = { Text(if (strings.isEnglish) "Country or +code" else "اسم الدولة أو +رمز") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    LazyColumn {
                        items(filtered, key = { it.iso + it.dialCode }) { country ->
                            ListItem(
                                headlineContent = { Text("${country.flagEmoji} ${country.nameAr} (${country.nameEn})", color = palette.textPrimary) },
                                trailingContent = { Text(country.dialCode, color = palette.turquoise, fontWeight = FontWeight.Bold) },
                                modifier = Modifier.clickable {
                                    selectedCountry = country
                                    showCountryPicker = false
                                },
                                colors = ListItemDefaults.colors(containerColor = palette.surface)
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showCountryPicker = false }) { Text(strings.close, color = palette.turquoise) }
            }
        )
    }

    if (showBusinessHoursEditor) {
        BusinessHoursEditorDialog(
            initial = businessHours,
            inputColors = inputColors,
            isEn = strings.isEnglish,
            onDismiss = { showBusinessHoursEditor = false },
            onSave = { updated ->
                businessHours = updated
                showBusinessHoursEditor = false
            }
        )
    }

    if (showVisitorsSheet) {
        AlertDialog(
            onDismissRequest = { showVisitorsSheet = false },
            containerColor = palette.surface,
            title = {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(if (strings.isEnglish) "Profile Visitors" else "من زار حسابي", color = palette.textPrimary, fontWeight = FontWeight.Bold)
                    if (visitors.isNotEmpty()) {
                        TextButton(onClick = { viewModel.clearVisitors(strings.isEnglish) }) {
                            Text(strings.clear, color = palette.error)
                        }
                    }
                }
            },
            text = {
                // R17 (G-29): a listener failure is shown with a retry
                // instead of the misleading "no visits recorded yet".
                if (visitorsError != null) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(visitorsError!!, color = palette.error, style = MaterialTheme.typography.bodyMedium)
                        Button(
                            onClick = { viewModel.retryProfileVisitors() },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = palette.turquoise,
                                contentColor = Color.White
                            )
                        ) {
                            Text(if (strings.isEnglish) "Retry" else "إعادة المحاولة")
                        }
                    }
                } else if (visitors.isEmpty()) {
                    Text(if (strings.isEnglish) "No visits recorded yet." else "لا توجد زيارات مسجلة حتى الآن.", color = palette.textSecondary)
                } else {
                    LazyColumn(modifier = Modifier.heightIn(max = 360.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(visitors, key = { it.visitorUid + it.visitedAt }) { v ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable {
                                        showVisitorsSheet = false
                                        onOpenUserProfile(v.visitorUid)
                                    }
                                    .padding(6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                WesalAvatar(
                                    imageUrl = v.visitorAvatarUrl,
                                    name = v.visitorName,
                                    size = 40.dp,
                                    iconUrl = WesalFrameLibrary.resolveIconUrl(v.visitorIconId, v.visitorIconUrl),
                                    neonColor = if (v.visitorNeonEnabled) v.visitorNeonColor else "",
                                    neonGlowIntensity = v.visitorNeonGlowIntensity,
                                    fitInsideBounds = true
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    WesalNameWithBadge(
                                        name = v.visitorName.ifBlank { "@${v.visitorPublicId}" },
                                        isVerified = v.visitorVerified,
                                        verificationType = v.visitorVerificationType,
                                        neonColor = v.visitorNeonColor,
                                        neonGlowIntensity = v.visitorNeonGlowIntensity,
                                        neonEnabled = v.visitorNeonEnabled,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = FontWeight.Bold,
                                        iconUrl = WesalFrameLibrary.resolveIconUrl(v.visitorIconId, v.visitorIconUrl)
                                    )
                                    Text(
                                        text = DateTimeUtils.formatChatListTime(v.visitedAt),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = palette.textSecondary
                                    )
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { showVisitorsSheet = false }) { Text(strings.close) } }
        )
    }

    if (showDeleteAvatarConfirm) {
        AlertDialog(
            onDismissRequest = { showDeleteAvatarConfirm = false },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Remove Photo" else "حذف الصورة الشخصية", color = palette.textPrimary) },
            text = { Text(if (strings.isEnglish) "Revert to default monogram avatar?" else "هل تريد حذف صورتك الشخصية الحالية؟", color = palette.textSecondary) },
            confirmButton = {
                Button(
                    onClick = {
                        showDeleteAvatarConfirm = false
                        selectedAvatarUri = null
                        viewModel.removePhoto(strings.isEnglish)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.error)
                ) { Text(strings.delete) }
            },
            dismissButton = { TextButton(onClick = { showDeleteAvatarConfirm = false }) { Text(strings.cancel) } }
        )
    }

    if (showDeleteCoverConfirm) {
        AlertDialog(
            onDismissRequest = { showDeleteCoverConfirm = false },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Remove Cover" else "حذف صورة الغلاف", color = palette.textPrimary) },
            text = { Text(if (strings.isEnglish) "Remove your profile cover banner?" else "هل تريد حذف صورة الغلاف الحالية؟", color = palette.textSecondary) },
            confirmButton = {
                Button(
                    onClick = {
                        showDeleteCoverConfirm = false
                        selectedCoverUri = null
                        viewModel.removeCover(strings.isEnglish)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.error)
                ) { Text(strings.delete) }
            },
            dismissButton = { TextButton(onClick = { showDeleteCoverConfirm = false }) { Text(strings.cancel) } }
        )
    }

    showSourceSheetFor?.let { kind ->
        AvatarSourceBottomSheet(
            title = if (kind == PendingCropKind.COVER) {
                if (strings.isEnglish) "Choose Cover Photo" else "اختيار صورة الغلاف"
            } else null,
            onPickGallery = {
                activeCropKind = kind
                picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            },
            onTakePhoto = { launchCameraFlow(kind) },
            onDismiss = { showSourceSheetFor = null }
        )
    }
}

@Composable
private fun BusinessHoursEditorDialog(
    initial: BusinessHoursSchedule,
    inputColors: TextFieldColors,
    isEn: Boolean,
    onDismiss: () -> Unit,
    onSave: (BusinessHoursSchedule) -> Unit
) {
    val palette = WesalColors.current
    var enabled by remember { mutableStateOf(initial.enabled) }
    var businessName by remember { mutableStateOf(initial.businessName) }
    var timeZoneId by remember { mutableStateOf(initial.timeZoneId.ifBlank { java.util.TimeZone.getDefault().id }) }
    var days by remember {
        mutableStateOf(
            if (initial.days.isEmpty()) BusinessHoursSchedule().days else initial.days
        )
    }

    val dayLabels = remember(isEn) {
        mapOf(
            "SAT" to if (isEn) "Saturday" else "السبت",
            "SUN" to if (isEn) "Sunday" else "الأحد",
            "MON" to if (isEn) "Monday" else "الاثنين",
            "TUE" to if (isEn) "Tuesday" else "الثلاثاء",
            "WED" to if (isEn) "Wednesday" else "الأربعاء",
            "THU" to if (isEn) "Thursday" else "الخميس",
            "FRI" to if (isEn) "Friday" else "الجمعة"
        )
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.surface,
        title = {
            Text(
                if (isEn) "Business Hours Schedule" else "جدول ساعات العمل",
                color = palette.textPrimary,
                fontWeight = FontWeight.Bold
            )
        },
        text = {
            LazyColumn(modifier = Modifier.heightIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(if (isEn) "Enable Business Hours" else "تفعيل عرض ساعات العمل", color = palette.textPrimary)
                        Switch(checked = enabled, onCheckedChange = { enabled = it })
                    }
                    OutlinedTextField(
                        colors = inputColors,
                        value = businessName,
                        onValueChange = { businessName = it },
                        label = { Text(if (isEn) "Business / Store Name" else "اسم النشاط التجاري (اختياري)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(6.dp))
                    OutlinedTextField(
                        colors = inputColors,
                        value = timeZoneId,
                        onValueChange = { timeZoneId = it },
                        label = { Text(if (isEn) "Time Zone ID" else "المنطقة الزمنية") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                items(days.size) { index ->
                    val d = days[index]
                    Surface(
                        color = palette.background,
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(dayLabels[d.dayKey] ?: d.dayKey, color = palette.textPrimary, fontWeight = FontWeight.Bold)
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    FilterChip(
                                        selected = d.isClosed,
                                        onClick = {
                                            days = days.toMutableList().also {
                                                it[index] = d.copy(isClosed = !d.isClosed, isOpen24Hours = false)
                                            }
                                        },
                                        label = { Text(if (isEn) "Closed" else "مغلق") }
                                    )
                                    FilterChip(
                                        selected = d.isOpen24Hours,
                                        onClick = {
                                            days = days.toMutableList().also {
                                                it[index] = d.copy(isOpen24Hours = !d.isOpen24Hours, isClosed = false)
                                            }
                                        },
                                        label = { Text("24h") }
                                    )
                                }
                            }
                            if (!d.isClosed && !d.isOpen24Hours) {
                                val slot = d.slots.firstOrNull() ?: BusinessDaySlot()
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedTextField(
                                        colors = inputColors,
                                        value = slot.openTime,
                                        onValueChange = { v ->
                                            days = days.toMutableList().also {
                                                it[index] = d.copy(slots = listOf(slot.copy(openTime = v)))
                                            }
                                        },
                                        label = { Text(if (isEn) "From" else "من") },
                                        singleLine = true,
                                        modifier = Modifier.weight(1f)
                                    )
                                    OutlinedTextField(
                                        colors = inputColors,
                                        value = slot.closeTime,
                                        onValueChange = { v ->
                                            days = days.toMutableList().also {
                                                it[index] = d.copy(slots = listOf(slot.copy(closeTime = v)))
                                            }
                                        },
                                        label = { Text(if (isEn) "To" else "إلى") },
                                        singleLine = true,
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    onSave(
                        BusinessHoursSchedule(
                            enabled = enabled,
                            businessName = businessName.trim(),
                            timeZoneId = timeZoneId.trim().ifBlank { java.util.TimeZone.getDefault().id },
                            days = days
                        )
                    )
                }
            ) {
                Text(if (isEn) "Apply" else "حفظ الجدول")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(if (isEn) "Cancel" else "إلغاء") }
        }
    )
}
