# FIXLOG R23 — Stage 2 activation + Settings message-plane switch

Release: **v1.0.0-r23**, versionCode **347**.
Branch: `stage2-activation` (merge `d8b5cee` + switch `25131e0`), fast-forwarded to main.
Owner request (2026-11-28 19:52): when the quota-finished message appears, he flips the
backend himself from inside the app, «من غير كود» — a switch in Settings. Delivery was
halted once by a security check on the push step and completed in a fresh session after
the owner's explicit go-ahead (2026-11-28 20:14).

## 1) Merge of failover-stage2 (072204e) into main (r22, 1e90590)

Only 2 files had content conflicts; 4 auto-merged and were hand-verified:

- **AdminVerificationScreen.kt** — BOTH features survived: r18's
  `AdminSection.OFFICIAL_STORY` (official-story publishing in the admin panel) and
  Stage 2's message-plane card + its ViewModel state.
- **ChatDetailViewModel.kt** — the r18 official-chat lock guard, Stage 2's both-arm
  replay/`attemptedStore` tracking, and r20's no-caller-lock send shape all present.
- **WesalApplication.kt** — Stage 2's outbox replay (both-arm existence check) and
  r20's wrapper removal both present; the auth listener also drives the plane
  bootstrap/re-assert (see §2).
- **WesalListenerService.kt** — import conflict resolved (both imports kept); r18's
  `CallTimeoutLogic.NO_ANSWER_TIMEOUT_MS + 5_000` callee-notification backstop and
  Stage 2's msg-inbox poller both present.
- **ChatRepositoryImpl.kt** — conflict 1: adjacent field blocks, both kept.
  Conflict 2 (the predicted r20-vs-Stage-2 collision in `sendTextMessage`): resolved
  as r20's **cache-first read (`getDocCachedFirst`) wrapped in Stage 2's
  quota-death-tolerant `runCatching`** — a null snapshot falls back to locally-derived
  participants and plane routing; a snapshot that says "missing" keeps the honest
  failure. A merge-duplicated `kotlinx.coroutines.delay` import was removed.

### In-merge regression found and fixed

Stage 2's plane delivered-ack in `pollPlaneChatOnce` handed ids to the shared 5 s
throttle and **dropped them inside the window** — the exact defect r20 removed from
the Firestore arm (the cursor had already advanced, so burst tails sat at SENT
indefinitely). Replaced with `ackPlaneDeliveredBatched` /
`flushPendingPlaneDelivered`: accumulate + trailing flush over the shared
`deliveredThrottleMs` window, chunked at 200.

## 2) The Settings switch (commit 25131e0)

One shared control drives both UIs — no divergence:

- **MessagePlaneRouter**: `PlaneConfig` gains `auto`; the new wire value `"auto"`
  («تلقائي») parses to Supabase-preferred under the same health rules (Supabase
  carries traffic while routable — no daily cap; Firestore fallback; both-dead
  discovers against Supabase). Absent/unrecognized values keep the dark Firestore
  default. `normalizeWireValue` added.
- **UserRepository.setMessagePlanePreference(wire)** (new interface method +
  `messagePlanePreference()` + `MessagePlanePreference` model): **local effect
  first** — the numeric-ID gate (10001/10002) is answered by a **cache-first own-doc
  read** (`Source.CACHE`, no server round trip, so it works while Firestore is
  quota-dead), then DataStore persist + router hydrate; the fleet write follows
  best-effort through the existing fully-gated `updateMessagePlaneConfig` (extended
  to accept `"auto"`; action log unchanged). On write failure the pick stays
  persisted as outstanding. State derivation: selected = desired ?? doc ?? "auto";
  `fleetSynced` drives the honest copy in both UIs — «مفعّل للكل» vs «مفعّل على
  جهازك الآن — هيتعمم على الكل أول ما فايربيز يقبل الكتابة».
- **Re-assert**: `bootstrapAndReassertMessagePlane()` runs on every sign-in
  (WesalApplication auth listener), on Settings open, and when the doc listener sees
  divergence. A **deliberate** pick is re-written until it lands; a
  **bootstrap-seeded** pick yields to a live fleet doc instead of stomping another
  admin's landed choice. The Application listener accepts `"auto"`, prefers a
  persisted desired value at hydration, and clears the desired once the doc carries
  it.
