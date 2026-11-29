package com.wesal.messenger.core.util

/**
 * Placement of a background-removed (cutout) photo inside a frame's aperture, computed
 * from the person's measured alpha bounds instead of the padded canvas (round-3 fix).
 *
 * The transform maps the SOURCE bitmap into the avatar container: draw the bitmap at
 * [FramedCutoutTransform.drawWidthPx] x [FramedCutoutTransform.drawHeightPx], translated
 * by ([FramedCutoutTransform.offsetXPx], [FramedCutoutTransform.offsetYPx]) relative to
 * the container's top-left. Both clip windows (aperture circle under the frame, safety
 * strip over it) render with this same transform, so the figure stays coherent across
 * the frame's ring.
 *
 * ROUND-6 GEOMETRY (item 10 — supersedes the round-3/4 "head pop-out" spec, which the
 * owner rejected on device: the pop-out lifted the whole figure, shrank the body and
 * left a dark void inside the ring below the body). The new fit mirrors the owner's
 * reference composite, measured on the 1536x1536 composite itself:
 * - the person's hair top sits essentially AT the aperture's top inner edge
 *   (clearance ~0.00-0.03 of the aperture diameter), INSIDE the ring — the frame's
 *   crown ornament lives entirely above that edge and never crosses the face/hair;
 * - the torso fills the aperture from the bottom up and continues BELOW the
 *   aperture's bottom edge, behind the frame's bottom artwork (shield/plaque), so
 *   there is no void anywhere inside the ring;
 * - at the shoulders the torso spans ~0.92 of the aperture diameter.
 *
 * Fit rule derived from those proportions:
 * - HEIGHT-FIRST, BOTTOM-ANCHORED: the rendered person height is
 *   aperture x (1 - [HEAD_CLEARANCE_APERTURE_FRACTION] + [BOTTOM_OVERFLOW_APERTURE_FRACTION])
 *   = 1.15 x aperture; the bounding-box BOTTOM is anchored at
 *   apertureBottom + [BOTTOM_OVERFLOW_APERTURE_FRACTION] x aperture and the box top
 *   therefore lands exactly [HEAD_CLEARANCE_APERTURE_FRACTION] x aperture below the
 *   aperture's top edge — head inside the ring, clear of the crown zone.
 * - WIDTH CAP: a very wide/short cutout is not zoomed past
 *   [MAX_WIDTH_APERTURE_FRACTION] x aperture wide; when the cap binds the height
 *   shrinks instead and the bottom anchor is kept (top sits lower, still inside —
 *   never a bottom void, never a head in the ornament zone).
 * - The over-frame strip window shrinks to a crown-margin sliver
 *   ([CROWN_MARGIN_CONTAINER_FRACTION]): with the head inside the ring it normally
 *   renders nothing; it only keeps a feather of hair from being shaved if the pad
 *   ever pushes the box top a hair above the aperture edge.
 *
 * Measured before/after on the owner's own screenshot (931x2048, royal frame,
 * container ~285px, aperture D ~141px, aperture top ~702px, bottom ~844px):
 * BEFORE (pop-out math): person top ~663px (0.28xD ABOVE the aperture top, in the
 * crown zone), person bottom ~780px -> void of ~64px = 0.45xD of bare glow disc
 * inside the ring below the body; rendered person height ~0.83xD.
 * AFTER (this math): person top = apertureTop + 0.10xD, person bottom =
 * apertureBottom + 0.25xD (behind the plaque), rendered height 1.15xD, void = 0.
 * ROUND 9 (item 7): clearance re-measured on the owner's definitive reference
 * composite and set to 0.03xD (see HEAD_CLEARANCE_APERTURE_FRACTION): person
 * top = apertureTop + 0.03xD, bottom unchanged, rendered height 1.22xD.
 *
 * ROUND 34 (owner's design12 spec, 2026-11-29 — supersedes the round-9 split):
 * the photo is cropped FIRST to his «صورة 1» square (head→waist), then fitted
 * per frame from the measured [FrameApertureCatalog]: figure height
 * 0.87 x aperture height, head ~0.18 x aperture D fully inside with ~0.05 x D
 * of clear glow above it, and the figure's bottom anchored ~0.08 x aperture
 * height ABOVE the aperture's bottom edge, behind the frame's bottom
 * ornaments. The round-12 width-fill boost is REMOVED — the square crop
 * supplies the width (figure ~1.0 x aperture wide at the shoulders), and the
 * width cap tightens to 1.05 x aperture width. The bottom pop-out window is
 * no longer a full-width band: it is clipped to the RING BAND itself (see
 * [ringBandPopOut]) so no limb can ever render severed in open space — the
 * owner's «بلاش قطع الايد دا» rule.
 *
 * Pure math, no Android classes — unit-tested on the JVM.
 */
