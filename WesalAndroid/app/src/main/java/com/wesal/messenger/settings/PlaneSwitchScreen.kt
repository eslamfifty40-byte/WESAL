package com.wesal.messenger.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.RadioButtonChecked
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.wesal.messenger.core.theme.WesalColors
import com.wesal.messenger.core.util.LocalWesalStrings
import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.ErrorCopy
import com.wesal.messenger.core.util.MessagePlaneRouter
import com.wesal.messenger.core.util.PlaneSwitchLogic
import com.wesal.messenger.domain.model.MessagePlanePreference
import com.wesal.messenger.domain.repository.UserRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Round 26 (owner placement ruling, 2026-11-29): the dedicated
 * «تحويل» screen — the ONE home of the three backend-plane controls
 * (messages / presence+profiles / call signaling). Settings carries
 * a single admin-only «تحويل» row and the admin panel a single
 * entry; both open THIS screen. The sprawled cards in the general
 * Settings list are gone.
 *
 * Marking contract (the r25 defects, fixed here):
 *  - A tap marks IMMEDIATELY: the tapped option becomes the
 *    selection in the same frame via [PlaneSwitchLogic
 *    .optimisticPreference], before the repository call resolves.
 *  - The marked value always comes from the ON-DEVICE stored
 *    preference (repository: local pick → cached fleet value),
 *    never from a Firestore listener.
 *  - A refused tap (the on-device admin gate) reverts the mark to
 *    the stored preference and says so IN THE CARD, in Arabic —
 *    no silent dead taps, no banner at the top of another screen.
 */
