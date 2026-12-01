# FIXLOG R37 — international phone verification (branch `r37-international-phone`, NOT merged, NOT released)

Owner order (2026-12-01): «عايزك تشغلي كل الارقام يعني يشتغل مصري ويشتغل برة»
— phone verification must work for ALL numbers, Egyptian and international.
This round audited the whole international path end-to-end (picker →
validation → normalization → server canonicalization → Zavu delivery →
registry → gate/contacts discovery) and fixed every place a valid foreign
number could be rejected, mangled, or silently failed. Egyptian behaviour is
unchanged (pinned by tests). The mandatory phone gate is untouched — no
bypass for anyone.

## NOT DONE / حدود صريحة (read first)

1. **The server change is NOT deployed — PENDING OWNER-TOKEN DEPLOY.**
   `supabase/functions/send-phone-code/index.ts` now distinguishes a Zavu
   destination rejection (`delivery_rejected`) from a transport/config
   failure (`delivery_failed`) and logs Zavu's answer server-side. The
   stored Supabase credential lacks `edge_functions` scope, so this deploys
   only in an owner-token session, exactly like previous function deploys.
   Until then the LIVE function still returns generic `delivery_failed` for
   both cases; the app's new `delivery_rejected` Arabic mapping
   (PhoneOtpLogic) ships now and is inert until the deploy lands. All
   CLIENT fixes below are live in the app build itself and need no deploy.
2. **Zavu's actual delivery coverage per country is outside our code.**
   WhatsApp delivery requires the destination to be reachable on WhatsApp
   and inside Meta's rules (the «ابدأ» 24h window for free-form messages);
   the SMS fallback rides Zavu's routes and the free plan's credit. If Zavu
   has no working route to a given country/number, the code still cannot
   arrive — after this round the user at least gets an honest
   «المزوّد رفض الرقم» (post-deploy) instead of a generic failure. No
   coverage is claimed beyond what Zavu/Meta actually deliver.
3. **Nothing is device-verified.** Code audit + fixes + unit tests + CI.
   The owner's on-device test (including with the foreign number that
   prompted this round) remains the only verdict.
4. **Pasted-full-number ambiguity for wide-NSN-range countries.** In the
   digits-only phone fields, a pasted full international number is split
   into dial code + national number only when the unstripped digits cannot
   be a plausible local number for the selected country. For countries
   whose national range is very wide (e.g. Germany 6–13, Italy via the
   default range), a pasted full number can be indistinguishable from a
   long local number and is then treated as local. Typed local numbers —
   the primary flow — are always handled correctly, and the prefill path
   (detectFromE164) splits by construction.
5. **Argentina's mobile reshaping (9/15 rules) is not implemented.** An
   Argentine number is passed through byte-identical to the server like
   every other number (client/server parity holds); Argentina-specific
   domestic-format rewriting was out of scope and is not claimed.
6. **Russian trunk-8 typed numbers** («8916…») are now rejected at entry by
   the correct 10-digit NSN bound with the honest length error, instead of
   being accepted into a wrong +7 number that delivery would fail on
   anyway. The user removes the 8 and the number verifies.

## Root causes found and fixed (per item)

### 1. CountryCatalog coverage + client/server parity — FIXED
- **Catalog was partial: 94 countries.** A user whose country was missing
  (Iceland, Estonia, Chad, Cambodia, most of Africa/Oceania/Central
  America…) could not pick their country at all, and `detectFromE164`
  fell back to Egypt for their number. Added 107 entries → **201
  countries, every ITU geographic dial code** (territories sharing a
  parent code — +1 NANP, +7, +44, +39, +61, +262 — validate through the
  parent entry; their NSN lengths are identical by construction).
  Evidence: `authentication/CountryCatalog.kt` (list + coverage comment);
  invariant test `everyCatalogDialCodeDetectsBackToSameDialCode`.
- **`detectFromE164` no-match fallback returned the raw "+…" string as the
  "local" part** → a foreign prefill landed in the gate as Egypt + the
  whole international string. Now returns digits only
  (`CountryCatalog.kt`, detectFromE164).
- **NSN bounds rejected server-valid numbers** (`core/util/PhoneUtils.kt`
  countryLengthBounds): Germany was 9..11 (real NSN up to 13), Indonesia
  9..12 (up to 13), and the unlisted-country default was 6..13 (real NSNs
  run 4..14). The server accepts any total 7–15 digits, so the client was
  rejecting numbers the server would have taken. Widened DE → 6..13,
  ID → 9..13, default → 4..14 (new `DEFAULT_NSN_BOUNDS`), and added
  verified bounds for ~90 more countries. The Egyptian strict pattern is
  unchanged and still matches the server's exactly.

### 2. Verify/login flow for a foreign selection — FIXED
- **Italy trunk zero was stripped** (`PhoneUtils.stripTrunkZeroCountries`
  contained "IT"): `+39 06 …` became `+39 6…` — a different number than
  the server canonicalizes (the server keeps the zero), so the code went
  to a mangled target and the registry hash could never match. Removed
  "IT" (with a comment recording why). Italian landlines and mobiles now
  validate byte-identical to the server.
