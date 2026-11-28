package com.wesal.messenger.core.util

/**
 * Round 24: whether a dead message-store listener may surface its
 * error state on the chat screen.
 *
 * Device-proven defect (2026-11-28, r23 under a fully quota-dead
 * Firestore): opening any chat raised the red sync banner with the
 * daily-limit copy («الخادم وصل لحد الاستخدام المجاني اليومي…») plus
 * a retry button that could only fail the same way — while the
 * chat's Room-cached messages were already rendered underneath it
 * and the Supabase plane was able to carry new traffic. The owner
 * read it as "messages are broken" and kept pressing retry.
 *
 * The r18 rule (search-error fix) applies: an error surface is
 * honest only when there is nothing to show. When the chat HAS
 * visible content (Room cache, plane rows, or an earlier live page),
 * a store failure degrades quietly to the cached presentation; the
 * loud error + retry remains for a chat with nothing to display,
 * where silence would be a lie.
 */
object MessageSyncErrorLogic {

    /** Surface the error state only when the chat has no visible content. */
    fun shouldSurfaceError(hasVisibleContent: Boolean): Boolean = !hasVisibleContent
}
