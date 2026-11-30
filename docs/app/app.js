/* Wesal TV — original webOS app (vanilla JS, ES6/Promise style for Chromium 53+).
   Talks to the owner's Xtream gateway: player_api.php JSON + /live /movie /series URLs. */
(function () {
'use strict';

var DEFAULT_SERVER = 'https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1/xtream';
var LS_KEY = 'wesaltv_session_v1';

/* ---------------- i18n (v1.3.0) ----------------
   Full UI string table, Arabic (default) and English. Server-provided
   names (channels, items, account names) are never translated — the
   one exception (v1.3.2) is CATEGORY names, which get a display-time
   Arabic localization via localizeCatName() when the UI language is
   Arabic; the cached server data itself is never mutated.
   The active language is persisted per device (wesaltv_lang) and the
   switch flips <html> lang/dir live, then re-renders the current
   screen. Static markup carries data-i18n / data-i18n-ph attributes;
   dynamic strings go through t(). */
var LANG_KEY = 'wesaltv_lang';
var lang = 'ar';
try { if (localStorage.getItem(LANG_KEY) === 'en') lang = 'en'; } catch (e) {}
var STRINGS = {
ar: {
  loading: 'جاري التحميل…', verifying: 'جاري التحقق من الاشتراك…', checking: 'جاري التحقق…',
  accounts_sub: 'اختر حسابًا للدخول أو أضف حسابًا جديدًا',
  add_account: '+ إضافة حساب', no_accounts: 'لا توجد حسابات محفوظة — أضف حسابك الأول من الزر بالأسفل',
  qr_caption: 'امسح لتحميل التطبيق', add_account_title: 'إضافة حساب جديد',
  edit_account_title: 'تعديل بيانات الدخول', acc_name: 'اسم الحساب', server: 'السيرفر',
  username: 'اسم المستخدم', password: 'كلمة المرور', name_ph: 'مثال: Xtream',
  show: 'إظهار', hide: 'إخفاء', save_enter: 'حفظ ودخول', save: 'حفظ',
  fill_all: 'من فضلك املأ كل الخانات',
  name_lock_error: 'اسم الحساب لازم يكون Wesal TV بالظبط عشان يفتح سيرفرنا',
  net_error: 'تعذر الاتصال بالسيرفر — تحقق من الإنترنت وحاول مرة أخرى',
  auth_error: 'بيانات الدخول غير صحيحة أو الاشتراك منتهي',
  net_error_short: 'تعذر الاتصال بالسيرفر — تحقق من الإنترنت',
  del: 'حذف', back: '‹ رجوع',
  home_live: 'مباشر', home_movies: 'أفلام', home_series: 'مسلسلات', home_sport: 'رياضة',
  search: 'بحث', accounts: 'الحسابات', settings: 'الإعدادات',
  account_colon: 'الحساب: ', expires_colon: 'ينتهي: ',
  lifetime: 'اشتراك مدى الحياة', lifetime_short: 'مدى الحياة',
  fav_hint: 'الزرار الأصفر أو الضغط المطوّل على OK: إضافة للمفضلة',
  side_search_in: 'بحث في ', side_favs: 'المفضلة', side_history: 'المشاهدة الأخيرة',
  side_latest: 'الأحدث', side_all: 'الكل',
  no_items: 'لا توجد عناصر', no_items_here: 'لا توجد عناصر هنا',
  load_error: 'تعذر تحميل القوائم — تحقق من الاتصال', retry: 'إعادة المحاولة',
  type_movie: 'فيلم', type_series: 'مسلسل', type_episode: 'حلقة',
  episodes: 'الحلقات', episode_n: 'الحلقة ', no_episodes: 'لا توجد حلقات متاحة',
  season: 'الموسم ', ep_count_suffix: ' حلقة',
  eps_loading: 'جاري تحميل الحلقات…', eps_error: 'تعذر تحميل الحلقات — تحقق من الاتصال',
  search_ph: 'اكتب اسم قناة أو فيلم أو مسلسل…',
  search_prompt: 'اكتب كلمة للبحث في القنوات والأفلام والمسلسلات',
  search_loading: 'جاري تحميل القوائم…', no_results: 'لا توجد نتائج مطابقة',
  no_saved_yet: 'لا توجد حسابات محفوظة بعد',
  exit_q: 'هل تريد الخروج من Wesal TV؟', yes: 'نعم', no: 'لا', confirm: 'تأكيد',
  player_hint: 'رجوع للخروج من المشغل',
  play_error: 'تعذر تشغيل هذا المحتوى — اضغط رجوع وحاول مرة أخرى',
  audio_only: 'قناة صوتية — الصوت يعمل بدون صورة',
  live: 'مباشر', play: 'تشغيل', pause: 'إيقاف',
  volume: 'الصوت', brightness: 'الإضاءة', speed: 'السرعة', reset: 'إعادة',
  resumed_from: 'تم الاستكمال من ',
  set_general: 'عامة', set_player: 'المشغّل', set_playlist: 'القوائم', set_account: 'الحساب',
  language: 'اللغة', lang_value: 'العربية',
  sections_visibility: 'إظهار / إخفاء أقسام الرئيسية',
  vis_on: 'ظاهر', vis_off: 'مخفي', on: 'مفعّل', off: 'موقوف',
  skip_interval: 'مدة التقديم والترجيع', seconds_word: 'ثانية',
  resume_watch: 'استكمال المشاهدة', history_enable: 'سجل المشاهدة',
  clear_history: 'مسح سجل المشاهدة', clear_favs: 'حذف المفضلة', reset_app: 'إعادة ضبط التطبيق',
  confirm_clear_history: 'مسح سجل المشاهدة بالكامل؟',
  confirm_clear_favs: 'حذف كل العناصر من المفضلة؟',
  confirm_reset: 'إعادة ضبط التطبيق؟ سيتم حذف كل الحسابات والبيانات المحفوظة على الجهاز',
  done: 'تم', show_data: 'إظهار البيانات', hide_data: 'إخفاء البيانات', saved_note: 'تم الحفظ',
  edit_creds: 'تعديل اسم المستخدم وكلمة المرور', exit_app: 'خروج من التطبيق',
  logout: 'تسجيل الخروج', expiry_label: 'انتهاء الاشتراك', account_label: 'الحساب'
},
en: {
  loading: 'Loading…', verifying: 'Verifying subscription…', checking: 'Checking…',
  accounts_sub: 'Choose an account to sign in, or add a new one',
  add_account: '+ Add account', no_accounts: 'No saved accounts — add your first account from the button below',
  qr_caption: 'Scan to download the app', add_account_title: 'Add a new account',
  edit_account_title: 'Edit sign-in details', acc_name: 'Account name', server: 'Server',
  username: 'Username', password: 'Password', name_ph: 'e.g. Xtream',
  show: 'Show', hide: 'Hide', save_enter: 'Save & sign in', save: 'Save',
  fill_all: 'Please fill in all fields',
  name_lock_error: 'The account name must be exactly "Wesal TV" to open our server',
  net_error: 'Could not reach the server — check your internet and try again',
  auth_error: 'Wrong sign-in details or expired subscription',
  net_error_short: 'Could not reach the server — check your internet',
  del: 'Delete', back: '‹ Back',
  home_live: 'Live', home_movies: 'Movies', home_series: 'Series', home_sport: 'Sports',
  search: 'Search', accounts: 'Accounts', settings: 'Settings',
  account_colon: 'Account: ', expires_colon: 'Expires: ',
  lifetime: 'Lifetime subscription', lifetime_short: 'Lifetime',
  fav_hint: 'Yellow button or long-press OK: add to favorites',
  side_search_in: 'Search in ', side_favs: 'Favorites', side_history: 'Recently watched',
  side_latest: 'Latest', side_all: 'All',
  no_items: 'No items', no_items_here: 'Nothing here',
  load_error: 'Could not load the lists — check your connection', retry: 'Retry',
  type_movie: 'Movie', type_series: 'Series', type_episode: 'Episode',
  episodes: 'Episodes', episode_n: 'Episode ', no_episodes: 'No episodes available',
  season: 'Season ', ep_count_suffix: ' episodes',
  eps_loading: 'Loading episodes…', eps_error: 'Could not load episodes — check your connection',
  search_ph: 'Type a channel, movie or series name…',
  search_prompt: 'Type to search channels, movies and series',
  search_loading: 'Loading lists…', no_results: 'No matching results',
  no_saved_yet: 'No saved accounts yet',
  exit_q: 'Do you want to exit Wesal TV?', yes: 'Yes', no: 'No', confirm: 'Confirm',
  player_hint: 'Back to exit the player',
  play_error: 'Could not play this content — press Back and try again',
  audio_only: 'Audio channel — sound without picture',
  live: 'LIVE', play: 'Play', pause: 'Pause',
  volume: 'Volume', brightness: 'Brightness', speed: 'Speed', reset: 'Reset',
  resumed_from: 'Resumed from ',
  set_general: 'General', set_player: 'Player', set_playlist: 'Playlist', set_account: 'Account',
  language: 'Language', lang_value: 'English',
  sections_visibility: 'Show / hide home sections',
  vis_on: 'Shown', vis_off: 'Hidden', on: 'On', off: 'Off',
  skip_interval: 'Skip interval', seconds_word: 'seconds',
  resume_watch: 'Resume playback', history_enable: 'Watch history',
  clear_history: 'Clear watch history', clear_favs: 'Clear favorites', reset_app: 'Reset the app',
  confirm_clear_history: 'Clear the entire watch history?',
  confirm_clear_favs: 'Remove everything from favorites?',
  confirm_reset: 'Reset the app? All saved accounts and data on this device will be deleted',
  done: 'Done', show_data: 'Show details', hide_data: 'Hide details', saved_note: 'Saved',
  edit_creds: 'Edit username & password', exit_app: 'Exit the app',
  logout: 'Sign out', expiry_label: 'Subscription expiry', account_label: 'Account'
}
};
function t(key) {
  var s = STRINGS[lang] && STRINGS[lang][key];
  return (typeof s === 'string') ? s : (STRINGS.ar[key] || key);
}
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h > 0 ? h + ':' + pad2(m) : m) + ':' + pad2(s);
}

/* ---------------- app settings (v1.3.0) ----------------
   wesaltv_settings_v1: home-section visibility + player/playlist
   preferences. Every settings-screen row reads/writes this object. */
var SETTINGS_KEY = 'wesaltv_settings_v1';
var settings = loadSettingsObj();
function loadSettingsObj() {
  var d = { sport: true, movies: true, series: true, skip: 30, resume: true, history: true };
  try {
    var raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      var o = JSON.parse(raw);
      for (var k in d) if (o && typeof o[k] !== 'undefined') d[k] = o[k];
    }
  } catch (e) {}
  return d;
}
function saveSettingsObj() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
}
function applyHomeSections() {
  var map = { movies: settings.movies, series: settings.series, sport: settings.sport };
  for (var nav in map) {
    var el = document.querySelector('.home-tile[data-nav="' + nav + '"]');
    if (el) el.style.display = map[nav] ? '' : 'none';
  }
}

/* ---------------- resume positions (v1.3.0) ----------------
   wesaltv_resume_v1: { accountKey: { itemKey: {pos, dur} } } — itemKey
   is 'movies|<stream_id>' or 'episode|<episode_id>'; live never resumes. */
var RESUME_KEY = 'wesaltv_resume_v1';
function resumeEntry(key) {
  if (!key || !settings.resume) return null;
  var per = loadStore(RESUME_KEY)[accountKey()] || {};
  return per[key] || null;
}
function resumeSave(key, pos, dur) {
  if (!key || !settings.resume || !isFinite(pos) || pos <= 0) return;
  var all = loadStore(RESUME_KEY);
  var k = accountKey();
  var per = all[k] || {};
  per[key] = { pos: Math.floor(pos), dur: Math.floor(dur || 0) };
  all[k] = per;
  saveStore(RESUME_KEY, all);
}
function resumeClear(key) {
  if (!key) return;
  var all = loadStore(RESUME_KEY);
  var per = all[accountKey()];
  if (per && per[key]) { delete per[key]; all[accountKey()] = per; saveStore(RESUME_KEY, all); }
}

/* ---------------- device player prefs (volume / brightness) ---------- */
var VOL_KEY = 'wesaltv_volume';
var BRT_KEY = 'wesaltv_brightness';
function getVolume() {
  var v = parseInt(localStorage.getItem(VOL_KEY), 10);
  return isNaN(v) ? 100 : Math.max(0, Math.min(100, v));
}
function getBrightness() {
  var v = parseInt(localStorage.getItem(BRT_KEY), 10);
  return isNaN(v) ? 100 : Math.max(100, Math.min(160, v));
}
function applyVolume() { if (video) video.volume = getVolume() / 100; }
function applyBrightness() {
  if (!video) return;
  var b = getBrightness();
  video.style.filter = b > 100 ? 'brightness(' + (b / 100) + ')' : '';
}

/* ---------------- state ---------------- */
var session = null;              // {server, username, password, exp, name}
var cache = { loaded: false, loading: false, loadError: false, ownerKey: '',
  liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [] };
var seriesInfoCache = {};        // series_id -> get_series_info response (per account)
/* Response cache reset: the catalog belongs to ONE account (ownerKey).
   Switching accounts without an explicit logout must never leak the
   previous account's catalog or series info into the new session. */
function resetCatalog() {
  cache = { loaded: false, loading: false, loadError: false, ownerKey: '',
    liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [] };
  seriesInfoCache = {};
}
var browse = { kind: 'live', catId: 'all', view: 'cat', pendingSport: false };
var browseRestoreKey = null;     // focus identity saved when browse DOM is torn down
/* v1.3.0: sorting was removed entirely at the owner's request — items
   always stay in the server's default order. */
var currentSeries = null;
var lastFocus = {};              // screenId -> element

/* ---------------- navigation stack (v1.3.0) ----------------
   A real history stack: every forward navigation pushes ONE entry
   {screen, restore} naming the screen Back should land on and an
   optional restore callback that rebuilds that screen's dynamic
   content (browse/search/settings re-render from cache). Back pops
   exactly one entry — player→its origin, episodes→browse/search,
   edit→settings, settings/search/browse→their opener. An empty stack
   means we are on a root screen (home / accounts), where Back keeps
   the exit-confirmation dialog. Entering the player pushes its origin
   the same way, so exitPlayer is just a pop — one mechanism, no
   parallel return path. */
var navStack = [];
function pushNav(restore) {
  navStack.push({ screen: activeScreen, restore: restore || null });
}
function popNav() {
  var e = navStack.pop();
  if (!e) return false;
  showScreen(e.screen);
  if (e.restore) e.restore();
  return true;
}
function resetNav() { navStack = []; }

