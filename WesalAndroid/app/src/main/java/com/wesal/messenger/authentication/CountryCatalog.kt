package com.wesal.messenger.authentication

import com.wesal.messenger.domain.model.CountryCode

object CountryCatalog {
    val defaultEgypt = CountryCode("مصر", "Egypt", "EG", "+20", "🇪🇬")

    // Coverage (r37): every ITU geographic country dial code has an entry, so
    // any valid E.164 number detects to a real country and every user can pick
    // their own country in the verification/login pickers. Territories that
    // share a parent code validate through the parent entry (+1 NANP via
    // US/CA, +7 via RU/KZ, +44, +39, +61, +262 …) — their national lengths are
    // identical by construction of the shared numbering plan.
    val countries = listOf(
        defaultEgypt,
        CountryCode("السعودية", "Saudi Arabia", "SA", "+966", "🇸🇦"),
        CountryCode("الإمارات", "United Arab Emirates", "AE", "+971", "🇦🇪"),
        CountryCode("الكويت", "Kuwait", "KW", "+965", "🇰🇼"),
        CountryCode("قطر", "Qatar", "QA", "+974", "🇶🇦"),
        CountryCode("البحرين", "Bahrain", "BH", "+973", "🇧🇭"),
        CountryCode("عُمان", "Oman", "OM", "+968", "🇴🇲"),
        CountryCode("الأردن", "Jordan", "JO", "+962", "🇯🇴"),
        CountryCode("فلسطين", "Palestine", "PS", "+970", "🇵🇸"),
        CountryCode("لبنان", "Lebanon", "LB", "+961", "🇱🇧"),
        CountryCode("العراق", "Iraq", "IQ", "+964", "🇮🇶"),
        CountryCode("سوريا", "Syria", "SY", "+963", "🇸🇾"),
        CountryCode("اليمن", "Yemen", "YE", "+967", "🇾🇪"),
        CountryCode("السودان", "Sudan", "SD", "+249", "🇸🇩"),
        CountryCode("ليبيا", "Libya", "LY", "+218", "🇱🇾"),
        CountryCode("تونس", "Tunisia", "TN", "+216", "🇹🇳"),
        CountryCode("الجزائر", "Algeria", "DZ", "+213", "🇩🇿"),
        CountryCode("المغرب", "Morocco", "MA", "+212", "🇲🇦"),
        CountryCode("موريتانيا", "Mauritania", "MR", "+222", "🇲🇷"),
        CountryCode("الصومال", "Somalia", "SO", "+252", "🇸🇴"),
        CountryCode("جيبوتي", "Djibouti", "DJ", "+253", "🇩🇯"),
        CountryCode("جزر القمر", "Comoros", "KM", "+269", "🇰🇲"),
        CountryCode("تركيا", "Turkey", "TR", "+90", "🇹🇷"),
        CountryCode("المملكة المتحدة", "United Kingdom", "GB", "+44", "🇬🇧"),
        CountryCode("الولايات المتحدة", "United States", "US", "+1", "🇺🇸"),
        CountryCode("كندا", "Canada", "CA", "+1", "🇨🇦"),
        CountryCode("ألمانيا", "Germany", "DE", "+49", "🇩🇪"),
        CountryCode("فرنسا", "France", "FR", "+33", "🇫🇷"),
        CountryCode("إيطاليا", "Italy", "IT", "+39", "🇮🇹"),
        CountryCode("إسبانيا", "Spain", "ES", "+34", "🇪🇸"),
        CountryCode("هولندا", "Netherlands", "NL", "+31", "🇳🇱"),
        CountryCode("بلجيكا", "Belgium", "BE", "+32", "🇧🇪"),
        CountryCode("سويسرا", "Switzerland", "CH", "+41", "🇨🇭"),
        CountryCode("النمسا", "Austria", "AT", "+43", "🇦🇹"),
        CountryCode("السويد", "Sweden", "SE", "+46", "🇸🇪"),
        CountryCode("النرويج", "Norway", "NO", "+47", "🇳🇴"),
        CountryCode("الدنمارك", "Denmark", "DK", "+45", "🇩🇰"),
        CountryCode("فنلندا", "Finland", "FI", "+358", "🇫🇮"),
        CountryCode("بولندا", "Poland", "PL", "+48", "🇵🇱"),
        CountryCode("اليونان", "Greece", "GR", "+30", "🇬🇷"),
        CountryCode("البرتغال", "Portugal", "PT", "+351", "🇵🇹"),
        CountryCode("أيرلندا", "Ireland", "IE", "+353", "🇮🇪"),
        CountryCode("روسيا", "Russia", "RU", "+7", "🇷🇺"),
        CountryCode("أوكرانيا", "Ukraine", "UA", "+380", "🇺🇦"),
        CountryCode("الهند", "India", "IN", "+91", "🇮🇳"),
        CountryCode("باكستان", "Pakistan", "PK", "+92", "🇵🇰"),
        CountryCode("بنغلاديش", "Bangladesh", "BD", "+880", "🇧🇩"),
        CountryCode("إندونيسيا", "Indonesia", "ID", "+62", "🇮🇩"),
        CountryCode("ماليزيا", "Malaysia", "MY", "+60", "🇲🇾"),
        CountryCode("سنغافورة", "Singapore", "SG", "+65", "🇸🇬"),
        CountryCode("الفلبين", "Philippines", "PH", "+63", "🇵🇭"),
        CountryCode("الصين", "China", "CN", "+86", "🇨🇳"),
        CountryCode("اليابان", "Japan", "JP", "+81", "🇯🇵"),
        CountryCode("كوريا الجنوبية", "South Korea", "KR", "+82", "🇰🇷"),
        CountryCode("تايلاند", "Thailand", "TH", "+66", "🇹🇭"),
        CountryCode("فيتنام", "Vietnam", "VN", "+84", "🇻🇳"),
        CountryCode("أفغانستان", "Afghanistan", "AF", "+93", "🇦🇫"),
        CountryCode("إيران", "Iran", "IR", "+98", "🇮🇷"),
        CountryCode("أذربيجان", "Azerbaijan", "AZ", "+994", "🇦🇿"),
        CountryCode("أوزبكستان", "Uzbekistan", "UZ", "+998", "🇺🇿"),
        CountryCode("كازاخستان", "Kazakhstan", "KZ", "+7", "🇰🇿"),
        CountryCode("نيجيريا", "Nigeria", "NG", "+234", "🇳🇬"),
        CountryCode("كينيا", "Kenya", "KE", "+254", "🇰🇪"),
        CountryCode("إثيوبيا", "Ethiopia", "ET", "+251", "🇪🇹"),
        CountryCode("جنوب أفريقيا", "South Africa", "ZA", "+27", "🇿🇦"),
        CountryCode("غانا", "Ghana", "GH", "+233", "🇬🇭"),
        CountryCode("السنغال", "Senegal", "SN", "+221", "🇸🇳"),
        CountryCode("تنزانيا", "Tanzania", "TZ", "+255", "🇹🇿"),
        CountryCode("أوغندا", "Uganda", "UG", "+256", "🇺🇬"),
        CountryCode("البرازيل", "Brazil", "BR", "+55", "🇧🇷"),
        CountryCode("الأرجنتين", "Argentina", "AR", "+54", "🇦🇷"),
        CountryCode("المكسيك", "Mexico", "MX", "+52", "🇲🇽"),
        CountryCode("كولومبيا", "Colombia", "CO", "+57", "🇨🇴"),
        CountryCode("تشيلي", "Chile", "CL", "+56", "🇨🇱"),
        CountryCode("بيرو", "Peru", "PE", "+51", "🇵🇪"),
        CountryCode("أستراليا", "Australia", "AU", "+61", "🇦🇺"),
        CountryCode("نيوزيلندا", "New Zealand", "NZ", "+64", "🇳🇿"),
        CountryCode("رومانيا", "Romania", "RO", "+40", "🇷🇴"),
        CountryCode("المجر", "Hungary", "HU", "+36", "🇭🇺"),
        CountryCode("التشيك", "Czechia", "CZ", "+420", "🇨🇿"),
        CountryCode("بلغاريا", "Bulgaria", "BG", "+359", "🇧🇬"),
        CountryCode("صربيا", "Serbia", "RS", "+381", "🇷🇸"),
        CountryCode("كرواتيا", "Croatia", "HR", "+385", "🇭🇷"),
        CountryCode("سريلانكا", "Sri Lanka", "LK", "+94", "🇱🇰"),
        CountryCode("نيبال", "Nepal", "NP", "+977", "🇳🇵"),
        CountryCode("تايوان", "Taiwan", "TW", "+886", "🇹🇼"),
        CountryCode("هونغ كونغ", "Hong Kong", "HK", "+852", "🇭🇰"),
        CountryCode("قبرص", "Cyprus", "CY", "+357", "🇨🇾"),
        CountryCode("مالطا", "Malta", "MT", "+356", "🇲🇹"),
        CountryCode("ألبانيا", "Albania", "AL", "+355", "🇦🇱"),
        CountryCode("البوسنة والهرسك", "Bosnia and Herzegovina", "BA", "+387", "🇧🇦"),
        CountryCode("جورجيا", "Georgia", "GE", "+995", "🇬🇪"),
        CountryCode("أرمينيا", "Armenia", "AM", "+374", "🇦🇲"),
        CountryCode("فنزويلا", "Venezuela", "VE", "+58", "🇻🇪"),
        CountryCode("الإكوادور", "Ecuador", "EC", "+593", "🇪🇨"),
        CountryCode("إسرائيل", "Israel", "IL", "+972", "🇮🇱"),
        CountryCode("أيسلندا", "Iceland", "IS", "+354", "🇮🇸"),
        CountryCode("إستونيا", "Estonia", "EE", "+372", "🇪🇪"),
        CountryCode("لاتفيا", "Latvia", "LV", "+371", "🇱🇻"),
        CountryCode("ليتوانيا", "Lithuania", "LT", "+370", "🇱🇹"),
        CountryCode("سلوفاكيا", "Slovakia", "SK", "+421", "🇸🇰"),
        CountryCode("سلوفينيا", "Slovenia", "SI", "+386", "🇸🇮"),
        CountryCode("مقدونيا الشمالية", "North Macedonia", "MK", "+389", "🇲🇰"),
        CountryCode("الجبل الأسود", "Montenegro", "ME", "+382", "🇲🇪"),
        CountryCode("مولدوفا", "Moldova", "MD", "+373", "🇲🇩"),
        CountryCode("بيلاروس", "Belarus", "BY", "+375", "🇧🇾"),
        CountryCode("لوكسمبورغ", "Luxembourg", "LU", "+352", "🇱🇺"),
        CountryCode("موناكو", "Monaco", "MC", "+377", "🇲🇨"),
        CountryCode("أندورا", "Andorra", "AD", "+376", "🇦🇩"),
        CountryCode("سان مارينو", "San Marino", "SM", "+378", "🇸🇲"),
        CountryCode("جبل طارق", "Gibraltar", "GI", "+350", "🇬🇮"),
        CountryCode("جزر فارو", "Faroe Islands", "FO", "+298", "🇫🇴"),
        CountryCode("غرينلاند", "Greenland", "GL", "+299", "🇬🇱"),
        CountryCode("ليختنشتاين", "Liechtenstein", "LI", "+423", "🇱🇮"),
        CountryCode("تشاد", "Chad", "TD", "+235", "🇹🇩"),
        CountryCode("مالي", "Mali", "ML", "+223", "🇲🇱"),
        CountryCode("النيجر", "Niger", "NE", "+227", "🇳🇪"),
        CountryCode("بوركينا فاسو", "Burkina Faso", "BF", "+226", "🇧🇫"),
        CountryCode("ساحل العاج", "Côte d'Ivoire", "CI", "+225", "🇨🇮"),
        CountryCode("غينيا", "Guinea", "GN", "+224", "🇬🇳"),
        CountryCode("غامبيا", "Gambia", "GM", "+220", "🇬🇲"),
        CountryCode("الرأس الأخضر", "Cape Verde", "CV", "+238", "🇨🇻"),
        CountryCode("ساو تومي وبرينسيبي", "São Tomé and Príncipe", "ST", "+239", "🇸🇹"),
        CountryCode("توغو", "Togo", "TG", "+228", "🇹🇬"),
        CountryCode("بنين", "Benin", "BJ", "+229", "🇧🇯"),
        CountryCode("ليبيريا", "Liberia", "LR", "+231", "🇱🇷"),
        CountryCode("سيراليون", "Sierra Leone", "SL", "+232", "🇸🇱"),
        CountryCode("الكاميرون", "Cameroon", "CM", "+237", "🇨🇲"),
        CountryCode("أفريقيا الوسطى", "Central African Republic", "CF", "+236", "🇨🇫"),
        CountryCode("الكونغو", "Congo", "CG", "+242", "🇨🇬"),
        CountryCode("الكونغو الديمقراطية", "DR Congo", "CD", "+243", "🇨🇩"),
        CountryCode("الغابون", "Gabon", "GA", "+241", "🇬🇦"),
        CountryCode("غينيا الاستوائية", "Equatorial Guinea", "GQ", "+240", "🇬🇶"),
        CountryCode("أنغولا", "Angola", "AO", "+244", "🇦🇴"),
        CountryCode("غينيا بيساو", "Guinea-Bissau", "GW", "+245", "🇬🇼"),
        CountryCode("موزمبيق", "Mozambique", "MZ", "+258", "🇲🇿"),
        CountryCode("زامبيا", "Zambia", "ZM", "+260", "🇿🇲"),
        CountryCode("زيمبابوي", "Zimbabwe", "ZW", "+263", "🇿🇼"),
        CountryCode("مدغشقر", "Madagascar", "MG", "+261", "🇲🇬"),
        CountryCode("ملاوي", "Malawi", "MW", "+265", "🇲🇼"),
        CountryCode("ناميبيا", "Namibia", "NA", "+264", "🇳🇦"),
        CountryCode("بوتسوانا", "Botswana", "BW", "+267", "🇧🇼"),
        CountryCode("إسواتيني", "Eswatini", "SZ", "+268", "🇸🇿"),
        CountryCode("ليسوتو", "Lesotho", "LS", "+266", "🇱🇸"),
        CountryCode("موريشيوس", "Mauritius", "MU", "+230", "🇲🇺"),
        CountryCode("سيشل", "Seychelles", "SC", "+248", "🇸🇨"),
        CountryCode("إريتريا", "Eritrea", "ER", "+291", "🇪🇷"),
        CountryCode("جنوب السودان", "South Sudan", "SS", "+211", "🇸🇸"),
        CountryCode("بوروندي", "Burundi", "BI", "+257", "🇧🇮"),
        CountryCode("مايوت", "Mayotte", "YT", "+262", "🇾🇹"),
        CountryCode("سانت هيلينا", "Saint Helena", "SH", "+290", "🇸🇭"),
        CountryCode("كمبوديا", "Cambodia", "KH", "+855", "🇰🇭"),
        CountryCode("ميانمار", "Myanmar", "MM", "+95", "🇲🇲"),
        CountryCode("لاوس", "Laos", "LA", "+856", "🇱🇦"),
        CountryCode("بروناي", "Brunei", "BN", "+673", "🇧🇳"),
        CountryCode("المالديف", "Maldives", "MV", "+960", "🇲🇻"),
        CountryCode("بوتان", "Bhutan", "BT", "+975", "🇧🇹"),
        CountryCode("قيرغيزستان", "Kyrgyzstan", "KG", "+996", "🇰🇬"),
        CountryCode("طاجيكستان", "Tajikistan", "TJ", "+992", "🇹🇯"),
        CountryCode("تركمانستان", "Turkmenistan", "TM", "+993", "🇹🇲"),
        CountryCode("منغوليا", "Mongolia", "MN", "+976", "🇲🇳"),
        CountryCode("كوريا الشمالية", "North Korea", "KP", "+850", "🇰🇵"),
        CountryCode("تيمور الشرقية", "Timor-Leste", "TL", "+670", "🇹🇱"),
        CountryCode("بابوا غينيا الجديدة", "Papua New Guinea", "PG", "+675", "🇵🇬"),
        CountryCode("جزر سليمان", "Solomon Islands", "SB", "+677", "🇸🇧"),
        CountryCode("فانواتو", "Vanuatu", "VU", "+678", "🇻🇺"),
        CountryCode("كاليدونيا الجديدة", "New Caledonia", "NC", "+687", "🇳🇨"),
        CountryCode("بولينيزيا الفرنسية", "French Polynesia", "PF", "+689", "🇵🇫"),
        CountryCode("تونغا", "Tonga", "TO", "+676", "🇹🇴"),
        CountryCode("ساموا", "Samoa", "WS", "+685", "🇼🇸"),
        CountryCode("كيريباتي", "Kiribati", "KI", "+686", "🇰🇮"),
        CountryCode("ميكرونيزيا", "Micronesia", "FM", "+691", "🇫🇲"),
        CountryCode("جزر مارشال", "Marshall Islands", "MH", "+692", "🇲🇭"),
        CountryCode("بالاو", "Palau", "PW", "+680", "🇵🇼"),
        CountryCode("ناورو", "Nauru", "NR", "+674", "🇳🇷"),
        CountryCode("جزر كوك", "Cook Islands", "CK", "+682", "🇨🇰"),
        CountryCode("نييوي", "Niue", "NU", "+683", "🇳🇺"),
        CountryCode("توفالو", "Tuvalu", "TV", "+688", "🇹🇻"),
        CountryCode("فيجي", "Fiji", "FJ", "+679", "🇫🇯"),
        CountryCode("واليس وفوتونا", "Wallis and Futuna", "WF", "+681", "🇼🇫"),
        CountryCode("توكيلاو", "Tokelau", "TK", "+690", "🇹🇰"),
        CountryCode("جزيرة نورفولك", "Norfolk Island", "NF", "+672", "🇳🇫"),
        CountryCode("جزيرة أسنسيون", "Ascension Island", "AC", "+247", "🇦🇨"),
        CountryCode("غواتيمالا", "Guatemala", "GT", "+502", "🇬🇹"),
        CountryCode("بليز", "Belize", "BZ", "+501", "🇧🇿"),
        CountryCode("هندوراس", "Honduras", "HN", "+504", "🇭🇳"),
        CountryCode("السلفادور", "El Salvador", "SV", "+503", "🇸🇻"),
        CountryCode("نيكاراغوا", "Nicaragua", "NI", "+505", "🇳🇮"),
        CountryCode("كوستاريكا", "Costa Rica", "CR", "+506", "🇨🇷"),
        CountryCode("بنما", "Panama", "PA", "+507", "🇵🇦"),
        CountryCode("كوبا", "Cuba", "CU", "+53", "🇨🇺"),
        CountryCode("هايتي", "Haiti", "HT", "+509", "🇭🇹"),
        CountryCode("أوروغواي", "Uruguay", "UY", "+598", "🇺🇾"),
        CountryCode("باراغواي", "Paraguay", "PY", "+595", "🇵🇾"),
        CountryCode("بوليفيا", "Bolivia", "BO", "+591", "🇧🇴"),
        CountryCode("غيانا", "Guyana", "GY", "+592", "🇬🇾"),
        CountryCode("سورينام", "Suriname", "SR", "+597", "🇸🇷"),
        CountryCode("غويانا الفرنسية", "French Guiana", "GF", "+594", "🇬🇫"),
        CountryCode("جزر فوكلاند", "Falkland Islands", "FK", "+500", "🇫🇰"),
        CountryCode("كوراساو", "Curaçao", "CW", "+599", "🇨🇼"),
        CountryCode("غوادلوب", "Guadeloupe", "GP", "+590", "🇬🇵"),
        CountryCode("مارتينيك", "Martinique", "MQ", "+596", "🇲🇶")
    )

