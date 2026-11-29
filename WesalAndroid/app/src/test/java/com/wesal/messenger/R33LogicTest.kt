package com.wesal.messenger

import com.wesal.messenger.core.util.AlphaBounds
import com.wesal.messenger.core.util.FramedAvatarPathLogic
import com.wesal.messenger.core.util.FramedCutoutLayout
import com.wesal.messenger.core.util.fitBounds
import com.wesal.messenger.core.util.isCutoutBounds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 33 — framed-avatar path unification (owner's screenshot, 2026-11-29:
 * his figure rendered FIT-scaled, small in the middle of the ADMIN frame's
 * glow, while the subscription preview — the accepted reference — fills the
 * ring).
 *
 * The pure geometry ([FramedCutoutLayout.compute]) was already correct and
 * tested; the divergence was WIRING, in two places these tests now pin:
 *  1. the analysis pipeline collapsed gate-rejected measurements into the
 *     NOT_A_CUTOUT sentinel, discarding the measured box — a cutout whose
 *     matte touches all four canvas edges could never earn the bounds fit
 *     and stayed on the legacy full-canvas pop-out fit permanently;
 *  2. the stored cutout flag was never overruled by the analysis record, so
 *     an opaque photo mis-flagged as a cutout was stranded the same way.
 * Plus the opaque unification: framed opaque photos take the reference
 * subject fit whether or not they carry a saved user crop.
 *
 * And the owner's clarification (2026-11-29 08:57): the target look is the
 * CUTOUT treatment — figure on the frame's glow, torso POPPING OUT of the
 * ring's bottom edge in front of the frame. The renderer had no bottom
 * pop-out window at all (the transform's bottom overflow was clipped
 * behind the artwork); the band math and its strict-verdict gate are
 * pinned below.
 *
 * Geometry expectations use the owner's actual frame (admin_07: aperture
 * centre Y 0.415, diameter 0.56) and the royal reference frame of
 * FramedCutoutLayoutTest (0.396 / 0.496).
 */
class R33LogicTest {

    // ---- fitBounds: the measured box survives the strict verdict ----

    @Test
    fun fitBounds_verifiedCutout_passes() {
        val b = AlphaBounds(0.10f, 0.025f, 0.90f, 0.975f, 0.24f)
        assertTrue(isCutoutBounds(b))
        assertEquals(b, fitBounds(b))
    }

    @Test
    fun fitBounds_gateRejectedMeasuredBox_survivesForTheFit_butNotTheVerdict() {
        // Head-and-shoulders matte touching all four canvas edges: box spans
        // > 0.97 on BOTH axes (strict verdict fails) yet the canvas is 3.5%
        // transparent — a real cutout with a real measured subject box.
        val b = AlphaBounds(0.01f, 0.01f, 0.99f, 0.995f, 0.035f)
        assertFalse(isCutoutBounds(b))
        assertEquals(b, fitBounds(b))
    }

    @Test
    fun fitBounds_opaqueAndSentinelAndIncidentalAlpha_yieldNull() {
        assertNull(fitBounds(AlphaBounds.NOT_A_CUTOUT)) // sentinel, tf = -1
        assertNull(fitBounds(AlphaBounds(0f, 0f, 1f, 1f, 0f))) // fully opaque
        assertNull(fitBounds(AlphaBounds(0f, 0f, 1f, 1f, 0.01f))) // incidental alpha < 2%
        assertNull(fitBounds(null))
    }

    // ---- isCutoutForRender: evidence order ----

    @Test
    fun path_gateRejectedCutout_takesCutoutPath() {
        // THE round-33 defect case: record exists with a measured box that
        // failed the strict gate. Before the fix this photo sat on the
        // legacy canvas fit forever; now it takes the bounds fit.
        val gateRejected = AlphaBounds(0.01f, 0.01f, 0.99f, 0.995f, 0.035f)
        assertTrue(
            FramedAvatarPathLogic.isCutoutForRender(
                hasFrame = true, recordExists = true,
                recordBounds = gateRejected, storedCutoutFlag = true
            )
        )
        // Even with the stored flag off, the measured transparency rules.
        assertTrue(
            FramedAvatarPathLogic.isCutoutForRender(
                hasFrame = true, recordExists = true,
                recordBounds = gateRejected, storedCutoutFlag = false
            )
        )
    }