data class FramedCutoutTransform(
    /** Bitmap px -> container px scale factor (uniform, aspect-preserving). */
    val scale: Float,
    val drawWidthPx: Float,
    val drawHeightPx: Float,
    val offsetXPx: Float,
    val offsetYPx: Float,
    /**
     * Height (container px) of the over-frame safety-strip clip window. Round 6:
     * just the crown margin — the head renders INSIDE the aperture, so the strip
     * is a sliver that normally shows nothing.
     */
    val stripPx: Float
)

object FramedCutoutLayout {

    /** Safety pad added around the measured person box before fitting (fraction of canvas). */
    const val DEFAULT_PAD_FRACTION = 0.02f

    /**
     * Round 6: the person's bounding-box top lands this far (fraction of the
     * aperture diameter) BELOW the aperture's top inner edge — head near the top
     * INSIDE the ring, clear of the crown/ornament zone above the ring.
     * Reference composite: ~0.00-0.03. Raised to 0.10 on the owner's explicit
     * demand (2026-11-27, zoomed screenshot): the frame must NEVER touch the
     * face or the hair — 0.10 keeps the hair fully clear of the ring's inner
     * ornament band (incl. the flame wisps that lick inside the aperture)
     * even under zoom, at the cost of a slightly smaller figure.
     *
     * Round 9 (item 7): the owner superseded the 0.10 with his DEFINITIVE
     * reference composite (2026-11-27 15:11, the royal crest with the suited
     * man): measured on that 1536x1536 image against the crest aperture
     * (centre 0.396, diameter 0.496 -> top 0.148, bottom 0.644 of the height),
     * the hair top sits ~0.16 of the height = ~0.02-0.04 of the aperture BELOW
     * its top inner edge, and the figure's bottom (behind the shield/plaque)
     * lands ~0.75-0.78 = ~0.24 of the aperture BELOW its bottom edge. So the
     * reference split is clearance ~0.03 / overflow ~0.25 / total height
     * ~1.22 x aperture. The 0.10 clearance pushed the whole figure 0.07 x
     * aperture too low (visible glow gap above the hair — the owner's
     * "أبعاد الصورة مش متظبطة" complaint), so clearance returns to the
     * reference value 0.03; overflow already matched at 0.25 and is unchanged.
     *
     * Round 34 (design12): clearance is 0.05 — the owner's final composite
     * keeps ~0.05 x D of clear glow above the hair, the head fully inside.
     */
    const val HEAD_CLEARANCE_APERTURE_FRACTION = 0.05f

    /**
     * Round 6: the person's bounding-box bottom lands this far (fraction of the
     * aperture diameter) BELOW the aperture's bottom edge, so the torso continues
     * behind the frame's bottom artwork (shield/plaque) exactly like the
     * reference composite and the aperture's bottom is never a void.
     *
     * Round 34 (design12): NEGATIVE — the bottom anchors 0.08 x aperture
     * height ABOVE the aperture's bottom edge, behind the bottom ornaments
     * (shield/plaque zone). With clearance 0.05 the figure height is
     * 1 - 0.05 - 0.08 = 0.87 x aperture height, the design12 ratio.
     */
    const val BOTTOM_OVERFLOW_APERTURE_FRACTION = -0.08f