/* ---------------- favorites + history ----------------
   wesaltv_favs_v1 / wesaltv_history_v1: objects keyed by account
   (server|username) -> array of item snapshots
   {kind:'live'|'movies'|'series'|'episode', id, name, logo, url?, type?}. */
var FAVS_KEY = 'wesaltv_favs_v1';
var HIST_KEY = 'wesaltv_history_v1';
var favIndex = {};               // "kind|id" -> true, for the live account
function accountKey() { return session ? (session.server + '|' + session.username) : ''; }
function loadStore(key) {
  try {
    var raw = localStorage.getItem(key);
    var o = raw ? JSON.parse(raw) : {};
    return (o && typeof o === 'object') ? o : {};
  } catch (e) { return {}; }
}
function saveStore(key, o) {
  try { localStorage.setItem(key, JSON.stringify(o)); } catch (e) {}
}
function storeList(key) {
  var all = loadStore(key);
  var arr = all[accountKey()];
  return Object.prototype.toString.call(arr) === '[object Array]' ? arr : [];
}
function loadFavIndex() {
  favIndex = {};
  var arr = storeList(FAVS_KEY);
  for (var i = 0; i < arr.length; i++) favIndex[arr[i].kind + '|' + arr[i].id] = true;
}
function isFav(kind, id) { return !!favIndex[kind + '|' + id]; }
function toggleFav(snap) {
  var all = loadStore(FAVS_KEY);
  var k = accountKey();
  var arr = Object.prototype.toString.call(all[k]) === '[object Array]' ? all[k] : [];
  var found = -1;
  for (var i = 0; i < arr.length; i++) {
    if (arr[i].kind === snap.kind && String(arr[i].id) === String(snap.id)) { found = i; break; }
  }
  var nowFav;
  if (found >= 0) { arr.splice(found, 1); nowFav = false; }
  else { arr.unshift(snap); nowFav = true; }
  all[k] = arr;
  saveStore(FAVS_KEY, all);
  loadFavIndex();
  return nowFav;
}
function recordHistory(snap) {
  if (!snap || !settings.history) return;   /* settings: history can be disabled */
  var all = loadStore(HIST_KEY);
  var k = accountKey();
  var arr = Object.prototype.toString.call(all[k]) === '[object Array]' ? all[k] : [];
  arr = arr.filter(function (s) { return !(s.kind === snap.kind && String(s.id) === String(snap.id)); });
  arr.unshift(snap);
  if (arr.length > 30) arr.length = 30;
  all[k] = arr;
  saveStore(HIST_KEY, all);
}

/* ---------------- tiny utils ---------------- */
function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function fmtExpiry(exp) {
  if (!exp) return '—';
  var d = new Date(exp * 1000);
  if (d.getFullYear() >= 2100) return t('lifetime');
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
}
function api(url) {
  return new Promise(function (resolve, reject) {
    var x = new XMLHttpRequest();
    x.open('GET', url, true);
    x.timeout = 30000;
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      if (x.status >= 200 && x.status < 300) {
        try { resolve(JSON.parse(x.responseText)); }
        catch (e) { reject(new Error('bad json')); }
      } else { reject(new Error('http ' + x.status)); }
    };
    x.onerror = function () { reject(new Error('network')); };
    x.ontimeout = function () { reject(new Error('timeout')); };
    x.send();
  });
}
function apiBase() { return session.server.replace(/\/+$/, ''); }
function authUrl(server, user, pass) {
  return server.replace(/\/+$/, '') + '/player_api.php?username=' +
    encodeURIComponent(user) + '&password=' + encodeURIComponent(pass);
}
function actionUrl(action, extra) {
  return authUrl(session.server, session.username, session.password) +
    '&action=' + action + (extra || '');
}
function liveUrl(id) { return apiBase() + '/live/' + encodeURIComponent(session.username) + '/' + encodeURIComponent(session.password) + '/' + id + '.m3u8'; }
function movieUrl(id, ext) { return apiBase() + '/movie/' + encodeURIComponent(session.username) + '/' + encodeURIComponent(session.password) + '/' + id + '.' + (ext || 'mp4'); }
function seriesUrl(id, ext) { return apiBase() + '/series/' + encodeURIComponent(session.username) + '/' + encodeURIComponent(session.password) + '/' + id + '.' + (ext || 'mp4'); }

/* ---------------- screens & focus ---------------- */
var SCREENS = ['screen-splash', 'screen-accounts', 'screen-add-account', 'screen-home', 'screen-browse',
               'screen-episodes', 'screen-search', 'screen-settings', 'screen-edit-account', 'screen-player'];
var activeScreen = 'screen-splash';
var focusedEl = null;

/* DOM hygiene: heavy lists are torn down when their screen is left, so
   inactive screens never retain hundreds of tiles in memory (the data
   itself stays in the in-memory response cache). Exception: navigating
   INTO the player keeps the source screen intact, because exitPlayer
   returns to exactly that screen and scroll/focus position. The
   batched window (<= ~240 tiles) bounds what is retained meanwhile. */
function clearHeavyDom(dest) {
  if (dest === activeScreen || dest === 'screen-player') return;
  if (activeScreen === 'screen-browse') {
    browseRestoreKey = focusKeyOf(focusedEl);
    $('browse-grid').innerHTML = '';
    $('browse-side').innerHTML = '';
    delete pagers['browse-grid'];
    lastFocus['screen-browse'] = null;
  } else if (activeScreen === 'screen-episodes') {
    $('ep-list').innerHTML = '';
    lastFocus['screen-episodes'] = null;
  } else if (activeScreen === 'screen-search') {
    $('search-grid').innerHTML = '';
    delete pagers['search-grid'];
    lastFocus['screen-search'] = null;
  }
}
function showScreen(id) {
  /* leaving Settings always re-masks the credentials */
  if (activeScreen === 'screen-settings' && id !== 'screen-settings') settingsShown = false;
  hidePanels();
  clearHeavyDom(id);
  for (var i = 0; i < SCREENS.length; i++) {
    $(SCREENS[i]).className = 'screen' + (SCREENS[i] === 'screen-player' ? ' player-screen' : '') +
      (SCREENS[i] === id ? ' active' : '');
  }
  activeScreen = id;
  focusedEl = null;
  var target = lastFocus[id];
  /* a remembered element may have become invisible since (e.g. a home
     tile hidden by the section-visibility settings) — never focus it */
  if (target && target.offsetParent === null && document.contains(target)) target = null;
  target = target || firstContentFocusable(id);
  if (target) setFocus(target);
}
function focusablesIn(screenId) {
  var root = $(screenId);
  var nodes = root.querySelectorAll('.focusable, .home-tile, .cat-chip, .tile, .ep-row');
  var out = [];
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    if (el.offsetParent !== null || el === document.activeElement) out.push(el);
  }
  return out;
}
function firstFocusable(screenId) {
  var list = focusablesIn(screenId);
  return list.length ? list[0] : null;
}
/* Initial focus target: first focusable that is NOT a back button,
   so screens keep opening on their primary content (tile/row/field). */
function firstContentFocusable(screenId) {
  var list = focusablesIn(screenId);
  for (var i = 0; i < list.length; i++) {
    if (!list[i].classList.contains('back-btn') && !list[i].classList.contains('chev-btn') &&
        !list[i].classList.contains('bar-back')) return list[i];
  }
  return list.length ? list[0] : null;
}
function setFocus(el) {
  if (focusedEl) focusedEl.classList.remove('focused');
  focusedEl = el;
  if (el) {
    el.classList.add('focused');
    lastFocus[activeScreen] = el;
    ensureVisible(el);
    maybeGrowPager(el);
    /* keep the overlay scrollbar of the pane holding the focus in
       sync — focus-follow scrolling moves the pane programmatically */
    var sc = el.parentElement;
    while (sc && !sbBars[sc.id]) sc = sc.parentElement;
    if (sc) refreshSb(sc);
  }
}
/* Manual focus-follow scrolling: scrollIntoView on this old Chromium is
   janky (it reflows every scrollable ancestor and can hang under load),
   so compute the target scrollTop directly from bounding rects and set
   it instantly — no animation, one layout read per axis. The focused
   element is brought fully into view with up to one element of context
   where the container has room for it. */
