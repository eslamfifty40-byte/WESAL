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
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
 * The dedicated «تحويل» screen — the ONE home of the three
 * backend-plane controls (messages / presence+profiles / call
 * signaling).
 *
 * Round 26: created per the owner's placement ruling (Settings row +
 * admin-panel entry). Round 27 (owner verdict on r26, 2026-11-29):
 *  - PLACEMENT: the general Settings row is GONE — this screen is
 *    reachable ONLY from inside the admin panel («فتح التحويل»).
 *  - SAVE MODEL: each card now holds a STAGED selection over the
 *    SAVED (stored) preference, with its own «حفظ» (Save) button
 *    under the options (pure model: [PlaneSwitchLogic.PlaneCardState]).
 *    Tapping an option moves only the staging; pressing «حفظ» calls
 *    the repository setter and commits — the pick then STAYS, and
 *    re-entering the screen shows it. Leaving without saving changes
 *    nothing; a refused save keeps the saved value and says why, in
 *    the card.
 *  - NO REVERT: the r26 screen initialized its state from the
 *    hard-coded `MessagePlanePreference()` default («تلقائي») and
 *    refreshed only AFTER the bootstrap/re-assert pass, whose fleet
 *    write awaits unbounded Firestore SERVER reads — under the
 *    quota-dead conditions the switch exists for, the refresh never
 *    landed while the owner watched and the pick LOOKED reverted.
 *    This ViewModel refreshes FIRST (local DataStore reads only) in
 *    its own launch, and runs bootstrap/re-assert in a separate one.
 *    The persistence layer additionally guards every settle with
 *    [PlaneSwitchLogic.settleApplies], so a stale fleet write can
 *    never clear a newer local pick (see FIXLOG_R27).
 */
