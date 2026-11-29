package com.wesal.messenger

import com.wesal.messenger.core.util.AlphaBounds
import com.wesal.messenger.core.util.ApertureShape
import com.wesal.messenger.core.util.FrameAperture
import com.wesal.messenger.core.util.FrameApertureCatalog
import com.wesal.messenger.core.util.FrameGlowBlend
import com.wesal.messenger.core.util.FramedAvatarPathLogic
import com.wesal.messenger.core.util.FramedCutoutLayout
import com.wesal.messenger.core.util.FramedCutoutTransform
import com.wesal.messenger.core.util.WesalFrameCatalog
import com.wesal.messenger.core.util.WesalFrameLibrary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 34: per-frame aperture catalog, design12 fit on aperture rects,
 * ring-band pop-out geometry, glow blends, and the crop-guide choice.
 */
class R34LogicTest {

    // ---- Aperture catalog coverage ----

    @Test
    fun apertureCatalog_coversEveryCatalogFramePlusTheGoldenCrest() {
        assertEquals(145, FrameApertureCatalog.apertures.size)
        for (spec in WesalFrameCatalog.allFrames) {
            assertNotNull("missing aperture for ${spec.id}", FrameApertureCatalog.apertureFor(spec.id))
        }
        assertNotNull(FrameApertureCatalog.apertureFor(WesalFrameLibrary.ADMIN_FRAME_ID))
        // The 34 new frames are registered in the catalog too.
        assertEquals(144, WesalFrameCatalog.allFrames.size)
        for (n in 40..54) {
            assertNotNull(WesalFrameCatalog.allFrames.firstOrNull { it.id == "admin_$n" })
        }
        assertEquals(19, WesalFrameCatalog.diamondFrames.size)
    }

    @Test
    fun apertureCatalog_valuesAreSane() {
        for ((id, a) in FrameApertureCatalog.apertures) {
            assertTrue("$id cx", a.centerXFraction in 0.35f..0.60f)
            assertTrue("$id cy", a.centerYFraction in 0.35f..0.60f)
            assertTrue("$id w", a.widthFraction in 0.20f..0.75f)
            assertTrue("$id h", a.heightFraction in 0.20f..0.75f)
        }
    }

    @Test
    fun apertureCatalog_shapes_newAdminRound_newDiamondDiamond_goldenMatchesHistory() {
        for (n in 40..54) {
            assertEquals(ApertureShape.CIRCLE, FrameApertureCatalog.apertureFor("admin_$n")?.shape)
        }
        for (n in 1..19) {
            val id = "diamond_" + n.toString().padStart(2, '0')
            assertEquals(id, ApertureShape.DIAMOND, FrameApertureCatalog.apertureFor(id)?.shape)
        }
        // The radial fit reproduced the crest's historical hand values.
        val golden = FrameApertureCatalog.apertureFor(WesalFrameLibrary.ADMIN_FRAME_ID)!!
        assertEquals(0.496f, golden.widthFraction, 0.01f)
        assertEquals(0.396f, golden.centerYFraction, 0.01f)
        // The smallest new ADMIN aperture (admin_45, cleaned admin_06) is
        // the one that forced the renderer's clamp widening.
        val smallest = FrameApertureCatalog.apertureFor("admin_45")!!
        assertEquals(0.363f, smallest.widthFraction, 0.01f)
    }

    // ---- Design12 fit on aperture rects ----

    @Test
    fun design12Fit_diamondAperture_figureIs087OfApertureHeight() {
        val s = 1000f
        val aperture = FrameAperture(0.5f, 0.5f, 0.57f, 0.59f, ApertureShape.DIAMOND)
        val bounds = AlphaBounds(0.05f, 0.02f, 0.95f, 0.98f, 0.15f)
        val t = FramedCutoutLayout.compute(
            containerPx = s,
            apertureCenterXFraction = aperture.centerXFraction,
            apertureCenterYFraction = aperture.centerYFraction,
            apertureWidthFraction = aperture.widthFraction,
            apertureHeightFraction = aperture.heightFraction,
            bounds = bounds,
            imageWidthPx = 640,
            imageHeightPx = 640,
            padFraction = 0f
        )
        val apertureH = s * aperture.heightFraction
        val personH = bounds.height * t.drawHeightPx
        val personTop = t.offsetYPx + bounds.top * t.drawHeightPx
        val personBottom = t.offsetYPx + bounds.bottom * t.drawHeightPx
        assertEquals(0.87f * apertureH, personH, 1f)
        assertEquals(
            s * aperture.centerYFraction - apertureH / 2f +
                FramedCutoutLayout.HEAD_CLEARANCE_APERTURE_FRACTION * apertureH,
            personTop,
            1f
        )
        assertEquals(
            s * aperture.centerYFraction + apertureH / 2f +
                FramedCutoutLayout.BOTTOM_OVERFLOW_APERTURE_FRACTION * apertureH,
            personBottom,
            1f
        )
        // Centred on the APERTURE centre.
        val personCentreX = t.offsetXPx + (bounds.left + bounds.width / 2f) * t.drawWidthPx
        assertEquals(s * aperture.centerXFraction, personCentreX, 1f)
    }

