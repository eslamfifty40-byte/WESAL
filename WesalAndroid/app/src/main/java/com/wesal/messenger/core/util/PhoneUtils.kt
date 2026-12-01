package com.wesal.messenger.core.util

import android.content.Context
import android.telephony.TelephonyManager
import com.wesal.messenger.authentication.CountryCatalog
import com.wesal.messenger.domain.model.CountryCode
import java.security.MessageDigest
import java.util.Locale

data class PhoneValidationResult(
    val isValid: Boolean,
    val e164: String? = null,
    val errorAr: String = "",
    val errorEn: String = ""
)

object PhoneUtils {

    // National significant number length ranges (digits AFTER country dial code, leading 0 stripped where local trunk 0 applies).
    // Parity rule (r37): these bounds must never reject a number the server
    // accepts — the server checks only the total E.164 length (7–15 digits)
    // plus the strict Egyptian mobile pattern, so every range here covers the
    // country's full real NSN span and anything unlisted falls back to the
    // permissive DEFAULT_NSN_BOUNDS.
    private val countryLengthBounds: Map<String, IntRange> = mapOf(
        "EG" to 10..10,   // +20 + 10 digits (010/011/012/015 -> 11 digits with trunk 0)
        "SA" to 9..9,     // +966 5xxxxxxxx
        "AE" to 9..9,     // +971 5xxxxxxxx
        "KW" to 8..8,
        "QA" to 8..8,
        "BH" to 8..8,
        "OM" to 8..8,
        "JO" to 9..9,
        "PS" to 9..9,
        "LB" to 7..8,
        "IQ" to 10..10,
        "SY" to 9..9,
        "YE" to 9..9,
        "SD" to 9..9,
        "LY" to 9..9,
        "TN" to 8..8,
        "DZ" to 9..9,
        "MA" to 9..9,
        "MR" to 8..8,
        "DJ" to 8..8,
        "TR" to 10..10,
        "US" to 10..10,
        "CA" to 10..10,
        "GB" to 9..10,
        "DE" to 6..13,
        "FR" to 9..9,
        "ES" to 9..9,
        "NL" to 9..9,
        "BE" to 8..9,
        "CH" to 9..9,
        "NO" to 8..8,
        "DK" to 8..8,
        "PL" to 9..9,
        "GR" to 10..10,
        "PT" to 9..9,
        "RO" to 9..9,
        "CZ" to 9..9,
        "UA" to 9..9,
        "RU" to 10..10,
        "KZ" to 10..10,
        "IS" to 7..7,
        "EE" to 7..8,
        "LV" to 8..8,
        "LT" to 8..8,
        "SK" to 9..9,
        "SI" to 8..8,
        "MK" to 8..8,
        "MD" to 8..8,
        "BY" to 9..9,
        "IL" to 8..9,
        "IN" to 10..10,
        "PK" to 10..10,
        "BD" to 10..10,
        "ID" to 9..13,
        "SG" to 8..8,
        "PH" to 10..10,
        "JP" to 9..10,
        "KR" to 9..11,
        "TH" to 8..9,
        "IR" to 10..10,
        "AZ" to 9..9,
        "UZ" to 9..9,
        "KG" to 9..9,
        "MV" to 7..7,
        "MN" to 8..8,
        "TW" to 9..9,
        "HK" to 8..8,
        "CY" to 8..8,
        "MT" to 8..8,
        "GE" to 9..9,
        "AM" to 8..8,
        "NG" to 10..10,
        "KE" to 9..9,
        "ET" to 9..9,
        "ZA" to 9..9,
        "GH" to 9..9,
        "SN" to 9..9,
        "TZ" to 9..9,
        "UG" to 9..9,
        "GM" to 7..7,
        "CV" to 7..7,
        "ST" to 7..7,
        "SC" to 7..7,
        "GN" to 9..9,
        "TD" to 8..8,
        "ML" to 8..8,
        "NE" to 8..8,
        "BF" to 8..8,
        "CI" to 10..10,
        "TG" to 8..8,
        "CF" to 8..8,
        "CG" to 9..9,
        "CD" to 9..9,
        "GA" to 8..8,
        "GQ" to 9..9,
        "AO" to 9..9,
        "MZ" to 8..9,
        "ZM" to 9..9,
        "ZW" to 9..9,
        "MG" to 9..9,
        "MW" to 9..9,
        "SS" to 9..9,
        "BI" to 8..8,
        "LS" to 8..8,
        "YT" to 9..9,
        "FO" to 6..6,
        "GL" to 6..6,
        "GI" to 8..8,
        "BR" to 10..11,
        "MX" to 10..10,
        "CO" to 10..10,
        "CL" to 9..9,
        "PE" to 9..9,
        "GT" to 8..8,
        "HN" to 8..8,
        "SV" to 8..8,
        "NI" to 8..8,
        "CR" to 8..8,
        "BZ" to 7..7,
        "HT" to 8..8,
        "UY" to 8..8,
        "PY" to 9..9,
        "BO" to 8..8,
        "AU" to 9..9,
        "NZ" to 8..10,
        "FJ" to 7..7,
        "LK" to 9..9
    )

