package com.wesal.messenger

import com.wesal.messenger.authentication.CountryCatalog
import com.wesal.messenger.core.util.PhoneOtpLogic
import com.wesal.messenger.core.util.PhoneUtils
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * r37 — international phone verification. The owner's order: verification
 * must work for Egyptian AND foreign numbers alike. These tests pin the
 * client/server parity invariant: for every +-prefixed E.164 the server's
 * normalizePhoneE164 accepts (any country, 7–15 digits, strict pattern only
 * for +20), the client must accept it and pass it through BYTE-IDENTICAL —
 * the registry hash, the gate and contacts discovery all key on that exact
 * string. Also covered: the picker flow for typed/pasted numbers, trunk-zero
 * rules per country, bare-digit rescue for legacy stored numbers, and the
 * catalog's ITU coverage.
 */
class InternationalPhoneTest {

    private fun country(iso: String) =
        CountryCatalog.countries.first { it.iso == iso }

    // ---------- Picker flow: typed local numbers ----------

    @Test
    fun saudiTypedLocalStripsTrunkZero() {
        val r = PhoneUtils.validateForCountry(country("SA"), "0551234567")
        assertTrue(r.isValid)
        assertEquals("+966551234567", r.e164)
    }

    @Test
    fun uaeTypedLocalStripsTrunkZero() {
        val r = PhoneUtils.validateForCountry(country("AE"), "0501234567")
        assertTrue(r.isValid)
        assertEquals("+971501234567", r.e164)
    }

    @Test
    fun usTypedLocal() {
        val r = PhoneUtils.validateForCountry(country("US"), "2025550123")
        assertTrue(r.isValid)
        assertEquals("+12025550123", r.e164)
    }

    @Test
    fun ukTypedLocalStripsTrunkZero() {
        val r = PhoneUtils.validateForCountry(country("GB"), "07123456789")
        assertTrue(r.isValid)
        assertEquals("+447123456789", r.e164)
    }

    @Test
    fun italyTypedLocalKeepsTrunkZero() {
        // The leading 0 is part of the Italian national number and survives
        // into E.164 — stripping it (the pre-r37 behaviour) produced a
        // different number than the server canonicalizes.
        val landline = PhoneUtils.validateForCountry(country("IT"), "0612345678")
        assertTrue(landline.isValid)
        assertEquals("+390612345678", landline.e164)
        val mobile = PhoneUtils.validateForCountry(country("IT"), "3331234567")
        assertTrue(mobile.isValid)
        assertEquals("+393331234567", mobile.e164)
    }

    @Test
    fun germanLongNationalNumberAccepted() {
        // German NSNs run up to 13 digits; the old 9..11 bound rejected
        // numbers the server accepts.
        val r = PhoneUtils.validateForCountry(country("DE"), "151234567890")
        assertTrue(r.isValid)
        assertEquals("+49151234567890", r.e164)
    }

    @Test
    fun egyptianTypedLocalUnchanged() {
        val r = PhoneUtils.validateForCountry(country("EG"), "01027503464")
        assertTrue(r.isValid)
        assertEquals("+201027503464", r.e164)
    }

    @Test
    fun invalidNumbersStillRejected() {
        assertFalse(PhoneUtils.validateForCountry(country("SA"), "123").isValid)
        assertFalse(PhoneUtils.validateForCountry(country("EG"), "01327503464").isValid)
        assertFalse(PhoneUtils.validateForCountry(country("US"), "12345").isValid)
    }

    // ---------- Picker flow: pasted full international numbers ----------
    // The phone fields keep digits only, so a pasted "+966 55 123 4567"
    // arrives as "966551234567" — it must read as dial code + national
    // number for the selected country, not fail the national length check.

    @Test
    fun pastedFullInternationalDigitsAreSplit() {
        assertEquals(
            "+966551234567",
            PhoneUtils.validateForCountry(country("SA"), "966551234567").e164
        )
        assertEquals(
            "+971501234567",
            PhoneUtils.validateForCountry(country("AE"), "971501234567").e164
        )
        assertEquals(
            "+12025550123",
            PhoneUtils.validateForCountry(country("US"), "12025550123").e164
        )
        assertEquals(
            "+447123456789",
            PhoneUtils.validateForCountry(country("GB"), "447123456789").e164
        )
        assertEquals(
            "+201027503464",
            PhoneUtils.validateForCountry(country("EG"), "201027503464").e164
        )
        assertEquals(
            "+390612345678",
            PhoneUtils.validateForCountry(country("IT"), "+390612345678").e164
        )
    }

    // ---------- normalizeToE164: server-parity pass-through ----------

    @Test
    fun e164InputsPassThroughByteIdentical() {
        // Exactly what the server's normalizePhoneE164 returns for the same
        // inputs — any drift here breaks the registry hash match.
        for (e164 in listOf(
            "+966551234567",
            "+971501234567",
            "+12025550123",
            "+447123456789",
            "+390612345678",
            "+201027503464",
            "+3541234567",
            "+23561234567"
        )) {
            assertEquals(e164, PhoneUtils.normalizeToE164(e164))
        }
    }

