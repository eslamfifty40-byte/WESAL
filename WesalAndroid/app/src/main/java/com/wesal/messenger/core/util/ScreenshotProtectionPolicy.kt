package com.wesal.messenger.core.util

/**
 * Pure decision logic for screenshot / screen-recording protection (round 5,
 * FIX 3 — owner's «حماية المحادثات من تصوير الشاشة» toggle).
 *
 * Kept Android/Compose-free so the precedence is unit-tested on the JVM. The
 * chat destinations (ChatDetailScreen, ChannelDetailScreen) must go through
 * [shouldSecureChat] instead of re-deriving the rule inline.
 *
 * The rule, in order:
 *  1. A hidden chat is ALWAYS protected — hiding a chat is itself a privacy
 *     act, so the user toggle must never be able to expose it.
 *  2. An open view-once media viewer is ALWAYS protected — view-once content
 *     exists precisely so it cannot be captured.
 *  3. Otherwise the user's privacy toggle decides (default ON).
 *
 * While the current-user document has not loaded yet, callers pass
 * `toggleEnabled = true` (the [PrivacySettings] default) so there is never an
 * unprotected flash at chat entry.
 */
object ScreenshotProtectionPolicy {

    fun shouldSecureChat(
        toggleEnabled: Boolean,
        isHiddenChat: Boolean,
        viewOnceViewerOpen: Boolean
    ): Boolean = toggleEnabled || isHiddenChat || viewOnceViewerOpen

    /**
     * Round 27 (owner rule, 2026-11-29): the ONE gate every
     * FLAG_SECURE call site in the app goes through. Admin accounts
     * (numeric IDs 10001/10002, resolved ON-DEVICE — see
     * UserRepository.observeIsAdminOnDevice) are EXEMPT everywhere:
     * for an admin the flag is never applied, whatever the toggle
     * says, so the owner can screenshot a problem and send it.
     * Non-admins keep exactly the previous behavior: [shouldSecureChat]
     * (or a surface's own always-on decision) decides, and callers
     * pass that decision as [protectionToggleOn].
     *
     * Fail-secure: [isAdmin] is false until an admin identity is
     * positively established from the on-device sources, so a cold
     * start or a quota-dead Firestore keeps protection ON.
     */
    fun applySecureFlag(isAdmin: Boolean, protectionToggleOn: Boolean): Boolean =
        !isAdmin && protectionToggleOn
}