@HiltViewModel
class PlaneSwitchViewModel @Inject constructor(
    private val userRepository: UserRepository
) : ViewModel() {

    private val _isPlaneAdmin = MutableStateFlow(false)
    val isPlaneAdmin: StateFlow<Boolean> = _isPlaneAdmin.asStateFlow()

    private val _messageCard = MutableStateFlow(
        PlaneSwitchLogic.cardStateFrom(MessagePlanePreference())
    )
    val messageCard: StateFlow<PlaneSwitchLogic.PlaneCardState> = _messageCard.asStateFlow()

    private val _presenceCard = MutableStateFlow(
        PlaneSwitchLogic.cardStateFrom(MessagePlanePreference())
    )
    val presenceCard: StateFlow<PlaneSwitchLogic.PlaneCardState> = _presenceCard.asStateFlow()

    private val _callCard = MutableStateFlow(
        PlaneSwitchLogic.cardStateFrom(MessagePlanePreference())
    )
    val callCard: StateFlow<PlaneSwitchLogic.PlaneCardState> = _callCard.asStateFlow()

    /** Per-card refusal line (null = no refusal to show). */
    private val _messageError = MutableStateFlow<String?>(null)
    val messageError: StateFlow<String?> = _messageError.asStateFlow()
    private val _presenceError = MutableStateFlow<String?>(null)
    val presenceError: StateFlow<String?> = _presenceError.asStateFlow()
    private val _callError = MutableStateFlow<String?>(null)
    val callError: StateFlow<String?> = _callError.asStateFlow()

    /** Per-card «تم الحفظ» confirmation (true after a successful save, until the next staging). */
    private val _messageSaved = MutableStateFlow(false)
    val messageSaved: StateFlow<Boolean> = _messageSaved.asStateFlow()
    private val _presenceSaved = MutableStateFlow(false)
    val presenceSaved: StateFlow<Boolean> = _presenceSaved.asStateFlow()
    private val _callSaved = MutableStateFlow(false)
    val callSaved: StateFlow<Boolean> = _callSaved.asStateFlow()

    /** Per-card save-in-flight flag (disables the Save button against double taps). */
    private val _messageSaving = MutableStateFlow(false)
    val messageSaving: StateFlow<Boolean> = _messageSaving.asStateFlow()
    private val _presenceSaving = MutableStateFlow(false)
    val presenceSaving: StateFlow<Boolean> = _presenceSaving.asStateFlow()
    private val _callSaving = MutableStateFlow(false)
    val callSaving: StateFlow<Boolean> = _callSaving.asStateFlow()

    init {
        viewModelScope.launch {
            runCatching { userRepository.isPlaneAdminOnDevice() }
                .onSuccess { _isPlaneAdmin.value = it }
        }
        // Refresh FIRST, in its own launch: the saved preferences are
        // local DataStore reads, so the cards open on the SAVED picks
        // immediately — never on a default held hostage by the
        // bootstrap's network work (the r27 revert fix).
        viewModelScope.launch { refreshAll() }
        // Bootstrap / re-assert separately; re-read once it settles.
        viewModelScope.launch {
            runCatching { userRepository.bootstrapAndReassertMessagePlane() }
            runCatching { userRepository.bootstrapAndReassertClassPlanes() }
            refreshAll()
        }
    }

    /**
     * Re-reads the saved preferences into the cards. A card with an
     * UNSAVED staged pick keeps the owner's staging untouched (only a
     * save or a refusal may move it); settled cards follow the store.
     */
    private suspend fun refreshAll() {
        runCatching { userRepository.messagePlanePreference() }
            .onSuccess { pref ->
                if (!PlaneSwitchLogic.hasUnsavedPick(_messageCard.value)) {
                    _messageCard.value = PlaneSwitchLogic.cardStateFrom(pref)
                }
            }
        runCatching {
            userRepository.classPlanePreference(
                ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES
            )
        }.onSuccess { pref ->
            if (!PlaneSwitchLogic.hasUnsavedPick(_presenceCard.value)) {
                _presenceCard.value = PlaneSwitchLogic.cardStateFrom(pref)
            }
        }
        runCatching {
            userRepository.classPlanePreference(
                ClassPlaneRouter.TrafficClass.CALL_SIGNALING
            )
        }.onSuccess { pref ->
            if (!PlaneSwitchLogic.hasUnsavedPick(_callCard.value)) {
                _callCard.value = PlaneSwitchLogic.cardStateFrom(pref)
            }
        }
    }

    /** A tap on an option: stages it (the saved value does not move). */
    fun stageMessagePlane(wireValue: String) {
        _messageCard.value = PlaneSwitchLogic.stagePick(
            _messageCard.value, wireValue, MessagePlaneRouter::normalizeWireValue
        )
        _messageError.value = null
        _messageSaved.value = false
    }

    /** A tap on an option in a class card: stages it only. */
    fun stageClassPlane(trafficClass: ClassPlaneRouter.TrafficClass, wireValue: String) {
        val flow = cardFlow(trafficClass)
        flow.value = PlaneSwitchLogic.stagePick(
            flow.value, wireValue, ClassPlaneRouter::normalizeWireValue
        )
        errorFlow(trafficClass).value = null
        savedFlow(trafficClass).value = false
    }

    /** «حفظ» on the messages card: commits the staged pick through the repository setter. */
    fun saveMessagePlane(isEnglish: Boolean) {
        if (_messageSaving.value) return
        val staged = _messageCard.value.stagedWire
        _messageSaving.value = true
        viewModelScope.launch {
            userRepository.setMessagePlanePreference(staged)
                .onSuccess { pref ->
                    _messageCard.value =
                        PlaneSwitchLogic.commitSaved(_messageCard.value, pref)
                    _messageSaved.value = true
                    _messageError.value = null
                }
                .onFailure { e ->
                    // Refused: the saved value stands, the staging
                    // reverts to it, and the card says why.
                    _messageCard.value = PlaneSwitchLogic.revertStaged(_messageCard.value)
                    _messageError.value = refusalText(e, isEnglish)
                }
            _messageSaving.value = false
        }
    }

    /** «حفظ» on a class card: commits the staged pick through the repository setter. */
    fun saveClassPlane(
        trafficClass: ClassPlaneRouter.TrafficClass,
        isEnglish: Boolean
    ) {
        val savingFlow = savingFlow(trafficClass)
        if (savingFlow.value) return
        val flow = cardFlow(trafficClass)
        val staged = flow.value.stagedWire
        savingFlow.value = true
        viewModelScope.launch {
            userRepository.setClassPlanePreference(trafficClass, staged)
                .onSuccess { pref ->
                    flow.value = PlaneSwitchLogic.commitSaved(flow.value, pref)
                    savedFlow(trafficClass).value = true
                    errorFlow(trafficClass).value = null
                }
                .onFailure { e ->
                    flow.value = PlaneSwitchLogic.revertStaged(flow.value)
                    errorFlow(trafficClass).value = refusalText(e, isEnglish)
                }
            savingFlow.value = false
        }
    }

    private fun cardFlow(
        trafficClass: ClassPlaneRouter.TrafficClass
    ): MutableStateFlow<PlaneSwitchLogic.PlaneCardState> = when (trafficClass) {
        ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES -> _presenceCard
        ClassPlaneRouter.TrafficClass.CALL_SIGNALING -> _callCard
    }

    private fun errorFlow(
        trafficClass: ClassPlaneRouter.TrafficClass
    ): MutableStateFlow<String?> = when (trafficClass) {
        ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES -> _presenceError
        ClassPlaneRouter.TrafficClass.CALL_SIGNALING -> _callError
    }

    private fun savedFlow(
        trafficClass: ClassPlaneRouter.TrafficClass
    ): MutableStateFlow<Boolean> = when (trafficClass) {
        ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES -> _presenceSaved
        ClassPlaneRouter.TrafficClass.CALL_SIGNALING -> _callSaved
    }

    private fun savingFlow(
        trafficClass: ClassPlaneRouter.TrafficClass
    ): MutableStateFlow<Boolean> = when (trafficClass) {
        ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES -> _presenceSaving
        ClassPlaneRouter.TrafficClass.CALL_SIGNALING -> _callSaving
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
                "Not saved: this device does not recognize the signed-in account as an admin account (10001/10002), so the switch was refused and nothing changed."
            gateRefusal ->
                "ما اتحفظش: الجهاز ده مش شايف الحساب اللي داخل بيه كحساب إدارة (10001/10002)، فالتحويل اترفض ومفيش حاجة اتغيرت."
            isEnglish ->
                ErrorCopy.friendly(e, "Could not save the switch — nothing changed")
            else ->
                ErrorCopy.friendly(e, "تعذر حفظ التحويل — مفيش حاجة اتغيرت")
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
    val messageCard by viewModel.messageCard.collectAsStateWithLifecycle()
    val presenceCard by viewModel.presenceCard.collectAsStateWithLifecycle()
    val callCard by viewModel.callCard.collectAsStateWithLifecycle()
    val messageError by viewModel.messageError.collectAsStateWithLifecycle()
    val presenceError by viewModel.presenceError.collectAsStateWithLifecycle()
    val callError by viewModel.callError.collectAsStateWithLifecycle()
    val messageSaved by viewModel.messageSaved.collectAsStateWithLifecycle()
    val presenceSaved by viewModel.presenceSaved.collectAsStateWithLifecycle()
    val callSaved by viewModel.callSaved.collectAsStateWithLifecycle()
    val messageSaving by viewModel.messageSaving.collectAsStateWithLifecycle()
    val presenceSaving by viewModel.presenceSaving.collectAsStateWithLifecycle()
    val callSaving by viewModel.callSaving.collectAsStateWithLifecycle()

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
                        "Automatic failover always runs. To override it manually: pick a server in a card, then press Save under that card — the saved pick stays on your device and generalizes once Firebase accepts the config write. Leaving without saving changes nothing."
                    else
                        "التحويل التلقائي بين الخوادم شغال دايماً. لو عايز تفرض خادم يدوياً: اختاره في الكارت وبعدين دوس «حفظ» تحت الكارت — اختيارك المحفوظ بيفضل ثابت على جهازك وبيتعمم على الكل أول ما فايربيز يقبل كتابة الإعدادات. الخروج من غير حفظ مش بيغيّر حاجة.",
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
                        cardState = messageCard,
                        error = messageError,
                        savedNotice = messageSaved,
                        saving = messageSaving,
                        isEnglish = isEnglish,
                        onStage = { wire -> viewModel.stageMessagePlane(wire) },
                        onSave = { viewModel.saveMessagePlane(isEnglish) }
                    )
                }
                item {
                    PlaneSwitchCard(
                        title = if (isEnglish) "Presence & profiles server" else "خادم الحضور والملفات",
                        firestoreHint = if (isEnglish) "Presence & profiles on Firebase first" else "الحضور والملفات على فايربيز أولاً",
                        supabaseHint = if (isEnglish) "Presence & profiles on Supabase first" else "الحضور والملفات على Supabase أولاً",
                        cardState = presenceCard,
                        error = presenceError,
                        savedNotice = presenceSaved,
                        saving = presenceSaving,
                        isEnglish = isEnglish,
                        onStage = { wire ->
                            viewModel.stageClassPlane(
                                ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES, wire
                            )
                        },
                        onSave = {
                            viewModel.saveClassPlane(
                                ClassPlaneRouter.TrafficClass.PRESENCE_PROFILES, isEnglish
                            )
                        }
                    )
                }
                item {
                    PlaneSwitchCard(
                        title = if (isEnglish) "Call signaling server" else "خادم إشارات المكالمات",
                        firestoreHint = if (isEnglish) "Call signaling on Firebase first" else "إشارات المكالمات على فايربيز أولاً",
                        supabaseHint = if (isEnglish) "Call signaling on Supabase first" else "إشارات المكالمات على Supabase أولاً",
                        cardState = callCard,
                        error = callError,
                        savedNotice = callSaved,
                        saving = callSaving,
                        isEnglish = isEnglish,
                        onStage = { wire ->
                            viewModel.stageClassPlane(
                                ClassPlaneRouter.TrafficClass.CALL_SIGNALING, wire
                            )
                        },
                        onSave = {
                            viewModel.saveClassPlane(
                                ClassPlaneRouter.TrafficClass.CALL_SIGNALING, isEnglish
                            )
                        }
                    )
                }
            }
        }
    }
}