    @Test
    fun egyptianFormsNormalizeAsBefore() {
        assertEquals("+201027503464", PhoneUtils.normalizeToE164("01027503464"))
        assertEquals("+201027503464", PhoneUtils.normalizeToE164("201027503464"))
        assertEquals("+201027503464", PhoneUtils.normalizeToE164("+201027503464"))
        assertEquals("+201027503464", PhoneUtils.normalizeToE164("00201027503464"))
    }

    // ---------- Bare-digit rescue (legacy phoneDigits / phonebook) ----------

    @Test
    fun bareForeignDigitsAreRescuedNotMangled() {
        // Pre-r37 these became "+20966551234567"-style garbage via the
        // Egyptian default — the gate prefill then showed a wrong number.
        assertEquals("+966551234567", PhoneUtils.normalizeToE164("966551234567"))
        assertEquals("+442071234567", PhoneUtils.normalizeToE164("442071234567"))
        assertEquals("+390612345678", PhoneUtils.normalizeToE164("390612345678"))
        assertEquals("+12025550123", PhoneUtils.normalizeToE164("12025550123"))
    }

    @Test
    fun prefillDetectsForeignStoredNumbers() {
        assertEquals(
            "+966551234567",
            PhoneOtpLogic.verificationPrefillE164(null, "966551234567")
        )
        assertEquals(
            "+390612345678",
            PhoneOtpLogic.verificationPrefillE164("+390612345678", null)
        )
        assertEquals(
            "+201027503464",
            PhoneOtpLogic.verificationPrefillE164(null, "201027503464")
        )
    }

    // ---------- Country catalog: coverage + detection ----------

    @Test
    fun catalogCoversItuCountryCodes() {
        // Every ITU geographic dial code must be pickable/detectable.
        for (dial in listOf(
            "+20", "+966", "+971", "+1", "+44", "+39", "+354", "+372", "+371",
            "+370", "+421", "+386", "+389", "+382", "+373", "+375", "+352",
            "+972", "+235", "+223", "+227", "+225", "+237", "+244", "+258",
            "+260", "+263", "+855", "+95", "+856", "+673", "+960", "+996",
            "+992", "+993", "+976", "+850", "+670", "+502", "+53", "+598",
            "+595", "+591", "+599", "+590", "+596", "+679", "+690"
        )) {
            assertNotNull("missing dial code $dial", CountryCatalog.findByDialCode(dial))
        }
        assertTrue(CountryCatalog.countries.size >= 195)
    }

    @Test
    fun everyCatalogDialCodeDetectsBackToSameDialCode() {
        // Longest-prefix detection must never misattribute a catalog number
        // to a different country's code (e.g. +372 must not read as +37x
        // of another entry, +1 must stay +1).
        for (c in CountryCatalog.countries) {
            val (detected, _) = CountryCatalog.detectFromE164(c.dialCode + "1234567")
            assertEquals(
                "detect(${c.dialCode}) misrouted to ${detected.dialCode}",
                c.dialCode, detected.dialCode
            )
        }
    }

    @Test
    fun detectSplitsCountryAndLocal() {
        val (sa, saLocal) = CountryCatalog.detectFromE164("+966551234567")
        assertEquals("SA", sa.iso)
        assertEquals("551234567", saLocal)
        val (it, itLocal) = CountryCatalog.detectFromE164("+390612345678")
        assertEquals("IT", it.iso)
        assertEquals("0612345678", itLocal)
        val (isCountry, _) = CountryCatalog.detectFromE164("+3541234567")
        assertEquals("IS", isCountry.iso)
        val (td, _) = CountryCatalog.detectFromE164("+23561234567")
        assertEquals("TD", td.iso)
    }

    // ---------- Registry hash parity ----------

    @Test
    fun hashesAreOverTheExactE164String() {
        // verified_phones.phone_hash = sha256 hex of the canonical E.164 —
        // the same values the server computes for these numbers.
        assertEquals(
            "1ead8fc1718b99d55f34b23af589f1ca65080138193ecef95d3fc7671cf652d9",
            PhoneUtils.sha256Hash("+966551234567")
        )
        assertEquals(
            "37b702607839d6dc5fc81d95b52e550e336413bf7ae2e04cafeca79f066ea44b",
            PhoneUtils.sha256Hash("+390612345678")
        )
        assertEquals(
            "a320b51c13958ab8c87fb94194d12c035e5f1411e139d691aac015429bebdd0e",
            PhoneUtils.sha256Hash("+201027503464")
        )
    }

    @Test
    fun candidatesIncludeTheCanonicalForm() {
        val candidates = PhoneUtils.normalizePhoneCandidates("+966551234567")
        assertTrue(candidates.contains("+966551234567"))
        val bare = PhoneUtils.normalizePhoneCandidates("966551234567")
        assertTrue(bare.contains("+966551234567"))
    }

    // ---------- Error copy ----------

    @Test
    fun deliveryRejectedHasHonestArabicCopy() {
        val msg = PhoneOtpLogic.arabicMessageForErrorCode("delivery_rejected", null, "fallback")
        assertTrue(msg.contains("رفض"))
        // The generic transport failure keeps its own, different copy.
        val generic = PhoneOtpLogic.arabicMessageForErrorCode("delivery_failed", null, "fallback")
        assertFalse(generic.contains("رفض"))
    }
}