    /**
     * Round 6: cap on the rendered person width (fraction of the aperture
     * diameter). Height-first fitting of a very wide/short cutout would
     * otherwise zoom it past the ring's sides.
     *
     * Round 34: tightened 1.35 -> 1.05 — in the design12 composition the
     * figure's width is ~1.0 x the aperture width (torso fills the opening
     * edge-to-edge, arms crossing over the ring band at the lower sides).
     */
    const val MAX_WIDTH_APERTURE_FRACTION = 1.05f

    /**
     * Extra window height above the aperture's top edge (fraction of container):
     * the round-6 safety strip. The head is placed inside the ring, so this
     * sliver normally renders nothing.
     */
    const val CROWN_MARGIN_CONTAINER_FRACTION = 0.02f

    /**
     * Round 10 (item 9): zoom applied to OPAQUE photos inside a frame's
     * aperture, on top of the plain Crop fill. An opaque photo (e.g. the
     * crop editor's glow-background output — alpha-bounds verdict
     * NOT_A_CUTOUT) used to render with plain Crop/TopCenter: the photo
     * canvas exactly filled the disc, so the person sat at whatever size
     * the source framing left — visibly smaller than the reference
     * composite. An opaque rectangle cannot overflow the ring like a
     * cutout (its corners would paint over the frame art), so the
     * reference proportions are reproduced INSIDE the disc instead.
     *
     * Round 34 (design12): the value is now TARGET_FIGURE_HEIGHT_FRACTION
     * (0.87) / OPAQUE_SUBJECT_HEIGHT_FRACTION (0.70) = 1.2429 — the canvas
     * zoom that renders the modelled editor-canvas subject (0.70 of the
     * canvas) at exactly the design12 figure height (0.87 x aperture).
     * The subject-aware [opaqueSubjectFit] remains the primary path; this
     * constant only backs the legacy [opaqueScaleFactor] helper.
     */
    const val OPAQUE_REFERENCE_ZOOM = 1.2429f

    /**
     * Round 10 (item 9): the uniform scale factor for an opaque framed
     * photo — Crop fill of the destination box, multiplied by
     * [OPAQUE_REFERENCE_ZOOM]. Pure math for the JVM tests; the Compose
     * side wraps it in a ContentScale.
     */
    fun opaqueScaleFactor(srcW: Float, srcH: Float, dstW: Float, dstH: Float): Float {
        val safeSrcW = srcW.coerceAtLeast(1f)
        val safeSrcH = srcH.coerceAtLeast(1f)
        val cropFill = maxOf(dstW / safeSrcW, dstH / safeSrcH)
        return cropFill * OPAQUE_REFERENCE_ZOOM
    }

    // ------------------------------------------------------------------
    // Round 11 (item 7): SUBJECT-AWARE fit for opaque framed photos.
    //
    // Why the round-10 zoom was not enough (MEASURED on the owner's own
    // screenshots, 2026-11-27): in his r10 profile screenshot the framed
    // figure spans only ~0.84x the aperture height with ~0.11x aperture of
    // head clearance, vs the reference composite's 1.22x / 0.03x. The 1.22x
    // canvas zoom WAS applying — but zooming the whole canvas by 1.22 only
    // scales the FIGURE by 1.22 too, and in his editor-style avatar output
    // the figure occupies only ~0.70 of the canvas height (the rest is
    // glow backdrop above/below), so the figure landed at 0.70 x 1.22 =
    // 0.85x aperture. Closing the gap requires fitting the SUBJECT, not
    // the canvas:
    //
    // Subject model for opaque editor-style avatar output (measured from
    // the owner's saved avatar style — centred subject on a baked glow
    // backdrop): the figure spans [OPAQUE_SUBJECT_HEIGHT_FRACTION] of the
    // canvas height, its centre at [OPAQUE_SUBJECT_CENTER_Y_FRACTION] of
    // the canvas height. The fit then solves for the uniform scale that
    // renders the SUBJECT at the reference figure height
    // (1 - clearance + overflow, the same total the cutout fit targets)
    // and the vertical bias that places the subject's centre at the
    // reference figure centre. Round 34 (design12): the split is now
    // clearance 0.05 / overflow -0.08 / total 0.87 — for the measured
    // model case the fit reproduces it exactly: figure top at +0.05x
    // aperture height, figure bottom 0.08x above the aperture's bottom.
    // ------------------------------------------------------------------

