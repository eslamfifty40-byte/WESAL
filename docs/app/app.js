/* WESAL TV — original webOS app (vanilla JS, ES6/Promise style for Chromium 53+).
   Talks to the owner's Xtream gateway: player_api.php JSON + /live /movie /series URLs. */
(function () {
'use strict';

var DEFAULT_SERVER = 'https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1/xtream';
var LS_KEY = 'wesaltv_session_v1';

/* ---------------- state ---------------- */
var session = null;              // {server, username, password, exp, name}
var cache = { loaded: false, loading: false,
  liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [] };
var browse = { kind: 'live', catId: 'all' };
var currentSeries = null;
var screenStack = [];            // for Back navigation between content screens
var lastFocus = {};              // screenId -> element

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
               'screen-episodes', 'screen-search', 'screen-settings', 'screen-player'];
var activeScreen = 'screen-splash';
var focusedEl = null;

function showScreen(id) {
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
    if (!list[i].classList.contains('back-btn')) return list[i];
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
  }
}
function ensureVisible(el) {
  var c = el.parentElement;
  while (c && c !== document.body) {
    if (c.scrollHeight > c.clientHeight + 4 || c.scrollWidth > c.clientWidth + 4) break;
    c = c.parentElement;
  }
  try { el.scrollIntoView(false); } catch (e) {}
  if (!c || c === document.body) return;
  var er = el.getBoundingClientRect(), cr = c.getBoundingClientRect();
  if (er.top < cr.top) c.scrollTop -= (cr.top - er.top) + 20;
  else if (er.bottom > cr.bottom) c.scrollTop += (er.bottom - cr.bottom) + 20;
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
  $('home-expiry').textContent = 'الاشتراك حتى: ' + fmtExpiry(session.exp);
  showScreen('screen-home');
  loadCatalog();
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
function renderServerPresets() {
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
  var html = '';
  for (i = 0; i < presets.length; i++) {
    html += '<div class="cat-chip focusable" data-server="' + esc(presets[i].url) + '">' +
      esc(presets[i].label) + '</div>';
  }
  var box = $('server-presets');
  box.innerHTML = html;
  var chips = box.querySelectorAll('.cat-chip');
  for (i = 0; i < chips.length; i++) chips[i].addEventListener('click', onPresetClick);
}
function onPresetClick() {
  $('add-server').value = this.getAttribute('data-server');
}
function openAddAccount() {
  $('add-error').textContent = '';
  if (!$('add-server').value) $('add-server').value = DEFAULT_SERVER;
  renderServerPresets();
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
  if (cache.loaded || cache.loading) return;
  cache.loading = true;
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

/* ---------------- browse (live / movies / series) ---------------- */
function openBrowse(kind) {
  browse.kind = kind; browse.catId = 'all';
  $('browse-title').textContent = kind === 'live' ? 'مباشر' : (kind === 'movies' ? 'أفلام' : 'مسلسلات');
  screenStack = ['screen-home'];
  showScreen('screen-browse');
  renderBrowse();
}
function browseData() {
  if (browse.kind === 'live') return { cats: cache.liveCats, items: cache.live };
  if (browse.kind === 'movies') return { cats: cache.vodCats, items: cache.vod };
  return { cats: cache.serCats, items: cache.series };
}
function renderBrowse() {
  var data = browseData();
  var catsEl = $('browse-cats');
  var gridEl = $('browse-grid');
  if (!cache.loaded) {
    $('browse-status').textContent = 'جاري تحميل القوائم…';
    catsEl.innerHTML = ''; gridEl.innerHTML = '<div class="grid-msg">جاري التحميل…</div>';
    return;
  }
  $('browse-status').textContent = '';
  var html = '<div class="cat-chip focusable' + (browse.catId === 'all' ? ' selected' : '') + '" data-cat="all">الكل</div>';
  for (var i = 0; i < data.cats.length; i++) {
    var c = data.cats[i];
    html += '<div class="cat-chip focusable' + (String(browse.catId) === String(c.category_id) ? ' selected' : '') +
      '" data-cat="' + esc(c.category_id) + '">' + esc(c.category_name) + '</div>';
  }
  catsEl.innerHTML = html;
  var chips = catsEl.querySelectorAll('.cat-chip');
  for (var j = 0; j < chips.length; j++) {
    chips[j].addEventListener('click', onChipClick);
  }
  var items = data.items.filter(function (it) {
    return browse.catId === 'all' || String(it.category_id) === String(browse.catId);
  });
  renderTiles(gridEl, items, browse.kind);
  var keep = lastFocus['screen-browse'];
  setFocus((keep && keep.parentElement) ? keep : firstContentFocusable('screen-browse'));
}
function onChipClick() {
  browse.catId = this.getAttribute('data-cat');
  renderBrowse();
}
function tileHtml(it, kind) {
  var isSeries = kind === 'series';
  var img = isSeries ? it.cover : it.stream_icon;
  var poster = kind !== 'live';
  var badge = kind === 'live' ? '' : '<div class="type-badge">' + (isSeries ? 'مسلسل' : 'فيلم') + '</div>';
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') + '" data-kind="' + kind +
    '" data-id="' + esc(isSeries ? it.series_id : it.stream_id) + '">' + badge +
    (img ? '<img src="' + esc(img) + '" alt="">' : '') +
    '<div class="tname">' + esc(it.name) + '</div></div>';
}
function renderTiles(container, items, kind) {
  if (!items.length) {
    container.innerHTML = '<div class="grid-msg">لا توجد عناصر هنا</div>';
    return;
  }
  var html = '';
  for (var i = 0; i < items.length; i++) html += tileHtml(items[i], kind);
  container.innerHTML = html;
  var tiles = container.querySelectorAll('.tile');
  for (var j = 0; j < tiles.length; j++) tiles[j].addEventListener('click', onTileClick);
}
function findItem(kind, id) {
  var arr = kind === 'live' ? cache.live : (kind === 'movies' ? cache.vod : cache.series);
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
  var it = findItem(kind, id);
  if (!it) return;
  if (kind === 'live') {
    playMedia({ title: it.name, url: liveUrl(it.stream_id), type: 'hls' });
  } else if (kind === 'movies') {
    playMedia({ title: it.name, url: movieUrl(it.stream_id, it.container_extension), type: 'mp4' });
  } else {
    openEpisodes(it);
  }
}

/* ---------------- episodes ---------------- */
function openEpisodes(series) {
  currentSeries = series;
  $('ep-title').textContent = series.name;
  $('ep-status').textContent = 'جاري تحميل الحلقات…';
  $('ep-list').innerHTML = '';
  screenStack = ['screen-home', 'screen-browse'];
  showScreen('screen-episodes');
  api(actionUrl('get_series_info', '&series_id=' + encodeURIComponent(series.series_id)))
    .then(function (res) {
      $('ep-status').textContent = '';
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
    }, function () {
      $('ep-status').textContent = '';
      $('ep-list').innerHTML = '<div class="grid-msg">تعذر تحميل الحلقات — تحقق من الاتصال</div>';
    });
}
function onEpisodeClick() {
  playMedia({
    title: this.getAttribute('data-title'),
    url: seriesUrl(this.getAttribute('data-epid'), this.getAttribute('data-ext')),
    type: 'mp4'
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
  if (!cache.loaded) { grid.innerHTML = '<div class="grid-msg">جاري تحميل القوائم…</div>'; return; }
  if (!q) { grid.innerHTML = '<div class="grid-msg">اكتب كلمة للبحث في القنوات والأفلام والمسلسلات</div>'; return; }
  var out = [];
  var i, it;
  for (i = 0; i < cache.live.length; i++) { it = cache.live[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'live' }); }
  for (i = 0; i < cache.vod.length; i++) { it = cache.vod[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'movies' }); }
  for (i = 0; i < cache.series.length; i++) { it = cache.series[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'series' }); }
  if (!out.length) { grid.innerHTML = '<div class="grid-msg">لا توجد نتائج مطابقة</div>'; return; }
  var html = '';
  for (i = 0; i < out.length; i++) html += tileHtml(out[i].it, out[i].kind);
  grid.innerHTML = html;
  var tiles = grid.querySelectorAll('.tile');
  for (i = 0; i < tiles.length; i++) tiles[i].addEventListener('click', onTileClick);
}

/* ---------------- settings ---------------- */
function openSettings() {
  $('set-account').textContent = session.name || '—';
  $('set-user').textContent = session.username;
  $('set-expiry').textContent = fmtExpiry(session.exp);
  $('set-server').textContent = session.server;
  screenStack = ['screen-home'];
  showScreen('screen-settings');
}
function doLogout() {
  session = null;
  cache = { loaded: false, loading: false, liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [] };
  clearSaved();
  openAccounts();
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
  else if (nav === 'search') openSearch();
  else if (nav === 'settings') openSettings();
}

/* ---------------- back ---------------- */
function goBack() {
  if (activeScreen === 'screen-player') { exitPlayer(); return; }
  if (activeScreen === 'screen-add-account') { openAccounts(); return; }
  if (activeScreen === 'screen-episodes') { showScreen('screen-browse'); return; }
  if (activeScreen === 'screen-browse' || activeScreen === 'screen-search' ||
      activeScreen === 'screen-settings') { showScreen('screen-home'); return; }
  /* home -> accounts list (switch account; the session itself is kept
     unless another account is chosen or logout is pressed there) */
  if (activeScreen === 'screen-home') { openAccounts(); return; }
  /* accounts / splash: root — nothing (webOS exits the app itself if it wants to) */
}

/* ---------------- keyboard ----------------
   CAPTURE phase on window: webOS reserves the Back key at platform level
   (and the <video> pipeline can swallow keys in the player), so a
   bubble-phase document listener may never see 461. Intercept first,
   before any element or typing state can consume the event. */
window.addEventListener('keydown', function (ev) {
  var code = ev.keyCode || ev.which;
  var ae = document.activeElement;
  var typing = ae && ae.tagName === 'INPUT' && activeScreen !== 'screen-player';
  if (code === 461 || code === 10009) {
    ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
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
  switch (code) {
    case 37: ev.preventDefault(); moveFocus('left'); break;
    case 39: ev.preventDefault(); moveFocus('right'); break;
    case 38: ev.preventDefault(); moveFocus('up'); break;
    case 40: ev.preventDefault(); moveFocus('down'); break;
    case 13:
      ev.preventDefault();
      activate(focusedEl);
      break;
    case 27: /* Escape on desktop = Back */
      if (activeScreen === 'screen-player' || activeScreen !== 'screen-accounts') { ev.preventDefault(); goBack(); }
      break;
  }
}, true);

/* pointer parity (magic remote): moving/clicking an item focuses it;
   the item's own click listener performs the action. */
document.addEventListener('click', function (ev) {
  var el = ev.target;
  while (el && el !== document.body) {
    if (el.classList && (el.classList.contains('focusable') || el.classList.contains('home-tile') ||
        el.classList.contains('cat-chip') || el.classList.contains('tile') || el.classList.contains('ep-row'))) {
      setFocus(el);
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

  var homeTiles = document.querySelectorAll('.home-tile');
  for (var i = 0; i < homeTiles.length; i++) homeTiles[i].addEventListener('click', onHomeTileClick);
  $('add-account-btn').addEventListener('click', function () { openAddAccount(); });
  $('add-save-btn').addEventListener('click', function () { doSaveAccount(); });
  $('toggle-pass').addEventListener('click', function () {
    var p = $('add-pass');
    var show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    $('toggle-pass').textContent = show ? '🙈' : '👁';
  });
  $('logout-btn').addEventListener('click', function () { doLogout(); });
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