- **Pasted full international numbers were rejected in the picker flow.**
  `validateForCountry` stripped the dial code only for "+ddd"/"00ddd"
  forms, but the verify/login fields keep digits only
  (`VerifyPhoneViewModel.updatePhoneInput` filters `isDigit`), so a Saudi
  pasting "966551234567" hit the 9-digit national check with 12 digits
  and was refused. Now bare dial digits are stripped when the unstripped
  form cannot be a plausible local number for the selected country
  (`isPlausibleLocalDigits`); a locally typed number that fits the local
  shape is never touched.
- **Prefill for foreign stored numbers was mangled.** A legacy
  `phoneDigits` like "966551234567" (no '+') went through
  `normalizeToE164`'s Egyptian-default fallback and came out as
  "+20966551234567", which `verificationPrefillE164` then handed to the
  gate. Added `rescueBareInternationalDigits`: when the primary
  interpretation fails validation, catalog dial prefixes (longest first)
  are tried on the bare digits and the first validating country wins.
  Only reached after the primary path failed — Egyptian/local behaviour
  byte-identical to before (pinned by tests). This also fixes contacts
  candidates for phonebook entries stored without '+'.
- **Placeholders were Egyptian for every country** ("010xxxxxxxx" on
  VerifyPhoneScreen and PhoneLoginScreen). Now country-aware (EG
  unchanged, SA/AE "5xxxxxxxx", others neutral).
- Resend + error surfacing verified: both VMs funnel through
  `PhoneUtils.validateForCountry` + `PhoneOtpLogic.arabicMessageForErrorCode`,
  so the fixes and the new `delivery_rejected` copy apply to gate,
  phone-login, profile-setup and profile change-phone alike.

### 3. WhatsApp «ابدأ» step — VERIFIED CLEAN, one fix
- The handoff (`presentation/components/WesalComponents.kt`
  `rememberWhatsAppOtpHandoff`) opens `Constants.WHATSAPP_OTP_WINDOW_URL`
  = `https://wa.me/201013545227?text=ابدأ` — OUR business number
  +201013545227 with «ابدأ» prefilled; the user's number is never embedded
  anywhere. `WesalShareUtils.openWhatsAppLink` offers the
  WhatsApp/WhatsApp Business chooser when both are installed, direct open
  when one is, generic fallback when neither — identical for foreign and
  Egyptian users. Verified clean.
- **Fix:** `WhatsAppOtpNotArrivedHint` printed the business number in
  Egyptian local format "01013545227", which cannot be dialled from
  outside Egypt. Now prints +201013545227 (works from Egypt too).

### 4. Server side — parity CONFIRMED; rejection surfacing PREPARED (pending deploy, see NOT DONE #1)
- Parity re-verified: `_shared/phone.ts normalizePhoneE164` accepts any
  '+'-prefixed E.164 of 7–15 digits, strict mobile pattern only for +20;
  `verify-phone-code` uses the same shared normalizer. Rate limits
  (5/hour/phone, 60s resend, 5 attempts) and the Firebase-ID-token check
  are untouched.
- `send-phone-code/index.ts`: `sendCodeViaZavu` discarded Zavu's error
  bodies (`await res.text()` into the void), so a destination rejection
  and a network outage produced the same generic `delivery_failed`. It
  now returns a typed outcome; an explicit HTTP rejection on both
  channels yields the new stable code `delivery_rejected` with an honest
  Arabic message, and the failure detail (channel + Zavu status/body,
  keyed by phone HASH — never the number or the code) is logged
  server-side via console.error.

### 5. Contacts discovery + gate parity — VERIFIED CLEAN
- `PhoneVerificationMirror` is pure E.164-string/hash logic — no country
  assumption. `SupabasePhoneClient` registry reads/writes key on
  `phone_hash`/`phone_e164` verbatim. `PhoneDiscoveryLogic.acceptsTarget`
  has no phone-shape inputs at all. `PhoneContactsHelper` matches via
  `normalizePhoneCandidates`/`normalizeToE164` + `sha256Hash` — it
  inherits the item-2 rescue fix, so a verified foreign number is
  discoverable by its E.164 hash exactly like an Egyptian one. Hash
  contract pinned by test against server-computed sha256 values.

### 6. Tests — NEW
- `app/src/test/java/com/wesal/messenger/InternationalPhoneTest.kt`:
  16 tests covering +966, +971, +1, +44, +39 (trunk zero kept), +49
  (long NSN), +354/+235 (new catalog entries), Egyptian regression set,
  pasted-full-number splitting, byte-identical E.164 pass-through
  (server parity), bare-digit rescue, prefill detection, catalog
  coverage + dial-code round-trip invariant, sha256 registry-hash
  contract, and the `delivery_rejected` copy. All pre-existing tests
  unchanged.