    /** Subject height as a fraction of an opaque editor-output canvas height. */
    const val OPAQUE_SUBJECT_HEIGHT_FRACTION = 0.70f

    /** Subject centre height as a fraction of an opaque editor-output canvas height. */
    const val OPAQUE_SUBJECT_CENTER_Y_FRACTION = 0.44f

    /** Hard cap on the subject fit's zoom relative to the plain Crop fill. */
    const val OPAQUE_MAX_ZOOM_VS_CROP = 2.6f

    /** Reference figure height in aperture diameters (clearance/overflow split above). */
    val TARGET_FIGURE_HEIGHT_FRACTION: Float =
        1f - HEAD_CLEARANCE_APERTURE_FRACTION + BOTTOM_OVERFLOW_APERTURE_FRACTION

    /** Reference figure centre, as a fraction of the aperture from its top edge. */
    val TARGET_FIGURE_CENTER_Y_FRACTION: Float =
        HEAD_CLEARANCE_APERTURE_FRACTION + TARGET_FIGURE_HEIGHT_FRACTION / 2f

    // Round 34: the round-12 width-fill boost (TARGET_MIN_WIDTH_FRACTION /
    // MAX_WIDTH_FILL_BOOST) is REMOVED. It existed to widen narrow busts
    // under the old 1.22x height spec; under design12 the photo is cropped
    // to the owner's square (head→waist, sides at the figure) BEFORE the
    // fit, so the crop itself supplies the width and a boost would only
    // push the head out of its clearance or the waist past its anchor.

    /** Decode oversampling for the subject fit (the fit zooms past the r10 1.22x). */
    const val OPAQUE_SUBJECT_DECODE_OVERSAMPLE = 2f

    /** Result of [opaqueSubjectFit]: the uniform scale plus the vertical bias. */
    data class OpaqueSubjectFit(
        /** Bitmap px -> destination px uniform scale factor. */
        val scale: Float,
        /**
         * Vertical alignment bias in [-1, 1] (-1 = top, +1 = bottom) that
         * positions the scaled bitmap so the subject centre lands on the
         * reference figure centre. Horizontal placement stays centred.
         */
        val biasY: Float,
        /** [scale] relative to the plain Crop fill — drives decode sizing. */
        val zoomVsCrop: Float
    )

    /**
     * Subject-aware fit for an OPAQUE photo rendered into a frame's
     * aperture (the destination box IS the aperture box in the avatar
     * renderer). Never scales below the Crop fill (the disc must stay
     * covered) and never past [OPAQUE_MAX_ZOOM_VS_CROP] times it.
     */
    fun opaqueSubjectFit(srcW: Float, srcH: Float, dstW: Float, dstH: Float): OpaqueSubjectFit {
        val safeSrcW = srcW.coerceAtLeast(1f)
        val safeSrcH = srcH.coerceAtLeast(1f)
        val safeDstW = dstW.coerceAtLeast(1f)
        val safeDstH = dstH.coerceAtLeast(1f)
        val cropScale = maxOf(safeDstW / safeSrcW, safeDstH / safeSrcH)
        val subjectSrcH = OPAQUE_SUBJECT_HEIGHT_FRACTION * safeSrcH
        val targetScale = TARGET_FIGURE_HEIGHT_FRACTION * safeDstH / subjectSrcH
        val scale = targetScale.coerceIn(cropScale, cropScale * OPAQUE_MAX_ZOOM_VS_CROP)
        val renderedH = safeSrcH * scale
        // Offset (dst px, relative to the dst top) that puts the subject
        // centre on the reference figure centre.
        val offsetY = TARGET_FIGURE_CENTER_Y_FRACTION * safeDstH -
            OPAQUE_SUBJECT_CENTER_Y_FRACTION * renderedH
        // Convert the offset to an Alignment bias: offset = (dstH - renderedH) * (bias + 1) / 2.
        val slack = safeDstH - renderedH
        val biasY = if (slack == 0f) {
            0f
        } else {
            (2f * offsetY / slack - 1f).coerceIn(-1f, 1f)
        }
        return OpaqueSubjectFit(
            scale = scale,
            biasY = biasY,
            zoomVsCrop = if (cropScale > 0f) scale / cropScale else 1f
        )
    }