    @Test
    fun path_opaqueRecord_overrulesStoredCutoutFlag() {
        // An opaque photo mis-flagged photoRemovedBg: the record's opaque
        // verdict closes the pop-out path so the photo gets the opaque
        // reference fit instead of the canvas fit.
        assertFalse(
            FramedAvatarPathLogic.isCutoutForRender(
                hasFrame = true, recordExists = true,
                recordBounds = AlphaBounds.NOT_A_CUTOUT, storedCutoutFlag = true
            )
        )
    }

    @Test
    fun path_noRecord_storedFlagDrivesTheTransient() {
        assertTrue(
            FramedAvatarPathLogic.isCutoutForRender(
                hasFrame = true, recordExists = false,
                recordBounds = null, storedCutoutFlag = true
            )
        )
        assertFalse(
            FramedAvatarPathLogic.isCutoutForRender(
                hasFrame = true, recordExists = false,
                recordBounds = null, storedCutoutFlag = false
            )
        )
    }

    @Test
    fun path_verifiedCutout_takesCutoutPath_andNoFrameNeverDoes() {
        val verified = AlphaBounds(0.10f, 0.025f, 0.90f, 0.975f, 0.24f)
        assertTrue(
            FramedAvatarPathLogic.isCutoutForRender(
                hasFrame = true, recordExists = true,
                recordBounds = verified, storedCutoutFlag = false
            )
        )
        assertFalse(
            FramedAvatarPathLogic.isCutoutForRender(
                hasFrame = false, recordExists = true,
                recordBounds = verified, storedCutoutFlag = true
            )
        )
    }

    // ---- stripAllowed: the over-frame strip stays strict ----

    @Test
    fun strip_opensOnlyOnTheStrictVerdict() {
        assertTrue(FramedAvatarPathLogic.stripAllowed(AlphaBounds(0.10f, 0.025f, 0.90f, 0.975f, 0.24f)))
        // A merely measured box — the round-33 fit case — must NOT open the
        // strip: it paints over the frame artwork.
        assertFalse(FramedAvatarPathLogic.stripAllowed(AlphaBounds(0.01f, 0.01f, 0.99f, 0.995f, 0.035f)))
        assertFalse(FramedAvatarPathLogic.stripAllowed(AlphaBounds.NOT_A_CUTOUT))
        assertFalse(FramedAvatarPathLogic.stripAllowed(null))
    }

    // ---- bottom pop-out: gate + band (owner's clarification) ----

    @Test
    fun bottomPopOut_opensOnlyOnTheStrictVerdict() {
        // Same rule as the strip: over-frame windows require the verified
        // verdict. A merely measured (gate-rejected) box fills the aperture
        // but never paints over the frame's bottom artwork.
        assertTrue(FramedAvatarPathLogic.bottomPopOutAllowed(AlphaBounds(0.10f, 0.025f, 0.90f, 0.975f, 0.24f)))
        assertFalse(FramedAvatarPathLogic.bottomPopOutAllowed(AlphaBounds(0.01f, 0.01f, 0.99f, 0.995f, 0.035f)))
        assertFalse(FramedAvatarPathLogic.bottomPopOutAllowed(AlphaBounds.NOT_A_CUTOUT))
        assertFalse(FramedAvatarPathLogic.bottomPopOutAllowed(null))
    }

    // Round 34 SUPERSESSION: the r33 full-width band (bottomPopOutBandPx)
    // is replaced by the RING BAND (ringBandPopOut) — the owner's
    // no-arm-cutting rule. The three band tests below pin the new window:
    // annulus between the aperture edge and 1.24x, bottom half only.

