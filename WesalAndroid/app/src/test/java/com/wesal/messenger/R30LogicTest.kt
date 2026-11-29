package com.wesal.messenger

import com.wesal.messenger.core.util.BackendHealthStore
import com.wesal.messenger.core.util.ChatCacheMergeLogic
import com.wesal.messenger.core.util.MirrorPublishLogic
import com.wesal.messenger.data.local.entity.CachedChatEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 30: the chats-list avatar decisions.
 *
 * The r29 field failure: on a quota-dead night the chats list
 * rendered initial-letter circles for every 1:1 peer, in BOTH pin
 * postures, while the peer docs sat in the device's Firestore cache
 * and in the Supabase mirror. Three pure decisions carry the fix:
 *  - a listener CACHE snapshot is not server evidence and must
 *    never heal a dead-backend mark ([BackendHealthStore
 *    .snapshotProvesServerReachability]) — the false heal was what
 *    vetoed every health-gated fallback before it could run;
 *  - a Room chats row never loses a stored title/avatar to a fresh
 *    row that could not resolve them ([ChatCacheMergeLogic]);
 *  - a mirror media value the deployed function would truncate
 *    into a corrupt payload is withheld, never stored broken
 *    ([MirrorPublishLogic]).
 * (The fallback ORDER itself — cache doc before mirror, verdicts
 * never papered over — is ProfileLoadFallbackLogic, pinned by
 * R29LogicTest and reused verbatim by the r30 repository paths.)
 */
class R30LogicTest {

    // ---- snapshotProvesServerReachability ----------------------------

    @Test
    fun cacheSnapshot_isNotServerEvidence() {
        assertFalse(BackendHealthStore.snapshotProvesServerReachability(isFromCache = true))
    }

    @Test
    fun serverSnapshot_isServerEvidence() {
        assertTrue(BackendHealthStore.snapshotProvesServerReachability(isFromCache = false))
    }

    @Test
    fun quotaDeadState_healsOnlyOnRealServerEvidence() {
        val t0 = 1_700_000_000_000L
        var state = BackendHealthStore.State()
        state = BackendHealthStore.onFirestoreCode(state, "RESOURCE_EXHAUSTED", t0)
        assertFalse(
            BackendHealthStore.isRoutable(state, BackendHealthStore.Backend.FIRESTORE)
        )
        // A cache emission arrives first (the quota-dead night's
        // exact sequence): the gate says it may NOT be recorded, so
        // the state the repositories consult stays truthful…
        assertFalse(BackendHealthStore.snapshotProvesServerReachability(isFromCache = true))
        // …and only a genuine server probe success heals the mark.
        val healed = BackendHealthStore.onProbeResult(
            state, BackendHealthStore.Backend.FIRESTORE, true, t0 + 60_000L
        )
        assertTrue(
            BackendHealthStore.isRoutable(healed, BackendHealthStore.Backend.FIRESTORE)
        )
    }

    // ---- ChatCacheMergeLogic.preserveStoredDisplay --------------------

    private fun entity(
        chatId: String = "c1",
        title: String = "",
        avatarUrl: String = "",
        lastMessagePreview: String = "",
        lastMessageTime: Long = 0L,
        unreadCount: Int = 0
    ) = CachedChatEntity(
        chatId = chatId,
        isGroup = false,
        title = title,
        avatarUrl = avatarUrl,
        peerUid = "peer1",
        lastMessagePreview = lastMessagePreview,
        lastMessageTime = lastMessageTime,
        unreadCount = unreadCount,
        isPinned = false,
        isArchived = false,
        isMuted = false,
        ownerUid = "me"
    )

    @Test
    fun noStoredRow_freshPassesThrough() {
        val fresh = entity(title = "", avatarUrl = "")
        assertEquals(fresh, ChatCacheMergeLogic.preserveStoredDisplay(null, fresh))
    }

    @Test
    fun blankFreshDisplay_storedCopySurvives_conversationFieldsAdvance() {
        val stored = entity(
            title = "إسراء",
            avatarUrl = "https://example.test/avatar.jpg",
            lastMessagePreview = "قديمة",
            lastMessageTime = 100L,
            unreadCount = 0
        )
        val fresh = entity(
            title = "",
            avatarUrl = "",
            lastMessagePreview = "الو",
            lastMessageTime = 200L,
            unreadCount = 3
        )
        val merged = ChatCacheMergeLogic.preserveStoredDisplay(stored, fresh)
        assertEquals("إسراء", merged.title)
        assertEquals("https://example.test/avatar.jpg", merged.avatarUrl)
        assertEquals("الو", merged.lastMessagePreview)
        assertEquals(200L, merged.lastMessageTime)
        assertEquals(3, merged.unreadCount)
    }

    @Test
    fun freshDisplayPresent_freshWins() {
        val stored = entity(title = "قديم", avatarUrl = "https://example.test/old.jpg")
        val fresh = entity(title = "جديد", avatarUrl = "https://example.test/new.jpg")
        val merged = ChatCacheMergeLogic.preserveStoredDisplay(stored, fresh)
        assertEquals("جديد", merged.title)
        assertEquals("https://example.test/new.jpg", merged.avatarUrl)
    }

    @Test
    fun storedAlsoBlank_staysBlank_honestInitialFallback() {
        val merged = ChatCacheMergeLogic.preserveStoredDisplay(
            entity(title = "", avatarUrl = ""),
            entity(title = "", avatarUrl = "")
        )
        assertEquals("", merged.title)
        assertEquals("", merged.avatarUrl)
    }

    @Test
    fun differentChat_storedRowNeverLeaks() {
        val stored = entity(chatId = "other", title = "غريب", avatarUrl = "https://x.test/a.jpg")
        val fresh = entity(chatId = "c1", title = "", avatarUrl = "")
        val merged = ChatCacheMergeLogic.preserveStoredDisplay(stored, fresh)
        assertEquals("", merged.title)
        assertEquals("", merged.avatarUrl)
    }

    // ---- MirrorPublishLogic.mirrorSafeMediaUrl -------------------------

    @Test
    fun storageUrl_passesVerbatim() {
        val url = "https://firebasestorage.googleapis.com/v0/b/app/o/avatars%2Fu1.jpg?alt=media"
        assertEquals(url, MirrorPublishLogic.mirrorSafeMediaUrl(url))
    }

    @Test
    fun exactlyAtCap_passes_oneOver_isWithheld() {
        val atCap = "x".repeat(MirrorPublishLogic.DEPLOYED_FUNCTION_TEXT_LIMIT)
        assertEquals(atCap, MirrorPublishLogic.mirrorSafeMediaUrl(atCap))
        val overCap = "x".repeat(MirrorPublishLogic.DEPLOYED_FUNCTION_TEXT_LIMIT + 1)
        assertEquals("", MirrorPublishLogic.mirrorSafeMediaUrl(overCap))
    }

    @Test
    fun legacyInlineDataUri_isWithheldNotTruncated() {
        val dataUri = "data:image/jpeg;base64," + "A".repeat(120_000)
        assertEquals("", MirrorPublishLogic.mirrorSafeMediaUrl(dataUri))
    }

    @Test
    fun blankStaysBlank() {
        assertEquals("", MirrorPublishLogic.mirrorSafeMediaUrl(""))
    }
}