    @Test
    fun design12Fit_offCentreAperture_figureCentresOnTheApertureNotTheContainer() {
        // admin_32's aperture genuinely sits at x = 0.40.
        val s = 1000f
        val aperture = FrameApertureCatalog.apertureFor("admin_32")!!
        assertEquals(0.40f, aperture.centerXFraction, 0.001f)
        val bounds = AlphaBounds(0.05f, 0.02f, 0.95f, 0.98f, 0.15f)
        val t = FramedCutoutLayout.compute(
            containerPx = s,
            apertureCenterXFraction = aperture.centerXFraction,
            apertureCenterYFraction = aperture.centerYFraction,
            apertureWidthFraction = aperture.widthFraction,
            apertureHeightFraction = aperture.heightFraction,
            bounds = bounds,
            imageWidthPx = 640,
            imageHeightPx = 640,
            padFraction = 0f
        )
        val personCentreX = t.offsetXPx + (bounds.left + bounds.width / 2f) * t.drawWidthPx
        assertEquals(400f, personCentreX, 1f)
    }

    @Test
    fun design12Fit_roundOverload_matchesRectOverload() {
        val bounds = AlphaBounds(0.10f, 0.025f, 0.90f, 0.975f, 0.24f)
        val viaLegacy = FramedCutoutLayout.compute(
            containerPx = 1000f,
            apertureCenterYFraction = 0.396f,
            apertureDiameterFraction = 0.496f,
            bounds = bounds,
            imageWidthPx = 640,
            imageHeightPx = 640,
            padFraction = 0f
        )
        val viaRect = FramedCutoutLayout.compute(
            containerPx = 1000f,
            apertureCenterXFraction = 0.5f,
            apertureCenterYFraction = 0.396f,
            apertureWidthFraction = 0.496f,
            apertureHeightFraction = 0.496f,
            bounds = bounds,
            imageWidthPx = 640,
            imageHeightPx = 640,
            padFraction = 0f
        )
        assertEquals(viaLegacy.scale, viaRect.scale, 0.0001f)
        assertEquals(viaLegacy.offsetXPx, viaRect.offsetXPx, 0.01f)
        assertEquals(viaLegacy.offsetYPx, viaRect.offsetYPx, 0.01f)
    }

    // ---- Ring-band pop-out ----

    @Test
    fun ringBand_circle_bottomArcOnly_neverOpenSpace() {
        val band = FramedCutoutLayout.RingBandPopOut(
            centerXPx = 500f, centerYPx = 500f,
            innerWidthPx = 400f, innerHeightPx = 400f,
            outerFactor = FramedCutoutLayout.RING_BAND_OUTER_FACTOR,
            shape = ApertureShape.CIRCLE
        )
        // Bottom arc, on the band: in.
        assertTrue(band.contains(500f, 500f + 200f * 1.12f))
        assertTrue(band.contains(500f - 200f * 0.8f, 500f + 200f * 0.8f))
        // Inside the aperture: out. Top half: out. Past 1.24x: out.
        assertFalse(band.contains(500f, 500f + 100f))
        assertFalse(band.contains(500f, 500f - 200f * 1.12f))
        assertFalse(band.contains(500f, 500f + 200f * 1.30f))
        assertFalse(band.contains(500f + 200f * 1.30f, 500f + 50f))
    }

