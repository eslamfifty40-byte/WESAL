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
 * Round 35 (owner's clarification, 2026-11-29 19:00 — «الصورة لما اجي
 * اضيفها تبقى بنفس الشكل اللي في الكتاب انت ما ضفتهاش»): the unification
 * above is REVERSED for user-framed photos. The subject fit does not
 * measure the photo — it assumes a fixed subject model (figure = 0.70 of
 * the canvas, centre 0.44) measured on editor-glow outputs. A photo the
 * user cropped in the cropper under the owner's صورة-1 rule (square, top
 * just above the hair, bottom just below the crossed arms — the figure
 * fills ~the whole canvas) fed through that model renders at
 * 0.87 / 0.70 ≈ 1.24x the aperture height: head pushed through the ring
 * top, arms clipped — NOT the crop he picked, and not the reference
 * shape. The cropper's own contract (CropActivity.EXTRA_USER_FRAMED:
 * "the composition the user set is baked into the saved square …
 * renders that composition as-is instead of re-fitting it") is the
 * standing rule again: a user-framed opaque photo renders AS-IS (plain
 * Crop fill of the aperture box). The subject fit keeps governing
 * opaque photos WITHOUT a saved user crop — legacy/registration/editor
 * photos, the class the 0.70 model was actually measured on. Cutouts
 * are unaffected either way: their bounds fit measures the real figure.
 *
 * Layer ordering for framed cutouts (owner's clarification, 2026-11-29 —
 * the reference composite's z-order): the figure renders UNDER the frame
 * inside the aperture and at the top (crown in front of the head, strip
 * sliver aside), and OVER the frame at the bottom — the torso pops out of
 * the ring's bottom edge in front of the bottom artwork. Before round 33
 * the renderer had NO bottom window at all: the transform's 0.25 x
 * aperture bottom overflow was clipped away behind the artwork, so the
 * figure read as "clipped by the ring" — the look the owner rejected.
 * [bottomPopOutAllowed] gates that window; round 33 computed its band
 * with FramedCutoutLayout.bottomPopOutBandPx, round 34 replaced the band
 * with the ring-band window (FramedCutoutLayout.ringBandPopOut — the
 * owner's no-arm-cutting rule).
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
     * The BOTTOM POP-OUT window (round 33, owner's clarification) — the
     * torso rendering in front of the frame's bottom artwork — is an
     * over-frame window too, so it obeys the same rule as the strip: the
     * strict verified verdict only. A merely measured box still earns the
     * in-aperture bounds fit, but never paints over frame artwork.
     */
    fun bottomPopOutAllowed(recordBounds: AlphaBounds?): Boolean = isCutoutBounds(recordBounds)

    /**
     * Framed photos that are not on the cutout path are opaque. An opaque
     * photo takes the reference subject fit ONLY when it carries no saved
     * user crop: a user-framed photo's composition was chosen by the user
     * in the cropper (the صورة-1 rule) and renders as-is — the subject
     * fit's fixed 0.70-canvas model would re-frame it into a shape the
     * user never picked (round 35, see the class doc). Unframed photos
     * never take the fit.
     */
    fun opaqueFitApplies(hasFrame: Boolean, cutoutForRender: Boolean, isUserFramed: Boolean): Boolean =
        hasFrame && !cutoutForRender && !isUserFramed

    /**
     * Round 34 (owner: «خلي القص دائري ومربع»): the avatar cropper's guide
     * follows the aperture shape of the frame the user currently wears —
     * a SQUARE guide for DIAMOND apertures, the circular guide otherwise
     * (round frames, no frame, unknown shape).
     */
    fun avatarCropUsesSquareGuide(apertureShape: ApertureShape?): Boolean =
        apertureShape == ApertureShape.DIAMOND
}
