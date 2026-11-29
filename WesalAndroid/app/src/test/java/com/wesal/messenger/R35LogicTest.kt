package com.wesal.messenger

import androidx.compose.ui.graphics.Color
import com.wesal.messenger.core.util.FramePickerItem
import com.wesal.messenger.core.util.FramePickerLogic
import com.wesal.messenger.core.util.FramedAvatarPathLogic
import com.wesal.messenger.core.util.FramedCutoutLayout
import com.wesal.messenger.core.util.WesalFrameCatalog
import com.wesal.messenger.core.util.WesalFrameLibrary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 35: the three device-reported frame/photo defects —
 *  (1a) the photo save itself depended on unprovisioned Firebase
 *      Storage (I/O — its fix lives in the upload helper's inline
 *      fallback and is covered by the FIXLOG_R35 code evidence);
 *  (1b) a newly added photo did not render in the صورة-1 shape: the
 *      opaque subject fit's fixed 0.70-canvas model re-framed the
 *      user's cropper square — the gate + distortion arithmetic are
 *      pinned below;
 *  (2) the r34 frames (admin_40..54, diamond_01..19) were invisible in
 *      the owner's own «إطاري» picker because the list was grants-only
 *      for everyone, admins included;
 *  (3) concatenated category lists rendered ~30 frames twice because
 *      pickerItems("ADMIN") deliberately overlaps pickerItems("ANIMATED")
 *      on the tier-4/diamond frames and nothing deduped by id.
 */
class R35LogicTest {

    private fun item(id: String) = FramePickerItem(
        id = id,
        title = id,
        resId = 0,
        imageUrl = "",
        glow = Color(0xFFFFC107),
        hidden = false,
        deleted = false,
        builtin = true
    )

    // ---- Dedupe ----

    @Test
    fun dedupePickerItems_removesDuplicateIds_firstWins_orderPreserved() {
        val input = listOf(item("a"), item("b"), item("a"), item("c"), item("b"))
        val out = FramePickerLogic.dedupePickerItems(input)
        assertEquals(listOf("a", "b", "c"), out.map { it.id })
    }

    @Test
    fun dedupePickerItems_emptyAndUniqueListsPassThrough() {
        assertTrue(FramePickerLogic.dedupePickerItems(emptyList()).isEmpty())
        val unique = listOf(item("x"), item("y"))
        assertEquals(unique, FramePickerLogic.dedupePickerItems(unique))
    }

    // ---- «إطاري» picker construction ----

    @Test
    fun myFramePickerIds_regularUser_grantsPlusCurrentOnly_deduped() {
        val ids = FramePickerLogic.myFramePickerIds(
            grantedFrameIds = listOf("anim_04", "cust_02", "anim_04", "", "  "),
            currentFrameId = "cust_02",
            isAdminAccount = false,
            allBuiltinIds = WesalFrameCatalog.allFrames.map { it.id }
        )
        // No catalog frames leak into a regular user's picker.
        assertEquals(listOf("anim_04", "cust_02"), ids)
    }

    @Test
    fun myFramePickerIds_regularUser_currentAppendedWhenNotGranted() {
        val ids = FramePickerLogic.myFramePickerIds(
            grantedFrameIds = listOf("anim_04"),
            currentFrameId = "admin_07",
            isAdminAccount = false,
            allBuiltinIds = WesalFrameCatalog.allFrames.map { it.id }
        )
        assertEquals(listOf("anim_04", "admin_07"), ids)
    }

    @Test
    fun myFramePickerIds_admin_seesEveryBuiltin_includingR34Frames() {
        val ids = FramePickerLogic.myFramePickerIds(
            grantedFrameIds = listOf("admin_07"),
            currentFrameId = "admin_07",
            isAdminAccount = true,
            allBuiltinIds = WesalFrameCatalog.allFrames.map { it.id }
        )
        // Every built-in exactly once — the whole catalog is wearable.
        assertEquals(WesalFrameCatalog.allFrames.size, ids.size)
        assertEquals(ids.size, ids.distinct().size)
        for (n in 40..54) assertTrue("admin_$n", "admin_$n" in ids)
        for (n in 1..19) {
            val id = "diamond_" + n.toString().padStart(2, '0')
            assertTrue(id, id in ids)
        }
        // His previously granted/worn frame still leads the list.
        assertEquals("admin_07", ids.first())
    }

    @Test
    fun myFramePickerIds_admin_grantsNotDuplicatedAgainstCatalog() {
        val ids = FramePickerLogic.myFramePickerIds(
            grantedFrameIds = listOf("diamond_03", "anim_45"),
            currentFrameId = "",
            isAdminAccount = true,
            allBuiltinIds = WesalFrameCatalog.allFrames.map { it.id }
        )
        assertEquals(1, ids.count { it == "diamond_03" })
        assertEquals(1, ids.count { it == "anim_45" })
        assertEquals(WesalFrameCatalog.allFrames.size, ids.size)
    }