function ensureVisible(el) {
  var c = el.parentElement;
  while (c && c !== document.body) {
    if (c.scrollHeight > c.clientHeight + 4 || c.scrollWidth > c.clientWidth + 4) break;
    c = c.parentElement;
  }
  if (!c || c === document.body) return;
  var er = el.getBoundingClientRect(), cr = c.getBoundingClientRect();
  if (c.scrollHeight > c.clientHeight + 4) {
    var ctx = Math.min(er.height, 90);
    var top = er.top - cr.top + c.scrollTop;
    var bottom = top + er.height;
    if (top - ctx < c.scrollTop) c.scrollTop = Math.max(0, top - ctx);
    else if (bottom + ctx > c.scrollTop + c.clientHeight) c.scrollTop = bottom + ctx - c.clientHeight;
  }
  if (er.left < cr.left) c.scrollLeft -= (cr.left - er.left) + 20;
  else if (er.right > cr.right) c.scrollLeft += (er.right - cr.right) + 20;
}
function moveFocus(dir) {
  if (!focusedEl) { var f = firstFocusable(activeScreen); if (f) setFocus(f); return; }
  var list = focusablesIn(activeScreen);
  var r = focusedEl.getBoundingClientRect();
  var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  var best = null, bestScore = Infinity;
  for (var i = 0; i < list.length; i++) {
    var el = list[i];
    if (el === focusedEl) continue;
    var b = el.getBoundingClientRect();
    if (b.width === 0 && b.height === 0) continue;
    var bx = b.left + b.width / 2, by = b.top + b.height / 2;
    var dx = bx - cx, dy = by - cy;
    var primary, perp;
    if (dir === 'left')  { if (dx >= -4) continue; primary = -dx; perp = Math.abs(dy); }
    else if (dir === 'right') { if (dx <= 4) continue; primary = dx; perp = Math.abs(dy); }
    else if (dir === 'up')    { if (dy >= -4) continue; primary = -dy; perp = Math.abs(dx); }
    else /* down */           { if (dy <= 4) continue; primary = dy; perp = Math.abs(dx); }
    var score = primary + perp * 2.6;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (best) setFocus(best);
}

/* ---------------- session / login ---------------- */
function saveSession() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(session)); } catch (e) {}
}
function loadSaved() {
  try {
    var raw = localStorage.getItem(LS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
function clearSaved() {
  try { localStorage.removeItem(LS_KEY); } catch (e) {}
}
function doAuth(server, user, pass) {
  return api(authUrl(server, user, pass)).then(function (res) {
    if (res && res.user_info && Number(res.user_info.auth) === 1) {
      return { ok: true, exp: Number(res.user_info.exp_date) || 0 };
    }
    return { ok: false, reason: 'auth' };
  }, function () { return { ok: false, reason: 'network' }; });
}
function updateHomeFooter() {
  if (!session) return;
  $('home-account').textContent = t('account_colon') + (session.name || session.username);
  var ex = fmtExpiry(session.exp);
  $('home-expire').textContent = t('expires_colon') + (ex === t('lifetime') ? t('lifetime_short') : ex);
}
function enterApp() {
  resetNav();
  updateHomeFooter();
  applyHomeSections();
  loadFavIndex();
  showScreen('screen-home');
  loadCatalog();
}
/* home top-bar clock (locale follows the UI language, plain fallback) */
function updateClock() {
  var el = $('home-clock');
  if (!el) return;
  var now = new Date();
  var loc = lang === 'ar' ? 'ar-EG' : 'en-GB';
  var ts, ds;
  try { ts = now.toLocaleTimeString(loc); } catch (e) { ts = pad2(now.getHours()) + ':' + pad2(now.getMinutes()); }
  try { ds = now.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  catch (e) { ds = pad2(now.getDate()) + '/' + pad2(now.getMonth() + 1) + '/' + now.getFullYear(); }
  el.textContent = ds + ' • ' + ts;
}
/* ---------------- saved accounts ----------------
   localStorage "wesal_accounts": [{name, server, user, pass}] (ibocast-style).
   The live session keeps using LS_KEY; it is fed from the chosen account. */
var ACCOUNTS_KEY = 'wesal_accounts';
function loadAccounts() {
  try {
    var raw = localStorage.getItem(ACCOUNTS_KEY);
    var list = raw ? JSON.parse(raw) : [];
    return Object.prototype.toString.call(list) === '[object Array]' ? list : [];
  } catch (e) { return []; }
}
function saveAccounts(list) {
  try { localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list)); } catch (e) {}
}
function upsertAccount(acc) {
  var list = loadAccounts();
  for (var i = 0; i < list.length; i++) {
    if (list[i].server === acc.server && list[i].user === acc.user) {
      list[i] = acc; saveAccounts(list); return;
    }
  }
  list.push(acc);
  saveAccounts(list);
}
function hostOf(server) {
  return String(server || '').replace(/^https?:\/\//, '').split('/')[0];
}
function accountNameFor(server, user) {
  var list = loadAccounts();
  for (var i = 0; i < list.length; i++) {
    if (list[i].server === server && list[i].user === user) return list[i].name;
  }
  return '';
}
function openAccounts(msg, push) {
  /* reached from Home/Settings it is a forward navigation (Back pops
     back to the opener); at boot / after logout it is a root screen */
  if (push) pushNav(activeScreen === 'screen-settings' ? showSettings : null);
  $('accounts-error').textContent = msg || '';
  renderAccounts();
  showScreen('screen-accounts');
  var f = firstFocusable('screen-accounts');
  if (f) setFocus(f);
}
function renderAccounts() {
  lastFocus['screen-accounts'] = null;
  var list = loadAccounts();
  var box = $('accounts-list');
  if (!list.length) {
    box.innerHTML = '<div class="grid-msg">' + esc(t('no_accounts')) + '</div>';
    return;
  }
  var html = '';
  for (var i = 0; i < list.length; i++) {
    var a = list[i];
    html += '<div class="acc-row focusable" data-idx="' + i + '">' +
      '<div class="acc-info"><div class="acc-name">' + esc(a.name) + '</div>' +
      '<div class="acc-host" dir="ltr">' + esc(hostOf(a.server)) + '</div></div>' +
      '<div class="acc-del focusable" data-del="' + i + '">' + esc(t('del')) + '</div></div>';
  }
  box.innerHTML = html;
  var rows = box.querySelectorAll('.acc-row');
  for (var j = 0; j < rows.length; j++) rows[j].addEventListener('click', onAccountRowClick);
  var dels = box.querySelectorAll('.acc-del');
  for (var k = 0; k < dels.length; k++) dels[k].addEventListener('click', onAccountDeleteClick);
}
function onAccountRowClick() {
  loginWithAccount(Number(this.getAttribute('data-idx')));
}
function onAccountDeleteClick(ev) {
  if (ev && ev.stopPropagation) ev.stopPropagation(); /* never fall through to login */
  var idx = Number(this.getAttribute('data-del'));
  var list = loadAccounts();
  if (idx < 0 || idx >= list.length) return;
  list.splice(idx, 1);
  saveAccounts(list);
  $('accounts-error').textContent = '';
  renderAccounts();
  if (!focusedEl || !document.contains(focusedEl)) {
    var f = firstFocusable('screen-accounts');
    if (f) setFocus(f);
  }
}
function startSession(acc, exp) {
  session = { server: acc.server, username: acc.user, password: acc.pass, exp: exp, name: acc.name };
  /* a different account must never inherit the previous one's catalog */
  if (cache.ownerKey !== accountKey()) resetCatalog();
  saveSession();
  enterApp();
}
function loginWithAccount(idx) {
  var acc = loadAccounts()[idx];
  if (!acc) return;
  /* defensive: a gateway account always connects under «Wesal TV» */
  if (isOurGateway(acc.server) && acc.name !== 'Wesal TV') {
    acc.name = 'Wesal TV';
    var all = loadAccounts();
    if (all[idx]) { all[idx].name = 'Wesal TV'; saveAccounts(all); }
  }
  $('accounts-error').textContent = t('checking');
  doAuth(acc.server, acc.user, acc.pass).then(function (r) {
    if (r.ok) {
      startSession(acc, r.exp);
    } else {
      $('accounts-error').textContent = r.reason === 'network' ? t('net_error') : t('auth_error');
    }
  });
}

/* ---------------- add account ---------------- */
/* Fixed quick-pick servers (owner's own subscriptions), always first,
   then any distinct server already used by a saved account. */
var SERVER_PRESETS = [
  { label: 'Wesal', url: DEFAULT_SERVER },
  { label: 'ibb-pic.uk', url: 'https://pic.ibb-pic.uk' },
  { label: 'cdnplus-ott.tv', url: 'https://cdnplus-ott.tv' }
];
function buildServerPresets() {
  var presets = [];
  var seen = {};
  var i, p;
  for (i = 0; i < SERVER_PRESETS.length; i++) {
    p = SERVER_PRESETS[i];
    if (!seen[p.url]) { presets.push(p); seen[p.url] = true; }
  }
  var list = loadAccounts();
  for (i = 0; i < list.length; i++) {
    if (list[i].server && !seen[list[i].server]) {
      presets.push({ label: list[i].name, url: list[i].server });
      seen[list[i].server] = true;
    }
  }
  return presets;
}

/* ---------------- combobox dropdowns (add-account form) ----------------
   Each of the name/server fields carries an in-field arrow that opens
   a panel under the field. While a panel is open, Back closes ONLY the
   panel; choosing a row fills the field(s) and returns focus to the field. */
var openPanel = null;            /* null | 'name' | 'server' */
function hidePanels() {
  var np = $('name-panel'), sp = $('server-panel');
  if (np) np.className = 'combo-panel';
  if (sp) sp.className = 'combo-panel';
  openPanel = null;
}
function closePanel(refocusEl) {
  hidePanels();
  if (refocusEl) setFocus(refocusEl);
}
function togglePanel(which) {
  if (openPanel === which) {
    closePanel(which === 'server' ? $('add-server') : $('add-name'));
    return;
  }
  if (which === 'server') openServerPanel();
  else openNamePanel();
}
function openServerPanel() {
  var presets = buildServerPresets();
  var html = '';
  for (var i = 0; i < presets.length; i++) {
    html += '<div class="combo-opt focusable" data-server="' + esc(presets[i].url) + '">' +
      '<span class="opt-label">' + esc(presets[i].label) + '</span>' +
      '<span class="opt-url" dir="ltr">' + esc(presets[i].url) + '</span></div>';
  }
  var panel = $('server-panel');
  panel.innerHTML = html;
  var rows = panel.querySelectorAll('.combo-opt');
  for (var j = 0; j < rows.length; j++) rows[j].addEventListener('click', onServerOptClick);
  hidePanels();
  panel.className = 'combo-panel open';
  openPanel = 'server';
  if (rows.length) setFocus(rows[0]);
}
function onServerOptClick() {
  $('add-server').value = this.getAttribute('data-server');
  refreshNameLock();
  closePanel($('add-server'));
}
function openNamePanel() {
  var list = loadAccounts();
  var html = '';
  if (!list.length) {
    html = '<div class="combo-hint">' + esc(t('no_saved_yet')) + '</div>';
  } else {
    for (var i = 0; i < list.length; i++) {
      html += '<div class="combo-opt focusable" data-acc="' + i + '">' +
        '<span class="opt-label">' + esc(list[i].name) + '</span></div>';
    }
  }
  var panel = $('name-panel');
  panel.innerHTML = html;
  var rows = panel.querySelectorAll('.combo-opt');
  for (var j = 0; j < rows.length; j++) rows[j].addEventListener('click', onNameOptClick);
  hidePanels();
  panel.className = 'combo-panel open';
  openPanel = 'name';
  if (rows.length) setFocus(rows[0]);
}
function onNameOptClick() {
  var acc = loadAccounts()[Number(this.getAttribute('data-acc'))];
  if (acc) {
    $('add-name').value = acc.name;
    $('add-server').value = acc.server;
  }
  refreshNameLock();                /* a picked account may point at our gateway */
  closePanel(isOurGateway($('add-server').value) ? $('add-server') : $('add-name'));
}
/* ---------------- account-name lock for OUR gateway ----------------
   Owner's rule: an account pointing at our own Xtream gateway may
   only ever be labelled «Wesal TV» — any other name will not open
   with our server. While the add-account server field points at the
   gateway, the name field is auto-filled with «Wesal TV» and locked;
   pointing at any external server unlocks it (his other subscriptions
   keep any label). Matching is on the normalized gateway URL —
   scheme- and trailing-slash-tolerant. A save-time validation backs
   the lock up, and saved accounts are normalized on load so existing
   installs are never locked out. */
function isOurGateway(server) {
  if (!server) return false;
  var norm = function (u) {
    return String(u).replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
  };
  return norm(server) === norm(DEFAULT_SERVER);
}
function normalizeOurAccountNames() {
  var list = loadAccounts();
  var changed = false;
  for (var i = 0; i < list.length; i++) {
    if (isOurGateway(list[i].server) && list[i].name !== 'Wesal TV') {
      list[i].name = 'Wesal TV';
      changed = true;
    }
  }
  if (changed) saveAccounts(list);
}
function refreshNameLock() {
  var nameEl = $('add-name');
  if (!nameEl) return;
  var ours = isOurGateway($('add-server').value.replace(/\s+/g, ''));
  var arrow = $('name-arrow');
  if (ours) {
    nameEl.value = 'Wesal TV';
    nameEl.readOnly = true;
    nameEl.classList.add('locked');
    nameEl.classList.remove('focusable');
    arrow.classList.add('locked');
    arrow.classList.remove('focusable');
    if (openPanel === 'name') hidePanels();
    if (focusedEl === nameEl || focusedEl === arrow) setFocus($('add-server'));
  } else {
    nameEl.readOnly = false;
    nameEl.classList.remove('locked');
    nameEl.classList.add('focusable');
    arrow.classList.remove('locked');
    arrow.classList.add('focusable');
  }
}
function openAddAccount() {
  pushNav(null);                    /* Back returns to the accounts list */
  $('add-error').textContent = '';
  if (!$('add-server').value) $('add-server').value = DEFAULT_SERVER;
  hidePanels();
  refreshNameLock();                /* the form starts on our gateway → name locked */
  showScreen('screen-add-account');
  setFocus(isOurGateway($('add-server').value) ? $('add-server') : $('add-name'));
}
function doSaveAccount() {
  var name = $('add-name').value.replace(/^\s+|\s+$/g, '');
  var server = $('add-server').value.replace(/\s+/g, '');
  var user = $('add-user').value.replace(/\s+/g, '');
  var pass = $('add-pass').value;
  if (!name || !server || !user || !pass) {
    $('add-error').textContent = t('fill_all');
    return;
  }
  /* backup validation behind the field lock: our gateway only ever
     opens under the exact «Wesal TV» label */
  if (isOurGateway(server) && name.toLowerCase() !== 'wesal tv') {
    $('add-error').textContent = t('name_lock_error');
    return;
  }
  $('add-error').textContent = t('checking');
  doAuth(server, user, pass).then(function (r) {
    if (r.ok) {
      var acc = { name: name, server: server, user: user, pass: pass };
      upsertAccount(acc);           /* saved only after a successful auth */
      $('add-error').textContent = '';
      startSession(acc, r.exp);
    } else {
      /* stay on the form, fields intact, nothing saved */
      $('add-error').textContent = r.reason === 'network' ? t('net_error') : t('auth_error');
    }
  });
}

/* ---------------- catalog ---------------- */
function loadCatalog() {
  if (cache.loaded && cache.ownerKey && cache.ownerKey !== accountKey()) resetCatalog();
  if (cache.loaded || cache.loading) return;
  cache.loading = true;
  cache.loadError = false;
  cache.ownerKey = accountKey();
  var failed = 0;
  function fail() { failed++; }
  var jobs = [
    api(actionUrl('get_live_categories')).then(function (d) { cache.liveCats = d || []; }, fail),
    api(actionUrl('get_live_streams')).then(function (d) { cache.live = d || []; }, fail),
    api(actionUrl('get_vod_categories')).then(function (d) { cache.vodCats = d || []; }, fail),
    api(actionUrl('get_vod_streams')).then(function (d) { cache.vod = d || []; }, fail),
    api(actionUrl('get_series_categories')).then(function (d) { cache.serCats = d || []; }, fail),
    api(actionUrl('get_series')).then(function (d) { cache.series = d || []; }, fail)
  ];
  Promise.all(jobs).then(function () {
    cache.loaded = true; cache.loading = false;
    /* v1.3.1 hardening: fetches failed AND nothing at all arrived —
       remember it so browse/search show a visible error + retry state
       instead of the silent empty grid the owner hit in v1.3.0. */
    cache.loadError = failed > 0 &&
      !(cache.live.length || cache.vod.length || cache.series.length);
    if (activeScreen === 'screen-browse') renderBrowse();
    if (activeScreen === 'screen-search') renderSearch();
  });
}
/* retry after a failed catalog load: drop the (empty) cache and refetch */
function retryCatalog() {
  resetCatalog();
  loadCatalog();
  if (activeScreen === 'screen-browse') renderBrowse();
  if (activeScreen === 'screen-search') renderSearch();
}
function gridErrorHtml() {
  return '<div class="grid-msg">' + esc(t('load_error')) + '</div>' +
    '<div class="grid-retry focusable">' + esc(t('retry')) + '</div>';
}
function wireGridRetry(container) {
  var b = container.querySelector('.grid-retry');
  if (b) b.addEventListener('click', function () { retryCatalog(); });
}

/* ---------------- category-name localization (v1.3.2) ----------------
   Display-time ONLY: the cached/fetched server data is never mutated —
   the browse sidebar rows and the browse bar title pass category names
   through localizeCatName() at render, so both places always show the
   same string for the same category. Active only when the UI language
   is Arabic; a name that already contains Arabic, or in which no known
   word appears at all, is returned untouched. Item/channel TITLES are
   content and are never passed through here. */
/* === CAT-LOCALIZE BEGIN === */
var CAT_PHRASES = [
  [/^latest\s+ar\s+movies?$/i, 'أحدث الأفلام العربية'],
  [/^latest\s+arabic\s+movies?$/i, 'أحدث الأفلام العربية'],
  [/^latest\s+ar\s+series$/i, 'أحدث المسلسلات العربية'],
  [/^latest\s+arabic\s+series$/i, 'أحدث المسلسلات العربية'],
  [/^ar\s+classical\s+movies?$/i, 'أفلام عربية كلاسيكية'],
  [/^arabic\s+classical\s+movies?$/i, 'أفلام عربية كلاسيكية'],
  [/^ar\s+movies?\s+collections?$/i, 'مجموعات الأفلام العربية'],
  [/^arabic\s+movies?\s+collections?$/i, 'مجموعات الأفلام العربية'],
  [/^movies?\s+library\s+(\d{4})$/i, 'مكتبة الأفلام $1'],
  [/^series\s+library\s+(\d{4})$/i, 'مكتبة المسلسلات $1'],
  [/^movies?\s+library$/i, 'مكتبة الأفلام'],
  [/^series\s+library$/i, 'مكتبة المسلسلات'],
  [/^latest\s+movies?$/i, 'أحدث الأفلام'],
  [/^latest\s+series$/i, 'أحدث المسلسلات'],
  [/^latest\s+shows?$/i, 'أحدث البرامج'],
  [/^ar\s+movies?$/i, 'أفلام عربية'],
  [/^arabic\s+movies?$/i, 'أفلام عربية'],
  [/^ar\s+series$/i, 'مسلسلات عربية'],
  [/^arabic\s+series$/i, 'مسلسلات عربية'],
  [/^sports?\s+channels?$/i, 'قنوات رياضية'],
  [/^news\s+channels?$/i, 'قنوات إخبارية'],
  [/^kids\s+movies?$/i, 'أفلام أطفال'],
  [/^kids\s+channels?$/i, 'قنوات أطفال'],
  [/^kids$/i, 'أطفال'],
  [/^live\s+tv$/i, 'بث مباشر'],
  [/^all\s+movies?$/i, 'كل الأفلام'],
  [/^all\s+series$/i, 'كل المسلسلات']
];
var CAT_NATIONS = { arabic: 'عربية', ar: 'عربي', english: 'إنجليزية', turkish: 'تركية', indian: 'هندية', korean: 'كورية' };
var CAT_WORDS = {
  latest: 'الأحدث', new: 'جديد', movies: 'أفلام', movie: 'فيلم',
  series: 'مسلسلات', shows: 'برامج', show: 'برنامج',
  sports: 'رياضة', sport: 'رياضة', news: 'أخبار',
  kids: 'أطفال', children: 'أطفال', documentary: 'وثائقي',
  comedy: 'كوميديا', action: 'أكشن', drama: 'دراما', horror: 'رعب',
  romance: 'رومانسي', thriller: 'إثارة',
  arabic: 'عربية', ar: 'عربي', english: 'إنجليزية', turkish: 'تركية',
  indian: 'هندية', korean: 'كورية',
  library: 'مكتبة', collections: 'مجموعات', collection: 'مجموعة',
  classical: 'كلاسيكية', classic: 'كلاسيكية',
  live: 'مباشر', channels: 'قنوات', channel: 'قناة',
  music: 'موسيقى', islamic: 'إسلامية', religion: 'دينية',
  cooking: 'طبخ', family: 'عائلية', cartoon: 'كارتون', anime: 'أنمي',
  international: 'عالمية', world: 'عالمية', premium: 'مميزة',
  popular: 'الأكثر مشاهدة', top: 'الأفضل', all: 'الكل'
};
/* word-by-word translation of one token group; null when NO token is
   in the dictionary (the caller then keeps the original words) */
function catWordsTranslate(g) {
  var toks = g.split(/\s+/), out = [], matched = 0;
  for (var i = 0; i < toks.length; i++) {
    var w = CAT_WORDS[toks[i].toLowerCase()];
    if (w) { out.push(w); matched++; } else { out.push(toks[i]); }
  }
  return matched ? out.join(' ') : null;
}
function catGroupTranslate(g) {
  var i, m;
  for (i = 0; i < CAT_PHRASES.length; i++) {
    if (CAT_PHRASES[i][0].test(g)) return g.replace(CAT_PHRASES[i][0], CAT_PHRASES[i][1]);
  }
  /* «Arabic Movies» shape: Arabic puts the noun BEFORE the adjective */
  m = g.match(/^(arabic|ar|english|turkish|indian|korean)\s+(movies?|series|shows?)$/i);
  if (m) {
    var noun = /^mov/i.test(m[2]) ? 'أفلام' : (/^ser/i.test(m[2]) ? 'مسلسلات' : 'برامج');
    return noun + ' ' + CAT_NATIONS[m[1].toLowerCase()];
  }
  m = g.match(/^latest\s+(.+)$/i);
  if (m && !/^latest\b/i.test(m[1])) {
    var rest = catGroupTranslate(m[1]);
    if (rest) return 'أحدث ' + rest;
  }
  m = g.match(/^(.+?)\s+channels?$/i);
  if (m) {
    var inner = catWordsTranslate(m[1]);
    if (inner) return 'قنوات ' + inner;
  }
  return catWordsTranslate(g);
}
function localizeCatName(name) {
  var raw = String(name == null ? '' : name);
  if (lang !== 'ar') return raw;
  var s = raw.replace(/^\s+|\s+$/g, '');
  if (!s) return raw;
  if (/[\u0600-\u06FF]/.test(s)) return raw;   /* already Arabic */
  /* names joined by | - _ / are translated group by group and joined
     with a plain space; a group with no known word stays as-is */
  var groups = s.split(/\s*[|/_-]\s*/);
  var out = [], any = false;
  for (var i = 0; i < groups.length; i++) {
    var g = groups[i].replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (!g) continue;
    var tr = catGroupTranslate(g);
    if (tr) { out.push(tr); any = true; } else { out.push(g); }
  }
  return any ? out.join(' ') : raw;
}
/* === CAT-LOCALIZE END === */

/* ---------------- browse (live / movies / series) — two-pane ----------------
   Colored top bar (chevron back + title + sort), a sidebar of views and
   categories on the inline-start side, and the items grid as main pane.
   Selecting a sidebar row swaps the grid in place. */
function sectionTitle(kind) { return t(kind === 'live' ? 'home_live' : (kind === 'movies' ? 'home_movies' : 'home_series')); }
function openBrowse(kind, sport) {
  pushNav(null);                    /* Back returns to Home */
  browse.kind = kind; browse.catId = 'first'; browse.view = 'cat';
  browse.pendingSport = !!sport;
  browseRestoreKey = null;   /* a fresh section starts on its selected row */
  $('browse-title').textContent = sectionTitle(kind);
  $('browse-bar').className = 'section-bar ' +
    (kind === 'live' ? 'bar-live' : (kind === 'movies' ? 'bar-movies' : 'bar-series'));
  showScreen('screen-browse');
  renderBrowse();
}
function browseData() {
  if (browse.kind === 'live') return { cats: cache.liveCats, items: cache.live };
  if (browse.kind === 'movies') return { cats: cache.vodCats, items: cache.vod };
  return { cats: cache.serCats, items: cache.series };
}
function itemIdOf(it, kind) { return kind === 'series' ? it.series_id : it.stream_id; }
/* focus identity across re-renders (sidebar rows and tiles are rebuilt) */
function focusKeyOf(el) {
  if (!el || !el.getAttribute) return null;
  if (el.classList.contains('side-row')) return 'side|' + el.getAttribute('data-view') + '|' + (el.getAttribute('data-cat') || '');
  if (el.classList.contains('tile')) return 'tile|' + el.getAttribute('data-kind') + '|' + el.getAttribute('data-id');
  return null;
}
function findByFocusKey(key) {
  if (!key) return null;
  var p = key.split('|');
  var nodes = $('screen-browse').querySelectorAll('.side-row, .tile');
  for (var i = 0; i < nodes.length; i++) {
    if (p[0] === 'side' && nodes[i].classList.contains('side-row') &&
        nodes[i].getAttribute('data-view') === p[1] && (nodes[i].getAttribute('data-cat') || '') === p[2]) return nodes[i];
    if (p[0] === 'tile' && nodes[i].classList.contains('tile') &&
        nodes[i].getAttribute('data-kind') === p[1] && nodes[i].getAttribute('data-id') === p[2]) return nodes[i];
  }
  return null;
}
function sideRowHtml(view, catId, label, selected) {
  return '<div class="side-row focusable' + (selected ? ' selected' : '') + '" data-view="' + view + '"' +
    (catId != null ? ' data-cat="' + esc(catId) + '"' : '') + '>' + esc(label) + '</div>';
}
function renderBrowse() {
  var data = browseData();
  var sideEl = $('browse-side');
  var gridEl = $('browse-grid');
  var prevFocus = focusedEl;
  if (!cache.loaded) {
    delete pagers['browse-grid'];
    sideEl.innerHTML = ''; gridEl.innerHTML = '<div class="grid-msg">' + esc(t('loading')) + '</div>';
    return;
  }
  var fk = browseRestoreKey || ((activeScreen === 'screen-browse') ? focusKeyOf(prevFocus) : null);
  browseRestoreKey = null;
  /* «رياضة» shortcut: once categories exist, jump to the first sports one */
  if (browse.pendingSport) {
    browse.pendingSport = false;
    for (var s = 0; s < data.cats.length; s++) {
      var nm = String(data.cats[s].category_name || '');
      if (nm.indexOf('رياض') >= 0 || /sport/i.test(nm)) {
        browse.catId = String(data.cats[s].category_id);
        browse.view = 'cat';
        break;
      }
    }
  }
  /* default landing: the FIRST category — never «الكل» with the whole
     catalog behind it (that was the multi-thousand-tile first paint) */
  if (browse.view === 'cat' && browse.catId === 'first') {
    browse.catId = data.cats.length ? String(data.cats[0].category_id) : 'all';
  }
  /* if history recording was switched off while this view was open,
     fall back to the category view (its sidebar row disappears too) */
  if (browse.view === 'history' && !settings.history) browse.view = 'cat';
  var v = browse.view;
  /* the bar title names what is open: a specific server category
     shows its (localized) name — the exact same string as its
     sidebar row; the fixed views keep the section name (v1.3.2) */
  if (v === 'cat' && String(browse.catId) !== 'all') {
    var openCat = '';
    for (var ci = 0; ci < data.cats.length; ci++) {
      if (String(data.cats[ci].category_id) === String(browse.catId)) { openCat = data.cats[ci].category_name; break; }
    }
    $('browse-title').textContent = openCat ? localizeCatName(openCat) : sectionTitle(browse.kind);
  } else {
    $('browse-title').textContent = sectionTitle(browse.kind);
  }
  var html = sideRowHtml('search', null, t('side_search_in') + sectionTitle(browse.kind), false);
  html += sideRowHtml('favs', null, t('side_favs'), v === 'favs');
  if (settings.history) html += sideRowHtml('history', null, t('side_history'), v === 'history');
  html += sideRowHtml('latest', null, t('side_latest'), v === 'latest');
  html += sideRowHtml('cat', 'all', t('side_all'), v === 'cat' && String(browse.catId) === 'all');
  html += '<div class="side-divider"></div>';
  for (var i = 0; i < data.cats.length; i++) {
    var c = data.cats[i];
    html += sideRowHtml('cat', c.category_id, localizeCatName(c.category_name),
      v === 'cat' && String(browse.catId) === String(c.category_id));
  }
  sideEl.innerHTML = html;
  var rows = sideEl.querySelectorAll('.side-row');
  for (var j = 0; j < rows.length; j++) rows[j].addEventListener('click', onSideRowClick);

  if (cache.loadError && v !== 'favs' && v !== 'history' && !data.items.length) {
    /* the catalog fetch failed: a VISIBLE error + retry, never a
       silent empty grid (v1.3.1 hardening) */
    delete pagers['browse-grid'];
    gridEl.innerHTML = gridErrorHtml();
    wireGridRetry(gridEl);
  } else if (v === 'favs') {
    var favs = storeList(FAVS_KEY).filter(function (sn) { return sn.kind === browse.kind; });
    renderSnapTiles(gridEl, favs);
  } else if (v === 'history') {
    var hkind = browse.kind === 'live' ? 'live' : (browse.kind === 'movies' ? 'movies' : 'episode');
    var hist = storeList(HIST_KEY).filter(function (sn) { return sn.kind === hkind; });
    renderSnapTiles(gridEl, hist);
  } else if (v === 'latest') {
    var latest = data.items.slice().sort(function (a, b) {
      return (Number(itemIdOf(b, browse.kind)) || 0) - (Number(itemIdOf(a, browse.kind)) || 0);
    });
    if (latest.length) renderTiles(gridEl, latest, browse.kind);
    else { delete pagers['browse-grid']; gridEl.innerHTML = '<div class="grid-msg">' + esc(t('no_items')) + '</div>'; }
  } else {
    var items = data.items.filter(function (it) {
      return browse.catId === 'all' || String(it.category_id) === String(browse.catId);
    });
    if (items.length) renderTiles(gridEl, items, browse.kind);   /* server default order — no sorting */
    else { delete pagers['browse-grid']; gridEl.innerHTML = '<div class="grid-msg">' + esc(t('no_items')) + '</div>'; }
  }
  refreshSb(sideEl);
  refreshSb(gridEl);
  /* focus: keep a tile/sidebar row that survived the rebuild (top-bar
     buttons manage their own focus via the click path); otherwise
     restore by identity; otherwise the selected sidebar row */
  if (prevFocus && $('screen-browse').contains(prevFocus) &&
      (prevFocus.classList.contains('tile') || prevFocus.classList.contains('side-row'))) return;
  /* v1.3.1: this variable must NOT be named «t» — a hoisted local «t»
     shadows the global i18n t() for the WHOLE function, so every t()
     call above threw «t is not a function» and browse rendered nothing
     at all (the v1.3.0 empty-browse regression). */
  var tgt = findByFocusKey(fk) || sideEl.querySelector('.side-row.selected') || firstContentFocusable('screen-browse');
  if (tgt) setFocus(tgt);
}
function onSideRowClick() {
  var view = this.getAttribute('data-view');
  if (view === 'search') { openSearch(); return; }
  browse.view = view;
  if (view === 'cat') browse.catId = this.getAttribute('data-cat');
  renderBrowse();
}
function tileHtml(it, kind) {
  var isSeries = kind === 'series';
  var img = isSeries ? it.cover : it.stream_icon;
  var id = isSeries ? it.series_id : it.stream_id;
  var poster = kind !== 'live';
  var badge = kind === 'live' ? '' : '<div class="type-badge">' + (isSeries ? t('type_series') : t('type_movie')) + '</div>';
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') + (isFav(kind, id) ? ' fav' : '') +
    '" data-kind="' + kind + '" data-id="' + esc(id) + '">' + badge +
    '<div class="thumb">' + (img ? '<img src="' + esc(img) + '" alt="">' : '<div class="imgph"></div>') + '</div>' +
    '<div class="tname">' + esc(it.name) + '</div></div>';
}
/* tiles rendered from favorite/history snapshots (item may be an episode,
   which is not part of the catalog arrays — it carries its own play URL) */
function tileSnapHtml(snap) {
  var poster = snap.kind !== 'live';
  var badge = snap.kind === 'live' ? '' :
    '<div class="type-badge">' + (snap.kind === 'series' ? t('type_series') : (snap.kind === 'episode' ? t('type_episode') : t('type_movie'))) + '</div>';
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') + (isFav(snap.kind, snap.id) ? ' fav' : '') +
    '" data-kind="' + snap.kind + '" data-id="' + esc(snap.id) + '" data-title="' + esc(snap.name) + '"' +
    (snap.url ? ' data-url="' + esc(snap.url) + '" data-type="' + esc(snap.type || 'mp4') + '"' : '') + '>' + badge +
    '<div class="thumb">' + (snap.logo ? '<img src="' + esc(snap.logo) + '" alt="">' : '<div class="imgph"></div>') + '</div>' +
    '<div class="tname">' + esc(snap.name) + '</div></div>';
}
/* ---------------- batched tile rendering (the v1.2.4 core fix) ----------------
   A section on the owner's test server holds THOUSANDS of items; v1.2.3
   rendered every one into the DOM (plus one <img> load each) on first
   paint — that is what exhausted the TV's memory, froze key handling
   and crashed the renderer. Now a grid only ever holds a sliding
   window of tiles:
   - batches of 48 are appended/prepended as focus or scrolling
     approaches the rendered edge (12 tiles of lookahead),
   - the window is capped at ~240 live tiles: batches on the far side
     of the focus are recycled out of the DOM, with scrollTop adjusted
     by the removed/added height so the picture never jumps.
   Tiles carry data-idx = their absolute index in the source array, so
   recycling never disturbs focus identity (kind|id) or ordering. */
var BATCH_SIZE = 48, GROW_MARGIN = 12, TILE_WINDOW = 240;
var pagers = {};   // container element id -> pager {container, items, render, start, end}
function startPager(container, items, renderFn) {
  var p = { container: container, items: items, render: renderFn, start: 0, end: 0 };
  pagers[container.id] = p;
  container.innerHTML = '';
  container.scrollTop = 0;
  growPagerDown(p);
  return p;
}
function sliceHtml(p, from, to) {
  var html = '';
  for (var i = from; i < to; i++) html += p.render(i);
  return html;
}
function parseTiles(html) {
  var tmp = document.createElement('div');
  tmp.innerHTML = html;
  var nodes = [];
  while (tmp.firstChild) {
    var n = tmp.firstChild;
    tmp.removeChild(n);
    if (n.nodeType === 1) nodes.push(n);
  }
  return nodes;
}
function attachTileNodes(nodes, fromIdx) {
  for (var i = 0; i < nodes.length; i++) {
    nodes[i].setAttribute('data-idx', String(fromIdx + i));
    nodes[i].addEventListener('click', onTileClick);
  }
}
function growPagerDown(p) {
  if (p.end >= p.items.length) return;
  var to = Math.min(p.items.length, p.end + BATCH_SIZE);
  var nodes = parseTiles(sliceHtml(p, p.end, to));
  for (var i = 0; i < nodes.length; i++) p.container.appendChild(nodes[i]);
  attachTileNodes(nodes, p.end);
  p.end = to;
  trimPager(p, true);
  refreshSb(p.container);
}
function growPagerUp(p) {
  if (p.start <= 0) return;
  var from = Math.max(0, p.start - BATCH_SIZE);
  var before = p.container.scrollHeight;
  var nodes = parseTiles(sliceHtml(p, from, p.start));
  var ref = p.container.firstChild;
  for (var i = 0; i < nodes.length; i++) p.container.insertBefore(nodes[i], ref);
  attachTileNodes(nodes, from);
  p.start = from;
  /* content grew above the viewport: shift the scroll position by the
     same height so the visible tiles do not jump */
  var delta = p.container.scrollHeight - before;
  if (delta > 0) p.container.scrollTop += delta;
  trimPager(p, false);
  refreshSb(p.container);
}
function focusedIndexIn(p) {
  if (focusedEl && focusedEl.parentElement === p.container &&
      focusedEl.classList.contains('tile')) {
    var idx = Number(focusedEl.getAttribute('data-idx'));
    return isNaN(idx) ? -1 : idx;
  }
  return -1;
}
function trimPager(p, grewDown) {
  while (p.end - p.start > TILE_WINDOW) {
    var fIdx = focusedIndexIn(p);
    var before = p.end - p.start;
    /* never recycle within two batches of the focus; when focus is
       outside this grid (wheel scrolling), recycling the far side is
       safe — the scroll adjustment keeps the view stable */
    if (grewDown) {
      if (fIdx >= 0 && fIdx - p.start < BATCH_SIZE * 2) break;
      removeTileRange(p, BATCH_SIZE, true);
    } else {
      if (fIdx >= 0 && p.end - fIdx < BATCH_SIZE * 2) break;
      removeTileRange(p, BATCH_SIZE, false);
    }
    if (p.end - p.start >= before) break;   /* no progress: never spin */
  }
}
function removeTileRange(p, count, fromTop) {
  var c = p.container;
  var tiles = c.querySelectorAll('.tile');
  if (!tiles.length) return;
  var before = c.scrollHeight;
  var n = Math.min(count, tiles.length);
  for (var i = 0; i < n; i++) {
    var el = fromTop ? tiles[i] : tiles[tiles.length - 1 - i];
    if (el.parentNode === c) c.removeChild(el);
  }
  if (fromTop) {
    p.start += n;
    var delta = before - c.scrollHeight;
    if (delta > 0) c.scrollTop = Math.max(0, c.scrollTop - delta);
  } else {
    p.end -= n;
  }
}
/* focus approaching either rendered edge grows the window BEFORE the
   focused tile can fall off it (called from setFocus) */
function maybeGrowPager(el) {
  if (!el.classList || !el.classList.contains('tile')) return;
  var p = el.parentElement ? pagers[el.parentElement.id] : null;
  if (!p || p.container !== el.parentElement) return;
  var idx = Number(el.getAttribute('data-idx'));
  if (isNaN(idx)) return;
  if (idx >= p.end - GROW_MARGIN) growPagerDown(p);
  else if (idx <= p.start + GROW_MARGIN) growPagerUp(p);
}
/* wheel/pointer scrolling grows the window the same way */
function onGridScroll() {
  var p = pagers[this.id];
  if (!p) return;
  if (this.scrollTop + this.clientHeight >= this.scrollHeight - 500) growPagerDown(p);
  else if (this.scrollTop <= 500) growPagerUp(p);
}

/* ---------------- visible overlay scrollbars (v1.3.2) ----------------
   The owner kept asking «فين شريط السحب بتاع التمرير»: the grids hid
   their native bar entirely and the sidebar's was a faint 8px sliver.
   Each main scroll pane (browse grid, browse sidebar, episodes list)
   now carries an overlay bar in its pane wrapper: a 10px track pinned
   to the inline-end edge with a bright accent thumb, ALWAYS shown
   while the content overflows (no fade-out), pointer-events:none so
   it can never intercept the remote. The thumb reflects the FULL
   item list: for pager grids the native scrollHeight only spans the
   rendered window (<=240 tiles), so position/size are computed from
   the rendered tiles' absolute data-idx values; plain lists
   (sidebar, episodes) use their native scroll metrics. */
var sbBars = {};   // scroll container id -> overlay bar element
function refreshSb(container) {
  if (!container || !container.id) return;
  var bar = sbBars[container.id];
  if (!bar) return;
  if (!container.clientHeight) return;   /* hidden screen: keep state */
  var startFrac = -1, visFrac = 0;
  var p = pagers[container.id];
  if (p && p.items.length) {
    var tiles = container.querySelectorAll('.tile');
    if (tiles.length) {
      var cr = container.getBoundingClientRect();
      var firstVis = -1, vis = 0;
      for (var i = 0; i < tiles.length; i++) {
        var r = tiles[i].getBoundingClientRect();
        if (r.bottom > cr.top + 2 && r.top < cr.bottom - 2) {
          if (firstVis < 0) firstVis = Number(tiles[i].getAttribute('data-idx')) || 0;
          vis++;
        } else if (firstVis >= 0 && r.top >= cr.bottom - 2) break;
      }
      if (firstVis >= 0 && vis > 0 && p.items.length > vis) {
        startFrac = firstVis / p.items.length;
        visFrac = vis / p.items.length;
      }
    }
  }
  if (startFrac < 0) {
    if (container.scrollHeight <= container.clientHeight + 4) { bar.className = 'vsbar'; return; }
    startFrac = container.scrollTop / container.scrollHeight;
    visFrac = container.clientHeight / container.scrollHeight;
  }
  var hPct = Math.max(visFrac * 100, 9);
  if (hPct > 100) hPct = 100;
  var tPct = startFrac * 100;
  if (tPct + hPct > 100) tPct = 100 - hPct;
  if (tPct < 0) tPct = 0;
  bar.className = 'vsbar on';
  var thumb = bar.firstChild;
  thumb.style.height = hPct + '%';
  thumb.style.top = tPct + '%';
}
function renderSnapTiles(container, snaps) {
  if (!snaps.length) {
    delete pagers[container.id];
    container.innerHTML = '<div class="grid-msg">' + esc(t('no_items')) + '</div>';
    return;
  }
  startPager(container, snaps, function (i) { return tileSnapHtml(snaps[i]); });
}
function snapshotFromTile(el) {
  var kind = el.getAttribute('data-kind');
  var id = el.getAttribute('data-id');
  var it = findItem(kind, id);
  if (it) {
    return { kind: kind, id: String(id), name: it.name,
             logo: (kind === 'series' ? it.cover : it.stream_icon) || '' };
  }
  var url = el.getAttribute('data-url');
  if (url) {
    var img = el.querySelector('img');
    return { kind: kind, id: String(id), name: el.getAttribute('data-title') || '',
             logo: img ? img.getAttribute('src') : '', url: url,
             type: el.getAttribute('data-type') || 'mp4' };
  }
  return null;
}
function toggleFavForTile(el) {
  var snap = snapshotFromTile(el);
  if (!snap) return;
  var nowFav = toggleFav(snap);
  if (browse.view === 'favs' && !nowFav) { renderBrowse(); return; }
  if (nowFav) el.classList.add('fav'); else el.classList.remove('fav');
}
function renderTiles(container, items, kind) {
  if (!items.length) {
    delete pagers[container.id];
    container.innerHTML = '<div class="grid-msg">' + esc(t('no_items_here')) + '</div>';
    return;
  }
  startPager(container, items, function (i) { return tileHtml(items[i], kind); });
}
function findItem(kind, id) {
  var arr = kind === 'live' ? cache.live : (kind === 'movies' ? cache.vod : (kind === 'series' ? cache.series : null));
  if (!arr) return null;
  for (var i = 0; i < arr.length; i++) {
    var key = kind === 'series' ? arr[i].series_id : arr[i].stream_id;
    if (String(key) === String(id)) return arr[i];
  }
  return null;
}
function onTileClick() { activateTile(this); }
function activateTile(el) {
  var kind = el.getAttribute('data-kind');
  var id = el.getAttribute('data-id');
  if (kind === 'episode') {           /* snapshot tile: plays from its stored URL */
    playMedia({ title: el.getAttribute('data-title') || '', url: el.getAttribute('data-url'),
                type: el.getAttribute('data-type') || 'mp4', hist: snapshotFromTile(el),
                resumeKey: 'episode|' + id });
    return;
  }
  var it = findItem(kind, id);
  if (!it) return;
  if (kind === 'live') {
    playMedia({ title: it.name, url: liveUrl(it.stream_id), type: 'hls', hist: snapshotFromTile(el) });
  } else if (kind === 'movies') {
    playMedia({ title: it.name, url: movieUrl(it.stream_id, it.container_extension), type: 'mp4',
                hist: snapshotFromTile(el), resumeKey: 'movies|' + it.stream_id });
  } else {
    openEpisodes(it);
  }
}

/* ---------------- episodes & seasons (v1.3.2) ----------------
   Root cause of the missing seasons: the old renderEpisodes walked
   Object.keys(res.episodes) and CONCATENATED every season's episodes
   into one flat, undifferentiated list — the season number each
   episode belongs to was discarded, res.seasons[] was never read,
   and episodes were not even sorted by episode_num. The response is
   now parsed into an ordered season model first: a multi-season
   series opens on a SEASONS LIST (one row per season, with its
   episode count); selecting a season pushes ONE nav entry whose
   restore re-renders the list, so Back goes episodes-of-season →
   seasons list → browse/search, one level per press. A
   single-season series goes straight to its episodes, as before. */
var epInfo = null;        // get_series_info response for currentSeries
var epSeasons = [];       // [{num:'1', episodes:[...]}] ascending by num
var epSeason = null;      // open season number (string); null = seasons list
var epLastSeason = null;  // last opened season — focus restore target

/* Parse the Xtream payload into seasons: keys of res.episodes sorted
   ascending numerically; episodes inside a season sorted by
   episode_num (stable — original array order breaks ties, which
   matters on this engine whose Array.sort is not guaranteed stable);
   seasons with no episodes are dropped. */
function seriesSeasons(res) {
  var out = [];
  if (!res || !res.episodes) return out;
  var keys = Object.keys(res.episodes).sort(function (a, b) { return Number(a) - Number(b); });
  for (var i = 0; i < keys.length; i++) {
    var rawArr = res.episodes[keys[i]] || [];
    var tagged = [];
    for (var j = 0; j < rawArr.length; j++) tagged.push({ ep: rawArr[j], ord: j });
    tagged.sort(function (a, b) {
      var d = (Number(a.ep.episode_num) || 0) - (Number(b.ep.episode_num) || 0);
      return d !== 0 ? d : a.ord - b.ord;
    });
    var eps = [];
    for (var k = 0; k < tagged.length; k++) eps.push(tagged[k].ep);
    if (eps.length) out.push({ num: String(keys[i]), episodes: eps });
  }
  return out;
}
function openEpisodes(series) {
  /* Back lands on the screen the series was opened FROM (browse or
     search) and re-renders it from cache */
  pushNav(activeScreen === 'screen-search' ? renderSearch : renderBrowse);
  currentSeries = series;
  epInfo = null; epSeasons = []; epSeason = null; epLastSeason = null;
  $('ep-title').textContent = series.name;
  var sid = String(series.series_id);
  var cached = seriesInfoCache[sid];
  if (cached) {                       /* response cache: no refetch, no spinner */
    $('ep-status').textContent = '';
    showScreen('screen-episodes');
    renderEpisodes(cached);
    return;
  }
  $('ep-status').textContent = t('eps_loading');
  $('ep-list').innerHTML = '';
  refreshSb($('ep-list'));
  showScreen('screen-episodes');
  api(actionUrl('get_series_info', '&series_id=' + encodeURIComponent(series.series_id)))
    .then(function (res) {
      if (res) seriesInfoCache[sid] = res;
      if (activeScreen !== 'screen-episodes' ||
          !currentSeries || String(currentSeries.series_id) !== sid) return;
      $('ep-status').textContent = '';
      renderEpisodes(res);
    }, function () {
      if (activeScreen !== 'screen-episodes' ||
          !currentSeries || String(currentSeries.series_id) !== sid) return;
      $('ep-status').textContent = '';
      $('ep-list').innerHTML = '<div class="grid-msg">' + esc(t('eps_error')) + '</div>';
      refreshSb($('ep-list'));
    });
}
function renderEpisodes(res) {
  epInfo = res;
  epSeasons = seriesSeasons(res);
  epSeason = null; epLastSeason = null;
  if (!epSeasons.length) {
    $('ep-list').innerHTML = '<div class="grid-msg">' + esc(t('no_episodes')) + '</div>';
    refreshSb($('ep-list'));
    return;
  }
  if (epSeasons.length === 1) {         /* no pointless extra click */
    epSeason = epSeasons[0].num;
    renderEpisodeRows(epSeasons[0].episodes);
    return;
  }
  renderSeasonsList(null);
}
function renderSeasonsList(focusNum) {
  var html = '';
  for (var i = 0; i < epSeasons.length; i++) {
    var sn = epSeasons[i];
    html += '<div class="ep-row season-row focusable" data-season="' + esc(sn.num) + '">' +
      '<div class="ep-num">' + esc(sn.num) + '</div>' +
      '<div class="ep-name">' + esc(t('season') + sn.num) + '</div>' +
      '<div class="season-count">' + sn.episodes.length + esc(t('ep_count_suffix')) + '</div></div>';
  }
  $('ep-list').innerHTML = html;
  var rows = $('ep-list').querySelectorAll('.season-row');
  for (var k = 0; k < rows.length; k++) rows[k].addEventListener('click', onSeasonClick);
  refreshSb($('ep-list'));
  var tgt = null;
  if (focusNum != null) {
    for (var m = 0; m < rows.length; m++) {
      if (rows[m].getAttribute('data-season') === String(focusNum)) { tgt = rows[m]; break; }
    }
  }
  setFocus(tgt || firstContentFocusable('screen-episodes'));
}
function onSeasonClick() {
  var num = this.getAttribute('data-season');
  epLastSeason = num;
  epSeason = num;
  pushNav(restoreSeasonsList);   /* one stack entry: Back → seasons list */
  renderSeasonEpisodes();
}
function restoreSeasonsList() {
  epSeason = null;
  renderSeasonsList(epLastSeason);
}
function renderSeasonEpisodes() {
  for (var i = 0; i < epSeasons.length; i++) {
    if (epSeasons[i].num === String(epSeason)) { renderEpisodeRows(epSeasons[i].episodes); return; }
  }
  renderSeasonsList(null);
}
function renderEpisodeRows(eps) {
  var html = '';
  for (var j = 0; j < eps.length; j++) {
    var ep = eps[j];
    var label = ep.title || (t('episode_n') + (ep.episode_num || (j + 1)));
    html += '<div class="ep-row focusable" data-epid="' + esc(ep.id) + '" data-ext="' +
      esc(ep.container_extension || 'mp4') + '" data-title="' + esc(label) + '">' +
      '<div class="ep-num">' + esc(ep.episode_num || (j + 1)) + '</div>' +
      '<div class="ep-name">' + esc(label) + '</div></div>';
  }
  $('ep-list').innerHTML = html;
  var rows = $('ep-list').querySelectorAll('.ep-row');
  for (var k = 0; k < rows.length; k++) rows[k].addEventListener('click', onEpisodeClick);
  refreshSb($('ep-list'));
  setFocus(firstContentFocusable('screen-episodes'));
}
function onEpisodeClick() {
  var epid = this.getAttribute('data-epid');
  var title = this.getAttribute('data-title');
  var url = seriesUrl(epid, this.getAttribute('data-ext'));
  playMedia({
    title: title,
    url: url,
    type: 'mp4',
    resumeKey: 'episode|' + epid,
    hist: { kind: 'episode', id: String(epid),
            name: (currentSeries ? currentSeries.name + ' — ' : '') + title,
            logo: currentSeries ? (currentSeries.cover || '') : '',
            url: url, type: 'mp4' }
  });
}

/* ---------------- search ---------------- */
function openSearch() {
  /* opened from Home or from a browse sidebar row — Back returns to
     whichever opened it (browse re-renders from cache) */
  pushNav(activeScreen === 'screen-browse' ? renderBrowse : null);
  showScreen('screen-search');
  renderSearch();
  setFocus($('search-input'));
}
function renderSearch() {
  var q = $('search-input').value.replace(/^\s+|\s+$/g, '').toLowerCase();
  var grid = $('search-grid');
  if (!cache.loaded) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">' + esc(t('search_loading')) + '</div>'; return; }
  if (cache.loadError) { delete pagers['search-grid']; grid.innerHTML = gridErrorHtml(); wireGridRetry(grid); return; }
  if (!q) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">' + esc(t('search_prompt')) + '</div>'; return; }
  var out = [];
  var i, it;
  for (i = 0; i < cache.live.length; i++) { it = cache.live[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'live' }); }
  for (i = 0; i < cache.vod.length; i++) { it = cache.vod[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'movies' }); }
  for (i = 0; i < cache.series.length; i++) { it = cache.series[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'series' }); }
  if (!out.length) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">' + esc(t('no_results')) + '</div>'; return; }
  startPager(grid, out, function (i) { return tileHtml(out[i].it, out[i].kind); });
}

