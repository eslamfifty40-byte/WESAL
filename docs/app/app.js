/* WESAL TV — original webOS app (vanilla JS, ES6/Promise style for Chromium 53+).
   Talks to the owner's Xtream gateway: player_api.php JSON + /live /movie /series URLs. */
(function () {
'use strict';

var DEFAULT_SERVER = 'https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1/xtream';
var LS_KEY = 'wesaltv_session_v1';

/* ---------------- state ---------------- */
var session = null;              // {server, username, password, exp, name}
var cache = { loaded: false, loading: false, ownerKey: '',
  liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [] };
var seriesInfoCache = {};        // series_id -> get_series_info response (per account)
/* Response cache reset: the catalog belongs to ONE account (ownerKey).
   Switching accounts without an explicit logout must never leak the
   previous account's catalog or series info into the new session. */
function resetCatalog() {
  cache = { loaded: false, loading: false, ownerKey: '',
    liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [] };
  seriesInfoCache = {};
}
var browse = { kind: 'live', catId: 'all', view: 'cat', pendingSport: false };
var browseRestoreKey = null;     // focus identity saved when browse DOM is torn down
var sortModes = { live: 0, movies: 0, series: 0 };   // 0 default, 1 name A-Z, 2 name Z-A (per section, in-memory)
var SORT_LABELS = ['ترتيب: الافتراضي', 'ترتيب: أبجدي (أ-ي)', 'ترتيب: أبجدي (ي-أ)'];
var currentSeries = null;
var screenStack = [];            // for Back navigation between content screens
var lastFocus = {};              // screenId -> element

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
  if (!snap) return;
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
  if (d.getFullYear() >= 2100) return 'اشتراك مدى الحياة';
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
  var target = lastFocus[id] || firstContentFocusable(id);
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
function enterApp() {
  $('home-account').textContent = 'الحساب: ' + (session.name || session.username);
  var ex = fmtExpiry(session.exp);
  $('home-expire').textContent = 'ينتهي: ' + (ex === 'اشتراك مدى الحياة' ? 'مدى الحياة' : ex);
  loadFavIndex();
  showScreen('screen-home');
  loadCatalog();
}
/* home top-bar clock (Arabic locale, plain-number fallback) */
function updateClock() {
  var el = $('home-clock');
  if (!el) return;
  var now = new Date();
  var t, d;
  try { t = now.toLocaleTimeString('ar-EG'); } catch (e) { t = pad2(now.getHours()) + ':' + pad2(now.getMinutes()); }
  try { d = now.toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  catch (e) { d = pad2(now.getDate()) + '/' + pad2(now.getMonth() + 1) + '/' + now.getFullYear(); }
  el.textContent = d + ' • ' + t;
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
function openAccounts(msg) {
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
    box.innerHTML = '<div class="grid-msg">لا توجد حسابات محفوظة — أضف حسابك الأول من الزر بالأسفل</div>';
    return;
  }
  var html = '';
  for (var i = 0; i < list.length; i++) {
    var a = list[i];
    html += '<div class="acc-row focusable" data-idx="' + i + '">' +
      '<div class="acc-info"><div class="acc-name">' + esc(a.name) + '</div>' +
      '<div class="acc-host" dir="ltr">' + esc(hostOf(a.server)) + '</div></div>' +
      '<div class="acc-del focusable" data-del="' + i + '">حذف</div></div>';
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
  $('accounts-error').textContent = 'جاري التحقق…';
  doAuth(acc.server, acc.user, acc.pass).then(function (r) {
    if (r.ok) {
      startSession(acc, r.exp);
    } else {
      $('accounts-error').textContent = r.reason === 'network'
        ? 'تعذر الاتصال بالسيرفر — تحقق من الإنترنت وحاول مرة أخرى'
        : 'بيانات الدخول غير صحيحة أو الاشتراك منتهي';
    }
  });
}

/* ---------------- add account ---------------- */
/* Fixed quick-pick servers (owner's own subscriptions), always first,
   then any distinct server already used by a saved account. */
var SERVER_PRESETS = [
  { label: 'WESAL', url: DEFAULT_SERVER },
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
  closePanel($('add-server'));
}
function openNamePanel() {
  var list = loadAccounts();
  var html = '';
  if (!list.length) {
    html = '<div class="combo-hint">لا توجد حسابات محفوظة بعد</div>';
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
  closePanel($('add-name'));
}
function openAddAccount() {
  $('add-error').textContent = '';
  if (!$('add-server').value) $('add-server').value = DEFAULT_SERVER;
  hidePanels();
  showScreen('screen-add-account');
  setFocus($('add-name'));
}
function doSaveAccount() {
  var name = $('add-name').value.replace(/^\s+|\s+$/g, '');
  var server = $('add-server').value.replace(/\s+/g, '');
  var user = $('add-user').value.replace(/\s+/g, '');
  var pass = $('add-pass').value;
  if (!name || !server || !user || !pass) {
    $('add-error').textContent = 'من فضلك املأ كل الخانات';
    return;
  }
  $('add-error').textContent = 'جاري التحقق…';
  doAuth(server, user, pass).then(function (r) {
    if (r.ok) {
      var acc = { name: name, server: server, user: user, pass: pass };
      upsertAccount(acc);           /* saved only after a successful auth */
      $('add-error').textContent = '';
      startSession(acc, r.exp);
    } else {
      /* stay on the form, fields intact, nothing saved */
      $('add-error').textContent = r.reason === 'network'
        ? 'تعذر الاتصال بالسيرفر — تحقق من الإنترنت وحاول مرة أخرى'
        : 'بيانات الدخول غير صحيحة أو الاشتراك منتهي';
    }
  });
}

/* ---------------- catalog ---------------- */
function loadCatalog() {
  if (cache.loaded && cache.ownerKey && cache.ownerKey !== accountKey()) resetCatalog();
  if (cache.loaded || cache.loading) return;
  cache.loading = true;
  cache.ownerKey = accountKey();
  var jobs = [
    api(actionUrl('get_live_categories')).then(function (d) { cache.liveCats = d || []; }, function () {}),
    api(actionUrl('get_live_streams')).then(function (d) { cache.live = d || []; }, function () {}),
    api(actionUrl('get_vod_categories')).then(function (d) { cache.vodCats = d || []; }, function () {}),
    api(actionUrl('get_vod_streams')).then(function (d) { cache.vod = d || []; }, function () {}),
    api(actionUrl('get_series_categories')).then(function (d) { cache.serCats = d || []; }, function () {}),
    api(actionUrl('get_series')).then(function (d) { cache.series = d || []; }, function () {})
  ];
  Promise.all(jobs).then(function () {
    cache.loaded = true; cache.loading = false;
    if (activeScreen === 'screen-browse') renderBrowse();
    if (activeScreen === 'screen-search') renderSearch();
  });
}

/* ---------------- browse (live / movies / series) — two-pane ----------------
   Colored top bar (chevron back + title + sort), a sidebar of views and
   categories on the inline-start side, and the items grid as main pane.
   Selecting a sidebar row swaps the grid in place. */
function sectionTitle(kind) { return kind === 'live' ? 'مباشر' : (kind === 'movies' ? 'أفلام' : 'مسلسلات'); }
function openBrowse(kind, sport) {
  browse.kind = kind; browse.catId = 'first'; browse.view = 'cat';
  browse.pendingSport = !!sport;
  browseRestoreKey = null;   /* a fresh section starts on its selected row */
  $('browse-title').textContent = sectionTitle(kind);
  $('browse-bar').className = 'section-bar ' +
    (kind === 'live' ? 'bar-live' : (kind === 'movies' ? 'bar-movies' : 'bar-series'));
  $('browse-sort').textContent = SORT_LABELS[sortModes[kind]];
  screenStack = ['screen-home'];
  showScreen('screen-browse');
  renderBrowse();
}
function browseData() {
  if (browse.kind === 'live') return { cats: cache.liveCats, items: cache.live };
  if (browse.kind === 'movies') return { cats: cache.vodCats, items: cache.vod };
  return { cats: cache.serCats, items: cache.series };
}
function itemIdOf(it, kind) { return kind === 'series' ? it.series_id : it.stream_id; }
function sortedItems(items, kind) {
  var mode = sortModes[kind];
  var out = items.slice();
  if (mode === 1 || mode === 2) {
    out.sort(function (a, b) {
      var r = String(a.name || '').localeCompare(String(b.name || ''));
      return mode === 1 ? r : -r;
    });
  }
  return out;
}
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
    sideEl.innerHTML = ''; gridEl.innerHTML = '<div class="grid-msg">جاري التحميل…</div>';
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
  var v = browse.view;
  var html = sideRowHtml('search', null, 'بحث في ' + sectionTitle(browse.kind), false);
  html += sideRowHtml('favs', null, 'المفضلة', v === 'favs');
  html += sideRowHtml('history', null, 'المشاهدة الأخيرة', v === 'history');
  html += sideRowHtml('latest', null, 'الأحدث', v === 'latest');
  html += sideRowHtml('cat', 'all', 'الكل', v === 'cat' && String(browse.catId) === 'all');
  html += '<div class="side-divider"></div>';
  for (var i = 0; i < data.cats.length; i++) {
    var c = data.cats[i];
    html += sideRowHtml('cat', c.category_id, c.category_name,
      v === 'cat' && String(browse.catId) === String(c.category_id));
  }
  sideEl.innerHTML = html;
  var rows = sideEl.querySelectorAll('.side-row');
  for (var j = 0; j < rows.length; j++) rows[j].addEventListener('click', onSideRowClick);

  if (v === 'favs') {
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
    renderTiles(gridEl, latest, browse.kind);
  } else {
    var items = data.items.filter(function (it) {
      return browse.catId === 'all' || String(it.category_id) === String(browse.catId);
    });
    renderTiles(gridEl, sortedItems(items, browse.kind), browse.kind);
  }
  /* focus: keep a tile/sidebar row that survived the rebuild (top-bar
     buttons manage their own focus via the click path); otherwise
     restore by identity; otherwise the selected sidebar row */
  if (prevFocus && $('screen-browse').contains(prevFocus) &&
      (prevFocus.classList.contains('tile') || prevFocus.classList.contains('side-row'))) return;
  var t = findByFocusKey(fk) || sideEl.querySelector('.side-row.selected') || firstContentFocusable('screen-browse');
  if (t) setFocus(t);
}
function onSideRowClick() {
  var view = this.getAttribute('data-view');
  if (view === 'search') { openSearch(); return; }
  browse.view = view;
  if (view === 'cat') browse.catId = this.getAttribute('data-cat');
  renderBrowse();
}
function onSortClick() {
  sortModes[browse.kind] = (sortModes[browse.kind] + 1) % SORT_LABELS.length;
  $('browse-sort').textContent = SORT_LABELS[sortModes[browse.kind]];
  renderBrowse();
}
function tileHtml(it, kind) {
  var isSeries = kind === 'series';
  var img = isSeries ? it.cover : it.stream_icon;
  var id = isSeries ? it.series_id : it.stream_id;
  var poster = kind !== 'live';
  var badge = kind === 'live' ? '' : '<div class="type-badge">' + (isSeries ? 'مسلسل' : 'فيلم') + '</div>';
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') + (isFav(kind, id) ? ' fav' : '') +
    '" data-kind="' + kind + '" data-id="' + esc(id) + '">' + badge +
    (img ? '<img src="' + esc(img) + '" alt="">' : '<div class="imgph"></div>') +
    '<div class="tname">' + esc(it.name) + '</div></div>';
}
/* tiles rendered from favorite/history snapshots (item may be an episode,
   which is not part of the catalog arrays — it carries its own play URL) */
function tileSnapHtml(snap) {
  var poster = snap.kind !== 'live';
  var badge = snap.kind === 'live' ? '' :
    '<div class="type-badge">' + (snap.kind === 'series' ? 'مسلسل' : (snap.kind === 'episode' ? 'حلقة' : 'فيلم')) + '</div>';
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') + (isFav(snap.kind, snap.id) ? ' fav' : '') +
    '" data-kind="' + snap.kind + '" data-id="' + esc(snap.id) + '" data-title="' + esc(snap.name) + '"' +
    (snap.url ? ' data-url="' + esc(snap.url) + '" data-type="' + esc(snap.type || 'mp4') + '"' : '') + '>' + badge +
    (snap.logo ? '<img src="' + esc(snap.logo) + '" alt="">' : '<div class="imgph"></div>') +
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
function renderSnapTiles(container, snaps) {
  if (!snaps.length) {
    delete pagers[container.id];
    container.innerHTML = '<div class="grid-msg">لا توجد عناصر</div>';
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
    container.innerHTML = '<div class="grid-msg">لا توجد عناصر هنا</div>';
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
                type: el.getAttribute('data-type') || 'mp4', hist: snapshotFromTile(el) });
    return;
  }
  var it = findItem(kind, id);
  if (!it) return;
  if (kind === 'live') {
    playMedia({ title: it.name, url: liveUrl(it.stream_id), type: 'hls', hist: snapshotFromTile(el) });
  } else if (kind === 'movies') {
    playMedia({ title: it.name, url: movieUrl(it.stream_id, it.container_extension), type: 'mp4', hist: snapshotFromTile(el) });
  } else {
    openEpisodes(it);
  }
}

/* ---------------- episodes ---------------- */
function openEpisodes(series) {
  currentSeries = series;
  $('ep-title').textContent = series.name;
  screenStack = ['screen-home', 'screen-browse'];
  var sid = String(series.series_id);
  var cached = seriesInfoCache[sid];
  if (cached) {                       /* response cache: no refetch, no spinner */
    $('ep-status').textContent = '';
    showScreen('screen-episodes');
    renderEpisodes(cached);
    return;
  }
  $('ep-status').textContent = 'جاري تحميل الحلقات…';
  $('ep-list').innerHTML = '';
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
      $('ep-list').innerHTML = '<div class="grid-msg">تعذر تحميل الحلقات — تحقق من الاتصال</div>';
    });
}
function renderEpisodes(res) {
  var eps = [];
  if (res && res.episodes) {
    var seasons = Object.keys(res.episodes).sort(function (a, b) { return Number(a) - Number(b); });
    for (var s = 0; s < seasons.length; s++) {
      var arr = res.episodes[seasons[s]] || [];
      for (var i = 0; i < arr.length; i++) eps.push(arr[i]);
    }
  }
  if (!eps.length) {
    $('ep-list').innerHTML = '<div class="grid-msg">لا توجد حلقات متاحة</div>';
    return;
  }
  var html = '';
  for (var j = 0; j < eps.length; j++) {
    var ep = eps[j];
    var label = ep.title || ('الحلقة ' + (ep.episode_num || (j + 1)));
    html += '<div class="ep-row focusable" data-epid="' + esc(ep.id) + '" data-ext="' +
      esc(ep.container_extension || 'mp4') + '" data-title="' + esc(label) + '">' +
      '<div class="ep-num">' + esc(ep.episode_num || (j + 1)) + '</div>' +
      '<div class="ep-name">' + esc(label) + '</div></div>';
  }
  $('ep-list').innerHTML = html;
  var rows = $('ep-list').querySelectorAll('.ep-row');
  for (var k = 0; k < rows.length; k++) rows[k].addEventListener('click', onEpisodeClick);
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
    hist: { kind: 'episode', id: String(epid),
            name: (currentSeries ? currentSeries.name + ' — ' : '') + title,
            logo: currentSeries ? (currentSeries.cover || '') : '',
            url: url, type: 'mp4' }
  });
}