- **Settings UI**: admin-only card (numeric-ID gate) in SettingsScreen with the
  three states «تلقائي» / «Firebase» / «Supabase», explanatory copy, and the
  sync-status line. The admin-panel card was rewired from `updateMessagePlaneConfig`
  to the same `setMessagePlanePreference`, with the sync-status line added (its two
  force buttons and copy otherwise unchanged).
- **Tests**: `MessagePlaneRouterTest` extended — wire parsing for all three values +
  dark default, auto-config routing across all four health states,
  `normalizeWireValue`. Existing Stage-2 suites (MessageMergeLogic, InboxMergeLogic,
  SupabaseMessageMapper) untouched and passing in CI.

## 3) Bootstrap state — NOT landed server-side, honestly

`system_config/message_plane` was **not** created from the build environment (no
device/console write path exists there, and Firestore writes were quota-dead that
night). The shipped mechanism is the app-side path: on the owner's first r23 launch,
the admin-gated seed applies «تلقائي» locally on his device immediately and attempts
the gated doc write of `"auto"`, re-asserting on later launches until it lands.

## 4) Regression checks

- **r20 send properties verified post-merge on both planes**: the Firestore arm's
  lock wraps only `batch.commit()` (identical to r20's shipped shape) with the ACK
  await after release; the plane arm holds no lock across its network call; both-down
  → `MessageQueuedException` (QUEUED, never failed); delivered-refs accumulate with
  a guaranteed trailing flush on both arms (§1).
- **r18 dedupe untouched** — `AuthRepositoryImpl.kt` had no merge conflict and no
  changes.
- **r21/r22 call files untouched** by the merge (pinned camera pair,
  CallSessionController audio/ringback, screen pipeline, PiP all as shipped).
- The six Stage-2 Edge Functions were already DEPLOYED (ACTIVE v1) before this
  round and were **not** redeployed; their sources ride along in the merge only.

## 5) Publish outcome (this session's real numbers)

- **Branch state confirmed independently**: `git ls-remote` shows
  `stage2-activation` on GitHub at `25131e0` (the earlier push had landed); local
  branch identical. `main` was at `1e90590` (r22).
- **Branch CI**: run **46173638555** — completed / **SUCCESS** (verified by direct
  `gh run view`, headSha 25131e0).
- **Merge**: fast-forward `main` 1e90590 → 25131e0, pushed. Diff scope: 31 files,
  ALL under `WesalAndroid/`; no changes to `google-services.json`, the manifest, or
  Gradle files — package name and Firebase project unchanged; `hidden_audit/` and
  `preview_royal_frame_1536.png` never staged; nothing paid.
- **Main CI**: run **46174869483** — completed / **SUCCESS** (direct `gh run view`);
  run_number **247** → **versionCode 347** (gradle formula GITHUB_RUN_NUMBER + 100;
  cross-checked against r22: run_number 244 → versionCode 344).
- **Release**: https://github.com/eslamfifty40-byte/WESAL/releases/tag/v1.0.0-r23 —
  assets `WESAL.apk` **and** `WESAL-Messenger.apk`, each **62,084,527 bytes**.
- **APK sha256**: `f3cc39527815991a5f38edf962712db7cd67fcc5bdfc9155554be0ad75ff9def`
  (CI artifact of the main run; release assets are copies of it).
- **Signing cert**: 791-byte DER certificate parsed from the APK v2 signing block,
  SHA-256 `d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d` —
  **MATCH** with every prior release.
- **tinyurl**: https://tinyurl.com/wesal-Messenger — its destination is confirmed
  (from TinyURL's own download-preview page) to be the standing target
  `https://github.com/eslamfifty40-byte/WESAL/releases/latest/download/WESAL.apk`,
  and a fresh download of that URL returns exactly the r23 asset (62,084,527 bytes,
  sha256 identical to the CI artifact). Note: from this VM, TinyURL now serves a
  JavaScript download-preview interstitial instead of the bare redirect it served in
  earlier rounds, so the byte-identical check was completed against the destination
  URL rather than through the redirect; on the owner's phone the preview page leads
  to the same file. All downloaded copies were deleted afterwards.

## 6) Honest remainder

**Call signaling stays on Firestore — the switch moves MESSAGES only.** When the
Firestore daily quota dies, calls still wait for the renewal (~10:00 Cairo); messages
on the Supabase plane do not. The fleet-wide plane flip completes only when the
`system_config/message_plane` write lands (quota permitting); until then each
admin's own device honors its local pick immediately, which is exactly the escape
the owner asked for.
