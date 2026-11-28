package com.wesal.messenger

import com.wesal.messenger.core.util.MessageSyncErrorLogic
import com.wesal.messenger.core.util.OwnProfileSnapshot
import com.wesal.messenger.core.util.PlaneAdminGate
import com.wesal.messenger.domain.model.CachedOwnProfile
import com.wesal.messenger.domain.model.WesalUser
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Round 24: the plane-switch admin gate decided from ON-DEVICE
 * knowledge, the snapshot carrying the numeric ID, backward
 * compatibility of snapshots persisted by older builds, and the
 * chat sync-error surface rule.
 *
 * Device background (2026-11-28, r23, Firestore quota fully dead):
 * the owner — numeric ID 10002 — saw NO switch card in Settings
 * because the card read the live own-doc listener (null on listen
 * error), and the «تلقائي» seed never ran because the repository
 * gate's only sources were Firestore-shaped. Both gates now resolve
 * the numeric ID from the on-device account vault / profile
 * snapshot first; [PlaneAdminGate] owns the pure decision.
 */
class R24LogicTest {

    // ---- PlaneAdminGate.resolveNumericId ----

    @Test
    fun `resolveNumericId takes the first non-blank candidate`() {
        assertEquals(
            "10002",
            PlaneAdminGate.resolveNumericId(listOf(null, "", "   ", "10002", "10001"))
        )
    }

    @Test
    fun `resolveNumericId trims the winning candidate`() {
        assertEquals("10001", PlaneAdminGate.resolveNumericId(listOf(" 10001 ")))
    }

    @Test
    fun `resolveNumericId is null when no source can answer`() {
        assertNull(PlaneAdminGate.resolveNumericId(listOf(null, "", "  ")))
        assertNull(PlaneAdminGate.resolveNumericId(emptyList()))
    }

    // ---- PlaneAdminGate.isPlaneAdmin ----

    @Test
    fun `both protected admin ids pass the gate`() {
        assertTrue(PlaneAdminGate.isPlaneAdmin("10001"))
        assertTrue(PlaneAdminGate.isPlaneAdmin("10002"))
        assertTrue(PlaneAdminGate.isPlaneAdmin(listOf(null, "10002")))
    }

    @Test
    fun `regular users and unknown ids never pass the gate`() {
        assertFalse(PlaneAdminGate.isPlaneAdmin("789671"))
        assertFalse(PlaneAdminGate.isPlaneAdmin("99999"))
        assertFalse(PlaneAdminGate.isPlaneAdmin(""))
        assertFalse(PlaneAdminGate.isPlaneAdmin(null))
        assertFalse(PlaneAdminGate.isPlaneAdmin(listOf(null, "")))
    }

    @Test
    fun `gate over candidates prefers the most-local source`() {
        // The vault says the signed-in account is a regular user; a
        // stale later candidate must not promote the device.
        assertFalse(PlaneAdminGate.isPlaneAdmin(listOf("68742", "10002")))
        // The vault knows the admin; a blank snapshot adds nothing.
        assertTrue(PlaneAdminGate.isPlaneAdmin(listOf("10002", "")))
    }

    // ---- OwnProfileSnapshot carries the numeric ID ----

    @Test
    fun `snapshot built from a user carries its numeric id`() {
        val user = WesalUser(uid = "uidA", numericId = "10002")
        val snapshot = OwnProfileSnapshot.fromUser(user, nowMs = 123L)
        assertEquals("10002", snapshot.numericId)
        assertEquals("uidA", snapshot.uid)
    }

    // ---- CachedOwnProfile backward compatibility ----

    @Test
    fun `snapshot json written before round 24 still decodes`() {
        // The exact shape older builds persisted: no numericId key.
        val legacyJson = """
            {"uidA":{"uid":"uidA","profileCompleted":true,"phoneHash":"h",
            "phoneVerifiedMirror":true,"isBanned":false,"banType":"",
            "banExpiresAt":0,"deletedAt":0,"deletedPermanent":false,
            "savedAtMs":42}}
        """.trimIndent()
        val decoded = Json.decodeFromString<Map<String, CachedOwnProfile>>(legacyJson)
        val snapshot = decoded.getValue("uidA")
        assertEquals("uidA", snapshot.uid)
        assertEquals("", snapshot.numericId)
        assertTrue(snapshot.profileCompleted)
    }

    @Test
    fun `snapshot json round-trips the numeric id`() {
        val original = CachedOwnProfile(uid = "uidA", numericId = "10001")
        val encoded = Json.encodeToString(
            MapSerializer(String.serializer(), CachedOwnProfile.serializer()),
            mapOf("uidA" to original)
        )
        val decoded = Json.decodeFromString<Map<String, CachedOwnProfile>>(encoded)
        assertEquals("10001", decoded.getValue("uidA").numericId)
    }

    // ---- MessageSyncErrorLogic ----

    @Test
    fun `sync error surfaces only when the chat has nothing to show`() {
        assertTrue(MessageSyncErrorLogic.shouldSurfaceError(hasVisibleContent = false))
        assertFalse(MessageSyncErrorLogic.shouldSurfaceError(hasVisibleContent = true))
    }
}