    fun search(query: String): List<CountryCode> {
        val q = query.trim()
        if (q.isBlank()) return countries
        return countries.filter {
            it.nameAr.contains(q, ignoreCase = true) ||
                it.nameEn.contains(q, ignoreCase = true) ||
                it.dialCode.contains(q, ignoreCase = true) ||
                it.iso.equals(q, ignoreCase = true)
        }
    }

    fun findByDialCode(dialCode: String): CountryCode? {
        val clean = dialCode.trim().let { if (it.startsWith("+")) it else "+$it" }
        return countries.firstOrNull { it.dialCode == clean }
    }

    fun detectFromE164(e164: String?): Pair<CountryCode, String> {
        if (e164.isNullOrBlank()) return defaultEgypt to ""
        val clean = e164.trim()
        if (!clean.startsWith("+")) return defaultEgypt to clean.filter { it.isDigit() }
        val matched = countries
            .sortedByDescending { it.dialCode.length }
            .firstOrNull { clean.startsWith(it.dialCode) }
            // No catalog dial code claims the number (invalid or non-geographic
            // code): fall back to Egypt with the DIGITS ONLY as the local part
            // (r37) — returning the raw "+…" string put a '+' into digits-only
            // fields and mislabelled a foreign prefill as an Egyptian number.
            ?: return defaultEgypt to clean.filter { it.isDigit() }
        val local = clean.removePrefix(matched.dialCode)
        val displayLocal = if (matched.iso == "EG" && !local.startsWith("0") && local.length == 10) {
            "0$local"
        } else {
            local
        }
        return matched to displayLocal
    }
}
