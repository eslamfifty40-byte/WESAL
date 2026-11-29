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

    @Test
    fun bottomPopOutBand_referenceTransform_spansCentreLineToFigureBottom() {
        // Royal reference frame; composite-like bust fitted by compute().
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val apertureD = s * dF
        val apertureBottom = s * cyF + apertureD / 2f // 644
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
        val band = FramedCutoutLayout.bottomPopOutBandPx(
            containerPx = s,
            apertureCenterYFraction = cyF,
            apertureDiameterFraction = dF,
            transform = t
        )
        assertNotNull(band)
        // Band top is the aperture's centre line (above it the ring stays in
        // front of the figure); band bottom is the rendered bitmap's bottom
        // edge — past the aperture's bottom edge, i.e. the torso genuinely
        // exits the ring — and never past the container.
        assertEquals(s * cyF, band!!.first, 0.5f)
        assertEquals(t.offsetYPx + t.drawHeightPx, band.second, 0.5f)
        assertTrue(band.second > apertureBottom)
        assertTrue(band.second <= s)
    }

    @Test
    fun bottomPopOutBand_widthBoostedFigure_overflowsFurther() {
        // When the width fill boosts the scale, the bottom anchor switches
        // to the head clearance and the figure overflows FURTHER behind —
        // now in front of — the frame's bottom: the band must follow the
        // transform, not the nominal 0.25 overflow point.
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val apertureD = s * dF
        val apertureBottom = s * cyF + apertureD / 2f
        val overflowPoint = apertureBottom +
            FramedCutoutLayout.BOTTOM_OVERFLOW_APERTURE_FRACTION * apertureD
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
        val band = FramedCutoutLayout.bottomPopOutBandPx(
            containerPx = s,
            apertureCenterYFraction = cyF,
            apertureDiameterFraction = dF,
            transform = t
        )
        assertNotNull(band)
        assertTrue(band!!.second > overflowPoint)
    }

    @Test
    fun bottomPopOutBand_noOverflow_returnsNull_andHugeFigure_clampsToContainer() {
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val tiny = com.wesal.messenger.core.util.FramedCutoutTransform(
            scale = 1f, drawWidthPx = 100f, drawHeightPx = 100f,
            offsetXPx = 0f, offsetYPx = 0f, stripPx = 20f
        )
        assertNull(
            FramedCutoutLayout.bottomPopOutBandPx(
                containerPx = s,
                apertureCenterYFraction = cyF,
                apertureDiameterFraction = dF,
                transform = tiny
            )
        )
        val huge = com.wesal.messenger.core.util.FramedCutoutTransform(
            scale = 3f, drawWidthPx = 1900f, drawHeightPx = 1900f,
            offsetXPx = 0f, offsetYPx = 100f, stripPx = 20f
        )
        val band = FramedCutoutLayout.bottomPopOutBandPx(
            containerPx = s,
            apertureCenterYFraction = cyF,
            apertureDiameterFraction = dF,
            transform = huge
        )
        assertNotNull(band)
        assertEquals(s, band!!.second, 0.5f)
    }

    // ---- opaqueFitApplies: the r33 unification ----

    @Test
    fun opaqueFit_appliesToEveryFramedOpaquePhoto_includingUserFramed() {
        // The logic deliberately takes no isUserFramed input: a framed
        // opaque photo gets the reference subject fit whether or not it
        // carries a saved user crop (the r9/r13 exclusion was the settings
        // header's small-figure divergence).
        assertTrue(FramedAvatarPathLogic.opaqueFitApplies(hasFrame = true, cutoutForRender = false))
        assertFalse(FramedAvatarPathLogic.opaqueFitApplies(hasFrame = true, cutoutForRender = true))
        assertFalse(FramedAvatarPathLogic.opaqueFitApplies(hasFrame = false, cutoutForRender = false))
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
        // Reference split, exactly: head at +0.03 x aperture, bottom at
        // aperture bottom + 0.25 x aperture, height 1.22 x aperture.
        assertEquals(apertureTop + clearance, personTop, 1f)
        assertEquals(apertureBottom + overflow, personBottom, 1f)
        assertEquals(1.22f * apertureD, personHeight, 1f)
        // Width inside the accepted band-or-above region for a wide bust:
        // at least the 0.92 shoulder span, never past the 1.35 cap.
        assertTrue(personWidth >= 0.92f * apertureD)
        assertTrue(personWidth <= FramedCutoutLayout.MAX_WIDTH_APERTURE_FRACTION * apertureD)
    }

    @Test
    fun geometry_narrowBust_widthFillLandsInTheAcceptedBand() {
        // The r12 owner bust shape (box 0.62 wide x 0.94 tall) on the royal
        // reference frame: the width fill raises the scale until the figure
        // spans TARGET_MIN_WIDTH_FRACTION (1.02) of the aperture — the top
        // of the owner's accepted 0.92–1.02 band — head pinned at the
        // clearance point.
        val s = 1000f
        val cyF = 0.396f
        val dF = 0.496f
        val apertureD = s * dF // 496
        val apertureTop = s * cyF - apertureD / 2f // 148
        val clearance = FramedCutoutLayout.HEAD_CLEARANCE_APERTURE_FRACTION * apertureD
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
        val personTop = t.offsetYPx + bounds.top * t.drawHeightPx
        assertEquals(FramedCutoutLayout.TARGET_MIN_WIDTH_FRACTION * apertureD, personWidth, 1f)
        assertTrue(personWidth >= 0.92f * apertureD && personWidth <= 1.02f * apertureD + 1f)
        assertEquals(apertureTop + clearance, personTop, 1f)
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