/* ---------------- search ---------------- */
function openSearch() {
  screenStack = ['screen-home'];
  showScreen('screen-search');
  renderSearch();
  setFocus($('search-input'));
}
function renderSearch() {
  var q = $('search-input').value.replace(/^\s+|\s+$/g, '').toLowerCase();
  var grid = $('search-grid');
  if (!cache.loaded) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">جاري تحميل القوائم…</div>'; return; }
  if (!q) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">اكتب كلمة للبحث في القنوات والأفلام والمسلسلات</div>'; return; }
  var out = [];
  var i, it;
  for (i = 0; i < cache.live.length; i++) { it = cache.live[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'live' }); }
  for (i = 0; i < cache.vod.length; i++) { it = cache.vod[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'movies' }); }
  for (i = 0; i < cache.series.length; i++) { it = cache.series[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'series' }); }
  if (!out.length) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">لا توجد نتائج مطابقة</div>'; return; }
  startPager(grid, out, function (i) { return tileHtml(out[i].it, out[i].kind); });
}

/* ---------------- settings ----------------
   Username/password are MASKED by default on this screen; the eye
   toggle reveals both, and leaving the screen re-masks them. */
var settingsShown = false;
function maskUser(u) {
  u = String(u == null ? '' : u);
  if (u.length < 3) return '••••••';
  return u.substring(0, 2) + '••••••';
}
function renderSettingsValues() {
  $('set-user').textContent = settingsShown ? session.username : maskUser(session.username);
  $('set-pass').textContent = settingsShown ? session.password : '••••••••';
  $('toggle-creds').textContent = settingsShown ? 'إخفاء البيانات' : 'إظهار البيانات';
}
function openSettings() {
  settingsShown = false;               /* always open masked */
  $('set-account').textContent = session.name || '—';
  $('set-expiry').textContent = fmtExpiry(session.exp);
  $('set-server').textContent = session.server;
  $('set-note').textContent = '';
  renderSettingsValues();
  screenStack = ['screen-home'];
  showScreen('screen-settings');
}
function onToggleCreds() {
  settingsShown = !settingsShown;
  renderSettingsValues();
}

