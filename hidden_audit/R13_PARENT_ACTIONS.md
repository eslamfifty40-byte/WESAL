# R13 parent actions — prepared 2026-11-27 ~19:45 Cairo (research run)

Round 13 commit `b7cc804` is pushed to `origin/main`. CI run 46043519416
("WESAL Android Build & Test") started 2026-11-27T17:39:14Z, still in
progress at check time; r12 runs took 8–9 min. Release v1.0.0-r13 is NOT
published yet — the main agent publishes it after CI passes, in the live
chat. Do NOT message the user about r13 until then: he explicitly wants
one update, after his own device test, no piecemeal narration.

Three parent actions remain (FIXLOG_R13.md "Requires parent action"):

## 1. Firestore rules — surgical console deploy (stories `isOfficial` arms)

Only the stories block changed in `WesalAndroid/firestore.rules` (lines
~721+). Live rules ≈ repo for this block (never surgically edited before),
so deploy exactly this diff — do not redeploy the whole repo file (the
groupMemberAdditionsAllowed hardening must stay NOT live):

```diff
       allow create: if isSignedIn() && !isCurrentlyBanned() && request.resource.data.ownerUid == request.auth.uid;
+      // Round 13 (Item D clarification): isOfficial is an ADMIN-ONLY stamp.
+      // A create may carry isOfficial=true only from a numericId super
+      // admin (10001/10002); everyone else's story is born non-official.
+      allow create: if isSignedIn() && !isCurrentlyBanned() && request.resource.data.ownerUid == request.auth.uid &&
+        (request.resource.data.get('isOfficial', false) == false || isNumericIdSuperAdmin());
       allow update: if isSignedIn() && !isCurrentlyBanned() && (
         resource.data.ownerUid == request.auth.uid ||
         request.resource.data.diff(resource.data).affectedKeys().hasOnly(['viewerIds'])
-      );
+      ) &&
+      // The flag is immutable for non-super-admins: an owner update may not
+      // flip isOfficial either way; only a super admin may change it.
+      (request.resource.data.get('isOfficial', false) == resource.data.get('isOfficial', false) || isNumericIdSuperAdmin());
```

Verify in console history after publish. Until deployed, app layers 1+2
(client ANDs the flag with the author's admin status) hold the gate for
all app users; only a raw-API attacker could bypass.

This deploy is NOT blocked by the exhausted Firestore write quota (rules
publish is not a document write) — it can be done tonight.

## 2. Supabase Edge Function `ai-assistant` — per-model timeout + total budget

Source: `WesalAndroid/supabase/functions/ai-assistant/index.ts`, function
`askGemini` (lines ~103–171). Current code has NO timeout on the
`fetch` calls — a stalled model burns the platform timeout serially,
which is the dominant cause of the owner's "assistant replies very slowly".

Exact change (client already aligned: connect 8s / read 45s):
- (a) Wrap EACH model attempt's fetch in `AbortSignal.timeout(12_000)`,
  so a stalled model fails over in ≤12s. Treat the abort like the
  existing `catch` (try next model).
- (b) Keep the chain fastest-first: `MODELS =
  ["gemini-3.5-flash", "gemini-3.8-flash", "gemini-flash-latest"]`
  (verified live 2026-11-27).
- (c) Enforce a ~40s TOTAL budget across the whole chain (deadline taken
  before the loop; break out when exceeded), then return the existing
  honest error shape (`null` → existing error path; 429-only → quota).
- Daily-cap (429) and error honesty unchanged.

Deploy with the Supabase CLI using the owner's `wesal-deploy` token
(7-day, expires 2026-12-04; value never recorded — ask the owner for a
fresh token via secure entry if expired). Do NOT touch `GEMINI_API_KEY`.

This deploy is also NOT blocked by the Firestore quota — can be done tonight.

## 3. `system_config/app_update` — set ONCE, after the quota resets

BLOCKED until the Firestore daily write quota resets: midnight Pacific =
**10:00 Cairo, Saturday 2026-11-28**. A runonce cron
(`wesal-r13-app-update`) is scheduled for 2026-11-28T10:30 Africa/Cairo
to do this. Fields (from the r12 agent report):

- `enabled`, `latestVersionCode`, `minSupportedVersionCode`, `apkUrl`,
  `messageAr`, `messageEn`, `mandatory`, `updatedAt`, `updatedByUid`
- `latestVersionCode` = r13's versionCode. versionCode is derived in
  `WesalAndroid/app/build.gradle`: `(GITHUB_RUN_NUMBER ?: 1) + 100`
  (r12 was 297). Get the real number from the published v1.0.0-r13
  release / CI run — NEVER guess it. If the release is not published
  yet at 10:30, do NOT set the doc; leave a note for the main agent.
- `apkUrl` = the tinyurl target (https://tinyurl.com/wesal-Messenger),
  same as r12. `mandatory` per the owner's standing rule (outdated users
  see the prompt on open, current users see nothing).
- If the console write still fails with RESOURCE_EXHAUSTED / quota,
  stop and report — do not retry blindly, do not propose the paid
  upgrade (owner's standing free-only rule).
