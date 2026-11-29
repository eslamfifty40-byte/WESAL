package com.wesal.messenger

import com.wesal.messenger.core.util.ProfileLoadFallbackLogic
import com.wesal.messenger.domain.model.WesalUser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 29: the profile-load fallback decisions
 * ([ProfileLoadFallbackLogic]) behind the «بيانات الحساب» fix.
 *
 * The r28 field failure: on a quota-dead night the account-data
 * screen rendered a bare «تعذر تحميل الملف الشخصي» + retry while the
 * Firestore cache doc and the Supabase mirror both held renderable
 * copies — its read path (observeUserState) was the one profile path
 * r25 never gave a fallback, and a listener error went straight to
 * Failed. These tests pin the corrected contract: a rendered copy is
 * never stomped by an error; no copy + infrastructure failure runs
 * the cache → mirror fallback; no copy + verdict failure fails
 * honestly; the cache copy always wins the fallback pick; a
 * missing-doc verdict never erases a rendered copy.
 */
class R29LogicTest {

    private val cacheUser = WesalUser(uid = "u1", displayName = "Cache Copy")
    private val mirrorUser = WesalUser(uid = "u1", displayName = "Mirror Copy")

    // ---- errorAction -------------------------------------------------

    @Test
    fun errorWithRenderedCopy_keepsCurrent_regardlessOfErrorKind() {
        assertEquals(
            ProfileLoadFallbackLogic.ErrorAction.KEEP_CURRENT,
            ProfileLoadFallbackLogic.errorAction(hasCopy = true, isInfraError = true)
        )
        assertEquals(
            ProfileLoadFallbackLogic.ErrorAction.KEEP_CURRENT,
            ProfileLoadFallbackLogic.errorAction(hasCopy = true, isInfraError = false)
        )
    }

    @Test
    fun errorWithoutCopy_infraFailure_triesFallback() {
        assertEquals(
            ProfileLoadFallbackLogic.ErrorAction.TRY_FALLBACK,
            ProfileLoadFallbackLogic.errorAction(hasCopy = false, isInfraError = true)
        )
    }

    @Test
    fun errorWithoutCopy_verdictFailure_failsHonestly() {
        assertEquals(
            ProfileLoadFallbackLogic.ErrorAction.FAIL,
            ProfileLoadFallbackLogic.errorAction(hasCopy = false, isInfraError = false)
        )
    }

    // ---- pickFallback ------------------------------------------------

    @Test
    fun fallbackPick_cacheWinsOverMirror() {
        assertEquals(cacheUser, ProfileLoadFallbackLogic.pickFallback(cacheUser, mirrorUser))
    }

    @Test
    fun fallbackPick_mirrorUsedWhenCacheMisses() {
        assertEquals(mirrorUser, ProfileLoadFallbackLogic.pickFallback(null, mirrorUser))
    }

    @Test
    fun fallbackPick_cacheUsedWhenMirrorMisses() {
        assertEquals(cacheUser, ProfileLoadFallbackLogic.pickFallback(cacheUser, null))
    }

    @Test
    fun fallbackPick_bothMiss_noCopyExists() {
        assertNull(ProfileLoadFallbackLogic.pickFallback(null, null))
    }

    // ---- shouldEmitNotFound ------------------------------------------

    @Test
    fun notFound_onlyWhenNothingRendered() {
        assertTrue(ProfileLoadFallbackLogic.shouldEmitNotFound(hasCopy = false))
        assertFalse(ProfileLoadFallbackLogic.shouldEmitNotFound(hasCopy = true))
    }
}
