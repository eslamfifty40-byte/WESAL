package com.wesal.messenger.core.util

/**
 * Round 30: what the profile-mirror publish may put in the mirror's
 * media fields (photo / cover / icon).
 *
 * The deployed `profile-mirror` function stores text fields through
 * a 2,000-char cap (its `str()` default). A normal avatar — a
 * Firebase Storage https URL — is far below that and mirrors
 * verbatim. A legacy profile whose photoUrl is an inline
 * `data:image/...` string (the pre-round-4 upload era; those strings
 * run to hundreds of thousands of chars) would be stored TRUNCATED:
 * a corrupt half-payload that no renderer can decode, which is worse
 * than an honest blank — the mirror reader would hand every peer a
 * broken string instead of the clean "no mirror photo" signal.
 *
 * The rule: a media value that fits the deployed cap is published
 * as-is; one that cannot survive the trip is published as "" (the
 * mirror simply has no photo for that user — the initial-letter
 * fallback, exactly what a missing mirror row produces). The full
 * payload still renders everywhere the Firestore doc itself is read
 * (live or from the on-device cache — the r30 fallback chain tries
 * the cache doc before the mirror), so no renderable copy is lost.
 *
 * A prepared function change raises the media cap server-side; when
 * that deploys, [DEPLOYED_FUNCTION_TEXT_LIMIT] is raised to match
 * and long payloads mirror whole again. Until then the guard keeps
 * every stored mirror row renderable-or-blank, never corrupt.
 */
object MirrorPublishLogic {

    /** The deployed profile-mirror function's per-field text cap. */
    const val DEPLOYED_FUNCTION_TEXT_LIMIT: Int = 2_000

    /** The value safe to store in a mirror media field. */
    fun mirrorSafeMediaUrl(
        value: String,
        limit: Int = DEPLOYED_FUNCTION_TEXT_LIMIT
    ): String = if (value.length <= limit) value else ""
}