    /**
     * Round-frame convenience overload (round apertures are centred at
     * x = 0.5 with width = height = diameter). Delegates to the full
     * aperture-rect overload below.
     */
    fun compute(
        containerPx: Float,
        apertureCenterYFraction: Float,
        apertureDiameterFraction: Float,
        bounds: AlphaBounds,
        imageWidthPx: Int,
        imageHeightPx: Int,
        padFraction: Float = DEFAULT_PAD_FRACTION
    ): FramedCutoutTransform = compute(
        containerPx = containerPx,
        apertureCenterXFraction = 0.5f,
        apertureCenterYFraction = apertureCenterYFraction,
        apertureWidthFraction = apertureDiameterFraction,
        apertureHeightFraction = apertureDiameterFraction,
        bounds = bounds,
        imageWidthPx = imageWidthPx,
        imageHeightPx = imageHeightPx,
        padFraction = padFraction
    )

    /**
     * Round 34: the design12 fit against a frame's measured aperture RECT
     * (centre-X / centre-Y / width / height from [FrameApertureCatalog]).
     * Vertical fractions (head clearance, bottom anchor, target height)
     * scale on the aperture HEIGHT; the width cap scales on its WIDTH —
     * for round frames the two are equal and this reduces to the historic
     * behaviour with the design12 split (0.05 / -0.08 / 0.87).
     */
    fun compute(
        containerPx: Float,
        apertureCenterXFraction: Float,
        apertureCenterYFraction: Float,
        apertureWidthFraction: Float,
        apertureHeightFraction: Float,
        bounds: AlphaBounds,
        imageWidthPx: Int,
        imageHeightPx: Int,
        padFraction: Float = DEFAULT_PAD_FRACTION
    ): FramedCutoutTransform {
        val imgW = imageWidthPx.coerceAtLeast(1).toFloat()
        val imgH = imageHeightPx.coerceAtLeast(1).toFloat()
        val b = bounds.padded(padFraction)

        val apertureW = containerPx * apertureWidthFraction
        val apertureH = containerPx * apertureHeightFraction
        val apertureTop = containerPx * apertureCenterYFraction - apertureH / 2f
        val apertureBottom = apertureTop + apertureH
        val apertureCenterX = containerPx * apertureCenterXFraction

        val boxW = (b.width * imgW).coerceAtLeast(1f)
        val boxH = (b.height * imgH).coerceAtLeast(1f)

        // Height-first fit (design12): the person spans from the
        // head-clearance point just inside the aperture's top edge to the
        // anchor point 0.08 x aperture height ABOVE its bottom edge —
        // 0.87 x aperture height in total (1 - 0.05 clearance - 0.08).
        val targetPersonH = apertureH *
            (1f - HEAD_CLEARANCE_APERTURE_FRACTION + BOTTOM_OVERFLOW_APERTURE_FRACTION)
        var scale = targetPersonH / boxH

        // Width cap: a wide/short cutout must not be zoomed past the
        // ring's sides (r34: 1.05 x aperture width). When the cap binds,
        // the height shrinks and the bottom anchor (below) is kept, so
        // the top sits lower inside the ring — the head never enters the
        // ornament zone and the waist stays behind the bottom ornaments.
        val maxPersonW = MAX_WIDTH_APERTURE_FRACTION * apertureW
        if (boxW * scale > maxPersonW) {
            scale = maxPersonW / boxW
        }

        val drawW = imgW * scale
        val drawH = imgH * scale

        // Bounding box horizontally centred on the APERTURE centre
        // (r34: not necessarily the container centre — admin_32's
        // aperture sits at x = 0.40).
        val offsetX = apertureCenterX - (b.left * drawW + (b.width * drawW) / 2f)
        // BOTTOM-ANCHORED: the bounding-box bottom lands at the anchor
        // point (aperture bottom + overflow x aperture height; r34's
        // overflow is negative, so the anchor sits INSIDE the aperture,
        // behind the bottom ornaments), and with the height-first scale
        // the box top then lands exactly at apertureTop + HEAD_CLEARANCE
        // x aperture height — head inside, clear glow above it.
        val offsetY =
            (apertureBottom + BOTTOM_OVERFLOW_APERTURE_FRACTION * apertureH) - b.bottom * drawH

        return FramedCutoutTransform(
            scale = scale,
            drawWidthPx = drawW,
            drawHeightPx = drawH,
            offsetXPx = offsetX,
            offsetYPx = offsetY,
            // Safety sliver only (round 6): the head is inside the ring now.
            stripPx = CROWN_MARGIN_CONTAINER_FRACTION * containerPx
        )
    }

