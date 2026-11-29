package com.wesal.messenger.chat

import android.app.Activity
import android.view.WindowManager
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.wesal.messenger.R
import com.wesal.messenger.aiassistant.AssistantConversationSummary
import com.wesal.messenger.core.theme.WesalColors
import com.wesal.messenger.core.util.DateTimeUtils
import com.wesal.messenger.core.util.LocalWesalStrings
import com.wesal.messenger.core.util.WesalFrameLibrary
import com.wesal.messenger.domain.model.ChatPreview
import com.wesal.messenger.presentation.components.MessageStatusTick
import com.wesal.messenger.stories.StarredMessagesDialog
import com.wesal.messenger.presentation.components.WesalAvatar
import com.wesal.messenger.presentation.components.WesalNameWithBadge
import com.wesal.messenger.presentation.components.WesalVerifiedBadge
import com.wesal.messenger.presentation.components.wesalFieldColors

@Composable
fun ChatsListScreen(
    onOpenChat: (String) -> Unit,
    onNewChat: () -> Unit,
    onOpenAssistant: () -> Unit = {},
    // Round 10 (item 1): real connectivity (MainViewModel/NetworkMonitor via
    // HomeScreen). The «غير متصل» line below may only render while the device
    // is actually offline — cache-served data on a healthy network is not
    // "offline", and the owner must never see the banner while online.
    isOnline: Boolean = true,
    viewModel: ChatsListViewModel = hiltViewModel()
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current
    val chats by viewModel.chats.collectAsStateWithLifecycle()
    val hasMoreChats by viewModel.hasMoreChats.collectAsStateWithLifecycle()
    val chatListState by viewModel.chatListState.collectAsStateWithLifecycle()
    val messageRequestChats by viewModel.messageRequestChats.collectAsStateWithLifecycle()
    val incomingContactRequests by viewModel.incomingContactRequests.collectAsStateWithLifecycle()
    val searchQuery by viewModel.searchQuery.collectAsStateWithLifecycle()
    val showHiddenChats by viewModel.showHiddenChats.collectAsStateWithLifecycle()
    val showArchivedOnly by viewModel.showArchivedOnly.collectAsStateWithLifecycle()
    val archivedCount by viewModel.archivedCount.collectAsStateWithLifecycle()
    val hiddenCount by viewModel.hiddenCount.collectAsStateWithLifecycle()
    val hiddenIds by viewModel.hiddenChatIds.collectAsStateWithLifecycle()
    val lockedIds by viewModel.lockedChatIds.collectAsStateWithLifecycle()
    val starredMessages by viewModel.starredMessages.collectAsStateWithLifecycle()
    val toastMsg by viewModel.toastMessage.collectAsStateWithLifecycle()
    // Round 10 (item 6): «مساعد وِصال» as a normal conversation row — present
    // once a conversation exists and not archived; behaves like a real row
    // (tap opens, long-press offers clear/archive). Not shown in hidden /
    // archived-only / search modes.
    val assistantSummary by viewModel.assistantSummary.collectAsStateWithLifecycle()
    var showAssistantMenu by remember { mutableStateOf(false) }
    var showAssistantClearConfirm by remember { mutableStateOf(false) }
    val assistantRowVisible = assistantSummary?.let { summary ->
        !summary.archived && !showHiddenChats && !showArchivedOnly && searchQuery.isBlank()
    } ?: false

    // Spec §8.3: while the hidden-chats list is unlocked and visible, FLAG_SECURE keeps it
    // out of Android Recents thumbnails and screenshots. Cleared as soon as the hidden
    // view closes or this screen leaves composition (normal list stays unprotected).
    // Round 27: through the ONE admin gate (applySecureFlag) — an
    // on-device admin sees the hidden list unsecured; the effect is
    // keyed on the verdict so an account switch re-applies live.
    val secureContext = LocalContext.current
    val secureActivity = remember(secureContext) { secureContext as? Activity }
    val isAdminOnDevice by viewModel.isAdminOnDevice.collectAsStateWithLifecycle()
    val secureHiddenList = com.wesal.messenger.core.util.ScreenshotProtectionPolicy
        .applySecureFlag(isAdminOnDevice, showHiddenChats)
    DisposableEffect(secureHiddenList, secureActivity) {
        if (secureHiddenList) {
            secureActivity?.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        onDispose {
            if (secureHiddenList) {
                secureActivity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
        }
    }

    var selectedChatForMenu by remember { mutableStateOf<ChatPreview?>(null) }
    var deleteConfirmChat by remember { mutableStateOf<ChatPreview?>(null) }
    var showSetupPasswordForChatId by remember { mutableStateOf<String?>(null) }
    var showRequestsDialog by remember { mutableStateOf(false) }
    var showStarredDialog by remember { mutableStateOf(false) }
    var pendingLockedChat by remember { mutableStateOf<ChatPreview?>(null) }
    var reportRequestTarget by remember { mutableStateOf<Pair<String, String?>?>(null) }

    LaunchedEffect(archivedCount, showArchivedOnly) {
        if (showArchivedOnly && archivedCount == 0) {
            viewModel.setShowArchivedOnly(false)
        }
    }

    val extraContactRequests = remember(incomingContactRequests, messageRequestChats) {
        val chatPeers = messageRequestChats.map { it.peerUid }.toSet()
        incomingContactRequests.filterNot { it.senderUid in chatPeers }
    }
    val totalRequestsCount = messageRequestChats.size + extraContactRequests.size

    val snackbarHostState = remember { SnackbarHostState() }
    LaunchedEffect(toastMsg) {
        toastMsg?.let {
            snackbarHostState.showSnackbar(it)
            viewModel.clearToast()
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.background)
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = viewModel::updateSearchQuery,
                    placeholder = {
                        Text(if (strings.isEnglish) "Search chats..." else "ابحث في المحادثات...")
                    },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = palette.textSecondary) },
                    trailingIcon = {
                        if (searchQuery.isNotBlank()) {
                            IconButton(onClick = { viewModel.updateSearchQuery("") }) {
                                Icon(Icons.Default.Close, contentDescription = strings.clear)
                            }
                        }
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(24.dp),
                    modifier = Modifier.weight(1f),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = palette.textPrimary,
                        unfocusedTextColor = palette.textPrimary,
                        focusedPlaceholderColor = palette.textMuted,
                        unfocusedPlaceholderColor = palette.textMuted,
                        focusedBorderColor = palette.turquoise,
                        unfocusedBorderColor = palette.border,
                        focusedContainerColor = palette.surface,
                        unfocusedContainerColor = palette.surface,
                        cursorColor = palette.turquoise
                    )
                )
                // Spec §9.6 (r17): star button on the chats bar — opens the
                // same Starred Messages dialog as the Updates tab (same
                // per-uid store). Always visible; the badge shows the count.
                if (starredMessages.isNotEmpty()) {
                    BadgedBox(badge = { Badge { Text("${starredMessages.size}") } }) {
                        IconButton(onClick = { showStarredDialog = true }) {
                            Icon(
                                Icons.Default.Star,
                                contentDescription = if (strings.isEnglish) "Starred" else "المميزة بنجمة",
                                tint = palette.turquoise
                            )
                        }
                    }
                } else {
                    IconButton(onClick = { showStarredDialog = true }) {
                        Icon(
                            Icons.Default.Star,
                            contentDescription = if (strings.isEnglish) "Starred" else "المميزة بنجمة",
                            tint = palette.textSecondary
                        )
                    }
                }
            }

            // Round 9 (owner spec): «مساعد وِصال» no longer sits as a pinned
            // row in this header — it is a floating button stacked above the
            // new-chat FAB in the corner of the root Box (see below), exactly
            // like WhatsApp's Meta AI button. Same always-visible behaviour:
            // it lives outside the filtered LazyColumn and every mode branch.
            if (showHiddenChats) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { viewModel.setShowingHiddenChats(false) }
                        .padding(horizontal = 20.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.LockOpen,
                            contentDescription = null,
                            tint = palette.emerald
                        )
                        Text(
                            text = if (strings.isEnglish) "Back to Main Chats (Lock Hidden)" else "العودة للمحادثات الرئيسية (إعادة القفل)",
                            style = MaterialTheme.typography.titleMedium,
                            color = palette.textPrimary
                        )
                    }
                    if (hiddenCount > 0) {
                        Text(text = hiddenCount.toString(), color = palette.emerald, fontWeight = FontWeight.Bold)
                    }
                }
                HorizontalDivider(color = palette.border, thickness = 0.5.dp)
            } else if (archivedCount > 0 || showArchivedOnly) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { viewModel.setShowArchivedOnly(!showArchivedOnly) }
                        .padding(horizontal = 20.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Icon(
                            imageVector = if (showArchivedOnly) Icons.Default.Unarchive else Icons.Default.Archive,
                            contentDescription = null,
                            tint = palette.turquoise
                        )
                        Text(
                            text = if (showArchivedOnly) {
                                if (strings.isEnglish) "Back to Main Chats" else "العودة للمحادثات الرئيسية"
                            } else {
                                if (strings.isEnglish) "Archived Chats" else "المؤرشفة"
                            },
                            style = MaterialTheme.typography.titleMedium,
                            color = palette.textPrimary,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    if (!showArchivedOnly && archivedCount > 0) {
                        Surface(
                            color = palette.turquoise.copy(alpha = 0.18f),
                            shape = CircleShape
                        ) {
                            Text(
                                text = archivedCount.toString(),
                                color = palette.turquoise,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp)
                            )
                        }
                    }
                }
                HorizontalDivider(color = palette.border, thickness = 0.5.dp)
            }

            if (totalRequestsCount > 0 && !showHiddenChats) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { showRequestsDialog = true }
                        .padding(horizontal = 20.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.MarkChatUnread,
                            contentDescription = null,
                            tint = palette.turquoise
                        )
                        Text(
                            text = if (strings.isEnglish) "Message Requests" else "طلبات المراسلة",
                            style = MaterialTheme.typography.titleMedium,
                            color = palette.textPrimary,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    Surface(
                        color = palette.turquoise.copy(alpha = 0.18f),
                        shape = CircleShape
                    ) {
                        Text(
                            text = totalRequestsCount.toString(),
                            color = palette.turquoise,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp)
                        )
                    }
                }
                HorizontalDivider(color = palette.border, thickness = 0.5.dp)
            }

            if (chats.isEmpty() && !assistantRowVisible) {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center
                ) {
                    // Spec §13.3: on listener error show the reason + retry
                    // instead of a misleading "no chats" empty state.
                    // Round 13 (Addendum G): LOADING no longer takes over
                    // the screen — the old full-screen «جاري تحميل
                    // المحادثات…» spinner WAS the cold-start hang the owner
                    // kept hitting whenever the first server snapshot was
                    // slow (fresh install / exhausted quota): Home now
                    // renders its normal empty state immediately and the
                    // sync shows only as a thin progress line at the top;
                    // the list fills in by itself when the snapshot lands.
                    val syncStatus = chatListState.status
                    if (!showHiddenChats &&
                        syncStatus == com.wesal.messenger.domain.model.ChatListSyncStatus.LOADING
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(24.dp),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            LinearProgressIndicator(
                                color = palette.turquoise,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Spacer(modifier = Modifier.height(48.dp))
                            Icon(
                                imageVector = Icons.Default.ChatBubbleOutline,
                                contentDescription = null,
                                tint = palette.turquoise.copy(alpha = 0.6f),
                                modifier = Modifier.size(56.dp)
                            )
                            Spacer(modifier = Modifier.height(10.dp))
                            Text(
                                text = if (strings.isEnglish) "No chats yet" else "لا توجد محادثات حتى الآن",
                                style = MaterialTheme.typography.titleMedium,
                                color = palette.textPrimary
                            )
                            Text(
                                text = if (strings.isEnglish) "Loading chats…" else "جاري تحميل المحادثات…",
                                style = MaterialTheme.typography.bodyMedium,
                                color = palette.textSecondary
                            )
                        }
                    } else if (!showHiddenChats &&
                        syncStatus == com.wesal.messenger.domain.model.ChatListSyncStatus.ERROR
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.padding(24.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.CloudOff,
                                contentDescription = null,
                                tint = palette.turquoise.copy(alpha = 0.6f),
                                modifier = Modifier.size(56.dp)
                            )
                            Text(
                                text = if (strings.isEnglish) {
                                    "Couldn't load chats"
                                } else {
                                    "تعذّر تحميل المحادثات"
                                },
                                style = MaterialTheme.typography.titleMedium,
                                color = palette.textPrimary
                            )
                            chatListState.errorMessage?.let { reason ->
                                Text(
                                    text = reason,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = palette.textSecondary
                                )
                            }
                            Button(
                                onClick = { viewModel.retryChats() },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = palette.turquoise,
                                    contentColor = Color.White
                                )
                            ) {
                                Text(if (strings.isEnglish) "Retry" else "إعادة المحاولة")
                            }
                        }
                    } else {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.padding(24.dp)
                    ) {
                        Icon(
                            imageVector = if (showHiddenChats) Icons.Default.Lock else Icons.Default.ChatBubbleOutline,
                            contentDescription = null,
                            tint = palette.turquoise.copy(alpha = 0.6f),
                            modifier = Modifier.size(56.dp)
                        )
                        Text(
                            text = if (showHiddenChats) {
                                if (strings.isEnglish) "No hidden chats" else "لا توجد محادثات مخفية"
                            } else {
                                if (strings.isEnglish) "No chats yet" else "لا توجد محادثات حتى الآن"
                            },
                            style = MaterialTheme.typography.titleMedium,
                            color = palette.textPrimary
                        )
                        Text(
                            text = if (showHiddenChats) {
                                if (strings.isEnglish) {
                                    "Long press any chat to hide it with your password"
                                } else {
                                    "اضغط مطولاً على أي محادثة لنقلها إلى المحادثات المخفية"
                                }
                            } else if (strings.isEnglish) {
                                "Tap + to start a chat via @Wesal ID or WESAL ID"
                            } else {
                                "اضغط على زر + لبدء محادثة جديدة عبر معرف وصال الدقيق"
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = palette.textSecondary
                        )
                    }
                    }
                }
            } else {
                // Spec §13.3: label cache-served data as cached, not live —
                // but ONLY while genuinely offline (round 10, item 1): the
                // label says «غير متصل», so rendering it on a healthy network
                // (transient initial cache snapshot) is a false statement.
                if (chatListState.fromCache && !isOnline) {
                    Text(
                        text = if (strings.isEnglish) "Offline — showing saved chats" else "غير متصل — يتم عرض المحادثات المحفوظة",
                        style = MaterialTheme.typography.labelSmall,
                        color = palette.textMuted,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                    )
                }
                LazyColumn(modifier = Modifier.fillMaxSize()) {
                    // Round 10 (item 6): the assistant conversation row sits
                    // at the top of the normal list like any conversation —
                    // it is NOT the old pinned/static row: it exists only
                    // when a conversation exists, carries the last-message
                    // preview + time, and archives/clears from its menu.
                    if (assistantRowVisible) {
                        item(key = "assistant_conversation_row") {
                            AssistantChatRow(
                                summary = assistantSummary!!,
                                onClick = { onOpenAssistant() },
                                onLongClick = { showAssistantMenu = true }
                            )
                        }
                    }
                    items(chats, key = { it.chatId }) { chat ->
                        val isLocked = chat.chatId in lockedIds
                        ChatRowItem(
                            chat = chat,
                            myUid = viewModel.currentUid,
                            isLocked = isLocked,
                            onClick = {
                                if (isLocked) {
                                    pendingLockedChat = chat
                                } else {
                                    onOpenChat(chat.chatId)
                                }
                            },
                            onLongClick = { selectedChatForMenu = chat }
                        )
                    }

                    // Spec §13.3: the chats listener is paged (100 at a time) —
                    // offer the next page while the repository's page state says
                    // more exist (review MINOR-4: not keyed off the filtered
                    // list size, which shrinks/grows with the search query).
                    if (hasMoreChats) {
                        item(key = "chats_load_more") {
                            TextButton(
                                onClick = { viewModel.loadMoreChats() },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = if (strings.isEnglish) "Load more chats" else "تحميل المزيد من المحادثات",
                                    color = palette.turquoise
                                )
                            }
                        }
                    }
                }
            }
        }

        // Round 9 (owner spec, WhatsApp Meta AI placement): the assistant is a
        // circular floating button stacked directly ABOVE the new-chat FAB in
        // the same corner (BottomEnd = bottom-left in this RTL layout), with
        // the standard 16.dp FAB-stack gap. It is a sibling of the content
        // Column inside the root Box, so — exactly like the old pinned row —
        // it shows with zero chats, during search, and in every list mode.
        Column(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(48.dp)
                    .clip(CircleShape)
                    .background(palette.surface)
                    .clickable { onOpenAssistant() }
            ) {
                // Icon: R.mipmap.ic_launcher_foreground, NOT ic_launcher —
                // ic_launcher resolves to the <adaptive-icon> XML in
                // mipmap-anydpi-v26 (minSdk 26, so always), and
                // painterResource() throws IllegalArgumentException for
                // adaptive icons at composition time (the r8 launch crash).
                // The foreground asset is the full icon artwork as a raster
                // PNG in every density bucket, so it loads safely.
                Image(
                    painter = painterResource(id = R.mipmap.ic_launcher_foreground),
                    contentDescription = if (strings.isEnglish) "Wesal Assistant" else "مساعد وِصال",
                    modifier = Modifier
                        .fillMaxSize()
                        .clip(CircleShape)
                )
                WesalVerifiedBadge(
                    size = 16.dp,
                    modifier = Modifier.align(Alignment.BottomEnd)
                )
            }

            FloatingActionButton(
                onClick = onNewChat,
                containerColor = palette.emerald,
                contentColor = palette.onPrimary
            ) {
                Icon(Icons.Default.AddComment, contentDescription = strings.newMessage)
            }
        }

        SnackbarHost(
            hostState = snackbarHostState,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                // Round 9: raised from 84.dp so the snackbar clears the taller
                // FAB stack (16 padding + 56 FAB + 16 gap + 48 assistant).
                .padding(bottom = 144.dp)
        )
    }

    // Round 10 (item 6): assistant row long-press menu — «مسح المحادثة»
    // (same wipe as the assistant screen, with its own confirmation) and
    // «أرشفة» (hides the row until the next exchange or an explicit open).
    if (showAssistantMenu) {
        AlertDialog(
            onDismissRequest = { showAssistantMenu = false },
            containerColor = palette.surface,
            title = {
                WesalNameWithBadge(
                    name = if (strings.isEnglish) "Wesal Assistant" else "مساعد وِصال",
                    isVerified = true
                )
            },
            text = {
                Column {
                    val menuItemColors = ListItemDefaults.colors(
                        containerColor = palette.surface,
                        headlineColor = palette.textPrimary,
                        supportingColor = palette.textSecondary
                    )
                    ListItem(
                        headlineContent = {
                            Text(if (strings.isEnglish) "Archive" else "أرشفة")
                        },
                        leadingContent = {
                            Icon(Icons.Default.Archive, contentDescription = null, tint = palette.turquoise)
                        },
                        colors = menuItemColors,
                        modifier = Modifier.clickable {
                            viewModel.archiveAssistantConversation()
                            showAssistantMenu = false
                        }
                    )
                    ListItem(
                        headlineContent = {
                            Text(
                                if (strings.isEnglish) "Clear conversation" else "مسح المحادثة",
                                color = palette.error
                            )
                        },
                        leadingContent = {
                            Icon(Icons.Default.Delete, contentDescription = null, tint = palette.error)
                        },
                        colors = menuItemColors,
                        modifier = Modifier.clickable {
                            showAssistantMenu = false
                            showAssistantClearConfirm = true
                        }
                    )
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { showAssistantMenu = false }) {
                    Text(strings.cancel)
                }
            }
        )
    }

    if (showAssistantClearConfirm) {
        AlertDialog(
            onDismissRequest = { showAssistantClearConfirm = false },
            containerColor = palette.surface,
            title = {
                Text(
                    text = if (strings.isEnglish) "Clear conversation?" else "مسح المحادثة؟",
                    color = palette.textPrimary,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Text(
                    text = if (strings.isEnglish) {
                        "All your messages with the assistant will be deleted."
                    } else {
                        "سيتم حذف كل الرسائل مع المساعد."
                    },
                    color = palette.textSecondary
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.clearAssistantConversation()
                    showAssistantClearConfirm = false
                }) {
                    Text(
                        if (strings.isEnglish) "Clear" else "مسح",
                        color = palette.error,
                        fontWeight = FontWeight.Bold
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { showAssistantClearConfirm = false }) {
                    Text(strings.cancel, color = palette.textSecondary)
                }
            }
        )
    }

    selectedChatForMenu?.let { chat ->
        val isCurrentlyHidden = chat.chatId in hiddenIds
        AlertDialog(
            onDismissRequest = { selectedChatForMenu = null },
            containerColor = palette.surface,
            title = {
                WesalNameWithBadge(
                    name = chat.title,
                    isVerified = chat.peerVerified && (!chat.isGroup || chat.isOfficialWesalChat),
                    verificationType = chat.peerVerificationType.ifBlank { "BLUE" },
                    neonColor = if (!chat.isGroup && !chat.isOfficialWesalChat) chat.peerNeonColor else "",
                    neonGlowIntensity = chat.peerNeonGlowIntensity,
                    neonEnabled = !chat.isGroup && !chat.isOfficialWesalChat && chat.peerNeonEnabled,
                    verificationGlowColor = if (chat.isOfficialWesalChat) "" else chat.peerVerificationGlowColor,
                    verificationGlowEnabled = chat.peerVerificationGlowEnabled,
                    verificationGlowIntensity = chat.peerVerificationGlowIntensity,
                    iconUrl = if (!chat.isGroup && !chat.isOfficialWesalChat) chat.peerIconUrl else ""
                )
            },
            text = {
                Column {
                    val menuItemColors = ListItemDefaults.colors(
                        containerColor = palette.surface,
                        headlineColor = palette.textPrimary,
                        supportingColor = palette.textSecondary
                    )
                    ListItem(
                        headlineContent = {
                            Text(
                                if (chat.isPinned) {
                                    if (strings.isEnglish) "Unpin" else "إلغاء التثبيت"
                                } else {
                                    if (strings.isEnglish) "Pin Chat" else "تثبيت المحادثة"
                                }
                            )
                        },
                        leadingContent = { Icon(Icons.Default.PushPin, contentDescription = null, tint = palette.turquoise) },
                        colors = menuItemColors,
                        modifier = Modifier.clickable {
                            viewModel.togglePin(chat)
                            selectedChatForMenu = null
                        }
                    )
                    ListItem(
                        headlineContent = {
                            Text(
                                if (chat.isArchived) {
                                    if (strings.isEnglish) "Unarchive Chat" else "إلغاء الأرشفة"
                                } else {
                                    if (strings.isEnglish) "Archive Chat" else "أرشفة المحادثة"
                                }
                            )
                        },
                        leadingContent = {
                            Icon(
                                if (chat.isArchived) Icons.Default.Unarchive else Icons.Default.Archive,
                                contentDescription = null,
                                tint = palette.turquoise
                            )
                        },
                        colors = menuItemColors,
                        modifier = Modifier.clickable {
                            viewModel.toggleArchive(chat)
                            selectedChatForMenu = null
                        }
                    )
                    if (!chat.isOfficialWesalChat) {
                        ListItem(
                            headlineContent = {
                                Text(
                                    if (isCurrentlyHidden) {
                                        if (strings.isEnglish) "Unhide Chat" else "إلغاء الإخفاء وإظهار المحادثة"
                                    } else {
                                        if (strings.isEnglish) "Hide Chat" else "إخفاء المحادثة برمز حماية"
                                    }
                                )
                            },
                            leadingContent = {
                                Icon(
                                    if (isCurrentlyHidden) Icons.Default.LockOpen else Icons.Default.VisibilityOff,
                                    contentDescription = null,
                                    tint = palette.emerald
                                )
                            },
                            colors = menuItemColors,
                            modifier = Modifier.clickable {
                                selectedChatForMenu = null
                                if (isCurrentlyHidden) {
                                    viewModel.hideOrUnhideChat(chat, hide = false)
                                } else if (viewModel.hasHiddenPassword()) {
                                    viewModel.hideOrUnhideChat(chat, hide = true)
                                } else {
                                    showSetupPasswordForChatId = chat.chatId
                                }
                            }
                        )
                        val isCurrentlyLocked = chat.chatId in lockedIds
                        ListItem(
                            headlineContent = {
                                Text(
                                    if (isCurrentlyLocked) {
                                        if (strings.isEnglish) "Unlock Chat" else "إلغاء قفل المحادثة"
                                    } else {
                                        if (strings.isEnglish) "Lock Chat" else "قفل المحادثة برمز حماية"
                                    }
                                )
                            },
                            leadingContent = {
                                Icon(
                                    if (isCurrentlyLocked) Icons.Default.LockOpen else Icons.Default.EnhancedEncryption,
                                    contentDescription = null,
                                    tint = palette.turquoise
                                )
                            },
                            colors = menuItemColors,
                            modifier = Modifier.clickable {
                                viewModel.toggleLockChat(chat, !isCurrentlyLocked)
                                selectedChatForMenu = null
                            }
                        )
                    }
                    ListItem(
                        headlineContent = {
                            Text(
                                if (chat.isMuted) {
                                    if (strings.isEnglish) "Unmute" else "إلغاء الكتم"
                                } else {
                                    if (strings.isEnglish) "Mute Notifications" else "كتم الإشعارات"
                                }
                            )
                        },
                        leadingContent = { Icon(Icons.Default.NotificationsOff, contentDescription = null, tint = palette.textSecondary) },
                        colors = menuItemColors,
                        modifier = Modifier.clickable {
                            viewModel.toggleMute(chat)
                            selectedChatForMenu = null
                        }
                    )
                    ListItem(
                        headlineContent = {
                            Text(if (strings.isEnglish) "Delete Chat" else "حذف المحادثة", color = palette.error)
                        },
                        leadingContent = { Icon(Icons.Default.Delete, contentDescription = null, tint = palette.error) },
                        colors = menuItemColors,
                        modifier = Modifier.clickable {
                            deleteConfirmChat = chat
                            selectedChatForMenu = null
                        }
                    )
                    if (!chat.isGroup && !chat.isOfficialWesalChat && chat.peerUid.isNotBlank()) {
                        // AUDIT SEC-A fix (A2): Block was missing from the row menu.
                        ListItem(
                            headlineContent = {
                                Text(if (strings.isEnglish) "Block User" else "حظر المستخدم", color = palette.error)
                            },
                            leadingContent = { Icon(Icons.Default.Block, contentDescription = null, tint = palette.error) },
                            colors = menuItemColors,
                            modifier = Modifier.clickable {
                                viewModel.blockChatPeer(chat)
                                selectedChatForMenu = null
                            }
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { selectedChatForMenu = null }) { Text(strings.close) }
            }
        )
    }

    deleteConfirmChat?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteConfirmChat = null },
            containerColor = palette.surface,
            title = {
                Text(
                    text = if (strings.isEnglish) "Delete Chat" else "حذف المحادثة",
                    color = palette.error,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = if (strings.isEnglish) {
                            "Choose how to delete this conversation:"
                        } else {
                            "اختر طريقة الحذف المناسبة:"
                        },
                        color = palette.textPrimary
                    )
                    if (!target.isGroup && !target.isOfficialWesalChat) {
                        Text(
                            text = if (strings.isEnglish) {
                                "Note: Deleting for both sides erases messages from WESAL servers for both participants, though pre-downloaded copies on the other device cannot be pulled back."
                            } else {
                                "تنبيه: الحذف لدى الطرفين يمسح الرسائل من الخادم لكلاكما، لكن أي نسخ قام الطرف الآخر بحفظها مسبقاً أو تصويرها لا يمكن سحبها من جهازه."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = palette.textSecondary
                        )
                    }
                }
            },
            confirmButton = {
                Column(
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    horizontalAlignment = Alignment.End
                ) {
                    if (!target.isGroup && !target.isOfficialWesalChat) {
                        Button(
                            onClick = {
                                viewModel.deleteChat(target, forEveryone = true)
                                deleteConfirmChat = null
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.error)
                        ) {
                            Text(if (strings.isEnglish) "Delete for Both" else "حذف المحادثة لدى الطرفين")
                        }
                    }
                    TextButton(
                        onClick = {
                            viewModel.deleteChat(target, forEveryone = false)
                            deleteConfirmChat = null
                        }
                    ) {
                        Text(
                            if (strings.isEnglish) "Delete for Me Only" else "حذف لدي فقط",
                            color = palette.textPrimary
                        )
                    }
                    TextButton(onClick = { deleteConfirmChat = null }) {
                        Text(strings.cancel, color = palette.textSecondary)
                    }
                }
            }
        )
    }

    // Spec §8.2: the unlock AlertDialog and its recovery dialog were removed from
    // this screen. Hidden chats now unlock ONLY when the password is typed into
    // the search box above (ChatsListViewModel.updateSearchQuery verifies it);
    // password recovery/reset lives in Settings. The dialog below is unrelated:
    // it SETS a first password when the user hides a chat without having one.

    showSetupPasswordForChatId?.let { pendingChatId ->
        var pass by remember { mutableStateOf("") }
        var confirmPass by remember { mutableStateOf("") }
        var passVisible by remember { mutableStateOf(false) }
        var question by remember { mutableStateOf("") }
        var answer by remember { mutableStateOf("") }
        var errMsg by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { showSetupPasswordForChatId = null },
            containerColor = palette.surface,
            title = {
                Text(
                    if (strings.isEnglish) "Set Hidden Chats Password" else "تعيين كلمة مرور للمحادثات المخفية",
                    color = palette.textPrimary,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        colors = wesalFieldColors(),
                        value = pass,
                        onValueChange = { pass = it; errMsg = null },
                        label = { Text(if (strings.isEnglish) "Password (4+ chars)" else "كلمة المرور (4 أحرف فأكثر)") },
                        visualTransformation = if (passVisible) VisualTransformation.None else PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        trailingIcon = {
                            IconButton(onClick = { passVisible = !passVisible }) {
                                Icon(
                                    if (passVisible) Icons.Default.VisibilityOff else Icons.Default.Visibility,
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
                        value = confirmPass,
                        onValueChange = { confirmPass = it; errMsg = null },
                        label = { Text(if (strings.isEnglish) "Confirm password" else "تأكيد كلمة المرور") },
                        visualTransformation = if (passVisible) VisualTransformation.None else PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        colors = wesalFieldColors(),
                        value = question,
                        onValueChange = { question = it },
                        label = { Text(if (strings.isEnglish) "Recovery question (optional)" else "سؤال استعادة (اختياري)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        colors = wesalFieldColors(),
                        value = answer,
                        onValueChange = { answer = it },
                        label = { Text(if (strings.isEnglish) "Recovery answer" else "إجابة الاستعادة") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    errMsg?.let { Text(it, color = palette.error, style = MaterialTheme.typography.bodySmall) }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        when {
                            pass.trim().length < 4 -> errMsg = "كلمة المرور يجب أن لا تقل عن 4 أحرف"
                            pass.trim() != confirmPass.trim() -> errMsg = "كلمتا المرور غير متطابقتين"
                            else -> {
                                viewModel.setupOrResetHiddenPassword(pass, question, answer, pendingChatId)
                                showSetupPasswordForChatId = null
                            }
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.emerald, contentColor = palette.onPrimary)
                ) {
                    Text(if (strings.isEnglish) "Save & Hide" else "حفظ وإخفاء")
                }
            },
            dismissButton = {
                TextButton(onClick = { showSetupPasswordForChatId = null }) { Text(strings.cancel) }
            }
        )
    }

    // Spec §9.6 (r17): the chats-bar star button opens the same Starred
    // Messages dialog as the Updates tab.
    if (showStarredDialog) {
        StarredMessagesDialog(
            entries = starredMessages,
            onDismiss = { showStarredDialog = false },
            onOpenChat = { chatId ->
                showStarredDialog = false
                if (chatId.isNotBlank()) onOpenChat(chatId)
            },
            onRemoveStar = { rawKey -> viewModel.removeStarredEntry(rawKey) }
        )
    }

    if (showRequestsDialog) {
        var filterMode by remember { mutableStateOf("ALL") } // ALL, PENDING, HELD
        val filteredReqChats = remember(messageRequestChats, filterMode) {
            when (filterMode) {
                "PENDING" -> messageRequestChats.filter { it.requestStatus != "HELD" }
                "HELD" -> messageRequestChats.filter { it.requestStatus == "HELD" }
                else -> messageRequestChats
            }
        }
        val filteredContactReqs = remember(extraContactRequests, filterMode) {
            when (filterMode) {
                "PENDING" -> extraContactRequests.filter { it.status.raw == "PENDING" }
                "HELD" -> extraContactRequests.filter { it.status.raw == "HELD" }
                else -> extraContactRequests
            }
        }
        AlertDialog(
            onDismissRequest = { showRequestsDialog = false },
            containerColor = palette.surface,
            title = {
                Text(
                    if (strings.isEnglish) "Message Requests ($totalRequestsCount)" else "طلبات المراسلة ($totalRequestsCount)",
                    color = palette.textPrimary,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(
                            "ALL" to (if (strings.isEnglish) "All" else "الكل"),
                            "PENDING" to (if (strings.isEnglish) "New" else "جديد"),
                            "HELD" to (if (strings.isEnglish) "Held" else "معلّق")
                        ).forEach { (key, label) ->
                            FilterChip(
                                selected = filterMode == key,
                                onClick = { filterMode = key },
                                label = { Text(label, maxLines = 1) }
                            )
                        }
                    }
                    if (filteredReqChats.isEmpty() && filteredContactReqs.isEmpty()) {
                        Text(
                            if (strings.isEnglish) "No requests in this filter." else "لا توجد طلبات في هذا التصنيف.",
                            color = palette.textSecondary,
                            modifier = Modifier.padding(vertical = 12.dp)
                        )
                    } else {
                        LazyColumn(
                            modifier = Modifier.heightIn(max = 360.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            items(filteredReqChats, key = { "req_chat_${it.chatId}" }) { reqChat ->
                                Surface(
                                    color = palette.surfaceElevated,
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            modifier = Modifier.clickable {
                                                showRequestsDialog = false
                                                onOpenChat(reqChat.chatId)
                                            }
                                        ) {
                                            WesalAvatar(
                                                imageUrl = reqChat.avatarUrl,
                                                name = reqChat.title,
                                                size = 40.dp,
                                                frameId = if (!reqChat.isGroup && !reqChat.isOfficialWesalChat) reqChat.peerFrameId else "",
                                                glowBlend = if (!reqChat.isGroup && !reqChat.isOfficialWesalChat) reqChat.peerGlowBlend else "",
                                                frameExpiresAt = reqChat.peerFrameExpiresAt,
                                                isCutout = !reqChat.isGroup && !reqChat.isOfficialWesalChat && reqChat.peerPhotoRemovedBg,
                                                isUserFramed = !reqChat.isGroup && !reqChat.isOfficialWesalChat && reqChat.peerPhotoUserFramed,
                                                iconUrl = if (!reqChat.isGroup && !reqChat.isOfficialWesalChat) reqChat.peerIconUrl else "",
                                                neonColor = if (!reqChat.isGroup && !reqChat.isOfficialWesalChat && reqChat.peerNeonEnabled) reqChat.peerNeonColor else "",
                                                neonGlowIntensity = reqChat.peerNeonGlowIntensity,
                                                fitInsideBounds = true
                                            )
                                            Column(modifier = Modifier.weight(1f)) {
                                                WesalNameWithBadge(
                                                    name = reqChat.title,
                                                    isVerified = reqChat.peerVerified,
                                                    verificationType = reqChat.peerVerificationType,
                                                    verificationGlowColor = reqChat.peerVerificationGlowColor,
                                                    verificationGlowEnabled = reqChat.peerVerificationGlowEnabled,
                                                    verificationGlowIntensity = reqChat.peerVerificationGlowIntensity,
                                                    neonColor = if (!reqChat.isGroup && !reqChat.isOfficialWesalChat) reqChat.peerNeonColor else "",
                                                    neonGlowIntensity = reqChat.peerNeonGlowIntensity,
                                                    neonEnabled = !reqChat.isGroup && !reqChat.isOfficialWesalChat && reqChat.peerNeonEnabled,
                                                    fontWeight = FontWeight.Bold,
                                                    iconUrl = if (!reqChat.isGroup && !reqChat.isOfficialWesalChat) reqChat.peerIconUrl else ""
                                                )
                                                Text(
                                                    text = reqChat.lastMessagePreview.ifBlank { if (strings.isEnglish) "Message request" else "طلب مراسلة" },
                                                    color = palette.textSecondary,
                                                    style = MaterialTheme.typography.bodySmall,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                            if (reqChat.requestStatus == "HELD") {
                                                Text(
                                                    if (strings.isEnglish) "Held" else "معلّق",
                                                    color = palette.warning,
                                                    style = MaterialTheme.typography.labelSmall,
                                                    fontWeight = FontWeight.Bold
                                                )
                                            }
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Button(
                                                onClick = {
                                                    // AUDIT SEC-A fix (A11): Accept must OPEN the chat,
                                                    // not only flip the status behind the dialog.
                                                    viewModel.decideMessageRequest(reqChat.chatId, reqChat.peerUid, "ACCEPTED")
                                                    showRequestsDialog = false
                                                    onOpenChat(reqChat.chatId)
                                                },
                                                colors = ButtonDefaults.buttonColors(containerColor = palette.emerald, contentColor = palette.onPrimary),
                                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                                modifier = Modifier.weight(1f)
                                            ) { Text(if (strings.isEnglish) "Accept" else "قبول", maxLines = 1) }
                                            OutlinedButton(
                                                onClick = { viewModel.decideMessageRequest(reqChat.chatId, reqChat.peerUid, "HELD") },
                                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                                modifier = Modifier.weight(1f)
                                            ) { Text(if (strings.isEnglish) "Hold" else "تعليق", color = palette.warning, maxLines = 1) }
                                            OutlinedButton(
                                                onClick = { viewModel.decideMessageRequest(reqChat.chatId, reqChat.peerUid, "REJECTED") },
                                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                                modifier = Modifier.weight(1f)
                                            ) { Text(if (strings.isEnglish) "Reject" else "رفض", color = palette.error, maxLines = 1) }
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            TextButton(
                                                onClick = { viewModel.blockAndRejectRequest(reqChat.chatId, reqChat.peerUid, null) }
                                            ) { Text(if (strings.isEnglish) "Block" else "حظر", color = palette.error) }
                                            TextButton(
                                                onClick = { reportRequestTarget = reqChat.peerUid to reqChat.chatId }
                                            ) { Text(if (strings.isEnglish) "Report" else "إبلاغ", color = palette.warning) }
                                        }
                                    }
                                }
                            }
                            items(filteredContactReqs, key = { "req_c_${it.requestId}" }) { cReq ->
                                Surface(
                                    color = palette.surfaceElevated,
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            WesalAvatar(
                                                imageUrl = cReq.senderAvatarUrl,
                                                name = cReq.senderName,
                                                size = 40.dp,
                                                iconUrl = WesalFrameLibrary.resolveIconUrl(cReq.senderIconId, cReq.senderIconUrl),
                                                neonColor = if (cReq.senderNeonEnabled) cReq.senderNeonColor else "",
                                                neonGlowIntensity = cReq.senderNeonGlowIntensity,
                                                fitInsideBounds = true
                                            )
                                            Column(modifier = Modifier.weight(1f)) {
                                                WesalNameWithBadge(
                                                    name = cReq.senderName.ifBlank { "@${cReq.senderPublicId}" },
                                                    isVerified = cReq.senderVerified,
                                                    verificationType = cReq.senderVerificationType,
                                                    neonColor = cReq.senderNeonColor,
                                                    neonGlowIntensity = cReq.senderNeonGlowIntensity,
                                                    neonEnabled = cReq.senderNeonEnabled,
                                                    fontWeight = FontWeight.Bold,
                                                    iconUrl = WesalFrameLibrary.resolveIconUrl(cReq.senderIconId, cReq.senderIconUrl)
                                                )
                                                if (cReq.senderPublicId.isNotBlank()) {
                                                    Text("@${cReq.senderPublicId}", color = palette.textSecondary, style = MaterialTheme.typography.labelSmall)
                                                }
                                            }
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Button(
                                                onClick = {
                                                    // AUDIT SEC-A fix (A11): Accept flips the request AND
                                                    // opens the (newly permitted) chat.
                                                    showRequestsDialog = false
                                                    viewModel.acceptContactRequestAndOpenChat(cReq.requestId, cReq.senderUid, onOpenChat)
                                                },
                                                colors = ButtonDefaults.buttonColors(containerColor = palette.emerald, contentColor = palette.onPrimary),
                                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                                modifier = Modifier.weight(1f)
                                            ) { Text(if (strings.isEnglish) "Accept" else "قبول", maxLines = 1) }
                                            OutlinedButton(
                                                onClick = { viewModel.holdContactRequest(cReq.requestId, cReq.senderUid) },
                                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                                modifier = Modifier.weight(1f)
                                            ) { Text(if (strings.isEnglish) "Hold" else "تعليق", color = palette.warning, maxLines = 1) }
                                            OutlinedButton(
                                                onClick = { viewModel.rejectContactRequest(cReq.requestId, cReq.senderUid) },
                                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                                modifier = Modifier.weight(1f)
                                            ) { Text(if (strings.isEnglish) "Reject" else "رفض", color = palette.error, maxLines = 1) }
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            TextButton(
                                                onClick = { viewModel.blockAndRejectRequest(null, cReq.senderUid, cReq.requestId) }
                                            ) { Text(if (strings.isEnglish) "Block" else "حظر", color = palette.error) }
                                            TextButton(
                                                onClick = { reportRequestTarget = cReq.senderUid to null }
                                            ) { Text(if (strings.isEnglish) "Report" else "إبلاغ", color = palette.warning) }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showRequestsDialog = false }) { Text(strings.close) }
            }
        )
    }

    reportRequestTarget?.let { (peerUid, reqChatId) ->
        var reason by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { reportRequestTarget = null },
            containerColor = palette.surface,
            title = { Text(if (strings.isEnglish) "Report Request" else "إبلاغ عن طلب مراسلة", color = palette.warning) },
            text = {
                OutlinedTextField(
                    colors = wesalFieldColors(),
                    value = reason,
                    onValueChange = { reason = it },
                    label = { Text(if (strings.isEnglish) "Reason" else "سبب البلاغ") },
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        viewModel.reportRequestSender(peerUid, reqChatId, reason)
                        reportRequestTarget = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.warning, contentColor = palette.onPrimary)
                ) { Text(strings.send) }
            },
            dismissButton = {
                TextButton(onClick = { reportRequestTarget = null }) { Text(strings.cancel) }
            }
        )
    }

    pendingLockedChat?.let { target ->
        var pinInput by remember { mutableStateOf("") }
        var pinErr by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { pendingLockedChat = null },
            containerColor = palette.surface,
            title = {
                Text(
                    if (strings.isEnglish) "Locked Chat" else "محادثة مقفلة",
                    color = palette.textPrimary,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (viewModel.hasAnyPinConfigured()) {
                        OutlinedTextField(
                            colors = wesalFieldColors(),
                            value = pinInput,
                            onValueChange = { pinInput = it; pinErr = null },
                            label = { Text(if (strings.isEnglish) "Enter PIN / Password" else "أدخل رمز الحماية") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        pinErr?.let { Text(it, color = palette.error, style = MaterialTheme.typography.bodySmall) }
                    } else {
                        Text(
                            if (strings.isEnglish) "Open this locked chat?" else "تأكيد فتح هذه المحادثة المقفلة؟",
                            color = palette.textSecondary
                        )
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (!viewModel.hasAnyPinConfigured() || viewModel.verifyTwoFactorOrHiddenPin(pinInput)) {
                            val id = target.chatId
                            pendingLockedChat = null
                            onOpenChat(id)
                        } else {
                            pinErr = if (strings.isEnglish) "Incorrect PIN" else "رمز الحماية غير صحيح"
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.emerald, contentColor = palette.onPrimary)
                ) { Text(if (strings.isEnglish) "Open" else "فتح") }
            },
            dismissButton = {
                TextButton(onClick = { pendingLockedChat = null }) { Text(strings.cancel) }
            }
        )
    }
}

/**
 * Round 10 (item 6): «مساعد وِصال» as a normal conversation row — same
 * geometry as [ChatRowItem] (54dp avatar, name + time line, preview line),
 * with the app-icon avatar and verified badge. Tap opens the assistant;
 * long-press opens its menu (clear / archive).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun AssistantChatRow(
    summary: AssistantConversationSummary,
    onClick: () -> Unit,
    onLongClick: () -> Unit
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(modifier = Modifier.size(54.dp)) {
            Image(
                // ic_launcher_foreground PNG — never ic_launcher (adaptive
                // XML crashes painterResource, the r8 lesson).
                painter = painterResource(id = R.mipmap.ic_launcher_foreground),
                contentDescription = null,
                modifier = Modifier
                    .fillMaxSize()
                    .clip(CircleShape)
            )
            WesalVerifiedBadge(
                size = 18.dp,
                modifier = Modifier.align(Alignment.BottomEnd)
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                WesalNameWithBadge(
                    name = if (strings.isEnglish) "Wesal Assistant" else "مساعد وِصال",
                    isVerified = true,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f, fill = false)
                )
                if (summary.lastAtMs > 0L) {
                    Text(
                        text = DateTimeUtils.formatChatListTime(summary.lastAtMs),
                        style = MaterialTheme.typography.labelSmall,
                        color = palette.textSecondary
                    )
                }
            }
            Text(
                text = summary.previewText.ifBlank {
                    if (strings.isEnglish) "Tap to continue" else "اضغط للمتابعة"
                },
                style = MaterialTheme.typography.bodyMedium,
                color = palette.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChatRowItem(
    chat: ChatPreview,
    myUid: String,
    isLocked: Boolean = false,
    onClick: () -> Unit,
    onLongClick: () -> Unit
) {
    val palette = WesalColors.current
    val strings = LocalWesalStrings.current

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        WesalAvatar(
            imageUrl = chat.avatarUrl,
            name = chat.title,
            size = 54.dp,
            isOnline = !chat.isGroup && !chat.isOfficialWesalChat && chat.peerOnline,
            // §5.7: the official WESAL chat renders WITH the official account's frame
            // (no longer forced frameless). ChatRepositoryImpl does not populate
            // peerFrameId for official chats, so fall back to the official (owner admin)
            // account's frame — the royal ADMIN crest it wears everywhere else.
            frameId = when {
                chat.isGroup -> ""
                chat.isOfficialWesalChat -> chat.peerFrameId.ifBlank { WesalFrameLibrary.ADMIN_FRAME_ID }
                else -> chat.peerFrameId
            },
            frameExpiresAt = chat.peerFrameExpiresAt,
            glowBlend = if (chat.isGroup) "" else chat.peerGlowBlend,
            isCutout = !chat.isGroup && !chat.isOfficialWesalChat && chat.peerPhotoRemovedBg,
            isUserFramed = !chat.isGroup && chat.peerPhotoUserFramed,
            iconUrl = if (!chat.isGroup && !chat.isOfficialWesalChat) chat.peerIconUrl else "",
            neonColor = if (!chat.isGroup && !chat.isOfficialWesalChat && chat.peerNeonEnabled) chat.peerNeonColor else "",
            neonGlowIntensity = chat.peerNeonGlowIntensity,
            fitInsideBounds = true,
            fallbackResId = if (chat.isOfficialWesalChat || chat.isSupportChat) com.wesal.messenger.R.drawable.wesal_brand_logo else null
        )

        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    WesalNameWithBadge(
                        name = chat.title,
                        isVerified = chat.peerVerified && (!chat.isGroup || chat.isOfficialWesalChat),
                        verificationType = chat.peerVerificationType.ifBlank { "BLUE" },
                        neonColor = if (!chat.isGroup && !chat.isOfficialWesalChat) chat.peerNeonColor else "",
                        neonGlowIntensity = chat.peerNeonGlowIntensity,
                        neonEnabled = !chat.isGroup && !chat.isOfficialWesalChat && chat.peerNeonEnabled,
                        verificationGlowColor = if (chat.isOfficialWesalChat) "" else chat.peerVerificationGlowColor,
                        verificationGlowEnabled = chat.peerVerificationGlowEnabled,
                        verificationGlowIntensity = chat.peerVerificationGlowIntensity,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f, fill = false),
                        // FIX 1 (round 5): nameplate icon beside the name — the
                        // same resolved URL the row's avatar already shows
                        // (1:1 chats only, mirroring the avatar's condition).
                        iconUrl = if (!chat.isGroup && !chat.isOfficialWesalChat) chat.peerIconUrl else ""
                    )
                    if (isLocked) {
                        Icon(Icons.Default.Lock, contentDescription = null, tint = palette.warning, modifier = Modifier.size(14.dp))
                    }
                    if (chat.isPinned || chat.isOfficialWesalChat) {
                        Icon(Icons.Default.PushPin, contentDescription = null, tint = palette.turquoise, modifier = Modifier.size(14.dp))
                    }
                    if (chat.isMuted) {
                        Icon(Icons.Default.VolumeOff, contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(14.dp))
                    }
                }
                Text(
                    text = DateTimeUtils.formatChatListTime(chat.lastMessageTime),
                    style = MaterialTheme.typography.labelSmall,
                    color = if (chat.unreadCount > 0) palette.emerald else palette.textSecondary
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    if (chat.typingUsers.isNotEmpty()) {
                        Text(
                            text = strings.typingNow,
                            style = MaterialTheme.typography.bodyMedium,
                            color = palette.emerald,
                            fontWeight = FontWeight.Medium
                        )
                    } else {
                        if (chat.lastMessageSenderId == myUid && chat.lastMessagePreview.isNotBlank()) {
                            MessageStatusTick(status = chat.lastMessageStatus)
                        }
                        Text(
                            text = chat.lastMessagePreview.ifBlank {
                                if (strings.isEnglish) "Tap to start chatting" else "اضغط لبدء المحادثة"
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = palette.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                if (chat.unreadCount > 0) {
                    Box(
                        modifier = Modifier
                            .defaultMinSize(minWidth = 22.dp, minHeight = 22.dp)
                            .clip(CircleShape)
                            .background(palette.emerald)
                            .padding(horizontal = 6.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = chat.unreadCount.toString(),
                            style = MaterialTheme.typography.labelSmall,
                            color = palette.onPrimary,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }
        }
    }
}