    // ---- Catalog + library invariants (the regression net for (2)+(3)) ----

    @Test
    fun catalog_allFrameIdsAreUnique() {
        val ids = WesalFrameCatalog.allFrames.map { it.id }
        assertEquals(ids.size, ids.distinct().size)
        assertEquals(144, ids.size)
    }

    @Test
    fun pickerItems_everyCategoryListHasUniqueIds() {
        for (category in listOf("CUSTOMER", "ADMIN", "ANIMATED", "OFFICIAL", "ICON")) {
            val items = WesalFrameLibrary.pickerItems(category, includeHiddenAndDeleted = false)
            val ids = items.map { it.id }
            assertEquals("$category must not repeat an id", ids.size, ids.distinct().size)
        }
    }

    @Test
    fun pickerItems_adminAndAnimatedContainTheR34Frames() {
        val adminIds = WesalFrameLibrary.pickerItems("ADMIN", false).map { it.id }
        for (n in 40..54) assertTrue("admin_$n", "admin_$n" in adminIds)
        // The royal crest stays manageable from the ADMIN picker.
        assertTrue(WesalFrameLibrary.ADMIN_FRAME_ID in adminIds)

        val animatedIds = WesalFrameLibrary.pickerItems("ANIMATED", false).map { it.id }
        for (n in 1..19) {
            val id = "diamond_" + n.toString().padStart(2, '0')
            assertTrue(id, id in animatedIds)
        }
    }

    @Test
    fun concatenatedCategoryLists_deduped_coverTheWholeCatalogOnce() {
        // The admin global-defaults picker combination (the r35 dup site).
        val combined = FramePickerLogic.dedupePickerItems(
            WesalFrameLibrary.pickerItems("CUSTOMER", false) +
                WesalFrameLibrary.pickerItems("ADMIN", false) +
                WesalFrameLibrary.pickerItems("ANIMATED", false)
        )
        val ids = combined.map { it.id }
        assertEquals(ids.size, ids.distinct().size)
        // Whole catalog + the royal crest, each exactly once.
        for (spec in WesalFrameCatalog.allFrames) {
            assertEquals(spec.id, 1, ids.count { it == spec.id })
        }
        assertEquals(1, ids.count { it == WesalFrameLibrary.ADMIN_FRAME_ID })
        assertFalse(ids.isEmpty())
    }

    // ---- Symptom (1b): a newly added photo must render in the crop the
    // user picked (the صورة-1 square), not re-framed by the opaque
    // subject fit's fixed model ----

    @Test
    fun opaqueFit_userFramedPhotosAreExcluded_nonUserFramedKeepTheFit() {
        // The gate the renderer uses (WesalAvatar): a framed opaque photo
        // with a saved user crop renders as-is; without one it takes the
        // reference subject fit.
        assertFalse(
            FramedAvatarPathLogic.opaqueFitApplies(
                hasFrame = true, cutoutForRender = false, isUserFramed = true
            )
        )
        assertTrue(
            FramedAvatarPathLogic.opaqueFitApplies(
                hasFrame = true, cutoutForRender = false, isUserFramed = false
            )
        )
    }

    @Test
    fun opaqueSubjectFit_distortsAFullCanvasFigure_theReasonUserFramedIsExcluded() {
        // The subject fit assumes the figure spans 0.70 of the canvas
        // (editor-glow outputs). A صورة-1 cropper square's figure spans
        // ~the WHOLE canvas, so under the fit it would render at
        // 0.87 / 0.70 ≈ 1.24x the aperture height instead of the
        // design12 target 0.87x — head through the ring, arms clipped.
        // This is the arithmetic behind the owner's «ما ضفتهاش بنفس
        // الشكل» report, and why user-framed photos bypass the fit.
        val fit = FramedCutoutLayout.opaqueSubjectFit(640f, 640f, 200f, 200f)
        val renderedCanvasHeight = 640f * fit.scale
        assertEquals(1.2429f, renderedCanvasHeight / 200f, 0.01f)
        // The model's OWN subject (0.70 of canvas) does land on target —
        // the fit is correct for the class it was measured on.
        val renderedSubjectHeight =
            FramedCutoutLayout.OPAQUE_SUBJECT_HEIGHT_FRACTION * renderedCanvasHeight
        assertEquals(
            FramedCutoutLayout.TARGET_FIGURE_HEIGHT_FRACTION,
            renderedSubjectHeight / 200f,
            0.01f
        )
    }
}
