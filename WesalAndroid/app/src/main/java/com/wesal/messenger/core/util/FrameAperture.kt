package com.wesal.messenger.core.util

/**
 * Round 34: the MEASURED aperture geometry of one frame — where its opening
 * actually sits in the artwork, per frame, never a shared guess.
 *
 * Why this exists: apertures vary far beyond the old centre-Y + diameter
 * model. The 34 frames the owner supplied on 2026-11-29 alone span
 * 0.363–0.496 of canvas (round ADMIN set) and 0.49–0.66 (diamond set), the
 * diamond openings are not circles at all, and a few centres sit off the
 * horizontal middle (diamond_17 at cx 0.515). One fixed placement renders
 * most frames wrong, which is the whole defect this round closes.
 *
 * Fractions are of the frame canvas (square): [centerXFraction] /
 * [centerYFraction] locate the opening's centre, [widthFraction] /
 * [heightFraction] its bounding box. For [ApertureShape.CIRCLE] width ==
 * height == the disc diameter. For [ApertureShape.DIAMOND] the box bounds
 * the diamond (vertices on the box edges' midpoints).
 *
 * Measurement provenance (hidden_audit/FIXLOG_R34.md): existing frames were
 * measured from their alpha channels — the enclosed transparent component's
 * bounding box where the opening is a clean enclosed region, arbitrated by a
 * 720-ray radial inner-edge fit where ornament gaps connect the opening to
 * the exterior; the new frames come from mapping.json, measured the same
 * component way on the owner's cleaned 1600x1600 masters and verified on
 * contact sheets.
 */
enum class ApertureShape {
    CIRCLE,
    DIAMOND
}

data class FrameAperture(
    val centerXFraction: Float,
    val centerYFraction: Float,
    val widthFraction: Float,
    val heightFraction: Float,
    val shape: ApertureShape
) {
    /** Horizontal centre offset from the canvas middle (fraction of canvas). */
    val offsetXFraction: Float get() = centerXFraction - 0.5f

    /** Vertical centre offset from the canvas middle (fraction of canvas). */
    val offsetYFraction: Float get() = centerYFraction - 0.5f

    companion object {
        /** The pre-r34 model: centred circle of the given diameter at the given height. */
        fun legacyCircle(centerYFraction: Float, diameterFraction: Float): FrameAperture =
            FrameAperture(
                centerXFraction = 0.5f,
                centerYFraction = centerYFraction,
                widthFraction = diameterFraction,
                heightFraction = diameterFraction,
                shape = ApertureShape.CIRCLE
            )
    }
}
