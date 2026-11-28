package com.wesal.messenger.core.util

/**
 * Round 24: the admin gate for the message-plane switch (Settings
 * card, admin-panel card, [com.wesal.messenger.domain.repository.UserRepository.setMessagePlanePreference]
 * and the bootstrap seed), decided PURELY from on-device knowledge of
 * the signed-in account.
 *
 * Device-proven defect (2026-11-28, r23 under a fully quota-dead
 * Firestore): the gate was answered from Firestore-shaped sources
 * only — the Settings card read the live own-doc listener (which
 * emits null the moment the listen errors with RESOURCE_EXHAUSTED),
 * and the repository gate read the own doc cache-first with a server
 * fallback. A genuine admin (10001/10002) therefore saw NO switch
 * card and the «تلقائي» bootstrap seed never ran, in exactly the
 * conditions the switch exists for.
 *
 * The account's numeric ID is in fact known on-device with no
 * Firestore involvement at all: the DataStore account vault
 * ([com.wesal.messenger.domain.model.SavedWesalAccount], written at
 * sign-in) and the Stage-1 own-profile snapshot both carry it. This
 * object owns the decision over those candidates; callers gather
 * them most-local first. The fleet-write gate
 * (updateMessagePlaneConfig's full-super-admin requirement) is a
 * separate, unchanged check — this gate only decides who may SEE
 * and USE the switch locally.
 */
object PlaneAdminGate {

    /**
     * The first non-blank candidate wins. [candidates] are ordered
     * most-local first (account vault → profile snapshot → Firestore
     * cache → server read); blanks and nulls contribute nothing.
     */
    fun resolveNumericId(candidates: List<String?>): String? =
        candidates.firstNotNullOfOrNull { raw ->
            raw?.trim()?.takeIf { it.isNotBlank() }
        }

    /** True when [numericId] is one of the protected admin IDs (10001/10002). */
    fun isPlaneAdmin(numericId: String?): Boolean {
        val id = numericId?.trim().orEmpty()
        return id.isNotEmpty() && id in Constants.ADMIN_NUMERIC_IDS
    }

    /** Convenience over [resolveNumericId] + [isPlaneAdmin]. */
    fun isPlaneAdmin(candidates: List<String?>): Boolean =
        isPlaneAdmin(resolveNumericId(candidates))
}
