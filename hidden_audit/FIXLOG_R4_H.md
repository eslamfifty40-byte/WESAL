# FIXLOG — Round 4, Review-fix H: claim arm must respect temporary-ban expiry (REVIEW_R4_PASS2 M1)

- **Date:** 2026-11-27 · **Base:** working tree at HEAD `751ebfe` + all round-4 changes (uncommitted; nothing committed/pushed by this fix).
- **Finding addressed:** `REVIEW_R4_PASS2.md` MAJOR M1 — the §10.3 claim arm in `isCurrentlyBanned()` was `request.auth.token.get('banned', false) == true` with no `banType`/`banExpiresAt` condition, so once the `setUserBanState` function stamps claims, a TEMPORARY ban would keep blocking at the rules layer forever after expiry (until a manual unban stripped the claim), contradicting the round-3 positive-ban semantics preserved in the doc arm.
- **Files changed (1):** `WesalAndroid/firestore.rules` (claim arm + two comment blocks). `firebase/functions/src/index.ts` was inspected and deliberately **not** changed (see §2).

---

## 1) The fix — claim arm before / after (`WesalAndroid/firestore.rules`, `isCurrentlyBanned()`)

**Before** (claim arm, one line):

```
request.auth.token.get('banned', false) == true ||
```

**After** (claim arm now mirrors the doc arm term-for-term):

```
(
  request.auth.token.get('banned', false) == true &&
  (
    request.auth.token.get('banType', '') == 'PERMANENT' ||
    (
      request.auth.token.get('banExpiresAt', 0) is number &&
      request.auth.token.get('banExpiresAt', 0) > request.time.toMillis()
    )
  )
) ||
```

The doc arm directly below is byte-identical in structure — same `.get(key, default)` reads, same `== 'PERMANENT'` comparison (the doc arm is case-sensitive, so the claim arm is too), same `is number` type guard, same `> request.time.toMillis()` comparison. The surrounding gate is unchanged: `isSignedIn() && !isSuperAdmin() && !isNumericIdSuperAdmin() && !isActiveModerator() &&` still evaluates the numeric-ID super-admin exemptions **before** either arm. Comments updated in place (the §10.3 header block and the claim-arm block) to record the mirrored semantics.

Effect: a temporary ban stamped into claims blocks only while its expiry is in the future; at expiry the claim arm evaluates false exactly like the doc arm, so the user is admitted consistently by both layers instead of being let in by the client-side doc check while every gated surface keeps denying underneath.

## 2) Claim format as deployed by the function — no function change needed

`setUserBanState` (`WesalAndroid/firebase/functions/src/index.ts:464-469`) stamps:

| Claim | Type | Value / units |
|---|---|---|
| `banned` | boolean | `true` on ban; key deleted on unban |
| `banType` | string | normalized `.toUpperCase()` → exactly `"PERMANENT"` or `"TEMPORARY"` |
| `banExpiresAt` | number (JS `Number(...)`) | **epoch milliseconds** — the client passes a Long of millis (real expiry for temporary bans, `0` for permanent; `UserRepositoryImpl.kt` `notifyBanStateChanged`, verified in REVIEW_R4_PASS2) |

This is already the rules-comparable form, identical in type and units to what the doc arm reads from the user doc and compares against `request.time.toMillis()`:

- Millis values (~1.7×10¹²) are far below 2⁵³, so JSON claim serialization preserves them exactly; in rules the value surfaces as a `number` (int/float), which the `is number` guard accepts and which compares legally against the int returned by `toMillis()`.
- `banType` is guaranteed uppercase by the function, matching the doc arm's case-sensitive `== 'PERMANENT'`.
- Permanent bans stamp `banExpiresAt = 0`, but the `banType == 'PERMANENT'` disjunct fires first, so they remain banned via the claim arm — same as the doc arm.

Because the format needed no adjustment, `index.ts` is untouched and the function's Firestore behaviour (it writes no Firestore fields at all — claims + `revokeRefreshTokens` only) is unchanged. Field names `banned`/`banType`/`banExpiresAt` are preserved, as required (only rules read these claims; the client never does).

## 3) Why the new claim arm is error-safe

- **Absent claim set / absent fields:** every read is `request.auth.token.get(key, default)` — a token with no ban claims (every pre-ban token, every legitimate user) yields `banned → false`, `banType → ''`, `banExpiresAt → 0`; the conjunction is false and the gate falls through to the doc arm. `.get()` on the token map cannot error on a missing key.
- **Unexpected types:** a non-boolean `banned` fails `== true`; a non-string `banType` fails `== 'PERMANENT'`; a non-numeric `banExpiresAt` (string/Timestamp-shaped) is stopped by the `is number` guard **before** any ordering comparison — the exact pattern the round-3 doc arm uses to avoid the evaluation-error-becomes-blanket-deny failure. No path through the arm can raise an evaluation error.
- **Expired temporary ban:** `banType` is `'TEMPORARY'` (≠ `'PERMANENT'`) and the numeric expiry is ≤ now → arm is false → NOT banned via the claim arm, matching the doc arm's verdict for the same ban.
- **Exemptions first:** super admins / numeric-ID owners (10001/10002) / active moderators are excluded by the `!isSuperAdmin() && !isNumericIdSuperAdmin() && !isActiveModerator()` prefix before either arm is consulted, unchanged from round 3/4-D.

## 4) Verification

- **Delimiter balance** (`firestore.rules`, comment/string-stripped, depth-scanned): braces 90/90, parens 463/463, brackets 30/30, depth scan clean (never negative, ends at zero).
- **No other dependence on the old claim-arm shape:** `grep` for `token.get('banned'`, `token.get('banType'`, `token.get('banExpiresAt'`, `token.banned` across `firestore.rules` returns only lines 121–126 — all inside `isCurrentlyBanned()`. No other rules function reads the ban claims.
- **Doc arm untouched:** read-back of the final function confirms the doc arm is verbatim round-3 logic and the exemption prefix is unchanged.
- **Deploy order unchanged:** this fix rides the already-planned rules deploy, which remains gated on the functions deploy going first (FIXLOG_R4_D).
