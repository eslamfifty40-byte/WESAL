package com.wesal.messenger.core.util

import com.wesal.messenger.domain.model.WesalUser

/**
 * Round 29: pure decisions for the profile-detail load
 * ([com.wesal.messenger.domain.repository.UserRepository.observeUserState]).
 *
 * The r28 field failure: the «بيانات الحساب» screen rendered a bare
 * «تعذر تحميل الملف الشخصي» error on a quota-dead night even though
 * two renderable copies of the profile existed — the Firestore cache
 * doc on the device and the Supabase directory mirror. That read path
 * was the one profile path r25 never gave a fallback: a listener
 * error went straight to [com.wesal.messenger.domain.model.UserLoadState.Failed].
 *
 * The contract decided here (the repository only executes it):
 *  - A copy already on screen is NEVER stomped by a later listener
 *    error (the r24 message-sync rule, applied to profiles): the
 *    error degrades silently and the rendered copy stays.
 *  - With no copy yet, an INFRASTRUCTURE failure (quota death /
 *    backend unreachable — [BackendHealthStore.isFirestoreInfraCode])
 *    runs the fallback chain instead of failing: Firestore cache doc
 *    first (full fidelity, the exact doc the listener would have
 *    delivered), the directory mirror second (display fields).
 *  - A VERDICT failure (PERMISSION_DENIED and friends) with no copy
 *    still fails honestly — a fallback must never paper over a
 *    rules/ban decision, the same line the r25 own-profile fallback
 *    draws.
 *  - The error state is therefore reachable only when NO copy exists
 *    anywhere the device can reach.
 *  - A missing-doc verdict likewise never erases a copy that is
 *    already rendered.
 */
object ProfileLoadFallbackLogic {

    /** What the load path does when its Firestore listener errors. */
    enum class ErrorAction {
        /** A copy is already rendered — keep it, swallow the error. */
        KEEP_CURRENT,

        /** No copy yet, infrastructure failure — try cache, then mirror. */
        TRY_FALLBACK,

        /** No copy yet, verdict failure — surface the honest error. */
        FAIL
    }

    fun errorAction(hasCopy: Boolean, isInfraError: Boolean): ErrorAction = when {
        hasCopy -> ErrorAction.KEEP_CURRENT
        isInfraError -> ErrorAction.TRY_FALLBACK
        else -> ErrorAction.FAIL
    }

    /**
     * The fallback chain's pick: the cache doc wins whenever it
     * exists (it is the full registry doc, private-unredacted for the
     * owner exactly as the live listener delivers it); the mirror is
     * the display-fields copy behind it. Both null → no copy exists.
     */
    fun pickFallback(cacheUser: WesalUser?, mirrorUser: WesalUser?): WesalUser? =
        cacheUser ?: mirrorUser

    /** «الحساب غير موجود» may only replace a screen that shows nothing yet. */
    fun shouldEmitNotFound(hasCopy: Boolean): Boolean = !hasCopy
}