    /**
     * Fallback NSN bounds for countries without an explicit entry: the widest
     * span a real national number can take (the shortest NSNs in use are 4
     * digits; the E.164 total cap of 15 leaves at most 14 after a 1-digit
     * dial code). The total-length check in [validateForCountry] still
     * applies, so this never accepts anything the server would reject.
     */
    private val DEFAULT_NSN_BOUNDS: IntRange = 4..14

    // Countries where domestic trunk leading "0" is normally stripped when converting to E.164.
    // Italy is deliberately NOT here (r37): the leading 0 is part of the
    // Italian national number and survives into E.164 (+39 06 …) — stripping
    // it produced a different number than the server canonicalizes, so codes
    // went to a mangled target.
    private val stripTrunkZeroCountries = setOf(
        "EG", "SA", "AE", "JO", "PS", "IQ", "SY", "YE", "SD", "LY", "DZ", "MA",
        "LB", "TR", "GB", "DE", "FR", "IN", "PK", "ID", "MY", "AU", "NZ",
        "JP", "KR", "ZA", "NG", "KE", "GH", "BR", "UA", "RU"
    )

    fun resolveDeviceDialCode(context: Context): String {
        val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
        val telephonyIso = tm?.networkCountryIso?.takeIf { it.isNotBlank() }
            ?: tm?.simCountryIso?.takeIf { it.isNotBlank() }
        val localeCountry = Locale.getDefault().country
            .takeIf { it.isNotBlank() && !it.equals("US", ignoreCase = true) }
        val iso = telephonyIso ?: localeCountry ?: return Constants.DEFAULT_COUNTRY_DIAL
        return CountryCatalog.countries.firstOrNull {
            it.iso.equals(iso, ignoreCase = true)
        }?.dialCode ?: Constants.DEFAULT_COUNTRY_DIAL
    }

    fun normalizeAsciiDigits(input: String): String {
        val sb = StringBuilder(input.length)
        for (ch in input) {
            when (ch) {
                in '\u0660'..'\u0669' -> sb.append(('0'.code + (ch.code - '\u0660'.code)).toChar())
                in '\u06F0'..'\u06F9' -> sb.append(('0'.code + (ch.code - '\u06F0'.code)).toChar())
                else -> sb.append(ch)
            }
        }
        return sb.toString()
    }

    /**
     * Could [digits] (as typed, digits only, no '+') be a complete local
     * number for [country]? Used only to decide whether a dial-code prefix in
     * a pasted full international number should be stripped: strip only when
     * the as-typed form cannot be local. Mirrors the acceptance shapes of
     * [validateForCountry] — Egypt's 10/11-digit forms, otherwise the
     * per-country NSN bounds, counting a strippable trunk 0 as one extra
     * digit.
     */
    private fun isPlausibleLocalDigits(country: CountryCode, digits: String): Boolean {
        if (country.iso == "EG") {
            return (digits.length == 11 && digits.startsWith("0")) ||
                (digits.length == 10 && digits.startsWith("1"))
        }
        val bounds = countryLengthBounds[country.iso] ?: DEFAULT_NSN_BOUNDS
        if (digits.length in bounds) return true
        return country.iso in stripTrunkZeroCountries &&
            digits.startsWith("0") && (digits.length - 1) in bounds
    }