    /**
     * Round 34: outer radius of the pop-out RING BAND, as a multiple of the
     * aperture's half-extents. Matches the renderer's shine-ring factor
     * (the visible metal band of a typical frame): figure pixels may render
     * over the frame only between the aperture edge (1.0) and this factor;
     * anything further out stays BEHIND the frame artwork.
     */
    const val RING_BAND_OUTER_FACTOR = 1.24f

    /**
     * Round 34 (owner, 2026-11-29: «بلاش قطع الايد دا» — NO ARM-CUTTING):
     * the bottom pop-out window, re-specified. Round 33's window was the
     * full-width band below the aperture's centre line minus the circle,
     * extending to the bitmap's bottom edge — on the owner's own photo it
     * drew his crossed arm hanging over the frame's ribbon in open space,
     * reading as a severed limb. The window is now the RING BAND ONLY:
     * the annulus between the aperture edge and [RING_BAND_OUTER_FACTOR] x
     * the aperture, BOTTOM HALF only (at the top the crown stays in front
     * of the head). The crossed arm stays whole over the ring's bottom
     * arc; whatever passes the ring's outer edge goes behind the frame's
     * own artwork (lions/ribbon), exactly like the reference composite.
     * For DIAMOND apertures the band is the region between the aperture
     * diamond and its x1.24 scaling, bottom half.
     *
     * The renderer builds its clip path from these parameters; [contains]
     * is the pure point test the JVM tests pin.
     */
    data class RingBandPopOut(
        val centerXPx: Float,
        val centerYPx: Float,
        val innerWidthPx: Float,
        val innerHeightPx: Float,
        val outerFactor: Float,
        val shape: ApertureShape
    ) {
        /** True when (xPx, yPx) lies in the band: outside the aperture,
         *  inside the scaled outer edge, and not above the centre line. */
        fun contains(xPx: Float, yPx: Float): Boolean {
            if (yPx < centerYPx) return false
            val halfW = innerWidthPx / 2f
            val halfH = innerHeightPx / 2f
            if (halfW <= 0f || halfH <= 0f) return false
            val nx = (xPx - centerXPx) / halfW
            val ny = (yPx - centerYPx) / halfH
            return when (shape) {
                ApertureShape.CIRCLE -> {
                    val r2 = nx * nx + ny * ny
                    r2 >= 1f && r2 <= outerFactor * outerFactor
                }
                ApertureShape.DIAMOND -> {
                    val d = kotlin.math.abs(nx) + kotlin.math.abs(ny)
                    d >= 1f && d <= outerFactor
                }
            }
        }
    }

    /**
     * The pop-out band for a frame's measured [aperture] and the figure's
     * [transform], or null when the figure never reaches the band (its
     * rendered bottom stays above the aperture's centre line — nothing
     * crosses the ring's lower arc, so there is nothing to pop out).
     */
    fun ringBandPopOut(
        containerPx: Float,
        aperture: FrameAperture,
        transform: FramedCutoutTransform
    ): RingBandPopOut? {
        val centerX = containerPx * aperture.centerXFraction
        val centerY = containerPx * aperture.centerYFraction
        val figureBottom = transform.offsetYPx + transform.drawHeightPx
        if (figureBottom <= centerY) return null
        return RingBandPopOut(
            centerXPx = centerX,
            centerYPx = centerY,
            innerWidthPx = containerPx * aperture.widthFraction,
            innerHeightPx = containerPx * aperture.heightFraction,
            outerFactor = RING_BAND_OUTER_FACTOR,
            shape = aperture.shape
        )
    }
}