/**
 * One class's three-state control on the «تحويل» screen (round 27
 * save model): radio rows mark the STAGED wire; the «حفظ» button
 * under the options commits it through the repository setter and is
 * enabled only while a staged pick differs from the saved one; the
 * posture line reports the SAVED value's fleet-sync state; a
 * successful save shows «تم الحفظ» in the card; a refusal shows its
 * honest Arabic explanation in the card and the staging reverts to
 * the saved value.
 */
@Composable
private fun PlaneSwitchCard(
    title: String,
    firestoreHint: String,
    supabaseHint: String,
    cardState: PlaneSwitchLogic.PlaneCardState,
    error: String?,
    savedNotice: Boolean,
    saving: Boolean,
    isEnglish: Boolean,
    onStage: (String) -> Unit,
    onSave: () -> Unit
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
                val selected = cardState.stagedWire == wire
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onStage(wire) }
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
            Button(
                onClick = onSave,
                enabled = PlaneSwitchLogic.hasUnsavedPick(cardState) && !saving,
                colors = ButtonDefaults.buttonColors(containerColor = palette.emerald),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 6.dp)
            ) {
                Text(
                    text = if (isEnglish) "Save" else "حفظ",
                    fontWeight = FontWeight.Bold,
                    maxLines = 1
                )
            }
            if (savedNotice) {
                Text(
                    text = if (isEnglish) "Saved ✓" else "تم الحفظ ✓",
                    style = MaterialTheme.typography.bodySmall,
                    color = palette.emerald,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(top = 6.dp)
                )
            }
            Text(
                text = if (cardState.fleetSynced) {
                    if (isEnglish) "Active for everyone" else "مفعّل للكل"
                } else {
                    if (isEnglish)
                        "Active on your device now — it will apply to everyone as soon as Firebase accepts writes"
                    else
                        "مفعّل على جهازك الآن — هيتعمم على الكل أول ما فايربيز يقبل الكتابة"
                },
                style = MaterialTheme.typography.bodySmall,
                color = if (cardState.fleetSynced) palette.emerald else palette.warning,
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