/* ---------------- edit account ----------------
   Edits the credentials THIS app has saved (session + matching saved
   account). New values are validated against the server first and are
   only stored after a successful auth. */
function openEditAccount() {
  $('edit-user').value = session.username;
  var p = $('edit-pass');
  p.type = 'password';
  $('toggle-edit-pass').textContent = 'إظهار';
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
    $('edit-error').textContent = 'من فضلك املأ كل الخانات';
    return;
  }
  var oldUser = session.username, server = session.server;
  $('edit-error').textContent = 'جاري التحقق…';
  doAuth(server, user, pass).then(function (r) {
    if (r.ok) {
      session.username = user;
      session.password = pass;
      session.exp = r.exp;
      saveSession();
      /* keep the matching saved account in sync (matched by old server+user) */
      var list = loadAccounts();
      for (var i = 0; i < list.length; i++) {
        if (list[i].server === server && list[i].user === oldUser) {
          list[i].user = user;
          list[i].pass = pass;
          break;
        }
      }
      saveAccounts(list);
      openSettings();
      $('set-note').textContent = 'تم الحفظ';
    } else {
      /* stay on the form, fields intact, nothing saved */
      $('edit-error').textContent = r.reason === 'network'
        ? 'تعذر الاتصال بالسيرفر — تحقق من الإنترنت وحاول مرة أخرى'
        : 'بيانات الدخول غير صحيحة أو الاشتراك منتهي';
    }
  });
}
function doLogout() {
  session = null;
  resetCatalog();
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
var playerCtx = null;         // {title, url, type}
var playerMode = 'native';    // 'hls' | 'native'
var watchdogTimer = null;
var playStartAt = 0, lastTime = -1, lastProgressAt = 0, stallSwitchDone = false;

function setPlayerStatus(text) {
  var el = $('player-status');
  if (text) { el.textContent = text; el.style.display = 'block'; }
  else { el.style.display = 'none'; }
}
var playerReturn = 'screen-home';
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
function playMedia(ctx) {
  recordHistory(ctx.hist);            /* المشاهدة الأخيرة — most recent first */
  playerCtx = ctx;
  playerReturn = activeScreen;
  lastFocus['screen-player'] = null;
  showScreen('screen-player');
  /* the on-screen exit chip is the player's primary control: focus it first */
  setFocus($('player-back'));
  $('player-title').textContent = ctx.title || '';
  $('player-title').style.display = 'block';
  setTimeout(function () { $('player-title').style.display = 'none'; }, 5000);
  showPlayerHint();
  startPlayback(ctx.type === 'hls' ? 'hls' : 'native');
}
function startPlayback(mode) {
  stopPlaybackInternal();
  playerMode = mode;
  playStartAt = Date.now();
  lastTime = -1; lastProgressAt = Date.now(); stallSwitchDone = false;
  setPlayerStatus('جاري التحميل…');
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
  setPlayerStatus('تعذر تشغيل هذا المحتوى — اضغط رجوع وحاول مرة أخرى');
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
      setPlayerStatus('قناة صوتية — الصوت يعمل بدون صورة');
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
  stopPlaybackInternal();
  playerCtx = null;
  setPlayerStatus('');
  hidePlayerHint();
  showScreen(playerReturn || 'screen-home');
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
  else if (nav === 'accounts') openAccounts();
  else if (nav === 'settings') openSettings();
}

/* ---------------- back ---------------- */
function goBack() {
  /* a pending long-press OK must never fire after we have navigated away */
  if (okPress) { clearTimeout(okPress.timer); okPress = null; }
  if (exitDialogOpen) { closeExitDialog(); return; }
  /* an open combobox panel swallows Back: close it, stay on the screen */
  if (openPanel) {
    closePanel(openPanel === 'server' ? $('add-server') : $('add-name'));
    return;
  }
  if (activeScreen === 'screen-player') { exitPlayer(); return; }
  if (activeScreen === 'screen-edit-account') { openSettings(); return; }
  if (activeScreen === 'screen-add-account') { openAccounts(); return; }
  if (activeScreen === 'screen-episodes') { showScreen('screen-browse'); renderBrowse(); return; }
  if (activeScreen === 'screen-browse' || activeScreen === 'screen-search' ||
      activeScreen === 'screen-settings') { showScreen('screen-home'); return; }
  /* root screens (home / accounts): Back asks before leaving the app.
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
  });
  video.addEventListener('waiting', function () {
    if (playerCtx) setPlayerStatus('جاري التحميل…');
  });
  video.addEventListener('error', function () {
    if (!playerCtx) return;
    if (playerMode === 'hls' && hls) return; /* hls.js owns error handling */
    if (video.videoWidth === 0 && video.currentTime === 0) showPlayError();
  }, true);

  updateClock();
  setInterval(updateClock, 30000);

  var homeTiles = document.querySelectorAll('.home-tile, .home-btn');
  for (var i = 0; i < homeTiles.length; i++) homeTiles[i].addEventListener('click', onHomeTileClick);
  $('browse-back').addEventListener('click', function () { goBack(); });
  $('ep-back').addEventListener('click', function () { goBack(); });
  $('browse-sort').addEventListener('click', function () { onSortClick(); });
  $('browse-grid').addEventListener('scroll', onGridScroll);
  $('search-grid').addEventListener('scroll', onGridScroll);
  $('exit-btn').addEventListener('click', function () { openExitDialog(); });
  $('exit-yes').addEventListener('click', function () { doExitApp(); });
  $('exit-no').addEventListener('click', function () { closeExitDialog(); });
  $('add-account-btn').addEventListener('click', function () { openAddAccount(); });
  $('add-save-btn').addEventListener('click', function () { doSaveAccount(); });
  $('toggle-pass').addEventListener('click', function () {
    var p = $('add-pass');
    var show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    $('toggle-pass').textContent = show ? 'إخفاء' : 'إظهار';
  });
  $('server-arrow').addEventListener('click', function () { togglePanel('server'); });
  $('name-arrow').addEventListener('click', function () { togglePanel('name'); });
  $('logout-btn').addEventListener('click', function () { doLogout(); });
  $('toggle-creds').addEventListener('click', function () { onToggleCreds(); });
  $('edit-account-btn').addEventListener('click', function () { openEditAccount(); });
  $('edit-save-btn').addEventListener('click', function () { doSaveEditAccount(); });
  $('toggle-edit-pass').addEventListener('click', function () {
    var p = $('edit-pass');
    var show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    $('toggle-edit-pass').textContent = show ? 'إخفاء' : 'إظهار';
  });
  /* every visible back button routes through goBack() — same path as the remote key */
  var backBtns = document.querySelectorAll('.back-btn');
  for (var b = 0; b < backBtns.length; b++) backBtns[b].addEventListener('click', function () { goBack(); });
  $('search-btn').addEventListener('click', function () { renderSearch(); });
  $('search-input').addEventListener('input', function () { renderSearch(); });

  var saved = loadSaved();
  /* migration: seed the accounts list from a pre-1.1 single saved login */
  if (saved && saved.username && !loadAccounts().length) {
    saveAccounts([{ name: 'WESAL TV', server: saved.server, user: saved.username, pass: saved.password }]);
  }
  if (saved && saved.server && saved.username && saved.password) {
    $('splash-status').textContent = 'جاري التحقق من الاشتراك…';
    showScreen('screen-splash');
    doAuth(saved.server, saved.username, saved.password).then(function (r) {
      if (r.ok) {
        session = { server: saved.server, username: saved.username, password: saved.password,
                    exp: r.exp,
                    name: saved.name || accountNameFor(saved.server, saved.username) || 'WESAL TV' };
        saveSession();
        enterApp();
      } else {
        if (r.reason === 'auth') clearSaved();
        openAccounts(r.reason === 'auth'
          ? 'بيانات الدخول غير صحيحة أو الاشتراك منتهي'
          : 'تعذر الاتصال بالسيرفر — تحقق من الإنترنت');
      }
    });
  } else {
    openAccounts();
  }
}
document.addEventListener('DOMContentLoaded', init);
})();
