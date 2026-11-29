package com.wesal.messenger.profile

import com.wesal.messenger.core.util.ErrorCopy
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.wesal.messenger.core.theme.WesalColors
import com.wesal.messenger.core.util.LocalWesalStrings
import com.wesal.messenger.core.util.WesalShareUtils
import com.wesal.messenger.presentation.components.WesalAvatar
import com.wesal.messenger.presentation.components.WesalNameWithBadge
import com.wesal.messenger.presentation.components.WesalQrCodeBox
import com.wesal.messenger.presentation.components.WesalQrScannerDialog
import com.wesal.messenger.presentation.components.saveQrBitmapToGallery
import com.wesal.messenger.presentation.components.shareQrBitmapViaFileProvider
import com.wesal.messenger.presentation.components.wesalNeonTextStyle

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountShareScreen(
    onBack: () -> Unit,
    onOpenInviteId: (String) -> Unit = {},
    viewModel: ProfileViewModel = hiltViewModel()
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val user by viewModel.currentUser.collectAsStateWithLifecycle()

    BackHandler(onBack = onBack)

    var showEnterInviteDialog by remember { mutableStateOf(false) }
    var showQrScanner by remember { mutableStateOf(false) }

    val numericId = user?.numericId.orEmpty()
    val publicId = user?.publicId.orEmpty()
    val primaryId = numericId.ifBlank { publicId }
    val deepLink = if (primaryId.isNotBlank()) "${com.wesal.messenger.core.util.Constants.WEB_BASE_URL}/join?id=$primaryId" else ""
    val shareMessage = WesalShareUtils.buildInviteMessage(
        myWesalId = primaryId,
        senderName = user?.displayName.orEmpty(),
        isEnglish = strings.isEnglish
    )

    Scaffold(
        containerColor = palette.background,
        topBar = {
            TopAppBar(
                title = { Text(strings.shareAccountQr, color = palette.textPrimary) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = strings.back, tint = palette.textPrimary)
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
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Surface(
                color = palette.surface,
                shape = RoundedCornerShape(22.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(22.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    WesalAvatar(
                        imageUrl = user?.photoUrl.orEmpty(),
                        name = user?.displayName?.ifBlank { "@$publicId" } ?: "WESAL",
                        size = 86.dp,
                        frameId = user?.frameId.orEmpty(),
                        glowBlend = user?.glowBlend.orEmpty(),
                        frameExpiresAt = user?.frameExpiresAt ?: 0L,
                        isCutout = user?.photoRemovedBg == true,
                        isUserFramed = user?.photoUserFramed == true,
                        iconUrl = com.wesal.messenger.core.util.WesalFrameLibrary.resolveIconUrl(user?.iconId, user?.iconUrl.orEmpty()),
                        neonColor = if (user?.neonEnabled != false) user?.neonColor.orEmpty() else "",
                        neonGlowIntensity = user?.neonGlowIntensity ?: 0.7f
                    )

                    WesalNameWithBadge(
                        name = user?.displayName?.ifBlank { "@$publicId" } ?: strings.loading,
                        isVerified = user?.isVerified == true,
                        verificationType = user?.verificationType ?: "BLUE",
                        neonColor = user?.neonColor.orEmpty(),
                        neonGlowIntensity = user?.neonGlowIntensity ?: 0.7f,
                        neonEnabled = user?.neonEnabled != false,
                        style = MaterialTheme.typography.titleLarge,
                        color = palette.textPrimary,
                        fontWeight = FontWeight.Bold,
                        iconUrl = com.wesal.messenger.core.util.WesalFrameLibrary.resolveIconUrl(user?.iconId, user?.iconUrl.orEmpty())
                    )

                    if (numericId.isNotBlank()) {
                        Surface(
                            color = palette.surfaceElevated,
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, palette.turquoise.copy(alpha = 0.4f))
                        ) {
                            Text(
                                text = "${strings.wesalNumericIdLabel}: $numericId",
                                style = wesalNeonTextStyle(
                                    baseStyle = MaterialTheme.typography.titleMedium,
                                    neonColorKey = if (user?.neonEnabled != false) user?.neonColor.orEmpty() else "",
                                    glowIntensity = user?.neonGlowIntensity ?: 0.7f,
                                    fallbackColor = palette.turquoise
                                ),
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp)
                            )
                        }
                    }

                    if (publicId.isNotBlank()) {
                        Text(
                            text = "@$publicId",
                            style = wesalNeonTextStyle(
                                baseStyle = MaterialTheme.typography.bodyLarge,
                                neonColorKey = if (user?.neonEnabled != false) user?.neonColor.orEmpty() else "",
                                glowIntensity = user?.neonGlowIntensity ?: 0.7f,
                                fallbackColor = palette.textSecondary
                            ),
                            fontWeight = FontWeight.SemiBold
                        )
                    }

                    if (deepLink.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        WesalQrCodeBox(
                            payload = deepLink,
                            size = 216.dp,
                            borderColor = palette.border
                        )
                        Text(
                            text = if (strings.isEnglish) {
                                "Others can scan this QR code or enter ID $primaryId to message you on WESAL."
                            } else {
                                "يمكن للآخرين مسح رمز QR أو استخدام المعرّف $primaryId للتواصل معك مباشرة على WESAL (دون مشاركة البريد أو الهاتف المخفي أو تاريخ الميلاد)."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = palette.textSecondary,
                            textAlign = TextAlign.Center
                        )
                    } else if (user == null) {
                        CircularProgressIndicator(color = palette.turquoise)
                    } else {
                        // Audit B4: the user doc loaded but carries neither a
                        // numericId nor a publicId yet — the old code spun this
                        // indicator forever with no explanation.
                        Text(
                            text = if (strings.isEnglish) {
                                "Your WESAL ID is not available yet. Finish setting up your profile first, then come back to share it."
                            } else {
                                "معرّف WESAL الخاص بك غير متاح بعد. أكمل إعداد ملفك الشخصي أولاً ثم ارجع لمشاركته."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = palette.textSecondary,
                            textAlign = TextAlign.Center
                        )
                    }
                }
            }

            if (primaryId.isNotBlank()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            clipboard.setText(AnnotatedString(primaryId))
                            Toast.makeText(context, "${strings.wesalNumericIdCopied} $primaryId", Toast.LENGTH_SHORT).show()
                        },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (strings.isEnglish) "Copy ID" else "نسخ المعرّف", color = palette.turquoise, fontWeight = FontWeight.Bold)
                    }

                    OutlinedButton(
                        onClick = {
                            clipboard.setText(AnnotatedString(com.wesal.messenger.core.util.Constants.APK_INVITE_URL))
                            Toast.makeText(
                                context,
                                if (strings.isEnglish) "Official link copied" else "تم نسخ رابط الدعوة",
                                Toast.LENGTH_SHORT
                            ).show()
                        },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.Link, contentDescription = null, tint = palette.emerald, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (strings.isEnglish) "Copy Link" else "نسخ الرابط", color = palette.emerald, fontWeight = FontWeight.Bold)
                    }
                }

                Button(
                    onClick = { WesalShareUtils.shareViaWhatsApp(context, shareMessage) },
                    modifier = Modifier.fillMaxWidth().height(50.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.emerald, contentColor = palette.onAccent)
                ) {
                    Icon(Icons.Default.Share, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(strings.inviteViaWhatsApp, fontWeight = FontWeight.Bold)
                }

                OutlinedButton(
                    onClick = { WesalShareUtils.shareGeneral(context, shareMessage) },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Icon(Icons.Default.Share, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(if (strings.isEnglish) "Share via Other Apps" else "مشاركة عبر تطبيقات أخرى", color = palette.turquoise)
                }
            }

            OutlinedButton(
                onClick = { showEnterInviteDialog = true },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp)
            ) {
                Icon(Icons.Default.QrCodeScanner, contentDescription = null, tint = palette.textPrimary, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(
                    if (strings.isEnglish) "Open Account ID or Link" else "فتح معرّف أو رابط حساب صديق",
                    color = palette.textPrimary
                )
            }

            // Scan a friend's QR (camera or gallery) — resolves through the same invite
            // landing path as a typed ID, which handles deleted/hidden/unavailable accounts.
            Button(
                onClick = { showQrScanner = true },
                modifier = Modifier.fillMaxWidth().height(50.dp),
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.turquoise, contentColor = palette.onAccent)
            ) {
                Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(
                    if (strings.isEnglish) "Scan a Friend's QR Code" else "مسح رمز QR لصديق",
                    fontWeight = FontWeight.Bold
                )
            }

            if (deepLink.isNotBlank()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            saveQrBitmapToGallery(context, deepLink)
                                .onSuccess {
                                    Toast.makeText(
                                        context,
                                        if (strings.isEnglish) "QR code saved to gallery ✓" else "تم حفظ رمز QR في المعرض ✓",
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                                .onFailure { err ->
                                    Toast.makeText(context, ErrorCopy.friendly(err, "Error"), Toast.LENGTH_SHORT).show()
                                }
                        },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.Download, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (strings.isEnglish) "Save QR" else "حفظ QR", color = palette.turquoise, fontWeight = FontWeight.Bold)
                    }

                    OutlinedButton(
                        onClick = {
                            shareQrBitmapViaFileProvider(context, deepLink, shareMessage)
                                .onFailure { err ->
                                    Toast.makeText(context, ErrorCopy.friendly(err, "Error"), Toast.LENGTH_SHORT).show()
                                }
                        },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.Share, contentDescription = null, tint = palette.emerald, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (strings.isEnglish) "Share QR" else "مشاركة QR", color = palette.emerald, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }

    if (showQrScanner) {
        WesalQrScannerDialog(
            onDismiss = { showQrScanner = false },
            onQrDetected = { raw ->
                showQrScanner = false
                // QR payload is "<base>/join?id=<numericId|publicId>" and contains ONLY the
                // public ID (no e-mail/phone/UID). Extract it exactly like the manual entry.
                val cleaned = raw.trim()
                    .substringAfter("id=", raw.trim())
                    .substringBefore("&")
                    .removePrefix("@")
                    .trim()
                if (cleaned.isNotBlank()) {
                    onOpenInviteId(cleaned)
                } else {
                    Toast.makeText(
                        context,
                        if (strings.isEnglish) "This QR code is not a WESAL account" else "رمز QR هذا ليس حساب WESAL",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        )
    }

    if (showEnterInviteDialog) {
        var rawTarget by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showEnterInviteDialog = false },
            containerColor = palette.surface,
            title = {
                Text(
                    if (strings.isEnglish) "Open WESAL Account" else "فتح حساب عبر المعرّف أو الرابط",
                    color = palette.textPrimary
                )
            },
            text = {
                OutlinedTextField(
                    value = rawTarget,
                    onValueChange = { rawTarget = it },
                    label = { Text(if (strings.isEnglish) "5-digit ID, @username or wesal:// link" else "أدخل المعرّف الرقمي أو @username أو الرابط") },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = palette.textPrimary,
                        unfocusedTextColor = palette.textPrimary,
                        focusedLabelColor = palette.turquoise,
                        unfocusedLabelColor = palette.textSecondary,
                        focusedBorderColor = palette.turquoise,
                        unfocusedBorderColor = palette.border,
                        cursorColor = palette.turquoise
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    enabled = rawTarget.trim().isNotBlank(),
                    onClick = {
                        val cleaned = rawTarget.trim()
                            .substringAfter("id=", rawTarget.trim())
                            .substringBefore("&")
                            .removePrefix("@")
                            .trim()
                        showEnterInviteDialog = false
                        if (cleaned.isNotBlank()) onOpenInviteId(cleaned)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.emerald, contentColor = palette.onAccent)
                ) { Text(strings.confirm) }
            },
            dismissButton = {
                TextButton(onClick = { showEnterInviteDialog = false }) { Text(strings.cancel) }
            }
        )
    }
}