/* ---------------- settings (v1.3.0 redesign) ----------------
   A real two-pane settings screen: a sections menu (عامة / المشغّل /
   القوائم / الحساب) and the selected section's options beside it.
   Every row is a working control — no filler. Username/password in
   the account section are MASKED by default; the prominent toggle
   button directly under them reveals both in place, and leaving the
   section (or the screen) re-masks them. */
var settingsShown = false;
var settingsSection = 'general';
function maskUser(u) {
  u = String(u == null ? '' : u);
  if (u.length < 3) return '••••••';
  return u.substring(0, 2) + '••••••';
}
function openSettings() {
  pushNav(null);                       /* Back returns to Home */
  showSettings();
}
function showSettings() {
  settingsShown = false;               /* always (re)open masked */
  showScreen('screen-settings');
  renderSettings();
  /* the panes are rendered after showScreen ran its focus pass (they
     were empty then) — land on the selected section row */
  if (!focusedEl || focusedEl.classList.contains('back-btn')) {
    var sel = $('set-side').querySelector('.side-row.selected');
    if (sel) setFocus(sel);
  }
}
function renderSettings() {
  renderSettingsSide();
  renderSettingsMain();
  /* a rebuild (section switch / language switch) destroys the focused
     row — recover focus onto the selected section row */
  if (activeScreen === 'screen-settings' && focusedEl && !document.contains(focusedEl)) {
    var sel = $('set-side').querySelector('.side-row.selected');
    if (sel) setFocus(sel);
  }
}
function renderSettingsSide() {
  var secs = [['general', 'set_general'], ['player', 'set_player'],
              ['playlist', 'set_playlist'], ['account', 'set_account']];
  var html = '';
  for (var i = 0; i < secs.length; i++) {
    html += '<div class="side-row focusable' + (settingsSection === secs[i][0] ? ' selected' : '') +
      '" data-sec="' + secs[i][0] + '">' + esc(t(secs[i][1])) + '</div>';
  }
  var side = $('set-side');
  side.innerHTML = html;
  var rows = side.querySelectorAll('.side-row');
  for (var j = 0; j < rows.length; j++) rows[j].addEventListener('click', onSettingsSectionClick);
}
function onSettingsSectionClick() {
  settingsSection = this.getAttribute('data-sec');
  if (settingsSection !== 'account') settingsShown = false;   /* leaving the section re-masks */
  renderSettings();
  setFocus(this);
}
function setOptHtml(act, label, val, danger) {
  return '<div class="set-opt focusable' + (danger ? ' danger-row' : '') + '" data-act="' + act + '">' +
    '<span class="opt-label">' + esc(label) + '</span>' +
    (val != null ? '<span class="opt-val">' + esc(val) + '</span>' : '') + '</div>';
}
function setInfoHtml(key, val, ltr) {
  return '<div class="set-row"><span class="set-key">' + esc(key) + '</span>' +
    '<span class="set-val"' + (ltr ? ' dir="ltr"' : '') + '>' + esc(val) + '</span></div>';
}
function renderSettingsMain() {
  var main = $('set-main');
  var html = '';
  if (settingsSection === 'general') {
    html += setOptHtml('lang', t('language'), t('lang_value'));
    html += '<div class="set-group">' + esc(t('sections_visibility')) + '</div>';
    html += setOptHtml('sec-sport', t('home_sport'), settings.sport ? t('vis_on') : t('vis_off'));
    html += setOptHtml('sec-movies', t('home_movies'), settings.movies ? t('vis_on') : t('vis_off'));
    html += setOptHtml('sec-series', t('home_series'), settings.series ? t('vis_on') : t('vis_off'));
  } else if (settingsSection === 'player') {
    html += setOptHtml('skip', t('skip_interval'), settings.skip + ' ' + t('seconds_word'));
    html += setOptHtml('resume', t('resume_watch'), settings.resume ? t('on') : t('off'));
  } else if (settingsSection === 'playlist') {
    html += setOptHtml('history', t('history_enable'), settings.history ? t('on') : t('off'));
    html += setOptHtml('clear-history', t('clear_history'), null);
    html += setOptHtml('clear-favs', t('clear_favs'), null);
    html += setOptHtml('reset-app', t('reset_app'), null, true);
  } else { /* account */
    html += setInfoHtml(t('account_label'), session.name || '—', false);
    html += '<div class="set-row"><span class="set-key">' + esc(t('username')) + '</span>' +
      '<span id="set-user" class="set-val" dir="ltr"></span></div>';
    html += '<div class="set-row"><span class="set-key">' + esc(t('password')) + '</span>' +
      '<span id="set-pass" class="set-val" dir="ltr"></span></div>';
    html += '<div id="toggle-creds" class="cred-toggle focusable">' +
      esc(settingsShown ? t('hide_data') : t('show_data')) + '</div>';
    html += setInfoHtml(t('expiry_label'), fmtExpiry(session.exp), false);
    html += setInfoHtml(t('server'), session.server, true);
    html += '<div id="set-note" class="ok-text"></div>';
    html += setOptHtml('edit-creds', t('edit_creds'), null);
    html += setOptHtml('accounts', t('accounts'), null);
    html += setOptHtml('logout', t('logout'), null);
    html += setOptHtml('exit-app', t('exit_app'), null);
  }
  main.innerHTML = html;
  var opts = main.querySelectorAll('.set-opt, .cred-toggle');
  for (var i = 0; i < opts.length; i++) opts[i].addEventListener('click', onSettingsOptClick);
  if (settingsSection === 'account') renderSettingsValues();
}
function renderSettingsValues() {
  var u = $('set-user'), p = $('set-pass'), tg = $('toggle-creds');
  if (!u || !p) return;
  u.textContent = settingsShown ? session.username : maskUser(session.username);
  p.textContent = settingsShown ? session.password : '••••••••';
  if (tg) tg.textContent = settingsShown ? t('hide_data') : t('show_data');
}
function onSettingsOptClick() {
  var act = this.getAttribute('data-act');
  if (this.id === 'toggle-creds' || act === 'toggle-creds') {
    settingsShown = !settingsShown;
    renderSettingsValues();
    return;
  }
  switch (act) {
    case 'lang':
      setLanguage(lang === 'ar' ? 'en' : 'ar');
      break;
    case 'sec-sport': settings.sport = !settings.sport; saveSettingsObj(); applyHomeSections(); renderSettingsMain(); setFocus(this); break;
    case 'sec-movies': settings.movies = !settings.movies; saveSettingsObj(); applyHomeSections(); renderSettingsMain(); setFocus(this); break;
    case 'sec-series': settings.series = !settings.series; saveSettingsObj(); applyHomeSections(); renderSettingsMain(); setFocus(this); break;
    case 'skip':
      settings.skip = settings.skip === 10 ? 30 : (settings.skip === 30 ? 60 : 10);
      saveSettingsObj(); renderSettingsMain(); setFocus(this);
      break;
    case 'resume': settings.resume = !settings.resume; saveSettingsObj(); renderSettingsMain(); setFocus(this); break;
    case 'history': settings.history = !settings.history; saveSettingsObj(); renderSettingsMain(); setFocus(this); break;
    case 'clear-history':
      openConfirm(t('confirm_clear_history'), function () {
        try { localStorage.removeItem(HIST_KEY); } catch (e) {}
      });
      break;
    case 'clear-favs':
      openConfirm(t('confirm_clear_favs'), function () {
        try { localStorage.removeItem(FAVS_KEY); } catch (e) {}
        loadFavIndex();
      });
      break;
    case 'reset-app':
      openConfirm(t('confirm_reset'), function () { resetApp(); });
      break;
    case 'edit-creds': openEditAccount(); break;
    case 'accounts': openAccounts(null, true); break;
    case 'logout': doLogout(); break;
    case 'exit-app': openExitDialog(); break;
  }
}
/* factory reset: wipe EVERY app-owned key (accounts, session,
   settings, favorites, history, resume, language, device prefs) and
   land on the accounts screen in the default language */
