package com.wesal.messenger.core.util

/**
 * Round 35: pure list construction for every frame picker in the app.
 *
 * Two device-reported defects trace back to these lists:
 *  - DUPLICATES: [WesalFrameLibrary.pickerItems] deliberately surfaces the
 *    tier-4 animated/diamond frames in BOTH the ADMIN and the ANIMATED
 *    category, so any surface that CONCATENATES category lists (the admin
 *    global-defaults picker did CUSTOMER + ADMIN + ANIMATED) rendered
 *    every tier-4/diamond frame twice in one list — and the lazy grid
 *    there is keyed by frame id, so the duplicates were also a crash
 *    risk. Every list that leaves this layer is now deduped by id.
 *  - MISSING NEW FRAMES: the profile «إطاري» picker lists only the frames
 *    an admin has granted the account, so a NEW built-in frame is
 *    invisible to everyone — including the admin accounts themselves —
 *    until somebody grants it. [myFramePickerIds] keeps the grant model
 *    for regular users and gives admin accounts (numericId 10001/10002,
 *    the owner's definition) the full built-in catalog.
 *
 * Everything here is pure and JVM-testable (R35LogicTest).
 */
object FramePickerLogic {

    /** First occurrence wins; order is preserved. */
    fun dedupePickerItems(items: List<FramePickerItem>): List<FramePickerItem> =
        items.distinctBy { it.id }

    /**
     * The «إطاري» picker list for the signed-in account.
     *
     * Regular users: exactly the frames an admin granted them
     * ([grantedFrameIds] on the user doc) plus the frame currently worn —
     * the standing grant model, unchanged.
     *
     * Admin accounts: the same list PLUS every built-in frame id in
     * [allBuiltinIds] (catalog order), so a newly shipped built-in —
     * e.g. r34's admin_40..54 and diamond_01..19 — is visible and
     * wearable the moment the update lands, with no grant round-trip.
     * Wearing one still goes through the repository gate, which exempts
     * admin accounts (and the profile ViewModel routes a first wear
     * through the admin grant write so the grant list learns it too).
     *
     * Blank ids are dropped and no id ever appears twice.
     */
    fun myFramePickerIds(
        grantedFrameIds: List<String>,
        currentFrameId: String,
        isAdminAccount: Boolean,
        allBuiltinIds: List<String>
    ): List<String> {
        val out = ArrayList<String>()
        fun add(id: String) {
            val clean = id.trim()
            if (clean.isNotBlank() && clean !in out) out += clean
        }
        grantedFrameIds.forEach(::add)
        add(currentFrameId)
        if (isAdminAccount) {
            allBuiltinIds.forEach(::add)
        }
        return out
    }
}
