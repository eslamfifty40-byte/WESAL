package com.wesal.messenger.core.util

import com.wesal.messenger.data.local.entity.CachedChatEntity

/**
 * Round 30: the never-stomp rule for the Room chats cache — the same
 * principle r29's [ProfileLoadFallbackLogic] set for profile loads,
 * applied to the persisted chat-list rows.
 *
 * The r29 field failure's aggravator: on a quota-dead night the chats
 * listener still emitted previews, but with peer resolution failing
 * those previews carried a blank title and a blank avatarUrl — and
 * the Room upsert then overwrote the previously stored rows, erasing
 * the good display copy the device already held. The list's own
 * first-paint source was destroyed by the very emission that was
 * supposed to refresh it.
 *
 * The contract: a fresh row may always advance the conversation
 * fields (last message, unread, pin/mute/archive — the point of the
 * emission), but it may never BLANK OUT a display field (title,
 * avatarUrl) that the stored row already has. A blank fresh value
 * means "this build could not resolve the peer", not "the peer has
 * no name/photo" — genuine blanks still land whenever the stored row
 * is blank too, and a fresh non-blank always wins.
 */
object ChatCacheMergeLogic {

    /**
     * The entity to persist for one chat: [fresh] with its display
     * fields back-filled from [stored] wherever [fresh] is blank and
     * [stored] is not. A null [stored] (first sight of the chat)
     * returns [fresh] unchanged.
     */
    fun preserveStoredDisplay(
        stored: CachedChatEntity?,
        fresh: CachedChatEntity
    ): CachedChatEntity {
        if (stored == null || stored.chatId != fresh.chatId) return fresh
        return fresh.copy(
            title = fresh.title.ifBlank { stored.title },
            avatarUrl = fresh.avatarUrl.ifBlank { stored.avatarUrl }
        )
    }
}