function resetApp() {
  var kill = [];
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && (k.indexOf('wesal') === 0)) kill.push(k);
    }
    for (var j = 0; j < kill.length; j++) localStorage.removeItem(kill[j]);
  } catch (e) {}
  session = null;
  resetCatalog();
  resetNav();
  settings = loadSettingsObj();
  settingsSection = 'general';
  loadFavIndex();
  setLanguage('ar');
  openAccounts();
}

/* ---------------- generic confirm dialog ----------------
   Same pattern as the exit dialog: modal, input trapped to its two
   buttons, initial focus on «لا», Back cancels. */
var confirmOpen = false;
var confirmCb = null;
var confirmReturnFocus = null;
function openConfirm(text, cb) {
  if (confirmOpen) return;
  confirmOpen = true;
  confirmCb = cb;
  confirmReturnFocus = focusedEl;
  $('confirm-text').textContent = text;
  $('confirm-dialog').className = 'dialog-overlay open';
  setFocus($('confirm-no'));
}
function closeConfirm(run) {
  if (!confirmOpen) return;
  confirmOpen = false;
  $('confirm-dialog').className = 'dialog-overlay';
  var cb = confirmCb;
  confirmCb = null;
  var tf = (confirmReturnFocus && document.contains(confirmReturnFocus) && confirmReturnFocus.offsetParent !== null)
    ? confirmReturnFocus : firstContentFocusable(activeScreen);
  confirmReturnFocus = null;
  if (tf) setFocus(tf);
  if (run && cb) cb();
}