    @Test
    fun ringBand_referenceTransform_coversTheBottomArcOnly() {
        // Royal reference frame; composite-like bust fitted by compute().
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val apertureD = s * dF
        val r = apertureD / 2f
        val cx = s / 2f
        val cy = s * cyF
        val bounds = AlphaBounds(0.05f, 0.02f, 0.95f, 0.98f, 0.15f)
        val t = FramedCutoutLayout.compute(
            containerPx = s,
            apertureCenterYFraction = cyF,
            apertureDiameterFraction = dF,
            bounds = bounds,
            imageWidthPx = 640,
            imageHeightPx = 640,
            padFraction = 0f
        )
        val band = FramedCutoutLayout.ringBandPopOut(
            containerPx = s,
            aperture = com.wesal.messenger.core.util.FrameAperture.legacyCircle(cyF, dF),
            transform = t
        )
        assertNotNull(band)
        band!!
        assertEquals(cx, band.centerXPx, 0.5f)
        assertEquals(cy, band.centerYPx, 0.5f)
        // On the ring band at the bottom arc: the figure renders OVER the ring.
        assertTrue(band.contains(cx, cy + r * 1.12f))
        // Inside the aperture: NOT the band (the under-frame window owns it).
        assertFalse(band.contains(cx, cy + r * 0.5f))
        // The same radius in the TOP half: NOT the band (crown stays in front).
        assertFalse(band.contains(cx, cy - r * 1.12f))
        // Past the ring's outer edge (1.24x): NOT the band — the figure goes
        // BEHIND the frame artwork there; nothing renders severed in open space.
        assertFalse(band.contains(cx, cy + r * 1.35f))
        assertFalse(band.contains(cx - r * 1.35f, cy + r * 0.4f))
    }

    @Test
    fun ringBand_widthCappedFigure_staysBottomAnchored() {
        // Round 34: the width fill is gone; a wide/short figure is capped
        // at 1.05 x aperture width and keeps the design12 bottom anchor —
        // and its band still opens (its lower sides cross the ring band).
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val apertureD = s * dF
        val apertureBottom = s * cyF + apertureD / 2f
        val anchorPoint = apertureBottom +
            FramedCutoutLayout.BOTTOM_OVERFLOW_APERTURE_FRACTION * apertureD
        val bounds = AlphaBounds(0.02f, 0.30f, 0.98f, 0.90f, 0.35f)
        val t = FramedCutoutLayout.compute(
            containerPx = s,
            apertureCenterYFraction = cyF,
            apertureDiameterFraction = dF,
            bounds = bounds,
            imageWidthPx = 640,
            imageHeightPx = 640,
            padFraction = 0f
        )
        assertEquals(
            FramedCutoutLayout.MAX_WIDTH_APERTURE_FRACTION * apertureD,
            bounds.width * t.drawWidthPx,
            1f
        )
        assertEquals(anchorPoint, t.offsetYPx + bounds.bottom * t.drawHeightPx, 1f)
        assertNotNull(
            FramedCutoutLayout.ringBandPopOut(
                containerPx = s,
                aperture = com.wesal.messenger.core.util.FrameAperture.legacyCircle(cyF, dF),
                transform = t
            )
        )
    }

    @Test
    fun ringBand_figureNeverReachingTheLowerHalf_returnsNull() {
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val tiny = com.wesal.messenger.core.util.FramedCutoutTransform(
            scale = 1f, drawWidthPx = 100f, drawHeightPx = 100f,
            offsetXPx = 0f, offsetYPx = 0f, stripPx = 20f
        )
        assertNull(
            FramedCutoutLayout.ringBandPopOut(
                containerPx = s,
                aperture = com.wesal.messenger.core.util.FrameAperture.legacyCircle(cyF, dF),
                transform = tiny
            )
        )
        // A figure whose bottom crosses the centre line opens the band.
        val crossing = com.wesal.messenger.core.util.FramedCutoutTransform(
            scale = 1f, drawWidthPx = 400f, drawHeightPx = 500f,
            offsetXPx = 0f, offsetYPx = 100f, stripPx = 20f
        )
        assertNotNull(
            FramedCutoutLayout.ringBandPopOut(
                containerPx = s,
                aperture = com.wesal.messenger.core.util.FrameAperture.legacyCircle(cyF, dF),
                transform = crossing
            )
        )
    }

    // ---- opaqueFitApplies: the r33 unification, as amended by r35 ----