    /**
     * Validates a separated country + local phone input per country rules (Sec 9).
     * Egypt: requires 11 local digits starting with 010/011/012/015 (or 10 digits without leading 0).
     * Other countries: applies per-country length and E.164 rules without forcing 11 digits.
     */
    fun validateForCountry(country: CountryCode, rawLocalInput: String): PhoneValidationResult {
        val cleaned = normalizeAsciiDigits(rawLocalInput).trim().replace(Regex("[\\s\\-().]"), "")
        if (cleaned.isEmpty()) {
            return PhoneValidationResult(
                isValid = false,
                errorAr = "يرجى إدخال رقم الهاتف",
                errorEn = "Phone number is required"
            )
        }

        // If user pasted full E.164 with matching dial code, strip dial code cleanly
        val dialDigits = country.dialCode.drop(1)
        var localDigits = when {
            cleaned.startsWith(country.dialCode) -> cleaned.removePrefix(country.dialCode)
            cleaned.startsWith("00$dialDigits") -> cleaned.removePrefix("00$dialDigits")
            // The verify/login phone fields keep digits only, so the '+' form
            // above can never fire for text typed or pasted there (r37): a
            // pasted full international number arrives as bare dial digits +
            // national number ("966551234567" with Saudi selected). Strip the
            // dial digits when the unstripped form cannot be a plausible local
            // number for this country — a locally typed number that merely
            // starts with the dial digits and fits the local shape is left
            // untouched.
            cleaned.startsWith(dialDigits) && !isPlausibleLocalDigits(country, cleaned) ->
                cleaned.removePrefix(dialDigits)
            else -> cleaned
        }.filter { it in '0'..'9' }

        if (localDigits.isEmpty()) {
            return PhoneValidationResult(
                isValid = false,
                errorAr = "رقم الهاتف غير صالح",
                errorEn = "Invalid phone number"
            )
        }

        if (country.iso == "EG") {
            // Normalize Egypt trunk 0 or direct 10 digits
            val withZero = when {
                localDigits.startsWith("0") -> localDigits
                localDigits.length == 10 && localDigits.startsWith("1") -> "0$localDigits"
                else -> localDigits
            }
            val validPrefix = withZero.startsWith("010") ||
                withZero.startsWith("011") ||
                withZero.startsWith("012") ||
                withZero.startsWith("015")
            if (withZero.length != 11 || !validPrefix) {
                return PhoneValidationResult(
                    isValid = false,
                    errorAr = "رقم مصر يجب أن يكون 11 رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015",
                    errorEn = "Egyptian phone numbers must be 11 digits starting with 010, 011, 012, or 015"
                )
            }
            val e164 = "+20${withZero.drop(1)}"
            return PhoneValidationResult(isValid = true, e164 = e164)
        }

        // International non-Egypt rules
        if (country.iso in stripTrunkZeroCountries && localDigits.startsWith("0")) {
            localDigits = localDigits.drop(1)
        }

        val bounds = countryLengthBounds[country.iso] ?: DEFAULT_NSN_BOUNDS
        if (localDigits.length !in bounds) {
            return PhoneValidationResult(
                isValid = false,
                errorAr = "طول الرقم لا يطابق تنسيق ${country.nameAr} (${bounds.first}–${bounds.last} أرقام بدون رمز الدولة)",
                errorEn = "Number length does not match ${country.nameEn} (${bounds.first}–${bounds.last} digits)"
            )
        }

        val e164 = "${country.dialCode}$localDigits"
        val totalDigits = e164.drop(1).length
        if (totalDigits !in 7..15) {
            return PhoneValidationResult(
                isValid = false,
                errorAr = "رقم الهاتف الدولي غير صالح",
                errorEn = "Invalid international phone number"
            )
        }

        return PhoneValidationResult(isValid = true, e164 = e164)
    }