/* ---------------- edit account ----------------
   Edits the credentials THIS app has saved (session + matching saved
   account). New values are validated against the server first and are
   only stored after a successful auth. */
function openEditAccount() {
  pushNav(showSettings);               /* Back returns to Settings */
  $('edit-user').value = session.username;
  var p = $('edit-pass');
  p.type = 'password';
  $('toggle-edit-pass').textContent = t('show');
  p.value = session.password;
  $('edit-server').textContent = session.server;
  $('edit-error').textContent = '';
  showScreen('screen-edit-account');
  setFocus($('edit-user'));
}
function doSaveEditAccount() {
  var user = $('edit-user').value.replace(/\s+/g, '');
  var pass = $('edit-pass').value;
  if (!user || !pass) {
    $('edit-error').textContent = t('fill_all');
    return;
  }
  var oldUser = session.username, server = session.server;
  $('edit-error').textContent = t('checking');
  doAuth(server, user, pass).then(function (r) {
    if (r.ok) {
      session.username = user;
      session.password = pass;
      session.exp = r.exp;
      saveSession();
      /* keep the matching saved account in sync (matched by old server+user);
         a gateway account's label is normalized to «Wesal TV» as well */
      var list = loadAccounts();
      for (var i = 0; i < list.length; i++) {
        if (list[i].server === server && list[i].user === oldUser) {
          list[i].user = user;
          list[i].pass = pass;
          if (isOurGateway(server)) { list[i].name = 'Wesal TV'; session.name = 'Wesal TV'; }
          break;
        }
      }
      saveAccounts(list);
      navStack.pop();                  /* consume the edit entry, land on Settings */
      settingsSection = 'account';
      showSettings();
      var note = $('set-note');
      if (note) note.textContent = t('saved_note');
    } else {
      /* stay on the form, fields intact, nothing saved */
      $('edit-error').textContent = r.reason === 'network' ? t('net_error') : t('auth_error');
    }
  });
}
function doLogout() {
  session = null;
  resetCatalog();
  resetNav();
  clearSaved();
  openAccounts();
}

