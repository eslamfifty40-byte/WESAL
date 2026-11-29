package com.wesal.messenger.core.util

import androidx.annotation.DrawableRes
import com.wesal.messenger.R

/**
 * Round 34: the multi-colour glow blends a user can choose for the backdrop
 * inside their frame's aperture (owner, 2026-11-29: «لا، عاوز كذا لون ويكون
 * الألوان تتوهج» — NOT a single flat colour: several colours glowing
 * together in one nebula cloud).
 *
 * The look was approved on the generated dark-nebula proofs
 * (proof_admin10_glow5.png single-colour dark blue, then the multi-colour
 * proof_admin10_glow_multi.png / glow_multi_sheet.png at 14:42 EET): a
 * mostly-DARK painterly nebula with wispy clouds, clipped to the aperture
 * and drawn BEHIND the figure; everything outside the frame artwork stays
 * transparent. The blends below are that one approved multi-colour nebula
 * texture and hue rotations of it (the same rotations the owner was shown:
 * warm = +55°, plus lagoon +150° and sunset +290°), and the single-colour
 * dark blue nebula he approved first. Textures ship at 512x512 WebP
 * (~12–20 KB each) — the disc never renders larger than a few hundred px.
 *
 * [FRAME_DEFAULT] keeps the pre-r34 behaviour exactly: the radial
 * [FrameGlowDisc] gradient in the frame's own glow colour. Choosing any
 * other blend replaces the gradient with the nebula texture. The choice is
 * stored on the user doc (`glowBlend`) next to `frameId`, so it follows
 * the user's avatar everywhere frameId does.
 */
enum class FrameGlowBlend(
    val key: String,
    val labelAr: String,
    val labelEn: String,
    @DrawableRes val nebulaResId: Int
) {
    FRAME_DEFAULT("", "لون الإطار", "Frame Colour", 0),
    COOL("COOL", "بارد · أزرق وبنفسجي ووردي", "Cool · Blue Violet Pink", R.drawable.wesal_glow_nebula_cool),
    WARM("WARM", "دافئ · بنفسجي ووردي وبرتقالي", "Warm · Violet Pink Orange", R.drawable.wesal_glow_nebula_warm),
    LAGOON("LAGOON", "فيروزي · سماوي وأخضر", "Lagoon · Teal & Green", R.drawable.wesal_glow_nebula_lagoon),
    SUNSET("SUNSET", "غروب · وردي وأحمر", "Sunset · Pink & Red", R.drawable.wesal_glow_nebula_sunset),
    BLUE("BLUE", "أزرق سديمي", "Blue Nebula", R.drawable.wesal_glow_nebula_blue);

    companion object {
        fun fromKey(raw: String?): FrameGlowBlend =
            entries.firstOrNull { it.key.equals(raw?.trim(), ignoreCase = true) } ?: FRAME_DEFAULT

        /**
         * Blends offered in the picker — ALL of them, FRAME_DEFAULT first:
         * the default (the frame's own colours) must stay selectable so a
         * user who picked a nebula blend can always switch back.
         */
        val pickerBlends: List<FrameGlowBlend> = entries
    }
}