    @Test
    fun opaqueFit_appliesToFramedOpaquePhotos_exceptUserFramed_r35() {
        // r33 unified the subject fit over ALL framed opaque photos,
        // user-framed included. r35 (owner's صورة-1 clarification)
        // reverses the user-framed half: a photo carrying a saved user
        // crop renders as-is, because the fit's fixed 0.70-canvas subject
        // model re-frames a cropper square whose figure fills the canvas.
        // Non-user-framed opaque photos keep the fit (the class the model
        // was measured on); cutouts and unframed photos never take it.
        assertTrue(FramedAvatarPathLogic.opaqueFitApplies(hasFrame = true, cutoutForRender = false, isUserFramed = false))
        assertFalse(FramedAvatarPathLogic.opaqueFitApplies(hasFrame = true, cutoutForRender = false, isUserFramed = true))
        assertFalse(FramedAvatarPathLogic.opaqueFitApplies(hasFrame = true, cutoutForRender = true, isUserFramed = false))
        assertFalse(FramedAvatarPathLogic.opaqueFitApplies(hasFrame = true, cutoutForRender = true, isUserFramed = true))
        assertFalse(FramedAvatarPathLogic.opaqueFitApplies(hasFrame = false, cutoutForRender = false, isUserFramed = false))
    }

    // ---- Geometry: the gate-rejected owner shape now lands on the reference ----

    @Test
    fun geometry_gateRejectedOwnerShape_fillsRingAtReferenceSplit() {
        // admin_07 aperture (the owner's frame in the screenshot).
        val s = 1000f
        val cyF = 0.415f
        val dF = 0.56f
        val apertureD = s * dF // 560
        val apertureTop = s * cyF - apertureD / 2f // 135
        val apertureBottom = apertureTop + apertureD // 695
        val clearance = FramedCutoutLayout.HEAD_CLEARANCE_APERTURE_FRACTION * apertureD
        val overflow = FramedCutoutLayout.BOTTOM_OVERFLOW_APERTURE_FRACTION * apertureD

        val bounds = AlphaBounds(0.01f, 0.01f, 0.99f, 0.995f, 0.035f)
        val fit = fitBounds(bounds)
        assertNotNull(fit)
        val t = FramedCutoutLayout.compute(
            containerPx = s,
            apertureCenterYFraction = cyF,
            apertureDiameterFraction = dF,
            bounds = fit!!,
            imageWidthPx = 640,
            imageHeightPx = 640,
            padFraction = 0f
        )
        val personTop = t.offsetYPx + bounds.top * t.drawHeightPx
        val personBottom = t.offsetYPx + bounds.bottom * t.drawHeightPx
        val personWidth = bounds.width * t.drawWidthPx
        val personHeight = bounds.height * t.drawHeightPx
        // Design12 split, exactly (round 34 — derived from the shipped
        // constants): head at +0.05 x aperture, bottom anchored 0.08 x
        // aperture ABOVE the aperture's bottom, height 0.87 x aperture.
        assertEquals(apertureTop + clearance, personTop, 1f)
        assertEquals(apertureBottom + overflow, personBottom, 1f)
        assertEquals(FramedCutoutLayout.TARGET_FIGURE_HEIGHT_FRACTION * apertureD, personHeight, 1f)
        // Width from the figure's own aspect (round 34: no width boost):
        // ~0.87 x aperture for this near-square box, never past the cap.
        assertTrue(personWidth >= 0.85f * apertureD)
        assertTrue(personWidth <= FramedCutoutLayout.MAX_WIDTH_APERTURE_FRACTION * apertureD)
    }