    @Test
    fun ringBand_diamond_bottomHalfOfTheScaledDiamond() {
        val band = FramedCutoutLayout.RingBandPopOut(
            centerXPx = 500f, centerYPx = 500f,
            innerWidthPx = 600f, innerHeightPx = 600f,
            outerFactor = FramedCutoutLayout.RING_BAND_OUTER_FACTOR,
            shape = ApertureShape.DIAMOND
        )
        // Below the bottom vertex region (between the diamond and its
        // 1.24x scaling): in. d = 1.12.
        assertTrue(band.contains(500f, 500f + 300f * 1.12f))
        // Lower-right edge midpoint of the band: |nx|+|ny| = 0.56+0.56.
        assertTrue(band.contains(500f + 300f * 0.56f, 500f + 300f * 0.56f))
        // Inside the diamond: out. Top vertex band: out (top half).
        assertFalse(band.contains(500f, 500f + 150f))
        assertFalse(band.contains(500f, 500f - 300f * 1.12f))
        // Past the scaled diamond: out.
        assertFalse(band.contains(500f, 500f + 300f * 1.30f))
    }

    @Test
    fun ringBand_nullWhenFigureStaysAboveTheCentreLine() {
        val aperture = FrameAperture.legacyCircle(0.396f, 0.496f)
        val shallow = FramedCutoutTransform(
            scale = 1f, drawWidthPx = 300f, drawHeightPx = 200f,
            offsetXPx = 0f, offsetYPx = 0f, stripPx = 20f
        )
        assertNull(FramedCutoutLayout.ringBandPopOut(1000f, aperture, shallow))
        val deep = FramedCutoutTransform(
            scale = 1f, drawWidthPx = 300f, drawHeightPx = 500f,
            offsetXPx = 0f, offsetYPx = 100f, stripPx = 20f
        )
        assertNotNull(FramedCutoutLayout.ringBandPopOut(1000f, aperture, deep))
    }

    // ---- Glow blends ----

    @Test
    fun glowBlend_fromKey_canonicalizesAndDefaults() {
        assertEquals(FrameGlowBlend.FRAME_DEFAULT, FrameGlowBlend.fromKey(""))
        assertEquals(FrameGlowBlend.FRAME_DEFAULT, FrameGlowBlend.fromKey(null))
        assertEquals(FrameGlowBlend.FRAME_DEFAULT, FrameGlowBlend.fromKey("NOPE"))
        assertEquals(FrameGlowBlend.COOL, FrameGlowBlend.fromKey("cool"))
        assertEquals(FrameGlowBlend.WARM, FrameGlowBlend.fromKey("WARM"))
        assertEquals(FrameGlowBlend.BLUE, FrameGlowBlend.fromKey("Blue"))
    }

    @Test
    fun glowBlend_pickerOffersEveryBlend_andNamedBlendsHaveTextures() {
        // The picker offers every blend except BLUE (kept as a stored
        // value only — the owner's approved set leads the picker).
        assertEquals(FrameGlowBlend.entries.size - 1, FrameGlowBlend.pickerBlends.size)
        assertFalse(FrameGlowBlend.pickerBlends.contains(FrameGlowBlend.BLUE))
        assertEquals(FrameGlowBlend.FRAME_DEFAULT, FrameGlowBlend.pickerBlends.first())
        for (blend in FrameGlowBlend.entries) {
            if (blend != FrameGlowBlend.FRAME_DEFAULT) {
                assertTrue("${blend.key} needs a nebula texture", blend.nebulaResId != 0)
            }
        }
        // The two owner-approved blends lead the named list.
        assertEquals(FrameGlowBlend.COOL, FrameGlowBlend.pickerBlends[1])
        assertEquals(FrameGlowBlend.WARM, FrameGlowBlend.pickerBlends[2])
    }

    // ---- Crop guide choice ----

    @Test
    fun cropGuide_squareOnlyForDiamondApertures() {
        assertTrue(FramedAvatarPathLogic.avatarCropUsesSquareGuide(ApertureShape.DIAMOND))
        assertFalse(FramedAvatarPathLogic.avatarCropUsesSquareGuide(ApertureShape.CIRCLE))
        assertFalse(FramedAvatarPathLogic.avatarCropUsesSquareGuide(null))
        // And the catalog agrees: every diamond frame crops square.
        for (spec in WesalFrameCatalog.diamondFrames) {
            val a = FrameApertureCatalog.apertureFor(spec.id)!!
            assertTrue(spec.id, FramedAvatarPathLogic.avatarCropUsesSquareGuide(a.shape))
        }
    }
}
