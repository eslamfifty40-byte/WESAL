package com.wesal.messenger

import com.wesal.messenger.core.util.AlphaBounds
import com.wesal.messenger.core.util.FramedCutoutLayout
import com.wesal.messenger.core.util.FramedCutoutTransform
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure-JVM tests for the framed-cutout layout math, on the royal ADMIN frame geometry
 * (aperture centre Y 0.396, diameter 0.496 of the container).
 *
 * Round-6 geometry (item 10 — replaces the round-4 pop-out spec the owner rejected
 * on device): HEIGHT-FIRST, BOTTOM-ANCHORED, head INSIDE the ring.
 * Round 9 (item 7): the clearance fraction was re-measured on the owner's
 * definitive reference composite and set to 0.03 (overflow unchanged at 0.25).
 * Round 34 (design12 — SUPERSEDES the round-9/12 split): clearance 0.05,
 * overflow -0.08 (the bottom anchors INSIDE the aperture, behind the bottom
 * ornaments), figure height 0.87 x aperture, width cap 1.05 x aperture, and
 * the round-12 width-fill boost REMOVED (the owner's square crop supplies
 * the width). Expectations below are derived from the shipped constants:
 * - person height = aperture x (1 - 0.05 clearance - 0.08) = 0.87 x aperture;
 * - box bottom anchored at apertureBottom - 0.08 x aperture (behind the
 *   frame's bottom ornaments);
 * - box top lands at apertureTop + clearance x aperture (head near the top INSIDE
 *   the ring, clear of the crown ornament zone, ~0.05 x D of glow above it);
 * - rendered width capped at 1.05 x aperture (bottom anchor kept when it binds);
 * - the over-frame strip is just the 2%-of-container crown-margin sliver.
 */
class FramedCutoutLayoutTest {

    private val s = 1000f
    private val cyF = 0.396f
    private val dF = 0.496f
    private val apertureD = s * dF // 496
    private val apertureTop = s * cyF - apertureD / 2f // 148
    private val apertureBottom = apertureTop + apertureD // 644
    private val crown = FramedCutoutLayout.CROWN_MARGIN_CONTAINER_FRACTION * s // 20
    private val clearance = FramedCutoutLayout.HEAD_CLEARANCE_APERTURE_FRACTION * apertureD // 14.88
    private val overflow = FramedCutoutLayout.BOTTOM_OVERFLOW_APERTURE_FRACTION * apertureD // 124
    private val targetPersonH = apertureD - clearance + overflow // 605.12

    private fun compute(bounds: AlphaBounds, imgW: Int, imgH: Int, pad: Float = 0f): FramedCutoutTransform =
        FramedCutoutLayout.compute(
            containerPx = s,
            apertureCenterYFraction = cyF,
            apertureDiameterFraction = dF,
            bounds = bounds,
            imageWidthPx = imgW,
            imageHeightPx = imgH,
            padFraction = pad
        )

    private fun personTop(t: FramedCutoutTransform, box: AlphaBounds): Float =
        t.offsetYPx + box.top * t.drawHeightPx

    private fun personBottom(t: FramedCutoutTransform, box: AlphaBounds): Float =
        t.offsetYPx + box.bottom * t.drawHeightPx

    private fun personHeight(t: FramedCutoutTransform, box: AlphaBounds): Float =
        box.height * t.drawHeightPx

    private fun personWidth(t: FramedCutoutTransform, box: AlphaBounds): Float =
        box.width * t.drawWidthPx

    /** The core invariants: bottom anchored, head inside, figure spans the aperture. */
    private fun assertFillFromBottomHeadInside(t: FramedCutoutTransform, box: AlphaBounds) {
        // Bottom lands ON the anchor point (round 34: 0.08 x aperture ABOVE
        // the aperture's bottom edge, behind the bottom ornaments) — never
        // below it (that would push the waist past the ornaments) and the
        // height-first cases land exactly on it.
        assertTrue(
            "person bottom must reach the anchor point (bottom=${personBottom(t, box)}, point=${apertureBottom + overflow})",
            personBottom(t, box) >= apertureBottom + overflow - 1f
        )
        // Head INSIDE the ring: the box top never rises above the aperture's top
        // edge (no frame ornament can cover face/hair), and with the height-first
        // scale it sits at or below the clearance point.
        assertTrue(
            "person top must stay inside the aperture (top=${personTop(t, box)}, apertureTop=$apertureTop)",
            personTop(t, box) >= apertureTop + clearance - 1f
        )
        // The figure spans the aperture: top at the clearance point (or
        // lower when the width cap shrank the height) and bottom at the
        // anchor, well inside the aperture's height.
        assertTrue(personTop(t, box) <= apertureTop + clearance + 1f || personHeight(t, box) < targetPersonH)
        assertTrue(personBottom(t, box) > apertureTop + clearance)
        // The over-frame strip is only the crown-margin sliver now.
        assertEquals(crown, t.stripPx, 0.5f)
    }

    private fun assertCentredAndAspect(t: FramedCutoutTransform, box: AlphaBounds, imgW: Int, imgH: Int) {
        val personCentreX = t.offsetXPx + (box.left + box.width / 2f) * t.drawWidthPx
        assertEquals(s / 2f, personCentreX, 1f)
        // Draw size is the source scaled uniformly (aspect preserved).
        assertEquals(imgW * t.scale, t.drawWidthPx, 0.5f)
        assertEquals(imgH * t.scale, t.drawHeightPx, 0.5f)
    }

    @Test
    fun compositeLikePerson_fillsApertureFromBottom_headInsideRing() {
        // Person occupies 90% of the canvas width, like the owner's reference composite.
        val bounds = AlphaBounds(0.05f, 0.02f, 0.95f, 0.98f, 0.15f)
        val t = compute(bounds, 640, 640)
        // Height-first: person height is exactly the target (0.87 x aperture).
        assertEquals(targetPersonH, personHeight(t, bounds), 1f)
        assertEquals(targetPersonH / (bounds.height * 640f), t.scale, 0.001f)
        // Head top lands exactly at the clearance point inside the ring.
        assertEquals(apertureTop + clearance, personTop(t, bounds), 1f)
        // Person spans ~0.82 x aperture wide from its own aspect (round 34:
        // no width boost — the owner's square crop supplies the width; a
        // square-cropped bust lands at ~1.0 x by construction of the crop).
        assertTrue(personWidth(t, bounds) > 0.80f * apertureD)
        assertTrue(personWidth(t, bounds) <= FramedCutoutLayout.MAX_WIDTH_APERTURE_FRACTION * apertureD)
        assertFillFromBottomHeadInside(t, bounds)
        assertCentredAndAspect(t, bounds, 640, 640)
    }

    @Test
    fun ownerTightCutout_noBottomVoid_headClearOfCrownZone() {
        // Owner-like tight cutout (80% wide x 95% tall) — the shape that rendered
        // small/raised with a 0.45xD void under the old pop-out math.
        val bounds = AlphaBounds(0.10f, 0.025f, 0.90f, 0.975f, 0.24f)
        val t = compute(bounds, 640, 640)
        assertEquals(targetPersonH, personHeight(t, bounds), 1f)
        assertEquals(apertureTop + clearance, personTop(t, bounds), 1f)
        assertEquals(apertureBottom + overflow, personBottom(t, bounds), 1f)
        assertFillFromBottomHeadInside(t, bounds)
        assertCentredAndAspect(t, bounds, 640, 640)
    }

    @Test
    fun tallFullBody_heightFirstKeepsHeadInsideAndBottomFilled() {
        // Narrow full-body person. Round 34 supersedes the round-12 width
        // fill: NO boost — the figure renders at exactly the design12
        // height (0.87 x aperture), head at the clearance point, bottom on
        // the anchor point, and this very narrow figure stays narrower
        // than the aperture (side glow, like the reference) — the old
        // width-first/guard math that exploded him to 2.1 x aperture is
        // still impossible. Head-inside + bottom-anchored invariants hold.
        val bounds = AlphaBounds(0.30f, 0f, 0.70f, 1f, 0.6f)
        val t = compute(bounds, 640, 640)
        assertEquals(targetPersonH, personHeight(t, bounds), 1f)
        assertEquals(apertureTop + clearance, personTop(t, bounds), 1f)
        assertEquals(apertureBottom + overflow, personBottom(t, bounds), 1f)
        assertTrue(personWidth(t, bounds) < apertureD)
        assertFillFromBottomHeadInside(t, bounds)
        assertCentredAndAspect(t, bounds, 640, 640)
    }

    @Test
    fun wideShortCutout_widthCapBinds_bottomAnchorKept() {
        // Very wide/short box (1.6 x wider than tall): height-first scale would
        // render him ~1.39 x aperture wide; the 1.05 cap binds instead. Height
        // shrinks, the bottom anchor is kept, and the top sits LOWER inside the
        // ring (never above the clearance point, waist still on the anchor).
        val bounds = AlphaBounds(0.02f, 0.30f, 0.98f, 0.90f, 0.35f)
        val t = compute(bounds, 640, 640)
        assertEquals(
            FramedCutoutLayout.MAX_WIDTH_APERTURE_FRACTION * apertureD,
            personWidth(t, bounds),
            1f
        )
        assertTrue(personHeight(t, bounds) < targetPersonH)
        assertEquals(apertureBottom + overflow, personBottom(t, bounds), 1f)
        assertTrue(personTop(t, bounds) > apertureTop + clearance)
        assertFillFromBottomHeadInside(t, bounds)
        assertCentredAndAspect(t, bounds, 640, 640)
    }

    @Test
    fun fullCanvasBounds_fillsFromBottom() {
        // Degenerate case: bounds == whole canvas.
        val bounds = AlphaBounds(0f, 0f, 1f, 1f, 0f)
        val t = compute(bounds, 640, 640)
        assertEquals(targetPersonH / 640f, t.scale, 0.001f)
        assertEquals(apertureBottom + overflow - targetPersonH, t.offsetYPx, 1f)
        assertEquals(apertureTop + clearance, personTop(t, bounds), 1f)
        assertEquals(s / 2f, t.offsetXPx + t.drawWidthPx / 2f, 1f)
        assertFillFromBottomHeadInside(t, bounds)
    }

    @Test
    fun smallPerson_scaledUpToFillFromBottom() {
        // Person is only 20% of the canvas wide / 40% tall (deep transparent
        // padding): the bounds fit scales the PERSON up instead of rendering
        // the padded canvas small inside the ring. Round 34: pure height
        // fit (no width boost) — the person ends up at exactly the target
        // height, head at the clearance point, bottom on the anchor.
        val bounds = AlphaBounds(0.40f, 0.30f, 0.60f, 0.70f, 0.92f)
        val t = compute(bounds, 640, 640)
        assertTrue(t.drawWidthPx.isFinite() && t.drawHeightPx.isFinite())
        assertEquals(targetPersonH, personHeight(t, bounds), 1f)
        assertEquals(apertureTop + clearance, personTop(t, bounds), 1f)
        assertFillFromBottomHeadInside(t, bounds)
        assertCentredAndAspect(t, bounds, 640, 640)
    }

    @Test
    fun defaultPadding_paddedBoxIsWhatLands() {
        val bounds = AlphaBounds(0.05f, 0.02f, 0.95f, 0.98f, 0.15f)
        val padded = bounds.padded(FramedCutoutLayout.DEFAULT_PAD_FRACTION)
        val t = compute(bounds, 640, 640, pad = FramedCutoutLayout.DEFAULT_PAD_FRACTION)
        assertEquals(targetPersonH, personHeight(t, padded), 1f)
        assertFillFromBottomHeadInside(t, padded)
        assertCentredAndAspect(t, padded, 640, 640)
    }

    @Test
    fun nonSquareImage_aspectPreservedAndPersonLands() {
        // Portrait source 480x640, person centred. Round 34 supersedes the
        // round-12 width fill: the height fit alone places the figure —
        // height exactly the design12 target, head at the clearance point,
        // bottom on the anchor; the width follows the source aspect
        // (~0.58 x aperture for this box). Aspect + centring unchanged.
        val bounds = AlphaBounds(0.10f, 0.05f, 0.90f, 0.95f, 0.28f)
        val t = compute(bounds, 480, 640)
        assertEquals(targetPersonH, personHeight(t, bounds), 1f)
        assertEquals(apertureTop + clearance, personTop(t, bounds), 1f)
        assertEquals(apertureBottom + overflow, personBottom(t, bounds), 1f)
        assertFillFromBottomHeadInside(t, bounds)
        assertCentredAndAspect(t, bounds, 480, 640)
    }

    @Test
    fun stripIsOnlyTheCrownMarginSliver() {
        // Round 6: the head no longer pops out, so the over-frame strip window is
        // exactly the crown margin — independent of the person or the frame.
        val bounds = AlphaBounds(0.10f, 0.025f, 0.90f, 0.975f, 0.24f)
        val t = compute(bounds, 640, 640)
        assertEquals(crown, t.stripPx, 0.5f)
        assertTrue(t.stripPx < 0.05f * s)
    }

    // ---- Round 10 (item 9): opaque-photo reference zoom ----

    @Test
    fun opaqueZoom_squareEditorOutput_rendersAtReferenceProportions() {
        // Square source (the crop editor's output shape) into a square
        // aperture disc: Crop fill is 1:1, so the rendered canvas height is
        // exactly OPAQUE_REFERENCE_ZOOM x the disc. Round 34 (design12):
        // the zoom is 0.87 / 0.70 = 1.2429 — the modelled subject (0.70 of
        // the canvas) lands at the design12 figure height, 0.87 x aperture.
        val factor = FramedCutoutLayout.opaqueScaleFactor(800f, 800f, 200f, 200f)
        assertEquals(200f * FramedCutoutLayout.OPAQUE_REFERENCE_ZOOM, 800f * factor, 0.5f)
        assertEquals(1.2429f, FramedCutoutLayout.OPAQUE_REFERENCE_ZOOM, 0.001f)
        assertEquals(
            FramedCutoutLayout.TARGET_FIGURE_HEIGHT_FRACTION /
                FramedCutoutLayout.OPAQUE_SUBJECT_HEIGHT_FRACTION,
            FramedCutoutLayout.OPAQUE_REFERENCE_ZOOM,
            0.001f
        )
    }

    @Test
    fun opaqueZoom_isUniformCropFillTimesZoom() {
        // Portrait source 750x1000 into a 200x200 disc: Crop fill is
        // width-driven (200/750); the zoom multiplies it uniformly, so the
        // aspect is preserved and both dimensions exceed the disc (the
        // overflow is what the circle clips).
        val factor = FramedCutoutLayout.opaqueScaleFactor(750f, 1000f, 200f, 200f)
        assertEquals((200f / 750f) * FramedCutoutLayout.OPAQUE_REFERENCE_ZOOM, factor, 0.001f)
        assertTrue(750f * factor >= 200f)
        assertTrue(1000f * factor >= 200f)
    }

    @Test
    fun opaqueZoom_degenerateSource_staysFinite() {
        val factor = FramedCutoutLayout.opaqueScaleFactor(0f, 0f, 200f, 200f)
        assertTrue(factor.isFinite() && factor > 0f)
    }

    // ------------------------------------------------------------------
    // Round 11 (item 7): subject-aware opaque fit. The r10 canvas zoom
    // rendered the owner's figure at ~0.84x aperture (measured); the
    // subject fit must land the FIGURE at the reference figure height
    // with the reference head clearance for the measured subject model.
    // Round 34 (design12): the reference split is now 0.87 figure height /
    // 0.05 clearance / -0.08 bottom anchor, all derived from the layout
    // constants (TARGET_FIGURE_HEIGHT_FRACTION et al).
    // ------------------------------------------------------------------

    @Test
    fun opaqueSubjectFit_measuredModel_reproducesReferenceSplit() {
        // Square editor output (1000x1000) into a 200x200 aperture box.
        val fit = FramedCutoutLayout.opaqueSubjectFit(1000f, 1000f, 200f, 200f)
        val renderedH = 1000f * fit.scale
        // Subject (figure) height = 0.70 of canvas -> must render at the
        // target figure height (0.87x the aperture under design12).
        val figureH = FramedCutoutLayout.OPAQUE_SUBJECT_HEIGHT_FRACTION * renderedH
        assertEquals(FramedCutoutLayout.TARGET_FIGURE_HEIGHT_FRACTION * 200f, figureH, 0.5f)
        // Reconstruct the drawn offset from the bias: offset = (dstH - renderedH) * (bias+1)/2.
        val offsetY = (200f - renderedH) * (fit.biasY + 1f) / 2f
        // Subject top in the source sits at (centre - height/2) = 0.44 - 0.35 = 0.09 of canvas.
        val subjectTopSrcFrac = FramedCutoutLayout.OPAQUE_SUBJECT_CENTER_Y_FRACTION -
            FramedCutoutLayout.OPAQUE_SUBJECT_HEIGHT_FRACTION / 2f
        val figureTop = offsetY + subjectTopSrcFrac * renderedH
        val figureBottom = figureTop + figureH
        // Head clearance = 0.05x aperture below the aperture top; bottom
        // anchors at 0.08x aperture ABOVE the aperture's bottom edge.
        assertEquals(FramedCutoutLayout.HEAD_CLEARANCE_APERTURE_FRACTION * 200f, figureTop, 0.5f)
        assertEquals(
            200f + FramedCutoutLayout.BOTTOM_OVERFLOW_APERTURE_FRACTION * 200f,
            figureBottom,
            0.5f
        )
        // Zoom vs plain Crop fill (0.2): 0.87 / 0.70 = ~1.2429.
        assertEquals(
            FramedCutoutLayout.TARGET_FIGURE_HEIGHT_FRACTION / 0.70f,
            fit.zoomVsCrop,
            0.01f
        )
    }

    @Test
    fun opaqueSubjectFit_neverBelowCropFill_andBiasClamped() {
        // A very tall thin source: Crop fill is height-driven; the subject
        // fit must still cover the disc and keep the bias inside [-1, 1].
        val fit = FramedCutoutLayout.opaqueSubjectFit(400f, 2000f, 200f, 200f)
        val cropFill = maxOf(200f / 400f, 200f / 2000f)
        assertTrue(fit.scale >= cropFill)
        assertTrue(400f * fit.scale >= 200f && 2000f * fit.scale >= 200f)
        assertTrue(fit.biasY in -1f..1f)
        assertTrue(fit.zoomVsCrop <= FramedCutoutLayout.OPAQUE_MAX_ZOOM_VS_CROP + 0.001f)
    }

    @Test
    fun opaqueSubjectFit_degenerateSource_staysFinite() {
        val fit = FramedCutoutLayout.opaqueSubjectFit(0f, 0f, 200f, 200f)
        assertTrue(fit.scale.isFinite() && fit.scale > 0f)
        assertTrue(fit.biasY in -1f..1f)
    }
}