/* ---------------- exit confirmation dialog ----------------
   Modal over the root screens: while open, the key handler traps all
   input to its two buttons (initial focus «لا»). */
var exitDialogOpen = false;
var dialogReturnFocus = null;
function openExitDialog() {
  if (exitDialogOpen) return;
  exitDialogOpen = true;
  dialogReturnFocus = focusedEl;
  $('exit-dialog').className = 'dialog-overlay open';
  setFocus($('exit-no'));
}
function closeExitDialog() {
  if (!exitDialogOpen) return;
  exitDialogOpen = false;
  $('exit-dialog').className = 'dialog-overlay';
  var t = (dialogReturnFocus && document.contains(dialogReturnFocus) && dialogReturnFocus.offsetParent !== null)
    ? dialogReturnFocus : firstContentFocusable(activeScreen);
  dialogReturnFocus = null;
  if (t) setFocus(t);
}
function doExitApp() {
  try { window.close(); } catch (e) {}
}

/* ---------------- player ---------------- */
var video = null, hls = null;
var playerCtx = null;         // {title, url, type, resumeKey?}
var playerMode = 'native';    // 'hls' | 'native'
var watchdogTimer = null;
var playStartAt = 0, lastTime = -1, lastProgressAt = 0, stallSwitchDone = false;

function setPlayerStatus(text) {
  var el = $('player-status');
  if (text) { el.textContent = text; el.style.display = 'block'; }
  else { el.style.display = 'none'; }
}
var hintTimer = null;
function showPlayerHint() {
  var hint = $('player-hint');
  hint.style.display = 'block';
  if (hintTimer) clearTimeout(hintTimer);
  hintTimer = setTimeout(function () { hint.style.display = 'none'; }, 4000);
}
function hidePlayerHint() {
  if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
  $('player-hint').style.display = 'none';
}

/* ---------- bottom control bar (v1.3.0) ----------
   Shown when the player opens and on ANY remote key; auto-hides after
   ~4s idle. Focus lives on the bar while it is visible and STAYS on
   the play/pause toggle when it hides, so OK always toggles playback
   and any arrow re-opens the bar (the key handler special-cases the
   player screen). Contents: play/pause, seek -/+, progress track
   (focusable, arrows scrub by the skip interval), current/total time,
   LIVE badge instead of the track for live, speed, volume and
   brightness buttons opening the slider popup. */
