package com.wesal.messenger.core.util

/**
 * Round 33: which rendering path a FRAMED photo takes in WesalAvatar — the
 * pure decisions behind the composable's branches, extracted so they are
 * unit-tested on the JVM (the r20/r21 lesson: the geometry math was tested
 * for rounds while the WIRING quietly routed photos elsewhere).
 *
 * The defect this closes (owner's screenshot, 2026-11-29): his framed photo
 * rendered FIT-scaled — the whole padded canvas squeezed into the aperture,
 * figure small in the middle of the glow — while the subscription dialog's
 * live preview (his accepted reference) renders the same photo through
 * [FramedCutoutLayout.compute]: figure width-filled to the reference band,
 * bottom-anchored, head clearance 0.03. Two wiring gaps caused it:
 *
 * 1. The bounds pipeline COLLAPSED every measurement that failed the strict
 *    [isCutoutBounds] verdict into the NOT_A_CUTOUT sentinel, discarding the
 *    measured box. A cutout whose person box spans > 0.97 of the canvas on
 *    both axes (matte touching all four edges) therefore never got a
 *    transform, and the stored `photoRemovedBg` flag kept it on the legacy
 *    full-canvas pop-out rendering PERMANENTLY — the canvas fit the owner
 *    saw. Round 33 preserves the measured box (see [fitBounds]) and fits it
 *    inside the aperture; the strict verdict still gates the over-frame
 *    strip on its own.
 *
 * 2. An opaque photo whose stored cutout flag was set (editor bg-removal
 *    output saved opaque, or a stale flag) was stuck the same way: the flag
 *    opened the pop-out path and nothing ever closed it, because the
 *    analysis record's opaque verdict was never allowed to overrule the
 *    flag. Now the record rules whenever it exists.
 *
 * And one deliberate unification: framed OPAQUE photos take the reference
 * subject fit ([FramedCutoutLayout.opaqueSubjectFit]) whether or not the
 * photo carries a saved user crop. The r9/r13 "user-framed renders as-is"
 * exclusion is what left the settings header squeezing editor outputs into
 * the disc at canvas size; the subject fit respects the saved composition
 * (same photo, same subject position — it scales around the subject and
 * clips the overflow at the disc's bottom, exactly like the cutout fit
 * overflows behind the plaque) while enforcing the fill/anchor rules.
 * Unframed rendering of user-framed photos is untouched.
 *
 * Pure logic, no Android classes — unit-tested on the JVM.
 */
object FramedAvatarPathLogic {

    /**
     * Whether the framed photo renders through the cutout path (bounds fit
     * when a transform exists, legacy pop-out only until the first analysis
     * record lands).
     *
     * Evidence order: a measured box with real transparency always means
     * cutout; an EXISTING record without one is an opaque verdict and
     * overrules [storedCutoutFlag]; with no record at all, the stored flag
     * drives the transient first frames.
     */
    fun isCutoutForRender(
        hasFrame: Boolean,
        recordExists: Boolean,
        recordBounds: AlphaBounds?,
        storedCutoutFlag: Boolean
    ): Boolean {
        if (!hasFrame) return false
        if (fitBounds(recordBounds) != null) return true
        if (recordExists) return false
        return storedCutoutFlag
    }

    /**
     * The over-frame strip window paints OVER the frame artwork, so it may
     * open only on the strict verified verdict ([isCutoutBounds]) — never on
     * a merely measured box, and never on the stored flag alone.
     */
    fun stripAllowed(recordBounds: AlphaBounds?): Boolean = isCutoutBounds(recordBounds)

    /**
     * Framed photos that are not on the cutout path are opaque, and opaque
     * photos get the reference subject fit — including user-framed editor
     * outputs (see the class doc). Unframed photos never take the fit.
     */
    fun opaqueFitApplies(hasFrame: Boolean, cutoutForRender: Boolean): Boolean =
        hasFrame && !cutoutForRender
}