    @Test
    fun geometry_narrowBust_heightFitOnlyUnderDesign12() {
        // The r12 owner bust shape (box 0.62 wide x 0.94 tall) on the royal
        // reference frame. Round 34 SUPERSEDES the r12/r33 width fill: the
        // scale is the pure height fit, so the figure lands at exactly the
        // design12 height with head at the clearance point and bottom on
        // the anchor — its width (~0.57 x aperture) follows its aspect;
        // width now comes from the owner's square crop, not from a boost.
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val apertureD = s * dF // 496
        val apertureTop = s * cyF - apertureD / 2f // 148
        val apertureBottom = apertureTop + apertureD // 644
        val clearance = FramedCutoutLayout.HEAD_CLEARANCE_APERTURE_FRACTION * apertureD
        val overflow = FramedCutoutLayout.BOTTOM_OVERFLOW_APERTURE_FRACTION * apertureD
        val bounds = AlphaBounds(0.19f, 0.03f, 0.81f, 0.97f, 0.28f)
        val t = FramedCutoutLayout.compute(
            containerPx = s,
            apertureCenterYFraction = cyF,
            apertureDiameterFraction = dF,
            bounds = bounds,
            imageWidthPx = 640,
            imageHeightPx = 640,
            padFraction = 0f
        )
        val personWidth = bounds.width * t.drawWidthPx
        val personHeight = bounds.height * t.drawHeightPx
        val personTop = t.offsetYPx + bounds.top * t.drawHeightPx
        val personBottom = t.offsetYPx + bounds.bottom * t.drawHeightPx
        assertEquals(FramedCutoutLayout.TARGET_FIGURE_HEIGHT_FRACTION * apertureD, personHeight, 1f)
        assertEquals(apertureTop + clearance, personTop, 1f)
        assertEquals(apertureBottom + overflow, personBottom, 1f)
        assertTrue(personWidth < apertureD)
        assertEquals(
            (bounds.width / bounds.height) * FramedCutoutLayout.TARGET_FIGURE_HEIGHT_FRACTION * apertureD,
            personWidth,
            1f
        )
    }

    @Test
    fun geometry_noFaceCoverInvariant_acrossAspectRatios() {
        // For every supported shape/aspect: the person box top (the head)
        // NEVER rises above the head-clearance point inside the aperture —
        // so it can never enter the ornament zone above the ring's inner
        // top edge — and the over-frame strip window (which ends AT the
        // aperture's top edge) can therefore never intersect the person.
        // The bottom always reaches at least the overflow point (torso
        // continues behind the plaque; no glow void at the ring's bottom).
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val apertureD = s * dF
        val apertureTop = s * cyF - apertureD / 2f
        val apertureBottom = apertureTop + apertureD
        val clearance = FramedCutoutLayout.HEAD_CLEARANCE_APERTURE_FRACTION * apertureD
        val overflow = FramedCutoutLayout.BOTTOM_OVERFLOW_APERTURE_FRACTION * apertureD

        val cases = listOf(
            Triple(AlphaBounds(0.05f, 0.02f, 0.95f, 0.98f, 0.15f), 640, 640), // composite-like bust
            Triple(AlphaBounds(0.10f, 0.05f, 0.90f, 0.95f, 0.28f), 480, 640), // portrait source
            Triple(AlphaBounds(0.10f, 0.05f, 0.90f, 0.95f, 0.28f), 640, 480), // landscape source
            Triple(AlphaBounds(0.30f, 0f, 0.70f, 1f, 0.6f), 640, 640), // narrow full body
            Triple(AlphaBounds(0.02f, 0.30f, 0.98f, 0.90f, 0.35f), 640, 640), // wide/short (width cap)
            Triple(AlphaBounds(0.01f, 0.01f, 0.99f, 0.995f, 0.035f), 640, 640), // gate-rejected matte
            Triple(AlphaBounds(0.40f, 0.30f, 0.60f, 0.70f, 0.92f), 640, 640) // small person, deep padding
        )
        for ((bounds, imgW, imgH) in cases) {
            val t = FramedCutoutLayout.compute(
                containerPx = s,
                apertureCenterYFraction = cyF,
                apertureDiameterFraction = dF,
                bounds = bounds,
                imageWidthPx = imgW,
                imageHeightPx = imgH,
                padFraction = 0f
            )
            val personTop = t.offsetYPx + bounds.top * t.drawHeightPx
            val personBottom = t.offsetYPx + bounds.bottom * t.drawHeightPx
            assertTrue(
                "head must stay at/below the clearance point (top=$personTop, point=${apertureTop + clearance})",
                personTop >= apertureTop + clearance - 1f
            )
            // Strip window = [apertureTop - stripPx, apertureTop]; the head
            // is strictly below apertureTop, so the intersection is empty.
            assertTrue(personTop > apertureTop)
            assertEquals(
                FramedCutoutLayout.CROWN_MARGIN_CONTAINER_FRACTION * s,
                t.stripPx, 0.5f
            )
            assertTrue(
                "bottom must reach the overflow point (bottom=$personBottom, point=${apertureBottom + overflow})",
                personBottom >= apertureBottom + overflow - 1f
            )
        }
    }
}