var barTimer = null, barTick = null;
var SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
var speedIdx = 2;                       /* reset to 1× on every new item */
var resumeTarget = 0, resumeDone = true, lastResumeSave = 0;
function isLiveCtx() { return playerCtx && playerCtx.type === 'hls'; }
function showPlayerBar() {
  var bar = $('player-bar');
  bar.className = 'player-bar open' + (isLiveCtx() ? ' is-live' : '');
  updateToggleLabel();
  updateSeekLabels();
  updateSpeedLabel();
  updateProgress();
  if (barTimer) clearTimeout(barTimer);
  barTimer = setTimeout(hidePlayerBar, 4000);
}
function hidePlayerBar() {
  if (barTimer) { clearTimeout(barTimer); barTimer = null; }
  if (popupMode) return;                /* the bar stays while a slider is open */
  $('player-bar').className = 'player-bar' + (isLiveCtx() ? ' is-live' : '');
}
function updateToggleLabel() {
  $('pb-toggle').textContent = (video && !video.paused) ? t('pause') : t('play');
}
function updateSeekLabels() {
  $('pb-seek-back').textContent = '-' + settings.skip;
  $('pb-seek-fwd').textContent = '+' + settings.skip;
}
function updateSpeedLabel() {
  $('pb-speed').textContent = t('speed') + ': ' + SPEEDS[speedIdx] + '×';
}
function applySpeed() {
  if (video) { try { video.playbackRate = SPEEDS[speedIdx]; } catch (e) {} }
  updateSpeedLabel();
}
function fmtBuffered() {
  try {
    if (video.buffered && video.buffered.length && video.duration > 0) {
      return Math.min(100, video.buffered.end(video.buffered.length - 1) / video.duration * 100);
    }
  } catch (e) {}
  return 0;
}
function updateProgress() {
  if (!playerCtx || isLiveCtx()) return;
  var d = video.duration || 0, c = video.currentTime || 0;
  $('pb-played').style.width = (d > 0 ? Math.min(100, c / d * 100) : 0) + '%';
  $('pb-buffered').style.width = fmtBuffered() + '%';
  $('pb-time').textContent = fmtTime(c) + ' / ' + fmtTime(d);
  /* resume bookkeeping piggybacks on this 500ms tick: persist the
     position every ~10s of playback */
  var now = Date.now();
  if (playerCtx.resumeKey && !video.paused && c > 0 && now - lastResumeSave > 10000) {
    lastResumeSave = now;
    resumeSave(playerCtx.resumeKey, c, d);
  }
}
function togglePlay() {
  if (!playerCtx) return;
  if (video.paused) {
    if (isLiveCtx()) {
      /* rejoin the live edge: restart the stream instead of resuming
         a stale buffer */
      startPlayback(playerMode);
    } else {
      var p = video.play(); if (p && p.catch) p.catch(function () {});
    }
  } else {
    saveResumeNow();
    video.pause();
  }
  updateToggleLabel();
}
function seekBy(delta) {
  if (!playerCtx || isLiveCtx()) return;
  var d = video.duration || 0;
  var nt = (video.currentTime || 0) + delta;
  if (nt < 0) nt = 0;
  if (d > 0 && nt > d) nt = d;
  try { video.currentTime = nt; } catch (e) {}
  updateProgress();
}
function cycleSpeed() {
  speedIdx = (speedIdx + 1) % SPEEDS.length;
  applySpeed();
  showPlayerBar();
}
/* ---------- slider popup (volume / brightness) ---------- */
var popupMode = null;                   /* null | 'vol' | 'bright' */
var popupReturnFocus = null;
function openPopup(mode) {
  popupMode = mode;
  popupReturnFocus = focusedEl;
  $('pb-pop-label').textContent = mode === 'vol' ? t('volume') : t('brightness');
  $('pb-popup').className = 'pb-popup open' + (mode === 'bright' ? ' is-bright' : '');
  renderPopupValue();
  showPlayerBar();
  setFocus($('pb-pop-slider'));
}
function closePopup() {
  if (!popupMode) return;
  popupMode = null;
  $('pb-popup').className = 'pb-popup';
  var tf = (popupReturnFocus && document.contains(popupReturnFocus)) ? popupReturnFocus : $('pb-toggle');
  popupReturnFocus = null;
  setFocus(tf);
  showPlayerBar();
}
function popupValue() { return popupMode === 'vol' ? getVolume() : getBrightness(); }
function renderPopupValue() {
  var v = popupValue();
  var min = popupMode === 'vol' ? 0 : 100, max = popupMode === 'vol' ? 100 : 160;
  $('pb-pop-fill').style.width = ((v - min) / (max - min) * 100) + '%';
  $('pb-pop-value').textContent = popupMode === 'vol' ? v + '' : v + '%';
}
function adjustPopup(delta) {
  if (!popupMode) return;
  if (popupMode === 'vol') {
    var v = Math.max(0, Math.min(100, getVolume() + delta));
    try { localStorage.setItem(VOL_KEY, String(v)); } catch (e) {}
    applyVolume();
  } else {
    var b = Math.max(100, Math.min(160, getBrightness() + delta));
    try { localStorage.setItem(BRT_KEY, String(b)); } catch (e) {}
    applyBrightness();
  }
  renderPopupValue();
  showPlayerBar();
}
function resetBrightness() {
  try { localStorage.setItem(BRT_KEY, '100'); } catch (e) {}
  applyBrightness();
  renderPopupValue();
}
/* ---------- resume ---------- */
function saveResumeNow() {
  if (playerCtx && playerCtx.resumeKey && video) {
    resumeSave(playerCtx.resumeKey, video.currentTime || 0, video.duration || 0);
  }
}
function playMedia(ctx) {
  recordHistory(ctx.hist);            /* المشاهدة الأخيرة — most recent first */
  playerCtx = ctx;
  pushNav(null);                      /* Back pops to the exact origin screen */
  lastFocus['screen-player'] = null;
  /* resume: a saved position >10s and <95% of the duration is applied
     once, after the chosen pipeline starts producing metadata */
  resumeTarget = 0; resumeDone = true; lastResumeSave = 0;
  if (ctx.resumeKey && settings.resume) {
    var e = resumeEntry(ctx.resumeKey);
    if (e && e.pos > 10 && (!e.dur || e.pos < e.dur * 0.95)) { resumeTarget = e.pos; resumeDone = false; }
  }
  speedIdx = 2;                       /* playback speed resets per item */
  showScreen('screen-player');
  $('player-title').textContent = ctx.title || '';
  $('player-title').style.display = 'block';
  setTimeout(function () { $('player-title').style.display = 'none'; }, 5000);
  showPlayerHint();
  showPlayerBar();
  setFocus($('pb-toggle'));
  if (barTick) clearInterval(barTick);
  barTick = setInterval(updateProgress, 500);
  startPlayback(ctx.type === 'hls' ? 'hls' : 'native');
}
function startPlayback(mode) {
  stopPlaybackInternal();
  playerMode = mode;
  playStartAt = Date.now();
  lastTime = -1; lastProgressAt = Date.now(); stallSwitchDone = false;
  /* device prefs + the chosen speed survive pipeline (re)starts */
  applyVolume();
  applyBrightness();
  applySpeed();
  setPlayerStatus(t('loading'));
  if (mode === 'hls' && window.Hls && Hls.isSupported()) {
    hls = new Hls({
      enableWorker: false,
      maxBufferLength: 30,
      manifestLoadingMaxRetry: 4,
      manifestLoadingRetryDelay: 1000,
      levelLoadingMaxRetry: 4,
      levelLoadingRetryDelay: 1000,
      fragLoadingMaxRetry: 6,
      fragLoadingRetryDelay: 1000,
      startLevel: -1
    });
    hls.loadSource(playerCtx.url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, function () {
      var p = video.play(); if (p && p.catch) p.catch(function () {});
    });
    hls.on(Hls.Events.ERROR, function (event, data) {
      if (!data || !data.fatal) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        try { hls.startLoad(); } catch (e) { switchToNative(); }
      } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        try { hls.recoverMediaError(); } catch (e) { switchToNative(); }
      } else {
        switchToNative();
      }
    });
  } else {
    playerMode = 'native';
    video.src = playerCtx.url;
    var p2 = video.play(); if (p2 && p2.catch) p2.catch(function () {});
  }
  watchdogTimer = setInterval(watchdogTick, 1000);
}
function switchToNative() {
  if (playerMode === 'native' || stallSwitchDone) { showPlayError(); return; }
  stallSwitchDone = true;
  startPlayback('native');
}
function showPlayError() {
  setPlayerStatus(t('play_error'));
}
function watchdogTick() {
  if (!playerCtx) return;
  var now = Date.now();
  if (video.videoWidth > 0 && video.readyState >= 2) {
    setPlayerStatus('');
    lastProgressAt = now; lastTime = video.currentTime;
    return;
  }
  if (!video.paused && video.currentTime !== lastTime) {
    lastTime = video.currentTime; lastProgressAt = now;
  }
  var noProgressFor = now - lastProgressAt;
  var sinceStart = now - playStartAt;
  /* audio progressing but no picture after 10s (split-rendition case) */
  if (sinceStart > 10000 && video.videoWidth === 0 && !video.paused && video.readyState >= 2) {
    if (playerMode === 'hls') { switchToNative(); return; }
    if (noProgressFor < 4000) {
      /* native also picture-less but sound is playing (radio / audio-only) */
      setPlayerStatus(t('audio_only'));
      return;
    }
  }
  /* hard stall: nothing progressing for 12s */
  if (sinceStart > 12000 && noProgressFor > 12000) {
    if (playerMode === 'hls') switchToNative();
    else showPlayError();
  }
}
function stopPlaybackInternal() {
  if (watchdogTimer) { clearInterval(watchdogTimer); watchdogTimer = null; }
  if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
  try {
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch (e) {}
}
function exitPlayer() {
  saveResumeNow();
  if (popupMode) closePopupSilent();
  if (barTimer) { clearTimeout(barTimer); barTimer = null; }
  if (barTick) { clearInterval(barTick); barTick = null; }
  $('player-bar').className = 'player-bar';
  stopPlaybackInternal();
  playerCtx = null;
  setPlayerStatus('');
  hidePlayerHint();
  /* pop exactly one level: the screen the item was opened from, with
     its DOM/scroll/focus intact (the player trip never tears it down) */
  if (!popNav()) showScreen('screen-home');
}
function closePopupSilent() {
  popupMode = null;
  popupReturnFocus = null;
  $('pb-popup').className = 'pb-popup';
}

/* ---------------- activation (OK key) ----------------
   Every actionable element carries its own click listener;
   OK simply dispatches a click, inputs get real focus (on-screen keyboard). */
function activate(el) {
  if (!el) return;
  if (el.tagName === 'INPUT') { el.focus(); return; }
  el.click();
}
function onHomeTileClick() {
  var nav = this.getAttribute('data-nav');
  if (nav === 'live' || nav === 'movies' || nav === 'series') openBrowse(nav);
  else if (nav === 'sport') openBrowse('live', true);
  else if (nav === 'search') openSearch();
  else if (nav === 'accounts') openAccounts(null, true);
  else if (nav === 'settings') openSettings();
}

/* ---------------- language switching ---------------- */
function setLanguage(l) {
  lang = (l === 'en') ? 'en' : 'ar';
  try { localStorage.setItem(LANG_KEY, lang); } catch (e) {}
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  applyLanguage();
}
function applyLanguage() {
  /* static markup strings */
  var nodes = document.querySelectorAll('[data-i18n]');
  for (var i = 0; i < nodes.length; i++) nodes[i].textContent = t(nodes[i].getAttribute('data-i18n'));
  var phs = document.querySelectorAll('[data-i18n-ph]');
  for (var j = 0; j < phs.length; j++) phs[j].setAttribute('placeholder', t(phs[j].getAttribute('data-i18n-ph')));
  /* state-dependent static labels */
  refreshEyeLabels();
  updateClock();
  /* dynamic screens re-render in the new language */
  if (!session) { renderAccounts(); return; }
  updateHomeFooter();
  if (activeScreen === 'screen-accounts') renderAccounts();
  else if (activeScreen === 'screen-browse') { $('browse-title').textContent = sectionTitle(browse.kind); renderBrowse(); }
  else if (activeScreen === 'screen-search') renderSearch();
  else if (activeScreen === 'screen-settings') renderSettings();
  else if (activeScreen === 'screen-episodes') {
    /* episode names are server data, but SEASON labels are app
       strings — re-render the seasons list in the new language */
    if (epSeasons.length > 1 && epSeason === null) renderSeasonsList(epLastSeason);
  }
  else if (activeScreen === 'screen-player') {
    $('pb-live').textContent = t('live');
    updateToggleLabel(); updateSeekLabels(); updateSpeedLabel();
    $('pb-vol').textContent = t('volume');
    $('pb-bright').textContent = t('brightness');
    $('pb-pop-reset').textContent = t('reset');
    if (popupMode) { $('pb-pop-label').textContent = popupMode === 'vol' ? t('volume') : t('brightness'); }
  }
}
function refreshEyeLabels() {
  var p = $('add-pass');
  if (p) $('toggle-pass').textContent = p.type === 'password' ? t('show') : t('hide');
  var ep = $('edit-pass');
  if (ep) $('toggle-edit-pass').textContent = ep.type === 'password' ? t('show') : t('hide');
}

/* ---------------- back ----------------
   One mechanism: overlays/dialogs/panels consume Back first (in
   stacking order), then the player, then the navigation stack pops
   exactly one level; an empty stack means a root screen, where Back
   asks before leaving the app. */
function goBack() {
  /* a pending long-press OK must never fire after we have navigated away */
  if (okPress) { clearTimeout(okPress.timer); okPress = null; }
  if (exitDialogOpen) { closeExitDialog(); return; }
  if (confirmOpen) { closeConfirm(false); return; }
  /* an open combobox panel swallows Back: close it, stay on the screen */
  if (openPanel) {
    closePanel(openPanel === 'server' ? $('add-server') : $('add-name'));
    return;
  }
  if (activeScreen === 'screen-player') {
    /* the slider popup closes first; a second Back exits the player */
    if (popupMode) { closePopup(); return; }
    exitPlayer();
    return;
  }
  if (popNav()) return;
  /* root screens (home / accounts at boot): Back asks before leaving.
     Account switching lives on the home «الحسابات» button instead. */
  if (activeScreen === 'screen-home' || activeScreen === 'screen-accounts') { openExitDialog(); return; }
  /* splash: nothing */
}

/* ---------------- keyboard ----------------
   CAPTURE phase on window: webOS reserves the Back key at platform level
   (and the <video> pipeline can swallow keys in the player), so a
   bubble-phase document listener may never see 461. Intercept first,
   before any element or typing state can consume the event. */
var okPress = null;   // pending long-press OK on a browse tile {el, fired, timer}
window.addEventListener('keydown', function (ev) {
  var code = ev.keyCode || ev.which;
  /* exit dialog open: trap ALL input to its two buttons */
  if (exitDialogOpen) {
    ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
    if (code === 461 || code === 10009 || code === 27) closeExitDialog();
    else if (code === 37 || code === 39) setFocus(focusedEl === $('exit-yes') ? $('exit-no') : $('exit-yes'));
    else if (code === 13) activate(focusedEl);
    return;
  }
  /* confirm dialog open: same trap (Back cancels via goBack's branch,
     but it is handled here first so nothing else sees the key) */
  if (confirmOpen) {
    ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
    if (code === 461 || code === 10009 || code === 27) closeConfirm(false);
    else if (code === 37 || code === 39) setFocus(focusedEl === $('confirm-yes') ? $('confirm-no') : $('confirm-yes'));
    else if (code === 13) activate(focusedEl);
    return;
  }
  var ae = document.activeElement;
  var typing = ae && ae.tagName === 'INPUT' && activeScreen !== 'screen-player';
  if (code === 461 || code === 10009) {
    ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
    if (openPanel) {          /* Back closes ONLY the dropdown panel */
      closePanel(openPanel === 'server' ? $('add-server') : $('add-name'));
      return;
    }
    if (typing) { ae.blur(); }
    goBack();
    return;
  }
  if (typing) {
    if (code === 13) { /* Enter inside a field: confirm */
      ev.preventDefault();
      var field = ae;
      field.blur();
      if (field.id === 'add-pass') doSaveAccount();
      else if (field.id === 'add-name') setFocus($('add-server'));
      else if (field.id === 'add-server') setFocus($('add-user'));
      else if (field.id === 'add-user') setFocus($('add-pass'));
      else if (field.id === 'edit-user') setFocus($('edit-pass'));
      else if (field.id === 'edit-pass') doSaveEditAccount();
      else if (field.id === 'search-input') { renderSearch(); setFocus($('search-btn')); }
      else setFocus(field);
      return;
    }
    if (code === 38 || code === 40) { /* allow leaving the field with up/down */
      ev.preventDefault();
      ae.blur();
      if (focusedEl !== ae) setFocus(ae);
      moveFocus(code === 38 ? 'up' : 'down');
      return;
    }
    return; /* let all other keys go to the input / on-screen keyboard */
  }
  /* ---------------- player screen keys (v1.3.0) ----------------
     Any key wakes the bottom bar. With a slider popup open, Left/Right
     adjust the slider (focus is trapped in the popup) and OK activates
     the reset button. With the bar hidden, an arrow only wakes the bar
     (focus stays on the play/pause toggle, so OK always toggles).
     With the progress track focused, Left/Right scrub by the skip
     interval. Back was already routed to goBack() above. */
  if (activeScreen === 'screen-player' && playerCtx) {
    var isBackKey = (code === 461 || code === 10009 || code === 27);
    if (!isBackKey) {
      var rtl = document.documentElement.dir === 'rtl';
      var fwdCode = rtl ? 37 : 39, backCode = rtl ? 39 : 37;
      if (popupMode) {
        ev.preventDefault();
        if (focusedEl === $('pb-pop-slider') && (code === 37 || code === 39)) {
          adjustPopup((code === fwdCode ? 5 : -5));
        } else if (code === 13) {
          activate(focusedEl);
        }
        return;
      }
      var barWasHidden = !$('player-bar').className.match(/open/);
      showPlayerBar();
      if (barWasHidden && (code === 37 || code === 38 || code === 39 || code === 40)) {
        ev.preventDefault();
        return;
      }
      if (focusedEl === $('pb-track') && (code === 37 || code === 39)) {
        ev.preventDefault();
        seekBy(code === fwdCode ? settings.skip : -settings.skip);
        return;
      }
    }
  }
  /* YELLOW button (405): toggle favorite for the focused browse tile */
  if (code === 405 && activeScreen === 'screen-browse' && focusedEl && focusedEl.classList.contains('tile')) {
    ev.preventDefault();
    toggleFavForTile(focusedEl);
    return;
  }
  switch (code) {
    case 37: ev.preventDefault(); moveFocus('left'); break;
    case 39: ev.preventDefault(); moveFocus('right'); break;
    case 38: ev.preventDefault(); moveFocus('up'); break;
    case 40: ev.preventDefault(); moveFocus('down'); break;
    case 13:
      ev.preventDefault();
      /* on a browse tile, OK is deferred to keyup: a ≥800ms hold toggles
         the favorite instead of playing (long-press) */
      if (activeScreen === 'screen-browse' && focusedEl && focusedEl.classList.contains('tile')) {
        if (!okPress && !ev.repeat) {
          var tileEl = focusedEl;
          okPress = { el: tileEl, fired: false, timer: setTimeout(function () {
            if (okPress && okPress.el === tileEl) { okPress.fired = true; toggleFavForTile(tileEl); }
          }, 800) };
        }
        break;
      }
      activate(focusedEl);
      break;
    case 27: /* Escape on desktop = Back */
      if (activeScreen !== 'screen-splash') { ev.preventDefault(); goBack(); }
      break;
  }
}, true);

/* completes the long-press OK gesture: a short press plays the tile */
window.addEventListener('keyup', function (ev) {
  var code = ev.keyCode || ev.which;
  if (code === 13 && okPress) {
    var p = okPress;
    okPress = null;
    clearTimeout(p.timer);
    if (!p.fired) activate(p.el);
  }
}, true);

/* pointer parity (magic remote): moving/clicking an item focuses it;
   the item's own click listener performs the action. */
document.addEventListener('click', function (ev) {
  var el = ev.target;
  while (el && el !== document.body) {
    if (el.classList && (el.classList.contains('focusable') || el.classList.contains('home-tile') ||
        el.classList.contains('cat-chip') || el.classList.contains('tile') || el.classList.contains('ep-row'))) {
      /* This runs AFTER the element's own click handler. Skip elements
         that manage their own focus (combobox arrows), and elements the
         handler just hid (screen changed / panel closed) — refocusing
         them would strand focus on an invisible element. */
      if (!el.classList.contains('self-focus') && el.offsetParent !== null) setFocus(el);
      return;
    }
    el = el.parentElement;
  }
});

/* ---------------- boot ---------------- */
function init() {
  video = $('video');
  video.addEventListener('playing', function () {
    if (video.videoWidth > 0) setPlayerStatus('');
    updateToggleLabel();
  });
  video.addEventListener('pause', function () { updateToggleLabel(); });
  video.addEventListener('waiting', function () {
    if (playerCtx) setPlayerStatus(t('loading'));
  });
  video.addEventListener('error', function () {
    if (!playerCtx) return;
    if (playerMode === 'hls' && hls) return; /* hls.js owns error handling */
    if (video.videoWidth === 0 && video.currentTime === 0) showPlayError();
  }, true);
  /* resume: seek once, after whichever pipeline ends up playing has
     metadata (a watchdog pipeline switch fires this again, but the
     resumeDone flag keeps it to once per open) */
  video.addEventListener('loadedmetadata', function () {
    applyVolume(); applyBrightness(); applySpeed();
    if (playerCtx && !resumeDone && resumeTarget > 0) {
      resumeDone = true;
      try { video.currentTime = resumeTarget; } catch (e) {}
      $('pb-note').textContent = t('resumed_from') + fmtTime(resumeTarget);
      showPlayerBar();
      setTimeout(function () { if (playerCtx) $('pb-note').textContent = ''; }, 6000);
    }
    updateProgress();
  });
  video.addEventListener('ended', function () {
    if (playerCtx && playerCtx.resumeKey) resumeClear(playerCtx.resumeKey);
    updateToggleLabel();
  });

  /* apply the persisted UI language before anything renders */
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  applyLanguage();

  updateClock();
  setInterval(updateClock, 30000);

  var homeTiles = document.querySelectorAll('.home-tile, .home-btn');
  for (var i = 0; i < homeTiles.length; i++) homeTiles[i].addEventListener('click', onHomeTileClick);
  $('browse-back').addEventListener('click', function () { goBack(); });
  $('ep-back').addEventListener('click', function () { goBack(); });
  $('browse-grid').addEventListener('scroll', onGridScroll);
  $('search-grid').addEventListener('scroll', onGridScroll);
  /* visible overlay scrollbars (v1.3.2): register the bars and keep
     them in sync on every scroll of their pane */
  sbBars['browse-grid'] = $('browse-grid-sb');
  sbBars['browse-side'] = $('browse-side-sb');
  sbBars['ep-list'] = $('ep-sb');
  $('browse-grid').addEventListener('scroll', function () { refreshSb(this); });
  $('browse-side').addEventListener('scroll', function () { refreshSb(this); });
  $('ep-list').addEventListener('scroll', function () { refreshSb(this); });
  $('exit-yes').addEventListener('click', function () { doExitApp(); });
  $('exit-no').addEventListener('click', function () { closeExitDialog(); });
  $('confirm-yes').addEventListener('click', function () { closeConfirm(true); });
  $('confirm-no').addEventListener('click', function () { closeConfirm(false); });
  $('add-account-btn').addEventListener('click', function () { openAddAccount(); });
  $('add-save-btn').addEventListener('click', function () { doSaveAccount(); });
  $('toggle-pass').addEventListener('click', function () {
    var p = $('add-pass');
    var show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    $('toggle-pass').textContent = show ? t('hide') : t('show');
  });
  $('server-arrow').addEventListener('click', function () { togglePanel('server'); });
  $('name-arrow').addEventListener('click', function () { togglePanel('name'); });
  /* typing a different server live-updates the name lock */
  $('add-server').addEventListener('input', function () { refreshNameLock(); });
  $('edit-save-btn').addEventListener('click', function () { doSaveEditAccount(); });
  $('toggle-edit-pass').addEventListener('click', function () {
    var p = $('edit-pass');
    var show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    $('toggle-edit-pass').textContent = show ? t('hide') : t('show');
  });
  /* player bar controls */
  $('pb-toggle').addEventListener('click', function () { togglePlay(); showPlayerBar(); });
  $('pb-seek-back').addEventListener('click', function () { seekBy(-settings.skip); showPlayerBar(); });
  $('pb-seek-fwd').addEventListener('click', function () { seekBy(settings.skip); showPlayerBar(); });
  $('pb-speed').addEventListener('click', function () { cycleSpeed(); });
  $('pb-vol').addEventListener('click', function () { openPopup('vol'); });
  $('pb-bright').addEventListener('click', function () { openPopup('bright'); });
  $('pb-pop-reset').addEventListener('click', function () { resetBrightness(); });
  /* every visible back button routes through goBack() — same path as the remote key */
  var backBtns = document.querySelectorAll('.back-btn');
  for (var b = 0; b < backBtns.length; b++) backBtns[b].addEventListener('click', function () { goBack(); });
  $('search-btn').addEventListener('click', function () { renderSearch(); });
  $('search-input').addEventListener('input', function () { renderSearch(); });

  /* migration: silently normalize any saved gateway account's label
     to «Wesal TV» so existing installs are never locked out */
  normalizeOurAccountNames();
  var saved = loadSaved();
  /* migration: seed the accounts list from a pre-1.1 single saved login */
  if (saved && saved.username && !loadAccounts().length) {
    saveAccounts([{ name: 'Wesal TV', server: saved.server, user: saved.username, pass: saved.password }]);
  }
  if (saved && saved.server && saved.username && saved.password) {
    $('splash-status').textContent = t('verifying');
    showScreen('screen-splash');
    doAuth(saved.server, saved.username, saved.password).then(function (r) {
      if (r.ok) {
        session = { server: saved.server, username: saved.username, password: saved.password,
                    exp: r.exp,
                    name: isOurGateway(saved.server) ? 'Wesal TV'
                      : (saved.name || accountNameFor(saved.server, saved.username) || 'Wesal TV') };
        saveSession();
        enterApp();
      } else {
        if (r.reason === 'auth') clearSaved();
        openAccounts(r.reason === 'auth' ? t('auth_error') : t('net_error_short'));
      }
    });
  } else {
    openAccounts();
  }
}
document.addEventListener('DOMContentLoaded', init);
})();