@HiltViewModel
class PlaneSwitchViewModel @Inject constructor(
    private val userRepository: UserRepository
) : ViewModel() {

    private val _isPlaneAdmin = MutableStateFlow(false)
    val isPlaneAdmin: StateFlow<Boolean> = _isPlaneAdmin.asStateFlow()

    private val _messagePlanePreference = MutableStateFlow(MessagePlanePreference())
    val messagePlanePreference: StateFlow<MessagePlanePreference> =
        _messagePlanePreference.asStateFlow()

    private val _presencePlanePreference = MutableStateFlow(MessagePlanePreference())
    val presencePlanePreference: StateFlow<MessagePlanePreference> =
        _presencePlanePreference.asStateFlow()

    private val _callPlanePreference = MutableStateFlow(MessagePlanePreference())
    val callPlanePreference: StateFlow<MessagePlanePreference> =
        _callPlanePreference.asStateFlow()

    /** Per-card refusal line (null = no refusal to show). */
    private val _messageError = MutableStateFlow<String?>(null)
    val messageError: StateFlow<String?> = _messageError.asStateFlow()
    private val _presenceError = MutableStateFlow<String?>(null)
    val presenceError: StateFlow<String?> = _presenceError.asStateFlow()
    private val _callError = MutableStateFlow<String?>(null)
    val callError: StateFlow<String?> = _callError.asStateFlow()

    init {
        viewModelScope.launch {
            runCatching { userRepository.isPlaneAdminOnDevice() }
                .onSuccess { _isPlaneAdmin.value = it }
        }
        viewModelScope.launch {
            runCatching { userRepository.bootstrapAndReassertMessagePlane() }
            runCatching { userRepository.bootstrapAndReassertClassPlanes() }
            refreshAll()
        }
    }

    private suspend fun refreshAll() {
        runCatching { userRepository.messagePlanePreference() }
            .onSuccess { _messagePlanePreference.value = it }
        runCatching {
            userRepository.classPlanePreference(
                ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES
            )
        }.onSuccess { _presencePlanePreference.value = it }
        runCatching {
            userRepository.classPlanePreference(
                ClassPlaneRouter.TrafficClass.CALL_SIGNALING
            )
        }.onSuccess { _callPlanePreference.value = it }
    }

    fun setMessagePlane(wireValue: String, isEnglish: Boolean) {
        // Optimistic mark — same frame, before any repository work.
        _messagePlanePreference.value = PlaneSwitchLogic.optimisticPreference(
            _messagePlanePreference.value, wireValue, MessagePlaneRouter::normalizeWireValue
        )
        _messageError.value = null
        viewModelScope.launch {
            userRepository.setMessagePlanePreference(wireValue)
                .onSuccess { _messagePlanePreference.value = it }
                .onFailure { e ->
                    // Revert the mark to the stored truth and say why,
                    // in the card.
                    runCatching { userRepository.messagePlanePreference() }
                        .onSuccess { _messagePlanePreference.value = it }
                    _messageError.value = refusalText(e, isEnglish)
                }
        }
    }

    fun setClassPlane(
        trafficClass: ClassPlaneRouter.TrafficClass,
        wireValue: String,
        isEnglish: Boolean
    ) {
        val flow = when (trafficClass) {
            ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES -> _presencePlanePreference
            ClassPlaneRouter.TrafficClass.CALL_SIGNALING -> _callPlanePreference
        }
        val errorFlow = when (trafficClass) {
            ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES -> _presenceError
            ClassPlaneRouter.TrafficClass.CALL_SIGNALING -> _callError
        }
        flow.value = PlaneSwitchLogic.optimisticPreference(
            flow.value, wireValue, ClassPlaneRouter::normalizeWireValue
        )
        errorFlow.value = null
        viewModelScope.launch {
            userRepository.setClassPlanePreference(trafficClass, wireValue)
                .onSuccess { flow.value = it }
                .onFailure { e ->
                    runCatching { userRepository.classPlanePreference(trafficClass) }
                        .onSuccess { flow.value = it }
                    errorFlow.value = refusalText(e, isEnglish)
                }
        }
    }

    /**
     * The honest in-card refusal: the on-device admin gate is the
     * only expected refusal (its exception carries the Arabic
     * «صلاحية…» requirement); anything else goes through the app's
     * friendly-error copy. Either way the admin is told the pick did
     * NOT take — never a silent dead tap.
     */
    private fun refusalText(e: Throwable, isEnglish: Boolean): String {
        val gateRefusal = e.message?.contains("صلاحية") == true
        return when {
            gateRefusal && isEnglish ->
                "Not applied: this device does not recognize the signed-in account as an admin account (10001/10002), so the switch was refused and nothing changed."
            gateRefusal ->
                "ما اتفعّلش: الجهاز ده مش شايف الحساب اللي داخل بيه كحساب إدارة (10001/10002)، فالتحويل اترفض ومفيش حاجة اتغيرت."
            isEnglish ->
                ErrorCopy.friendly(e, "Could not switch the server — nothing changed")
            else ->
                ErrorCopy.friendly(e, "تعذر تبديل الخادم — مفيش حاجة اتغيرت")
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlaneSwitchScreen(
    onBack: () -> Unit,
    viewModel: PlaneSwitchViewModel = hiltViewModel()
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current
    val isEnglish = strings.isEnglish

    val isPlaneAdmin by viewModel.isPlaneAdmin.collectAsStateWithLifecycle()
    val messagePlanePreference by viewModel.messagePlanePreference.collectAsStateWithLifecycle()
    val presencePlanePreference by viewModel.presencePlanePreference.collectAsStateWithLifecycle()
    val callPlanePreference by viewModel.callPlanePreference.collectAsStateWithLifecycle()
    val messageError by viewModel.messageError.collectAsStateWithLifecycle()
    val presenceError by viewModel.presenceError.collectAsStateWithLifecycle()
    val callError by viewModel.callError.collectAsStateWithLifecycle()

    Scaffold(
        containerColor = palette.background,
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = if (isEnglish) "Server switching" else "تحويل",
                        color = palette.textPrimary,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1
                    )
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(
                            Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = null,
                            tint = palette.textPrimary
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.surface)
            )
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .background(palette.background)
                .padding(padding)
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 12.dp)
        ) {
            item {
                Text(
                    text = if (isEnglish)
                        "Automatic failover always runs. Pick a server only to override it manually — the pick applies on your device immediately and generalizes once Firebase accepts the config write."
                    else
                        "التحويل التلقائي بين الخوادم شغال دايماً. اختار خادم بس لو عايز تفرضه يدوياً — اختيارك بيتنفذ على جهازك فوراً وبيتعمم على الكل أول ما فايربيز يقبل كتابة الإعدادات.",
                    style = MaterialTheme.typography.bodySmall,
                    color = palette.textSecondary,
                    modifier = Modifier.padding(bottom = 8.dp)
                )
            }
            if (!isPlaneAdmin) {
                item {
                    Surface(
                        color = palette.surface,
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = if (isEnglish)
                                "Server switching is available to admin accounts only (10001/10002). This device does not recognize the signed-in account as an admin account."
                            else
                                "التحويل متاح لحسابات الإدارة بس (10001/10002). الجهاز ده مش شايف الحساب اللي داخل بيه كحساب إدارة.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = palette.textPrimary,
                            modifier = Modifier.padding(14.dp)
                        )
                    }
                }
            } else {
                item {
                    PlaneSwitchCard(
                        title = if (isEnglish) "Message server" else "خادم الرسائل",
                        firestoreHint = if (isEnglish) "Messages on Firebase first" else "الرسائل على فايربيز أولاً",
                        supabaseHint = if (isEnglish) "Messages on Supabase first" else "الرسائل على Supabase أولاً",
                        preference = messagePlanePreference,
                        error = messageError,
                        isEnglish = isEnglish,
                        onPick = { wire -> viewModel.setMessagePlane(wire, isEnglish) }
                    )
                }
                item {
                    PlaneSwitchCard(
                        title = if (isEnglish) "Presence & profiles server" else "خادم الحضور والملفات",
                        firestoreHint = if (isEnglish) "Presence & profiles on Firebase first" else "الحضور والملفات على فايربيز أولاً",
                        supabaseHint = if (isEnglish) "Presence & profiles on Supabase first" else "الحضور والملفات على Supabase أولاً",
                        preference = presencePlanePreference,
                        error = presenceError,
                        isEnglish = isEnglish,
                        onPick = { wire ->
                            viewModel.setClassPlane(
                                ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES, wire, isEnglish
                            )
                        }
                    )
                }
                item {
                    PlaneSwitchCard(
                        title = if (isEnglish) "Call signaling server" else "خادم إشارات المكالمات",
                        firestoreHint = if (isEnglish) "Call signaling on Firebase first" else "إشارات المكالمات على فايربيز أولاً",
                        supabaseHint = if (isEnglish) "Call signaling on Supabase first" else "إشارات المكالمات على Supabase أولاً",
                        preference = callPlanePreference,
                        error = callError,
                        isEnglish = isEnglish,
                        onPick = { wire ->
                            viewModel.setClassPlane(
                                ClassPlaneRouter.TrafficClass.CALL_SIGNALING, wire, isEnglish
                            )
                        }
                    )
                }
            }
        }
    }
}

/**
 * One class's three-state control on the «تحويل» screen: radio rows
 * keyed on the preference's selected WIRE value (never on a router's
 * effective primary — the r25 admin-card defect), the honest
 * fleet-sync posture line, and an in-card refusal line.
 */
@Composable
private fun PlaneSwitchCard(
    title: String,
    firestoreHint: String,
    supabaseHint: String,
    preference: MessagePlanePreference,
    error: String?,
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
            val planeOptions = listOf(
                Triple(
                    "auto",
                    if (isEnglish) "Automatic" else "تلقائي",
                    if (isEnglish) "The system routes to the working server" else "النظام بيحوّل للخادم الشغال"
                ),
                Triple("firestore", "Firebase", firestoreHint),
                Triple("supabase", "Supabase", supabaseHint)
            )
            planeOptions.forEach { (wire, label, hint) ->
                val selected = PlaneSwitchLogic.isMarked(preference, wire)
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
            if (error != null) {
                Text(
                    text = error,
                    style = MaterialTheme.typography.bodySmall,
                    color = palette.error,
                    modifier = Modifier.padding(top = 6.dp)
                )
            }
        }
    }
}
