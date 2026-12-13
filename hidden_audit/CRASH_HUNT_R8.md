# CRASH HUNT — Round 8 (commit 25da0b9): app closes instantly on open

Owner report (2026-11-27 09:33): after installing the round-8 build the app
"بيخش ويخرج في نفس لحظة" — opens and closes in the same instant. He had
been at the phone-verification gate and may have just verified (WhatsApp
code) and reached Home for the first time on this build. Static
investigation only (no device/logcat). Verdict: **one CONFIRMED crash
cause, fixed in the working tree (not committed).**

## 1. PRIME SUSPECT — `painterResource(R.mipmap.ic_launcher)` — ✅ CONFIRMED-RISK (THE crash)

Evidence chain:

- `res/mipmap-anydpi-v26/ic_launcher.xml` is an `<adaptive-icon>`
  (background `@color/ic_launcher_background` + foreground
  `@mipmap/ic_launcher_foreground` + monochrome). PNG fallbacks exist only
  in the density buckets.
- `app/build.gradle.kts:19` — **minSdk = 26**. Every installable device
  therefore resolves `R.mipmap.ic_launcher` to the anydpi-v26
  **adaptive-icon XML**, never to a PNG.
- Compose BOM 2024.11.00 (Compose UI 1.7.5). `painterResource()`'s
  documented contract: it loads "either fully rasterized images (ex. PNG
  or JPG files) or VectorDrawable xml assets — API based xml Drawables
  are not supported"; an adaptive icon makes it throw
  `IllegalArgumentException: Only VectorDrawables and rasterized asset
  types are supported ex. PNG, JPG` **at composition time**. (Corroborated
  by multiple independent codebases carrying the exact same workaround
  comment for `R.mipmap.ic_launcher`.)
- Call sites (the only three `R.mipmap` references in the whole app, all
  new in round 8):
  - `chat/ChatsListScreen.kt:171` (now :178) — the pinned «مساعد وِصال»
    row in the **static header** of the chats list. It composes
    unconditionally the moment Home opens — zero chats, search active,
    hidden-chats locked, all states.
  - `aiassistant/AssistantChatScreen.kt:155` (header) and `:446`
    (empty-state hero) — would crash the assistant screen itself too.

Crash mechanics matching the symptom exactly: launch → gate passed (or
verification state cached) → HOME composes → ChatsListScreen header →
`Image(painterResource(R.mipmap.ic_launcher))` → IllegalArgumentException
during composition → process dies. Every relaunch repeats it → "opens and
closes in the same instant". Before verification he sat at the gate
(NavHost-level screen, no ChatsListScreen), which is why the build
appeared fine until he got through the gate.

### Fix applied (working tree, uncommitted)

All three sites now load `R.mipmap.ic_launcher_foreground` instead:

- It resolves to a **real PNG in every density bucket**
  (hdpi/mdpi/xhdpi/xxhdpi/xxxhdpi) and — verified by directory listing —
  there is **no** `ic_launcher_foreground.xml` in `mipmap-anydpi-v26`
  (that folder holds only `ic_launcher.xml` + `ic_launcher_round.xml`),
  so nothing can shadow it back into an XML on API 26+.
- The foreground PNG is itself the **complete icon artwork** (opaque
  rounded-square WESAL logo, visually inspected at xxxhdpi) — and all
  three call sites already clip with `RoundedCornerShape`, so it renders
  exactly like the app icon.
- `painterResource()` on a PNG takes the safe BitmapPainter path used
  all over the app. No new dependencies, no new machinery.
- Comments at each site record WHY `ic_launcher` must never be used with
  painterResource, so this doesn't regress.
- Alternative considered and rejected: rasterizing the adaptive drawable
  via `ContextCompat.getDrawable(...).toBitmap()` — works, but adds
  Canvas/bitmap code with intrinsic-size edge cases to three call sites
  for zero visual gain over the existing full-artwork PNG.

Files touched (brace/paren/bracket balance = 0/0/0 on both):
- `WesalAndroid/app/src/main/java/com/wesal/messenger/chat/ChatsListScreen.kt`
- `WesalAndroid/app/src/main/java/com/wesal/messenger/aiassistant/AssistantChatScreen.kt`

## 2. DataStore (`AssistantHistoryStore`) — CLEARED

- `aiassistant/AssistantHistoryStore.kt:19`: single top-level
  `private val Context.assistantDataStore by preferencesDataStore(name = "wesal_assistant_prefs")`
  — the canonical one-instance pattern; the "multiple DataStores active
  for the same file" exception requires two delegates for one file.
- All DataStore names in the app are distinct:
  `wesal_settings_prefs` (UserPreferencesDataStore.kt:33),
  `wesal_upload_sessions` (ChatRepositoryImpl.kt:73),
  `wesal_assistant_prefs`. No collision.
- The store is a Hilt `@Singleton` on `@ApplicationContext`, referenced
  only by `AssistantViewModel`; all load/save/clear calls are wrapped in
  `runCatching`, and blank-uid calls return early.

## 3. WesalNavHost routing — CLEARED

Round-8 diff is consistent end to end: `Routes.AI_ASSISTANT =
"ai_assistant"` (WesalNavHost.kt) is used identically in the
protected-routes set (only consulted by the signed-out redirect
`LaunchedEffect`), in `onOpenAssistant = { navController.navigate(Routes.AI_ASSISTANT) }`,
and in `composable(Routes.AI_ASSISTANT) { AssistantChatScreen(...) }`.
No startDestination or deep-link change; nothing throws at NavHost
composition.

## 4. HomeScreen / ChatsListScreen signature changes — CLEARED (except #1)

- `onOpenAssistant: () -> Unit = {}` has a default at both levels
  (HomeScreen.kt, ChatsListScreen.kt:50) and is passed through
  explicitly; all other call sites keep compiling against the default.
- The pinned row lives in the static header (outside the filtered
  LazyColumn, outside archive/hidden/search modes) — no conditional
  composition hazard, no list-state involvement. Its only runtime risk
  was the painter (#1); the rest of the row is pre-existing components
  (`WesalVerifiedBadge`, theme palette, strings).

## 5. Eager initialization at app start — CLEARED

- `AssistantViewModel` is a `@HiltViewModel` created **only** via
  `hiltViewModel()` inside `AssistantChatScreen`, which composes only on
  the `ai_assistant` route. Its `init` (history load + observeCurrentUser)
  cannot run at launch.
- `SupabaseAssistantClient` and `AssistantHistoryStore` are plain
  injected classes — no `object`, no companion init, no static state.
- `AssistantLogic` is a pure Kotlin `object` (strings/lists/functions);
  it is exercised by JVM unit tests (`AssistantLogicTest`, green in CI),
  which proves no Android-runtime hazard at class load.

## 6. Blast radius on the gate → home path — CLEARED (except #1)

The round-8 diff (e9b02ca..25da0b9) touches nothing in MainViewModel,
the verification gate, or Home data. The ONLY round-8 code that executes
on the launch → gate → home path is the pinned row in ChatsListScreen
(plus the inert pass-through lambda in HomeScreen). Its crash was #1.

## Bottom line for the parent agent

- Root cause: `painterResource(R.mipmap.ic_launcher)` → adaptive-icon
  `IllegalArgumentException` when Home first composes. Fixed at all 3
  sites by switching to the raster `ic_launcher_foreground` asset.
- Working tree only — **not committed/pushed** (2 files, +14/−3).
  CI compile is still the real verification once committed.
- No other round-8 runtime crash risk found on the launch path.