    /**
     * Normalizes local/international phone numbers to E.164 format.
     */
    fun normalizeToE164(rawInput: String, defaultDialCode: String = Constants.DEFAULT_COUNTRY_DIAL): String? {
        val cleaned = normalizeAsciiDigits(rawInput).trim().replace(Regex("[\\s\\-().]"), "")
        if (cleaned.isEmpty()) return null

        val digitsOnly = cleaned.filter { it in '0'..'9' }
        val e164 = when {
            cleaned.startsWith("+") -> "+$digitsOnly"
            cleaned.startsWith("00") -> "+${digitsOnly.drop(2)}"
            cleaned.startsWith("0") -> defaultDialCode + digitsOnly.drop(1)
            cleaned.startsWith("20") && digitsOnly.length == 12 -> "+$digitsOnly"
            else -> defaultDialCode + digitsOnly
        }

        val (country, local) = CountryCatalog.detectFromE164(e164)
        val validated = validateForCountry(country, local)
        if (validated.isValid) return validated.e164

        // Rescue (r37): bare digits that carry their own country code — a
        // legacy phoneDigits value ("966551234567") or a phonebook entry
        // stored without '+'. The default-country guess above mangles those
        // into a wrong Egyptian-looking number ("+20966551234567"), which the
        // gate prefill and contacts hashing then trust. Try the catalog's
        // dial prefixes, longest first; the first that validates wins. Only
        // reached when the primary interpretation already failed, so local
        // and Egyptian behaviour is untouched.
        if (!cleaned.startsWith("+") && !cleaned.startsWith("00")) {
            rescueBareInternationalDigits(digitsOnly)?.let { return it }
        }

        val digitsCount = e164.drop(1).length
        return if (e164.startsWith("+") && digitsCount in 7..15) e164 else null
    }

    /**
     * Interprets bare [digits] (no '+', no '00', no trunk 0) as dial code +
     * national number using the catalog's dial prefixes, longest first.
     * Returns the validated E.164 of the first country whose rules accept
     * the remainder, or null when no country claims the digits.
     */
    private fun rescueBareInternationalDigits(digits: String): String? {
        if (digits.length < 8) return null
        val byDialLength = CountryCatalog.countries
            .sortedByDescending { it.dialCode.length }
        for (country in byDialLength) {
            val dialDigits = country.dialCode.drop(1)
            if (dialDigits.isEmpty() || !digits.startsWith(dialDigits)) continue
            val national = digits.removePrefix(dialDigits)
            if (national.isEmpty()) continue
            val validated = validateForCountry(country, national)
            if (validated.isValid) return validated.e164
        }
        return null
    }

    fun normalizePhoneCandidates(
        rawInput: String,
        defaultDialCode: String = Constants.DEFAULT_COUNTRY_DIAL
    ): List<String> {
        val cleaned = normalizeAsciiDigits(rawInput).trim().replace(Regex("[\\s\\-().]"), "")
        if (cleaned.isEmpty()) return emptyList()
        val digitsOnly = cleaned.filter { it in '0'..'9' }
        if (digitsOnly.length < 7) return emptyList()

        val candidates = linkedSetOf<String>()
        normalizeToE164(rawInput, defaultDialCode)?.let { candidates.add(it) }
        if (defaultDialCode != Constants.DEFAULT_COUNTRY_DIAL) {
            normalizeToE164(rawInput, Constants.DEFAULT_COUNTRY_DIAL)?.let { candidates.add(it) }
        }
        if (!cleaned.startsWith("+") && !cleaned.startsWith("00")) {
            val noZero = digitsOnly.trimStart('0')
            if (noZero.length == 10 &&
                (noZero.startsWith("10") || noZero.startsWith("11") || noZero.startsWith("12") || noZero.startsWith("15"))
            ) {
                candidates.add("+20$noZero")
            }
            if (noZero.length == 9 && noZero.startsWith("5")) {
                candidates.add("+966$noZero")
                candidates.add("+971$noZero")
            }
        }
        return candidates.toList()
    }

    fun sha256Hash(e164Phone: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(e164Phone.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}
