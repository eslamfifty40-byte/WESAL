/* Wesal TV — original webOS app (vanilla JS, ES6/Promise style for Chromium 53+).
   Talks to the owner's Xtream gateway: player_api.php JSON + /live /movie /series URLs. */
(function () {
'use strict';

/* v1.3.3 (addendum #10): our gateway answers at the short
   Cloudflare Worker URL; the long Supabase URL is the SAME gateway
   and stays recognized (name lock, fast path) and is silently
   migrated to the short one on load */
var DEFAULT_SERVER = 'https://wesal-tv.pages.dev';
var GATEWAY_URL_OLD = 'https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1/xtream';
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
/* v1.3.5: THIRTY UI languages. RTL_LANGS render right-to-left; every
   other language is LTR. Category names are display-translated only
   for ar/en (localizeCatName); all other languages show server names. */
var LANG_CODES = ['ar', 'en', 'fr', 'it', 'hi', 'es', 'de', 'tr', 'ru', 'pt', 'ur',
  'zh', 'ja', 'ko', 'id', 'vi', 'th', 'pl', 'nl', 'sv', 'uk', 'el', 'ro', 'hu',
  'cs', 'da', 'fi', 'he', 'fa', 'bn'];
var RTL_LANGS = { ar: 1, ur: 1, he: 1, fa: 1 };
/* home-clock locale per UI language (best effort; updateClock falls
   back to a plain HH:MM rendering when a locale is unavailable) */
var LANG_LOCALES = { ar: 'ar-EG', en: 'en-GB', fr: 'fr-FR', it: 'it-IT', hi: 'hi-IN',
  es: 'es-ES', de: 'de-DE', tr: 'tr-TR', ru: 'ru-RU', pt: 'pt-PT', ur: 'ur-PK',
  zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR', id: 'id-ID', vi: 'vi-VN', th: 'th-TH',
  pl: 'pl-PL', nl: 'nl-NL', sv: 'sv-SE', uk: 'uk-UA', el: 'el-GR', ro: 'ro-RO',
  hu: 'hu-HU', cs: 'cs-CZ', da: 'da-DK', fi: 'fi-FI', he: 'he-IL', fa: 'fa-IR', bn: 'bn-BD' };
try {
  var savedLang = localStorage.getItem(LANG_KEY);
  if (savedLang && LANG_CODES.indexOf(savedLang) >= 0) lang = savedLang;
} catch (e) {}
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
  side_search_in: 'بحث في ', side_favs: 'المفضلة', side_history: 'المشاهدة الأخيرة',
  side_latest: 'الأحدث', side_all: 'الكل',
  no_items: 'لا توجد عناصر', no_items_here: 'لا توجد عناصر هنا',
  load_error: 'تعذر تحميل القوائم — تحقق من الاتصال', retry: 'إعادة المحاولة',
  type_movie: 'فيلم', type_series: 'مسلسل', type_episode: 'حلقة',
  episodes: 'الحلقات', episode_n: 'الحلقة ', no_episodes: 'لا توجد حلقات متاحة',
  season: 'الموسم ', ep_count_suffix: ' حلقة',
  eps_loading: 'جاري تحميل الحلقات…', eps_error: 'تعذر تحميل الحلقات — تحقق من الاتصال',
  search_ph: 'اكتب اسم قناة أو فيلم أو مسلسل…',
  search_here: 'ابحث هنا…',
  search_prompt: 'اكتب كلمة للبحث في القنوات والأفلام والمسلسلات',
  search_loading: 'جاري تحميل القوائم…', search_partial: 'البحث شغال في الأقسام المحمّلة بس — افتح «الكل» عشان يتحمّل الباقي', no_results: 'لا توجد نتائج مطابقة',
  no_saved_yet: 'لا توجد حسابات محفوظة بعد',
  exit_q: 'إغلاق التطبيق؟', yes: 'نعم', no: 'لا', confirm: 'تأكيد',
  player_hint: 'رجوع للخروج من المشغل',
  play_error: 'تعذر تشغيل هذا المحتوى — اضغط رجوع وحاول مرة أخرى',
  audio_only: 'قناة صوتية — الصوت يعمل بدون صورة',
  live: 'مباشر', play: 'تشغيل', pause: 'إيقاف',
  volume: 'الصوت', brightness: 'الإضاءة', reset: 'إعادة',
  resumed_from: 'تم الاستكمال من ',
  mini_shrink: 'تصغير', mini_grow: 'تكبير', mini_close: 'إغلاق',
  set_general: 'عامة', set_player: 'المشغّل', set_playlist: 'القوائم', set_account: 'الحساب',
  language: 'اللغة', lang_value: 'العربية',
  orient_label: 'اتجاه الشاشة', orient_auto: 'تلقائي', orient_landscape: 'أفقي', orient_portrait: 'رأسي',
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
  logout: 'تسجيل الخروج', expiry_label: 'انتهاء الاشتراك', account_label: 'الحساب',
  version: 'الإصدار',
  greet_morning: 'صباح الخير',
  greet_evening: 'مساء الخير',
  reload: 'تحديث',
  continue_colon: 'أكمل المشاهدة: ',
  contact_whatsapp: 'للتواصل واتساب',
  expiry_date_colon: 'تاريخ الانتهاء: ',
  side_recent: 'أضيف مؤخرًا',
  sort_default: 'افتراضي',
  sort_az: 'A-Z',
  pick_section: 'اختر القسم',
  scan_download: 'امسح الرمز لتحميل التطبيق',
  watch_now: 'شاهد الآن',
  start_over: 'ابدأ من البداية'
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
  side_search_in: 'Search in ', side_favs: 'Favorites', side_history: 'Recently watched',
  side_latest: 'Latest', side_all: 'All',
  no_items: 'No items', no_items_here: 'Nothing here',
  load_error: 'Could not load the lists — check your connection', retry: 'Retry',
  type_movie: 'Movie', type_series: 'Series', type_episode: 'Episode',
  episodes: 'Episodes', episode_n: 'Episode ', no_episodes: 'No episodes available',
  season: 'Season ', ep_count_suffix: ' episodes',
  eps_loading: 'Loading episodes…', eps_error: 'Could not load episodes — check your connection',
  search_ph: 'Type a channel, movie or series name…',
  search_here: 'Search here…',
  search_prompt: 'Type to search channels, movies and series',
  search_loading: 'Loading lists…', search_partial: 'Searching loaded sections only — open “All” to load the rest', no_results: 'No matching results',
  no_saved_yet: 'No saved accounts yet',
  exit_q: 'Close the app?', yes: 'Yes', no: 'No', confirm: 'Confirm',
  player_hint: 'Back to exit the player',
  play_error: 'Could not play this content — press Back and try again',
  audio_only: 'Audio channel — sound without picture',
  live: 'LIVE', play: 'Play', pause: 'Pause',
  volume: 'Volume', brightness: 'Brightness', reset: 'Reset',
  resumed_from: 'Resumed from ',
  mini_shrink: 'Shrink', mini_grow: 'Enlarge', mini_close: 'Close',
  set_general: 'General', set_player: 'Player', set_playlist: 'Playlist', set_account: 'Account',
  language: 'Language', lang_value: 'English',
  orient_label: 'Screen orientation', orient_auto: 'Auto', orient_landscape: 'Landscape', orient_portrait: 'Portrait',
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
  logout: 'Sign out', expiry_label: 'Subscription expiry', account_label: 'Account',
  version: 'Version',
  greet_morning: 'Good morning',
  greet_evening: 'Good evening',
  reload: 'Reload',
  continue_colon: 'Continue: ',
  contact_whatsapp: 'WhatsApp contact',
  expiry_date_colon: 'Expiry date: ',
  side_recent: 'Recently added',
  sort_default: 'Default',
  sort_az: 'A-Z',
  pick_section: 'Choose a section',
  scan_download: 'Scan to download the app',
  watch_now: 'Watch now',
  start_over: 'Start over'
},
fr: {
  loading: 'Chargement…', verifying: 'Vérification de l’abonnement…', checking: 'Vérification…',
  accounts_sub: 'Choisissez un compte pour vous connecter, ou ajoutez-en un',
  add_account: '+ Ajouter un compte', no_accounts: 'Aucun compte enregistré — ajoutez votre premier compte avec le bouton ci-dessous',
  qr_caption: 'Scannez pour télécharger l’application', add_account_title: 'Ajouter un compte',
  edit_account_title: 'Modifier les identifiants', acc_name: 'Nom du compte', server: 'Serveur',
  username: 'Nom d’utilisateur', password: 'Mot de passe', name_ph: 'Ex. : Xtream',
  show: 'Afficher', hide: 'Masquer', save_enter: 'Enregistrer et se connecter', save: 'Enregistrer',
  fill_all: 'Veuillez remplir tous les champs',
  name_lock_error: 'Le nom du compte doit être exactement « Wesal TV » pour ouvrir notre serveur',
  net_error: 'Impossible de joindre le serveur — vérifiez votre connexion et réessayez',
  auth_error: 'Identifiants incorrects ou abonnement expiré',
  net_error_short: 'Impossible de joindre le serveur — vérifiez votre connexion',
  del: 'Supprimer', back: '‹ Retour',
  home_live: 'Direct', home_movies: 'Films', home_series: 'Séries', home_sport: 'Sport',
  search: 'Recherche', accounts: 'Comptes', settings: 'Réglages',
  account_colon: 'Compte : ', expires_colon: 'Expire : ',
  lifetime: 'Abonnement à vie', lifetime_short: 'À vie',
  side_search_in: 'Rechercher dans ', side_favs: 'Favoris', side_history: 'Récemment regardé',
  side_latest: 'Récents', side_all: 'Tout',
  no_items: 'Aucun élément', no_items_here: 'Rien ici',
  load_error: 'Impossible de charger les listes — vérifiez la connexion', retry: 'Réessayer',
  type_movie: 'Film', type_series: 'Série', type_episode: 'Épisode',
  episodes: 'Épisodes', episode_n: 'Épisode ', no_episodes: 'Aucun épisode disponible',
  season: 'Saison ', ep_count_suffix: ' épisodes',
  eps_loading: 'Chargement des épisodes…', eps_error: 'Impossible de charger les épisodes — vérifiez la connexion',
  search_ph: 'Tapez le nom d’une chaîne, d’un film ou d’une série…',
  search_here: 'Rechercher ici…',
  orient_label: 'Orientation de l’écran', orient_auto: 'Auto', orient_landscape: 'Paysage', orient_portrait: 'Portrait',
  search_prompt: 'Tapez un mot pour rechercher parmi les chaînes, films et séries',
  search_loading: 'Chargement des listes…', search_partial: 'Recherche dans les sections déjà chargées — ouvrez « Tout » pour charger le reste',
  no_results: 'Aucun résultat', no_saved_yet: 'Aucun compte enregistré pour le moment',
  exit_q: 'Voulez-vous quitter Wesal TV ?', yes: 'Oui', no: 'Non', confirm: 'Confirmer',
  player_hint: 'Retour pour quitter le lecteur',
  play_error: 'Impossible de lire ce contenu — appuyez sur Retour et réessayez',
  audio_only: 'Chaîne audio — le son sans l’image',
  live: 'DIRECT', play: 'Lecture', pause: 'Pause',
  volume: 'Volume', brightness: 'Luminosité', reset: 'Réinit.',
  resumed_from: 'Reprise à ',
  mini_shrink: 'Réduire', mini_grow: 'Agrandir', mini_close: 'Fermer',
  set_general: 'Général', set_player: 'Lecteur', set_playlist: 'Listes', set_account: 'Compte',
  language: 'Langue', lang_value: 'Français',
  sections_visibility: 'Afficher / masquer les sections de l’accueil',
  vis_on: 'Affichée', vis_off: 'Masquée', on: 'Activé', off: 'Désactivé',
  skip_interval: 'Intervalle d’avance / retour', seconds_word: 'secondes',
  resume_watch: 'Reprendre la lecture', history_enable: 'Historique de visionnage',
  clear_history: 'Effacer l’historique', clear_favs: 'Effacer les favoris', reset_app: 'Réinitialiser l’application',
  confirm_clear_history: 'Effacer tout l’historique de visionnage ?',
  confirm_clear_favs: 'Retirer tous les éléments des favoris ?',
  confirm_reset: 'Réinitialiser l’application ? Tous les comptes et données enregistrés sur cet appareil seront supprimés',
  done: 'Terminé', show_data: 'Afficher les données', hide_data: 'Masquer les données', saved_note: 'Enregistré',
  edit_creds: 'Modifier le nom d’utilisateur et le mot de passe', exit_app: 'Quitter l’application',
  logout: 'Se déconnecter', expiry_label: 'Fin de l’abonnement', account_label: 'Compte',
  version: 'Version',
  greet_morning: 'Bonjour',
  greet_evening: 'Bonsoir',
  reload: 'Recharger',
  continue_colon: 'Continuer : ',
  contact_whatsapp: 'Contact WhatsApp',
  expiry_date_colon: 'Date d\'expiration : ',
  side_recent: 'Ajoutés récemment',
  sort_default: 'Par défaut',
  sort_az: 'A-Z',
  pick_section: 'Choisir une section',
  scan_download: 'Scannez pour télécharger l\'app',
  watch_now: 'Regarder',
  start_over: 'Recommencer'
},
it: {
  loading: 'Caricamento…', verifying: 'Verifica dell’abbonamento…', checking: 'Verifica…',
  accounts_sub: 'Scegli un account per accedere, oppure aggiungine uno nuovo',
  add_account: '+ Aggiungi account', no_accounts: 'Nessun account salvato — aggiungi il primo con il pulsante qui sotto',
  qr_caption: 'Scansiona per scaricare l’app', add_account_title: 'Aggiungi un account',
  edit_account_title: 'Modifica le credenziali', acc_name: 'Nome account', server: 'Server',
  username: 'Nome utente', password: 'Password', name_ph: 'Es.: Xtream',
  show: 'Mostra', hide: 'Nascondi', save_enter: 'Salva e accedi', save: 'Salva',
  fill_all: 'Compila tutti i campi',
  name_lock_error: 'Il nome account deve essere esattamente «Wesal TV» per aprire il nostro server',
  net_error: 'Impossibile raggiungere il server — controlla la connessione e riprova',
  auth_error: 'Credenziali errate o abbonamento scaduto',
  net_error_short: 'Impossibile raggiungere il server — controlla la connessione',
  del: 'Elimina', back: '‹ Indietro',
  home_live: 'Diretta', home_movies: 'Film', home_series: 'Serie TV', home_sport: 'Sport',
  search: 'Cerca', accounts: 'Account', settings: 'Impostazioni',
  account_colon: 'Account: ', expires_colon: 'Scade: ',
  lifetime: 'Abbonamento a vita', lifetime_short: 'A vita',
  side_search_in: 'Cerca in ', side_favs: 'Preferiti', side_history: 'Visti di recente',
  side_latest: 'Recenti', side_all: 'Tutto',
  no_items: 'Nessun elemento', no_items_here: 'Niente qui',
  load_error: 'Impossibile caricare gli elenchi — controlla la connessione', retry: 'Riprova',
  type_movie: 'Film', type_series: 'Serie', type_episode: 'Episodio',
  episodes: 'Episodi', episode_n: 'Episodio ', no_episodes: 'Nessun episodio disponibile',
  season: 'Stagione ', ep_count_suffix: ' episodi',
  eps_loading: 'Caricamento episodi…', eps_error: 'Impossibile caricare gli episodi — controlla la connessione',
  search_ph: 'Scrivi il nome di un canale, film o serie…',
  search_here: 'Cerca qui…',
  orient_label: 'Orientamento schermo', orient_auto: 'Auto', orient_landscape: 'Orizzontale', orient_portrait: 'Verticale',
  search_prompt: 'Scrivi una parola per cercare tra canali, film e serie',
  search_loading: 'Caricamento elenchi…', search_partial: 'Ricerca solo nelle sezioni già caricate — apri «Tutto» per caricare il resto',
  no_results: 'Nessun risultato', no_saved_yet: 'Nessun account salvato',
  exit_q: 'Vuoi uscire da Wesal TV?', yes: 'Sì', no: 'No', confirm: 'Conferma',
  player_hint: 'Indietro per uscire dal lettore',
  play_error: 'Impossibile riprodurre questo contenuto — premi Indietro e riprova',
  audio_only: 'Canale audio — solo suono, senza immagine',
  live: 'DIRETTA', play: 'Play', pause: 'Pausa',
  volume: 'Volume', brightness: 'Luminosità', reset: 'Reimposta',
  resumed_from: 'Ripreso da ',
  mini_shrink: 'Riduci', mini_grow: 'Ingrandisci', mini_close: 'Chiudi',
  set_general: 'Generale', set_player: 'Lettore', set_playlist: 'Playlist', set_account: 'Account',
  language: 'Lingua', lang_value: 'Italiano',
  sections_visibility: 'Mostra / nascondi le sezioni della home',
  vis_on: 'Visibile', vis_off: 'Nascosta', on: 'Attivo', off: 'Disattivo',
  skip_interval: 'Intervallo avanti / indietro', seconds_word: 'secondi',
  resume_watch: 'Riprendi la visione', history_enable: 'Cronologia di visione',
  clear_history: 'Cancella cronologia', clear_favs: 'Cancella preferiti', reset_app: 'Reimposta l’app',
  confirm_clear_history: 'Cancellare tutta la cronologia di visione?',
  confirm_clear_favs: 'Rimuovere tutto dai preferiti?',
  confirm_reset: 'Reimpostare l’app? Tutti gli account e i dati salvati su questo dispositivo verranno eliminati',
  done: 'Fatto', show_data: 'Mostra i dati', hide_data: 'Nascondi i dati', saved_note: 'Salvato',
  edit_creds: 'Modifica nome utente e password', exit_app: 'Esci dall’app',
  logout: 'Disconnetti', expiry_label: 'Scadenza abbonamento', account_label: 'Account',
  version: 'Versione',
  greet_morning: 'Buongiorno',
  greet_evening: 'Buonasera',
  reload: 'Ricarica',
  continue_colon: 'Continua: ',
  contact_whatsapp: 'Contatto WhatsApp',
  expiry_date_colon: 'Scadenza: ',
  side_recent: 'Aggiunti di recente',
  sort_default: 'Predefinito',
  sort_az: 'A-Z',
  pick_section: 'Scegli una sezione',
  scan_download: 'Scansiona per scaricare l\'app',
  watch_now: 'Guarda ora',
  start_over: 'Ricomincia'
},
hi: {
  loading: 'लोड हो रहा है…', verifying: 'सदस्यता जाँच हो रही है…', checking: 'जाँच हो रही है…',
  accounts_sub: 'साइन इन करने के लिए अकाउंट चुनें, या नया जोड़ें',
  add_account: '+ अकाउंट जोड़ें', no_accounts: 'कोई सेव अकाउंट नहीं — नीचे वाले बटन से अपना पहला अकाउंट जोड़ें',
  qr_caption: 'ऐप डाउनलोड करने के लिए स्कैन करें', add_account_title: 'नया अकाउंट जोड़ें',
  edit_account_title: 'साइन-इन जानकारी बदलें', acc_name: 'अकाउंट का नाम', server: 'सर्वर',
  username: 'यूज़रनेम', password: 'पासवर्ड', name_ph: 'जैसे: Xtream',
  show: 'दिखाएँ', hide: 'छिपाएँ', save_enter: 'सेव करें और साइन इन करें', save: 'सेव करें',
  fill_all: 'कृपया सभी फ़ील्ड भरें',
  name_lock_error: 'हमारे सर्वर के लिए अकाउंट का नाम बिल्कुल "Wesal TV" होना चाहिए',
  net_error: 'सर्वर से कनेक्ट नहीं हो सका — इंटरनेट जाँचें और फिर कोशिश करें',
  auth_error: 'साइन-इन जानकारी ग़लत है या सदस्यता ख़त्म हो गई है',
  net_error_short: 'सर्वर से कनेक्ट नहीं हो सका — इंटरनेट जाँचें',
  del: 'हटाएँ', back: '‹ वापस',
  home_live: 'लाइव', home_movies: 'फ़िल्में', home_series: 'सीरीज़', home_sport: 'खेल',
  search: 'खोजें', accounts: 'अकाउंट', settings: 'सेटिंग्स',
  account_colon: 'अकाउंट: ', expires_colon: 'समाप्ति: ',
  lifetime: 'लाइफ़टाइम सदस्यता', lifetime_short: 'लाइफ़टाइम',
  side_search_in: 'यहाँ खोजें: ', side_favs: 'पसंदीदा', side_history: 'हाल ही में देखा',
  side_latest: 'नवीनतम', side_all: 'सभी',
  no_items: 'कोई आइटम नहीं', no_items_here: 'यहाँ कुछ नहीं है',
  load_error: 'सूचियाँ लोड नहीं हो सकीं — कनेक्शन जाँचें', retry: 'फिर कोशिश करें',
  type_movie: 'फ़िल्म', type_series: 'सीरीज़', type_episode: 'एपिसोड',
  episodes: 'एपिसोड', episode_n: 'एपिसोड ', no_episodes: 'कोई एपिसोड उपलब्ध नहीं',
  season: 'सीज़न ', ep_count_suffix: ' एपिसोड',
  eps_loading: 'एपिसोड लोड हो रहे हैं…', eps_error: 'एपिसोड लोड नहीं हो सके — कनेक्शन जाँचें',
  search_ph: 'चैनल, फ़िल्म या सीरीज़ का नाम लिखें…',
  search_here: 'यहाँ खोजें…',
  orient_label: 'स्क्रीन ओरिएंटेशन', orient_auto: 'ऑटो', orient_landscape: 'लैंडस्केप', orient_portrait: 'पोर्ट्रेट',
  search_prompt: 'चैनल, फ़िल्में और सीरीज़ खोजने के लिए लिखें',
  search_loading: 'सूचियाँ लोड हो रही हैं…', search_partial: 'सिर्फ़ लोड हुए हिस्सों में खोज हो रही है — बाक़ी के लिए "सभी" खोलें', no_results: 'कोई मेल खाता परिणाम नहीं',
  no_saved_yet: 'अभी कोई अकाउंट सेव नहीं है',
  exit_q: 'क्या आप Wesal TV से बाहर निकलना चाहते हैं?', yes: 'हाँ', no: 'नहीं', confirm: 'पुष्टि करें',
  player_hint: 'प्लेयर से निकलने के लिए वापस दबाएँ',
  play_error: 'यह कंटेंट चल नहीं सका — वापस दबाकर फिर कोशिश करें',
  audio_only: 'ऑडियो चैनल — बिना तस्वीर के आवाज़',
  live: 'लाइव', play: 'चलाएँ', pause: 'रोकें',
  volume: 'आवाज़', brightness: 'रोशनी', reset: 'रीसेट',
  resumed_from: 'यहाँ से जारी: ',
  mini_shrink: 'छोटा करें', mini_grow: 'बड़ा करें', mini_close: 'बंद करें',
  set_general: 'सामान्य', set_player: 'प्लेयर', set_playlist: 'प्लेलिस्ट', set_account: 'अकाउंट',
  language: 'भाषा', lang_value: 'हिन्दी',
  sections_visibility: 'होम सेक्शन दिखाएँ / छिपाएँ', vis_on: 'दिख रहा है', vis_off: 'छिपा है',
  on: 'चालू', off: 'बंद', skip_interval: 'आगे/पीछे का अंतर', seconds_word: 'सेकंड',
  resume_watch: 'प्लेबैक जारी रखें', history_enable: 'देखने का इतिहास',
  clear_history: 'इतिहास साफ़ करें', clear_favs: 'पसंदीदा साफ़ करें', reset_app: 'ऐप रीसेट करें',
  confirm_clear_history: 'पूरा देखने का इतिहास साफ़ करें?',
  confirm_clear_favs: 'पसंदीदा से सब कुछ हटाएँ?',
  confirm_reset: 'ऐप रीसेट करें? इस डिवाइस के सभी सेव अकाउंट और डेटा हट जाएँगे',
  done: 'हो गया', show_data: 'जानकारी दिखाएँ', hide_data: 'जानकारी छिपाएँ', saved_note: 'सेव हो गया',
  edit_creds: 'यूज़रनेम और पासवर्ड बदलें', exit_app: 'ऐप से बाहर निकलें',
  logout: 'साइन आउट', expiry_label: 'सदस्यता समाप्ति', account_label: 'अकाउंट',
  version: 'संस्करण',
  greet_morning: 'सुप्रभात',
  greet_evening: 'शुभ संध्या',
  reload: 'रीलोड',
  continue_colon: 'जारी रखें: ',
  contact_whatsapp: 'WhatsApp संपर्क',
  expiry_date_colon: 'समाप्ति तिथि: ',
  side_recent: 'हाल ही में जोड़े गए',
  sort_default: 'डिफ़ॉल्ट',
  sort_az: 'A-Z',
  pick_section: 'अनुभाग चुनें',
  scan_download: 'ऐप डाउनलोड करने के लिए स्कैन करें',
  watch_now: 'अभी देखें',
  start_over: 'शुरू से देखें'
},
es: {
  loading: 'Cargando…', verifying: 'Verificando la suscripción…', checking: 'Comprobando…',
  accounts_sub: 'Elige una cuenta para iniciar sesión o añade una nueva',
  add_account: '+ Añadir cuenta', no_accounts: 'No hay cuentas guardadas — añade tu primera cuenta con el botón de abajo',
  qr_caption: 'Escanea para descargar la app', add_account_title: 'Añadir una cuenta nueva',
  edit_account_title: 'Editar datos de acceso', acc_name: 'Nombre de la cuenta', server: 'Servidor',
  username: 'Usuario', password: 'Contraseña', name_ph: 'Ej.: Xtream',
  show: 'Mostrar', hide: 'Ocultar', save_enter: 'Guardar e iniciar sesión', save: 'Guardar',
  fill_all: 'Completa todos los campos',
  name_lock_error: 'El nombre de la cuenta debe ser exactamente «Wesal TV» para abrir nuestro servidor',
  net_error: 'No se pudo contactar con el servidor — comprueba tu conexión e inténtalo de nuevo',
  auth_error: 'Datos de acceso incorrectos o suscripción caducada',
  net_error_short: 'No se pudo contactar con el servidor — comprueba tu conexión',
  del: 'Eliminar', back: '‹ Atrás',
  home_live: 'En directo', home_movies: 'Películas', home_series: 'Series', home_sport: 'Deportes',
  search: 'Buscar', accounts: 'Cuentas', settings: 'Ajustes',
  account_colon: 'Cuenta: ', expires_colon: 'Caduca: ',
  lifetime: 'Suscripción de por vida', lifetime_short: 'De por vida',
  side_search_in: 'Buscar en ', side_favs: 'Favoritos', side_history: 'Visto recientemente',
  side_latest: 'Lo último', side_all: 'Todo',
  no_items: 'Sin elementos', no_items_here: 'No hay nada aquí',
  load_error: 'No se pudieron cargar las listas — comprueba la conexión', retry: 'Reintentar',
  type_movie: 'Película', type_series: 'Serie', type_episode: 'Episodio',
  episodes: 'Episodios', episode_n: 'Episodio ', no_episodes: 'No hay episodios disponibles',
  season: 'Temporada ', ep_count_suffix: ' episodios',
  eps_loading: 'Cargando episodios…', eps_error: 'No se pudieron cargar los episodios — comprueba la conexión',
  search_ph: 'Escribe el nombre de un canal, película o serie…',
  search_here: 'Buscar aquí…',
  orient_label: 'Orientación de pantalla', orient_auto: 'Automática', orient_landscape: 'Horizontal', orient_portrait: 'Vertical',
  search_prompt: 'Escribe una palabra para buscar entre canales, películas y series',
  search_loading: 'Cargando listas…', search_partial: 'La búsqueda solo cubre las secciones cargadas — abre «Todo» para cargar el resto', no_results: 'Sin resultados',
  no_saved_yet: 'Aún no hay cuentas guardadas',
  exit_q: '¿Quieres salir de Wesal TV?', yes: 'Sí', no: 'No', confirm: 'Confirmar',
  player_hint: 'Atrás para salir del reproductor',
  play_error: 'No se pudo reproducir este contenido — pulsa Atrás e inténtalo de nuevo',
  audio_only: 'Canal de audio — sonido sin imagen',
  live: 'EN DIRECTO', play: 'Reproducir', pause: 'Pausa',
  volume: 'Volumen', brightness: 'Brillo', reset: 'Restablecer',
  resumed_from: 'Continuado desde ',
  mini_shrink: 'Reducir', mini_grow: 'Ampliar', mini_close: 'Cerrar',
  set_general: 'General', set_player: 'Reproductor', set_playlist: 'Listas', set_account: 'Cuenta',
  language: 'Idioma', lang_value: 'Español',
  sections_visibility: 'Mostrar / ocultar secciones de inicio',
  vis_on: 'Visible', vis_off: 'Oculta', on: 'Activado', off: 'Desactivado',
  skip_interval: 'Intervalo de avance / retroceso', seconds_word: 'segundos',
  resume_watch: 'Continuar viendo', history_enable: 'Historial de visualización',
  clear_history: 'Borrar el historial', clear_favs: 'Borrar favoritos', reset_app: 'Restablecer la app',
  confirm_clear_history: '¿Borrar todo el historial de visualización?',
  confirm_clear_favs: '¿Quitar todo de favoritos?',
  confirm_reset: '¿Restablecer la app? Se eliminarán todas las cuentas y datos guardados en este dispositivo',
  done: 'Hecho', show_data: 'Mostrar datos', hide_data: 'Ocultar datos', saved_note: 'Guardado',
  edit_creds: 'Editar usuario y contraseña', exit_app: 'Salir de la app',
  logout: 'Cerrar sesión', expiry_label: 'Fin de la suscripción', account_label: 'Cuenta',
  version: 'Versión',
  greet_morning: 'Buenos días',
  greet_evening: 'Buenas noches',
  reload: 'Recargar',
  continue_colon: 'Continuar: ',
  contact_whatsapp: 'Contacto de WhatsApp',
  expiry_date_colon: 'Vence: ',
  side_recent: 'Añadidos recientemente',
  sort_default: 'Predeterminado',
  sort_az: 'A-Z',
  pick_section: 'Elige una sección',
  scan_download: 'Escanea para descargar la app',
  watch_now: 'Ver ahora',
  start_over: 'Desde el inicio'
},
de: {
  loading: 'Wird geladen…', verifying: 'Abonnement wird geprüft…', checking: 'Wird geprüft…',
  accounts_sub: 'Wähle ein Konto zum Anmelden oder füge ein neues hinzu',
  add_account: '+ Konto hinzufügen', no_accounts: 'Keine gespeicherten Konten — füge dein erstes Konto über die Schaltfläche unten hinzu',
  qr_caption: 'Scannen, um die App herunterzuladen', add_account_title: 'Neues Konto hinzufügen',
  edit_account_title: 'Zugangsdaten bearbeiten', acc_name: 'Kontoname', server: 'Server',
  username: 'Benutzername', password: 'Passwort', name_ph: 'z. B. Xtream',
  show: 'Zeigen', hide: 'Ausblenden', save_enter: 'Speichern & anmelden', save: 'Speichern',
  fill_all: 'Bitte alle Felder ausfüllen',
  name_lock_error: 'Der Kontoname muss genau „Wesal TV“ lauten, um unseren Server zu öffnen',
  net_error: 'Server nicht erreichbar — prüfe deine Internetverbindung und versuche es erneut',
  auth_error: 'Falsche Zugangsdaten oder abgelaufenes Abonnement',
  net_error_short: 'Server nicht erreichbar — prüfe deine Internetverbindung',
  del: 'Löschen', back: '‹ Zurück',
  home_live: 'Live', home_movies: 'Filme', home_series: 'Serien', home_sport: 'Sport',
  search: 'Suche', accounts: 'Konten', settings: 'Einstellungen',
  account_colon: 'Konto: ', expires_colon: 'Endet: ',
  lifetime: 'Lebenslanges Abonnement', lifetime_short: 'Lebenslang',
  side_search_in: 'Suchen in ', side_favs: 'Favoriten', side_history: 'Zuletzt gesehen',
  side_latest: 'Neueste', side_all: 'Alle',
  no_items: 'Keine Einträge', no_items_here: 'Hier ist nichts',
  load_error: 'Listen konnten nicht geladen werden — prüfe die Verbindung', retry: 'Erneut versuchen',
  type_movie: 'Film', type_series: 'Serie', type_episode: 'Folge',
  episodes: 'Folgen', episode_n: 'Folge ', no_episodes: 'Keine Folgen verfügbar',
  season: 'Staffel ', ep_count_suffix: ' Folgen',
  eps_loading: 'Folgen werden geladen…', eps_error: 'Folgen konnten nicht geladen werden — prüfe die Verbindung',
  search_ph: 'Name eines Senders, Films oder einer Serie eingeben…',
  search_here: 'Hier suchen…',
  orient_label: 'Bildschirmausrichtung', orient_auto: 'Auto', orient_landscape: 'Querformat', orient_portrait: 'Hochformat',
  search_prompt: 'Ein Wort eingeben, um Sender, Filme und Serien zu durchsuchen',
  search_loading: 'Listen werden geladen…', search_partial: 'Es werden nur geladene Bereiche durchsucht — öffne „Alle“, um den Rest zu laden', no_results: 'Keine Treffer',
  no_saved_yet: 'Noch keine Konten gespeichert',
  exit_q: 'Möchtest du Wesal TV beenden?', yes: 'Ja', no: 'Nein', confirm: 'Bestätigen',
  player_hint: 'Zurück, um den Player zu verlassen',
  play_error: 'Dieser Inhalt konnte nicht abgespielt werden — drücke Zurück und versuche es erneut',
  audio_only: 'Audiokanal — Ton ohne Bild',
  live: 'LIVE', play: 'Abspielen', pause: 'Pause',
  volume: 'Lautstärke', brightness: 'Helligkeit', reset: 'Zurücksetzen',
  resumed_from: 'Fortgesetzt ab ',
  mini_shrink: 'Verkleinern', mini_grow: 'Vergrößern', mini_close: 'Schließen',
  set_general: 'Allgemein', set_player: 'Player', set_playlist: 'Listen', set_account: 'Konto',
  language: 'Sprache', lang_value: 'Deutsch',
  sections_visibility: 'Startbereiche ein- / ausblenden',
  vis_on: 'Sichtbar', vis_off: 'Ausgeblendet', on: 'Ein', off: 'Aus',
  skip_interval: 'Sprungintervall vor / zurück', seconds_word: 'Sekunden',
  resume_watch: 'Weiter ansehen', history_enable: 'Verlauf',
  clear_history: 'Verlauf löschen', clear_favs: 'Favoriten löschen', reset_app: 'App zurücksetzen',
  confirm_clear_history: 'Den gesamten Verlauf löschen?',
  confirm_clear_favs: 'Alles aus den Favoriten entfernen?',
  confirm_reset: 'App zurücksetzen? Alle gespeicherten Konten und Daten auf diesem Gerät werden gelöscht',
  done: 'Fertig', show_data: 'Daten zeigen', hide_data: 'Daten ausblenden', saved_note: 'Gespeichert',
  edit_creds: 'Benutzername & Passwort bearbeiten', exit_app: 'App beenden',
  logout: 'Abmelden', expiry_label: 'Abo-Ende', account_label: 'Konto',
  version: 'Version',
  greet_morning: 'Guten Morgen',
  greet_evening: 'Guten Abend',
  reload: 'Neu laden',
  continue_colon: 'Weiter schauen: ',
  contact_whatsapp: 'WhatsApp-Kontakt',
  expiry_date_colon: 'Ablaufdatum: ',
  side_recent: 'Kürzlich hinzugefügt',
  sort_default: 'Standard',
  sort_az: 'A-Z',
  pick_section: 'Bereich wählen',
  scan_download: 'Scannen, um die App zu laden',
  watch_now: 'Jetzt ansehen',
  start_over: 'Von Anfang an'
},
tr: {
  loading: 'Yükleniyor…', verifying: 'Abonelik doğrulanıyor…', checking: 'Kontrol ediliyor…',
  accounts_sub: 'Giriş yapmak için bir hesap seçin veya yeni bir hesap ekleyin',
  add_account: '+ Hesap ekle', no_accounts: 'Kayıtlı hesap yok — ilk hesabınızı aşağıdaki düğmeden ekleyin',
  qr_caption: 'Uygulamayı indirmek için tarayın', add_account_title: 'Yeni hesap ekle',
  edit_account_title: 'Giriş bilgilerini düzenle', acc_name: 'Hesap adı', server: 'Sunucu',
  username: 'Kullanıcı adı', password: 'Şifre', name_ph: 'Örn.: Xtream',
  show: 'Göster', hide: 'Gizle', save_enter: 'Kaydet ve giriş yap', save: 'Kaydet',
  fill_all: 'Lütfen tüm alanları doldurun',
  name_lock_error: 'Sunucumuzu açmak için hesap adı tam olarak «Wesal TV» olmalıdır',
  net_error: 'Sunucuya ulaşılamadı — internetinizi kontrol edip tekrar deneyin',
  auth_error: 'Giriş bilgileri yanlış veya abonelik süresi dolmuş',
  net_error_short: 'Sunucuya ulaşılamadı — internetinizi kontrol edin',
  del: 'Sil', back: '‹ Geri',
  home_live: 'Canlı', home_movies: 'Filmler', home_series: 'Diziler', home_sport: 'Spor',
  search: 'Ara', accounts: 'Hesaplar', settings: 'Ayarlar',
  account_colon: 'Hesap: ', expires_colon: 'Bitiş: ',
  lifetime: 'Ömür boyu abonelik', lifetime_short: 'Ömür boyu',
  side_search_in: 'Burada ara: ', side_favs: 'Favoriler', side_history: 'Son izlenenler',
  side_latest: 'En yeniler', side_all: 'Tümü',
  no_items: 'Öğe yok', no_items_here: 'Burada bir şey yok',
  load_error: 'Listeler yüklenemedi — bağlantıyı kontrol edin', retry: 'Tekrar dene',
  type_movie: 'Film', type_series: 'Dizi', type_episode: 'Bölüm',
  episodes: 'Bölümler', episode_n: 'Bölüm ', no_episodes: 'Kullanılabilir bölüm yok',
  season: 'Sezon ', ep_count_suffix: ' bölüm',
  eps_loading: 'Bölümler yükleniyor…', eps_error: 'Bölümler yüklenemedi — bağlantıyı kontrol edin',
  search_ph: 'Bir kanal, film veya dizi adı yazın…',
  search_here: 'Buradan ara…',
  orient_label: 'Ekran yönü', orient_auto: 'Otomatik', orient_landscape: 'Yatay', orient_portrait: 'Dikey',
  search_prompt: 'Kanallarda, filmlerde ve dizilerde aramak için bir kelime yazın',
  search_loading: 'Listeler yükleniyor…', search_partial: 'Arama yalnızca yüklü bölümlerde yapılıyor — kalanını yüklemek için «Tümü»nü açın', no_results: 'Sonuç yok',
  no_saved_yet: 'Henüz kayıtlı hesap yok',
  exit_q: 'Wesal TV’den çıkmak istiyor musunuz?', yes: 'Evet', no: 'Hayır', confirm: 'Onayla',
  player_hint: 'Oynatıcıdan çıkmak için Geri',
  play_error: 'Bu içerik oynatılamadı — Geri’ye basıp tekrar deneyin',
  audio_only: 'Ses kanalı — görüntüsüz ses',
  live: 'CANLI', play: 'Oynat', pause: 'Duraklat',
  volume: 'Ses', brightness: 'Parlaklık', reset: 'Sıfırla',
  resumed_from: 'Şuradan devam edildi: ',
  mini_shrink: 'Küçült', mini_grow: 'Büyüt', mini_close: 'Kapat',
  set_general: 'Genel', set_player: 'Oynatıcı', set_playlist: 'Listeler', set_account: 'Hesap',
  language: 'Dil', lang_value: 'Türkçe',
  sections_visibility: 'Ana bölümleri göster / gizle',
  vis_on: 'Görünür', vis_off: 'Gizli', on: 'Açık', off: 'Kapalı',
  skip_interval: 'İleri / geri atlama aralığı', seconds_word: 'saniye',
  resume_watch: 'İzlemeye devam et', history_enable: 'İzleme geçmişi',
  clear_history: 'Geçmişi temizle', clear_favs: 'Favorileri temizle', reset_app: 'Uygulamayı sıfırla',
  confirm_clear_history: 'Tüm izleme geçmişi temizlensin mi?',
  confirm_clear_favs: 'Favorilerdeki her şey kaldırılsın mı?',
  confirm_reset: 'Uygulama sıfırlansın mı? Bu cihazdaki tüm kayıtlı hesaplar ve veriler silinir',
  done: 'Tamam', show_data: 'Bilgileri göster', hide_data: 'Bilgileri gizle', saved_note: 'Kaydedildi',
  edit_creds: 'Kullanıcı adı ve şifreyi düzenle', exit_app: 'Uygulamadan çık',
  logout: 'Çıkış yap', expiry_label: 'Abonelik bitişi', account_label: 'Hesap',
  version: 'Sürüm',
  greet_morning: 'Günaydın',
  greet_evening: 'İyi akşamlar',
  reload: 'Yenile',
  continue_colon: 'Devam et: ',
  contact_whatsapp: 'WhatsApp iletişim',
  expiry_date_colon: 'Bitiş tarihi: ',
  side_recent: 'Son eklenenler',
  sort_default: 'Varsayılan',
  sort_az: 'A-Z',
  pick_section: 'Bölüm seç',
  scan_download: 'Uygulamayı indirmek için tara',
  watch_now: 'Şimdi izle',
  start_over: 'Baştan başla'
},
ru: {
  loading: 'Загрузка…', verifying: 'Проверка подписки…', checking: 'Проверка…',
  accounts_sub: 'Выберите аккаунт для входа или добавьте новый',
  add_account: '+ Добавить аккаунт', no_accounts: 'Нет сохранённых аккаунтов — добавьте первый с помощью кнопки ниже',
  qr_caption: 'Отсканируйте, чтобы скачать приложение', add_account_title: 'Добавить аккаунт',
  edit_account_title: 'Изменить данные входа', acc_name: 'Имя аккаунта', server: 'Сервер',
  username: 'Имя пользователя', password: 'Пароль', name_ph: 'Напр.: Xtream',
  show: 'Показать', hide: 'Скрыть', save_enter: 'Сохранить и войти', save: 'Сохранить',
  fill_all: 'Заполните все поля',
  name_lock_error: 'Имя аккаунта должно быть точно «Wesal TV», чтобы открыть наш сервер',
  net_error: 'Не удалось связаться с сервером — проверьте интернет и попробуйте снова',
  auth_error: 'Неверные данные входа или подписка истекла',
  net_error_short: 'Не удалось связаться с сервером — проверьте интернет',
  del: 'Удалить', back: '‹ Назад',
  home_live: 'ТВ', home_movies: 'Фильмы', home_series: 'Сериалы', home_sport: 'Спорт',
  search: 'Поиск', accounts: 'Аккаунты', settings: 'Настройки',
  account_colon: 'Аккаунт: ', expires_colon: 'Истекает: ',
  lifetime: 'Пожизненная подписка', lifetime_short: 'Пожизненно',
  side_search_in: 'Поиск в ', side_favs: 'Избранное', side_history: 'Недавно просмотренное',
  side_latest: 'Новейшее', side_all: 'Всё',
  no_items: 'Нет элементов', no_items_here: 'Здесь пусто',
  load_error: 'Не удалось загрузить списки — проверьте соединение', retry: 'Повторить',
  type_movie: 'Фильм', type_series: 'Сериал', type_episode: 'Серия',
  episodes: 'Серии', episode_n: 'Серия ', no_episodes: 'Нет доступных серий',
  season: 'Сезон ', ep_count_suffix: ' серий',
  eps_loading: 'Загрузка серий…', eps_error: 'Не удалось загрузить серии — проверьте соединение',
  search_ph: 'Введите название канала, фильма или сериала…',
  search_here: 'Искать здесь…',
  orient_label: 'Ориентация экрана', orient_auto: 'Авто', orient_landscape: 'Альбомная', orient_portrait: 'Книжная',
  search_prompt: 'Введите слово для поиска по каналам, фильмам и сериалам',
  search_loading: 'Загрузка списков…', search_partial: 'Поиск идёт только по загруженным разделам — откройте «Всё», чтобы загрузить остальные', no_results: 'Нет совпадений',
  no_saved_yet: 'Пока нет сохранённых аккаунтов',
  exit_q: 'Выйти из Wesal TV?', yes: 'Да', no: 'Нет', confirm: 'Подтвердить',
  player_hint: 'Назад — выйти из плеера',
  play_error: 'Не удалось воспроизвести этот контент — нажмите «Назад» и попробуйте снова',
  audio_only: 'Аудиоканал — звук без изображения',
  live: 'ЭФИР', play: 'Играть', pause: 'Пауза',
  volume: 'Громкость', brightness: 'Яркость', reset: 'Сброс',
  resumed_from: 'Продолжено с ',
  mini_shrink: 'Свернуть', mini_grow: 'Развернуть', mini_close: 'Закрыть',
  set_general: 'Общие', set_player: 'Плеер', set_playlist: 'Списки', set_account: 'Аккаунт',
  language: 'Язык', lang_value: 'Русский',
  sections_visibility: 'Показать / скрыть разделы главного экрана',
  vis_on: 'Показан', vis_off: 'Скрыт', on: 'Вкл.', off: 'Выкл.',
  skip_interval: 'Интервал перемотки', seconds_word: 'секунд',
  resume_watch: 'Продолжить просмотр', history_enable: 'История просмотра',
  clear_history: 'Очистить историю', clear_favs: 'Очистить избранное', reset_app: 'Сбросить приложение',
  confirm_clear_history: 'Очистить всю историю просмотра?',
  confirm_clear_favs: 'Удалить всё из избранного?',
  confirm_reset: 'Сбросить приложение? Все сохранённые аккаунты и данные на этом устройстве будут удалены',
  done: 'Готово', show_data: 'Показать данные', hide_data: 'Скрыть данные', saved_note: 'Сохранено',
  edit_creds: 'Изменить имя пользователя и пароль', exit_app: 'Выйти из приложения',
  logout: 'Выйти', expiry_label: 'Окончание подписки', account_label: 'Аккаунт',
  version: 'Версия',
  greet_morning: 'Доброе утро',
  greet_evening: 'Добрый вечер',
  reload: 'Обновить',
  continue_colon: 'Продолжить: ',
  contact_whatsapp: 'Связь в WhatsApp',
  expiry_date_colon: 'Дата окончания: ',
  side_recent: 'Недавно добавленные',
  sort_default: 'По умолчанию',
  sort_az: 'A-Z',
  pick_section: 'Выберите раздел',
  scan_download: 'Сканируйте, чтобы скачать приложение',
  watch_now: 'Смотреть',
  start_over: 'С начала'
},
pt: {
  loading: 'A carregar…', verifying: 'A verificar a subscrição…', checking: 'A verificar…',
  accounts_sub: 'Escolha uma conta para iniciar sessão ou adicione uma nova',
  add_account: '+ Adicionar conta', no_accounts: 'Sem contas guardadas — adicione a sua primeira conta com o botão abaixo',
  qr_caption: 'Leia o código para transferir a app', add_account_title: 'Adicionar nova conta',
  edit_account_title: 'Editar dados de acesso', acc_name: 'Nome da conta', server: 'Servidor',
  username: 'Nome de utilizador', password: 'Palavra-passe', name_ph: 'Ex.: Xtream',
  show: 'Mostrar', hide: 'Ocultar', save_enter: 'Guardar e iniciar sessão', save: 'Guardar',
  fill_all: 'Preencha todos os campos',
  name_lock_error: 'O nome da conta tem de ser exatamente «Wesal TV» para abrir o nosso servidor',
  net_error: 'Não foi possível contactar o servidor — verifique a sua ligação e tente novamente',
  auth_error: 'Dados de acesso incorretos ou subscrição expirada',
  net_error_short: 'Não foi possível contactar o servidor — verifique a sua ligação',
  del: 'Eliminar', back: '‹ Voltar',
  home_live: 'Direto', home_movies: 'Filmes', home_series: 'Séries', home_sport: 'Desporto',
  search: 'Pesquisar', accounts: 'Contas', settings: 'Definições',
  account_colon: 'Conta: ', expires_colon: 'Expira: ',
  lifetime: 'Subscrição vitalícia', lifetime_short: 'Vitalícia',
  side_search_in: 'Pesquisar em ', side_favs: 'Favoritos', side_history: 'Visto recentemente',
  side_latest: 'Mais recentes', side_all: 'Tudo',
  no_items: 'Sem itens', no_items_here: 'Nada aqui',
  load_error: 'Não foi possível carregar as listas — verifique a ligação', retry: 'Tentar novamente',
  type_movie: 'Filme', type_series: 'Série', type_episode: 'Episódio',
  episodes: 'Episódios', episode_n: 'Episódio ', no_episodes: 'Sem episódios disponíveis',
  season: 'Temporada ', ep_count_suffix: ' episódios',
  eps_loading: 'A carregar episódios…', eps_error: 'Não foi possível carregar os episódios — verifique a ligação',
  search_ph: 'Escreva o nome de um canal, filme ou série…',
  search_here: 'Pesquisar aqui…',
  orient_label: 'Orientação do ecrã', orient_auto: 'Auto', orient_landscape: 'Paisagem', orient_portrait: 'Retrato',
  search_prompt: 'Escreva uma palavra para pesquisar canais, filmes e séries',
  search_loading: 'A carregar listas…', search_partial: 'A pesquisa cobre apenas as secções carregadas — abra «Tudo» para carregar o resto', no_results: 'Sem resultados',
  no_saved_yet: 'Ainda não há contas guardadas',
  exit_q: 'Quer sair do Wesal TV?', yes: 'Sim', no: 'Não', confirm: 'Confirmar',
  player_hint: 'Voltar para sair do leitor',
  play_error: 'Não foi possível reproduzir este conteúdo — prima Voltar e tente novamente',
  audio_only: 'Canal de áudio — som sem imagem',
  live: 'DIRETO', play: 'Reproduzir', pause: 'Pausa',
  volume: 'Volume', brightness: 'Brilho', reset: 'Repor',
  resumed_from: 'Retomado de ',
  mini_shrink: 'Reduzir', mini_grow: 'Ampliar', mini_close: 'Fechar',
  set_general: 'Geral', set_player: 'Leitor', set_playlist: 'Listas', set_account: 'Conta',
  language: 'Idioma', lang_value: 'Português',
  sections_visibility: 'Mostrar / ocultar secções do início',
  vis_on: 'Visível', vis_off: 'Oculta', on: 'Ligado', off: 'Desligado',
  skip_interval: 'Intervalo de avanço / retrocesso', seconds_word: 'segundos',
  resume_watch: 'Continuar a ver', history_enable: 'Histórico de visualização',
  clear_history: 'Limpar histórico', clear_favs: 'Limpar favoritos', reset_app: 'Repor a app',
  confirm_clear_history: 'Limpar todo o histórico de visualização?',
  confirm_clear_favs: 'Remover tudo dos favoritos?',
  confirm_reset: 'Repor a app? Todas as contas e dados guardados neste dispositivo serão eliminados',
  done: 'Concluído', show_data: 'Mostrar dados', hide_data: 'Ocultar dados', saved_note: 'Guardado',
  edit_creds: 'Editar utilizador e palavra-passe', exit_app: 'Sair da app',
  logout: 'Terminar sessão', expiry_label: 'Fim da subscrição', account_label: 'Conta',
  version: 'Versão',
  greet_morning: 'Bom dia',
  greet_evening: 'Boa noite',
  reload: 'Recarregar',
  continue_colon: 'Continuar: ',
  contact_whatsapp: 'Contato no WhatsApp',
  expiry_date_colon: 'Validade: ',
  side_recent: 'Adicionados recentemente',
  sort_default: 'Padrão',
  sort_az: 'A-Z',
  pick_section: 'Escolher seção',
  scan_download: 'Escaneie para baixar o app',
  watch_now: 'Assistir agora',
  start_over: 'Do início'
}
,
ur: {
  loading: 'لوڈ ہو رہا ہے…', verifying: 'سبسکرپشن کی تصدیق ہو رہی ہے…', checking: 'جانچ ہو رہی ہے…',
  accounts_sub: 'سائن ان کرنے کے لیے ایک اکاؤنٹ منتخب کریں، یا نیا شامل کریں',
  add_account: '+ اکاؤنٹ شامل کریں', no_accounts: 'کوئی محفوظ اکاؤنٹ نہیں — نیچے والے بٹن سے اپنا پہلا اکاؤنٹ شامل کریں',
  qr_caption: 'ایپ ڈاؤن لوڈ کرنے کے لیے اسکین کریں', add_account_title: 'نیا اکاؤنٹ شامل کریں',
  edit_account_title: 'لاگ ان تفصیلات میں ترمیم کریں', acc_name: 'اکاؤنٹ کا نام', server: 'سرور',
  username: 'صارف نام', password: 'پاس ورڈ', name_ph: 'مثلاً: Xtream',
  show: 'دکھائیں', hide: 'چھپائیں', save_enter: 'محفوظ کریں اور سائن ان کریں', save: 'محفوظ کریں',
  fill_all: 'براہ کرم تمام خانے پُر کریں',
  name_lock_error: 'ہمارا سرور کھولنے کے لیے اکاؤنٹ کا نام بالکل «Wesal TV» ہونا چاہیے',
  net_error: 'سرور سے رابطہ نہیں ہو سکا — اپنا انٹرنیٹ چیک کریں اور دوبارہ کوشش کریں',
  auth_error: 'لاگ ان تفصیلات غلط ہیں یا سبسکرپشن ختم ہو گئی ہے',
  net_error_short: 'سرور سے رابطہ نہیں ہو سکا — اپنا انٹرنیٹ چیک کریں',
  del: 'حذف کریں', back: '‹ واپس',
  home_live: 'براہ راست', home_movies: 'فلمیں', home_series: 'سیریز', home_sport: 'کھیل',
  search: 'تلاش', accounts: 'اکاؤنٹس', settings: 'ترتیبات',
  account_colon: 'اکاؤنٹ: ', expires_colon: 'ختم: ',
  lifetime: 'تاحیات سبسکرپشن', lifetime_short: 'تاحیات',
  side_search_in: 'یہاں تلاش کریں: ', side_favs: 'پسندیدہ', side_history: 'حالیہ دیکھی گئی',
  side_latest: 'تازہ ترین', side_all: 'تمام',
  no_items: 'کوئی آئٹم نہیں', no_items_here: 'یہاں کچھ نہیں',
  load_error: 'فہرستیں لوڈ نہیں ہو سکیں — کنکشن چیک کریں', retry: 'دوبارہ کوشش',
  type_movie: 'فلم', type_series: 'سیریز', type_episode: 'قسط',
  episodes: 'اقساط', episode_n: 'قسط ', no_episodes: 'کوئی قسط دستیاب نہیں',
  season: 'سیزن ', ep_count_suffix: ' اقساط',
  eps_loading: 'اقساط لوڈ ہو رہی ہیں…', eps_error: 'اقساط لوڈ نہیں ہو سکیں — کنکشن چیک کریں',
  search_ph: 'چینل، فلم یا سیریز کا نام لکھیں…',
  search_here: 'یہاں تلاش کریں…',
  orient_label: 'اسکرین کی سمت', orient_auto: 'خودکار', orient_landscape: 'لینڈ اسکیپ', orient_portrait: 'پورٹریٹ',
  search_prompt: 'چینلز، فلموں اور سیریز میں تلاش کے لیے ایک لفظ لکھیں',
  search_loading: 'فہرستیں لوڈ ہو رہی ہیں…', search_partial: 'تلاش صرف لوڈ شدہ حصوں میں ہو رہی ہے — باقی کے لیے «تمام» کھولیں', no_results: 'کوئی نتیجہ نہیں',
  no_saved_yet: 'ابھی کوئی اکاؤنٹ محفوظ نہیں',
  exit_q: 'کیا آپ Wesal TV سے باہر نکلنا چاہتے ہیں؟', yes: 'ہاں', no: 'نہیں', confirm: 'تصدیق',
  player_hint: 'پلیئر سے نکلنے کے لیے واپس دبائیں',
  play_error: 'یہ مواد نہیں چل سکا — واپس دبائیں اور دوبارہ کوشش کریں',
  audio_only: 'آڈیو چینل — تصویر کے بغیر آواز',
  live: 'براہ راست', play: 'چلائیں', pause: 'روکیں',
  volume: 'آواز', brightness: 'روشنی', reset: 'ری سیٹ',
  resumed_from: 'یہاں سے دوبارہ شروع: ',
  mini_shrink: 'چھوٹا کریں', mini_grow: 'بڑا کریں', mini_close: 'بند کریں',
  set_general: 'عام', set_player: 'پلیئر', set_playlist: 'فہرستیں', set_account: 'اکاؤنٹ',
  language: 'زبان', lang_value: 'اردو',
  sections_visibility: 'ہوم سیکشن دکھائیں / چھپائیں',
  vis_on: 'ظاہر', vis_off: 'پوشیدہ', on: 'آن', off: 'آف',
  skip_interval: 'آگے / پیچھے کا وقفہ', seconds_word: 'سیکنڈ',
  resume_watch: 'دیکھنا جاری رکھیں', history_enable: 'دیکھنے کی تاریخ',
  clear_history: 'تاریخ صاف کریں', clear_favs: 'پسندیدہ صاف کریں', reset_app: 'ایپ ری سیٹ کریں',
  confirm_clear_history: 'تمام دیکھنے کی تاریخ صاف کر دیں؟',
  confirm_clear_favs: 'پسندیدہ سے سب کچھ ہٹا دیں؟',
  confirm_reset: 'ایپ ری سیٹ کریں؟ اس آلے کے تمام محفوظ اکاؤنٹس اور ڈیٹا حذف ہو جائے گا',
  done: 'ہو گیا', show_data: 'تفصیلات دکھائیں', hide_data: 'تفصیلات چھپائیں', saved_note: 'محفوظ ہو گیا',
  edit_creds: 'صارف نام اور پاس ورڈ میں ترمیم کریں', exit_app: 'ایپ سے باہر نکلیں',
  logout: 'سائن آؤٹ', expiry_label: 'سبسکرپشن کا اختتام', account_label: 'اکاؤنٹ',
  version: 'ورژن',
  greet_morning: 'صبح بخیر',
  greet_evening: 'شام بخیر',
  reload: 'دوبارہ لوڈ',
  continue_colon: 'جاری رکھیں: ',
  contact_whatsapp: 'واٹس ایپ رابطہ',
  expiry_date_colon: 'اختتامی تاریخ: ',
  side_recent: 'حال ہی میں شامل',
  sort_default: 'پہلے سے طے شدہ',
  sort_az: 'A-Z',
  pick_section: 'سیکشن منتخب کریں',
  scan_download: 'ایپ ڈاؤن لوڈ کرنے کے لیے اسکین کریں',
  watch_now: 'ابھی دیکھیں',
  start_over: 'شروع سے'
},
zh: {
  loading: '加载中…', verifying: '正在验证订阅…', checking: '检查中…',
  accounts_sub: '选择一个账户登录，或添加新账户',
  add_account: '+ 添加账户', no_accounts: '没有已保存的账户 — 点击下方按钮添加第一个账户',
  qr_caption: '扫码下载应用', add_account_title: '添加新账户',
  edit_account_title: '编辑登录信息', acc_name: '账户名称', server: '服务器',
  username: '用户名', password: '密码', name_ph: '例如：Xtream',
  show: '显示', hide: '隐藏', save_enter: '保存并登录', save: '保存',
  fill_all: '请填写所有字段',
  name_lock_error: '账户名称必须准确为「Wesal TV」才能打开我们的服务器',
  net_error: '无法连接服务器 — 请检查网络后重试',
  auth_error: '登录信息错误或订阅已过期',
  net_error_short: '无法连接服务器 — 请检查网络',
  del: '删除', back: '‹ 返回',
  home_live: '直播', home_movies: '电影', home_series: '剧集', home_sport: '体育',
  search: '搜索', accounts: '账户', settings: '设置',
  account_colon: '账户：', expires_colon: '到期：',
  lifetime: '终身订阅', lifetime_short: '终身',
  side_search_in: '在此搜索：', side_favs: '收藏', side_history: '最近观看',
  side_latest: '最新', side_all: '全部',
  no_items: '没有内容', no_items_here: '这里什么都没有',
  load_error: '无法加载列表 — 请检查连接', retry: '重试',
  type_movie: '电影', type_series: '剧集', type_episode: '集',
  episodes: '剧集列表', episode_n: '第 ', no_episodes: '没有可用的剧集',
  season: '第 ', ep_count_suffix: ' 集',
  eps_loading: '正在加载剧集…', eps_error: '无法加载剧集 — 请检查连接',
  search_ph: '输入频道、电影或剧集名称…',
  search_here: '在此搜索…',
  orient_label: '屏幕方向', orient_auto: '自动', orient_landscape: '横屏', orient_portrait: '竖屏',
  search_prompt: '输入关键词搜索频道、电影和剧集',
  search_loading: '正在加载列表…', search_partial: '仅搜索已加载的部分 — 打开「全部」加载其余内容', no_results: '没有匹配的结果',
  no_saved_yet: '尚未保存任何账户',
  exit_q: '要退出 Wesal TV 吗？', yes: '是', no: '否', confirm: '确认',
  player_hint: '按返回退出播放器',
  play_error: '无法播放此内容 — 请按返回后重试',
  audio_only: '音频频道 — 只有声音，没有画面',
  live: '直播', play: '播放', pause: '暂停',
  volume: '音量', brightness: '亮度', reset: '重置',
  resumed_from: '已从此处继续：',
  mini_shrink: '缩小', mini_grow: '放大', mini_close: '关闭',
  set_general: '通用', set_player: '播放器', set_playlist: '列表', set_account: '账户',
  language: '语言', lang_value: '中文',
  sections_visibility: '显示 / 隐藏主页分区',
  vis_on: '显示', vis_off: '隐藏', on: '开', off: '关',
  skip_interval: '快进 / 快退间隔', seconds_word: '秒',
  resume_watch: '继续播放', history_enable: '观看历史',
  clear_history: '清除观看历史', clear_favs: '清除收藏', reset_app: '重置应用',
  confirm_clear_history: '要清除全部观看历史吗？',
  confirm_clear_favs: '要从收藏中移除全部内容吗？',
  confirm_reset: '要重置应用吗？此设备上保存的所有账户和数据都将被删除',
  done: '完成', show_data: '显示信息', hide_data: '隐藏信息', saved_note: '已保存',
  edit_creds: '编辑用户名和密码', exit_app: '退出应用',
  logout: '退出登录', expiry_label: '订阅到期', account_label: '账户',
  version: '版本',
  greet_morning: '早上好',
  greet_evening: '晚上好',
  reload: '重新加载',
  continue_colon: '继续观看：',
  contact_whatsapp: 'WhatsApp 联系',
  expiry_date_colon: '到期日期：',
  side_recent: '最近添加',
  sort_default: '默认',
  sort_az: 'A-Z',
  pick_section: '选择栏目',
  scan_download: '扫码下载应用',
  watch_now: '立即观看',
  start_over: '从头开始'
},
ja: {
  loading: '読み込み中…', verifying: 'サブスクリプションを確認中…', checking: '確認中…',
  accounts_sub: 'ログインするアカウントを選ぶか、新しく追加してください',
  add_account: '+ アカウントを追加', no_accounts: '保存されたアカウントがありません — 下のボタンから最初のアカウントを追加してください',
  qr_caption: 'スキャンしてアプリをダウンロード', add_account_title: '新しいアカウントを追加',
  edit_account_title: 'ログイン情報を編集', acc_name: 'アカウント名', server: 'サーバー',
  username: 'ユーザー名', password: 'パスワード', name_ph: '例：Xtream',
  show: '表示', hide: '非表示', save_enter: '保存してログイン', save: '保存',
  fill_all: 'すべての項目を入力してください',
  name_lock_error: '当社のサーバーを開くには、アカウント名が正確に「Wesal TV」である必要があります',
  net_error: 'サーバーに接続できませんでした — 接続を確認して再試行してください',
  auth_error: 'ログイン情報が正しくないか、サブスクリプションの期限が切れています',
  net_error_short: 'サーバーに接続できませんでした — 接続を確認してください',
  del: '削除', back: '‹ 戻る',
  home_live: 'ライブ', home_movies: '映画', home_series: 'シリーズ', home_sport: 'スポーツ',
  search: '検索', accounts: 'アカウント', settings: '設定',
  account_colon: 'アカウント：', expires_colon: '有効期限：',
  lifetime: '生涯サブスクリプション', lifetime_short: '生涯',
  side_search_in: 'ここで検索：', side_favs: 'お気に入り', side_history: '最近見たもの',
  side_latest: '最新', side_all: 'すべて',
  no_items: 'アイテムがありません', no_items_here: 'ここには何もありません',
  load_error: 'リストを読み込めませんでした — 接続を確認してください', retry: '再試行',
  type_movie: '映画', type_series: 'シリーズ', type_episode: 'エピソード',
  episodes: 'エピソード', episode_n: 'エピソード ', no_episodes: '利用できるエピソードがありません',
  season: 'シーズン ', ep_count_suffix: ' 話',
  eps_loading: 'エピソードを読み込み中…', eps_error: 'エピソードを読み込めませんでした — 接続を確認してください',
  search_ph: 'チャンネル、映画、シリーズの名前を入力…',
  search_here: 'ここで検索…',
  orient_label: '画面の向き', orient_auto: '自動', orient_landscape: '横向き', orient_portrait: '縦向き',
  search_prompt: 'チャンネル、映画、シリーズを検索する語句を入力',
  search_loading: 'リストを読み込み中…', search_partial: '読み込み済みのセクションのみ検索しています — 残りを読み込むには「すべて」を開いてください', no_results: '一致する結果がありません',
  no_saved_yet: '保存されたアカウントはまだありません',
  exit_q: 'Wesal TV を終了しますか？', yes: 'はい', no: 'いいえ', confirm: '確認',
  player_hint: '戻るボタンでプレーヤーを終了',
  play_error: 'このコンテンツを再生できませんでした — 戻るボタンを押して再試行してください',
  audio_only: '音声チャンネル — 画像なしの音声のみ',
  live: 'ライブ', play: '再生', pause: '一時停止',
  volume: '音量', brightness: '明るさ', reset: 'リセット',
  resumed_from: 'ここから再開しました：',
  mini_shrink: '縮小', mini_grow: '拡大', mini_close: '閉じる',
  set_general: '一般', set_player: 'プレーヤー', set_playlist: 'リスト', set_account: 'アカウント',
  language: '言語', lang_value: '日本語',
  sections_visibility: 'ホームのセクションを表示 / 非表示',
  vis_on: '表示', vis_off: '非表示', on: 'オン', off: 'オフ',
  skip_interval: 'スキップ間隔', seconds_word: '秒',
  resume_watch: '再生を再開', history_enable: '視聴履歴',
  clear_history: '視聴履歴を消去', clear_favs: 'お気に入りを消去', reset_app: 'アプリをリセット',
  confirm_clear_history: '視聴履歴をすべて消去しますか？',
  confirm_clear_favs: 'お気に入りからすべて削除しますか？',
  confirm_reset: 'アプリをリセットしますか？このデバイスに保存されたすべてのアカウントとデータが削除されます',
  done: '完了', show_data: '情報を表示', hide_data: '情報を非表示', saved_note: '保存しました',
  edit_creds: 'ユーザー名とパスワードを編集', exit_app: 'アプリを終了',
  logout: 'ログアウト', expiry_label: 'サブスクリプション有効期限', account_label: 'アカウント',
  version: 'バージョン',
  greet_morning: 'おはようございます',
  greet_evening: 'こんばんは',
  reload: '再読み込み',
  continue_colon: '続きから: ',
  contact_whatsapp: 'WhatsAppで連絡',
  expiry_date_colon: '有効期限: ',
  side_recent: '最近追加',
  sort_default: 'デフォルト',
  sort_az: 'A-Z',
  pick_section: 'セクションを選択',
  scan_download: 'スキャンしてアプリをダウンロード',
  watch_now: '今すぐ見る',
  start_over: '最初から'
},
ko: {
  loading: '로딩 중…', verifying: '구독 확인 중…', checking: '확인 중…',
  accounts_sub: '로그인할 계정을 선택하거나 새 계정을 추가하세요',
  add_account: '+ 계정 추가', no_accounts: '저장된 계정이 없습니다 — 아래 버튼으로 첫 계정을 추가하세요',
  qr_caption: '스캔하여 앱 다운로드', add_account_title: '새 계정 추가',
  edit_account_title: '로그인 정보 편집', acc_name: '계정 이름', server: '서버',
  username: '사용자 이름', password: '비밀번호', name_ph: '예: Xtream',
  show: '표시', hide: '숨기기', save_enter: '저장하고 로그인', save: '저장',
  fill_all: '모든 항목을 입력하세요',
  name_lock_error: '저희 서버를 열려면 계정 이름이 정확히 «Wesal TV»여야 합니다',
  net_error: '서버에 연결할 수 없습니다 — 인터넷을 확인하고 다시 시도하세요',
  auth_error: '로그인 정보가 잘못되었거나 구독이 만료되었습니다',
  net_error_short: '서버에 연결할 수 없습니다 — 인터넷을 확인하세요',
  del: '삭제', back: '‹ 뒤로',
  home_live: '라이브', home_movies: '영화', home_series: '시리즈', home_sport: '스포츠',
  search: '검색', accounts: '계정', settings: '설정',
  account_colon: '계정: ', expires_colon: '만료: ',
  lifetime: '평생 구독', lifetime_short: '평생',
  side_search_in: '여기에서 검색: ', side_favs: '즐겨찾기', side_history: '최근 시청',
  side_latest: '최신', side_all: '전체',
  no_items: '항목 없음', no_items_here: '여기에 아무것도 없습니다',
  load_error: '목록을 불러올 수 없습니다 — 연결을 확인하세요', retry: '다시 시도',
  type_movie: '영화', type_series: '시리즈', type_episode: '에피소드',
  episodes: '에피소드', episode_n: '에피소드 ', no_episodes: '사용 가능한 에피소드가 없습니다',
  season: '시즌 ', ep_count_suffix: '개 에피소드',
  eps_loading: '에피소드 로딩 중…', eps_error: '에피소드를 불러올 수 없습니다 — 연결을 확인하세요',
  search_ph: '채널, 영화 또는 시리즈 이름을 입력하세요…',
  search_here: '여기서 검색…',
  orient_label: '화면 방향', orient_auto: '자동', orient_landscape: '가로', orient_portrait: '세로',
  search_prompt: '채널, 영화, 시리즈를 검색할 단어를 입력하세요',
  search_loading: '목록 로딩 중…', search_partial: '로드된 섹션에서만 검색 중입니다 — 나머지를 로드하려면 «전체»를 여세요', no_results: '일치하는 결과 없음',
  no_saved_yet: '아직 저장된 계정이 없습니다',
  exit_q: 'Wesal TV를 종료하시겠습니까?', yes: '예', no: '아니요', confirm: '확인',
  player_hint: '뒤로 버튼을 눌러 플레이어 종료',
  play_error: '이 콘텐츠를 재생할 수 없습니다 — 뒤로를 누르고 다시 시도하세요',
  audio_only: '오디오 채널 — 화면 없이 소리만 재생됩니다',
  live: '라이브', play: '재생', pause: '일시정지',
  volume: '음량', brightness: '밝기', reset: '초기화',
  resumed_from: '이어서 재생: ',
  mini_shrink: '축소', mini_grow: '확대', mini_close: '닫기',
  set_general: '일반', set_player: '플레이어', set_playlist: '목록', set_account: '계정',
  language: '언어', lang_value: '한국어',
  sections_visibility: '홈 섹션 표시 / 숨기기',
  vis_on: '표시됨', vis_off: '숨겨짐', on: '켬', off: '끔',
  skip_interval: '건너뛰기 간격', seconds_word: '초',
  resume_watch: '이어서 재생', history_enable: '시청 기록',
  clear_history: '시청 기록 지우기', clear_favs: '즐겨찾기 지우기', reset_app: '앱 초기화',
  confirm_clear_history: '시청 기록을 모두 지우시겠습니까?',
  confirm_clear_favs: '즐겨찾기에서 모두 제거하시겠습니까?',
  confirm_reset: '앱을 초기화하시겠습니까? 이 기기에 저장된 모든 계정과 데이터가 삭제됩니다',
  done: '완료', show_data: '정보 표시', hide_data: '정보 숨기기', saved_note: '저장됨',
  edit_creds: '사용자 이름과 비밀번호 편집', exit_app: '앱 종료',
  logout: '로그아웃', expiry_label: '구독 만료', account_label: '계정',
  version: '버전',
  greet_morning: '좋은 아침이에요',
  greet_evening: '좋은 저녁이에요',
  reload: '새로고침',
  continue_colon: '이어보기: ',
  contact_whatsapp: 'WhatsApp 문의',
  expiry_date_colon: '만료일: ',
  side_recent: '최근 추가됨',
  sort_default: '기본',
  sort_az: 'A-Z',
  pick_section: '섹션 선택',
  scan_download: '스캔하여 앱 다운로드',
  watch_now: '지금 보기',
  start_over: '처음부터'
},
id: {
  loading: 'Memuat…', verifying: 'Memeriksa langganan…', checking: 'Memeriksa…',
  accounts_sub: 'Pilih akun untuk masuk, atau tambahkan akun baru',
  add_account: '+ Tambah akun', no_accounts: 'Tidak ada akun tersimpan — tambahkan akun pertama Anda dari tombol di bawah',
  qr_caption: 'Pindai untuk mengunduh aplikasi', add_account_title: 'Tambah akun baru',
  edit_account_title: 'Ubah detail masuk', acc_name: 'Nama akun', server: 'Server',
  username: 'Nama pengguna', password: 'Kata sandi', name_ph: 'cth.: Xtream',
  show: 'Tampilkan', hide: 'Sembunyikan', save_enter: 'Simpan & masuk', save: 'Simpan',
  fill_all: 'Isi semua kolom',
  name_lock_error: 'Nama akun harus persis «Wesal TV» untuk membuka server kami',
  net_error: 'Tidak dapat menghubungi server — periksa internet Anda dan coba lagi',
  auth_error: 'Detail masuk salah atau langganan berakhir',
  net_error_short: 'Tidak dapat menghubungi server — periksa internet Anda',
  del: 'Hapus', back: '‹ Kembali',
  home_live: 'Langsung', home_movies: 'Film', home_series: 'Serial', home_sport: 'Olahraga',
  search: 'Cari', accounts: 'Akun', settings: 'Pengaturan',
  account_colon: 'Akun: ', expires_colon: 'Berakhir: ',
  lifetime: 'Langganan seumur hidup', lifetime_short: 'Seumur hidup',
  side_search_in: 'Cari di ', side_favs: 'Favorit', side_history: 'Baru ditonton',
  side_latest: 'Terbaru', side_all: 'Semua',
  no_items: 'Tidak ada item', no_items_here: 'Tidak ada apa-apa di sini',
  load_error: 'Tidak dapat memuat daftar — periksa koneksi', retry: 'Coba lagi',
  type_movie: 'Film', type_series: 'Serial', type_episode: 'Episode',
  episodes: 'Episode', episode_n: 'Episode ', no_episodes: 'Tidak ada episode tersedia',
  season: 'Musim ', ep_count_suffix: ' episode',
  eps_loading: 'Memuat episode…', eps_error: 'Tidak dapat memuat episode — periksa koneksi',
  search_ph: 'Ketik nama saluran, film, atau serial…',
  search_here: 'Cari di sini…',
  orient_label: 'Orientasi layar', orient_auto: 'Otomatis', orient_landscape: 'Lanskap', orient_portrait: 'Potret',
  search_prompt: 'Ketik kata untuk mencari saluran, film, dan serial',
  search_loading: 'Memuat daftar…', search_partial: 'Pencarian hanya mencakup bagian yang sudah dimuat — buka «Semua» untuk memuat sisanya', no_results: 'Tidak ada hasil',
  no_saved_yet: 'Belum ada akun tersimpan',
  exit_q: 'Keluar dari Wesal TV?', yes: 'Ya', no: 'Tidak', confirm: 'Konfirmasi',
  player_hint: 'Kembali untuk keluar dari pemutar',
  play_error: 'Konten ini tidak dapat diputar — tekan Kembali dan coba lagi',
  audio_only: 'Saluran audio — suara tanpa gambar',
  live: 'LANGSUNG', play: 'Putar', pause: 'Jeda',
  volume: 'Volume', brightness: 'Kecerahan', reset: 'Atur ulang',
  resumed_from: 'Dilanjutkan dari ',
  mini_shrink: 'Perkecil', mini_grow: 'Perbesar', mini_close: 'Tutup',
  set_general: 'Umum', set_player: 'Pemutar', set_playlist: 'Daftar', set_account: 'Akun',
  language: 'Bahasa', lang_value: 'Bahasa Indonesia',
  sections_visibility: 'Tampilkan / sembunyikan bagian beranda',
  vis_on: 'Ditampilkan', vis_off: 'Disembunyikan', on: 'Aktif', off: 'Nonaktif',
  skip_interval: 'Interval lewati maju / mundur', seconds_word: 'detik',
  resume_watch: 'Lanjutkan menonton', history_enable: 'Riwayat tontonan',
  clear_history: 'Hapus riwayat', clear_favs: 'Hapus favorit', reset_app: 'Atur ulang aplikasi',
  confirm_clear_history: 'Hapus seluruh riwayat tontonan?',
  confirm_clear_favs: 'Hapus semuanya dari favorit?',
  confirm_reset: 'Atur ulang aplikasi? Semua akun dan data tersimpan di perangkat ini akan dihapus',
  done: 'Selesai', show_data: 'Tampilkan detail', hide_data: 'Sembunyikan detail', saved_note: 'Tersimpan',
  edit_creds: 'Ubah nama pengguna & kata sandi', exit_app: 'Keluar dari aplikasi',
  logout: 'Keluar', expiry_label: 'Akhir langganan', account_label: 'Akun',
  version: 'Versi',
  greet_morning: 'Selamat pagi',
  greet_evening: 'Selamat malam',
  reload: 'Muat ulang',
  continue_colon: 'Lanjutkan: ',
  contact_whatsapp: 'Kontak WhatsApp',
  expiry_date_colon: 'Berakhir: ',
  side_recent: 'Baru ditambahkan',
  sort_default: 'Bawaan',
  sort_az: 'A-Z',
  pick_section: 'Pilih bagian',
  scan_download: 'Pindai untuk mengunduh aplikasi',
  watch_now: 'Tonton sekarang',
  start_over: 'Dari awal'
}
,
vi: {
  loading: 'Đang tải…', verifying: 'Đang kiểm tra gói đăng ký…', checking: 'Đang kiểm tra…',
  accounts_sub: 'Chọn một tài khoản để đăng nhập, hoặc thêm tài khoản mới',
  add_account: '+ Thêm tài khoản', no_accounts: 'Chưa có tài khoản đã lưu — thêm tài khoản đầu tiên bằng nút bên dưới',
  qr_caption: 'Quét để tải ứng dụng', add_account_title: 'Thêm tài khoản mới',
  edit_account_title: 'Sửa thông tin đăng nhập', acc_name: 'Tên tài khoản', server: 'Máy chủ',
  username: 'Tên người dùng', password: 'Mật khẩu', name_ph: 'VD: Xtream',
  show: 'Hiện', hide: 'Ẩn', save_enter: 'Lưu & đăng nhập', save: 'Lưu',
  fill_all: 'Vui lòng điền vào mọi ô',
  name_lock_error: 'Tên tài khoản phải chính xác là «Wesal TV» để mở máy chủ của chúng tôi',
  net_error: 'Không liên lạc được với máy chủ — kiểm tra internet và thử lại',
  auth_error: 'Thông tin đăng nhập sai hoặc gói đăng ký đã hết hạn',
  net_error_short: 'Không liên lạc được với máy chủ — kiểm tra internet',
  del: 'Xóa', back: '‹ Quay lại',
  home_live: 'Trực tiếp', home_movies: 'Phim', home_series: 'Phim bộ', home_sport: 'Thể thao',
  search: 'Tìm kiếm', accounts: 'Tài khoản', settings: 'Cài đặt',
  account_colon: 'Tài khoản: ', expires_colon: 'Hết hạn: ',
  lifetime: 'Đăng ký trọn đời', lifetime_short: 'Trọn đời',
  side_search_in: 'Tìm trong ', side_favs: 'Yêu thích', side_history: 'Đã xem gần đây',
  side_latest: 'Mới nhất', side_all: 'Tất cả',
  no_items: 'Không có mục nào', no_items_here: 'Không có gì ở đây',
  load_error: 'Không tải được danh sách — kiểm tra kết nối', retry: 'Thử lại',
  type_movie: 'Phim', type_series: 'Phim bộ', type_episode: 'Tập',
  episodes: 'Các tập', episode_n: 'Tập ', no_episodes: 'Không có tập nào',
  season: 'Mùa ', ep_count_suffix: ' tập',
  eps_loading: 'Đang tải các tập…', eps_error: 'Không tải được các tập — kiểm tra kết nối',
  search_ph: 'Nhập tên kênh, phim hoặc phim bộ…',
  search_here: 'Tìm kiếm tại đây…',
  orient_label: 'Hướng màn hình', orient_auto: 'Tự động', orient_landscape: 'Ngang', orient_portrait: 'Dọc',
  search_prompt: 'Nhập một từ để tìm kênh, phim và phim bộ',
  search_loading: 'Đang tải danh sách…', search_partial: 'Tìm kiếm chỉ trong các mục đã tải — mở «Tất cả» để tải phần còn lại', no_results: 'Không có kết quả',
  no_saved_yet: 'Chưa có tài khoản đã lưu',
  exit_q: 'Bạn có muốn thoát Wesal TV không?', yes: 'Có', no: 'Không', confirm: 'Xác nhận',
  player_hint: 'Quay lại để thoát trình phát',
  play_error: 'Không phát được nội dung này — nhấn Quay lại và thử lại',
  audio_only: 'Kênh âm thanh — chỉ có tiếng, không có hình',
  live: 'TRỰC TIẾP', play: 'Phát', pause: 'Tạm dừng',
  volume: 'Âm lượng', brightness: 'Độ sáng', reset: 'Đặt lại',
  resumed_from: 'Đã tiếp tục từ ',
  mini_shrink: 'Thu nhỏ', mini_grow: 'Phóng to', mini_close: 'Đóng',
  set_general: 'Chung', set_player: 'Trình phát', set_playlist: 'Danh sách', set_account: 'Tài khoản',
  language: 'Ngôn ngữ', lang_value: 'Tiếng Việt',
  sections_visibility: 'Hiện / ẩn các mục ở trang chủ',
  vis_on: 'Đang hiện', vis_off: 'Đã ẩn', on: 'Bật', off: 'Tắt',
  skip_interval: 'Khoảng tua tới / lui', seconds_word: 'giây',
  resume_watch: 'Tiếp tục xem', history_enable: 'Lịch sử xem',
  clear_history: 'Xóa lịch sử xem', clear_favs: 'Xóa yêu thích', reset_app: 'Đặt lại ứng dụng',
  confirm_clear_history: 'Xóa toàn bộ lịch sử xem?',
  confirm_clear_favs: 'Xóa mọi thứ khỏi mục yêu thích?',
  confirm_reset: 'Đặt lại ứng dụng? Mọi tài khoản và dữ liệu đã lưu trên thiết bị này sẽ bị xóa',
  done: 'Xong', show_data: 'Hiện chi tiết', hide_data: 'Ẩn chi tiết', saved_note: 'Đã lưu',
  edit_creds: 'Sửa tên người dùng & mật khẩu', exit_app: 'Thoát ứng dụng',
  logout: 'Đăng xuất', expiry_label: 'Ngày hết hạn đăng ký', account_label: 'Tài khoản',
  version: 'Phiên bản',
  greet_morning: 'Chào buổi sáng',
  greet_evening: 'Chào buổi tối',
  reload: 'Tải lại',
  continue_colon: 'Xem tiếp: ',
  contact_whatsapp: 'Liên hệ WhatsApp',
  expiry_date_colon: 'Ngày hết hạn: ',
  side_recent: 'Mới thêm',
  sort_default: 'Mặc định',
  sort_az: 'A-Z',
  pick_section: 'Chọn mục',
  scan_download: 'Quét để tải ứng dụng',
  watch_now: 'Xem ngay',
  start_over: 'Từ đầu'
},
th: {
  loading: 'กำลังโหลด…', verifying: 'กำลังตรวจสอบการสมัครสมาชิก…', checking: 'กำลังตรวจสอบ…',
  accounts_sub: 'เลือกบัญชีเพื่อเข้าสู่ระบบ หรือเพิ่มบัญชีใหม่',
  add_account: '+ เพิ่มบัญชี', no_accounts: 'ไม่มีบัญชีที่บันทึกไว้ — เพิ่มบัญชีแรกของคุณจากปุ่มด้านล่าง',
  qr_caption: 'สแกนเพื่อดาวน์โหลดแอป', add_account_title: 'เพิ่มบัญชีใหม่',
  edit_account_title: 'แก้ไขข้อมูลเข้าสู่ระบบ', acc_name: 'ชื่อบัญชี', server: 'เซิร์ฟเวอร์',
  username: 'ชื่อผู้ใช้', password: 'รหัสผ่าน', name_ph: 'เช่น Xtream',
  show: 'แสดง', hide: 'ซ่อน', save_enter: 'บันทึก & เข้าสู่ระบบ', save: 'บันทึก',
  fill_all: 'กรุณากรอกทุกช่อง',
  name_lock_error: 'ชื่อบัญชีต้องเป็น «Wesal TV» พอดีจึงจะเปิดเซิร์ฟเวอร์ของเราได้',
  net_error: 'ติดต่อเซิร์ฟเวอร์ไม่ได้ — ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง',
  auth_error: 'ข้อมูลเข้าสู่ระบบไม่ถูกต้องหรือการสมัครสมาชิกหมดอายุ',
  net_error_short: 'ติดต่อเซิร์ฟเวอร์ไม่ได้ — ตรวจสอบอินเทอร์เน็ต',
  del: 'ลบ', back: '‹ กลับ',
  home_live: 'ถ่ายทอดสด', home_movies: 'ภาพยนตร์', home_series: 'ซีรีส์', home_sport: 'กีฬา',
  search: 'ค้นหา', accounts: 'บัญชี', settings: 'การตั้งค่า',
  account_colon: 'บัญชี: ', expires_colon: 'หมดอายุ: ',
  lifetime: 'สมาชิกตลอดชีพ', lifetime_short: 'ตลอดชีพ',
  side_search_in: 'ค้นหาใน ', side_favs: 'รายการโปรด', side_history: 'ดูล่าสุด',
  side_latest: 'ล่าสุด', side_all: 'ทั้งหมด',
  no_items: 'ไม่มีรายการ', no_items_here: 'ไม่มีอะไรที่นี่',
  load_error: 'โหลดรายการไม่ได้ — ตรวจสอบการเชื่อมต่อ', retry: 'ลองอีกครั้ง',
  type_movie: 'ภาพยนตร์', type_series: 'ซีรีส์', type_episode: 'ตอน',
  episodes: 'ตอนทั้งหมด', episode_n: 'ตอนที่ ', no_episodes: 'ไม่มีตอนที่พร้อมให้ชม',
  season: 'ซีซัน ', ep_count_suffix: ' ตอน',
  eps_loading: 'กำลังโหลดตอน…', eps_error: 'โหลดตอนไม่ได้ — ตรวจสอบการเชื่อมต่อ',
  search_ph: 'พิมพ์ชื่อช่อง ภาพยนตร์ หรือซีรีส์…',
  search_here: 'ค้นหาที่นี่…',
  orient_label: 'การวางแนวหน้าจอ', orient_auto: 'อัตโนมัติ', orient_landscape: 'แนวนอน', orient_portrait: 'แนวตั้ง',
  search_prompt: 'พิมพ์คำเพื่อค้นหาช่อง ภาพยนตร์ และซีรีส์',
  search_loading: 'กำลังโหลดรายการ…', search_partial: 'ค้นหาเฉพาะส่วนที่โหลดแล้ว — เปิด «ทั้งหมด» เพื่อโหลดส่วนที่เหลือ', no_results: 'ไม่พบผลลัพธ์',
  no_saved_yet: 'ยังไม่มีบัญชีที่บันทึกไว้',
  exit_q: 'ต้องการออกจาก Wesal TV หรือไม่?', yes: 'ใช่', no: 'ไม่', confirm: 'ยืนยัน',
  player_hint: 'กดกลับเพื่อออกจากเครื่องเล่น',
  play_error: 'เล่นเนื้อหานี้ไม่ได้ — กดกลับแล้วลองอีกครั้ง',
  audio_only: 'ช่องเสียง — มีเสียงโดยไม่มีภาพ',
  live: 'สด', play: 'เล่น', pause: 'หยุดชั่วคราว',
  volume: 'ระดับเสียง', brightness: 'ความสว่าง', reset: 'รีเซ็ต',
  resumed_from: 'เล่นต่อจาก ',
  mini_shrink: 'ย่อ', mini_grow: 'ขยาย', mini_close: 'ปิด',
  set_general: 'ทั่วไป', set_player: 'เครื่องเล่น', set_playlist: 'รายการ', set_account: 'บัญชี',
  language: 'ภาษา', lang_value: 'ไทย',
  sections_visibility: 'แสดง / ซ่อนส่วนของหน้าแรก',
  vis_on: 'แสดงอยู่', vis_off: 'ซ่อนอยู่', on: 'เปิด', off: 'ปิด',
  skip_interval: 'ช่วงข้ามไปข้างหน้า / ถอยหลัง', seconds_word: 'วินาที',
  resume_watch: 'ดูต่อจากเดิม', history_enable: 'ประวัติการดู',
  clear_history: 'ล้างประวัติการดู', clear_favs: 'ล้างรายการโปรด', reset_app: 'รีเซ็ตแอป',
  confirm_clear_history: 'ล้างประวัติการดูทั้งหมด?',
  confirm_clear_favs: 'ลบทุกอย่างออกจากรายการโปรด?',
  confirm_reset: 'รีเซ็ตแอป? บัญชีและข้อมูลที่บันทึกไว้ทั้งหมดในอุปกรณ์นี้จะถูกลบ',
  done: 'เสร็จ', show_data: 'แสดงรายละเอียด', hide_data: 'ซ่อนรายละเอียด', saved_note: 'บันทึกแล้ว',
  edit_creds: 'แก้ไขชื่อผู้ใช้และรหัสผ่าน', exit_app: 'ออกจากแอป',
  logout: 'ออกจากระบบ', expiry_label: 'วันสิ้นสุดสมาชิก', account_label: 'บัญชี',
  version: 'เวอร์ชัน',
  greet_morning: 'สวัสดีตอนเช้า',
  greet_evening: 'สวัสดีตอนเย็น',
  reload: 'โหลดใหม่',
  continue_colon: 'ดูต่อ: ',
  contact_whatsapp: 'ติดต่อ WhatsApp',
  expiry_date_colon: 'วันหมดอายุ: ',
  side_recent: 'เพิ่มล่าสุด',
  sort_default: 'ค่าเริ่มต้น',
  sort_az: 'A-Z',
  pick_section: 'เลือกหมวด',
  scan_download: 'สแกนเพื่อดาวน์โหลดแอป',
  watch_now: 'ดูเลย',
  start_over: 'เริ่มใหม่'
},
pl: {
  loading: 'Ładowanie…', verifying: 'Sprawdzanie subskrypcji…', checking: 'Sprawdzanie…',
  accounts_sub: 'Wybierz konto, aby się zalogować, lub dodaj nowe',
  add_account: '+ Dodaj konto', no_accounts: 'Brak zapisanych kont — dodaj pierwsze konto przyciskiem poniżej',
  qr_caption: 'Zeskanuj, aby pobrać aplikację', add_account_title: 'Dodaj nowe konto',
  edit_account_title: 'Edytuj dane logowania', acc_name: 'Nazwa konta', server: 'Serwer',
  username: 'Nazwa użytkownika', password: 'Hasło', name_ph: 'np. Xtream',
  show: 'Pokaż', hide: 'Ukryj', save_enter: 'Zapisz i zaloguj', save: 'Zapisz',
  fill_all: 'Wypełnij wszystkie pola',
  name_lock_error: 'Nazwa konta musi brzmieć dokładnie „Wesal TV”, aby otworzyć nasz serwer',
  net_error: 'Nie można połączyć się z serwerem — sprawdź internet i spróbuj ponownie',
  auth_error: 'Błędne dane logowania lub wygasła subskrypcja',
  net_error_short: 'Nie można połączyć się z serwerem — sprawdź internet',
  del: 'Usuń', back: '‹ Wstecz',
  home_live: 'Na żywo', home_movies: 'Filmy', home_series: 'Seriale', home_sport: 'Sport',
  search: 'Szukaj', accounts: 'Konta', settings: 'Ustawienia',
  account_colon: 'Konto: ', expires_colon: 'Wygasa: ',
  lifetime: 'Subskrypcja dożywotnia', lifetime_short: 'Dożywotnia',
  side_search_in: 'Szukaj w ', side_favs: 'Ulubione', side_history: 'Ostatnio oglądane',
  side_latest: 'Najnowsze', side_all: 'Wszystkie',
  no_items: 'Brak elementów', no_items_here: 'Nic tu nie ma',
  load_error: 'Nie udało się wczytać list — sprawdź połączenie', retry: 'Spróbuj ponownie',
  type_movie: 'Film', type_series: 'Serial', type_episode: 'Odcinek',
  episodes: 'Odcinki', episode_n: 'Odcinek ', no_episodes: 'Brak dostępnych odcinków',
  season: 'Sezon ', ep_count_suffix: ' odcinków',
  eps_loading: 'Wczytywanie odcinków…', eps_error: 'Nie udało się wczytać odcinków — sprawdź połączenie',
  search_ph: 'Wpisz nazwę kanału, filmu lub serialu…',
  search_here: 'Szukaj tutaj…',
  orient_label: 'Orientacja ekranu', orient_auto: 'Auto', orient_landscape: 'Pozioma', orient_portrait: 'Pionowa',
  search_prompt: 'Wpisz słowo, aby przeszukać kanały, filmy i seriale',
  search_loading: 'Wczytywanie list…', search_partial: 'Przeszukiwane są tylko wczytane sekcje — otwórz „Wszystkie”, aby wczytać resztę', no_results: 'Brak wyników',
  no_saved_yet: 'Brak zapisanych kont',
  exit_q: 'Czy chcesz wyjść z Wesal TV?', yes: 'Tak', no: 'Nie', confirm: 'Potwierdź',
  player_hint: 'Wstecz, aby wyjść z odtwarzacza',
  play_error: 'Nie udało się odtworzyć tej treści — naciśnij Wstecz i spróbuj ponownie',
  audio_only: 'Kanał audio — dźwięk bez obrazu',
  live: 'NA ŻYWO', play: 'Odtwórz', pause: 'Pauza',
  volume: 'Głośność', brightness: 'Jasność', reset: 'Resetuj',
  resumed_from: 'Wznowiono od ',
  mini_shrink: 'Zmniejsz', mini_grow: 'Powiększ', mini_close: 'Zamknij',
  set_general: 'Ogólne', set_player: 'Odtwarzacz', set_playlist: 'Listy', set_account: 'Konto',
  language: 'Język', lang_value: 'Polski',
  sections_visibility: 'Pokaż / ukryj sekcje ekranu głównego',
  vis_on: 'Widoczna', vis_off: 'Ukryta', on: 'Wł.', off: 'Wył.',
  skip_interval: 'Interwał przewijania', seconds_word: 'sekund',
  resume_watch: 'Wznów odtwarzanie', history_enable: 'Historia oglądania',
  clear_history: 'Wyczyść historię', clear_favs: 'Wyczyść ulubione', reset_app: 'Zresetuj aplikację',
  confirm_clear_history: 'Wyczyścić całą historię oglądania?',
  confirm_clear_favs: 'Usunąć wszystko z ulubionych?',
  confirm_reset: 'Zresetować aplikację? Wszystkie zapisane konta i dane na tym urządzeniu zostaną usunięte',
  done: 'Gotowe', show_data: 'Pokaż dane', hide_data: 'Ukryj dane', saved_note: 'Zapisano',
  edit_creds: 'Edytuj nazwę użytkownika i hasło', exit_app: 'Wyjdź z aplikacji',
  logout: 'Wyloguj', expiry_label: 'Koniec subskrypcji', account_label: 'Konto',
  version: 'Wersja',
  greet_morning: 'Dzień dobry',
  greet_evening: 'Dobry wieczór',
  reload: 'Odśwież',
  continue_colon: 'Kontynuuj: ',
  contact_whatsapp: 'Kontakt WhatsApp',
  expiry_date_colon: 'Data wygaśnięcia: ',
  side_recent: 'Ostatnio dodane',
  sort_default: 'Domyślne',
  sort_az: 'A-Z',
  pick_section: 'Wybierz sekcję',
  scan_download: 'Zeskanuj, aby pobrać aplikację',
  watch_now: 'Oglądaj teraz',
  start_over: 'Od początku'
},
nl: {
  loading: 'Laden…', verifying: 'Abonnement controleren…', checking: 'Controleren…',
  accounts_sub: 'Kies een account om in te loggen, of voeg een nieuw account toe',
  add_account: '+ Account toevoegen', no_accounts: 'Geen opgeslagen accounts — voeg je eerste account toe met de knop hieronder',
  qr_caption: 'Scan om de app te downloaden', add_account_title: 'Nieuw account toevoegen',
  edit_account_title: 'Inloggegevens bewerken', acc_name: 'Accountnaam', server: 'Server',
  username: 'Gebruikersnaam', password: 'Wachtwoord', name_ph: 'bijv. Xtream',
  show: 'Tonen', hide: 'Verbergen', save_enter: 'Opslaan & inloggen', save: 'Opslaan',
  fill_all: 'Vul alle velden in',
  name_lock_error: 'De accountnaam moet precies „Wesal TV” zijn om onze server te openen',
  net_error: 'Kan de server niet bereiken — controleer je internet en probeer opnieuw',
  auth_error: 'Onjuiste inloggegevens of verlopen abonnement',
  net_error_short: 'Kan de server niet bereiken — controleer je internet',
  del: 'Verwijderen', back: '‹ Terug',
  home_live: 'Live', home_movies: 'Films', home_series: 'Series', home_sport: 'Sport',
  search: 'Zoeken', accounts: 'Accounts', settings: 'Instellingen',
  account_colon: 'Account: ', expires_colon: 'Verloopt: ',
  lifetime: 'Levenslang abonnement', lifetime_short: 'Levenslang',
  side_search_in: 'Zoeken in ', side_favs: 'Favorieten', side_history: 'Recent bekeken',
  side_latest: 'Nieuwste', side_all: 'Alles',
  no_items: 'Geen items', no_items_here: 'Hier is niets',
  load_error: 'Kon de lijsten niet laden — controleer de verbinding', retry: 'Opnieuw proberen',
  type_movie: 'Film', type_series: 'Serie', type_episode: 'Aflevering',
  episodes: 'Afleveringen', episode_n: 'Aflevering ', no_episodes: 'Geen afleveringen beschikbaar',
  season: 'Seizoen ', ep_count_suffix: ' afleveringen',
  eps_loading: 'Afleveringen laden…', eps_error: 'Kon de afleveringen niet laden — controleer de verbinding',
  search_ph: 'Typ de naam van een kanaal, film of serie…',
  search_here: 'Zoek hier…',
  orient_label: 'Schermoriëntatie', orient_auto: 'Auto', orient_landscape: 'Liggend', orient_portrait: 'Staand',
  search_prompt: 'Typ een woord om kanalen, films en series te doorzoeken',
  search_loading: 'Lijsten laden…', search_partial: 'Er wordt alleen in geladen secties gezocht — open „Alles” om de rest te laden', no_results: 'Geen resultaten',
  no_saved_yet: 'Nog geen accounts opgeslagen',
  exit_q: 'Wil je Wesal TV afsluiten?', yes: 'Ja', no: 'Nee', confirm: 'Bevestigen',
  player_hint: 'Terug om de speler te verlaten',
  play_error: 'Kon deze inhoud niet afspelen — druk op Terug en probeer opnieuw',
  audio_only: 'Audiokanaal — geluid zonder beeld',
  live: 'LIVE', play: 'Afspelen', pause: 'Pauze',
  volume: 'Volume', brightness: 'Helderheid', reset: 'Resetten',
  resumed_from: 'Hervat vanaf ',
  mini_shrink: 'Verkleinen', mini_grow: 'Vergroten', mini_close: 'Sluiten',
  set_general: 'Algemeen', set_player: 'Speler', set_playlist: 'Lijsten', set_account: 'Account',
  language: 'Taal', lang_value: 'Nederlands',
  sections_visibility: 'Home-secties tonen / verbergen',
  vis_on: 'Zichtbaar', vis_off: 'Verborgen', on: 'Aan', off: 'Uit',
  skip_interval: 'Interval vooruit / achteruit', seconds_word: 'seconden',
  resume_watch: 'Verder kijken', history_enable: 'Kijkgeschiedenis',
  clear_history: 'Geschiedenis wissen', clear_favs: 'Favorieten wissen', reset_app: 'App resetten',
  confirm_clear_history: 'De hele kijkgeschiedenis wissen?',
  confirm_clear_favs: 'Alles uit favorieten verwijderen?',
  confirm_reset: 'App resetten? Alle opgeslagen accounts en gegevens op dit apparaat worden verwijderd',
  done: 'Klaar', show_data: 'Gegevens tonen', hide_data: 'Gegevens verbergen', saved_note: 'Opgeslagen',
  edit_creds: 'Gebruikersnaam & wachtwoord bewerken', exit_app: 'App afsluiten',
  logout: 'Uitloggen', expiry_label: 'Einde abonnement', account_label: 'Account',
  version: 'Versie',
  greet_morning: 'Goedemorgen',
  greet_evening: 'Goedenavond',
  reload: 'Herladen',
  continue_colon: 'Verder kijken: ',
  contact_whatsapp: 'WhatsApp-contact',
  expiry_date_colon: 'Vervaldatum: ',
  side_recent: 'Recent toegevoegd',
  sort_default: 'Standaard',
  sort_az: 'A-Z',
  pick_section: 'Kies een sectie',
  scan_download: 'Scan om de app te downloaden',
  watch_now: 'Nu kijken',
  start_over: 'Opnieuw starten'
},
sv: {
  loading: 'Laddar…', verifying: 'Kontrollerar prenumerationen…', checking: 'Kontrollerar…',
  accounts_sub: 'Välj ett konto att logga in med, eller lägg till ett nytt',
  add_account: '+ Lägg till konto', no_accounts: 'Inga sparade konton — lägg till ditt första konto med knappen nedan',
  qr_caption: 'Skanna för att ladda ner appen', add_account_title: 'Lägg till nytt konto',
  edit_account_title: 'Redigera inloggningsuppgifter', acc_name: 'Kontonamn', server: 'Server',
  username: 'Användarnamn', password: 'Lösenord', name_ph: 't.ex. Xtream',
  show: 'Visa', hide: 'Dölj', save_enter: 'Spara & logga in', save: 'Spara',
  fill_all: 'Fyll i alla fält',
  name_lock_error: 'Kontonamnet måste vara exakt ”Wesal TV” för att öppna vår server',
  net_error: 'Kunde inte nå servern — kontrollera din anslutning och försök igen',
  auth_error: 'Fel inloggningsuppgifter eller utgången prenumeration',
  net_error_short: 'Kunde inte nå servern — kontrollera din anslutning',
  del: 'Ta bort', back: '‹ Tillbaka',
  home_live: 'Live', home_movies: 'Filmer', home_series: 'Serier', home_sport: 'Sport',
  search: 'Sök', accounts: 'Konton', settings: 'Inställningar',
  account_colon: 'Konto: ', expires_colon: 'Upphör: ',
  lifetime: 'Livstidsprenumeration', lifetime_short: 'Livstid',
  side_search_in: 'Sök i ', side_favs: 'Favoriter', side_history: 'Senast tittat',
  side_latest: 'Senaste', side_all: 'Alla',
  no_items: 'Inga objekt', no_items_here: 'Ingenting här',
  load_error: 'Kunde inte ladda listorna — kontrollera anslutningen', retry: 'Försök igen',
  type_movie: 'Film', type_series: 'Serie', type_episode: 'Avsnitt',
  episodes: 'Avsnitt', episode_n: 'Avsnitt ', no_episodes: 'Inga avsnitt tillgängliga',
  season: 'Säsong ', ep_count_suffix: ' avsnitt',
  eps_loading: 'Laddar avsnitt…', eps_error: 'Kunde inte ladda avsnitten — kontrollera anslutningen',
  search_ph: 'Skriv namnet på en kanal, film eller serie…',
  search_here: 'Sök här…',
  orient_label: 'Skärmorientering', orient_auto: 'Auto', orient_landscape: 'Liggande', orient_portrait: 'Stående',
  search_prompt: 'Skriv ett ord för att söka bland kanaler, filmer och serier',
  search_loading: 'Laddar listor…', search_partial: 'Söker bara i laddade avsnitt — öppna ”Alla” för att ladda resten', no_results: 'Inga träffar',
  no_saved_yet: 'Inga sparade konton ännu',
  exit_q: 'Vill du avsluta Wesal TV?', yes: 'Ja', no: 'Nej', confirm: 'Bekräfta',
  player_hint: 'Tillbaka för att lämna spelaren',
  play_error: 'Kunde inte spela upp det här innehållet — tryck på Tillbaka och försök igen',
  audio_only: 'Ljudkanal — ljud utan bild',
  live: 'LIVE', play: 'Spela', pause: 'Paus',
  volume: 'Volym', brightness: 'Ljusstyrka', reset: 'Återställ',
  resumed_from: 'Återupptog från ',
  mini_shrink: 'Förminska', mini_grow: 'Förstora', mini_close: 'Stäng',
  set_general: 'Allmänt', set_player: 'Spelare', set_playlist: 'Listor', set_account: 'Konto',
  language: 'Språk', lang_value: 'Svenska',
  sections_visibility: 'Visa / dölj sektioner på startskärmen',
  vis_on: 'Visas', vis_off: 'Dold', on: 'På', off: 'Av',
  skip_interval: 'Hoppintervall framåt / bakåt', seconds_word: 'sekunder',
  resume_watch: 'Fortsätt titta', history_enable: 'Tittarhistorik',
  clear_history: 'Rensa historik', clear_favs: 'Rensa favoriter', reset_app: 'Återställ appen',
  confirm_clear_history: 'Rensa hela tittarhistoriken?',
  confirm_clear_favs: 'Ta bort allt från favoriter?',
  confirm_reset: 'Återställ appen? Alla sparade konton och data på den här enheten raderas',
  done: 'Klart', show_data: 'Visa uppgifter', hide_data: 'Dölj uppgifter', saved_note: 'Sparat',
  edit_creds: 'Redigera användarnamn & lösenord', exit_app: 'Avsluta appen',
  logout: 'Logga ut', expiry_label: 'Prenumerationens slut', account_label: 'Konto',
  version: 'Version',
  greet_morning: 'God morgon',
  greet_evening: 'God kväll',
  reload: 'Ladda om',
  continue_colon: 'Fortsätt: ',
  contact_whatsapp: 'WhatsApp-kontakt',
  expiry_date_colon: 'Utgångsdatum: ',
  side_recent: 'Nyligen tillagda',
  sort_default: 'Standard',
  sort_az: 'A-Z',
  pick_section: 'Välj sektion',
  scan_download: 'Skanna för att ladda ner appen',
  watch_now: 'Titta nu',
  start_over: 'Börja om'
}
,
uk: {
  loading: 'Завантаження…', verifying: 'Перевірка підписки…', checking: 'Перевірка…',
  accounts_sub: 'Виберіть обліковий запис для входу або додайте новий',
  add_account: '+ Додати запис', no_accounts: 'Немає збережених записів — додайте перший за допомогою кнопки нижче',
  qr_caption: 'Відскануйте, щоб завантажити застосунок', add_account_title: 'Додати обліковий запис',
  edit_account_title: 'Змінити дані входу', acc_name: 'Назва запису', server: 'Сервер',
  username: 'Ім’я користувача', password: 'Пароль', name_ph: 'Напр.: Xtream',
  show: 'Показати', hide: 'Приховати', save_enter: 'Зберегти й увійти', save: 'Зберегти',
  fill_all: 'Заповніть усі поля',
  name_lock_error: 'Назва запису має бути точно «Wesal TV», щоб відкрити наш сервер',
  net_error: 'Не вдалося зв’язатися із сервером — перевірте інтернет і спробуйте ще раз',
  auth_error: 'Невірні дані входу або підписка завершилася',
  net_error_short: 'Не вдалося зв’язатися із сервером — перевірте інтернет',
  del: 'Видалити', back: '‹ Назад',
  home_live: 'ТБ наживо', home_movies: 'Фільми', home_series: 'Серіали', home_sport: 'Спорт',
  search: 'Пошук', accounts: 'Записи', settings: 'Налаштування',
  account_colon: 'Запис: ', expires_colon: 'Завершується: ',
  lifetime: 'Довічна підписка', lifetime_short: 'Довічно',
  side_search_in: 'Пошук у ', side_favs: 'Обране', side_history: 'Нещодавно переглянуте',
  side_latest: 'Найновіше', side_all: 'Усе',
  no_items: 'Немає елементів', no_items_here: 'Тут порожньо',
  load_error: 'Не вдалося завантажити списки — перевірте з’єднання', retry: 'Повторити',
  type_movie: 'Фільм', type_series: 'Серіал', type_episode: 'Серія',
  episodes: 'Серії', episode_n: 'Серія ', no_episodes: 'Немає доступних серій',
  season: 'Сезон ', ep_count_suffix: ' серій',
  eps_loading: 'Завантаження серій…', eps_error: 'Не вдалося завантажити серії — перевірте з’єднання',
  search_ph: 'Введіть назву каналу, фільму або серіалу…',
  search_here: 'Шукати тут…',
  orient_label: 'Орієнтація екрана', orient_auto: 'Авто', orient_landscape: 'Альбомна', orient_portrait: 'Книжкова',
  search_prompt: 'Введіть слово для пошуку каналів, фільмів і серіалів',
  search_loading: 'Завантаження списків…', search_partial: 'Пошук лише в завантажених розділах — відкрийте «Усе», щоб завантажити решту', no_results: 'Немає збігів',
  no_saved_yet: 'Ще немає збережених записів',
  exit_q: 'Вийти з Wesal TV?', yes: 'Так', no: 'Ні', confirm: 'Підтвердити',
  player_hint: 'Назад — вийти з плеєра',
  play_error: 'Не вдалося відтворити цей вміст — натисніть «Назад» і спробуйте ще раз',
  audio_only: 'Аудіоканал — звук без зображення',
  live: 'НАЖИВО', play: 'Грати', pause: 'Пауза',
  volume: 'Гучність', brightness: 'Яскравість', reset: 'Скинути',
  resumed_from: 'Продовжено з ',
  mini_shrink: 'Згорнути', mini_grow: 'Розгорнути', mini_close: 'Закрити',
  set_general: 'Загальні', set_player: 'Плеєр', set_playlist: 'Списки', set_account: 'Запис',
  language: 'Мова', lang_value: 'Українська',
  sections_visibility: 'Показати / приховати розділи головного екрана',
  vis_on: 'Показано', vis_off: 'Приховано', on: 'Увімк.', off: 'Вимк.',
  skip_interval: 'Інтервал перемотування', seconds_word: 'секунд',
  resume_watch: 'Продовжити перегляд', history_enable: 'Історія перегляду',
  clear_history: 'Очистити історію', clear_favs: 'Очистити обране', reset_app: 'Скинути застосунок',
  confirm_clear_history: 'Очистити всю історію перегляду?',
  confirm_clear_favs: 'Видалити все з обраного?',
  confirm_reset: 'Скинути застосунок? Усі збережені записи й дані на цьому пристрої буде видалено',
  done: 'Готово', show_data: 'Показати дані', hide_data: 'Приховати дані', saved_note: 'Збережено',
  edit_creds: 'Змінити ім’я користувача й пароль', exit_app: 'Вийти із застосунку',
  logout: 'Вийти', expiry_label: 'Кінець підписки', account_label: 'Запис',
  version: 'Версія',
  greet_morning: 'Доброго ранку',
  greet_evening: 'Доброго вечора',
  reload: 'Оновити',
  continue_colon: 'Продовжити: ',
  contact_whatsapp: 'Зв’язок у WhatsApp',
  expiry_date_colon: 'Дата закінчення: ',
  side_recent: 'Нещодавно додані',
  sort_default: 'За замовчуванням',
  sort_az: 'A-Z',
  pick_section: 'Оберіть розділ',
  scan_download: 'Скануйте, щоб завантажити додаток',
  watch_now: 'Дивитися',
  start_over: 'З початку'
},
el: {
  loading: 'Φόρτωση…', verifying: 'Επαλήθευση συνδρομής…', checking: 'Έλεγχος…',
  accounts_sub: 'Επιλέξτε έναν λογαριασμό για σύνδεση ή προσθέστε νέο',
  add_account: '+ Προσθήκη λογαριασμού', no_accounts: 'Δεν υπάρχουν αποθηκευμένοι λογαριασμοί — προσθέστε τον πρώτο σας από το κουμπί παρακάτω',
  qr_caption: 'Σαρώστε για λήψη της εφαρμογής', add_account_title: 'Προσθήκη νέου λογαριασμού',
  edit_account_title: 'Επεξεργασία στοιχείων σύνδεσης', acc_name: 'Όνομα λογαριασμού', server: 'Διακομιστής',
  username: 'Όνομα χρήστη', password: 'Κωδικός', name_ph: 'π.χ. Xtream',
  show: 'Εμφάνιση', hide: 'Απόκρυψη', save_enter: 'Αποθήκευση & σύνδεση', save: 'Αποθήκευση',
  fill_all: 'Συμπληρώστε όλα τα πεδία',
  name_lock_error: 'Το όνομα λογαριασμού πρέπει να είναι ακριβώς «Wesal TV» για να ανοίξει ο διακομιστής μας',
  net_error: 'Δεν ήταν δυνατή η επικοινωνία με τον διακομιστή — ελέγξτε το διαδίκτυο και δοκιμάστε ξανά',
  auth_error: 'Λάθος στοιχεία σύνδεσης ή ληγμένη συνδρομή',
  net_error_short: 'Δεν ήταν δυνατή η επικοινωνία με τον διακομιστή — ελέγξτε το διαδίκτυο',
  del: 'Διαγραφή', back: '‹ Πίσω',
  home_live: 'Ζωντανά', home_movies: 'Ταινίες', home_series: 'Σειρές', home_sport: 'Αθλητικά',
  search: 'Αναζήτηση', accounts: 'Λογαριασμοί', settings: 'Ρυθμίσεις',
  account_colon: 'Λογαριασμός: ', expires_colon: 'Λήγει: ',
  lifetime: 'Συνδρομή εφ’ όρου ζωής', lifetime_short: 'Εφ’ όρου ζωής',
  side_search_in: 'Αναζήτηση σε ', side_favs: 'Αγαπημένα', side_history: 'Πρόσφατα',
  side_latest: 'Νεότερα', side_all: 'Όλα',
  no_items: 'Δεν υπάρχουν στοιχεία', no_items_here: 'Δεν υπάρχει τίποτα εδώ',
  load_error: 'Δεν ήταν δυνατή η φόρτωση των λιστών — ελέγξτε τη σύνδεση', retry: 'Δοκιμή ξανά',
  type_movie: 'Ταινία', type_series: 'Σειρά', type_episode: 'Επεισόδιο',
  episodes: 'Επεισόδια', episode_n: 'Επεισόδιο ', no_episodes: 'Δεν υπάρχουν διαθέσιμα επεισόδια',
  season: 'Σεζόν ', ep_count_suffix: ' επεισόδια',
  eps_loading: 'Φόρτωση επεισοδίων…', eps_error: 'Δεν ήταν δυνατή η φόρτωση επεισοδίων — ελέγξτε τη σύνδεση',
  search_ph: 'Πληκτρολογήστε όνομα καναλιού, ταινίας ή σειράς…',
  search_here: 'Αναζήτηση εδώ…',
  orient_label: 'Προσανατολισμός οθόνης', orient_auto: 'Αυτόματο', orient_landscape: 'Οριζόντιο', orient_portrait: 'Κατακόρυφο',
  search_prompt: 'Πληκτρολογήστε μια λέξη για αναζήτηση σε κανάλια, ταινίες και σειρές',
  search_loading: 'Φόρτωση λιστών…', search_partial: 'Η αναζήτηση καλύπτει μόνο τις φορτωμένες ενότητες — ανοίξτε «Όλα» για να φορτώσετε τις υπόλοιπες', no_results: 'Δεν υπάρχουν αποτελέσματα',
  no_saved_yet: 'Δεν υπάρχουν ακόμη αποθηκευμένοι λογαριασμοί',
  exit_q: 'Θέλετε να βγείτε από το Wesal TV;', yes: 'Ναι', no: 'Όχι', confirm: 'Επιβεβαίωση',
  player_hint: 'Πίσω για έξοδο από το πρόγραμμα αναπαραγωγής',
  play_error: 'Δεν ήταν δυνατή η αναπαραγωγή αυτού του περιεχομένου — πατήστε Πίσω και δοκιμάστε ξανά',
  audio_only: 'Κανάλι ήχου — ήχος χωρίς εικόνα',
  live: 'ΖΩΝΤΑΝΑ', play: 'Αναπαραγωγή', pause: 'Παύση',
  volume: 'Ένταση', brightness: 'Φωτεινότητα', reset: 'Επαναφορά',
  resumed_from: 'Συνέχεια από ',
  mini_shrink: 'Σμίκρυνση', mini_grow: 'Μεγέθυνση', mini_close: 'Κλείσιμο',
  set_general: 'Γενικά', set_player: 'Αναπαραγωγή', set_playlist: 'Λίστες', set_account: 'Λογαριασμός',
  language: 'Γλώσσα', lang_value: 'Ελληνικά',
  sections_visibility: 'Εμφάνιση / απόκρυψη ενοτήτων αρχικής',
  vis_on: 'Εμφανής', vis_off: 'Κρυφή', on: 'Ενεργό', off: 'Ανενεργό',
  skip_interval: 'Διάστημα παράλειψης', seconds_word: 'δευτερόλεπτα',
  resume_watch: 'Συνέχιση αναπαραγωγής', history_enable: 'Ιστορικό παρακολούθησης',
  clear_history: 'Εκκαθάριση ιστορικού', clear_favs: 'Εκκαθάριση αγαπημένων', reset_app: 'Επαναφορά εφαρμογής',
  confirm_clear_history: 'Εκκαθάριση όλου του ιστορικού παρακολούθησης;',
  confirm_clear_favs: 'Αφαίρεση όλων από τα αγαπημένα;',
  confirm_reset: 'Επαναφορά εφαρμογής; Όλοι οι αποθηκευμένοι λογαριασμοί και τα δεδομένα σε αυτή τη συσκευή θα διαγραφούν',
  done: 'Έγινε', show_data: 'Εμφάνιση στοιχείων', hide_data: 'Απόκρυψη στοιχείων', saved_note: 'Αποθηκεύτηκε',
  edit_creds: 'Επεξεργασία ονόματος χρήστη & κωδικού', exit_app: 'Έξοδος από την εφαρμογή',
  logout: 'Αποσύνδεση', expiry_label: 'Λήξη συνδρομής', account_label: 'Λογαριασμός',
  version: 'Έκδοση',
  greet_morning: 'Καλημέρα',
  greet_evening: 'Καλησπέρα',
  reload: 'Ανανέωση',
  continue_colon: 'Συνέχεια: ',
  contact_whatsapp: 'Επικοινωνία WhatsApp',
  expiry_date_colon: 'Ημ. λήξης: ',
  side_recent: 'Πρόσφατες προσθήκες',
  sort_default: 'Προεπιλογή',
  sort_az: 'A-Z',
  pick_section: 'Επιλέξτε ενότητα',
  scan_download: 'Σαρώστε για λήψη της εφαρμογής',
  watch_now: 'Δείτε τώρα',
  start_over: 'Από την αρχή'
},
ro: {
  loading: 'Se încarcă…', verifying: 'Se verifică abonamentul…', checking: 'Se verifică…',
  accounts_sub: 'Alegeți un cont pentru autentificare sau adăugați unul nou',
  add_account: '+ Adaugă cont', no_accounts: 'Niciun cont salvat — adăugați primul cont cu butonul de mai jos',
  qr_caption: 'Scanați pentru a descărca aplicația', add_account_title: 'Adaugă un cont nou',
  edit_account_title: 'Editați datele de autentificare', acc_name: 'Numele contului', server: 'Server',
  username: 'Nume de utilizator', password: 'Parolă', name_ph: 'Ex.: Xtream',
  show: 'Arată', hide: 'Ascunde', save_enter: 'Salvează & autentifică-te', save: 'Salvează',
  fill_all: 'Completați toate câmpurile',
  name_lock_error: 'Numele contului trebuie să fie exact „Wesal TV” pentru a deschide serverul nostru',
  net_error: 'Serverul nu poate fi contactat — verificați internetul și încercați din nou',
  auth_error: 'Date de autentificare greșite sau abonament expirat',
  net_error_short: 'Serverul nu poate fi contactat — verificați internetul',
  del: 'Șterge', back: '‹ Înapoi',
  home_live: 'Live', home_movies: 'Filme', home_series: 'Seriale', home_sport: 'Sport',
  search: 'Căutare', accounts: 'Conturi', settings: 'Setări',
  account_colon: 'Cont: ', expires_colon: 'Expiră: ',
  lifetime: 'Abonament pe viață', lifetime_short: 'Pe viață',
  side_search_in: 'Caută în ', side_favs: 'Favorite', side_history: 'Vizionate recent',
  side_latest: 'Cele mai noi', side_all: 'Toate',
  no_items: 'Niciun element', no_items_here: 'Nimic aici',
  load_error: 'Listele nu au putut fi încărcate — verificați conexiunea', retry: 'Încercați din nou',
  type_movie: 'Film', type_series: 'Serial', type_episode: 'Episod',
  episodes: 'Episoade', episode_n: 'Episodul ', no_episodes: 'Niciun episod disponibil',
  season: 'Sezonul ', ep_count_suffix: ' episoade',
  eps_loading: 'Se încarcă episoadele…', eps_error: 'Episoadele nu au putut fi încărcate — verificați conexiunea',
  search_ph: 'Scrieți numele unui canal, film sau serial…',
  search_here: 'Caută aici…',
  orient_label: 'Orientarea ecranului', orient_auto: 'Auto', orient_landscape: 'Peisaj', orient_portrait: 'Portret',
  search_prompt: 'Scrieți un cuvânt pentru a căuta în canale, filme și seriale',
  search_loading: 'Se încarcă listele…', search_partial: 'Căutarea acoperă doar secțiunile încărcate — deschideți „Toate” pentru restul', no_results: 'Niciun rezultat',
  no_saved_yet: 'Niciun cont salvat încă',
  exit_q: 'Doriți să ieșiți din Wesal TV?', yes: 'Da', no: 'Nu', confirm: 'Confirmă',
  player_hint: 'Înapoi pentru a ieși din player',
  play_error: 'Acest conținut nu a putut fi redat — apăsați Înapoi și încercați din nou',
  audio_only: 'Canal audio — sunet fără imagine',
  live: 'LIVE', play: 'Redă', pause: 'Pauză',
  volume: 'Volum', brightness: 'Luminozitate', reset: 'Resetează',
  resumed_from: 'Reluat de la ',
  mini_shrink: 'Micșorare', mini_grow: 'Mărire', mini_close: 'Închide',
  set_general: 'General', set_player: 'Player', set_playlist: 'Liste', set_account: 'Cont',
  language: 'Limbă', lang_value: 'Română',
  sections_visibility: 'Arată / ascunde secțiunile de acasă',
  vis_on: 'Vizibilă', vis_off: 'Ascunsă', on: 'Pornit', off: 'Oprit',
  skip_interval: 'Interval de salt înainte / înapoi', seconds_word: 'secunde',
  resume_watch: 'Continuă vizionarea', history_enable: 'Istoric vizionări',
  clear_history: 'Șterge istoricul', clear_favs: 'Șterge favoritele', reset_app: 'Resetează aplicația',
  confirm_clear_history: 'Ștergeți tot istoricul de vizionare?',
  confirm_clear_favs: 'Eliminați totul din favorite?',
  confirm_reset: 'Resetați aplicația? Toate conturile și datele salvate pe acest dispozitiv vor fi șterse',
  done: 'Gata', show_data: 'Arată detaliile', hide_data: 'Ascunde detaliile', saved_note: 'Salvat',
  edit_creds: 'Editați utilizatorul și parola', exit_app: 'Ieși din aplicație',
  logout: 'Deconectare', expiry_label: 'Sfârșitul abonamentului', account_label: 'Cont',
  version: 'Versiune',
  greet_morning: 'Bună dimineața',
  greet_evening: 'Bună seara',
  reload: 'Reîncarcă',
  continue_colon: 'Continuă: ',
  contact_whatsapp: 'Contact WhatsApp',
  expiry_date_colon: 'Data expirării: ',
  side_recent: 'Adăugate recent',
  sort_default: 'Implicit',
  sort_az: 'A-Z',
  pick_section: 'Alege o secțiune',
  scan_download: 'Scanează pentru a descărca aplicația',
  watch_now: 'Vizionează acum',
  start_over: 'De la început'
},
hu: {
  loading: 'Betöltés…', verifying: 'Előfizetés ellenőrzése…', checking: 'Ellenőrzés…',
  accounts_sub: 'Válasszon fiókot a bejelentkezéshez, vagy adjon hozzá újat',
  add_account: '+ Fiók hozzáadása', no_accounts: 'Nincsenek mentett fiókok — adja hozzá az elsőt az alábbi gombbal',
  qr_caption: 'Olvassa be az alkalmazás letöltéséhez', add_account_title: 'Új fiók hozzáadása',
  edit_account_title: 'Bejelentkezési adatok szerkesztése', acc_name: 'Fiók neve', server: 'Szerver',
  username: 'Felhasználónév', password: 'Jelszó', name_ph: 'Pl.: Xtream',
  show: 'Mutat', hide: 'Elrejt', save_enter: 'Mentés & bejelentkezés', save: 'Mentés',
  fill_all: 'Töltse ki az összes mezőt',
  name_lock_error: 'A fiók nevének pontosan „Wesal TV”-nek kell lennie a szerverünk megnyitásához',
  net_error: 'A szerver nem érhető el — ellenőrizze az internetet, és próbálja újra',
  auth_error: 'Hibás bejelentkezési adatok vagy lejárt előfizetés',
  net_error_short: 'A szerver nem érhető el — ellenőrizze az internetet',
  del: 'Törlés', back: '‹ Vissza',
  home_live: 'Élő', home_movies: 'Filmek', home_series: 'Sorozatok', home_sport: 'Sport',
  search: 'Keresés', accounts: 'Fiókok', settings: 'Beállítások',
  account_colon: 'Fiók: ', expires_colon: 'Lejár: ',
  lifetime: 'Élethosszig tartó előfizetés', lifetime_short: 'Élethosszig',
  side_search_in: 'Keresés itt: ', side_favs: 'Kedvencek', side_history: 'Nemrég nézett',
  side_latest: 'Legújabb', side_all: 'Összes',
  no_items: 'Nincsenek elemek', no_items_here: 'Itt nincs semmi',
  load_error: 'A listák nem tölthetők be — ellenőrizze a kapcsolatot', retry: 'Újra',
  type_movie: 'Film', type_series: 'Sorozat', type_episode: 'Epizód',
  episodes: 'Epizódok', episode_n: 'Epizód ', no_episodes: 'Nincsenek elérhető epizódok',
  season: 'Évad ', ep_count_suffix: ' epizód',
  eps_loading: 'Epizódok betöltése…', eps_error: 'Az epizódok nem tölthetők be — ellenőrizze a kapcsolatot',
  search_ph: 'Írja be egy csatorna, film vagy sorozat nevét…',
  search_here: 'Keresés itt…',
  orient_label: 'Képernyő tájolása', orient_auto: 'Auto', orient_landscape: 'Fekvő', orient_portrait: 'Álló',
  search_prompt: 'Írjon be egy szót a csatornák, filmek és sorozatok kereséséhez',
  search_loading: 'Listák betöltése…', search_partial: 'A keresés csak a betöltött részekre terjed ki — a többihez nyissa meg az „Összes” részt', no_results: 'Nincs találat',
  no_saved_yet: 'Még nincsenek mentett fiókok',
  exit_q: 'Ki szeretne lépni a Wesal TV-ből?', yes: 'Igen', no: 'Nem', confirm: 'Megerősítés',
  player_hint: 'Vissza a lejátszóból való kilépéshez',
  play_error: 'Ez a tartalom nem játszható le — nyomja meg a Vissza gombot, és próbálja újra',
  audio_only: 'Hangcsatorna — hang kép nélkül',
  live: 'ÉLŐ', play: 'Lejátszás', pause: 'Szünet',
  volume: 'Hangerő', brightness: 'Fényerő', reset: 'Visszaállítás',
  resumed_from: 'Folytatva innen: ',
  mini_shrink: 'Kicsinyítés', mini_grow: 'Nagyítás', mini_close: 'Bezárás',
  set_general: 'Általános', set_player: 'Lejátszó', set_playlist: 'Listák', set_account: 'Fiók',
  language: 'Nyelv', lang_value: 'Magyar',
  sections_visibility: 'Kezdőrészek mutatása / elrejtése',
  vis_on: 'Látható', vis_off: 'Rejtett', on: 'Be', off: 'Ki',
  skip_interval: 'Ugrási időköz előre / hátra', seconds_word: 'másodperc',
  resume_watch: 'Nézás folytatása', history_enable: 'Nézési előzmények',
  clear_history: 'Előzmények törlése', clear_favs: 'Kedvencek törlése', reset_app: 'Alkalmazás visszaállítása',
  confirm_clear_history: 'Törli az összes nézesi előzményt?',
  confirm_clear_favs: 'Eltávolít mindent a kedvencekből?',
  confirm_reset: 'Visszaállítja az alkalmazást? Az eszközön mentett összes fiók és adat törlődik',
  done: 'Kész', show_data: 'Adatok mutatása', hide_data: 'Adatok elrejtése', saved_note: 'Mentve',
  edit_creds: 'Felhasználónév és jelszó szerkesztése', exit_app: 'Kilépés az alkalmazásból',
  logout: 'Kijelentkezés', expiry_label: 'Előfizetés vége', account_label: 'Fiók',
  version: 'Verzió',
  greet_morning: 'Jó reggelt',
  greet_evening: 'Jó estét',
  reload: 'Frissítés',
  continue_colon: 'Folytatás: ',
  contact_whatsapp: 'WhatsApp kapcsolat',
  expiry_date_colon: 'Lejárat: ',
  side_recent: 'Nemrég hozzáadva',
  sort_default: 'Alapértelmezett',
  sort_az: 'A-Z',
  pick_section: 'Válassz szekciót',
  scan_download: 'Olvasd be az app letöltéséhez',
  watch_now: 'Nézd meg most',
  start_over: 'Elejéről'
},
cs: {
  loading: 'Načítání…', verifying: 'Ověřování předplatného…', checking: 'Kontrola…',
  accounts_sub: 'Vyberte účet k přihlášení, nebo přidejte nový',
  add_account: '+ Přidat účet', no_accounts: 'Žádné uložené účty — přidejte první účet tlačítkem níže',
  qr_caption: 'Naskenujte pro stažení aplikace', add_account_title: 'Přidat nový účet',
  edit_account_title: 'Upravit přihlašovací údaje', acc_name: 'Název účtu', server: 'Server',
  username: 'Uživatelské jméno', password: 'Heslo', name_ph: 'např. Xtream',
  show: 'Zobrazit', hide: 'Skrýt', save_enter: 'Uložit a přihlásit se', save: 'Uložit',
  fill_all: 'Vyplňte všechna pole',
  name_lock_error: 'Název účtu musí být přesně „Wesal TV”, aby se otevřel náš server',
  net_error: 'Server se nepodařilo kontaktovat — zkontrolujte internet a zkuste to znovu',
  auth_error: 'Nesprávné přihlašovací údaje nebo vypršelé předplatné',
  net_error_short: 'Server se nepodařilo kontaktovat — zkontrolujte internet',
  del: 'Smazat', back: '‹ Zpět',
  home_live: 'Živě', home_movies: 'Filmy', home_series: 'Seriály', home_sport: 'Sport',
  search: 'Hledat', accounts: 'Účty', settings: 'Nastavení',
  account_colon: 'Účet: ', expires_colon: 'Vyprší: ',
  lifetime: 'Doživotní předplatné', lifetime_short: 'Doživotní',
  side_search_in: 'Hledat v ', side_favs: 'Oblíbené', side_history: 'Nedávno sledované',
  side_latest: 'Nejnovější', side_all: 'Vše',
  no_items: 'Žádné položky', no_items_here: 'Tady nic není',
  load_error: 'Seznamy se nepodařilo načíst — zkontrolujte připojení', retry: 'Zkusit znovu',
  type_movie: 'Film', type_series: 'Seriál', type_episode: 'Epizoda',
  episodes: 'Epizody', episode_n: 'Epizoda ', no_episodes: 'Žádné dostupné epizody',
  season: 'Série ', ep_count_suffix: ' epizod',
  eps_loading: 'Načítání epizod…', eps_error: 'Epizody se nepodařilo načíst — zkontrolujte připojení',
  search_ph: 'Zadejte název kanálu, filmu nebo seriálu…',
  search_here: 'Hledat zde…',
  orient_label: 'Orientace obrazovky', orient_auto: 'Auto', orient_landscape: 'Na šířku', orient_portrait: 'Na výšku',
  search_prompt: 'Zadejte slovo pro hledání v kanálech, filmech a seriálech',
  search_loading: 'Načítání seznamů…', search_partial: 'Hledá se jen v načtených částech — otevřete „Vše” pro načtení zbytku', no_results: 'Žádné výsledky',
  no_saved_yet: 'Zatím žádné uložené účty',
  exit_q: 'Chcete ukončit Wesal TV?', yes: 'Ano', no: 'Ne', confirm: 'Potvrdit',
  player_hint: 'Zpět pro ukončení přehrávače',
  play_error: 'Tento obsah se nepodařilo přehrát — stiskněte Zpět a zkuste to znovu',
  audio_only: 'Zvukový kanál — zvuk bez obrazu',
  live: 'ŽIVĚ', play: 'Přehrát', pause: 'Pauza',
  volume: 'Hlasitost', brightness: 'Jas', reset: 'Resetovat',
  resumed_from: 'Pokračuje od ',
  mini_shrink: 'Zmenšit', mini_grow: 'Zvětšit', mini_close: 'Zavřít',
  set_general: 'Obecné', set_player: 'Přehrávač', set_playlist: 'Seznamy', set_account: 'Účet',
  language: 'Jazyk', lang_value: 'Čeština',
  sections_visibility: 'Zobrazit / skrýt části domovské obrazovky',
  vis_on: 'Zobrazená', vis_off: 'Skrytá', on: 'Zapnuto', off: 'Vypnuto',
  skip_interval: 'Interval přeskakování', seconds_word: 'sekund',
  resume_watch: 'Pokračovat v přehrávání', history_enable: 'Historie sledování',
  clear_history: 'Vymazat historii', clear_favs: 'Vymazat oblíbené', reset_app: 'Resetovat aplikaci',
  confirm_clear_history: 'Vymazat celou historii sledování?',
  confirm_clear_favs: 'Odebrat vše z oblíbených?',
  confirm_reset: 'Resetovat aplikaci? Všechny uložené účty a data v tomto zařízení budou smazány',
  done: 'Hotovo', show_data: 'Zobrazit údaje', hide_data: 'Skrýt údaje', saved_note: 'Uloženo',
  edit_creds: 'Upravit jméno a heslo', exit_app: 'Ukončit aplikaci',
  logout: 'Odhlásit se', expiry_label: 'Konec předplatného', account_label: 'Účet',
  version: 'Verze',
  greet_morning: 'Dobré ráno',
  greet_evening: 'Dobrý večer',
  reload: 'Načíst znovu',
  continue_colon: 'Pokračovat: ',
  contact_whatsapp: 'Kontakt WhatsApp',
  expiry_date_colon: 'Platnost do: ',
  side_recent: 'Nedávno přidané',
  sort_default: 'Výchozí',
  sort_az: 'A-Z',
  pick_section: 'Vyberte sekci',
  scan_download: 'Naskenujte pro stažení aplikace',
  watch_now: 'Sledovat nyní',
  start_over: 'Od začátku'
}
,
da: {
  loading: 'Indlæser…', verifying: 'Kontrollerer abonnement…', checking: 'Kontrollerer…',
  accounts_sub: 'Vælg en konto for at logge ind, eller tilføj en ny',
  add_account: '+ Tilføj konto', no_accounts: 'Ingen gemte konti — tilføj din første konto med knappen nedenfor',
  qr_caption: 'Scan for at downloade appen', add_account_title: 'Tilføj ny konto',
  edit_account_title: 'Rediger loginoplysninger', acc_name: 'Kontonavn', server: 'Server',
  username: 'Brugernavn', password: 'Adgangskode', name_ph: 'f.eks. Xtream',
  show: 'Vis', hide: 'Skjul', save_enter: 'Gem & log ind', save: 'Gem',
  fill_all: 'Udfyld alle felter',
  name_lock_error: 'Kontonavnet skal være præcis „Wesal TV” for at åbne vores server',
  net_error: 'Kunne ikke kontakte serveren — tjek din internetforbindelse og prøv igen',
  auth_error: 'Forkerte loginoplysninger eller udløbet abonnement',
  net_error_short: 'Kunne ikke kontakte serveren — tjek din internetforbindelse',
  del: 'Slet', back: '‹ Tilbage',
  home_live: 'Live', home_movies: 'Film', home_series: 'Serier', home_sport: 'Sport',
  search: 'Søg', accounts: 'Konti', settings: 'Indstillinger',
  account_colon: 'Konto: ', expires_colon: 'Udløber: ',
  lifetime: 'Livstidsabonnement', lifetime_short: 'Livstid',
  side_search_in: 'Søg i ', side_favs: 'Favoritter', side_history: 'Senest set',
  side_latest: 'Nyeste', side_all: 'Alle',
  no_items: 'Ingen elementer', no_items_here: 'Intet her',
  load_error: 'Kunne ikke indlæse listerne — tjek forbindelsen', retry: 'Prøv igen',
  type_movie: 'Film', type_series: 'Serie', type_episode: 'Afsnit',
  episodes: 'Afsnit', episode_n: 'Afsnit ', no_episodes: 'Ingen tilgængelige afsnit',
  season: 'Sæson ', ep_count_suffix: ' afsnit',
  eps_loading: 'Indlæser afsnit…', eps_error: 'Kunne ikke indlæse afsnittene — tjek forbindelsen',
  search_ph: 'Skriv navnet på en kanal, film eller serie…',
  search_here: 'Søg her…',
  orient_label: 'Skærmretning', orient_auto: 'Auto', orient_landscape: 'Liggende', orient_portrait: 'Stående',
  search_prompt: 'Skriv et ord for at søge i kanaler, film og serier',
  search_loading: 'Indlæser lister…', search_partial: 'Der søges kun i de indlæste afsnit — åbn „Alle” for at indlæse resten', no_results: 'Ingen resultater',
  no_saved_yet: 'Ingen gemte konti endnu',
  exit_q: 'Vil du afslutte Wesal TV?', yes: 'Ja', no: 'Nej', confirm: 'Bekræft',
  player_hint: 'Tilbage for at forlade afspilleren',
  play_error: 'Kunne ikke afspille dette indhold — tryk på Tilbage og prøv igen',
  audio_only: 'Lydkanal — lyd uden billede',
  live: 'LIVE', play: 'Afspil', pause: 'Pause',
  volume: 'Lydstyrke', brightness: 'Lysstyrke', reset: 'Nulstil',
  resumed_from: 'Genoptaget fra ',
  mini_shrink: 'Formindsk', mini_grow: 'Forstør', mini_close: 'Luk',
  set_general: 'Generelt', set_player: 'Afspiller', set_playlist: 'Lister', set_account: 'Konto',
  language: 'Sprog', lang_value: 'Dansk',
  sections_visibility: 'Vis / skjul sektioner på startskærmen',
  vis_on: 'Vist', vis_off: 'Skjult', on: 'Til', off: 'Fra',
  skip_interval: 'Springinterval frem / tilbage', seconds_word: 'sekunder',
  resume_watch: 'Fortsæt afspilning', history_enable: 'Afspilningshistorik',
  clear_history: 'Ryd historik', clear_favs: 'Ryd favoritter', reset_app: 'Nulstil appen',
  confirm_clear_history: 'Ryd hele afspilningshistorikken?',
  confirm_clear_favs: 'Fjern alt fra favoritter?',
  confirm_reset: 'Nulstil appen? Alle gemte konti og data på denne enhed slettes',
  done: 'Færdig', show_data: 'Vis oplysninger', hide_data: 'Skjul oplysninger', saved_note: 'Gemt',
  edit_creds: 'Rediger brugernavn & adgangskode', exit_app: 'Afslut appen',
  logout: 'Log ud', expiry_label: 'Abonnementets slutning', account_label: 'Konto',
  version: 'Version',
  greet_morning: 'Godmorgen',
  greet_evening: 'Godaften',
  reload: 'Genindlæs',
  continue_colon: 'Fortsæt: ',
  contact_whatsapp: 'WhatsApp-kontakt',
  expiry_date_colon: 'Udløbsdato: ',
  side_recent: 'Nyligt tilføjet',
  sort_default: 'Standard',
  sort_az: 'A-Z',
  pick_section: 'Vælg sektion',
  scan_download: 'Scan for at downloade appen',
  watch_now: 'Se nu',
  start_over: 'Forfra'
},
fi: {
  loading: 'Ladataan…', verifying: 'Tarkistetaan tilausta…', checking: 'Tarkistetaan…',
  accounts_sub: 'Valitse tili kirjautuaksesi tai lisää uusi',
  add_account: '+ Lisää tili', no_accounts: 'Ei tallennettuja tilejä — lisää ensimmäinen tilisi alla olevalla painikkeella',
  qr_caption: 'Skannaa ladataksesi sovelluksen', add_account_title: 'Lisää uusi tili',
  edit_account_title: 'Muokkaa kirjautumistietoja', acc_name: 'Tilin nimi', server: 'Palvelin',
  username: 'Käyttäjänimi', password: 'Salasana', name_ph: 'esim. Xtream',
  show: 'Näytä', hide: 'Piilota', save_enter: 'Tallenna & kirjaudu', save: 'Tallenna',
  fill_all: 'Täytä kaikki kentät',
  name_lock_error: 'Tilin nimen on oltava täsmälleen ”Wesal TV”, jotta palvelimemme avautuu',
  net_error: 'Palvelimeen ei saatu yhteyttä — tarkista internet ja yritä uudelleen',
  auth_error: 'Väärät kirjautumistiedot tai tilaus on päättynyt',
  net_error_short: 'Palvelimeen ei saatu yhteyttä — tarkista internet',
  del: 'Poista', back: '‹ Takaisin',
  home_live: 'Live', home_movies: 'Elokuvat', home_series: 'Sarjat', home_sport: 'Urheilu',
  search: 'Haku', accounts: 'Tilit', settings: 'Asetukset',
  account_colon: 'Tili: ', expires_colon: 'Päättyy: ',
  lifetime: 'Elinikäinen tilaus', lifetime_short: 'Elinikäinen',
  side_search_in: 'Hae täältä: ', side_favs: 'Suosikit', side_history: 'Viimeksi katsotut',
  side_latest: 'Uusimmat', side_all: 'Kaikki',
  no_items: 'Ei kohteita', no_items_here: 'Täällä ei ole mitään',
  load_error: 'Listoja ei voitu ladata — tarkista yhteys', retry: 'Yritä uudelleen',
  type_movie: 'Elokuva', type_series: 'Sarja', type_episode: 'Jakso',
  episodes: 'Jaksot', episode_n: 'Jakso ', no_episodes: 'Ei saatavilla olevia jaksoja',
  season: 'Kausi ', ep_count_suffix: ' jaksoa',
  eps_loading: 'Ladataan jaksoja…', eps_error: 'Jaksoja ei voitu ladata — tarkista yhteys',
  search_ph: 'Kirjoita kanavan, elokuvan tai sarjan nimi…',
  search_here: 'Hae täältä…',
  orient_label: 'Näytön suunta', orient_auto: 'Auto', orient_landscape: 'Vaaka', orient_portrait: 'Pysty',
  search_prompt: 'Kirjoita sana hakeaksesi kanavista, elokuvista ja sarjoista',
  search_loading: 'Ladataan listoja…', search_partial: 'Haku kattaa vain ladatut osiot — avaa ”Kaikki” ladataksesi loput', no_results: 'Ei tuloksia',
  no_saved_yet: 'Ei vielä tallennettuja tilejä',
  exit_q: 'Haluatko poistua Wesal TV:stä?', yes: 'Kyllä', no: 'Ei', confirm: 'Vahvista',
  player_hint: 'Takaisin poistuu soittimesta',
  play_error: 'Tätä sisältöä ei voitu toistaa — paina Takaisin ja yritä uudelleen',
  audio_only: 'Äänikanava — ääni ilman kuvaa',
  live: 'LIVE', play: 'Toista', pause: 'Tauko',
  volume: 'Äänenvoimakkuus', brightness: 'Kirkkaus', reset: 'Nollaa',
  resumed_from: 'Jatkettiin kohdasta ',
  mini_shrink: 'Pienennä', mini_grow: 'Suurenna', mini_close: 'Sulje',
  set_general: 'Yleiset', set_player: 'Soitin', set_playlist: 'Listat', set_account: 'Tili',
  language: 'Kieli', lang_value: 'Suomi',
  sections_visibility: 'Näytä / piilota aloituksen osiot',
  vis_on: 'Näkyvissä', vis_off: 'Piilotettu', on: 'Päällä', off: 'Pois',
  skip_interval: 'Ohitusväli eteen / taakse', seconds_word: 'sekuntia',
  resume_watch: 'Jatka toistoa', history_enable: 'Katseluhistoria',
  clear_history: 'Tyhjennä historia', clear_favs: 'Tyhjennä suosikit', reset_app: 'Nollaa sovellus',
  confirm_clear_history: 'Tyhjennetäänkö koko katseluhistoria?',
  confirm_clear_favs: 'Poistetaanko kaikki suosikeista?',
  confirm_reset: 'Nollataanko sovellus? Kaikki tälle laitteelle tallennetut tilit ja tiedot poistetaan',
  done: 'Valmis', show_data: 'Näytä tiedot', hide_data: 'Piilota tiedot', saved_note: 'Tallennettu',
  edit_creds: 'Muokkaa käyttäjänimeä & salasanaa', exit_app: 'Poistu sovelluksesta',
  logout: 'Kirjaudu ulos', expiry_label: 'Tilauksen päättyminen', account_label: 'Tili',
  version: 'Versio',
  greet_morning: 'Hyvää huomenta',
  greet_evening: 'Hyvää iltaa',
  reload: 'Lataa uudelleen',
  continue_colon: 'Jatka: ',
  contact_whatsapp: 'WhatsApp-yhteys',
  expiry_date_colon: 'Päättymispäivä: ',
  side_recent: 'Äskettäin lisätyt',
  sort_default: 'Oletus',
  sort_az: 'A-Z',
  pick_section: 'Valitse osio',
  scan_download: 'Lataa sovellus skannaamalla',
  watch_now: 'Katso nyt',
  start_over: 'Alusta'
},
he: {
  loading: 'טוען…', verifying: 'מאמת את המנוי…', checking: 'בודק…',
  accounts_sub: 'בחרו חשבון להתחברות, או הוסיפו חשבון חדש',
  add_account: '+ הוספת חשבון', no_accounts: 'אין חשבונות שמורים — הוסיפו את החשבון הראשון מהכפתור למטה',
  qr_caption: 'סרקו כדי להוריד את האפליקציה', add_account_title: 'הוספת חשבון חדש',
  edit_account_title: 'עריכת פרטי ההתחברות', acc_name: 'שם החשבון', server: 'שרת',
  username: 'שם משתמש', password: 'סיסמה', name_ph: 'לדוגמה: Xtream',
  show: 'הצגה', hide: 'הסתרה', save_enter: 'שמירה והתחברות', save: 'שמירה',
  fill_all: 'מלאו את כל השדות',
  name_lock_error: 'שם החשבון חייב להיות בדיוק «Wesal TV» כדי לפתוח את השרת שלנו',
  net_error: 'לא ניתן ליצור קשר עם השרת — בדקו את האינטרנט ונסו שוב',
  auth_error: 'פרטי התחברות שגויים או שהמנוי פג',
  net_error_short: 'לא ניתן ליצור קשר עם השרת — בדקו את האינטרנט',
  del: 'מחיקה', back: '‹ חזרה',
  home_live: 'שידור חי', home_movies: 'סרטים', home_series: 'סדרות', home_sport: 'ספורט',
  search: 'חיפוש', accounts: 'חשבונות', settings: 'הגדרות',
  account_colon: 'חשבון: ', expires_colon: 'מסתיים: ',
  lifetime: 'מנוי לכל החיים', lifetime_short: 'לכל החיים',
  side_search_in: 'חיפוש ב', side_favs: 'מועדפים', side_history: 'נצפה לאחרונה',
  side_latest: 'החדשים ביותר', side_all: 'הכול',
  no_items: 'אין פריטים', no_items_here: 'אין כאן כלום',
  load_error: 'לא ניתן לטעון את הרשימות — בדקו את החיבור', retry: 'נסו שוב',
  type_movie: 'סרט', type_series: 'סדרה', type_episode: 'פרק',
  episodes: 'פרקים', episode_n: 'פרק ', no_episodes: 'אין פרקים זמינים',
  season: 'עונה ', ep_count_suffix: ' פרקים',
  eps_loading: 'טוען פרקים…', eps_error: 'לא ניתן לטעון פרקים — בדקו את החיבור',
  search_ph: 'הקלידו שם של ערוץ, סרט או סדרה…',
  search_here: 'חפש כאן…',
  orient_label: 'כיוון המסך', orient_auto: 'אוטומטי', orient_landscape: 'לרוחב', orient_portrait: 'לאורך',
  search_prompt: 'הקלידו מילה כדי לחפש בערוצים, בסרטים ובסדרות',
  search_loading: 'טוען רשימות…', search_partial: 'החיפוש מכסה רק את החלקים שנטענו — פתחו «הכול» כדי לטעון את השאר', no_results: 'אין תוצאות תואמות',
  no_saved_yet: 'אין עדיין חשבונות שמורים',
  exit_q: 'לצאת מ-Wesal TV?', yes: 'כן', no: 'לא', confirm: 'אישור',
  player_hint: 'חזרה כדי לצאת מהנגן',
  play_error: 'לא ניתן לנגן תוכן זה — לחצו על חזרה ונסו שוב',
  audio_only: 'ערוץ שמע — קול ללא תמונה',
  live: 'חי', play: 'ניגון', pause: 'השהיה',
  volume: 'עוצמת קול', brightness: 'בהירות', reset: 'איפוס',
  resumed_from: 'המשיך מ',
  mini_shrink: 'מזעור', mini_grow: 'הגדלה', mini_close: 'סגירה',
  set_general: 'כללי', set_player: 'נגן', set_playlist: 'רשימות', set_account: 'חשבון',
  language: 'שפה', lang_value: 'עברית',
  sections_visibility: 'הצגה / הסתרה של חלקי הבית',
  vis_on: 'מוצג', vis_off: 'מוסתר', on: 'פעיל', off: 'כבוי',
  skip_interval: 'מרווח דילוג קדימה / אחורה', seconds_word: 'שניות',
  resume_watch: 'המשך צפייה', history_enable: 'היסטוריית צפייה',
  clear_history: 'ניקוי היסטוריית הצפייה', clear_favs: 'ניקוי מועדפים', reset_app: 'איפוס האפליקציה',
  confirm_clear_history: 'לנקות את כל היסטוריית הצפייה?',
  confirm_clear_favs: 'להסיר הכול מהמועדפים?',
  confirm_reset: 'לאפס את האפליקציה? כל החשבונות והנתונים השמורים במכשיר זה יימחקו',
  done: 'בוצע', show_data: 'הצגת פרטים', hide_data: 'הסתרת פרטים', saved_note: 'נשמר',
  edit_creds: 'עריכת שם משתמש וסיסמה', exit_app: 'יציאה מהאפליקציה',
  logout: 'התנתקות', expiry_label: 'סיום המנוי', account_label: 'חשבון',
  version: 'גרסה',
  greet_morning: 'בוקר טוב',
  greet_evening: 'ערב טוב',
  reload: 'רענן',
  continue_colon: 'המשך צפייה: ',
  contact_whatsapp: 'יצירת קשר בוואטסאפ',
  expiry_date_colon: 'תאריך תפוגה: ',
  side_recent: 'נוספו לאחרונה',
  sort_default: 'ברירת מחדל',
  sort_az: 'A-Z',
  pick_section: 'בחר מדור',
  scan_download: 'סרוק להורדת האפליקציה',
  watch_now: 'צפה עכשיו',
  start_over: 'מההתחלה'
},
fa: {
  loading: 'در حال بارگذاری…', verifying: 'در حال بررسی اشتراک…', checking: 'در حال بررسی…',
  accounts_sub: 'یک حساب برای ورود انتخاب کنید، یا حساب تازه‌ای اضافه کنید',
  add_account: '+ افزودن حساب', no_accounts: 'حساب ذخیره‌شده‌ای نیست — نخستین حسابتان را از دکمهٔ پایین اضافه کنید',
  qr_caption: 'برای دانلود برنامه اسکن کنید', add_account_title: 'افزودن حساب تازه',
  edit_account_title: 'ویرایش اطلاعات ورود', acc_name: 'نام حساب', server: 'سرور',
  username: 'نام کاربری', password: 'گذرواژه', name_ph: 'مثال: Xtream',
  show: 'نمایش', hide: 'پنهان کردن', save_enter: 'ذخیره و ورود', save: 'ذخیره',
  fill_all: 'لطفاً همهٔ خانه‌ها را پر کنید',
  name_lock_error: 'برای باز کردن سرور ما، نام حساب باید دقیقاً «Wesal TV» باشد',
  net_error: 'تماس با سرور ممکن نشد — اینترنت را بررسی کنید و دوباره تلاش کنید',
  auth_error: 'اطلاعات ورود نادرست است یا اشتراک به پایان رسیده است',
  net_error_short: 'تماس با سرور ممکن نشد — اینترنت را بررسی کنید',
  del: 'حذف', back: '‹ بازگشت',
  home_live: 'زنده', home_movies: 'فیلم‌ها', home_series: 'سریال‌ها', home_sport: 'ورزش',
  search: 'جستجو', accounts: 'حساب‌ها', settings: 'تنظیمات',
  account_colon: 'حساب: ', expires_colon: 'پایان: ',
  lifetime: 'اشتراک مادام‌العمر', lifetime_short: 'مادام‌العمر',
  side_search_in: 'جستجو در ', side_favs: 'علاقه‌مندی‌ها', side_history: 'اخیراً دیده‌شده',
  side_latest: 'تازه‌ترین‌ها', side_all: 'همه',
  no_items: 'موردی نیست', no_items_here: 'اینجا چیزی نیست',
  load_error: 'بارگذاری فهرست‌ها ممکن نشد — اتصال را بررسی کنید', retry: 'تلاش دوباره',
  type_movie: 'فیلم', type_series: 'سریال', type_episode: 'قسمت',
  episodes: 'قسمت‌ها', episode_n: 'قسمت ', no_episodes: 'قسمتی در دسترس نیست',
  season: 'فصل ', ep_count_suffix: ' قسمت',
  eps_loading: 'در حال بارگذاری قسمت‌ها…', eps_error: 'بارگذاری قسمت‌ها ممکن نشد — اتصال را بررسی کنید',
  search_ph: 'نام شبکه، فیلم یا سریال را بنویسید…',
  search_here: 'اینجا جستجو کنید…',
  orient_label: 'جهت صفحه', orient_auto: 'خودکار', orient_landscape: 'افقی', orient_portrait: 'عمودی',
  search_prompt: 'واژه‌ای بنویسید تا در شبکه‌ها، فیلم‌ها و سریال‌ها جستجو شود',
  search_loading: 'در حال بارگذاری فهرست‌ها…', search_partial: 'جستجو فقط بخش‌های بارگذاری‌شده را پوشش می‌دهد — برای بقیه «همه» را باز کنید', no_results: 'نتیجه‌ای نیست',
  no_saved_yet: 'هنوز حسابی ذخیره نشده است',
  exit_q: 'می‌خواهید از Wesal TV خارج شوید؟', yes: 'بله', no: 'خیر', confirm: 'تأیید',
  player_hint: 'برای خروج از پخش‌کننده «بازگشت» را بزنید',
  play_error: 'پخش این محتوا ممکن نشد — بازگشت را بزنید و دوباره تلاش کنید',
  audio_only: 'شبکهٔ صوتی — صدا بدون تصویر',
  live: 'زنده', play: 'پخش', pause: 'مکث',
  volume: 'صدا', brightness: 'روشنایی', reset: 'بازنشانی',
  resumed_from: 'ادامه از ',
  mini_shrink: 'کوچک کردن', mini_grow: 'بزرگ کردن', mini_close: 'بستن',
  set_general: 'عمومی', set_player: 'پخش‌کننده', set_playlist: 'فهرست‌ها', set_account: 'حساب',
  language: 'زبان', lang_value: 'فارسی',
  sections_visibility: 'نمایش / پنهان کردن بخش‌های خانه',
  vis_on: 'نمایان', vis_off: 'پنهان', on: 'روشن', off: 'خاموش',
  skip_interval: 'فاصلهٔ پرش جلو / عقب', seconds_word: 'ثانیه',
  resume_watch: 'ادامهٔ پخش', history_enable: 'پیشینهٔ تماشا',
  clear_history: 'پاک کردن پیشینه', clear_favs: 'پاک کردن علاقه‌مندی‌ها', reset_app: 'بازنشانی برنامه',
  confirm_clear_history: 'همهٔ پیشینهٔ تماشا پاک شود؟',
  confirm_clear_favs: 'همه‌چیز از علاقه‌مندی‌ها حذف شود؟',
  confirm_reset: 'برنامه بازنشانی شود؟ همهٔ حساب‌ها و داده‌های ذخیره‌شده در این دستگاه حذف می‌شوند',
  done: 'انجام شد', show_data: 'نمایش جزئیات', hide_data: 'پنهان کردن جزئیات', saved_note: 'ذخیره شد',
  edit_creds: 'ویرایش نام کاربری و گذرواژه', exit_app: 'خروج از برنامه',
  logout: 'خروج از حساب', expiry_label: 'پایان اشتراک', account_label: 'حساب',
  version: 'نسخه',
  greet_morning: 'صبح بخیر',
  greet_evening: 'عصر بخیر',
  reload: 'بارگذاری مجدد',
  continue_colon: 'ادامه تماشا: ',
  contact_whatsapp: 'تماس واتس‌اپ',
  expiry_date_colon: 'تاریخ انقضا: ',
  side_recent: 'اخیراً اضافه شده',
  sort_default: 'پیش‌فرض',
  sort_az: 'A-Z',
  pick_section: 'یک بخش انتخاب کنید',
  scan_download: 'برای دانلود برنامه اسکن کنید',
  watch_now: 'همین حالا ببین',
  start_over: 'از ابتدا'
},
bn: {
  loading: 'লোড হচ্ছে…', verifying: 'সাবস্ক্রিপশন যাচাই করা হচ্ছে…', checking: 'যাচাই করা হচ্ছে…',
  accounts_sub: 'সাইন ইন করতে একটি অ্যাকাউন্ট বেছে নিন, অথবা নতুন যোগ করুন',
  add_account: '+ অ্যাকাউন্ট যোগ করুন', no_accounts: 'কোনো সংরক্ষিত অ্যাকাউন্ট নেই — নিচের বোতাম থেকে আপনার প্রথম অ্যাকাউন্ট যোগ করুন',
  qr_caption: 'অ্যাপ ডাউনলোড করতে স্ক্যান করুন', add_account_title: 'নতুন অ্যাকাউন্ট যোগ করুন',
  edit_account_title: 'সাইন-ইন তথ্য সম্পাদনা', acc_name: 'অ্যাকাউন্টের নাম', server: 'সার্ভার',
  username: 'ব্যবহারকারীর নাম', password: 'পাসওয়ার্ড', name_ph: 'যেমন: Xtream',
  show: 'দেখান', hide: 'লুকান', save_enter: 'সংরক্ষণ ও সাইন ইন', save: 'সংরক্ষণ',
  fill_all: 'সব ঘর পূরণ করুন',
  name_lock_error: 'আমাদের সার্ভার খুলতে অ্যাকাউন্টের নাম ঠিক «Wesal TV» হতে হবে',
  net_error: 'সার্ভারে যোগাযোগ করা যায়নি — ইন্টারনেট যাচাই করে আবার চেষ্টা করুন',
  auth_error: 'সাইন-ইন তথ্য ভুল অথবা সাবস্ক্রিপশনের মেয়াদ শেষ',
  net_error_short: 'সার্ভারে যোগাযোগ করা যায়নি — ইন্টারনেট যাচাই করুন',
  del: 'মুছুন', back: '‹ ফিরুন',
  home_live: 'লাইভ', home_movies: 'সিনেমা', home_series: 'সিরিজ', home_sport: 'খেলা',
  search: 'খুঁজুন', accounts: 'অ্যাকাউন্ট', settings: 'সেটিংস',
  account_colon: 'অ্যাকাউন্ট: ', expires_colon: 'শেষ: ',
  lifetime: 'আজীবন সাবস্ক্রিপশন', lifetime_short: 'আজীবন',
  side_search_in: 'এখানে খুঁজুন: ', side_favs: 'পছন্দ', side_history: 'সম্প্রতি দেখা',
  side_latest: 'সর্বশেষ', side_all: 'সব',
  no_items: 'কোনো আইটেম নেই', no_items_here: 'এখানে কিছুই নেই',
  load_error: 'তালিকা লোড করা যায়নি — সংযোগ যাচাই করুন', retry: 'আবার চেষ্টা',
  type_movie: 'সিনেমা', type_series: 'সিরিজ', type_episode: 'পর্ব',
  episodes: 'পর্বসমূহ', episode_n: 'পর্ব ', no_episodes: 'কোনো পর্ব উপলব্ধ নেই',
  season: 'সিজন ', ep_count_suffix: ' পর্ব',
  eps_loading: 'পর্ব লোড হচ্ছে…', eps_error: 'পর্ব লোড করা যায়নি — সংযোগ যাচাই করুন',
  search_ph: 'চ্যানেল, সিনেমা বা সিরিজের নাম লিখুন…',
  search_here: 'এখানে খুঁজুন…',
  orient_label: 'স্ক্রিনের দিক', orient_auto: 'অটো', orient_landscape: 'ল্যান্ডস্কেপ', orient_portrait: 'পোর্ট্রেট',
  search_prompt: 'চ্যানেল, সিনেমা ও সিরিজে খুঁজতে একটি শব্দ লিখুন',
  search_loading: 'তালিকা লোড হচ্ছে…', search_partial: 'খোঁজ শুধু লোড হওয়া অংশে হচ্ছে — বাকিটা লোড করতে «সব» খুলুন', no_results: 'কোনো ফলাফল নেই',
  no_saved_yet: 'এখনও কোনো অ্যাকাউন্ট সংরক্ষিত নেই',
  exit_q: 'আপনি কি Wesal TV থেকে বের হতে চান?', yes: 'হ্যাঁ', no: 'না', confirm: 'নিশ্চিত করুন',
  player_hint: 'প্লেয়ার থেকে বের হতে ফিরুন চাপুন',
  play_error: 'এই কনটেন্ট চালানো যায়নি — ফিরুন চেপে আবার চেষ্টা করুন',
  audio_only: 'অডিও চ্যানেল — ছবি ছাড়া শুধু শব্দ',
  live: 'লাইভ', play: 'চালান', pause: 'বিরতি',
  volume: 'শব্দ', brightness: 'উজ্জ্বলতা', reset: 'রিসেট',
  resumed_from: 'এখান থেকে আবার শুরু: ',
  mini_shrink: 'ছোট করুন', mini_grow: 'বড় করুন', mini_close: 'বন্ধ করুন',
  set_general: 'সাধারণ', set_player: 'প্লেয়ার', set_playlist: 'তালিকা', set_account: 'অ্যাকাউন্ট',
  language: 'ভাষা', lang_value: 'বাংলা',
  sections_visibility: 'হোমের অংশ দেখান / লুকান',
  vis_on: 'দৃশ্যমান', vis_off: 'লুকানো', on: 'চালু', off: 'বন্ধ',
  skip_interval: 'এগিয়ে / পিছিয়ে যাওয়ার ব্যবধান', seconds_word: 'সেকেন্ড',
  resume_watch: 'দেখা চালিয়ে যান', history_enable: 'দেখার ইতিহাস',
  clear_history: 'ইতিহাস মুছুন', clear_favs: 'পছন্দ মুছুন', reset_app: 'অ্যাপ রিসেট করুন',
  confirm_clear_history: 'সব দেখার ইতিহাস মুছে ফেলবেন?',
  confirm_clear_favs: 'পছন্দ থেকে সব সরিয়ে দেবেন?',
  confirm_reset: 'অ্যাপ রিসেট করবেন? এই ডিভাইসে সংরক্ষিত সব অ্যাকাউন্ট ও তথ্য মুছে যাবে',
  done: 'হয়েছে', show_data: 'তথ্য দেখান', hide_data: 'তথ্য লুকান', saved_note: 'সংরক্ষিত হয়েছে',
  edit_creds: 'ব্যবহারকারীর নাম ও পাসওয়ার্ড সম্পাদনা', exit_app: 'অ্যাপ থেকে বের হন',
  logout: 'সাইন আউট', expiry_label: 'সাবস্ক্রিপশনের শেষ', account_label: 'অ্যাকাউন্ট',
  version: 'সংস্করণ',
  greet_morning: 'সুপ্রভাত',
  greet_evening: 'শুভ সন্ধ্যা',
  reload: 'রিলোড',
  continue_colon: 'চালিয়ে যান: ',
  contact_whatsapp: 'WhatsApp যোগাযোগ',
  expiry_date_colon: 'মেয়াদ শেষ: ',
  side_recent: 'সম্প্রতি যোগ করা',
  sort_default: 'ডিফল্ট',
  sort_az: 'A-Z',
  pick_section: 'বিভাগ বেছে নিন',
  scan_download: 'অ্যাপ ডাউনলোড করতে স্ক্যান করুন',
  watch_now: 'এখনই দেখুন',
  start_over: 'শুরু থেকে'
}

};
function t(key) {
  var s = STRINGS[lang] && STRINGS[lang][key];
  return (typeof s === 'string') ? s : (STRINGS.ar[key] || key);
}
/* v1.3.16 (addendum 14): chip duration in hours+minutes, the
   reference app's style — «2س 33د» / "2h 33m"; under an hour it
   is minutes only («33د» / "33m") */
function fmtDurHM(secs) {
  var m = Math.round((Number(secs) || 0) / 60);
  var h = Math.floor(m / 60); m = m % 60;
  if (lang === 'ar') return h > 0 ? (h + 'س ' + m + 'د') : (m + 'د');
  return h > 0 ? (h + 'h ' + m + 'm') : (m + 'm');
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
/* v1.3.15 (items 4 + 5d): ONE builder for every resume key, used
   by the player, the detail page, the episode rows and the home
   pill alike — the key can no longer drift between the write
   sites and the read sites. Entries also carry a save timestamp
   (ts): the home continue pill is «the LAST thing you played»,
   which is a property of the saves, not of the history order. */
function resumeKeyFor(kind, id) { return kind + '|' + String(id); }
function resumeEntry(key) {
  if (!key || !settings.resume) return null;
  var per = loadStore(RESUME_KEY)[accountKey()] || {};
  return per[key] || null;
}
/* tolerant read: the direct key first; on a miss, scan the
   account's bucket for the same kind with a numerically equal id
   (server payloads are not consistent about id forms — number vs
   string vs zero-padded — between their list and info endpoints,
   and a form drift must not orphan a saved position). Returns
   {e, key} or null. */
function resumeLookup(key) {
  var e = resumeEntry(key);
  if (e) return { e: e, key: key };
  if (!key || !settings.resume) return null;
  var bar = key.indexOf('|');
  if (bar < 0) return null;
  var prefix = key.slice(0, bar + 1), want = Number(key.slice(bar + 1));
  if (!isFinite(want)) return null;
  var per = loadStore(RESUME_KEY)[accountKey()] || {};
  for (var k in per) {
    if (k.indexOf(prefix) === 0 && Number(k.slice(prefix.length)) === want && per[k]) {
      return { e: per[k], key: k };
    }
  }
  return null;
}
function resumeSave(key, pos, dur) {
  if (!key || !settings.resume || !isFinite(pos) || pos <= 0) return;
  /* v1.3.7 (item 6): a position inside the last ~5% is FINISHED,
     not a resume point — clear any older entry instead of saving,
     so re-entering starts from 0 */
  if (dur > 0 && isFinite(dur) && pos >= dur * 0.95) { resumeClear(key); return; }
  /* v1.3.15: never persist a sub-second floor (the periodic tick
     used to stamp {pos:0} entries at playback start) */
  if (Math.floor(pos) < 1) return;
  var all = loadStore(RESUME_KEY);
  var k = accountKey();
  var per = all[k] || {};
  per[key] = { pos: Math.floor(pos), dur: Math.floor(dur || 0), ts: Date.now() };
  all[k] = per;
  saveStore(RESUME_KEY, all);
}
function resumeClear(key) {
  if (!key) return;
  var all = loadStore(RESUME_KEY);
  var per = all[accountKey()];
  if (per && per[key]) { delete per[key]; all[accountKey()] = per; saveStore(RESUME_KEY, all); }
}

/* v1.3.7 (item 4): the running build, stamped visibly in Settings
   (and kept in step with appinfo.json / build_ipk.py) so the
   owner's photos prove which version is on the TV */
var APP_VERSION = '1.3.38';
function renderVersionStamp() {
  var el = $('set-version');
  if (el) el.textContent = t('version') + ' ' + APP_VERSION;
}

/* v1.3.32 (owner: «مش بيحدث داخل برنامج ليه»): the app never had
   an in-app updater — the home «تحديث» tile only reloaded the
   catalog. Now the app checks version.json in the Wesal-TV repo
   on every start (and when the tile is pressed); a newer version
   shows a mandatory update dialog whose button downloads the new
   APK. Latest version = no popup. */
var UPDATE_CHECK_URL = 'https://raw.githubusercontent.com/eslamfifty40-byte/Wesal-TV/main/version.json';
var updateDialogOpen = false;
var pendingUpdateUrl = '';
var pendingUpdateIpkUrl = '';
/* v1.3.36 (owner: TV build never shows an update): platform-aware
   update dialog. Android bridge = download+install inside the app.
   LG webOS cannot self-install an IPK (install service is locked
   to the system/developer mode), so the dialog must say so and
   give the one explicit step instead of window.open(APK), which
   is useless on the TV. Plain browser = download link. */
function isWebOSPlatform() {
  try {
    if (window.webOS || window.PalmServiceBridge) return true;
    return /web0s|webos/i.test(navigator.userAgent || '');
  } catch (e) { return false; }
}
function hasAndroidBridge() {
  return !!(window.WesalAndroid && typeof window.WesalAndroid.downloadUpdate === 'function');
}
function versionNewer(a, b) {
  var pa = String(a).split('.'), pb = String(b).split('.');
  for (var i = 0; i < 3; i++) {
    var x = parseInt(pa[i], 10) || 0, y = parseInt(pb[i], 10) || 0;
    if (x !== y) return x > y;
  }
  return false;
}
var updateDialogMode = 'update'; /* 'update' | 'info' */
var lastUpdateCheck = 0;
function showUpdateInfo(text) {
  updateDialogMode = 'info';
  $('update-text').textContent = text;
  $('update-yes').textContent = 'تمام';
  $('update-dialog').className = 'dialog-overlay open';
  setFocus($('update-yes'));
}
/* v1.3.35: v1.3.33 checked ONCE at startup and failed silently;
   raw.githubusercontent serves version.json with Cache-Control
   max-age=300, so opening the app minutes after a publish read
   the stale cached file and never re-checked («مجبليش تحديث
   الجديد لما فتحته»). Now: cache-busted check at startup, again
   at 20s/60s, every 5 minutes, and when the app returns to the
   foreground; tapping the version stamp in Settings checks
   manually and reports the result in Arabic. */
function checkForUpdate(manual) {
  /* v1.3.38 (owner 2027-01-02: «الغي الرسالة دي خالص ما تظهرش
     تاني»): LG webOS never shows the update notice again — no
     check, no dialog, not even a manual one. Android/browser keep
     the in-app updater exactly as before. */
  if (isWebOSPlatform()) return;
  var now = Date.now();
  if (!manual && now - lastUpdateCheck < 15000) return;
  lastUpdateCheck = now;
  try {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', UPDATE_CHECK_URL + '?t=' + now + Math.random(), true);
    try { xhr.setRequestHeader('Cache-Control', 'no-cache'); } catch (e) {}
    xhr.timeout = 8000;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status !== 200) {
        if (manual) showUpdateInfo('مش قادر أوصل لخادم التحديث دلوقتي. اتأكد من النت وحاول تاني.');
        return;
      }
      try {
        var info = JSON.parse(xhr.responseText);
        if (info && info.version && versionNewer(info.version, APP_VERSION)) {
          if (updateDialogOpen) return;
          pendingUpdateUrl = info.apk || 'https://is.gd/wesaltvapk';
          pendingUpdateIpkUrl = info.ipk || 'https://is.gd/wesaltvipk';
          updateDialogOpen = true;
          updateDialogMode = 'update';
          if (hasAndroidBridge()) {
            $('update-yes').textContent = 'حدّث دلوقتي';
            $('update-text').textContent = 'يوجد تحديث جديد للبرنامج: إصدار ' + info.version +
              ' (الحالي ' + APP_VERSION + '). دوس «حدّث دلوقتي» عشان تنزّل النسخة الجديدة وتثبتها جوه البرنامج.';
          } else if (isWebOSPlatform()) {
            $('update-yes').textContent = 'تمام، فهمت';
            $('update-text').textContent = 'يوجد تحديث جديد للبرنامج: إصدار ' + info.version +
              ' (الحالي ' + APP_VERSION + '). تلفزيون LG ما بيسمحش للبرنامج يثبّت التحديث بنفسه. الخطوة الواحدة: ثبّت ملف IPK الجديد من الرابط is.gd/wesaltvipk عن طريق webOS Dev Manager، وبعدها افتح البرنامج هتلاقيه على الإصدار الجديد.';
          } else {
            $('update-yes').textContent = 'نزّل التحديث';
            $('update-text').textContent = 'يوجد تحديث جديد للبرنامج: إصدار ' + info.version +
              ' (الحالي ' + APP_VERSION + '). دوس «نزّل التحديث» عشان تنزّل النسخة الجديدة وتثبتها.';
          }
          $('update-dialog').className = 'dialog-overlay open';
          setFocus($('update-yes'));
        } else if (manual) {
          showUpdateInfo('أنت على أحدث إصدار (' + APP_VERSION + '). مفيش تحديث جديد دلوقتي.');
        }
      } catch (e) {
        if (manual) showUpdateInfo('مش قادر أقرأ بيانات التحديث. حاول تاني بعد شوية.');
      }
    };
    xhr.onerror = function () {
      if (manual) showUpdateInfo('مش قادر أوصل لخادم التحديث دلوقتي. اتأكد من النت وحاول تاني.');
    };
    xhr.send();
  } catch (e) {
    if (manual) showUpdateInfo('مش قادر أوصل لخادم التحديث دلوقتي. اتأكد من النت وحاول تاني.');
  }
}
var updateDownloaded = false;
function startUpdateDownload() {
  if (updateDialogMode === 'info') { $('update-dialog').className = 'dialog-overlay'; return; }
  if (!pendingUpdateUrl) return;
  if (updateDownloaded && window.WesalAndroid && window.WesalAndroid.installUpdate) {
    window.WesalAndroid.installUpdate();
    return;
  }
  if (window.WesalAndroid && typeof window.WesalAndroid.downloadUpdate === 'function') {
    $('update-yes').textContent = 'بيتحمّل جوه البرنامج…';
    $('update-progress-wrap').style.display = 'block';
    $('update-progress-text').style.display = 'block';
    $('update-progress-text').textContent = '0%';
    window.WesalAndroid.downloadUpdate(pendingUpdateUrl);
  } else if (isWebOSPlatform()) {
    /* webOS: never open the APK link on the TV — just close; the
       dialog already gave the one IPK step. */
    updateDialogOpen = false;
    $('update-dialog').className = 'dialog-overlay';
  } else {
    try { window.open(pendingUpdateUrl, '_blank'); } catch (e) {}
  }
}
window.__wesalUpdateProgress = function (pct) {
  $('update-progress').style.width = pct + '%';
  $('update-progress-text').textContent = pct + '%';
  if (pct >= 100) {
    updateDownloaded = true;
    $('update-yes').textContent = 'تثبيت';
    $('update-text').textContent = 'التحديث اتحمّل جوه البرنامج. دوس «تثبيت» عشان تثبّت النسخة الجديدة.';
    setFocus($('update-yes'));
  }
};
window.__wesalUpdateError = function () {
  $('update-yes').textContent = 'حاول تاني';
  $('update-text').textContent = 'التحميل وقف. اتأكد من النت ودوس «حاول تاني».';
};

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
/* v1.3.7 (item 2): the prefs must move the TV's REAL output, not
   just element properties — on the owner's TV the 1.3.6 sliders
   changed video.volume / the CSS filter and nothing audible or
   visible followed («لما بزود الصوت مش بيعلي ولما بزود الاضاءه مش
   بتعلي»). Three layers, each guarded, each falling back silently:
   (1) the CURRENT video element, resolved fresh at apply time —
   never a cached reference — re-applied on every pipeline start
   (startPlayback) and every 'playing'/'loadedmetadata' event, so
   an hls.js<->native switch can no longer discard them;
   (2) the element's own volume / CSS filter (webkitFilter twin for
   the TV's Chromium 53), the filter ALSO on the player container —
   a filter on the video alone can be bypassed when the TV
   composites the video on its hardware plane;
   (3) the webOS system services over the luna bus — the TV's
   system volume is what the hardware audio pipeline actually
   obeys. Absent bridge (desktop browser) = layers 1-2 only. */
function activeVideo() {
  var el = document.getElementById('video');
  return el || video;
}
function lunaCall(uri, method, params) {
  try {
    if (window.webOS && window.webOS.service && window.webOS.service.request) {
      window.webOS.service.request(uri, {
        method: method, parameters: params,
        onSuccess: function () {}, onFailure: function () {}
      });
      return true;
    }
  } catch (e) {}
  try {
    if (window.PalmServiceBridge) {
      var bridge = new window.PalmServiceBridge();
      bridge.onservicecallback = function () {};
      bridge.call(uri + '/' + method, JSON.stringify(params));
      return true;
    }
  } catch (e) {}
  return false;
}
/* like lunaCall, but delivers a successful response to onOk —
   used by the volume read-back below. Same guards: no bridge
   (browser/desktop) simply never calls back. */
function lunaCallCb(uri, method, params, onOk) {
  try {
    if (window.webOS && window.webOS.service && window.webOS.service.request) {
      window.webOS.service.request(uri, {
        method: method, parameters: params,
        onSuccess: function (res) { try { onOk(res); } catch (e) {} },
        onFailure: function () {}
      });
      return true;
    }
  } catch (e) {}
  try {
    if (window.PalmServiceBridge) {
      var bridge = new window.PalmServiceBridge();
      bridge.onservicecallback = function (msg) {
        try { onOk(JSON.parse(msg)); } catch (e) {}
      };
      bridge.call(uri + '/' + method, JSON.stringify(params));
      return true;
    }
  } catch (e) {}
  return false;
}
function applyVolume() {
  var v = activeVideo();
  var val = getVolume();
  if (v) { try { v.volume = val / 100; } catch (e) {} }
  /* the system volume follows the slider (0-100 scale) */
  lunaCall('luna://com.webos.audio', 'setVolume', { volume: val });
  /* v1.3.22 (volume addendum): on the owner's TV the absolute
     setVolume above is evidently NOT honored for this sideloaded
     app — with the TV itself turned down, the slider moved and
     the sound did not follow («مش بيعلي لو موطي»). Second,
     best-effort attempt: READ the system volume back and walk it
     to the slider target with the RELATIVE volumeUp/volumeDown
     methods — the same calls the TV remote's own path uses.
     Runs ONLY when the read actually answers; when it never does
     (bridge absent or denied — browser, desktop), behavior is
     exactly what it was: element volume + the setVolume above.
     Bounded at 20 steps, fire-and-forget, silent on failure. */
  lunaCallCb('luna://com.webos.audio', 'getVolume', {}, function (res) {
    if (!res || typeof res.volume !== 'number') return;
    var diff = val - res.volume;
    if (!diff) return;
    var steps = Math.min(20, Math.abs(diff));
    var m = diff > 0 ? 'volumeUp' : 'volumeDown';
    for (var i = 0; i < steps; i++) lunaCall('luna://com.webos.audio', m, {});
  });
}
function applyBrightness() {
  var v = activeVideo();
  var b = getBrightness();
  var f = b > 100 ? 'brightness(' + (b / 100) + ')' : '';
  if (v) { v.style.filter = f; v.style.webkitFilter = f; }
  var pc = $('screen-player');
  if (pc) { pc.style.filter = f; pc.style.webkitFilter = f; }
  /* best effort: the panel's own picture brightness (0-100 scale,
     mapped from the 100-160 boost range) */
  lunaCall('luna://com.webos.service.settings', 'setSystemSettings', {
    category: 'picture',
    settings: { brightness: Math.round((b - 100) / 60 * 100) }
  });
}

/* ---------------- state ---------------- */
var session = null;              // {server, username, password, exp, name}
var cache = { loaded: false, loading: false, loadError: false, ownerKey: '',
  catsLoaded: false, gateway: false,
  liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [],
  byCat: { live: {}, movies: {}, series: {} },
  catLoaded: { live: {}, movies: {}, series: {} },
  allLoaded: { live: false, movies: false, series: false } };
var seriesInfoCache = {};        // series_id -> get_series_info response (per account)
/* Response cache reset: the catalog belongs to ONE account (ownerKey).
   Switching accounts without an explicit logout must never leak the
   previous account's catalog or series info into the new session. */
function resetCatalog() {
  cache = { loaded: false, loading: false, loadError: false, ownerKey: '',
    catsLoaded: false, gateway: false,
  liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [],
  byCat: { live: {}, movies: {}, series: {} },
  catLoaded: { live: {}, movies: {}, series: {} },
  allLoaded: { live: false, movies: false, series: false } };
  seriesInfoCache = {};
}
var browse = { kind: 'live', catId: 'all', view: 'cat', pendingSport: false, sport: false };
var browseRestoreKey = null;     // focus identity saved when browse DOM is torn down
/* v1.3.14: the header sort toggle — false = the server's default
   order (the v1.3.0 standing behavior), true = A-Z by DISPLAYED
   title. Per-session only, never persisted: every app start opens
   on the server order again. */
var browseSortAz = false;
function renderSortBtn() {
  var b = $('browse-sort');
  if (b) b.textContent = browseSortAz ? t('sort_az') : t('sort_default');
}
/* A-Z by the DISPLAYED (localized) title; the sort is stable —
   equal titles keep their server order (index tiebreak, this
   engine's Array.sort is not guaranteed stable) */
function sortItemsAz(items, kind) {
  var deco = [];
  for (var i = 0; i < items.length; i++) {
    deco.push({ it: items[i], i: i, nm: localizeItemName(items[i].name, kind, items[i].category_id) });
  }
  deco.sort(function (a, b) {
    var d = a.nm < b.nm ? -1 : (a.nm > b.nm ? 1 : 0);
    return d !== 0 ? d : a.i - b.i;
  });
  var out = [];
  for (var j = 0; j < deco.length; j++) out.push(deco[j].it);
  return out;
}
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
/* v1.3.16 (addendum 10a): the bucket key is CANONICAL — the server
   is normalized (trailing slashes / scheme / case folded) and OUR
   gateway's long Supabase URL and short workers.dev URL are ONE
   account. A fresh login (normalized short URL) and a saved-
   account auto-login restored from an older install (long URL)
   therefore read and write the SAME favorites/history/resume
   bucket; before this, the two spellings silently orphaned every
   bucket the other spelling had written. */
function canonicalServerKey(u) {
  var srv = normalizeServerUrl(u == null ? '' : u);
  return isOurGateway(srv) ? DEFAULT_SERVER : srv;
}
function accountKey() {
  return session ? (canonicalServerKey(session.server) + '|' +
    String(session.username == null ? '' : session.username).replace(/\s+/g, '')) : '';
}
/* v1.3.16 (addendum 10a): merge buckets written under LEGACY
   spellings of this same account (old gateway URL, trailing
   slash, un-normalized paste) into the canonical bucket, then
   drop the legacy keys. Runs on every app entry; a no-op when
   only the canonical bucket exists. History merges dedupe by
   snapshot identity (canonical entries first — they are the
   newest), resume keeps the entry with the newer save stamp. */
function mergeLegacyBuckets() {
  if (!session) return;
  var ck = accountKey();
  var user = String(session.username == null ? '' : session.username).replace(/\s+/g, '');
  var stores = [FAVS_KEY, HIST_KEY, RESUME_KEY];
  for (var si = 0; si < stores.length; si++) {
    var all = loadStore(stores[si]);
    var changed = false;
    for (var key in all) {
      if (key === ck) continue;
      var bar = key.lastIndexOf('|');
      if (bar < 0) continue;
      if (key.slice(bar + 1).replace(/\s+/g, '') !== user) continue;
      if (canonicalServerKey(key.slice(0, bar)) + '|' + user !== ck) continue;
      if (stores[si] === RESUME_KEY) {
        var dst = all[ck] || {}, src = all[key] || {};
        for (var ik in src) {
          if (!dst[ik] || (src[ik].ts || 0) > (dst[ik].ts || 0)) dst[ik] = src[ik];
        }
        all[ck] = dst;
      } else {
        var cur = Object.prototype.toString.call(all[ck]) === '[object Array]' ? all[ck] : [];
        var leg = Object.prototype.toString.call(all[key]) === '[object Array]' ? all[key] : [];
        for (var li = 0; li < leg.length; li++) {
          var dup = false;
          for (var ci = 0; ci < cur.length; ci++) if (sameSnapEntry(cur[ci], leg[li])) { dup = true; break; }
          if (!dup) cur.push(leg[li]);
        }
        if (stores[si] === HIST_KEY && cur.length > 30) cur.length = 30;
        all[ck] = cur;
      }
      delete all[key];
      changed = true;
    }
    if (changed) saveStore(stores[si], all);
  }
}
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
  for (var i = 0; i < arr.length; i++) {
    /* v1.3.9: keyed by SECTION (snapSection), not by the raw stored
       kind — a legacy entry stored under a wrong kind still lights
       the heart on its catalog tile once the catalog proves which
       section it belongs to. Episode favorites keep their own key:
       episode ids live in the episode namespace, not the series one. */
    var e = arr[i];
    favIndex[(e.kind === 'episode' ? 'episode' : snapSection(e)) + '|' + e.id] = true;
  }
}
function isFav(kind, id) { return !!favIndex[kind + '|' + id]; }
function toggleFav(snap) {
  var all = loadStore(FAVS_KEY);
  var k = accountKey();
  var arr = Object.prototype.toString.call(all[k]) === '[object Array]' ? all[k] : [];
  var found = -1;
  for (var i = 0; i < arr.length; i++) {
    if (sameSnapEntry(arr[i], snap)) { found = i; break; }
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
  arr = arr.filter(function (s) { return !sameSnapEntry(s, snap); });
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
/* === SERVER-NORM BEGIN === */
/* v1.3.3 (addendum G): normalize whatever a customer pastes into the
   server field — a full API link (…/player_api.php?username=…),
   trailing slashes, a bare host:port — into a clean Xtream base URL.
   An otherwise usable http/https base is never rejected. */
function normalizeServerUrl(raw) {
  var s = String(raw == null ? '' : raw).replace(/\s+/g, '');
  if (!s) return s;
  var q = s.indexOf('?');
  if (q >= 0 && /\/(player_api\.php|get\.php)$/i.test(s.slice(0, q))) s = s.slice(0, q);
  s = s.replace(/\/(player_api\.php|get\.php)\/?$/i, '');
  s = s.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s.replace(/^\/+/, '');
  return s;
}
/* === SERVER-NORM END === */
function authUrl(server, user, pass) {
  return server.replace(/\/+$/, '') + '/player_api.php?username=' +
    encodeURIComponent(user) + '&password=' + encodeURIComponent(pass);
}
function actionUrl(action, extra) {
  return authUrl(session.server, session.username, session.password) +
    '&action=' + action + (extra || '');
}
function liveUrl(id, ext) {
  var e = ext ? String(ext).replace(/^\./, '') : 'm3u8';
  return apiBase() + '/live/' + encodeURIComponent(session.username) + '/' + encodeURIComponent(session.password) + '/' + id + '.' + e;
}
function movieUrl(id, ext) { return apiBase() + '/movie/' + encodeURIComponent(session.username) + '/' + encodeURIComponent(session.password) + '/' + id + '.' + (ext || 'mp4'); }
function seriesUrl(id, ext) { return apiBase() + '/series/' + encodeURIComponent(session.username) + '/' + encodeURIComponent(session.password) + '/' + id + '.' + (ext || 'mp4'); }

/* ---------------- screens & focus ---------------- */
var SCREENS = ['screen-splash', 'screen-accounts', 'screen-add-account', 'screen-home', 'screen-browse',
               'screen-episodes', 'screen-search', 'screen-settings', 'screen-edit-account', 'screen-player',
               'screen-detail'];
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
    saveGridState($('browse-grid'));   /* v1.3.4: instant re-entry (item 2d) */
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
    /* v1.3.12: while the mini player is up, the player screen keeps
       its 'mini' class through every screen switch — the class IS
       the mini frame now (the <video> never leaves this screen) */
    $(SCREENS[i]).className = 'screen' + (SCREENS[i] === 'screen-player' ? ' player-screen' + (miniActive ? ' mini' : '') : '') +
      (SCREENS[i] === id ? ' active' : '');
  }
  activeScreen = id;
  /* v1.3.14: returning Home re-evaluates the continue-watching
     pill (a play elsewhere may have created/cleared a resume) */
  if (id === 'screen-home') refreshContinuePill();
  /* v1.3.14: returning to the detail page re-renders it — a play
     may have moved/wiped its resume point or toggled its favorite
     while the player was up */
  if (id === 'screen-detail') renderDetail();
  /* audit fix: dropping the tracked element without removing its
     .focused class leaked a stale focus ring onto the hidden screen
     at EVERY switch (two rings could show on return) */
  if (focusedEl) focusedEl.classList.remove('focused');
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
  /* v1.3.11 (item 4): while the mini player floats above the
     screens, its frame and buttons are extra focus stops appended
     to the active screen's list (focusCacheKey carries the mini
     flag, so the geometry cache rebuilds when it toggles) */
  if (miniActive) {
    var mEls = [$('mini-frame'), $('mini-x'), $('mini-grow'), $('mini-close')];
    for (var k = 0; k < mEls.length; k++) {
      if (mEls[k] && mEls[k].offsetParent !== null) out.push(mEls[k]);
    }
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
        !list[i].classList.contains('bar-back') &&
        /* v1.3.14: the home top-bar icon buttons are chrome, not
           content — Home keeps opening on its first hero tile */
        !list[i].classList.contains('hic-btn')) return list[i];
  }
  return list.length ? list[0] : null;
}
/* v1.3.6 (item 2c): two guards the TV verdict proved necessary.
   - Re-entrancy: asking for the element that ALREADY holds focus is
     a no-op. In 1.3.5 every redundant call re-ran ensureVisible
     (programmatic scroll) + scrollbar refresh, and a scroll can
     re-fire mouseover under the stationary pointer, which called
     setFocus again — a focus/scroll/hover churn loop around form
     fields that made the app feel hung.
   - Edit protection: while the user is EDITING a text input (it
     holds real DOM focus), a non-explicit caller may not move the
     visual focus away from it. Every key/click/flow caller is
     explicit by default; the pointer hover handler — the one caller
     that can fire spontaneously — passes viaNav=false. */
function setFocus(el, viaNav) {
  if (el && el === focusedEl) return;
  if (el && viaNav === false) {
    var ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && el !== ae) return;
  }
  if (focusedEl) focusedEl.classList.remove('focused');
  focusedEl = el;
  /* v1.3.12: the mini player's buttons show only while mini is up
     AND focus is inside the player screen (Chromium 53 has no
     :focus-within) */
  var psEl = $('screen-player');
  if (psEl) {
    if (el && miniActive && psEl.contains(el)) psEl.classList.add('has-focus');
    else psEl.classList.remove('has-focus');
  }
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
/* v1.3.6 (item 2e): stamp of the last PROGRAMMATIC scroll. A scroll
   moves content under the stationary pointer, and the browser then
   fires mouseover for whatever now sits under it — the hover handler
   ignores hovers within 300ms of this stamp (see the pointer
   section), so a focus-follow scroll can never retrigger hover. */
var lastProgScrollAt = 0;
function ensureVisible(el) {
  /* v1.3.37: known panes resolve directly — the ancestor walk
     read scrollHeight/clientHeight (layout) at every level on
     every remote keypress */
  var c = scrollerOf(el);
  if (!c) {
    c = el.parentElement;
    while (c && c !== document.body) {
      if (c.scrollHeight > c.clientHeight + 4 || c.scrollWidth > c.clientWidth + 4) break;
      c = c.parentElement;
    }
  }
  if (!c || c === document.body) return;
  var ost = c.scrollTop, osl = c.scrollLeft;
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
  if (c.scrollTop !== ost || c.scrollLeft !== osl) lastProgScrollAt = Date.now();
}
var domGen = 0;   /* bumped by every render that rebuilds focusables */
var focusGeom = { key: '', els: null, rects: null };
function focusCacheKey() {
  var bar = $('player-bar'), rt = $('player-retry');
  return activeScreen + '|' + domGen + '|' + (popupMode || '') + '|' + (openPanel || '') + '|' +
    (bar && bar.className.indexOf('open') >= 0 ? '1' : '0') + '|' +
    (rt && rt.className.indexOf('hidden') < 0 ? '1' : '0') + '|' + (miniActive ? 'm1' : 'm0') + '|' +
    /* the mini buttons only become visible (hence focusable) once
       focus lands inside the mini screen — the geometry cache must
       rebuild at exactly that moment or they can never be reached */
    ((focusedEl && $('screen-player') && $('screen-player').contains(focusedEl)) ? 'f1' : 'f0');
}
/* the scroll container a focusable lives in (geometry is cached
   relative to it, so the cache survives focus-follow scrolling) */
function scrollerOf(el) {
  var n = el ? el.parentElement : null;
  while (n) {
    if (n.id === 'browse-grid' || n.id === 'browse-side' || n.id === 'ep-list' ||
        n.id === 'search-grid' || n.id === 'set-main') return n;
    n = n.parentElement;
  }
  return null;
}
function moveFocus(dir) {
  if (!focusedEl) { var f = firstFocusable(activeScreen); if (f) setFocus(f); return; }
  /* v1.3.3: the focusable list + geometry are CACHED per (screen,
     render generation, popup/panel state), with rects stored
     relative to their scroll container so focus-follow scrolling
     does NOT invalidate the cache — v1.3.2 re-ran a full
     querySelectorAll + an offsetParent layout read per node + one
     getBoundingClientRect per candidate on EVERY keypress.
     Steady-state keypresses now do zero DOM scans and zero layout
     reads; only a re-render (domGen bump) rebuilds the cache. */
  var key = focusCacheKey();
  if (focusGeom.key !== key || !focusGeom.els) {
    var els = focusablesIn(activeScreen);
    var rects = [];
    for (var i = 0; i < els.length; i++) {
      var gr = els[i].getBoundingClientRect();
      var gsc = scrollerOf(els[i]);
      /* stored relative to the element's scroll container: adding
         the container's scroll at build time and subtracting its
         CURRENT scroll at use time keeps the geometry exact while
         the pane scrolls — without re-reading any layout */
      rects.push({ l: gr.left + (gsc ? gsc.scrollLeft : 0), t: gr.top + (gsc ? gsc.scrollTop : 0),
                   w: gr.width, h: gr.height, sc: gsc });
    }
    focusGeom = { key: key, els: els, rects: rects };
  }
  var list = focusGeom.els, rects = focusGeom.rects;
  var ci = list.indexOf(focusedEl);
  if (ci < 0) { var f2 = firstFocusable(activeScreen); if (f2) setFocus(f2); return; }
  function adj(rc) {
    return { left: rc.l - (rc.sc ? rc.sc.scrollLeft : 0), top: rc.t - (rc.sc ? rc.sc.scrollTop : 0),
             width: rc.w, height: rc.h };
  }
  var r = adj(rects[ci]);
  var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  var best = null, bestScore = Infinity;
  for (var i = 0; i < list.length; i++) {
    if (i === ci) continue;
    var b = adj(rects[i]);
    if (b.width === 0 && b.height === 0) continue;
    var bx = b.left + b.width / 2, by = b.top + b.height / 2;
    var dx = bx - cx, dy = by - cy;
    var primary, perp;
    if (dir === 'left')  { if (dx >= -4) continue; primary = -dx; perp = Math.abs(dy); }
    else if (dir === 'right') { if (dx <= 4) continue; primary = dx; perp = Math.abs(dy); }
    else if (dir === 'up')    { if (dy >= -4) continue; primary = -dy; perp = Math.abs(dx); }
    else /* down */           { if (dy <= 4) continue; primary = dy; perp = Math.abs(dx); }
    var score = primary + perp * 2.6;
    if (score < bestScore) { bestScore = score; best = list[i]; }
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
/* v1.3.14: the home expiry line — «تاريخ الانتهاء: DD-MM-YYYY» in
   the footer's far corner; hidden entirely when the expiry is
   unknown (no exp captured from the auth response) */
function fmtExpiryDash(exp) {
  if (!exp) return '';
  var d = new Date(exp * 1000);
  if (d.getFullYear() >= 2100) return t('lifetime_short');
  return pad2(d.getDate()) + '-' + pad2(d.getMonth() + 1) + '-' + d.getFullYear();
}
function updateHomeFooter() {
  if (!session) return;
  checkHomeQr();
  $('home-account').textContent = t('account_colon') + (session.name || session.username);
  var exTxt = fmtExpiryDash(session.exp);
  var exEl = $('home-expire');
  exEl.textContent = exTxt ? (t('expiry_date_colon') + exTxt) : '';
  exEl.style.display = exTxt ? '' : 'none';
  updateGreeting();
  refreshContinuePill();
}
/* v1.3.14: the greeting line under the wordmark — time-aware
   (صباح الخير before noon, مساء الخير from noon on).
   v1.3.21: that split is the owner's exact boundary rule — at
   12 midnight the greeting is «صباح الخير», from 12 noon onward
   it is «مساء الخير» (hour < 12 morning, hour >= 12 evening,
   language-independent; only the selection is fixed, the
   per-language strings are unchanged).
   v1.3.19 (addendum 8): the name shown is the active account's
   LOGIN USERNAME (the Xtream username he signed in with, e.g.
   246810) — NOT the account's display name. The bottom account
   block keeps the display name; only the greeting changed. */
function updateGreeting() {
  var el = $('home-greet');
  if (!el) return;
  if (!session) { el.textContent = ''; return; }
  var h = new Date().getHours();
  var g = h < 12 ? t('greet_morning') : t('greet_evening');
  el.textContent = g + (RTL_LANGS[lang] ? '، ' : ', ') + (session.username || session.name || '');
}
function enterApp() {
  resetNav();
  /* v1.3.16 (addendum 10a): fold any legacy-spelling buckets into
     the canonical one BEFORE anything reads favorites/history/
     resume for this session */
  mergeLegacyBuckets();
  updateHomeFooter();
  applyHomeSections();
  loadFavIndex();
  showScreen('screen-home');
  loadCatalog();
}
/* home top-bar clock (v1.3.14: HH:MM in its own element, the date
   under it; locale follows the UI language, plain fallback). The
   greeting rides the same tick so it flips at noon/midnight. */
function updateClock() {
  var el = $('home-clock');
  if (!el) return;
  var now = new Date();
  /* v1.3.16 (addendum 7): 12-hour clock — «9:51 م» / «9:51 ص» in
     the Arabic UI, AM/PM everywhere else */
  var h24 = now.getHours();
  var suffix = (lang === 'ar') ? (h24 < 12 ? 'ص' : 'م') : (h24 < 12 ? 'AM' : 'PM');
  var h12 = h24 % 12; if (h12 === 0) h12 = 12;
  el.textContent = h12 + ':' + pad2(now.getMinutes()) + ' ' + suffix;
  var dEl = $('home-date');
  if (dEl) {
    var loc = LANG_LOCALES[lang] || 'en-GB';
    var ds;
    try { ds = now.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
    catch (e) { ds = pad2(now.getDate()) + '/' + pad2(now.getMonth() + 1) + '/' + now.getFullYear(); }
    dEl.textContent = ds;
  }
  updateGreeting();
}
/* ---------------- home side column (v1.3.14) ----------------
   «أكمل المشاهدة» pill: shown ONLY when a resumable VOD item
   exists — a resume-store entry (movies|<id> / episode|<id>) that
   also appears in the watch history (which supplies its title).
   v1.3.15: the entry with the newest SAVE TIMESTAMP wins, across
   movies AND series episodes alike; an episode is named
   «Series — Episode» (its snapshot title) and clicking resumes
   that exact episode. Clicking plays the item directly;
   playMedia's resume bookkeeping applies the saved position. */
var continueItem = null;         // {snap, key, pos, dur}
function findContinueItem() {
  if (!session || !settings.resume) return null;
  /* v1.3.15 (item 4): the pill is the LAST PLAYED item — the
     valid resume entry with the newest save timestamp wins
     (playing film B after film A replaces A, always). Entries
     saved before timestamps existed carry ts 0 and stay
     eligible; the title/URL data comes from the history
     snapshot (the catalog item is the fallback for a movie
     whose snapshot aged out of the history cap). */
  var per = loadStore(RESUME_KEY)[accountKey()] || {};
  var hist = storeList(HIST_KEY);
  var best = null;
  for (var key in per) {
    var kind = key.indexOf('episode|') === 0 ? 'episode' : (key.indexOf('movies|') === 0 ? 'movies' : null);
    if (!kind) continue;
    var e = per[key];
    if (!e || !(e.pos >= 15) || (e.dur && e.pos >= e.dur * 0.95)) continue;
    var id = key.slice(kind.length + 1);
    var sn = null;
    for (var i = 0; i < hist.length; i++) {
      if (hist[i].kind === kind && Number(hist[i].id) === Number(id)) { sn = hist[i]; break; }
    }
    if (!sn && kind === 'movies') {
      var it = findItem('movies', id);
      if (it) sn = { kind: 'movies', id: String(it.stream_id), name: it.name,
                     logo: it.stream_icon || '', cat: it.category_id != null ? it.category_id : null };
    }
    if (!sn) continue;             /* an episode with no snapshot has no URL to play */
    var ts = Number(e.ts) || 0;
    if (!best || ts > best.ts) best = { snap: sn, key: key, pos: e.pos, dur: e.dur || 0, ts: ts };
  }
  return best;
}
function refreshContinuePill() {
  var pill = $('home-continue');
  if (!pill) return;
  continueItem = findContinueItem();
  if (!continueItem) { pill.style.display = 'none'; return; }
  var sn = continueItem.snap;
  var disp = sn.kind === 'episode' ? sn.name : localizeItemName(sn.name, 'movies', sn.cat);
  $('home-continue-label').textContent = t('continue_colon') + disp;
  var pct = continueItem.dur > 0 ? Math.max(0, Math.min(100, Math.round(continueItem.pos / continueItem.dur * 100))) : 0;
  $('home-continue-fill').style.width = pct + '%';
  pill.style.display = '';
}
function onContinueClick() {
  var c = continueItem;
  if (!c) return;
  var sn = c.snap;
  if (sn.kind === 'episode') {
    playMedia({ title: sn.name, url: sn.url, type: sn.type || 'mp4', hist: sn, resumeKey: c.key,
                episode: episodeRefFromTitle(sn.id, sn.name) });
    return;
  }
  var it = findItem('movies', sn.id);
  if (it) {
    playMedia({ title: it.name, url: movieUrl(it.stream_id, it.container_extension), type: 'mp4',
                hist: { kind: 'movies', id: String(it.stream_id), name: it.name,
                        logo: it.stream_icon || '', cat: it.category_id != null ? it.category_id : null },
                resumeKey: c.key });
  } else {
    playMedia({ title: sn.name, url: movieUrl(sn.id, 'mp4'), type: 'mp4', hist: sn, resumeKey: c.key });
  }
}
/* v1.3.19 (addendum 6): the home «المشاهدة الأخيرة» pill and its
   section picker are REMOVED again at the owner's order («شيلها
   لي ملاش لازمة» — the 1.3.16 restore is reversed). History
   remains available inside each section's sidebar, untouched.
   The picker's state/functions went with the pill: nothing else
   ever opened it. */
function isWebOS() {
  var ua = (window.navigator && window.navigator.userAgent) || '';
  return !!window.webOS || /webOS/i.test(ua);
}
/* v1.3.17: touch mode — the SAME app on a phone (the Android APK,
   or the browser build on a phone) is driven by taps + a soft
   keyboard, not a remote. Three TV mechanisms fight the phone's
   IME there, so they are gated off in touch mode (the keydown
   passthrough, the form blur net, the click handler's input
   focus, and the combo panel's CSS via the .touch class):
   detection is the Android UA (the WebView always carries it)
   or a coarse primary pointer / touch points on a non-desktop
   UA. webOS is NEVER touch mode — the TV keeps the exact remote
   behavior. A real touchstart upgrades the flag too (wired in
   init), in case a client spoofs a desktop UA. */
var touchMode = false;
function detectTouchMode() {
  if (isWebOS()) return false;
  var ua = (window.navigator && window.navigator.userAgent) || '';
  if (/Android/i.test(ua)) return true;
  if (/Windows NT|Macintosh|X11|CrOS/i.test(ua)) return false;
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
    if (window.navigator && typeof window.navigator.maxTouchPoints === 'number' &&
        window.navigator.maxTouchPoints > 0) return true;
  } catch (e) {}
  return false;
}
/* v1.3.19: touch-mode viewport follows the ORIENTATION. The
   <head> rewrite picks the initial content from the screen's
   shape; this keeps it in sync when the owner rotates the phone:
   PORTRAIT -> width=device-width (the app lays out at the real
   device width under the html.touch portrait rules in style.css);
   LANDSCAPE -> width=1920 (the fitted TV canvas, exactly the
   1.3.17/1.3.18 behavior).
   v1.3.23 (item 1) ROOT-CAUSE FIX: the orientation test used to
   read the LAYOUT viewport's own shape (innerWidth/innerHeight)
   on the theory that it is invariant under the meta swap. In
   the Android WebView that invariant does NOT hold: under a
   width=1920 meta the layout height is the window's height, not
   the aspect-preserved 4272px a standards engine computes, so
   innerHeight < innerWidth in a portrait phone and every
   re-check "confirmed" the landscape canvas — the meta stayed
   stuck at width=1920 for the whole session and the accounts
   screen painted as a slice of the TV canvas, crammed at the
   top of the phone (the owner's portrait photo). The decision
   now reads the PHYSICAL screen shape (window.screen), which
   the meta can never contaminate — the same source the <head>
   rewrite uses — and falls back to the layout shape only when
   screen metrics are unavailable. Touch mode only: on the
   TV/desktop this never runs and the meta is untouched. */
function touchViewportContent() {
  var portrait = null;
  try {
    if (window.screen && window.screen.width > 0 && window.screen.height > 0) {
      portrait = window.screen.height >= window.screen.width;
    }
  } catch (e) {}
  if (portrait === null) {
    try { portrait = window.innerHeight >= window.innerWidth; } catch (e) { portrait = false; }
  }
  return portrait ? 'width=device-width, initial-scale=1' : 'width=1920';
}
function applyTouchViewport() {
  if (!touchMode) return;
  try {
    var m = document.querySelector('meta[name="viewport"]');
    if (!m) return;
    var c = touchViewportContent();
    if (m.getAttribute('content') !== c) m.setAttribute('content', c);
  } catch (e) {}
}
/* v1.3.23 (item 2): SCREEN ORIENTATION LOCK — the owner's ask:
   a Settings choice (touch mode only) that pins the Android
   wrapper to auto / landscape / portrait instead of following
   the phone. The web side only persists the choice and hands it
   to the native bridge (window.WesalAndroid.setOrientation,
   added by MainActivity); the wrapper persists it natively too
   and applies it in onCreate, so the lock survives restarts
   before the page even loads. Absent bridge (browser build,
   webOS) every call is a silent no-op. */
var ORIENT_KEY = 'wesaltv_orient';
var ORIENTS = ['auto', 'landscape', 'portrait'];
function getOrient() {
  var v = 'auto';
  try { v = localStorage.getItem(ORIENT_KEY) || 'auto'; } catch (e) {}
  return ORIENTS.indexOf(v) >= 0 ? v : 'auto';
}
function applyOrientation() {
  try {
    if (window.WesalAndroid && typeof window.WesalAndroid.setOrientation === 'function') {
      window.WesalAndroid.setOrientation(getOrient());
    }
  } catch (e) {}
}
function setOrient(v) {
  if (ORIENTS.indexOf(v) < 0) return;
  try { localStorage.setItem(ORIENT_KEY, v); } catch (e) {}
  applyOrientation();
}
/* v1.3.17: touch-mode LIGHT focus for text fields — swap the
   visual focus only: no ensureVisible scroll, no pager/scrollbar
   side effects. On the phone the tap already gave the field DOM
   focus and opened the keyboard; a programmatic scroll from the
   full setFocus() at that exact moment can make the WebView drop
   the IME's input connection mid-typing. DOM focus is asserted
   only if the tap somehow missed it. */
function lightInputFocus(el) {
  try { if (document.activeElement !== el) el.focus(); } catch (e) {}
  if (el === focusedEl) { el.classList.add('focused'); return; }
  if (focusedEl) focusedEl.classList.remove('focused');
  focusedEl = el;
  el.classList.add('focused');
  lastFocus[activeScreen] = el;
}
/* v1.3.19 (addendum 7): the WhatsApp pill is a PURE DISPLAY
   label on every platform («تبقى ثابتة») — no click handler, no
   wa.me open, not focusable. Its number lives in the markup. */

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
/* v1.3.14: the subscription expiry (exp_date from the login auth
   response) is captured into the saved ACCOUNT RECORD too, not
   only the live session — the home footer's «تاريخ الانتهاء» line
   and any future surface read it from one place */
function storeAccountExp(server, user, exp) {
  if (!exp) return;
  var list = loadAccounts();
  for (var i = 0; i < list.length; i++) {
    if (list[i].server === server && list[i].user === user) {
      if (list[i].exp !== exp) { list[i].exp = exp; saveAccounts(list); }
      return;
    }
  }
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
  domGen++;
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
      storeAccountExp(acc.server, acc.user, r.exp);   /* v1.3.14: exp into the record */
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
  return norm(server) === norm(DEFAULT_SERVER) || norm(server) === norm(GATEWAY_URL_OLD);
}
/* v1.3.3 (addendum #10): silently move saved accounts + the saved
   session from the old long gateway URL to the short one — same
   gateway, same credentials; other distributors untouched */
function migrateGatewayUrls() {
  var norm = function (u) {
    return String(u || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
  };
  /* migration sources: the old long Supabase URL and the interim
     workers.dev address (dead since the subdomain rename) */
  var oldNorms = [norm(GATEWAY_URL_OLD), norm('https://wesaltv.eslamfifty40.workers.dev'), norm('https://tv.wesaltv.workers.dev')];
  var isOld = function (u) { return oldNorms.indexOf(norm(u)) >= 0; };
  var list = loadAccounts(), changed = false, i;
  for (i = 0; i < list.length; i++) {
    if (isOld(list[i].server)) { list[i].server = DEFAULT_SERVER; changed = true; }
  }
  if (changed) saveAccounts(list);
  try {
    var raw = localStorage.getItem('wesaltv_session_v1');
    if (raw) {
      var s = JSON.parse(raw);
      if (s && isOld(s.server)) {
        s.server = DEFAULT_SERVER;
        localStorage.setItem('wesaltv_session_v1', JSON.stringify(s));
      }
    }
  } catch (e) {}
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
  var server = normalizeServerUrl($('add-server').value);
  if (server !== $('add-server').value) $('add-server').value = server;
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
      var acc = { name: name, server: server, user: user, pass: pass, exp: r.exp };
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
function kindCats(kind) { return kind === 'live' ? cache.liveCats : (kind === 'movies' ? cache.vodCats : cache.serCats); }
function kindActions(kind) {
  return kind === 'live' ? ['get_live_categories', 'get_live_streams']
    : kind === 'movies' ? ['get_vod_categories', 'get_vod_streams']
    : ['get_series_categories', 'get_series'];
}
function setCats(kind, arr) {
  if (kind === 'live') cache.liveCats = arr;
  else if (kind === 'movies') cache.vodCats = arr;
  else cache.serCats = arr;
}
/* slim ingest: keep ONLY the fields the UI reads (id, name, poster,
   category, container ext). A fat series object from a real panel is
   ~740 B on the wire; its plot/cast/backdrops were previously parsed
   and held in memory for nothing. */
function slimItem(kind, raw) {
  if (!raw) return raw;
  if (kind === 'series') {
    return { series_id: raw.series_id, name: raw.name, cover: raw.cover || '', category_id: raw.category_id,
             rating: raw.rating || '' };
  }
  var o = { stream_id: raw.stream_id, name: raw.name, stream_icon: raw.stream_icon || '', category_id: raw.category_id };
  if (raw.container_extension) o.container_extension = raw.container_extension;
  /* v1.3.14: the rating rides along — VOD tiles badge it */
  o.rating = raw.rating || '';
  return o;
}
/* v1.3.5: the v1.3.3 placeholder suppression (a poster URL shared by
   >10 items was never rendered) is REMOVED at the owner's explicit
   demand («حط لي الصور») — other players show the same servers'
   channel pictures, shared banner or not, so every tile renders the
   icon URL the server sent. The name tile is now ONLY the fallback
   for a missing/empty icon or an image that fails to load. */
function rebuildKindItems(kind) {
  var out = [], seen = {};
  var cats = kindCats(kind);
  var i, j, arr, cid;
  for (i = 0; i < cats.length; i++) {
    cid = String(cats[i].category_id);
    seen[cid] = true;
    arr = cache.byCat[kind][cid];
    if (arr) for (j = 0; j < arr.length; j++) out.push(arr[j]);
  }
  for (cid in cache.byCat[kind]) {
    if (seen[cid]) continue;
    arr = cache.byCat[kind][cid];
    for (j = 0; j < arr.length; j++) out.push(arr[j]);
  }
  if (kind === 'live') cache.live = out;
  else if (kind === 'movies') cache.vod = out;
  else cache.series = out;
  cache.allLoaded[kind] = cats.length > 0 && cats.every(function (c) {
    return cache.catLoaded[kind][String(c.category_id)];
  });
}
function ingestCatItems(kind, catId, raws) {
  var items = [];
  for (var i = 0; i < (raws || []).length; i++) items.push(slimItem(kind, raws[i]));
  cache.byCat[kind][String(catId)] = items;
  cache.catLoaded[kind][String(catId)] = true;
  rebuildKindItems(kind);
  return items;
}
function ingestFull(kind, raws) {
  var items = [];
  for (var i = 0; i < (raws || []).length; i++) items.push(slimItem(kind, raws[i]));
  var byCat = {};
  for (var j = 0; j < items.length; j++) {
    var cid = items[j].category_id == null ? '_nocat' : String(items[j].category_id);
    (byCat[cid] = byCat[cid] || []).push(items[j]);
    cache.catLoaded[kind][cid] = true;
  }
  cache.byCat[kind] = byCat;
  rebuildKindItems(kind);
}
function loadCatalog() {
  if (cache.loaded && cache.ownerKey && cache.ownerKey !== accountKey()) resetCatalog();
  if (cache.loaded || cache.loading) return;
  cache.loading = true;
  cache.loadError = false;
  cache.ownerKey = accountKey();
  cache.gateway = !!(session && isOurGateway(session.server));
  if (cache.gateway) { loadCatalogFull(); return; }
  /* v1.3.3: EXTERNAL servers load CATEGORY-FIRST — boot fetches only
     the three category lists (kilobytes); each category's streams
     are fetched on demand when the category is first opened, and
     «الكل»/search fill the rest in staged background batches. The
     old behaviour pulled ~3.6 MB of full dumps before first paint. */
  var failed = 0;
  function fail() { failed++; }
  var jobs = ['live', 'movies', 'series'].map(function (kind) {
    return api(actionUrl(kindActions(kind)[0])).then(function (d) { setCats(kind, d || []); }, fail);
  });
  Promise.all(jobs).then(function () {
    cache.loaded = true; cache.catsLoaded = true; cache.loading = false;
    loadFavIndex();   /* v1.3.9: section keys can now use the catalog */
    cache.loadError = failed > 0 &&
      !(cache.liveCats.length || cache.vodCats.length || cache.serCats.length);
    if (activeScreen === 'screen-browse') renderBrowse();
    if (activeScreen === 'screen-search') renderSearch();
  });
}
/* OUR gateway fast path (unchanged behaviour — it is tiny): categories
   + full stream lists, everything resident, slimmed at ingest. */
function loadCatalogFull() {
  var failed = 0;
  function fail() { failed++; }
  var jobs = ['live', 'movies', 'series'].map(function (kind) {
    var a = kindActions(kind);
    return api(actionUrl(a[0])).then(function (cats) {
      setCats(kind, cats || []);
      return api(actionUrl(a[1])).then(function (d) { ingestFull(kind, d || []); }, fail);
    }, fail);
  });
  Promise.all(jobs).then(function () {
    cache.loaded = true; cache.catsLoaded = true; cache.loading = false;
    loadFavIndex();   /* v1.3.9: section keys can now use the catalog */
    /* v1.3.1 hardening: fetches failed AND nothing at all arrived —
       remember it so browse/search show a visible error + retry state
       instead of the silent empty grid the owner hit in v1.3.0. */
    cache.loadError = failed > 0 &&
      !(cache.live.length || cache.vod.length || cache.series.length);
    if (activeScreen === 'screen-browse') renderBrowse();
    if (activeScreen === 'screen-search') renderSearch();
  });
}
/* on-demand per-category fetch (external servers) */
var catFetch = {};                 /* 'kind|catId' -> true while in flight */
function ensureCatItems(kind, catId) {
  catId = String(catId);
  if (cache.catLoaded[kind][catId] || catFetch[kind + '|' + catId]) return;
  catFetch[kind + '|' + catId] = true;
  var owner = cache.ownerKey;
  api(actionUrl(kindActions(kind)[1], '&category_id=' + encodeURIComponent(catId))).then(function (d) {
    delete catFetch[kind + '|' + catId];
    if (cache.ownerKey !== owner) return;      /* account switched mid-flight */
    ingestCatItems(kind, catId, d || []);
    if (activeScreen === 'screen-browse' && browse.kind === kind) renderBrowse();
    if (activeScreen === 'screen-search') renderSearch();
  }, function () {
    delete catFetch[kind + '|' + catId];
    if (cache.ownerKey !== owner) return;
    if (activeScreen === 'screen-browse' && browse.kind === kind &&
        browse.view === 'cat' && String(browse.catId) === catId) {
      /* a visible failure state instead of an endless loading line */
      delete pagers['browse-grid'];
      $('browse-grid').innerHTML = gridErrorHtml();
      wireGridRetry($('browse-grid'));
    }
  });
}
/* staged background fill of every category of a kind (3 at a time, so
   a huge server cannot flood the TV); the latest progress callback
   per kind is kept and fired as batches land */
var allFillRunning = { live: false, movies: false, series: false };
var allFillCb = {};
function fireAllCb(kind) { var cb = allFillCb[kind]; if (cb) cb(); }
function ensureAllCats(kind, onProgress) {
  if (onProgress) allFillCb[kind] = onProgress;
  /* never fire the callback synchronously from here: callers such as
     renderSearch/renderBrowse re-enter ensureAllCats, and a sync fire
     would recurse render -> fill -> render until the stack blows.
     Progress callbacks fire only from async batch completions. */
  if (cache.allLoaded[kind]) return;
  if (allFillRunning[kind]) return;
  var missing = kindCats(kind).filter(function (c) { return !cache.catLoaded[kind][String(c.category_id)]; });
  if (!missing.length) { cache.allLoaded[kind] = true; return; }
  allFillRunning[kind] = true;
  var idx = 0;
  var owner = cache.ownerKey;
  function step() {
    if (cache.ownerKey !== owner) { allFillRunning[kind] = false; return; }
    if (idx >= missing.length) {
      allFillRunning[kind] = false;
      cache.allLoaded[kind] = kindCats(kind).every(function (c) {
        return cache.catLoaded[kind][String(c.category_id)];
      });
      fireAllCb(kind);
      return;
    }
    var batch = missing.slice(idx, idx + 3);
    idx += 3;
    var pending = batch.length;
    batch.forEach(function (c) {
      var cid = String(c.category_id);
      var done = function () { if (--pending === 0) { fireAllCb(kind); step(); } };
      if (cache.catLoaded[kind][cid] || catFetch[kind + '|' + cid]) { done(); return; }
      catFetch[kind + '|' + cid] = true;
      api(actionUrl(kindActions(kind)[1], '&category_id=' + encodeURIComponent(cid))).then(function (d) {
        delete catFetch[kind + '|' + cid];
        if (cache.ownerKey === owner) ingestCatItems(kind, cid, d || []);
        done();
      }, function () { delete catFetch[kind + '|' + cid]; done(); });
    });
  }
  step();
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

/* ---------------- category-name localization (v1.3.2; bidirectional in v1.3.4) ----------------
   Display-time ONLY: the cached/fetched server data is never mutated —
   the browse sidebar rows and the browse bar title pass category names
   through localizeCatName() at render, so both places always show the
   same string for the same category. Item/channel TITLES are content
   (proper nouns) and are never passed through here.
   v1.3.4 (owner's rule): the translation is BIDIRECTIONAL — in Arabic
   mode no category name stays in English, and in English mode no
   category name stays in Arabic. FR/IT/HI keep the server names as
   sent (existing design). Unknown tokens (proper nouns, brands with
   no Arabic form) pass through untouched. */
/* === CAT-LOCALIZE BEGIN === */
var CAT_PHRASES = [
  [/^latest\s+ar\s+movies?$/i, 'أحدث الأفلام العربية'],
  [/^latest\s+arabic\s+movies?$/i, 'أحدث الأفلام العربية'],
  [/^latest\s+ar\s+series$/i, 'أحدث المسلسلات العربية'],
  [/^latest\s+arabic\s+series$/i, 'أحدث المسلسلات العربية'],
  [/^ar\s+classical\s+movies?$/i, 'أفلام عربية كلاسيكية'],
  [/^arabic\s+classical\s+movies?$/i, 'أفلام عربية كلاسيكية'],
  [/^ar\s+movies?\s+collections?$/i, 'مجموعات الأفلام العربية'],
  /* v1.3.16 (addendum 12a): the owner's exact Show Plus shapes,
     trailing copy numbers included — the number survives, the
     Latin does not */
  [/^ar\s+classic(al)?\s+movies?\s+(\d+)$/i, 'أفلام عربية كلاسيكية $2'],
  [/^arabic\s+classic(al)?\s+movies?\s+(\d+)$/i, 'أفلام عربية كلاسيكية $2'],
  [/^animation\s+movies?\s+dubbed\s+(\d+)$/i, 'أفلام رسوم متحركة مدبلجة $1'],
  [/^latest\s+ar\s+movies?\s+(\d+)$/i, 'أحدث الأفلام العربية $1'],
  [/^latest\s+arabic\s+movies?\s+(\d+)$/i, 'أحدث الأفلام العربية $1'],
  [/^ar\s+movies?\s+collections?\s+(\d+)$/i, 'مجموعات الأفلام العربية $1'],
  [/^arabic\s+movies?\s+collections?\s+(\d+)$/i, 'مجموعات الأفلام العربية $1'],
  [/^arabic\s+movies?\s+collections?$/i, 'مجموعات الأفلام العربية'],
  [/^movies?\s+library\s+(\d{4})$/i, 'أفلام أجنبية $1'],
  [/^series\s+library\s+(\d{4})$/i, 'مكتبة المسلسلات $1'],
  [/^movies?\s+library$/i, 'أفلام أجنبية'],
  [/^series\s+library$/i, 'مكتبة المسلسلات'],
  [/^ramadan\s+(\d{4})$/i, 'رمضان $1'],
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
  [/^all\s+series$/i, 'كل المسلسلات'],
  /* v1.3.4 additions */
  [/^sci[-\s]?fi$/i, 'خيال علمي'],
  [/^sci[-\s]?fi\s+movies?$/i, 'أفلام خيال علمي'],
  [/^sci[-\s]?fi\s+series$/i, 'مسلسلات خيال علمي'],
  [/^science\s+fiction$/i, 'خيال علمي'],
  [/^science\s+fiction\s+movies?$/i, 'أفلام خيال علمي'],
  [/^beIN\s+sports?$/i, 'بي إن سبورتس'],
  [/^animation\s+movies?$/i, 'أفلام رسوم متحركة'],
  [/^animation\s+series$/i, 'مسلسلات رسوم متحركة'],
  [/^kids\s+animation$/i, 'رسوم متحركة للأطفال'],
  [/^holy\s+quran$/i, 'القرآن الكريم'],
  [/^quran$/i, 'القرآن الكريم']
];
var CAT_NATIONS = { arabic: 'عربية', ar: 'عربي', english: 'إنجليزية', turkish: 'تركية', indian: 'هندية', korean: 'كورية', egyptian: 'مصرية', gulf: 'خليجية', khaleeji: 'خليجية', ramadan: 'رمضان' };
var CAT_WORDS = {
  latest: 'الأحدث', new: 'جديدة', movies: 'أفلام', movie: 'فيلم',
  films: 'أفلام', film: 'فيلم', tv: 'تلفزيون',
  series: 'مسلسلات', shows: 'برامج', show: 'برنامج',
  sports: 'رياضة', sport: 'رياضة', news: 'أخبار',
  kids: 'أطفال', children: 'أطفال', documentary: 'وثائقي',
  comedy: 'كوميديا', action: 'أكشن', drama: 'دراما', horror: 'رعب',
  romance: 'رومانسي', thriller: 'إثارة',
  animation: 'رسوم متحركة', fantasy: 'خيال', adventure: 'مغامرات',
  crime: 'جريمة', war: 'حرب', western: 'غربي', history: 'تاريخي',
  mystery: 'غموض', biography: 'سيرة ذاتية', science: 'علوم',
  arabic: 'عربية', ar: 'عربي', english: 'إنجليزية', turkish: 'تركية',
  indian: 'هندية', korean: 'كورية', egyptian: 'مصرية', gulf: 'خليجية', khaleeji: 'خليجية', ramadan: 'رمضان',
  american: 'أمريكية', british: 'بريطانية', french: 'فرنسية', spanish: 'إسبانية',
  german: 'ألمانية', russian: 'روسية', chinese: 'صينية', japanese: 'يابانية',
  persian: 'فارسية', urdu: 'أردية', syrian: 'سورية', lebanese: 'لبنانية',
  moroccan: 'مغربية', algerian: 'جزائرية', tunisian: 'تونسية', jordanian: 'أردنية',
  palestinian: 'فلسطينية', iraqi: 'عراقية', yemeni: 'يمنية', sudanese: 'سودانية',
  libyan: 'ليبية', kuwaiti: 'كويتية', saudi: 'سعودية', emirati: 'إماراتية',
  qatari: 'قطرية', bahraini: 'بحرينية', shami: 'شامية', levantine: 'شامية',
  maghreb: 'مغاربية', pakistani: 'باكستانية', thai: 'تايلاندية',
  mexican: 'مكسيكية', brazilian: 'برازيلية', italian: 'إيطالية', greek: 'يونانية',
  library: 'مكتبة', collections: 'مجموعات', collection: 'مجموعة',
  classical: 'كلاسيكية', classic: 'كلاسيكية', old: 'قديمة',
  live: 'مباشر', channels: 'قنوات', channel: 'قناة',
  music: 'موسيقى', islamic: 'إسلامية', religion: 'دينية', religious: 'دينية',
  quran: 'القرآن الكريم', koran: 'القرآن الكريم', christian: 'مسيحية',
  cooking: 'طبخ', food: 'طعام', family: 'عائلية', cartoon: 'كارتون', anime: 'أنمي',
  international: 'عالمية', world: 'عالمية', premium: 'مميزة',
  popular: 'الأكثر مشاهدة', top: 'الأفضل', all: 'الكل',
  dubbed: 'مدبلجة', subtitled: 'مترجمة', exclusive: 'حصرية', original: 'أصلية',
  cinema: 'سينما', songs: 'أغاني', radio: 'راديو', educational: 'تعليمية',
  entertainment: 'ترفيه', variety: 'منوعات', nature: 'طبيعة', travel: 'سفر',
  health: 'صحة', business: 'أعمال', politics: 'سياسة', economy: 'اقتصاد',
  culture: 'ثقافة', cultural: 'ثقافية', military: 'عسكرية', medical: 'طبية',
  romantic: 'رومانسية', trending: 'الأكثر مشاهدة', recommended: 'مقترحة',
  free: 'مجانية', vip: 'مميزة', hot: 'رائجة',
  bein: 'بي إن', osn: 'أو إس إن', mbc: 'إم بي سي', shahid: 'شاهد',
  netflix: 'نتفليكس', rotana: 'روتانا'
};
/* quality tags carry no meaning as category words — dropped in AR mode */
var CAT_DROP = { hd: 1, fhd: 1, uhd: 1, sd: 1, '4k': 1, '8k': 1 };
var CAT_GENRES = {
  action: 'أكشن', comedy: 'كوميديا', drama: 'دراما', horror: 'رعب',
  thriller: 'إثارة', romance: 'رومانسية', animation: 'رسوم متحركة',
  fantasy: 'خيال', adventure: 'مغامرات', crime: 'جريمة', war: 'حرب',
  western: 'غربي', family: 'عائلية', mystery: 'غموض', history: 'تاريخية',
  music: 'موسيقية', documentary: 'وثائقية', biography: 'سيرة ذاتية',
  'science fiction': 'خيال علمي', 'sci-fi': 'خيال علمي', 'sci fi': 'خيال علمي'
};
var CAT_NOUNS_AR = { movies: 'أفلام', movie: 'فيلم', films: 'أفلام', film: 'فيلم', series: 'مسلسلات', shows: 'برامج', show: 'برنامج' };
/* word-by-word translation of one token group; null when NO token is
   in the dictionary (the caller then keeps the original words).
   Arabic noun phrases put the NOUN first («Action Movies» →
   «أفلام أكشن»), so a content noun found after other words is
   rotated to the front of the group. */
function catWordsTranslate(g) {
  var toks = g.split(/\s+/), out = [], matched = 0, noun = null;
  for (var i = 0; i < toks.length; i++) {
    var low = toks[i].toLowerCase();
    if (CAT_DROP[low]) { matched++; continue; }
    if (CAT_NOUNS_AR[low] && noun === null && i > 0) { noun = CAT_NOUNS_AR[low]; matched++; continue; }
    var w = CAT_WORDS[low];
    if (w) { out.push(w); matched++; } else { out.push(toks[i]); }
  }
  if (noun) out.unshift(noun);
  return (matched && out.length) ? out.join(' ') : null;
}
function catGroupTranslate(g) {
  var i, m;
  for (i = 0; i < CAT_PHRASES.length; i++) {
    if (CAT_PHRASES[i][0].test(g)) return g.replace(CAT_PHRASES[i][0], CAT_PHRASES[i][1]);
  }
  /* «Arabic Movies» shape: Arabic puts the noun BEFORE the adjective */
  m = g.match(/^(arabic|ar|english|turkish|indian|korean|egyptian|gulf|khaleeji)\s+(movies?|series|shows?)(?:\s+(\d{4}))?$/i);
  if (m) {
    var noun = /^mov/i.test(m[2]) ? 'أفلام' : (/^ser/i.test(m[2]) ? 'مسلسلات' : 'برامج');
    return noun + ' ' + CAT_NATIONS[m[1].toLowerCase()] + (m[3] ? ' ' + m[3] : '');
  }
  /* «Action Movies» / «Science Fiction Series 2024»: genre + noun */
  m = g.match(/^([a-z][a-z\s-]*?)\s+(movies?|films?|series|shows?)(?:\s+(\d{4}))?$/i);
  if (m) {
    var gv = CAT_GENRES[m[1].toLowerCase().replace(/\s+/g, ' ')];
    if (gv) {
      var gn = /^mov|^film/i.test(m[2]) ? 'أفلام' : (/^ser/i.test(m[2]) ? 'مسلسلات' : 'برامج');
      return gn + ' ' + gv + (m[3] ? ' ' + m[3] : '');
    }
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
function localizeCatNameAr(raw) {
  var s = raw.replace(/^\s+|\s+$/g, '');
  if (!s) return raw;
  if (!/[A-Za-z]/.test(s)) return raw;   /* already Arabic: untouched */
  var i;
  for (i = 0; i < CAT_PHRASES.length; i++) {
    if (CAT_PHRASES[i][0].test(s)) return s.replace(CAT_PHRASES[i][0], CAT_PHRASES[i][1]);
  }
  /* names joined by | - _ / are translated group by group and joined
     with a plain space; a group with no known word stays as-is */
  var groups = s.split(/\s*[|/_-]\s*/);
  var out = [], any = false;
  for (i = 0; i < groups.length; i++) {
    var g = groups[i].replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (!g) continue;
    var tr = catGroupTranslate(g);
    if (tr) { out.push(tr); any = true; } else { out.push(g); }
  }
  return any ? out.join(' ') : raw;
}
/* ---------------- AR -> EN (English UI mode) ---------------- */
var CAT_PHRASES_EN = [
  [/^قرآن كريم$/, 'Holy Quran'],
  [/^القرآن الكريم$/, 'Holy Quran'],
  [/^قران كريم$/, 'Holy Quran'],
  [/^رسوم متحركة$/, 'Cartoons'],
  [/^أفلام رسوم متحركة$/, 'Animated Movies'],
  [/^مسلسلات رسوم متحركة$/, 'Animated Series'],
  [/^خيال علمي$/, 'Sci-Fi'],
  [/^أفلام خيال علمي$/, 'Sci-Fi Movies'],
  [/^سيرة ذاتية$/, 'Biography'],
  [/^أفلام سيرة ذاتية$/, 'Biography Movies'],
  [/^الأكثر مشاهدة$/, 'Most Watched'],
  [/^قنوات رياضية$/, 'Sports Channels'],
  [/^قنوات إخبارية$/, 'News Channels'],
  [/^قنوات أطفال$/, 'Kids Channels'],
  [/^أحدث الأفلام$/, 'Latest Movies'],
  [/^أحدث المسلسلات$/, 'Latest Series'],
  [/^أحدث الأفلام العربية$/, 'Latest Arabic Movies'],
  [/^أحدث المسلسلات العربية$/, 'Latest Arabic Series'],
  [/^أفلام عربية كلاسيكية$/, 'Classic Arabic Movies'],
  [/^مجموعات الأفلام العربية$/, 'Arabic Movie Collections']
];
var CAT_WORDS_EN = {
  'أفلام': 'Movies', 'افلام': 'Movies', 'فيلم': 'Movie',
  'مسلسلات': 'Series', 'مسلسل': 'Series', 'برامج': 'Shows', 'برنامج': 'Show',
  'قنوات': 'Channels', 'قناة': 'Channel',
  'عربية': 'Arabic', 'عربي': 'Arabic', 'مصرية': 'Egyptian', 'مصري': 'Egyptian',
  'خليجية': 'Gulf', 'خليجي': 'Gulf', 'تركية': 'Turkish', 'تركي': 'Turkish',
  'هندية': 'Indian', 'كورية': 'Korean', 'أجنبية': 'Foreign', 'اجنبية': 'Foreign',
  'قديمة': 'Classic', 'قديم': 'Classic', 'جديدة': 'New', 'جديد': 'New',
  'أحدث': 'Latest', 'احدث': 'Latest',
  'رياضة': 'Sports', 'رياضية': 'Sports', 'أخبار': 'News', 'اخبار': 'News', 'إخبارية': 'News',
  'كارتون': 'Cartoons', 'أطفال': 'Kids', 'اطفال': 'Kids',
  'إسلامية': 'Islamic', 'اسلامية': 'Islamic', 'دينية': 'Religious',
  'قرآن': 'Quran', 'قران': 'Quran', 'كريم': 'Holy', 'رمضان': 'Ramadan',
  'أكشن': 'Action', 'كوميديا': 'Comedy', 'دراما': 'Drama', 'رعب': 'Horror',
  'إثارة': 'Thriller', 'اثارة': 'Thriller', 'رومانسية': 'Romance', 'رومانسي': 'Romance',
  'خيال': 'Fantasy', 'علمي': 'Sci-Fi', 'مغامرات': 'Adventure', 'جريمة': 'Crime',
  'حرب': 'War', 'تاريخي': 'History', 'تاريخية': 'History',
  'موسيقى': 'Music', 'أغاني': 'Songs', 'اغاني': 'Songs', 'طبخ': 'Cooking',
  'عائلية': 'Family', 'عائلي': 'Family', 'وثائقية': 'Documentary', 'وثائقي': 'Documentary',
  'مباشر': 'Live', 'مكتبة': 'Library', 'مجموعات': 'Collections', 'مجموعة': 'Collection',
  'كلاسيكية': 'Classic', 'عالمية': 'World', 'مميزة': 'Premium',
  'مشاهدة': 'Watched', 'الأكثر': 'Most', 'الأفضل': 'Top', 'الكل': 'All',
  'سورية': 'Syrian', 'لبنانية': 'Lebanese', 'مغربية': 'Moroccan',
  'جزائرية': 'Algerian', 'تونسية': 'Tunisian', 'أردنية': 'Jordanian',
  'فلسطينية': 'Palestinian', 'عراقية': 'Iraqi', 'سعودية': 'Saudi',
  'كويتية': 'Kuwaiti', 'إماراتية': 'Emirati', 'قطرية': 'Qatari', 'شامية': 'Levantine',
  'مدبلجة': 'Dubbed', 'مترجمة': 'Subtitled', 'حصرية': 'Exclusive', 'أصلية': 'Original',
  'سينما': 'Cinema', 'مسرح': 'Theater', 'تعليمية': 'Educational', 'ثقافية': 'Cultural',
  'ترفيه': 'Entertainment', 'منوعات': 'Variety', 'طبيعة': 'Nature', 'سفر': 'Travel',
  'صحة': 'Health', 'أعمال': 'Business', 'سياسة': 'Politics', 'اقتصاد': 'Economy',
  'ثقافة': 'Culture', 'غموض': 'Mystery'
};
var CAT_NOUNS_EN = { 'أفلام': 'Movies', 'افلام': 'Movies', 'فيلم': 'Movie', 'مسلسلات': 'Series', 'برامج': 'Shows', 'برنامج': 'Show', 'قنوات': 'Channels', 'قناة': 'Channel' };
function catWordEn(tok) {
  if (CAT_WORDS_EN[tok]) return CAT_WORDS_EN[tok];
  /* try again without the definite article: الأفلام -> أفلام */
  if (tok.indexOf('ال') === 0 && CAT_WORDS_EN[tok.slice(2)]) return CAT_WORDS_EN[tok.slice(2)];
  return null;
}
function catNounEn(tok) {
  if (CAT_NOUNS_EN[tok]) return true;
  return tok.indexOf('ال') === 0 && !!CAT_NOUNS_EN[tok.slice(2)];
}
function catGroupTranslateEn(g) {
  var i;
  for (i = 0; i < CAT_PHRASES_EN.length; i++) {
    if (CAT_PHRASES_EN[i][0].test(g)) return g.replace(CAT_PHRASES_EN[i][0], CAT_PHRASES_EN[i][1]);
  }
  var toks = g.split(/\s+/), out = [], matched = 0, nounIdx = -1;
  for (i = 0; i < toks.length; i++) {
    var w = catWordEn(toks[i]);
    if (w) {
      out.push(w); matched++;
      if (nounIdx < 0 && catNounEn(toks[i])) nounIdx = out.length - 1;
    } else { out.push(toks[i]); }
  }
  if (!matched) return null;
  /* Arabic puts the noun BEFORE its adjectives («أفلام عربية»);
     English puts it after («Arabic Movies»): rotate the noun to
     the end, keeping a trailing year after it */
  if (nounIdx >= 0 && nounIdx < out.length - 1) {
    var noun = out.splice(nounIdx, 1)[0];
    if (/^\d{4}$/.test(out[out.length - 1])) out.splice(out.length - 1, 0, noun);
    else out.push(noun);
  }
  return out.join(' ');
}
function localizeCatNameEn(raw) {
  var s = raw.replace(/^\s+|\s+$/g, '');
  if (!s) return raw;
  /* Arabic-Indic digits become Western digits in English mode */
  s = s.replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x660); })
       .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x6F0); });
  if (!/[\u0600-\u06FF]/.test(s)) return raw;   /* no Arabic: untouched */
  var i;
  for (i = 0; i < CAT_PHRASES_EN.length; i++) {
    if (CAT_PHRASES_EN[i][0].test(s)) return s.replace(CAT_PHRASES_EN[i][0], CAT_PHRASES_EN[i][1]);
  }
  var groups = s.split(/\s*[|/_-]\s*/);
  var out = [], any = false;
  for (i = 0; i < groups.length; i++) {
    var g = groups[i].replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (!g) continue;
    var tr = catGroupTranslateEn(g);
    if (tr) { out.push(tr); any = true; } else { out.push(g); }
  }
  return any ? out.join(' ') : raw;
}
/* v1.3.8 (item 7): distributor branding is stripped from category
   names BEFORE translation/display, in every UI language — on the
   owner's Show Plus account categories arrive as «القرآن الكريم |
   Show Plus» and the brand is not part of the category's name.
   Split on the brand token, drop the empty/brand parts, and re-join
   what remains with a single separator; dangling separators and
   double spaces are cleaned. A name that is ONLY the brand falls
   back to the original (never render an empty row). */
function stripBrand(name) {
  var raw = String(name == null ? '' : name);
  if (!/(show\s*plus|شاو بلاس)/i.test(raw)) return raw;
  var parts = raw.split(/show\s*plus|شاو بلاس/i);
  var kept = [];
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].replace(/^[\s|\-–—:·•\/]+|[\s|\-–—:·•\/]+$/g, '').replace(/\s{2,}/g, ' ').replace(/^\s+|\s+$/g, '');
    if (p) kept.push(p);
  }
  if (!kept.length) return raw;
  return kept.join(' | ');
}
function localizeCatName(name) {
  var raw = stripBrand(String(name == null ? '' : name));
  if (lang === 'ar') return localizeCatNameAr(raw);
  if (lang === 'en') return localizeCatNameEn(raw);
  return raw;   /* fr/it/hi: category names stay as the server sent them */
}
/* === CAT-LOCALIZE END === */

/* ---------------- known names (v1.3.8, items 8 + 12) ----------------
   The owner's complaint: in the Arabic UI, Quran tiles show reciter
   names in Latin («الشيوخ بالانجليزي ليه مع ان انا النسخة العربي»)
   and Music tiles do the same for singers. A curated dictionary now
   maps the famous names to Arabic — applied to ITEM names only,
   only when the UI language is Arabic, and scoped: reciters inside
   Quran categories, singers inside Music categories, stations
   inside Radio categories, and famous channel names on Live items
   whose names are predominantly Latin. Matching is normalized
   (case, dots, extra spaces) and works on the whole title or on the
   name contained in a longer title («Alafasy - Al Fatiha» keeps its
   suffix). Stored snapshots keep the RAW server name — this is a
   render-time transform, so favorites/history identity never moves. */
function normName(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/\./g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
}
function R(k, ar, v) { return [k, ar, v ? v.split('|') : []]; }
/* v1.3.10 (item 2a): channel-name DECORATION stripping. Foreign
   panels decorate the same channel a dozen ways — «CBC HD»,
   «[EG] Al Nahar», «beIN Sports FHD», «ON TV (Egypt)» — and the
   1.3.8/1.3.9 matcher only knew the bare spellings, so on the
   owner's Show Plus server most Live names matched NOTHING and
   stayed in English («الحاجات في المباشر مكتوبة بالانجليزي زي ما
   هي»). cleanChanName drops bracketed/parenthesised tags, pipe
   tails and the standalone decoration tokens (HD/SD/FHD/UHD/4K/8K/
   TV/Channel/قناة/قنوات); findNameEntry then retries exact and
   containment matching on the cleaned name, and finally retries
   once more with a trailing country tag (Egypt/KSA/…) removed.
   buildNameDict registers the cleaned form of every variant too,
   so a cleaned input can exact-match a cleaned key. */
var CHAN_DECO_RE = /^(hd|sd|fhd|uhd|4k|8k|tv|channel|قناة|قنوات)$/i;
var CHAN_COUNTRY_RE = /^(egypt|ksa|saudi|uae|kuwait|qatar|morocco|algeria|tunisia|jordan|lebanon|syria|iraq|palestine|yemen|oman|bahrain|sudan|libya|mauritania)$/i;
function cleanChanName(s) {
  var x = String(s == null ? '' : s);
  x = x.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
  var parts = x.split(/[\s\-_|·•]+/), kept = [];
  for (var i = 0; i < parts.length; i++) {
    var w = parts[i].replace(/^[^a-zA-Z0-9\u0600-\u06FF]+|[^a-zA-Z0-9\u0600-\u06FF]+$/g, '');
    if (!w || CHAN_DECO_RE.test(w)) continue;
    kept.push(w);
  }
  return kept.join(' ');
}
function buildNameDict(list) {
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var k = list[i][0], ar = list[i][1];
    var variants = [k].concat(list[i][2]);
    var nks = [], alt = [];
    for (var j = 0; j < variants.length; j++) {
      nks.push(normName(variants[j]));
      var cv = normName(cleanChanName(variants[j]));
      if (cv && nks.indexOf(cv) < 0) nks.push(cv);
      alt.push(variants[j]);
    }
    alt.sort(function (a, b) { return b.length - a.length; });
    var pat = alt.map(function (v) {
      return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s\-]+/g, '[\\s\\-\\.·\']+');
    }).join('|');
    out.push({
      pk: normName(k), ar: ar, en: k, nks: nks,
      exactOnly: normName(k).replace(/ /g, '').length <= 2,
      maxLen: alt[0].length,
      re: new RegExp('(^|[\\s\\-\\|–—:\\(\\[])(' + pat + ')(?=$|[\\s\\-\\|–—:\\)\\]])', 'i')
    });
  }
  out.sort(function (a, b) { return b.maxLen - a.maxLen; });
  return out;
}
function findNameEntryIn(name, dict) {
  var nn = normName(name), i, j;
  for (i = 0; i < dict.length; i++)
    for (j = 0; j < dict[i].nks.length; j++)
      if (nn === dict[i].nks[j]) return dict[i];
  for (i = 0; i < dict.length; i++) {
    if (dict[i].exactOnly) continue;
    if (dict[i].re.test(name)) return dict[i];
  }
  return null;
}
function findNameEntry(name, dict) {
  if (!name || !dict) return null;
  var e = findNameEntryIn(name, dict);
  if (e) return e;
  /* v1.3.10 (item 2a): decorated forms — retry on the cleaned name,
     then once more with a trailing country tag dropped */
  var cl = cleanChanName(name);
  if (cl && cl !== name) {
    e = findNameEntryIn(cl, dict);
    if (e) return e;
    var words = cl.split(' ');
    if (words.length > 1 && CHAN_COUNTRY_RE.test(words[words.length - 1])) {
      e = findNameEntryIn(words.slice(0, words.length - 1).join(' '), dict);
      if (e) return e;
    }
  }
  return null;
}
function applyNameDict(name, dict) {
  var e = findNameEntry(name, dict);
  if (!e) return null;
  /* v1.3.10 (item 2a): when the name carries bracket/pipe
     decorations AND the cleaned form matches the SAME entry,
     localize the cleaned form — the tile shows «النهار», not
     «[EG] النهار» or «النهار | Egypt» */
  if (/[\[\(\|]/.test(name)) {
    var cl0 = cleanChanName(name);
    if (cl0 && findNameEntryIn(cl0, dict) === e) name = cl0;
  }
  var nn = normName(name);
  for (var j = 0; j < e.nks.length; j++) if (nn === e.nks[j]) return e.ar;
  var m = e.re.exec(name);
  if (!m) {
    /* the match came from the CLEANED name (decorations stripped):
       show the Arabic name; a surviving non-decoration tail (a
       channel number, «2», «Premium»…) is kept after it */
    var cl = cleanChanName(name), cn = normName(cl), tail = '';
    for (var q = 0; q < e.nks.length; q++) {
      if (cn.indexOf(e.nks[q]) === 0 && e.nks[q].length >= 2) {
        tail = cl.slice(e.nks[q].length).replace(/^\s+|\s+$/g, '');
        break;
      }
    }
    return tail ? (e.ar + ' ' + tail) : e.ar;
  }
  var out = name.slice(0, m.index + m[1].length) + e.ar + name.slice(m.index + m[0].length);
  out = out.replace(/\s*\|\s*\|/g, ' | ').replace(/\s{2,}/g, ' ')
           .replace(/^[\s|\-–—:]+|[\s|\-–—:]+$/g, '');
  /* v1.3.10 (item 2a): a trailing DECORATION word the raw name
     carried («CBC HD» -> «سي بي سي HD») is not part of the name —
     drop trailing decoration tokens for channel entries (real
     tails like a channel number survive: they are not in the
     decoration set) */
  if (dict === DICT_CHANNELS) {
    var ws = out.split(' ');
    while (ws.length > 1 && CHAN_DECO_RE.test(ws[ws.length - 1])) ws.pop();
    out = ws.join(' ');
  }
  return out || e.ar;
}
var DICT_RECITERS = buildNameDict([
  R('Mishary Rashid Alafasy', 'مشاري راشد العفاسي', 'Mishary Alafasy|Mishary Rashid Al Afasy|Mishary Al Afasi|Alafasy|Al Afasi|Afasi'),
  R('Abdul Basit Abdul Samad', 'عبد الباسط عبد الصمد', 'Abdul Basit Abdus Samad|Abdul Basit Abd El Samed|Abdel Baset Abdel Samad|Abdul Basit|Abdel Baset'),
  R('Mohamed Siddiq El Minshawi', 'محمد صديق المنشاوي', 'Muhammad Siddiq Al Minshawi|Mohamed Siddiq Al Minshawi|Siddiq Al Minshawi|Siddiq El Minshawi|Al Minshawi|El Minshawi|Minshawi'),
  R('Mahmoud Khalil Al Husary', 'محمود خليل الحصري', 'Mahmoud Khalil Al Hussary|Mahmoud Khalil Al Husari|Al Husary|Al Hussary|Husary|Hussary'),
  R('Saad Al Ghamdi', 'سعد الغامدي', 'Saad El Ghamdi|Saad Al Ghamidi|Al Ghamdi'),
  R('Abdul Rahman Al Sudais', 'عبد الرحمن السديس', 'Abdurrahman Al Sudais|Abdulrahman Al Sudais|Al Sudais|Sudais'),
  R('Saud Al Shuraim', 'سعود الشريم', 'Saud Ash Shuraim|Saud Al Shuraym|Al Shuraim|Shuraim'),
  R('Maher Al Muaiqly', 'ماهر المعيقلي', 'Maher Al Mueaqly|Maher Al Muayqali|Maher Al Meaqli|Al Muaiqly'),
  R('Yasser Al Dosari', 'ياسر الدوسري', 'Yasir Al Dosari|Yasser Al Dossari|Yaser Al Dosari|Al Dosari'),
  R('Abdullah Al Juhani', 'عبد الله الجهني', 'Abdullah Awad Al Juhani|Abdullah Al Juhany|Abdullah Awad Al Juhany|Al Juhani'),
  R('Ali Al Hudhaify', 'علي الحذيفي', 'Ali Al Huthaify|Ali Al Hudhaifi|Al Hudhaify|Al Huthaify'),
  R('Ibrahim Al Akhdar', 'إبراهيم الأخضر', 'Ibrahim Al Akhdhar|Ibrahim Al Akdar|Al Akhdar'),
  R('Ahmed Al Ajmi', 'أحمد بن علي العجمي', 'Ahmad Al Ajmi|Ahmed Bin Ali Al Ajmi|Ahmad Bin Ali Al Ajmi|Al Ajmi'),
  R('Abu Bakr Al Shatri', 'أبو بكر الشاطري', 'Abu Bakr Al Shatry|Al Shatri|Al Shatry'),
  R('Hani Ar Rifai', 'هاني الرفاعي', 'Hani Al Rifai|Hany El Rifai|Hani El Rifai|Al Rifai'),
  R('Mohammad Al Luhaidan', 'محمد اللحيدان', 'Mohammed Al Luhaidan|Muhammad Al Luhaidan|Mohamed Al Luhaidan|Al Luhaidan'),
  R('Khalid Al Qahtani', 'خالد القحطاني', 'Khaled Al Qahtani|Khalid Al Qahtany|Al Qahtani'),
  R('Nasser Al Qatami', 'ناصر القطامي', 'Nasser Al Qattami|Naser Al Qatami|Al Qatami'),
  R('Mahmoud Ali Al Banna', 'محمود علي البنا', 'Mahmoud Ali El Banna|Mahmoud Ali Al Bana|Al Banna'),
  R('Mustafa Ismail', 'مصطفى إسماعيل', 'Mostafa Ismail|Mustafa Ismael|Mostafa Ismael'),
  R('Abdul Rahman Al Ossi', 'عبد الرحمن العوسي', 'Abdulrahman Al Ossi|Abdul Rahman Al Osay|Al Ossi'),
  R('Bandar Baleela', 'بندر بليلة', 'Bandar Balila|Bandar Baleelah|Bandar Balilah'),
  R('Raad Al Kurdi', 'رعد الكردي', 'Raad Muhammad Al Kurdi|Raad Mohammed Al Kurdi|Raad Kurdi|Al Kurdi'),
  R('Fatih Seferagic', 'فاتح سفرجيك', ''),
  R('Hazza Al Balushi', 'هزاع البلوشي', 'Hazza Al Baloushi|Hazzaa Al Balushi|Al Balushi'),
  R('Omar Hisham', 'عمر هشام', 'Omar Hisham Al Arabi|Omar Hesham'),
  R('Islam Sobhi', 'إسلام صبحي', 'Islam Sobhy|Islam Subhi'),
  R('Sherif Mostafa', 'شريف مصطفى', 'Sharif Mostafa|Sherif Mustafa'),
  R('Al Zain Mohammed', 'الزين محمد أحمد', 'Al Zain Mohammed Ahmed|Alzain Mohammed|Al Zain Mohamed|Al Zain'),
  R('Abdul Aziz Al Zahrani', 'عبد العزيز الزهراني', 'Abdulaziz Al Zahrani|Abdul Aziz Al Zahrany|Al Zahrani'),
  R('Mohammed Taha Al Junaid', 'محمد طه الجنيد', 'Mohamed Taha Al Junaid|Mohammed Taha|Mohamed Taha|Taha Al Junaid'),
  R('Abdullah Basfar', 'عبد الله بصفر', 'Abdullah Basfar'),
  R('Muhammad Jibreel', 'محمد جبريل', 'Mohammed Jibreel|Muhammad Jibril|Mohamed Jibreel'),
  R('Abdul Muhsin Al Qasim', 'عبد المحسن القاسم', 'Abdulmohsen Al Qasim|Abdul Mohsen Al Qasim|Al Qasim'),
  R('Salah Al Budair', 'صلاح البدير', 'Salah Budair|Salaah Al Budair'),
  R('Tawfiq Al Sayegh', 'توفيق الصائغ', 'Tawfiq As Sayegh|Toufic Al Sayegh'),
  R('Ziyad Patel', 'زياد باتيل', 'Ziyaad Patel'),
  R('Salman Al Utaybi', 'سلمان العتيبي', 'Salman Al Otaibi|Salman Al Utaybi'),
  R('Ahmed Naina', 'أحمد نعينع', 'Ahmed Nuaina|Ahmad Naina|Ahmed Neinaa'),
  R('Mahmoud El Shahat', 'محمود الشحات', 'Mahmoud El Shahat Anwar|Mahmoud Al Shahat'),
  R('Hassan Saleh', 'حسن صالح', 'Hassan Saleh')
]);
var DICT_SINGERS = buildNameDict([
  R('Umm Kulthum', 'أم كلثوم', 'Umm Kulthoum|Om Kalthoum|Um Kulthum|Oum Kalthoum'),
  R('Abdel Halim Hafez', 'عبد الحليم حافظ', 'Abdelhalim Hafez|Abdul Halim Hafez|Abdel Halim'),
  R('Fairuz', 'فيروز', 'Fairouz|Fayrouz'),
  R('Mohammed Abdel Wahab', 'محمد عبد الوهاب', 'Mohamed Abdel Wahab|Mohammed Abdelwahab|Mohamed Abdelwahab|Abdel Wahab'),
  R('Warda Al Jazairia', 'وردة الجزائرية', 'Warda Al Jazaeria|Warda Al Jazairiya|Warda'),
  R('Sabah', 'صباح', ''),
  R('Abdel Aziz Mahmoud', 'عبد العزيز محمود', 'Abdelaziz Mahmoud|Abdul Aziz Mahmoud'),
  R('Layla Mourad', 'ليلى مراد', 'Laila Mourad|Leila Mourad|Layla Morad'),
  R('Asmahan', 'أسمهان', ''),
  R('Farid Al Atrash', 'فريد الأطرش', 'Farid El Atrash'),
  R('Najat Al Saghira', 'نجاة الصغيرة', 'Najat Al Saghirah|Nagat Al Saghira|Najat El Saghira'),
  R('Shadia', 'شادية', 'Shadya'),
  R('Fayza Ahmed', 'فايزة أحمد', 'Faiza Ahmed|Fayza Ahmad'),
  R('Amr Diab', 'عمرو دياب', ''),
  R('Tamer Hosny', 'تامر حسني', 'Tamer Hosni'),
  R('Sherine', 'شيرين عبد الوهاب', 'Sherine Abdel Wahab|Sherine Abdelwahab'),
  R('Angham', 'أنغام', ''),
  R('Assala', 'أصالة', 'Asala Nasri|Assala Nasri|Asala'),
  R('Nancy Ajram', 'نانسي عجرم', ''),
  R('Elissa', 'إليسا', 'Elisa'),
  R('Wael Kfoury', 'وائل كفوري', 'Wael Kfouri'),
  R('George Wassouf', 'جورج وسوف', 'Georges Wassouf|George Wassof'),
  R('Kazem Al Saher', 'كاظم الساهر', 'Kadim Al Sahir|Kazem El Saher|Kadim Al Saher'),
  R('Majida El Roumi', 'ماجدة الرومي', 'Majida Al Roumi|Majida El Roumy'),
  R('Melhem Zein', 'ملحم زين', 'Melhem Zain'),
  R('Mohamed Hamaki', 'محمد حماقي', 'Mohammed Hamaki|Hamaki'),
  R('Hussain Al Jassmi', 'حسين الجسمي', 'Hussein Al Jasmi|Hussain Al Jasmi')
]);
var DICT_RADIO = buildNameDict([
  R('Nogoum FM', 'نجوم إف إم', 'Nogoum'),
  R('Nile FM', 'نايل إف إم', ''),
  R('Radio Masr', 'راديو مصر', ''),
  R('Mega FM', 'ميجا إف إم', ''),
  R('El Radio 9090', 'الراديو ٩٠٩٠', 'Radio 9090|9090 FM'),
  R('On Sport FM', 'أون سبورت إف إم', 'ON Sport FM'),
  R('DRN', 'دي آر إن', ''),
  R('Radio Hits', 'راديو هيتس', 'Radio Hits 88.2'),
  R('Mix FM', 'ميكس إف إم', ''),
  R('Nagham FM', 'نغم إف إم', ''),
  R('Shaabi FM', 'شعبي إف إم', 'Sh3by FM|Chaabi FM'),
  R('Quran Radio', 'إذاعة القرآن الكريم', 'Quran Kareem Radio|Holy Quran Radio'),
  R('BBC Arabic', 'بي بي سي عربي', 'BBC'),
  R('Monte Carlo Doualiya', 'مونت كارلو الدولية', 'Monte Carlo'),
  R('Sawt El Arab', 'صوت العرب', 'Sawt Al Arab')
]);
var DICT_CHANNELS = buildNameDict([
  R('Al Fajr TV', 'قناة الفجر', 'Al Fajr|Alfajr|Alfajr TV|El Fajr|El Fajr TV|Fajr TV|Fajr'),
  R('Al Majd TV', 'تلفزيون المجد', 'Al Majd'),
  R('Al Jazeera', 'الجزيرة', 'Aljazeera'),
  R('Al Arabiya', 'العربية', 'Alarabiya'),
  R('Al Hadath', 'الحدث', 'Alhadath'),
  R('Al Nahar', 'النهار', 'Alnahar TV'),
  R('CBC', 'سي بي سي', 'CBC Egypt'),
  R('DMC', 'دي إم سي', 'DMC TV'),
  R('ON TV', 'أون', 'ON E|On TV|ON'),
  R('Sada El Balad', 'صدى البلد', 'Sada Al Balad'),
  R('Al Kahera Wal Nas', 'القاهرة والناس', 'Al Qahera Wal Nas|Kahera Wal Nas'),
  R('Extra News', 'إكسترا نيوز', 'CBC Extra News'),
  R('Al Aoula', 'الأولى', 'Al Oula|Al Oula TV'),
  R('Arryadia', 'الرياضية', 'Arriyadia'),
  R('Al Magharibia', 'المغاربية', 'Al Maghribia'),
  R('Al Nahar Laki', 'النهار لكي', ''),
  R('Al Nahar Drama', 'النهار دراما', ''),
  R('CBC Drama', 'سي بي سي دراما', ''),
  R('DMC Drama', 'دي إم سي دراما', ''),
  R('ON Drama', 'أون دراما', 'On Drama'),
  R('Al Nahar Cinema', 'النهار سينما', ''),
  R('Rotana Khalijiah', 'روتانا خليجية', 'Rotana Khalijia|Rotana Khalijiya'),
  R('Rotana Masriya', 'روتانا مصرية', 'Rotana Masriya|Rotana Masria'),
  R('Rotana Cinema', 'روتانا سينما', ''),
  R('Rotana Classic', 'روتانا كلاسيك', 'Rotana Klassic'),
  R('Spacetoon', 'سبيستون', 'Space Toon'),
  R('Jeem TV', 'تلفزيون ج', 'Jeem'),
  R('Baraem', 'براعم', 'Baraem TV'),
  R('Al Erth Al Nabawi', 'الإرث النبوي', 'Al Irth Al Nabawi'),
  R('Al Resalah', 'الرسالة', 'Al Resala|Al Risala'),
  R('Iqraa', 'اقرأ', 'Iqra|Iqraa TV|Iqra TV'),
  R('Al Majd Quran', 'المجد للقرآن', 'Al Majd Holy Quran'),
  R('Al Majd Kids', 'المجد للأطفال', ''),
  R('Mazzika', 'مزيكا', 'Mazika'),
  R('Melody', 'ميلودي', 'Melody Hits'),
  R('Mazzika Zoom', 'مزيكا زوم', 'Mazika Zoom'),
  R('Al Mehwar', 'المحور', 'Al Mehwar TV|El Mehwar'),
  R('Al Shams', 'الشمس', 'Al Shams TV'),
  R('Al Hadath Al Youm', 'الحدث اليوم', 'Al Hadath Al Yom'),
  R('Ten TV', 'تن', 'TeN|Ten'),
  R('Al Ahram', 'الأهرام', 'Al Ahram TV'),
  R('Nile Drama', 'نايل دراما', ''),
  R('Nile Cinema', 'نايل سينما', ''),
  R('Nile Comedy', 'نايل كوميدي', ''),
  R('Nile Life', 'نايل لايف', ''),
  R('Nile News', 'نايل أخبار', ''),
  R('Nile Sport', 'نايل سبورت', 'Nile Sports'),
  R('Maspero Zaman', 'ماسبيرو زمان', 'Maspiro Zaman'),
  R('Al Kahera', 'القاهرة', 'Al Qahera|Al Kahira'),
  R('Al Iskandariya', 'الإسكندرية', 'Al Eskandariya|Al Iskandaria'),
  /* v1.3.10 (item 2a): the dictionary grows to the full well-known
     Arab channel universe — in 1.3.8/1.3.9 only 50 channels were
     known, so most of the owner's foreign-server Live grid had no
     Arabic name at all. Containment keeps trailing numbers and
     qualifiers («beIN Sports 3» -> «بي إن سبورت 3»). */
  R('Al Qahera News', 'القاهرة الإخبارية', 'Al Qahera Al Ikhbariya|Al Kahera News|Cairo News|Al Qahera Ikhbariya'),
  R('Sky News Arabia', 'سكاي نيوز عربية', 'Sky News Arabia|Sky News'),
  R('Al Mayadeen', 'الميادين', 'Al Mayadin|Mayadeen'),
  R('Al Manar', 'المنار', 'Al Manar TV|Manar'),
  R('Al Jazeera Mubasher', 'الجزيرة مباشر', 'Aljazeera Mubasher|Al Jazeera Live'),
  R('Al Jazeera Documentary', 'الجزيرة الوثائقية', 'Aljazeera Documentary|Al Jazeera Doc'),
  R('Al Arabi TV', 'التلفزيون العربي', 'Al Araby|Al Arabi|Al Araby TV'),
  R('Al Araby 2', 'العربي 2', 'Al Arabi 2'),
  R('Al Ghad TV', 'الغد', 'Al Ghad|Alghad'),
  R('Al Mashhad', 'المشهد', 'Al Mashhad TV'),
  R('Asharq News', 'الشرق للأخبار', 'Asharq|Asharq Bloomberg'),
  R('Al Ekhbariya', 'الإخبارية', 'Al Ikhbariya|Al Ekbariya|Saudi News'),
  R('RT Arabic', 'روسيا اليوم', 'RT Arabic|Russia Today Arabic'),
  R('France 24 Arabic', 'فرانس 24', 'France 24|France24'),
  R('BBC Arabic', 'بي بي سي عربي', 'BBC News Arabic|BBC'),
  R('Al Hurra', 'الحرة', 'Alhurra|Al Hurra TV'),
  R('Roya TV', 'رؤيا', 'Roya'),
  R('Al Mamlaka', 'المملكة', 'Al Mamlaka TV|Almamlaka'),
  R('Jordan TV', 'التلفزيون الأردني', 'Jordan Satellite Channel|Al Urdoniya|Al Ordonia'),
  R('Kuwait TV', 'تلفزيون الكويت', 'KTV|Kuwait 1|Al Kuwait'),
  R('Oman TV', 'تلفزيون عُمان', 'Oman Satellite|Oman General'),
  R('Bahrain TV', 'تلفزيون البحرين', 'Bahrain Satellite|Al Bahrain'),
  R('Saudi TV', 'القناة السعودية', 'Al Saudiya|Saudi 1|Saudi Channel'),
  R('SBC', 'إس بي سي', 'SBC TV'),
  R('Al Thaqafiya', 'الثقافية', 'Al Thaqafiya|Saudi Culture|Al Thaqafia'),
  R('Sharjah TV', 'الشارقة', 'Al Sharjah|Sharjah'),
  R('Al Emarat', 'الإمارات', 'Emarat TV|Al Emarat TV'),
  R('Abu Dhabi TV', 'أبوظبي', 'Abu Dhabi|AD TV|Abu Dhabi General'),
  R('Abu Dhabi Drama', 'أبوظبي دراما', 'AD Drama'),
  R('Dubai TV', 'دبي', 'Dubai|Dubai General'),
  R('Sama Dubai', 'سما دبي', 'Sama Dubai TV'),
  R('Al Masriya', 'الفضائية المصرية', 'Al Masrya|Al Masreya|Egyptian Satellite'),
  R('Al Thaniya', 'القناة الثانية', 'Al Thaniya TV|Al Thania|El Tanya'),
  R('Nile Family', 'نايل فاميلي', 'Nile Al Aela|Nile Family TV'),
  R('Nile Culture', 'النيل الثقافية', 'Nile Cultural|Nile Thaqafiya|Nile Culture TV'),
  R('Nile Variety', 'نايل منوعات', 'Nile Manawaat|Nile Variety TV'),
  R('Dream TV', 'دريم', 'Dream 2|Dream'),
  R('Al Asema', 'العاصمة', 'Al Assema|El Asema|Al Asema TV'),
  R('Sada El Balad 2', 'صدى البلد 2', 'Sada Al Balad 2'),
  R('Al Kahera Wal Nas 2', 'القاهرة والناس 2', 'Al Qahera Wal Nas 2'),
  R('CBC Sofra', 'سي بي سي سفرة', 'CBC Sofra TV'),
  R('Fatafeat', 'فتافيت', 'Fatafeat TV'),
  R('Al Nahar Noor', 'النهار نور', 'Al Nahar Nour'),
  R('Watania 1', 'الوطنية 1', 'Al Watania 1|Tunisia National 1'),
  R('Watania 2', 'الوطنية 2', 'Al Watania 2'),
  R('Nessma', 'نسمة', 'Nessma TV'),
  R('Hannibal TV', 'حنبعل', 'Hannibal'),
  R('Attessia', 'التاسعة', 'Attessia TV|El Tasiaa'),
  R('El Hiwar Ettounsi', 'الحوار التونسي', 'El Hiwar'),
  R('2M Monde', 'القناة الثانية المغربية', '2M|2M TV|2M Monde TV'),
  R('Medi 1 TV', 'ميدي 1', 'Medi1|Medi 1'),
  R('Tamazight', 'تمازيغت', 'Tamazight TV'),
  R('Libya Al Ahrar', 'ليبيا الأحرار', 'Libya Alahrar'),
  R('Palestine TV', 'تلفزيون فلسطين', 'Palestine Satellite|Falasteen'),
  R('Syria TV', 'السورية', 'Syria Satellite|Al Souria|Syrian TV'),
  R('LBC', 'إل بي سي', 'LBCI|LBC International'),
  R('MTV Lebanon', 'إم تي في', 'MTV|Murr TV|Al MTV'),
  R('Al Jadeed', 'الجديد', 'Al Jadeed TV|New TV Lebanon'),
  R('OTV Lebanon', 'أو تي في', 'OTV'),
  R('Tele Liban', 'تلفزيون لبنان', 'Tele Liban TV'),
  R('NBN', 'إن بي إن', 'NBN Lebanon'),
  R('Al Dafrah', 'الظفرة', 'Al Dafrah TV'),
  R('Fujairah TV', 'الفجيرة', 'Fujairah'),
  R('Ajman TV', 'عجمان', 'Ajman'),
  R('Qatar TV', 'تلفزيون قطر', 'Qatar Television|Al Qatar'),
  R('Al Rayyan', 'الريان', 'Al Rayyan TV'),
  R('Al Rahma', 'الرحمة', 'Al Rahma TV|Alrahma'),
  R('Al Nas TV', 'الناس', 'Al Naas|Al Nas'),
  R('Al Hafez', 'الحافظ', 'Al Hafez TV'),
  R('Al Azhari', 'الأزهري', 'Azhari TV'),
  R('Misr Quran Kareem', 'مصر قرآن كريم', 'Misr Quran|Egypt Quran Kareem|Misr Quran Karim'),
  R('Makkah TV', 'قناة مكة', 'Makkah Channel|Makkah'),
  R('Al Sunnah Al Nabawiyah', 'السنة النبوية', 'Sunnah TV|Sunnah Channel'),
  R('Al Quran Al Kareem', 'القرآن الكريم', 'Al Quran Al Kareem TV|Saudi Quran|Quran Kareem TV'),
  R('MBC 1', 'إم بي سي 1', 'MBC'),
  R('MBC Masr', 'إم بي سي مصر', 'MBC Egypt|MBC مصر'),
  R('MBC Masr 2', 'إم بي سي مصر 2', 'MBC مصر 2'),
  R('MBC 2', 'إم بي سي 2', ''),
  R('MBC 3', 'إم بي سي 3', ''),
  R('MBC 4', 'إم بي سي 4', ''),
  R('MBC Action', 'إم بي سي أكشن', ''),
  R('MBC Drama', 'إم بي سي دراما', ''),
  R('MBC Bollywood', 'إم بي سي بوليوود', ''),
  R('MBC Iraq', 'إم بي سي العراق', 'MBC Al Iraq'),
  R('Wanasah', 'وناسة', 'Wanasah TV'),
  R('ART Aflam', 'إيه آر تي أفلام', 'ART Aflam 1|ART Aflam 2'),
  R('ART Cinema', 'إيه آر تي سينما', ''),
  R('ART Hekayat', 'إيه آر تي حكايات', 'ART Hekayat 1|ART Hekayat 2'),
  R('Rotana Drama', 'روتانا دراما', ''),
  R('Rotana Music', 'روتانا موسيقى', 'Rotana Clip'),
  R('Zee Aflam', 'زي أفلام', ''),
  R('Zee Alwan', 'زي ألوان', ''),
  R('B4U Aflam', 'بي فور يو أفلام', ''),
  R('CN Arabia', 'كرتون نتورك بالعربية', 'Cartoon Network Arabia|CN Arabia'),
  R('Majid Kids', 'ماجد', 'Majid TV|Majid Kids TV'),
  R('Toyor Al Janah', 'طيور الجنة', 'Tuyoor Al Janah|Toyor'),
  R('Karameesh', 'كراميش', 'Karameesh TV'),
  R('Semsem', 'سمسم', 'Simsim|Semsem TV'),
  R('beIN Sports Premium', 'بي إن سبورت بريميوم', 'beIN Sports Premium 1|beIN Sports Premium 2|beIN Sports Premium 3'),
  R('beIN Sports Xtra', 'بي إن سبورت إكسترا', 'beIN Sports Xtra 1|beIN Sports Xtra 2'),
  R('beIN Sports News', 'بي إن سبورت الإخبارية', 'beIN Sports News HD'),
  R('beIN Sports', 'بي إن سبورت', 'beIN Sport|beIN'),
  R('ON Time Sports', 'أون تايم سبورتس', 'On Time Sports|ON Time Sport'),
  R('ON Sport', 'أون سبورت', 'ON Sports'),
  R('Abu Dhabi Sports', 'أبوظبي الرياضية', 'AD Sports|Abu Dhabi Sport'),
  R('Dubai Sports', 'دبي الرياضية', 'Dubai Sport'),
  R('SSC', 'إس إس سي', 'SSC Sports|SSC Extra'),
  R('Al Kass', 'الكأس', 'Al Kass Sports|Alkass'),
  R('Oman Sports', 'عُمان الرياضية', 'Oman Sport'),
  R('Bahrain Sports', 'البحرين الرياضية', 'Bahrain Sport'),
  R('Kuwait Sport', 'الكويت الرياضية', 'Kuwait Sports|KTV Sport'),
  /* Al Hayat deliberately absent (owner order). */
]);
function rawCatName(kind, catId) {
  if (kind === 'sport') kind = 'live';   /* v1.3.10: sport items live in the live catalog */
  if (catId == null) return '';
  var cats = kindCats(kind);
  for (var i = 0; i < cats.length; i++)
    if (String(cats[i].category_id) === String(catId)) return String(cats[i].category_name || '');
  return '';
}
/* v1.3.10 (item 4): SPORT is its own section for favorites and
   history («المفضلات في الأفلام تبقى منفصلة عن المباشر تبقى منفصلة
   عن المسلسلات تبقى منفصلة عن الرياضة»). A live item belongs to
   Sport when its category is a sports category — the same test the
   «رياضة» home tile has always used to find its category, factored
   out of renderBrowse's pendingSport jump. */
function isSportsCatName(name) {
  var nm = stripBrand(String(name == null ? '' : name));
  return nm.indexOf('رياض') >= 0 || /sport/i.test(nm) || nm.indexOf('كرة') >= 0;
}
function sectionOfItem(kind, catId) {
  if (kind === 'live' && catId != null && isSportsCatName(rawCatName('live', catId))) return 'sport';
  return kind;
}
/* which name-group a category belongs to, from its RAW server name
   (brand-stripped): Quran recitation, radio stations, or music */
function catGroupOf(kind, catId) {
  var nm = stripBrand(rawCatName(kind, catId)).toLowerCase();
  if (!nm) return null;
  if (/قرآن|قران|quran|koran|مصحف|مصاحف|تلاو/.test(nm)) return 'quran';
  if (/راديو|اذاعة|إذاعة|radio|\bfm\b/.test(nm)) return 'radio';
  if (/موسيق|أغان|اغان|طرب|music|songs|غناء/.test(nm)) return 'music';
  return null;
}
function isMostlyLatin(s) {
  var lat = 0, ar = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) lat++;
    else if (c >= 0x600 && c <= 0x6FF) ar++;
  }
  return lat >= 3 && lat > ar;
}
/* v1.3.16 (addendum 12a): English mode is symmetric — an Arabic
   name with a KNOWN Latin form shows the Latin form: the Latin
   title a distributor appended in parentheses («الأرنب المشاغب
   (Big Buck Bunny)» -> «Big Buck Bunny»), or the dictionary
   entry's canonical Latin name when the Arabic name IS the
   entry's Arabic form. Unknown names pass through untouched. */
function latinFormOf(name, kind, catId) {
  var m = /\(([^()]*[A-Za-z][^()]*)\)\s*$/.exec(String(name));
  if (m) return m[1].replace(/^\s+|\s+$/g, '');
  var nn = normName(name), dicts = [DICT_CHANNELS, DICT_RECITERS, DICT_SINGERS, DICT_RADIO], d, i;
  for (d = 0; d < dicts.length; d++) {
    for (i = 0; i < dicts[d].length; i++) {
      if (normName(dicts[d][i].ar) === nn) return dicts[d][i].en;
    }
  }
  return null;
}
function localizeItemName(name, kind, catId) {
  if (!name) return name;
  if (lang === 'en') {
    if (/[\u0600-\u06FF]/.test(name)) {
      var lf = latinFormOf(name, kind, catId);
      if (lf) return lf;
    }
    return name;
  }
  if (lang !== 'ar') return name;
  var grp = catGroupOf(kind, catId);
  var out = null;
  if (grp === 'quran') out = applyNameDict(name, DICT_RECITERS);
  else if (grp === 'music') out = applyNameDict(name, DICT_SINGERS);
  else if (grp === 'radio') out = applyNameDict(name, DICT_RADIO);
  if (out) return out;
  /* v1.3.10 (item 2a): the channel dictionary now applies to EVERY
     live tile — the old «predominantly Latin» gate let mixed-script
     names («MBC مصر», «Al Nahar HD») fall through untranslated.
     Matching itself is the guard: a name that matches no dictionary
     entry (raw, cleaned, or country-trimmed) renders unchanged. */
  if (kind === 'live' || kind === 'sport') {
    out = applyNameDict(name, DICT_CHANNELS);
    if (out) return out;
    /* v1.3.16 (addendum 12a): a channel named after a dictionary
       person (a Quran reciter, a singer, a radio voice) renders
       the person's Arabic name WHATEVER category the server filed
       it under — the group-gated lookups above only fire when the
       category name itself classifies, and his reciter channels
       sat in Latin under categories that do not */
    out = applyNameDict(name, DICT_RECITERS) || applyNameDict(name, DICT_SINGERS) ||
          applyNameDict(name, DICT_RADIO);
    if (out) return out;
    /* v1.3.11 (owner emphasis): WORD-LEVEL Arabicization — package
       names built from common English words («Max Kids HD») match
       no full-name dictionary entry, so they stayed English on his
       TV even though every word in them is translatable. When (and
       only when) no full-name match exists, translate the name
       word by word: decoration tokens are already stripped by
       cleanChanName, known words map to Arabic, unknown words and
       numbers pass through untouched. «Max Kids HD» -> «ماكس
       أطفال»; «Beout Q» has no mappable word and stays as-is.
       Live/sport channel names ONLY — movie/series titles are
       proper titles and are never word-translated. */
    out = wordArabizeChanName(name);
    if (out) return out;
  }
  return name;
}
var CHAN_WORD_MAP = {
  max: 'ماكس', plus: 'بلس', pro: 'برو', kids: 'أطفال', cinema: 'سينما',
  drama: 'دراما', action: 'أكشن', comedy: 'كوميدي', fantasy: 'خيالي',
  family: 'عائلية', news: 'أخبار', sport: 'رياضة', sports: 'رياضة',
  movies: 'أفلام', series: 'مسلسلات', music: 'موسيقى', quran: 'قرآن',
  islamic: 'إسلامية', documentary: 'وثائقية', cartoon: 'كارتون',
  baby: 'أطفال', gold: 'جولد', classic: 'كلاسيك', new: 'جديد',
  world: 'العالم', arab: 'عرب', egypt: 'مصر'
};
function wordArabizeChanName(name) {
  var cl = cleanChanName(name);
  if (!cl) return null;
  var words = cl.split(' '), out = [], changed = false;
  for (var i = 0; i < words.length; i++) {
    var m = CHAN_WORD_MAP[words[i].toLowerCase()];
    if (m) { out.push(m); changed = true; }
    else out.push(words[i]);
  }
  return changed ? out.join(' ') : null;
}
/* Bundled portrait for a dictionary person (Quran reciters / Music
   singers). v1.3.9 (item 3): the portrait is the tile's PRIMARY
   image for a dictionary person — in v1.3.8 it was only a fallback
   behind the server icon, and on the owner's server the icons load
   fine (often generic banners), so he never saw a single portrait
   («حطي لي على كل فنان صورة، على كل قرآن صورة الشيخ»). The map is
   portraits.js (window.WESAL_PORTRAITS), keyed by the SAME
   normalized canonical name as the dictionary entries (entry.pk). */
function portraitUrlFor(name, kind, catId) {
  var grp = catGroupOf(kind, catId);
  if (grp !== 'quran' && grp !== 'music') return '';
  var e = findNameEntry(name, grp === 'quran' ? DICT_RECITERS : DICT_SINGERS);
  if (!e) return '';
  var map = window.WESAL_PORTRAITS;
  return (map && map[e.pk]) ? map[e.pk] : '';
}
/* v1.3.10 (item 2b): bundled channel LOGOS — the portrait pack's
   twin for Live. On the owner's foreign server many channels ship
   NO stream_icon at all (and the rest are hotlinked banners his
   network may not even reach), so the Live grid was a wall of name
   tiles («مفيش صور في القنوات»). The pack (logos.js ->
   window.WESAL_LOGOS, files under app/logos/) is keyed by the SAME
   normalized canonical name as DICT_CHANNELS entries (entry.pk),
   sourced from the repo's own hosted logo set and iptv-org's
   public logo files, and — like the portraits — it is the tile's
   PRIMARY image for a dictionary channel: bundled logo -> server
   icon -> name tile. */
function logoUrlFor(name, kind) {
  if (kind !== 'live' && kind !== 'sport') return '';
  var e = findNameEntry(name, DICT_CHANNELS);
  if (!e) return '';
  var map = window.WESAL_LOGOS;
  return (map && map[e.pk]) ? map[e.pk] : '';
}
var GENERIC_ICON_RE = /(placeholder|no[-_]?image|noimage|no[-_]?poster|default[-_]?(img|image|logo|icon)|coming[-_]?soon|dummy)/i;
/* tile image error chain: the visible image failed -> walk to the
   next URL in data-next (v1.3.9: portrait -> server icon for a
   dictionary person; v1.3.8's data-portrait is still honored) ->
   name tile */
/* v1.3.15 (item 2): the home QR tile must never sit blank — if
   the qr.png image fails for any reason (on the owner's TV it
   rendered as an empty dark box), swap in the short-link text
   plate. Wired via the img's onerror attribute, plus a state
   check on every home entry for failures that never fire it. */
window.qrImgErr = function (img) {
  if (!img || img.getAttribute('data-qr-dead')) return;
  img.setAttribute('data-qr-dead', '1');
  img.style.display = 'none';
  var box = img.parentNode;
  var fb = box ? box.querySelector('.qr-fallback') : null;
  if (fb) fb.style.display = 'flex';
};
function checkHomeQr() {
  var box = document.querySelector('.home-qr');
  if (!box) return;
  var img = box.querySelector('.qr-img');
  if (img && img.complete && img.naturalWidth === 0) window.qrImgErr(img);
}
window.tileImgErr = function (el) {
  var p = el.getAttribute('data-next') || el.getAttribute('data-portrait');
  if (p) {
    el.removeAttribute('data-next');
    el.removeAttribute('data-portrait');
    el.onerror = function () { window.tileImgDead(this); };
    el.src = p;
    return;
  }
  window.tileImgDead(el);
};
/* v1.3.11 (item 3): the DESIGNED name tile. A tile with no usable
   image used to render its name as plain text starting at the TOP
   of the image area, where the favorite heart (top corner) sat ON
   the name's first letter (the owner's photo: the heart covering
   the «M» of «Max»). Now the fallback is artwork: a gradient
   derived deterministically from the name itself (same name ->
   same colors on every surface), with the name centered in the
   middle band, horizontally padded clear of BOTH corner badges.
   tileImgDead is the chain's terminal step: it paints the same
   gradient onto the thumb and swaps in a real .nt-name element,
   so an image that fails mid-load lands on the identical design. */
function nameHue(name) {
  var s = String(name == null ? '' : name), h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}
function nameTileGradient(name) {
  var h = nameHue(name);
  return 'linear-gradient(160deg, hsl(' + h + ',48%,36%), hsl(' + ((h + 36) % 360) + ',55%,17%))';
}
window.tileImgDead = function (el) {
  var p = el.parentNode;
  if (p) {
    var nm = p.getAttribute('data-nm') || '';
    try { p.style.background = nameTileGradient(nm); } catch (e) {}
    p.classList.add('nt-on');
    /* a REAL .nt-name element replaces the failed image (the old
       ::after carried the name — it is gone: a pseudo-element's
       text cannot be width-capped the way the span can) */
    if (!p.querySelector('.nt-name')) {
      var d = document.createElement('div');
      d.className = 'nt-name' + (p.className.match(/ nm-(lg|xl)/) ? ' nm-' + RegExp.$1 : '');
      d.style.background = nameTileGradient(nm);
      var sp = document.createElement('span');
      sp.className = 'nt-txt';
      sp.textContent = nm;
      d.appendChild(sp);
      p.appendChild(d);
    }
  }
  el.remove();
};

/* ---------------- browse (live / movies / series) — two-pane ----------------
   Colored top bar (chevron back + title + sort), a sidebar of views and
   categories on the inline-start side, and the items grid as main pane.
   Selecting a sidebar row swaps the grid in place. */
function sectionTitle(kind) { return t(kind === 'live' ? 'home_live' : (kind === 'movies' ? 'home_movies' : 'home_series')); }
function openBrowse(kind, sport) {
  pushNav(null);                    /* Back returns to Home */
  browse.kind = kind; browse.catId = 'first'; browse.view = 'cat';
  browse.pendingSport = !!sport;
  /* v1.3.10 (item 4): entering via the Sport home tile opens a
     SPORT session — its sidebar «المفضلة»/«المشاهدة الأخيرة» rows
     show Sport entries only (see sectionSnaps) */
  browse.sport = !!sport && kind === 'live';
  browseRestoreKey = null;   /* a fresh section starts on its selected row */
  /* v1.3.16 (addendum 9): Sport is a section in its own right —
     its header names «رياضة», exactly like the other three
     sections name themselves. v1.3.19: the header is the plain
     dark photo-2 composition (see #browse-head) — no gradient
     bar, no section accent class, no account name. */
  $('browse-title').textContent = browse.sport ? t('home_sport') : sectionTitle(kind);
  showScreen('screen-browse');
  renderBrowse();
}
function browseData() {
  if (browse.kind === 'live') {
    /* v1.3.16 (addendum 9): a SPORT session's data is the sport
       slice of the live catalog — its sidebar lists only sports
       categories and its «الكل» / «أضيف مؤخرًا» counts are the
       section's own totals, the same arrangement Movies/Series/
       Live present (before this, Sport counted ALL live items) */
    if (browse.sport) {
      var scats = cache.liveCats.filter(function (c) { return isSportsCatName(String(c.category_name || '')); });
      var sids = {};
      for (var si = 0; si < scats.length; si++) sids[String(scats[si].category_id)] = true;
      var sitems = cache.live.filter(function (it) { return !!sids[String(it.category_id)]; });
      return { cats: scats, items: sitems };
    }
    return { cats: cache.liveCats, items: cache.live };
  }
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
/* v1.3.3 (addendum O): long names SHRINK instead of being cut —
   above ~24 chars the title steps down a size, above ~40 the
   smallest size; ellipsis remains only as the last resort */
function nameSizeClass(name) {
  var n = String(name == null ? '' : name).length;
  return n > 40 ? ' nm-xl' : (n > 24 ? ' nm-lg' : '');
}
function sideRowHtml(view, catId, label, selected, count) {
  /* v1.3.14: an optional count pill at the row's far side */
  var c = (typeof count === 'number') ? '<span class="side-count">' + count + '</span>' : '';
  return '<div class="side-row focusable' + (selected ? ' selected' : '') + nameSizeClass(label) + '" data-view="' + view + '"' +
    (catId != null ? ' data-cat="' + esc(catId) + '"' : '') + '><span class="side-label">' + esc(label) + '</span>' + c + '</div>';
}
/* ---------------- v1.3.9: every list belongs to its own section ----
   The owner REJECTED the v1.3.8 section tabs outright («خلي كل قايمة
   خاصة بنفسها»): there is NO shared Favorites/History screen and NO
   «الكل» view anywhere. Each section's sidebar carries its own
   «المفضلة» and «المشاهدة الأخيرة» rows, and those grids show ONLY
   that section's entries.
   Which section a stored entry belongs to is decided by the loaded
   catalog FIRST: when the entry's id exists in exactly one section
   of the catalog, that section wins over the stored kind — this
   repairs entries older versions mislabeled (the owner watched a
   series and found it filed under Movies). Episodes always belong
   to Series. Only when the id is unknown to the catalog, or present
   in several sections, does the stored kind decide; the URL-shape
   guess survives solely as the last resort for pre-1.3.8 entries
   that carry no kind at all. New recordings never consult the URL:
   their kind is written at the source from the section the item was
   opened from (tile data-kind / episode rows / search item kind). */
var secIndex = null, secIndexSig = '';
function catalogSectionIndex() {
  var sig = cache.live.length + '/' + cache.vod.length + '/' + cache.series.length;
  if (secIndex && secIndexSig === sig) return secIndex;
  var map = {};
  function add(arr, sec, isSeries) {
    for (var i = 0; i < arr.length; i++) {
      var id = String(isSeries ? arr[i].series_id : arr[i].stream_id);
      if (!map[id]) map[id] = {};
      map[id][sec] = true;
    }
  }
  add(cache.live, 'live', false);
  add(cache.vod, 'movies', false);
  add(cache.series, 'series', true);
  secIndex = map; secIndexSig = sig;
  return map;
}
function storedSection(sn) {
  if (!sn) return 'movies';
  if (sn.kind === 'episode') return 'series';
  if (sn.kind === 'live' || sn.kind === 'movies' || sn.kind === 'series' || sn.kind === 'sport') return sn.kind;
  var u = String(sn.url || '');
  if (/\/series\//.test(u)) return 'series';
  if (/\/movie\//.test(u)) return 'movies';
  if (/\/live\//.test(u) || sn.type === 'hls') return 'live';
  return 'movies';
}
function snapSection(sn) {
  if (!sn) return 'movies';
  if (sn.kind === 'episode') return 'series';
  /* v1.3.10 (item 4): Sport — a kind recorded as 'sport' stays
     Sport, and a legacy entry stored as 'live' whose recorded
     category is a sports category RE-FILES to Sport here (the
     1.3.9 repair mechanism, extended). The category test runs
     before the catalog index on purpose: the catalog only knows
     the item is «live», never that its category is sports. When
     the categories are not loaded yet the name lookup is empty
     and the entry keeps its stored section until the next render. */
  if (sn.kind === 'sport') return 'sport';
  if (sn.kind === 'live' && sn.cat != null && isSportsCatName(rawCatName('live', sn.cat))) return 'sport';
  if (cache.loaded) {
    var secs = catalogSectionIndex()[String(sn.id)];
    if (secs) {
      var only = null, count = 0;
      for (var k in secs) { only = k; count++; }
      if (count === 1) return only;
    }
  }
  return storedSection(sn);
}
/* the snap as a section grid renders it: when the catalog proves the
   stored kind wrong, the tile carries the catalog's kind so opening
   it and toggling its heart behave in the right section. Episode
   snaps keep kind 'episode' — they play from their own stored URL. */
function repairSnap(sn) {
  if (sn.kind === 'episode') return sn;
  var sec = snapSection(sn);
  if (sec === storedSection(sn)) return sn;
  var cp = {};
  for (var k in sn) cp[k] = sn[k];
  cp.kind = sec;
  return cp;
}
/* two stored snapshots are the same entry when their ids match AND
   they belong to the same section (the catalog-repaired one), so a
   legacy entry stored under a wrong kind is still found — and
   removed — from the section it actually belongs to. Episodes share
   the Series section with series items but live in their own id
   namespace, so an episode entry never equals a series entry. */
function sameSnapEntry(a, b) {
  if (!a || !b) return false;
  if (String(a.id) !== String(b.id)) return false;
  if ((a.kind === 'episode') !== (b.kind === 'episode')) return false;
  return snapSection(a) === snapSection(b);
}
/* ONLY the current section's entries, repaired — the one and only
   source for the per-section Favorites / Recently Watched grids */
function sectionSnaps(key) {
  /* v1.3.10 (item 4): the section this browse session serves —
     a Sport session shows ONLY sport entries; a Live session
     shows live entries with the sport ones filed away to Sport */
  var sec = browse.sport ? 'sport' : browse.kind;
  var out = [];
  var arr = storeList(key);
  for (var i = 0; i < arr.length; i++) {
    if (snapSection(arr[i]) === sec) out.push(repairSnap(arr[i]));
  }
  return out;
}

function renderBrowse() {
  domGen++;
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
  /* v1.3.9: the heart index is keyed by catalog-repaired section —
     rebuild it now that this render may have more of the catalog
     resident than the last one did (external servers fill staged) */
  loadFavIndex();
  /* «رياضة» shortcut: once categories exist, jump to the first sports one */
  if (browse.pendingSport) {
    browse.pendingSport = false;
    for (var s = 0; s < data.cats.length; s++) {
      var nm = String(data.cats[s].category_name || '');
      if (isSportsCatName(nm)) {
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
    $('browse-title').textContent = browse.sport ? t('home_sport') : sectionTitle(browse.kind);
  }
  /* v1.3.14: sidebar counts — «الكل» carries the section total,
     «أضيف مؤخرًا» the number its (capped) view shows, and every
     category row its loaded item count.
     v1.3.16 (addendum 11a): the row ORDER is the owner's Movies
     template, identical on all four sections: search, «الكل»,
     «أضيف مؤخرًا», «المفضلة», «المشاهدة الأخيرة», categories. */
  var html = sideRowHtml('search', null, t('side_search_in') + (browse.sport ? t('home_sport') : sectionTitle(browse.kind)), false);
  html += sideRowHtml('cat', 'all', t('side_all'), v === 'cat' && String(browse.catId) === 'all', data.items.length);
  html += sideRowHtml('latest', null, t('side_recent'), v === 'latest', Math.min(100, data.items.length));
  html += sideRowHtml('favs', null, t('side_favs'), v === 'favs');
  if (settings.history) html += sideRowHtml('history', null, t('side_history'), v === 'history');
  html += '<div class="side-divider"></div>';
  for (var i = 0; i < data.cats.length; i++) {
    var c = data.cats[i];
    html += sideRowHtml('cat', c.category_id, localizeCatName(c.category_name),
      v === 'cat' && String(browse.catId) === String(c.category_id),
      (cache.byCat[browse.kind][String(c.category_id)] || []).length);
  }
  sideEl.innerHTML = html;
  var rows = sideEl.querySelectorAll('.side-row');
  for (var j = 0; j < rows.length; j++) rows[j].addEventListener('click', onSideRowClick);

  /* v1.3.9: the Favorites / Recently Watched repair pass is only as
     good as the loaded catalog — on external servers the sections
     fill category by category, so keep the staged fill running
     while either view is open and re-render as it lands (the same
     pattern search has always used). On our gateway everything is
     already resident and this is a no-op. */
  if (v === 'favs' || v === 'history') {
    ['live', 'movies', 'series'].forEach(function (k) {
      if (!cache.allLoaded[k]) ensureAllCats(k, function () {
        if (activeScreen === 'screen-browse' &&
            (browse.view === 'favs' || browse.view === 'history')) renderBrowse();
      });
    });
  }

  if (cache.loadError && v !== 'favs' && v !== 'history' && !data.items.length) {
    /* the catalog fetch failed: a VISIBLE error + retry, never a
       silent empty grid (v1.3.1 hardening) */
    delete pagers['browse-grid'];
    gridEl.innerHTML = gridErrorHtml();
    wireGridRetry(gridEl);
  } else if (v === 'favs') {
    /* v1.3.9: THIS section's favorites only — the sidebar's own
       «المفضلة» row, no tabs, no cross-section view anywhere */
    var favs = sectionSnaps(FAVS_KEY);
    renderSnapTiles(gridEl, favs, 'favs');
    restoreGridState(gridEl, favs);
  } else if (v === 'history') {
    /* v1.3.9: THIS section's Recently Watched only — a series the
       owner watched lives under Series, never inside Movies */
    var histItems = sectionSnaps(HIST_KEY);
    renderSnapTiles(gridEl, histItems, 'history');
    restoreGridState(gridEl, histItems);
  } else if (v === 'latest') {
    /* v1.3.14: «أضيف مؤخرًا» — numeric stream id descending (the
       newest additions carry the highest ids), capped at 100 */
    var latest = data.items.slice().sort(function (a, b) {
      return (Number(itemIdOf(b, browse.kind)) || 0) - (Number(itemIdOf(a, browse.kind)) || 0);
    }).slice(0, 100);
    if (latest.length) { renderTiles(gridEl, latest, browse.kind); restoreGridState(gridEl, latest); }
    else { delete pagers['browse-grid']; gridEl.innerHTML = '<div class="grid-msg">' + esc(t('no_items')) + '</div>'; }
  } else if (String(browse.catId) === 'all') {
    /* «الكل»: whatever is loaded renders NOW; on external servers the
       remaining categories fill in staged batches behind it */
    if (!cache.allLoaded[browse.kind]) {
      ensureAllCats(browse.kind, function () {
        if (activeScreen === 'screen-browse' && browse.view === 'cat' &&
            String(browse.catId) === 'all') renderBrowse();
      });
    }
    var allItems = browseSortAz ? sortItemsAz(data.items, browse.kind) : data.items;
    if (allItems.length) { renderTiles(gridEl, allItems, browse.kind); restoreGridState(gridEl, allItems); }
    else if (!cache.allLoaded[browse.kind]) {
      delete pagers['browse-grid'];
      gridEl.innerHTML = '<div class="grid-msg">' + esc(t('loading')) + '</div>';
    }
    else { delete pagers['browse-grid']; gridEl.innerHTML = '<div class="grid-msg">' + esc(t('no_items')) + '</div>'; }
  } else if (!cache.catLoaded[browse.kind][String(browse.catId)]) {
    /* first open of this category on an external server: fetch just
       this category; ensureCatItems re-renders when it lands */
    delete pagers['browse-grid'];
    gridEl.innerHTML = '<div class="grid-msg">' + esc(t('loading')) + '</div>';
    ensureCatItems(browse.kind, browse.catId);
  } else {
    var items = cache.byCat[browse.kind][String(browse.catId)] || [];
    if (browseSortAz) items = sortItemsAz(items, browse.kind);
    if (items.length) { renderTiles(gridEl, items, browse.kind); restoreGridState(gridEl, items); }
    else { delete pagers['browse-grid']; gridEl.innerHTML = '<div class="grid-msg">' + esc(t('no_items')) + '</div>'; }
  }
  renderSortBtn();
  refreshSb(sideEl);
  refreshSb(gridEl);
  /* focus: keep a tile/sidebar row that survived the rebuild (top-bar
     buttons manage their own focus via the click path); otherwise
     restore by identity; otherwise the selected sidebar row */
  if (prevFocus && $('screen-browse').contains(prevFocus) &&
      (prevFocus.classList.contains('tile') || prevFocus.classList.contains('side-row') ||
       prevFocus.id === 'browse-sort' || prevFocus.id === 'browse-search')) return;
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
  saveGridState($('browse-grid'));   /* remember where this grid was left */
  browse.view = view;
  if (view === 'cat') browse.catId = this.getAttribute('data-cat');
  renderBrowse();
}
/* v1.3.3 (addendum M): favorites are a HEART badge on every tile —
   an inline SVG (the TV font turns ♥/✕ glyphs into tofu boxes),
   outline when not a favorite, filled accent when it is. The heart
   is a real focus stop: Up from a focused tile lands on it (one
   key), OK toggles, Down returns to the tile. The yellow key and
   the long-press OK are gone entirely. */
var HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.7C6.4 17 3 13.6 3 9.9 3 7.2 5 5 7.7 5c1.7 0 3.3.9 4.3 2.4C13 5.9 14.6 5 16.3 5 19 5 21 7.2 21 9.9c0 3.7-3.4 7.1-9 10.8z"/></svg>';
var X_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7 L17 17 M17 7 L7 17"/></svg>';
function heartHtml(kind, id) {
  /* v1.3.10 (item 4): «kind» here is the SECTION key the favorites
     index is keyed by (loadFavIndex) — for a live item in a sports
     category that is 'sport', not 'live'. The key is stamped on
     the element (data-hk) so syncHearts can flip exactly the
     hearts that belong to the same section entry. */
  return '<div class="fav-heart focusable' + (isFav(kind, id) ? ' on' : '') + '" data-heart="1" data-hk="' + esc(kind) + '">' + HEART_SVG + '</div>';
}
/* ONE thumb renderer for every tile surface. v1.3.9 (item 3): for a
   dictionary person (reciter/singer in a Quran/Music category) the
   chain is: the BUNDLED PORTRAIT first -> the server's image (unless
   its URL is a known-generic placeholder) -> the name tile. Every
   other tile keeps: the server's image -> the name tile (a portrait
   only exists for dictionary people, so nothing else changes). A
   visible image that FAILS mid-load walks the rest of its chain via
   window.tileImgErr. */
function tileThumbHtml(rawImg, rawName, dispName, kind, catId) {
  var pUrl = kind === 'episode' ? '' : portraitUrlFor(rawName, kind, catId);
  /* v1.3.10 (item 2b): a bundled channel logo joins the portrait as
     a PRIMARY bundled image for Live tiles — whichever bundled
     asset the item has (a reciter portrait in a Quran category, a
     channel logo for a dictionary channel) leads the chain */
  var bundled = pUrl || (kind === 'episode' ? '' : logoUrlFor(rawName, kind));
  var img = rawImg || '';
  if (img && GENERIC_ICON_RE.test(img)) img = '';
  var chain = [];
  if (bundled) { chain.push(bundled); if (img) chain.push(img); }
  else if (img) { chain.push(img); }
  if (!chain.length) {
    /* v1.3.11 (item 3): the designed name tile — per-name gradient,
       name centered in the middle band (see the CSS padding that
       keeps the text clear of the corner badges) */
    return '<div class="nt-name' + nameSizeClass(dispName) + '" style="background:' +
      nameTileGradient(dispName) + '"><span class="nt-txt">' + esc(dispName) + '</span></div>';
  }
  /* v1.3.37: lazy+async decode — a 48-tile batch append used to
     fetch/decode every logo synchronously into the scroll path
     (unknown attributes are ignored by the TV's Chromium 53) */
  if (chain.length === 1) {
    return '<img src="' + esc(chain[0]) + '" alt="" loading="lazy" decoding="async" onerror="tileImgDead(this)">';
  }
  return '<img src="' + esc(chain[0]) + '" alt="" loading="lazy" decoding="async" data-next="' + esc(chain[1]) + '" onerror="tileImgErr(this)">';
}
var STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.2 6.8.8-5 4.6 1.3 6.7L12 17.5l-6 3.3 1.3-6.7-5-4.6 6.8-.8z" fill="#fbbf24"/></svg>';
function tileHtml(it, kind) {
  var isSeries = kind === 'series';
  var rawImg = isSeries ? it.cover : it.stream_icon;
  var id = isSeries ? it.series_id : it.stream_id;
  /* v1.3.8 (items 8+12): the DISPLAYED name is localized (reciters /
     singers / stations / famous channels in the Arabic UI); the
     stored identity (snapshots, hearts) keeps the raw server name */
  var dispName = localizeItemName(it.name, kind, it.category_id);
  var poster = kind !== 'live';
  var badge = kind === 'live' ? '' : '<div class="type-badge">' + (isSeries ? t('type_series') : t('type_movie')) + '</div>';
  /* v1.3.14: the rating badge — VOD tiles only, in the corner
     opposite the heart (stacked under the type badge), and only
     when the item's data actually carries a rating */
  var rating = (kind !== 'live' && it.rating && Number(it.rating) > 0)
    ? '<div class="rating-badge">' + STAR_SVG + esc(String(it.rating)) + '</div>' : '';
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') +
    '" data-kind="' + kind + '" data-id="' + esc(id) + '">' + badge + rating +
    '<div class="thumb' + nameSizeClass(dispName) + '" data-nm="' + esc(dispName) + '">' +
    tileThumbHtml(rawImg, it.name, dispName, kind, it.category_id) + '</div>' +
    heartHtml(sectionOfItem(kind, it.category_id), id) +
    '<div class="tname' + nameSizeClass(dispName) + '">' + esc(dispName) + '</div></div>';
}
/* tiles rendered from favorite/history snapshots (item may be an episode,
   which is not part of the catalog arrays — it carries its own play URL) */
function tileSnapHtml(snap, mode) {
  var poster = snap.kind !== 'live' && snap.kind !== 'sport';
  /* history tiles (addendum Q) carry a ✕ in the top inline-START
     corner INSTEAD of the type badge, which sits in that same
     corner since v1.3.7 (the heart took the inline-end corner) */
  var badge = (snap.kind === 'live' || snap.kind === 'sport' || mode === 'history') ? '' :
    '<div class="type-badge">' + (snap.kind === 'series' ? t('type_series') : (snap.kind === 'episode' ? t('type_episode') : t('type_movie'))) + '</div>';
  var xHtml = mode === 'history' ? '<div class="tile-x focusable" data-x="1">' + X_SVG + '</div>' : '';
  /* v1.3.8: same display localization + thumb chain as catalog
     tiles (episode snapshots keep their composite series—episode
     name untouched); snap.cat (recorded since 1.3.8) supplies the
     category context, older snapshots simply skip the group rules */
  var dispName = snap.kind === 'episode' ? snap.name : localizeItemName(snap.name, snap.kind, snap.cat);
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') +
    '" data-kind="' + snap.kind + '" data-id="' + esc(snap.id) + '" data-title="' + esc(snap.name) + '"' +
    (snap.url ? ' data-url="' + esc(snap.url) + '" data-type="' + esc(snap.type || 'mp4') + '"' : '') + '>' + badge +
    '<div class="thumb' + nameSizeClass(dispName) + '" data-nm="' + esc(dispName) + '">' +
    tileThumbHtml(snap.logo, snap.name, dispName, snap.kind, snap.cat) + '</div>' +
    heartHtml(snap.kind === 'episode' ? 'episode' : snapSection(snap), snap.id) + xHtml +
    '<div class="tname' + nameSizeClass(dispName) + '">' + esc(dispName) + '</div></div>';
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
  delete sbCache[container.id];
  measureSbMetrics(container);
  domGen++;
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
    var hearts = nodes[i].querySelectorAll('.fav-heart');
    for (var h = 0; h < hearts.length; h++) hearts[h].addEventListener('click', onHeartClick);
    var xs = nodes[i].querySelectorAll('.tile-x');
    for (var x = 0; x < xs.length; x++) xs[x].addEventListener('click', onTileXClick);
  }
}
/* v1.3.37 (owner: scrolling is terrible on phone AND TV): a pager
   grow used to bump domGen, invalidating the remote's geometry
   cache — the next keypress rebuilt it with a querySelectorAll +
   offsetParent + getBoundingClientRect over EVERY focusable
   (~340 nodes on the weak TV CPU), every ~9 rows of travel. The
   cache is now synced incrementally: new tiles append their
   rects (48 reads, not 340), recycled tiles drop out, and a
   content shift above the viewport adjusts the stored tops by
   the same delta the scrollTop moved. domGen still bumps on
   real re-renders (startPager/pagerJump/render*). */
function geomCacheLive(container) {
  return !!(focusGeom.els && focusGeom.key.indexOf(activeScreen + '|') === 0 &&
            container && document.contains(container));
}
function geomAddTiles(nodes, container) {
  if (!geomCacheLive(container)) return;
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    if (el.parentNode !== container) continue;
    if (focusGeom.els.indexOf(el) >= 0) continue;
    var gr = el.getBoundingClientRect();
    focusGeom.els.push(el);
    focusGeom.rects.push({ l: gr.left + container.scrollLeft, t: gr.top + container.scrollTop,
                           w: gr.width, h: gr.height, sc: container });
  }
}
function geomRemoveTiles(els) {
  if (!focusGeom.els || !els.length) return;
  var keepEls = [], keepRects = [];
  for (var i = 0; i < focusGeom.els.length; i++) {
    if (els.indexOf(focusGeom.els[i]) >= 0) continue;
    keepEls.push(focusGeom.els[i]);
    keepRects.push(focusGeom.rects[i]);
  }
  focusGeom.els = keepEls;
  focusGeom.rects = keepRects;
}
function geomShiftTops(container, delta) {
  if (!focusGeom.rects || !delta) return;
  for (var i = 0; i < focusGeom.rects.length; i++) {
    if (focusGeom.rects[i].sc === container) focusGeom.rects[i].t += delta;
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
  geomAddTiles(nodes, p.container);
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
  if (delta > 0) {
    p.container.scrollTop += delta;
    geomShiftTops(p.container, delta);
  }
  trimPager(p, false);
  geomAddTiles(nodes, p.container);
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
var lastGridScrollAt = 0;
function trimPager(p, grewDown) {
  /* v1.3.37: recycling tiles from the top rewrites scrollTop,
     which kills touch momentum mid-fling on the phone. While a
     touch scroll is active the window may grow past the cap;
     the trim lands once scrolling settles (~200ms quiet). The
     remote path never sets lastGridScrollAt recently enough to
     matter here (focus-follow scrolls stamp lastProgScrollAt,
     and touchMode is false on the TV), so TV behavior is
     unchanged. */
  if (touchMode && p.end - p.start > TILE_WINDOW &&
      Date.now() - lastGridScrollAt < 200) {
    if (!p.trimTimer) {
      p.trimTimer = setTimeout(function () {
        p.trimTimer = null;
        trimPager(p, grewDown);
        refreshSb(p.container);
      }, 220);
    }
    return;
  }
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
  var removed = [];
  for (var i = 0; i < n; i++) {
    var el = fromTop ? tiles[i] : tiles[tiles.length - 1 - i];
    if (el.parentNode === c) { c.removeChild(el); removed.push(el); }
  }
  geomRemoveTiles(removed);
  if (fromTop) {
    p.start += n;
    var delta = before - c.scrollHeight;
    if (delta > 0) {
      c.scrollTop = Math.max(0, c.scrollTop - delta);
      geomShiftTops(c, -delta);
    }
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
  p.lastFocusIdx = idx;   /* v1.3.4: grid view-state anchor (item 2d) */
  if (idx >= p.end - GROW_MARGIN) growPagerDown(p);
  else if (idx <= p.start + GROW_MARGIN) growPagerUp(p);
}
/* wheel/pointer scrolling grows the window the same way */
function onGridScroll() {
  lastGridScrollAt = Date.now();
  var p = pagers[this.id];
  if (!p) return;
  if (this.scrollTop + this.clientHeight >= this.scrollHeight - 500) growPagerDown(p);
  else if (this.scrollTop <= 500) growPagerUp(p);
}

/* ---------------- visible overlay scrollbars (v1.3.2; O(1) + interactive in v1.3.3) ----------------
   The owner kept asking «فين شريط السحب بتاع التمرير»: the grids hid
   their native bar entirely and the sidebar's was a faint 8px sliver.
   Each main scroll pane (browse grid, browse sidebar, episodes list)
   carries an overlay bar in its pane wrapper: a bright accent thumb
   on the inline-end edge, ALWAYS shown while the content overflows
   (no fade-out), reflecting the FULL item list. v1.3.3 makes the bar
   a real pointer control (drag / track-page / wheel — addendum A)
   and its refresh O(1) pager state instead of a per-keypress DOM
   walk (see refreshSb). */
var sbBars = {};   // scroll container id -> overlay bar element
function refreshSb(container) {
  if (!container || !container.id) return;
  var bar = sbBars[container.id];
  if (!bar) return;
  var p = pagers[container.id];
  if (p && p.items.length) {
    /* pager grids: PURE pager state — total, the visible count
       measured once per render, and the focused/first index. No DOM
       scan, no layout reads (v1.3.2 walked every rendered tile with
       getBoundingClientRect on EVERY setFocus). */
    var total = p.items.length;
    var m = sbMetrics[container.id];
    var vis = m && m.vis ? m.vis : Math.min(total, p.end - p.start);
    if (total <= vis) { sbApply(bar, container.id, -1, 0); return; }
    var anchor = focusedIndexIn(p);
    if (anchor < 0) anchor = p.start;
    var hPct = Math.max(9, Math.min(100, vis / total * 100));
    var tPct = anchor / total * 100;
    if (tPct + hPct > 100) tPct = 100 - hPct;
    sbApply(bar, container.id, hPct, tPct);
    return;
  }
  if (!container.clientHeight) return;   /* hidden screen: keep state */
  if (container.scrollHeight <= container.clientHeight + 4) { sbApply(bar, container.id, -1, 0); return; }
  var h2 = Math.max(9, Math.min(100, container.clientHeight / container.scrollHeight * 100));
  var t2 = container.scrollTop / container.scrollHeight * 100;
  if (t2 + h2 > 100) t2 = 100 - h2;
  sbApply(bar, container.id, h2, t2);
}
var sbCache = {};     /* container id -> last applied 'h/t' key */
var sbMetrics = {};   /* container id -> {vis} measured once per render */
function measureSbMetrics(container) {
  var tiles = container.querySelectorAll('.tile');
  if (!tiles.length) { sbMetrics[container.id] = { vis: 0 }; return; }
  var cr = container.getBoundingClientRect();
  var vis = 0;
  for (var i = 0; i < tiles.length; i++) {
    var r = tiles[i].getBoundingClientRect();
    if (r.bottom > cr.top + 2 && r.top < cr.bottom - 2) vis++;
    else if (r.top >= cr.bottom - 2) break;
  }
  sbMetrics[container.id] = { vis: Math.max(1, vis) };
}
function sbApply(bar, id, hPct, tPct) {
  var key = hPct + '/' + tPct;
  if (sbCache[id] === key) return;   /* unchanged: write nothing */
  sbCache[id] = key;
  if (hPct < 0) { bar.className = 'vsbar'; return; }
  bar.className = 'vsbar on';
  var thumb = bar.firstChild;
  thumb.style.height = hPct + '%';
  thumb.style.top = tPct + '%';
}
/* ---------------- interactive scrollbar (v1.3.3, addendum A) --------
   The owner tried to GRAB the 1.3.2 bar with the magic-remote
   pointer («بادوس عليه بالماوس ما بيسحبش») — it was display-only
   (pointer-events:none). The bars are now real controls on the
   browse grid, the sidebar and the episodes list:
   - drag the thumb: scrolls proportionally across the FULL list;
   - click the track: pages toward the click;
   - mouse wheel over a pane: steps the window/focus by rows (grid)
     or by items (lists) — the LG Magic Remote wheel works.
   After a drag, focus settles on the first fully visible item so it
   can never be stranded on a recycled tile. D-pad focus-follow and
   the always-visible bar are unchanged. */
function sbFracState(container) {
  var p = pagers[container.id];
  if (p && p.items.length) {
    var total = p.items.length;
    var m = sbMetrics[container.id];
    var vis = m && m.vis ? m.vis : Math.min(total, p.end - p.start);
    var anchor = focusedIndexIn(p);
    if (anchor < 0) anchor = p.start;
    return { frac: total > vis ? anchor / (total - vis) : 0,
             visFrac: Math.min(1, vis / total), pager: p, total: total, vis: vis };
  }
  var sh = container.scrollHeight, ch = container.clientHeight;
  return { frac: sh > ch ? container.scrollTop / (sh - ch) : 0,
           visFrac: sh > 0 ? Math.min(1, ch / sh) : 1, pager: null };
}
function sbScrollToFrac(container, frac) {
  frac = Math.max(0, Math.min(1, frac));
  var st = sbFracState(container);
  if (st.pager) {
    pagerJump(st.pager, Math.round(frac * Math.max(0, st.total - st.vis)));
  } else {
    container.scrollTop = Math.round(frac * (container.scrollHeight - container.clientHeight));
    lastProgScrollAt = Date.now();   /* v1.3.6 (2e): scroll-retrigger guard */
    refreshSb(container);
  }
}
function sbSettleFocus(container) {
  var p = pagers[container.id];
  if (p) { focusTileAt(p, p.start); return; }
  var rows = container.querySelectorAll('.focusable, .ep-row, .side-row');
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].offsetTop + rows[i].offsetHeight > container.scrollTop + 2) { setFocus(rows[i]); return; }
  }
  if (rows.length) setFocus(rows[rows.length - 1]);
}
function focusTileAt(p, idx) {
  var tiles = p.container.querySelectorAll('.tile');
  for (var i = 0; i < tiles.length; i++) {
    if (Number(tiles[i].getAttribute('data-idx')) === idx) { setFocus(tiles[i]); return; }
  }
  if (tiles.length) setFocus(tiles[0]);
}
function pagerJump(p, idx) {
  var total = p.items.length;
  if (!total) return;
  idx = Math.max(0, Math.min(total - 1, idx));
  if (idx >= p.start && idx < p.end) { focusTileAt(p, idx); return; }
  var start = idx - (idx % BATCH_SIZE);
  p.container.innerHTML = '';
  p.start = start; p.end = start;
  p.container.scrollTop = 0;
  growPagerDown(p);
  domGen++;
  focusTileAt(p, idx);
}
/* ---------------- grid view-state (v1.3.4, item 2d) ----------------
   Re-entering a previously loaded category must paint INSTANTLY
   from the in-memory cache: catLoaded already guarantees no
   refetch, and this remembers each browse grid's pager window,
   scroll offset and focused index per (kind|view|catId) so the
   re-render lands exactly where the user left it instead of
   restarting at tile 0. The items signature guards against
   restoring into a list that changed underneath (favorites /
   history edits, «الكل» still filling). */
var gridState = {};
function gridStateKey() { return browse.kind + '|' + browse.view + '|' + String(browse.catId); }
function itemsSig(items) {
  if (!items || !items.length) return '0';
  function idOf(o) { return o.id != null ? o.id : (o.series_id != null ? o.series_id : o.stream_id); }
  return items.length + '|' + idOf(items[0]) + '|' + idOf(items[items.length - 1]);
}
function saveGridState(container) {
  if (!container || activeScreen !== 'screen-browse') return;
  var p = pagers[container.id];
  if (!p || !p.items.length) return;
  /* anchor: the focused tile if focus is in the grid, else the last
     tile that held focus here (focus legitimately sits elsewhere
     after a player trip), else the window start */
  var idx = focusedIndexIn(p);
  if (idx < 0) idx = (typeof p.lastFocusIdx === 'number') ? p.lastFocusIdx : p.start;
  gridState[gridStateKey()] = { sig: itemsSig(p.items),
    idx: idx, scrollTop: container.scrollTop };
}
function restoreGridState(container, items) {
  var p = pagers[container.id];
  if (!p) return;
  var st = gridState[gridStateKey()];
  if (!st || st.sig !== itemsSig(items) || !st.idx) return;
  pagerJump(p, Math.min(st.idx, items.length - 1));
  container.scrollTop = st.scrollTop;
}
function sbCols(container) {
  var tiles = container.querySelectorAll('.tile');
  if (tiles.length < 2) return 5;
  var top0 = tiles[0].offsetTop, n = 1;
  while (n < tiles.length && tiles[n].offsetTop === top0) n++;
  return Math.max(1, n);
}
function attachSbPointer(containerId) {
  var container = $(containerId), bar = sbBars[containerId];
  if (!container || !bar) return;
  bar.addEventListener('mousedown', function (ev) {
    ev.preventDefault();
    var rect = container.getBoundingClientRect();
    if (!rect.height) return;
    var st = sbFracState(container);
    if (ev.target !== bar.firstChild) {
      /* track click: page toward the click */
      var clickFrac = (ev.clientY - rect.top) / rect.height;
      sbScrollToFrac(container, st.frac + (clickFrac < st.frac ? -st.visFrac : st.visFrac));
      sbSettleFocus(container);
      return;
    }
    var startY = ev.clientY, startFrac = st.frac;
    function mv(e2) { sbScrollToFrac(container, startFrac + (e2.clientY - startY) / rect.height); }
    function up() {
      document.removeEventListener('mousemove', mv);
      document.removeEventListener('mouseup', up);
      sbSettleFocus(container);
    }
    document.addEventListener('mousemove', mv);
    document.addEventListener('mouseup', up);
  });
}
function attachSbWheel(containerId) {
  var container = $(containerId);
  if (!container) return;
  container.addEventListener('wheel', function (ev) {
    if (!ev.deltaY) return;
    ev.preventDefault();
    var dir = ev.deltaY > 0 ? 1 : -1;
    var p = pagers[containerId];
    if (p && p.items.length) {
      var cur = focusedIndexIn(p);
      if (cur < 0) cur = p.start;
      var target = Math.max(0, Math.min(p.items.length - 1, cur + dir * sbCols(container) * 2));
      if (target >= p.start && target < p.end) focusTileAt(p, target);
      else pagerJump(p, target);
      return;
    }
    var rows = container.querySelectorAll('.focusable, .ep-row, .side-row');
    if (!rows.length) return;
    var idx = -1;
    for (var i = 0; i < rows.length; i++) if (rows[i] === focusedEl) { idx = i; break; }
    if (idx < 0) idx = 0;
    setFocus(rows[Math.max(0, Math.min(rows.length - 1, idx + dir * 4))]);
  }, { passive: false });
}
function renderSnapTiles(container, snaps, mode) {
  if (!snaps.length) {
    delete pagers[container.id];
    container.innerHTML = '<div class="grid-msg">' + esc(t('no_items')) + '</div>';
    return;
  }
  startPager(container, snaps, function (i) { return tileSnapHtml(snaps[i], mode); });
}
function snapshotFromTile(el) {
  var kind = el.getAttribute('data-kind');
  var id = el.getAttribute('data-id');
  var it = findItem(kind, id);
  if (it) {
    /* v1.3.10 (item 4): the recorded kind is the item's SECTION —
       a match hearted or played from a sports category is filed
       under Sport, never under Live */
    return { kind: sectionOfItem(kind, it.category_id), id: String(id), name: it.name,
             logo: (kind === 'series' ? it.cover : it.stream_icon) || '',
             /* v1.3.8: the item's category id rides along so the
                name dictionary + portrait pack can apply their
                category-scoped rules on fav/history tiles too */
             cat: it.category_id != null ? it.category_id : null };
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
/* the tile (or episode row) hosting a badge element */
function heartHost(badge) {
  var t = badge ? badge.parentElement : null;
  while (t && !t.classList.contains('tile') && !t.classList.contains('ep-row')) t = t.parentElement;
  if (!t) return null;
  if (t.classList.contains('ep-row')) return { el: t, kind: 'episode', id: t.getAttribute('data-epid') };
  return { el: t, kind: t.getAttribute('data-kind'), id: t.getAttribute('data-id') };
}
function epSnapFromRow(row) {
  return { kind: 'episode', id: String(row.getAttribute('data-epid')),
    name: (currentSeries ? currentSeries.name + ' — ' : '') + (row.getAttribute('data-title') || ''),
    logo: currentSeries ? (currentSeries.cover || '') : '',
    cat: currentSeries && currentSeries.category_id != null ? currentSeries.category_id : null,
    url: seriesUrl(row.getAttribute('data-epid'), row.getAttribute('data-ext')), type: 'mp4' };
}
/* every visible heart for one SECTION entry flips together,
   instantly — matched by the heart's stamped section key (data-hk)
   plus the host tile's id, so a sports channel and a movie that
   happen to share a numeric stream id never flip each other */
function syncHearts(kind, id) {
  var on = isFav(kind, id);
  var hearts = document.querySelectorAll('.fav-heart');
  for (var i = 0; i < hearts.length; i++) {
    var host = heartHost(hearts[i]);
    if (host && hearts[i].getAttribute('data-hk') === kind && String(host.id) === String(id)) {
      if (on) hearts[i].classList.add('on'); else hearts[i].classList.remove('on');
    }
  }
}
function onHeartClick(ev) {
  if (ev && ev.stopPropagation) ev.stopPropagation();   /* never play the tile */
  setFocus(this);          /* pointer focus follows the badge, like every control */
  var host = heartHost(this);
  if (!host) return;
  var snap = host.el.classList.contains('ep-row') ? epSnapFromRow(host.el) : snapshotFromTile(host.el);
  if (!snap) return;
  var nowFav = toggleFav(snap);
  syncHearts(snap.kind === 'episode' ? 'episode' : snapSection(snap), snap.id);
  /* addendum Q: un-favoriting inside the Favorites view removes the
     tile from the view instantly — no full re-render, no flash */
  if (!nowFav && activeScreen === 'screen-browse' && browse.view === 'favs') removeTileFromGrid(host.el);
}
function onTileXClick(ev) {
  if (ev && ev.stopPropagation) ev.stopPropagation();
  setFocus(this);
  var host = heartHost(this);
  if (!host) return;
  removeHistoryEntry(host.kind, host.id);
  removeTileFromGrid(host.el);
}
function removeHistoryEntry(kind, id) {
  var all = loadStore(HIST_KEY);
  var k = accountKey();
  var arr = Object.prototype.toString.call(all[k]) === '[object Array]' ? all[k] : [];
  var probe = { kind: kind, id: id };
  all[k] = arr.filter(function (s) { return !sameSnapEntry(s, probe); });
  saveStore(HIST_KEY, all);
}
/* remove ONE tile from a pager grid in place: the pager's item array
   is spliced, later tiles are re-indexed, and focus lands on the
   tile that took the removed one's place (or the previous one) */
function removeTileFromGrid(el) {
  var container = el.parentElement;
  if (!container) return;
  var wasFocused = focusedEl === el || (focusedEl && el.contains(focusedEl));
  var idx = Number(el.getAttribute('data-idx'));
  var p = pagers[container.id];
  if (p && !isNaN(idx)) {
    p.items.splice(idx, 1);
    if (idx < p.end) p.end--;
    if (el.parentNode === container) container.removeChild(el);
    var tiles = container.querySelectorAll('.tile');
    for (var i = 0; i < tiles.length; i++) {
      var di = Number(tiles[i].getAttribute('data-idx'));
      if (di > idx) tiles[i].setAttribute('data-idx', String(di - 1));
    }
    domGen++;
    refreshSb(container);
    if (!p.items.length) {
      delete pagers[container.id];
      container.innerHTML = '<div class="grid-msg">' + esc(t('no_items')) + '</div>';
    }
  } else if (el.parentNode === container) {
    container.removeChild(el);
  }
  if (wasFocused) {
    var next = container.querySelector('.tile[data-idx="' + idx + '"]') ||
      container.querySelector('.tile[data-idx="' + (idx - 1) + '"]') ||
      firstContentFocusable(activeScreen);
    if (next) setFocus(next);
  }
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
  var arr = (kind === 'live' || kind === 'sport') ? cache.live : (kind === 'movies' ? cache.vod : (kind === 'series' ? cache.series : null));
  if (!arr) return null;
  for (var i = 0; i < arr.length; i++) {
    var key = kind === 'series' ? arr[i].series_id : arr[i].stream_id;
    if (String(key) === String(id)) return arr[i];
  }
  return null;
}
function onTileClick() { activateTile(this); }
/* ---------------- detail page (v1.3.14) ----------------
   Opening a film lands on its detail page — the layout the owner
   approved from his own photos: full backdrop, poster card on
   one side, the displayed (localized) title, meta chips
   (duration / rating / year), genre + cast lines, the plot, and
   the action buttons. «شاهد الآن» plays the film; when a resume
   point exists the buttons become «أكمل المشاهدة» + «ابدأ من
   البداية»; «المفضلة» toggles the favorite in place. Live and
   episode tiles never come here — they keep playing directly.
   v1.3.22: a SERIES no longer lands here — seasons-first entry
   (openEpisodes from every tile) replaced the gate at the
   owner's order; the series branch below is unreachable from the
   UI and stays only as harmless machinery (its resume scan is
   superseded by the home continue pill, which plays the episode
   directly). Metadata comes from get_vod_info / get_series_info;
   when the server answers neither, the page still works from the
   catalog item alone (title / poster / rating). */
var detailCtx = null;            // {kind:'movies'|'series', item}
var detailInfo = null;           // info payload of the open item
var detailEpResume = null;       // series only: {ep, entry, key} resumable episode
var detailResumeKey = null;      // movies: the exact store key renderDetail resolved
function validResumeHit(key) {
  var hit = resumeLookup(key);
  if (!hit) return null;
  var e = hit.e;
  return (e && e.pos >= 15 && (!e.dur || e.pos < e.dur * 0.95)) ? hit : null;
}
function validResume(key) {
  var hit = validResumeHit(key);
  return hit ? hit.e : null;
}
function openDetail(kind, it) {
  pushNav(activeScreen === 'screen-search' ? renderSearch : renderBrowse);
  detailCtx = { kind: kind, item: it };
  detailInfo = null;
  detailEpResume = null;
  detailResumeKey = null;
  /* neutral button state BEFORE the focus pass, so the screen
     never opens focused on a stale hidden button */
  $('detail-watch').style.display = '';
  $('detail-continue').style.display = 'none';
  $('detail-restart').style.display = 'none';
  showScreen('screen-detail');
  renderDetail();
  var id = kind === 'series' ? it.series_id : it.stream_id;
  if (kind === 'series') {
    var cached = seriesInfoCache[String(id)];
    if (cached) {
      detailInfo = cached.info || null;
      detailScanEpisodes(cached);
      renderDetail();
      return;
    }
    api(actionUrl('get_series_info', '&series_id=' + encodeURIComponent(id))).then(function (res) {
      if (!res || !detailCtx || detailCtx.item !== it) return;
      seriesInfoCache[String(id)] = res;   /* openEpisodes reuses it — no refetch */
      detailInfo = res.info || null;
      detailScanEpisodes(res);
      if (activeScreen === 'screen-detail') renderDetail();
    }, function () {});
  } else {
    api(actionUrl('get_vod_info', '&vod_id=' + encodeURIComponent(id))).then(function (res) {
      if (!res || !detailCtx || detailCtx.item !== it) return;
      detailInfo = res.info || null;
      if (activeScreen === 'screen-detail') renderDetail();
    }, function () {});
  }
}
/* a series is resumable when one of its episodes has a saved
   position — the first such episode (season order) is offered */
function detailScanEpisodes(res) {
  detailEpResume = null;
  var seasons = seriesSeasons(res);
  for (var i = 0; i < seasons.length; i++) {
    var eps = seasons[i].episodes;
    for (var j = 0; j < eps.length; j++) {
      var hit = validResumeHit(resumeKeyFor('episode', eps[j].id));
      if (hit) { detailEpResume = { ep: eps[j], entry: hit.e, key: hit.key }; return; }
    }
  }
}
function detailSnap() {
  var kind = detailCtx.kind, it = detailCtx.item;
  return { kind: sectionOfItem(kind, it.category_id),
           id: String(kind === 'series' ? it.series_id : it.stream_id),
           name: it.name, logo: (kind === 'series' ? it.cover : it.stream_icon) || '',
           cat: it.category_id != null ? it.category_id : null };
}
function renderDetailFav() {
  var snap = detailSnap();
  var fav = $('detail-fav');
  fav.textContent = t('side_favs');
  if (isFav(snap.kind, snap.id)) fav.classList.add('on'); else fav.classList.remove('on');
}
function detailFocusPrimary() {
  if (activeScreen !== 'screen-detail' || !detailCtx) return;
  var primary = (detailCtx.kind === 'movies' && validResume(resumeKeyFor('movies', detailCtx.item.stream_id)))
    ? $('detail-continue') : $('detail-watch');
  if (!focusedEl || !$('screen-detail').contains(focusedEl) || focusedEl.offsetParent === null) {
    setFocus(primary);
  }
}
/* v1.3.25: the detail backdrop's aspect gate — ONE layer only
   (the owner rejected the v1.3.22/1.3.23 two-layer contain +
   blurred-fill treatment — the blur read as «the picture
   hidden» — and the v1.3.24 top-anchored cover, whose zoomed
   slice sat UNDER the text). A PORTRAIT image (naturalHeight
   > naturalWidth — the poster-only case) gains .is-portrait,
   which renders it WHOLE (contain, full opacity) standing in
   the screen's empty area opposite the poster card, with the
   shade re-shaped into the text zone's own backing (see
   style.css). A wide image keeps the plain cover + veil.
   Runs on the image's load event and once synchronously for
   fully cached images. */
function fitDetailBackdrop() {
  var bd = $('detail-backdrop');
  if (!bd) return;
  if (bd.naturalWidth > 0 && bd.naturalHeight > bd.naturalWidth) {
    bd.classList.add('is-portrait');
  } else {
    bd.classList.remove('is-portrait');
  }
}
function renderDetail() {
  if (!detailCtx) return;
  var kind = detailCtx.kind, it = detailCtx.item;
  /* v1.3.15 (item 5d, series half of the bug): the episode
     resume scan ran ONCE, at openDetail time — returning from
     the player/episodes after watching an episode re-rendered
     the page (showScreen hook) but never re-scanned, so the
     series «أكمل المشاهدة» could never appear. The movie half
     reads the store fresh on every render; the series now
     re-scans from the cached info payload the same way. */
  if (kind === 'series') {
    var cachedRes = seriesInfoCache[String(it.series_id)];
    if (cachedRes) detailScanEpisodes(cachedRes);
  }
  var info = detailInfo || {};
  var dispName = localizeItemName(it.name, kind, it.category_id);
  $('detail-title').textContent = dispName;
  /* poster card image source — also the backdrop's fallback */
  var rawImg = kind === 'series' ? (info.cover || it.cover) : (info.movie_image || it.stream_icon);
  /* backdrop: the info payload's own backdrop when it carries
     one; v1.3.15 (item 5a) — else the item's poster/cover fills
     the screen under the shade (most VOD info payloads carry no
     backdrop at all, and the page sat on flat navy without one) */
  var bd = $('detail-backdrop');
  var backdrop = info.backdrop_path || '';
  if (Object.prototype.toString.call(backdrop) === '[object Array]') backdrop = backdrop[0] || '';
  if (!backdrop) backdrop = rawImg || '';
  /* reset the v1.3.25 portrait placement before the new image
     loads, so a previous item's fit never flashes on this one */
  bd.classList.remove('is-portrait');
  if (backdrop) {
    /* v1.3.25: aspect gating on load — a PORTRAIT backdrop (the
       poster-only case: no wide backdrop on the server) is
       placed WHOLE in the empty area (contain, anchored away
       from the poster card); a wide one keeps the plain cover
       exactly as before. One layer, one image. */
    bd.onerror = function () {
      bd.style.display = 'none';
      bd.classList.remove('is-portrait');
    };
    bd.onload = function () { fitDetailBackdrop(); };
    bd.src = backdrop;
    bd.style.display = '';
    /* a fully cached image may never fire load — gate now */
    if (bd.complete && bd.naturalWidth > 0) fitDetailBackdrop();
  } else {
    bd.removeAttribute('src'); bd.style.display = 'none';
  }
  var poster = $('detail-poster'), nt = $('detail-poster-nt');
  nt.innerHTML = '<span class="nt-txt">' + esc(dispName) + '</span>';
  nt.style.background = nameTileGradient(dispName);
  if (rawImg) {
    poster.src = rawImg;
    poster.style.display = '';
    poster.onerror = function () { poster.style.display = 'none'; nt.style.display = ''; };
    nt.style.display = 'none';
  } else {
    poster.removeAttribute('src');
    poster.style.display = 'none';
    nt.style.display = '';
  }
  /* meta chips: duration / rating / year — only what exists.
     v1.3.15 (item 5c): the duration is the ITEM's own length —
     duration_secs (a number, unambiguous) wins over the free-form
     duration string, and the saved resume position is NEVER a
     source here (the owner's photo showed a 00:19:03 chip that
     was not the film's length) */
  var chips = '';
  var durSecs = Number(info.duration_secs) || 0;
  if (durSecs > 0) chips += '<span class="detail-chip">' + fmtDurHM(durSecs) + '</span>';
  else if (info.duration) chips += '<span class="detail-chip">' + esc(info.duration) + '</span>';
  var rating = info.rating || it.rating || '';
  if (rating && Number(rating) > 0) chips += '<span class="detail-chip">' + STAR_SVG + esc(String(rating)) + '</span>';
  var year = String(info.releasedate || info.releaseDate || '').slice(0, 4);
  if (/^\d{4}$/.test(year)) chips += '<span class="detail-chip">' + year + '</span>';
  $('detail-chips').innerHTML = chips;
  $('detail-genre').textContent = info.genre || '';
  $('detail-cast').textContent = info.cast || '';
  $('detail-plot').textContent = info.plot || info.description || '';
  /* action buttons: a resumable film swaps «شاهد الآن» for the
     «أكمل المشاهدة» + «ابدأ من البداية» pair; a resumable series
     ADDS «أكمل المشاهدة» (straight into that episode) beside
     «شاهد الآن» (the seasons list) */
  var watch = $('detail-watch'), cont = $('detail-continue'), restart = $('detail-restart');
  /* v1.3.15 (item 5d): resolve the resume through the tolerant
     lookup and REMEMBER the exact store key that hit — continue
     and start-over act on that key, not on a re-derived one */
  var mHit = kind === 'movies' ? validResumeHit(resumeKeyFor('movies', it.stream_id)) : null;
  var mResume = mHit ? mHit.e : null;
  detailResumeKey = mHit ? mHit.key : null;
  if (kind === 'movies' && mResume) {
    watch.style.display = 'none';
    cont.style.display = ''; restart.style.display = '';
    cont.textContent = t('continue_colon') + fmtTime(mResume.pos);
  } else if (kind === 'series' && detailEpResume) {
    watch.style.display = '';
    cont.style.display = ''; restart.style.display = 'none';
    cont.textContent = t('continue_colon') + fmtTime(detailEpResume.entry.pos);
  } else {
    watch.style.display = '';
    cont.style.display = 'none'; restart.style.display = 'none';
  }
  renderDetailFav();
  detailFocusPrimary();
}
function onDetailWatch() {
  if (!detailCtx) return;
  var kind = detailCtx.kind, it = detailCtx.item;
  if (kind === 'series') { openEpisodes(it); return; }
  playMedia({ title: it.name, url: movieUrl(it.stream_id, it.container_extension), type: 'mp4',
              hist: detailSnap(), resumeKey: resumeKeyFor('movies', it.stream_id) });
}
function onDetailContinue() {
  if (!detailCtx) return;
  var kind = detailCtx.kind, it = detailCtx.item;
  if (kind === 'series') {
    if (!detailEpResume) return;
    var ep = detailEpResume.ep;
    var epName = it.name + ' — ' + (ep.title || (t('episode_n') + ep.episode_num));
    playMedia({ title: epName, url: seriesUrl(ep.id, ep.container_extension), type: 'mp4',
                episode: { id: String(ep.id), num: ep.episode_num || null, season: null,
                           title: ep.title || (t('episode_n') + ep.episode_num),
                           ext: ep.container_extension || 'mp4',
                           series: seriesSnapOf(it), next: null },
                hist: { kind: 'episode', id: String(ep.id), name: epName,
                        logo: it.cover || '', cat: it.category_id != null ? it.category_id : null,
                        url: seriesUrl(ep.id, ep.container_extension), type: 'mp4' },
                resumeKey: detailEpResume.key || resumeKeyFor('episode', ep.id) });
    return;
  }
  playMedia({ title: it.name, url: movieUrl(it.stream_id, it.container_extension), type: 'mp4',
              hist: detailSnap(), resumeKey: detailResumeKey || resumeKeyFor('movies', it.stream_id) });
}
function onDetailRestart() {
  if (!detailCtx || detailCtx.kind !== 'movies') return;
  var it = detailCtx.item;
  /* start over: wipe the point the page resolved (the exact
     store key), then play under the canonical key from 0 */
  resumeClear(detailResumeKey || resumeKeyFor('movies', it.stream_id));
  playMedia({ title: it.name, url: movieUrl(it.stream_id, it.container_extension), type: 'mp4',
              hist: detailSnap(), resumeKey: resumeKeyFor('movies', it.stream_id) });
}
function onDetailFav() {
  if (!detailCtx) return;
  var snap = detailSnap();
  toggleFav(snap);
  syncHearts(snap.kind, snap.id);
  renderDetailFav();
}

function activateTile(el) {
  var kind = el.getAttribute('data-kind');
  var id = el.getAttribute('data-id');
  if (kind === 'episode') {           /* snapshot tile: plays from its stored URL */
    playMedia({ title: el.getAttribute('data-title') || '', url: el.getAttribute('data-url'),
                type: el.getAttribute('data-type') || 'mp4', hist: snapshotFromTile(el),
                episode: episodeRefFromTitle(id, el.getAttribute('data-title') || ''),
                resumeKey: resumeKeyFor('episode', id) });
    return;
  }
  var it = findItem(kind, id);
  if (!it) {
    /* a favorite/history snapshot whose item sits in a category that
       has not been fetched yet (external servers load category-first):
       play from the snapshot's own identity instead of a dead click */
    var snapTitle = el.getAttribute('data-title');
    if (!snapTitle) return;
    if (kind === 'live' || kind === 'sport') {
      playMedia({ title: snapTitle, url: liveUrl(id), type: 'hls', live: true, hist: snapshotFromTile(el) });
    } else if (kind === 'movies') {
      playMedia({ title: snapTitle, url: movieUrl(id, 'mp4'), type: 'mp4',
                  hist: snapshotFromTile(el), resumeKey: resumeKeyFor('movies', id) });
    } else if (kind === 'series') {
      /* v1.3.22: a series favorite/history snapshot whose catalog
         entry has not been fetched yet still enters seasons-first,
         built from the snapshot tile's own identity */
      var snapImg = el.querySelector('img');
      openEpisodes({ series_id: id, name: snapTitle,
                     cover: snapImg ? (snapImg.getAttribute('src') || '') : '',
                     category_id: null });
    }
    return;
  }
  if (kind === 'live' || kind === 'sport') {
    /* v1.3.3 (addendum J): route by URL shape — hls.js CANNOT play a
       raw MPEG-TS stream, so a .ts live URL goes NATIVE first; .m3u8
       keeps the hls.js-first pipeline (the v1.0.5 split-rendition
       lesson stands) */
    var liveUrlStr = liveUrl(it.stream_id, it.container_extension);
    playMedia({ title: it.name, url: liveUrlStr, live: true,
                type: /\.ts($|\?)/i.test(liveUrlStr) ? 'native' : 'hls', hist: snapshotFromTile(el) });
  } else if (kind === 'movies') {
    /* v1.3.14: a film lands on its DETAIL page (the layout the
       owner approved) — playback starts from its buttons */
    openDetail('movies', it);
  } else {
    /* v1.3.22 (owner's explicit order): SEASONS FIRST — a series
       goes straight to its seasons list (2+ seasons) or its one
       season's episodes; there is no detail/«شاهد الآن» step
       first («اخش اختار السيزون على طول»). Movies keep their
       detail page unchanged. */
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

/* v1.3.31 (owner request): watched-episode marks are PERSISTENT —
   wesaltv_watched_eps_v1 in localStorage, bucketed by account like
   favorites/history, so «تمت مشاهدته» survives closing and
   reopening the program. An episode is marked the moment it
   actually starts playing (and again at 'ended'), never on a mere
   row render. */
var WATCHED_KEY = 'wesaltv_watched_eps_v1';
var watchedStore = null;
function loadWatched() {
  if (watchedStore) return watchedStore;
  watchedStore = {};
  try {
    var raw = localStorage.getItem(WATCHED_KEY);
    if (raw) { var p = JSON.parse(raw); if (p && typeof p === 'object') watchedStore = p; }
  } catch (e) {}
  return watchedStore;
}
function watchedBucket() {
  var st = loadWatched(), k = accountKey();
  if (!st[k] || typeof st[k] !== 'object') st[k] = {};
  return st[k];
}
function isEpisodeWatched(epid) { return !!watchedBucket()[String(epid)]; }
function markEpisodeWatched(epid) {
  if (epid == null || epid === '') return;
  var b = watchedBucket();
  if (!b[String(epid)]) {
    b[String(epid)] = Date.now();
    try { localStorage.setItem(WATCHED_KEY, JSON.stringify(watchedStore)); } catch (e) {}
  }
}
/* An episode reference carried in playerCtx.episode:
   {id, num, season, title, ext, series:{name,cover,cat}, next} —
   next is the following episode's reference (crossing into the
   next season's first episode), or null at the series end. It
   drives the «الحلقة N» overlay, the next-episode button and the
   auto-next on 'ended'. */
function episodeRef(ep, seasonNum, series) {
  var label = ep.title || (t('episode_n') + (ep.episode_num || ''));
  return { id: String(ep.id), num: ep.episode_num || null,
           season: seasonNum != null ? String(seasonNum) : null,
           title: label, ext: ep.container_extension || 'mp4',
           series: series || null, next: null };
}
function seriesSnapOf(series) {
  if (!series) return null;
  return { name: series.name || '', cover: series.cover || '',
           cat: series.category_id != null ? series.category_id : null };
}
function attachNextEpisode(ref) {
  ref.next = null;
  var flat = [];
  for (var i = 0; i < epSeasons.length; i++)
    for (var j = 0; j < epSeasons[i].episodes.length; j++)
      flat.push({ ep: epSeasons[i].episodes[j], season: epSeasons[i].num });
  for (var k = 0; k < flat.length; k++) {
    if (String(flat[k].ep.id) === String(ref.id)) {
      if (k + 1 < flat.length)
        ref.next = episodeRef(flat[k + 1].ep, flat[k + 1].season, ref.series);
      break;
    }
  }
  return ref;
}
function playEpisodeRef(ref) {
  attachNextEpisode(ref);
  var url = seriesUrl(ref.id, ref.ext);
  var fullTitle = (ref.series && ref.series.name ? ref.series.name + ' — ' : '') + ref.title;
  playMedia({
    title: fullTitle, url: url, type: 'mp4', episode: ref,
    resumeKey: resumeKeyFor('episode', ref.id),
    hist: { kind: 'episode', id: String(ref.id), name: fullTitle,
            logo: ref.series ? (ref.series.cover || '') : '',
            cat: ref.series ? ref.series.cat : null, url: url, type: 'mp4' }
  });
}
function playNextEpisode() {
  if (!playerCtx || !playerCtx.episode || !playerCtx.episode.next) return false;
  markEpisodeWatched(playerCtx.episode.id);
  playEpisodeRef(playerCtx.episode.next);
  return true;
}
/* episode number parsed back out of a composite snapshot title
   («Series — الحلقة 5») for plays that arrive without a reference
   (continue pill / history tile) — overlay only, no next known */
function episodeRefFromTitle(id, title) {
  var m = /(?:الحلقة|Episode|Épisode|Episodio|Folge|Bölüm|Серия)\s*(\d+)/.exec(title || '');
  if (!m) return null;
  return { id: String(id), num: m[1], season: null, title: title,
           ext: 'mp4', series: null, next: null };
}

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
  /* Back lands on the screen the series was opened FROM (browse
     or search) and re-renders it. v1.3.22: a series is never
     gated behind a detail page anymore (seasons-first entry), so
     the restore never names one. */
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
  domGen++;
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
  domGen++;
  var html = '';
  for (var j = 0; j < eps.length; j++) {
    var ep = eps[j];
    var label = ep.title || (t('episode_n') + (ep.episode_num || (j + 1)));
    html += '<div class="ep-row focusable" data-epid="' + esc(ep.id) + '" data-ext="' +
      esc(ep.container_extension || 'mp4') + '" data-title="' + esc(label) +
      '" data-num="' + esc(ep.episode_num || (j + 1)) + '">' +
      '<div class="ep-num">' + esc(ep.episode_num || (j + 1)) + '</div>' +
      '<div class="ep-name' + nameSizeClass(label) + '">' + esc(label) + '</div>' +
      (isEpisodeWatched(ep.id) ? '<div class="ep-watched">تمت مشاهدته</div>' : '') +
      heartHtml('episode', ep.id) + '</div>';
  }
  $('ep-list').innerHTML = html;
  var rows = $('ep-list').querySelectorAll('.ep-row');
  for (var k = 0; k < rows.length; k++) rows[k].addEventListener('click', onEpisodeClick);
  var epHearts = $('ep-list').querySelectorAll('.fav-heart');
  for (var h = 0; h < epHearts.length; h++) epHearts[h].addEventListener('click', onHeartClick);
  refreshSb($('ep-list'));
  setFocus(firstContentFocusable('screen-episodes'));
}
function onEpisodeClick() {
  var ref = { id: String(this.getAttribute('data-epid')),
              num: this.getAttribute('data-num') || null,
              season: epSeason != null ? String(epSeason) : null,
              title: this.getAttribute('data-title'),
              ext: this.getAttribute('data-ext') || 'mp4',
              series: seriesSnapOf(currentSeries), next: null };
  playEpisodeRef(ref);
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
  domGen++;
  var q = $('search-input').value.replace(/^\s+|\s+$/g, '').toLowerCase();
  var grid = $('search-grid');
  if (!cache.loaded) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">' + esc(t('search_loading')) + '</div>'; return; }
  if (cache.loadError) { delete pagers['search-grid']; grid.innerHTML = gridErrorHtml(); wireGridRetry(grid); return; }
  /* v1.3.3: on external servers the catalog fills category by
     category — search covers everything loaded so far and keeps the
     staged fill running; results re-render as categories land */
  var allIn = cache.allLoaded.live && cache.allLoaded.movies && cache.allLoaded.series;
  if (!allIn) {
    ['live', 'movies', 'series'].forEach(function (k) {
      ensureAllCats(k, function () { if (activeScreen === 'screen-search') renderSearch(); });
    });
  }
  if (!q) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">' + esc(t('search_prompt')) + '</div>'; return; }
  var out = [];
  var i, it;
  for (i = 0; i < cache.live.length; i++) { it = cache.live[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'live' }); }
  for (i = 0; i < cache.vod.length; i++) { it = cache.vod[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'movies' }); }
  for (i = 0; i < cache.series.length; i++) { it = cache.series[i]; if (it.name && it.name.toLowerCase().indexOf(q) >= 0) out.push({ it: it, kind: 'series' }); }
  if (!out.length) { delete pagers['search-grid']; grid.innerHTML = '<div class="grid-msg">' + esc(t(allIn ? 'no_results' : 'search_partial')) + '</div>'; return; }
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
  domGen++;
  renderVersionStamp();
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
  /* audit fix: `this` was destroyed by the re-render — focus the
     replacement selected row (the onSecTabClick pattern); focusing
     the detached row stripped the ring from its replacement */
  var selRow = $('set-side').querySelector('.side-row.selected');
  if (selRow) setFocus(selRow);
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
  domGen++;   /* audit fix: this rebuilds focusables — the geometry
                 cache must not serve the destroyed rows (the toggle
                 paths call this directly, without renderSettings) */
  var main = $('set-main');
  var html = '';
  if (settingsSection === 'general') {
    html += setOptHtml('lang', t('language'), t('lang_value'));
    /* v1.3.23 (item 2): the orientation lock exists only where a
       phone can rotate — touch mode only, never rendered on the
       TV (the row would do nothing there) */
    if (touchMode) html += setOptHtml('orient', t('orient_label'), t('orient_' + getOrient()));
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
/* audit fix: a settings toggle re-renders #set-main, destroying the
   clicked row — focus its replacement (same data-act), never the
   detached node (the onSecTabClick pattern) */
function refocusSettingsOpt(act) {
  var row = $('set-main').querySelector('.set-opt[data-act="' + act + '"]');
  if (row) setFocus(row);
}
function onSettingsOptClick() {
  var act = this.getAttribute('data-act');
  if (this.id === 'toggle-creds' || act === 'toggle-creds') {
    settingsShown = !settingsShown;
    renderSettingsValues();
    return;
  }
  switch (act) {
    case 'lang': openLangMenu(); break;
    case 'orient': {
      var oi = ORIENTS.indexOf(getOrient());
      setOrient(ORIENTS[(oi + 1) % ORIENTS.length]);
      renderSettingsMain(); refocusSettingsOpt(act);
      break;
    }
    case 'sec-sport': settings.sport = !settings.sport; saveSettingsObj(); applyHomeSections(); renderSettingsMain(); refocusSettingsOpt(act); break;
    case 'sec-movies': settings.movies = !settings.movies; saveSettingsObj(); applyHomeSections(); renderSettingsMain(); refocusSettingsOpt(act); break;
    case 'sec-series': settings.series = !settings.series; saveSettingsObj(); applyHomeSections(); renderSettingsMain(); refocusSettingsOpt(act); break;
    case 'skip':
      settings.skip = settings.skip === 10 ? 30 : (settings.skip === 30 ? 60 : 10);
      saveSettingsObj(); renderSettingsMain(); refocusSettingsOpt(act);
      break;
    case 'resume': settings.resume = !settings.resume; saveSettingsObj(); renderSettingsMain(); refocusSettingsOpt(act); break;
    case 'history': settings.history = !settings.history; saveSettingsObj(); renderSettingsMain(); refocusSettingsOpt(act); break;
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
var playStartAt = 0, lastTime = -1, lastProgressAt = 0, stallSwitchDone = false, liveRetried = false, liveStartAt = 0;
/* v1.3.11 (item 2): the START phase of a live item — from playMedia
   until the first frame ('playing' evidence in the watchdog's
   progress branch). The 1.3.4 watchdog switched pipelines ~4s into
   a start and force-retried at ~15s, so a channel whose first frame
   legitimately needs 8s was restarted twice before it ever played
   (the owner's «المباشر بيقع كتير عبال ما يشتغل»). During the
   start phase the watchdog NEVER restarts anything: each attempt
   gets a generous 15s deadline, and a restart happens ONLY on a
   hard media error (or a blown deadline), with backoff — at most
   3 attempts, then the honest error screen. After the first frame
   the steady-phase rules below apply unchanged. */
var startPhase = false, startMode = 'native', startAttempts = 0, startRetryTimer = null;
/* v1.3.16 (addendum 11b): has THIS item produced a first frame yet?
   A VOD file that has not is still LOADING, never "stalled" — the
   watchdog's kill branches must not touch it (the owner's Big Buck
   Bunny sat on the spinner past every deadline while archive.org
   warmed up). The loading line NAMES the item while it waits. */
var hasPlayed = false;
function loadingText() {
  if (playerCtx && !isLiveCtx() && !hasPlayed && playerCtx.title) return t('loading') + ' ' + playerCtx.title;
  return t('loading');
}
var START_BACKOFF = [600, 1200], START_DEADLINE = 15000;
/* === LIVE-CHAIN BEGIN === */
/* v1.3.37 (owner: live sits on «جاري التحميل» while the same
   subscription plays in another IPTV app): the start phase used to
   retry the SAME url on the SAME pipeline 3 times. Two combos can
   NEVER start that way, so the channel hung on the loading line:
   - a .ts live url on Android/browser: the WebView <video> cannot
     demux raw MPEG-TS (the other IPTV apps use ExoPlayer/VLC,
     which can) — the Xtream .m3u8 twin of the same stream id is
     the playable form there;
   - an H.265/HEVC channel through hls.js where MSE has no HEVC:
     fatal transmux/codec failure, while the platform's native HLS
     player decodes HEVC in hardware.
   A live start now walks a candidate CHAIN (format x pipeline),
   each with the same generous deadline, hard errors advancing at
   once: the proven first choice per platform stays first (webOS
   native .ts / hls.js .m3u8; Android hls.js .m3u8), known-hopeless
   combos are skipped, and the honest error screen comes only
   after every candidate failed. */
var startChain = [], startChainIdx = 0;
function mseHevcSupported() {
  try {
    if (!window.MediaSource || !window.MediaSource.isTypeSupported) return false;
    return window.MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L150.90,mp4a.40.2"') ||
           window.MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L150.90,mp4a.40.2"');
  } catch (e) { return false; }
}
function liveStartChain(ctx) {
  var url = (ctx && (ctx.liveOrigUrl || ctx.url)) || '';
  var m = /^(.*\/\d+)\.(m3u8|ts)(\?.*)?$/i.exec(url);
  if (!m) return [{ url: url, mode: ctx && ctx.type === 'hls' ? 'hls' : 'native' }];
  var m3u8 = m[1] + '.m3u8' + (m[3] || '');
  var ts = m[1] + '.ts' + (m[3] || '');
  var origIsTs = /\.ts$/i.test(m[2]) || m[2].toLowerCase() === 'ts';
  var hevc = /h\.?265|hevc/i.test((ctx && ctx.title) || '');
  var chain;
  if (isWebOS()) {
    chain = origIsTs
      ? [{ url: ts, mode: 'native' }, { url: m3u8, mode: 'native' }, { url: m3u8, mode: 'hls' }]
      : [{ url: m3u8, mode: 'hls' }, { url: m3u8, mode: 'native' }, { url: ts, mode: 'native' }];
  } else if (hevc && !mseHevcSupported()) {
    chain = [{ url: m3u8, mode: 'native' }, { url: m3u8, mode: 'hls' }, { url: ts, mode: 'native' }];
  } else {
    /* Android/browser: .m3u8 first whichever form the server
       advertised (raw .ts cannot demux in the WebView), hls.js
       first for the proven split-rendition behavior, native HLS
       next (no CORS, hardware codecs), raw .ts last */
    chain = [{ url: m3u8, mode: 'hls' }, { url: m3u8, mode: 'native' }, { url: ts, mode: 'native' }];
  }
  return chain;
}
/* === LIVE-CHAIN END === */
function beginStartPhase(mode) {
  startPhase = isLiveCtx();
  startAttempts = 1;
  if (startRetryTimer) { clearTimeout(startRetryTimer); startRetryTimer = null; }
  if (startPhase && playerCtx) {
    if (!playerCtx.liveOrigUrl) playerCtx.liveOrigUrl = playerCtx.url;
    startChain = liveStartChain(playerCtx);
    startChainIdx = 0;
    playerCtx.url = startChain[0].url;
    startMode = startChain[0].mode;
  } else {
    startChain = [];
    startChainIdx = 0;
    startMode = mode;
  }
}
function failStartAttempt() {
  if (!startPhase || !playerCtx || startRetryTimer) return;
  if (startChainIdx >= startChain.length - 1) {
    startPhase = false;
    showPlayError();
    return;
  }
  var delay = START_BACKOFF[Math.min(startChainIdx, START_BACKOFF.length - 1)];
  startChainIdx++;
  startAttempts++;
  /* tear the failed pipeline down quietly. The watchdog interval
     is NOT cleared here — it keeps ticking through the backoff
     (and stands down while startRetryTimer is pending); the
     restart's startPlayback re-creates it as usual. */
  if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
  try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) {}
  setPlayerStatus(t('loading'));
  startRetryTimer = setTimeout(function () {
    startRetryTimer = null;
    if (!playerCtx || !startPhase) return;
    var cand = startChain[startChainIdx];
    if (!cand) { startPhase = false; showPlayError(); return; }
    playerCtx.url = cand.url;
    startMode = cand.mode;
    startPlayback(startMode);
  }, delay);
}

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
   LIVE badge instead of the track for live, volume and
   brightness buttons opening the slider popup. */
var barTimer = null, barTick = null;
/* v1.3.16 (item 4): the SPEED CONTROL IS REMOVED at the owner's
   explicit order — on his server every speed attempt ended at the
   «السرعة غير متاحة لهذه القناة» toast. There is no speed button,
   no rate state, no twin-trial: playback rate is always 1×. */
var resumeTarget = 0, resumeDone = true, lastResumeSave = 0, resumeNoted = false;
/* v1.3.29: how many times startPlayback has run for the CURRENT
   open — playMedia resets it (its own start makes it 1) and every
   recovery / watchdog / pipeline-switch re-entry increments it.
   The loadedmetadata resume-note branch reads it to tell the
   open's first pipeline (whose note may wake the bar) from a
   mid-watch restart (whose may not — see the handler). */
var playbackStarts = 0;
/* position preserved across the brightness-driven native->hls.js
   pipeline switch; the switch is attempted at most once per item */
var pendingSwitchSeek = 0;
/* v1.3.8 (item 2): the one-shot pipeline switch, engaged from the
   brightness control */
var brightHlsSwitchDone = false;
/* v1.3.8 (items 1+2): an in-flight native->hls.js TRIAL — for .ts
   streams playerCtx.url is swapped to .m3u8 for the trial and the
   original is restored if the trial is rejected or fails */
var hlsTrial = null;
/* v1.3.8 (item 10): USER-initiated pause state — while set, every
   watchdog and overlay defers to the frozen frame */
var userPaused = false, pauseStartedAt = 0, liveResumeTimer = null;
function isLiveCtx() { return playerCtx && (playerCtx.type === 'hls' || playerCtx.live === true); }
/* v1.3.34: the «الحلقة N» badge is NOT pinned any more (owner:
   «مش عايزها ثابتة على طول — تظهر لما أحرّك الماوس أو ألمس
   وتختفي لوحدها»). Its lifetime is tied to the control bar:
   every bar wake (mouse move, touch, remote key, episode start)
   shows it, and the bar's 4s idle auto-hide fades it out. */
function syncEpisodeBadge(visible) {
  var b = $('player-episode');
  if (!b) return;
  var has = !!(playerCtx && playerCtx.episode && playerCtx.episode.num != null);
  b.style.display = has ? 'block' : 'none';
  b.className = 'player-episode' + ((has && visible) ? ' ep-show' : '');
}
function showPlayerBar() {
  var bar = $('player-bar');
  if (!bar) return;
  /* v1.3.4: the class flip and the auto-hide timer are set FIRST and
     unconditionally, and the label refreshes are best-effort — on the
     TV the bar hid and never came back, because the wake-up depended
     on every label update in this function (and every branch of one
     monolithic key handler) succeeding first. */
  bar.className = 'player-bar open' + (isLiveCtx() ? ' is-live' : '');
  syncEpisodeBadge(true);
  if (barTimer) clearTimeout(barTimer);
  barTimer = setTimeout(hidePlayerBar, 4000);
  try {
    updateToggleLabel();
    updateSeekLabels();
    updateProgress();
  } catch (e) {}
}
function hidePlayerBar() {
  if (barTimer) { clearTimeout(barTimer); barTimer = null; }
  if (popupMode) {
    /* v1.3.6 (item 1c): the popup's lifetime is tied to the bar's
       timer — when the bar auto-hides, the popup closes WITH it and
       focus returns to the button that opened it. In 1.3.5 this
       function returned early while a popup was open, so the timer
       could never hide the bar and the popup stayed on screen
       forever (the owner's photos, minutes apart, same popup). */
    var tf = (popupReturnFocus && document.contains(popupReturnFocus)) ? popupReturnFocus : $('pb-toggle');
    closePopupSilent();
    if (tf) setFocus(tf);
  }
  $('player-bar').className = 'player-bar' + (isLiveCtx() ? ' is-live' : '');
  syncEpisodeBadge(false);
}
function updateToggleLabel() {
  $('pb-toggle').textContent = (video && !video.paused) ? t('pause') : t('play');
}
function updateSeekLabels() {
  $('pb-seek-back').textContent = '-' + settings.skip;
  $('pb-seek-fwd').textContent = '+' + settings.skip;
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
    /* v1.3.16 (item 2): a mini floating over HOME keeps saving —
       the pill under it must follow the fresh save, not the
       snapshot from when home was entered */
    if (miniActive && activeScreen === 'screen-home') refreshContinuePill();
  }
}
function togglePlay() {
  if (!playerCtx) return;
  var wasPaused = video.paused;
  if (video.paused) {
    userPaused = false;
    if (liveResumeTimer) { clearTimeout(liveResumeTimer); liveResumeTimer = null; }
    if (isLiveCtx()) {
      /* v1.3.8 (item 10): LIVE resume semantics — a SHORT pause
         (<=10s, buffer still valid) resumes IN PLACE; a longer one
         reloads at the live edge. 1.3.7 reloaded on EVERY resume,
         and the stall watchdog fired DURING the pause (see
         watchdogTick) and corrupted the state the resume landed
         in — the owner's «تعذر التشغيل» after pressing play on a
         paused live channel. The safety timer below catches an
         in-place resume that silently fails to restart. */
      var pausedFor = pauseStartedAt ? (Date.now() - pauseStartedAt) : 999999;
      if (pausedFor <= 10000 && video.readyState >= 2 && video.videoWidth > 0) {
        var p = video.play(); if (p && p.catch) p.catch(function () {});
        liveResumeTimer = setTimeout(function () {
          liveResumeTimer = null;
          if (playerCtx && !userPaused && video.paused) startPlayback(playerMode);
        }, 3500);
      } else {
        startPlayback(playerMode);      /* fresh live edge */
      }
    } else {
      var p2 = video.play(); if (p2 && p2.catch) p2.catch(function () {});
    }
  } else {
    /* v1.3.8 (item 10): mark the USER pause — from here the
       watchdog and every overlay stand down (watchdogTick) */
    userPaused = true;
    pauseStartedAt = Date.now();
    saveResumeNow();
    video.pause();
  }
  /* v1.3.16 (addendum 3 clarification): in mini mode every
     toggle flashes the state mark over the picture — pause bars
     when the tap stopped it, the play triangle when it resumed */
  if (miniActive) flashMiniState(!wasPaused);
  updateToggleLabel();
}
/* the mini tap state mark: show the glyph for the state just
   entered, then fade it out (the .on class drives the fade) */
var miniStateTimer = null;
function flashMiniState(nowPaused) {
  var el = $('mini-state');
  if (!el) return;
  el.className = 'mini-state on ' + (nowPaused ? 'st-pause' : 'st-play');
  if (miniStateTimer) clearTimeout(miniStateTimer);
  miniStateTimer = setTimeout(function () {
    var e2 = $('mini-state');
    if (e2) e2.className = 'mini-state';
    miniStateTimer = null;
  }, 700);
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
/* v1.3.27: CHANNEL ▲▼ zap (webOS 427 / 428) — step through the
   live list the viewer is browsing: the open category's channels
   of the Live (or Sport) section, wrapping at both ends; when
   the player was opened from elsewhere (search, home), the
   section's full live catalog is the list. The target enters
   through playMedia — the same choke point a tile click uses,
   so history recording, the start phase and every per-item
   reset ride along — and the nav entry playMedia pushes for
   the player->player hop is discarded again, so Back still
   leaves the player in ONE step to the screen the first
   channel was opened from. Returns false (the key stays
   unconsumed) when the current channel cannot be placed in
   the list or the list has fewer than two channels. */
function zapChannel(dir) {
  if (!playerCtx || !isLiveCtx()) return false;
  var m = /\/(\d+)\.(m3u8|ts)(\?|$)/i.exec(playerCtx.url || '');
  if (!m) return false;
  var curId = m[1], items;
  if (browse.kind === 'live') {
    items = browseData().items;
    if (browse.view === 'cat' && String(browse.catId) !== 'all') {
      var cid = String(browse.catId);
      items = items.filter(function (it) { return String(it.category_id) === cid; });
    }
  } else {
    items = cache.live;
  }
  if (!items || items.length < 2) return false;
  var idx = -1;
  for (var i = 0; i < items.length; i++) {
    if (String(itemIdOf(items[i], 'live')) === curId) { idx = i; break; }
  }
  if (idx < 0) return false;
  var it = items[(idx + dir + items.length) % items.length];
  var url = liveUrl(it.stream_id, it.container_extension);
  playMedia({ title: it.name, url: url, live: true,
              type: /\.ts($|\?)/i.test(url) ? 'native' : 'hls',
              hist: { kind: sectionOfItem('live', it.category_id), id: String(it.stream_id),
                      name: it.name, logo: it.stream_icon || '',
                      cat: it.category_id != null ? it.category_id : null } });
  navStack.pop();   /* the player->player hop is not a Back level */
  return true;
}
/* v1.3.7 (item 5): clicking the progress track seeks — «شريط لما
   بدوس علي اي حته اشغله منها مش بيوافق». Root cause: pb-track was
   the ONLY player-bar control with no click handler at all — it
   answered remote Left/Right when focused and nothing else; the
   owner's phone-remote mouse clicks landed on an element whose
   clicks nobody consumed (the document handlers only move focus).
   Now: mousedown seeks immediately, dragging scrubs, and the click
   seeks too — the fraction is measured on the TRACK's own rect
   (clicks land on the buffered/played child fills), mirrored in
   RTL where the fill grows from the right edge. Live is excluded
   (the track is hidden for live anyway) and a synthetic click at
   (0,0) — the OK key dispatches el.click() with no coordinates —
   must never be read as «seek to the edge». */
var trackDrag = false;
function seekFromTrackEvent(ev) {
  if (!playerCtx || isLiveCtx()) return false;
  var v = activeVideo();
  if (!v) return false;
  var d = v.duration || 0;
  if (!isFinite(d) || d <= 0) return false;
  if (!ev || typeof ev.clientX !== 'number') return false;
  if (ev.clientX === 0 && ev.clientY === 0) return false;   /* OK-key synthetic click */
  var track = $('pb-track');
  if (!track) return false;
  var r = track.getBoundingClientRect();
  if (!r || !(r.width > 0)) return false;
  var frac = (ev.clientX - r.left) / r.width;
  if (document.documentElement.dir === 'rtl') frac = 1 - frac;
  if (frac < 0) frac = 0;
  if (frac > 1) frac = 1;
  try { v.currentTime = frac * d; } catch (e) { return false; }
  updateProgress();
  showPlayerBar();
  return true;
}
/* Pipeline switch (brightness trigger only since v1.3.16): the
   CSS brightness filter only reaches composited hls.js/MSE video,
   never the webOS hardware plane the native pipeline renders on,
   so engaging brightness on native playback first moves playback
   onto hls.js. Native .m3u8 switches directly; a native .ts URL
   is TRIALED as .m3u8 (Xtream servers answer the same path in
   both forms) with the original kept in hlsTrial for restore.
   One attempt per item. (The speed trigger that shared this
   mechanism was removed with the speed control in v1.3.16.) */
function tryHlsSwitch() {
  if (!playerCtx || playerMode !== 'native') return false;
  if (!window.Hls || !Hls.isSupported()) return false;
  if (brightHlsSwitchDone) return false;
  var url = playerCtx.url || '';
  var isTs = /\.ts($|\?)/i.test(url);
  var isM3u8 = !isTs && /\.m3u8($|\?)/i.test(url);
  if (!isTs && !isM3u8) return false;
  brightHlsSwitchDone = true;
  var v = activeVideo();
  pendingSwitchSeek = (!isLiveCtx() && v) ? (v.currentTime || 0) : 0;
  hlsTrial = { origUrl: url, reason: 'brightness', ts: isTs, deferrals: 0 };
  if (isTs) playerCtx.url = url.replace(/\.ts($|\?)/i, '.m3u8$1');
  startPlayback('hls');
  return true;
}
/* ---------- slider popup (volume / brightness) ---------- */
var popupMode = null;                   /* null | 'vol' | 'bright' */
var popupReturnFocus = null;
function openPopup(mode, opener) {
  /* v1.3.8 (item 2): ENGAGING the brightness control on the native
     pipeline first moves playback to hls.js — the CSS brightness
     filter can only reach composited (MSE) video, never the webOS
     hardware plane; the luna attempt in applyFilters stays as a
     second layer. Position is preserved by the switch. */
  if (mode === 'bright') tryHlsSwitch();
  /* v1.3.5: the return focus is the bar button that opened the popup
     (the click handlers pass it explicitly), so closing always lands
     back on that button — never on a stale element */
  if (opener) popupReturnFocus = opener;
  else if (!popupMode) popupReturnFocus = focusedEl;
  popupMode = mode;
  $('pb-pop-label').textContent = mode === 'vol' ? t('volume') : t('brightness');
  $('pb-popup').className = 'pb-popup open' + (mode === 'bright' ? ' is-bright' : '');
  renderPopupValue();
  showPlayerBar();
  setFocus($('pb-pop-slider'));
}
/* v1.3.5 (item 1): the bar buttons TOGGLE their popup — pressing
   الصوت while the volume popup is open closes it («لما ادوس على
   الصوت ينزل تاني»), pressing the other button swaps popups. In
   1.3.4 the click always re-opened, so the popup could never be
   dismissed from its own button and felt welded open. */
function togglePopup(mode, opener) {
  if (popupMode === mode) { closePopup(); return; }
  openPopup(mode, opener);
}
/* Up/Down inside the popup walk its own controls (slider, −, +,
   reset) so the step buttons are reachable by remote; Left/Right
   keep adjusting the slider directly (handled in the key branch). */
function cyclePopupFocus(dir) {
  var els = [$('pb-pop-minus'), $('pb-pop-slider'), $('pb-pop-plus')];
  if (popupMode === 'bright') els.push($('pb-pop-reset'));
  var i = els.indexOf(focusedEl);
  if (i < 0) i = 1;                       /* the slider */
  var n = els[(i + dir + els.length) % els.length];
  if (n) setFocus(n);
}
/* v1.3.29: the BAR-ROW walk. Since Left/Right now SEEK on a VOD
   context (see the player key branch), Up/Down step through the
   bar's focusable controls in DOM order — previous / next,
   wrapping at both ends — so every control stays reachable by
   remote. Entries hidden for the current context are skipped:
   the .pb-vod group (seek −, track, seek +) is display:none
   while the bar carries .is-live (style.css), so on a live
   channel the row is toggle -> volume -> brightness -> shrink. */
var BAR_ROW_IDS = ['pb-toggle', 'pb-seek-back', 'pb-track', 'pb-seek-fwd',
                   'pb-next', 'pb-vol', 'pb-bright', 'pb-shrink'];
function barRowEls() {
  var live = !!$('player-bar').className.match(/is-live/);
  var out = [];
  for (var i = 0; i < BAR_ROW_IDS.length; i++) {
    var el = $(BAR_ROW_IDS[i]);
    if (!el) continue;
    if (live && el.className.match(/pb-vod/)) continue;
    if (el.style.display === 'none') continue;   /* v1.3.31: pb-next without a next episode */
    out.push(el);
  }
  return out;
}
function isBarRowEl(el) { return !!el && BAR_ROW_IDS.indexOf(el.id) >= 0; }
function cycleBarFocus(dir) {
  var els = barRowEls();
  if (!els.length) return;
  var i = els.indexOf(focusedEl);
  if (i < 0) i = (dir > 0 ? -1 : 0);
  var n = els[(i + dir + els.length) % els.length];
  if (n) setFocus(n);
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
/* v1.3.6 (item 1): ONE value-adjust routine shared by every input
   path — popup keys, popup −/+ buttons, and (new) Left/Right while
   standing on the bar's الصوت/الإضاءة button. The stored value, the
   displayed value and the applied value (video.volume / brightness
   filter) can never drift apart because they all flow from here. */
function adjustValue(mode, delta) {
  if (mode === 'vol') {
    var v = Math.max(0, Math.min(100, getVolume() + delta));
    try { localStorage.setItem(VOL_KEY, String(v)); } catch (e) {}
    applyVolume();
    return v;
  }
  var b = Math.max(100, Math.min(160, getBrightness() + delta));
  try { localStorage.setItem(BRT_KEY, String(b)); } catch (e) {}
  applyBrightness();
  return b;
}
function adjustPopup(delta) {
  if (!popupMode) return;
  adjustValue(popupMode, delta);
  renderPopupValue();
  showPlayerBar();
}
/* transient value bubble for the bar-button path (no popup open):
   «الصوت 85» floats above the bar for ~1.2s per adjustment */
var bubbleTimer = null;
function showValueBubble(mode) {
  var b = $('pb-bubble');
  if (!b) return;
  var v = mode === 'vol' ? getVolume() : getBrightness();
  b.textContent = (mode === 'vol' ? t('volume') : t('brightness')) + ' ' +
    (mode === 'vol' ? String(v) : v + '%');
  b.className = 'pb-bubble show';
  if (bubbleTimer) clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(function () { b.className = 'pb-bubble'; }, 1200);
}
/* Left/Right while focus sits on the الصوت or الإضاءة BAR button
   adjust immediately — in 1.3.5 those keys fell through to spatial
   navigation and just moved focus off the button, so the most
   natural gesture («stand on الصوت, press Left/Right») never touched
   the value (owner: «ما بتزودش وما بيتعليش»). OK still opens the
   popup; the popup remains the fine-control surface. */
function adjustBarValue(mode, delta) {
  /* v1.3.8 (item 2): adjusting brightness directly on the bar (the
     1.3.6 Left/Right path) engages the same pipeline switch as
     opening the popup */
  if (mode === 'bright') tryHlsSwitch();
  adjustValue(mode, delta);
  showValueBubble(mode);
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
  /* v1.3.12: a new item takes over from the mini player — mini is
     only a class on this screen, so clearing the flag is all it
     takes (showScreen below rebuilds the screen fullscreen); the
     normal flow then runs, including the outgoing item's resume
     save just below */
  if (miniActive) miniActive = false;
  /* v1.3.7 (item 6): switching straight from one item into another
     saves the OUTGOING item's position first (saveResumeNow reads
     the still-current playerCtx) — previously only an explicit
     player exit saved, so a direct switch dropped the position */
  saveResumeNow();
  /* v1.3.3 (addendum #7): history is recorded HERE — the single
     choke point every play passes through (browse, search,
     favorites, episodes). If a caller passed no snapshot, derive a
     minimal one from the ctx identity so the play still lands in
     Recently Watched instead of being silently dropped. */
  if (!ctx.hist && ctx.title) {
    var hk = null, hid = null;
    if (ctx.resumeKey) { var rp = String(ctx.resumeKey).split('|'); hk = rp[0]; hid = rp[1]; }
    else if (ctx.live) {
      var um = /\/(\d+)\.(m3u8|ts)(\?|$)/.exec(ctx.url || '');
      if (um) { hk = 'live'; hid = um[1]; }
    }
    if (hk && hid) {
      ctx.hist = { kind: hk, id: String(hid), name: ctx.title, logo: '' };
      /* v1.3.8 (item 9): this defensive fallback used to hard-code an
         EMPTY logo, so any play that reached it produced a Recently
         Watched name tile even though the server had sent an icon.
         Fill the logo (and category) from the catalog item when the
         item is known — the choke-point path above already does. */
      var fit = hk === 'episode' ? null : findItem(hk, hid);
      if (fit) {
        ctx.hist.logo = (hk === 'series' ? fit.cover : fit.stream_icon) || '';
        if (fit.category_id != null) ctx.hist.cat = fit.category_id;
      } else if (hk === 'episode' && currentSeries) {
        ctx.hist.logo = currentSeries.cover || '';
        if (currentSeries.category_id != null) ctx.hist.cat = currentSeries.category_id;
      }
    }
  }
  /* v1.3.16 (addendum 11b — the owner's ruling, reversing the
     first-frame deferral): history records HERE, when the player
     OPENS for the item — intent to watch counts. His evidence: a
     slow-starting direct-file film (archive.org via the gateway)
     sat on the spinner so long that a first-frame rule would have
     left NO trace of it anywhere. Resume still requires a real
     position (the resume writers below keep their thresholds). */
  recordHistory(ctx.hist);            /* المشاهدة الأخيرة — most recent first */
  playerCtx = ctx;
  /* v1.3.31: switching item-to-item inside the player (next-episode
     button / auto-next) must NOT stack another nav entry — Back
     still pops to the screen the FIRST item was opened from */
  if (activeScreen !== 'screen-player') pushNav(null);
  lastFocus['screen-player'] = null;
  /* resume: a saved position is applied once metadata is available
     (see the loadedmetadata handler for the v1.3.7 re-apply logic).
     v1.3.7 (item 6): positions under 15s are ignored (owner spec),
     and a position inside the last ~5% counts as finished */
  resumeTarget = 0; resumeDone = true; resumeNoted = false; lastResumeSave = 0;
  pendingSwitchSeek = 0;
  playbackStarts = 0;   /* v1.3.29: this open's startPlayback count */
  /* v1.3.8: per-item reset of the trial/pause machinery */
  brightHlsSwitchDone = false; hlsTrial = null;
  userPaused = false; pauseStartedAt = 0;
  if (liveResumeTimer) { clearTimeout(liveResumeTimer); liveResumeTimer = null; }
  if (ctx.resumeKey && settings.resume) {
    var hit = resumeLookup(ctx.resumeKey);
    var e = hit ? hit.e : null;
    if (e && e.pos >= 15 && (!e.dur || e.pos < e.dur * 0.95)) { resumeTarget = e.pos; resumeDone = false; }
  }
  liveRetried = false; liveStartAt = Date.now();
  hasPlayed = false;
  hidePlayerRetry();
  showScreen('screen-player');
  /* v1.3.34: badge text is set here; showPlayerBar() below shows
     it for the first seconds, then it fades with the bar and
     returns on any mouse/touch/remote wake. The next-episode
     button only exists when a next episode is known */
  var epBadge = $('player-episode');
  if (epBadge) {
    if (ctx.episode && ctx.episode.num != null) {
      epBadge.textContent = (ctx.episode.season && epSeasons.length > 1
        ? t('season') + ctx.episode.season + ' — ' : '') +
        t('episode_n') + ctx.episode.num;
      epBadge.style.display = 'block';
      epBadge.className = 'player-episode';
    } else epBadge.style.display = 'none';
  }
  var nextBtn = $('pb-next');
  if (nextBtn) nextBtn.style.display =
    (ctx.episode && ctx.episode.next) ? '' : 'none';
  $('player-title').textContent = ctx.title || '';
  $('player-title').style.display = 'block';
  /* v1.3.16 (addendum 11b): the title names the loading item — it
     stays up until playback starts (the 'playing' handler hides
     it); the 5s fade only applies once it is actually playing */
  setTimeout(function () { if (hasPlayed) $('player-title').style.display = 'none'; }, 5000);
  showPlayerHint();
  showPlayerBar();
  setFocus($('pb-toggle'));
  if (barTick) clearInterval(barTick);
  barTick = setInterval(updateProgress, 500);
  /* v1.3.11 (item 2): a live item starts in the START phase —
     generous first-frame deadline, backoff restarts on hard
     errors only (see watchdogTick / failStartAttempt) */
  beginStartPhase(ctx.type === 'hls' ? 'hls' : 'native');
  /* v1.3.37: live starts on the chain's first candidate (begin
     StartPhase may have swapped .ts -> its .m3u8 twin on
     Android/browser, or hls.js -> native for H.265) */
  startPlayback(startPhase ? startMode : (ctx.type === 'hls' ? 'hls' : 'native'));
}
function startPlayback(mode) {
  stopPlaybackInternal();
  playbackStarts++;
  playerMode = mode;
  playStartAt = Date.now();
  lastTime = -1; lastProgressAt = Date.now(); stallSwitchDone = false;
  /* device prefs survive pipeline (re)starts */
  applyVolume();
  applyBrightness();
  setPlayerStatus(loadingText());
  hidePlayerRetry();
  if (mode === 'hls' && window.Hls && Hls.isSupported()) {
    var hlsCfg = {
      enableWorker: false,
      maxBufferLength: 30,
      manifestLoadingMaxRetry: 4,
      manifestLoadingRetryDelay: 1000,
      levelLoadingMaxRetry: 4,
      levelLoadingRetryDelay: 1000,
      fragLoadingMaxRetry: 6,
      fragLoadingRetryDelay: 1000,
      startLevel: -1
    };
    /* v1.3.3 (addendum J): live starts fast — hug the live edge with
       a small start buffer; VOD keeps the deep buffer above.
       v1.3.4: tighter still — catch up to the edge at up to 1.5x and
       fail FAST on a slow source (2 retries, short delays) so the
       watchdog's pipeline switch fires instead of a half-minute of
       fragment retries behind an endless «جاري التحميل…». */
    if (isLiveCtx()) {
      hlsCfg.maxBufferLength = 10;
      hlsCfg.liveSyncDurationCount = 1;
      hlsCfg.liveMaxLatencyDurationCount = 3;
      /* hls.js's latency controller may nudge playbackRate to
         ~1.05x catching up to the live edge and resets it to 1x
         when the buffer thins — playback itself is always 1x
         (v1.3.16: no user speed control exists) */
      hlsCfg.maxLiveSyncPlaybackRate = 1.5;
      hlsCfg.manifestLoadingMaxRetry = 2;
      hlsCfg.levelLoadingMaxRetry = 2;
      hlsCfg.fragLoadingMaxRetry = 2;
      hlsCfg.manifestLoadingRetryDelay = 500;
      hlsCfg.levelLoadingRetryDelay = 500;
      hlsCfg.fragLoadingRetryDelay = 500;
    }
    hls = new Hls(hlsCfg);
    hls.loadSource(playerCtx.url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, function () {
      /* v1.3.8 (item 10): never auto-play over a user pause */
      if (!userPaused) { var p = video.play(); if (p && p.catch) p.catch(function () {}); }
    });
    hls.on(Hls.Events.ERROR, function (event, data) {
      if (!data || !data.fatal) return;
      /* v1.3.11 (item 2): during the START phase a fatal error is
         simply a failed attempt — the backoff machinery decides
         what happens next, not an instant pipeline switch */
      if (startPhase) { failStartAttempt(); return; }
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
    /* v1.3.8 (item 10): never auto-play over a user pause */
    if (!userPaused) { var p2 = video.play(); if (p2 && p2.catch) p2.catch(function () {}); }
  }
  watchdogTimer = setInterval(watchdogTick, 1000);
}
function switchToNative() {
  if (playerMode === 'native' || stallSwitchDone) { showPlayError(); return; }
  stallSwitchDone = true;
  /* v1.3.8: a failed hls.js TRIAL (a .ts URL swapped to .m3u8 by
     tryHlsSwitch) returns to the ORIGINAL .ts URL, with a fresh
     start window instead of the item's old one */
  if (hlsTrial) {
    playerCtx.url = hlsTrial.origUrl;
    hlsTrial = null;
    liveStartAt = Date.now();
  }
  startPlayback('native');
}
function showPlayError() {
  /* v1.3.8 (item 10): the error/retry overlay may only exist when
     the player intends to be PLAYING — never over a user pause */
  if (userPaused) { setPlayerStatus(''); return; }
  setPlayerStatus(t('play_error'));
  showPlayerRetry();
}
/* v1.3.3 (addendum J): a terminal playback failure offers a visible
   «إعادة المحاولة» — never an endless Loading spinner */
function showPlayerRetry() {
  if (userPaused) return;   /* v1.3.8 (item 10): never over a user pause */
  var r = $('player-retry');
  if (!r) return;
  r.className = 'player-retry focusable';
  setFocus(r);
}
function hidePlayerRetry() {
  var r = $('player-retry');
  if (r) r.className = 'player-retry focusable hidden';
}
function retryPlayback() {
  userPaused = false;   /* v1.3.8 (item 10): retry = intent to play */
  hidePlayerRetry();
  stallSwitchDone = false;
  liveRetried = false;
  liveStartAt = Date.now();
  /* v1.3.11 (item 2): a manual retry is a fresh start — full
     attempt budget and backoff schedule again */
  beginStartPhase(playerMode);
  playbackStarts = 0;   /* v1.3.29: a manual retry is user-initiated — a fresh open */
  startPlayback(startPhase ? startMode : playerMode);
}
function watchdogTick() {
  if (!playerCtx) return;
  /* v1.3.8 (item 10): a USER pause is a quiet frozen frame, period.
     In 1.3.7 the watchdog kept counting while paused: currentTime
     froze, «no progress» grew past the hard-stall window, and the
     branch below either restarted the pipeline under the paused
     frame or raised the retry overlay OVER it (the owner's photos:
     «إعادة المحاولة» over a healthy paused live channel, then
     «تعذر التشغيل» on resume). While userPaused the watchdog
     stands down and any overlay is cleared. */
  if (userPaused) { setPlayerStatus(''); hidePlayerRetry(); return; }
  var now = Date.now();
  if (video.videoWidth > 0 && video.readyState >= 2) {
    hasPlayed = true;
    /* v1.3.11 (item 2): first frame — the START phase is over and
       the steady-phase rules take over from this tick on */
    if (startPhase) {
      startPhase = false;
      if (startRetryTimer) { clearTimeout(startRetryTimer); startRetryTimer = null; }
    }
    setPlayerStatus('');
    lastProgressAt = now; lastTime = video.currentTime;
    return;
  }
  if (!video.paused && video.currentTime !== lastTime) {
    lastTime = video.currentTime; lastProgressAt = now;
    if (video.currentTime > 0) hasPlayed = true;   /* audio-only progress counts as playing */
  }
  /* v1.3.12: inside the ~1s mini transition window, restart and
     error decisions stand down — a resize blip must not read as a
     stall. The progress bookkeeping above still ran, so the stall
     clocks stay honest and a REAL stall is judged by the normal
     rules the moment the window closes. */
  if (miniGuardActive()) return;
  /* v1.3.11 (item 2): the START phase — no pipeline switches, no
     restarts, no error screen while an attempt is within its
     deadline; a blown deadline counts as a failed attempt and the
     backoff machinery (failStartAttempt) decides what is next */
  if (startPhase) {
    if (startRetryTimer) { setPlayerStatus(t('loading')); return; }
    if (now - playStartAt > START_DEADLINE) { failStartAttempt(); return; }
    setPlayerStatus(t('loading'));
    return;
  }
  /* v1.3.16 (addendum 11b): a VOD item with no first frame yet is
     a slow start, not a stall — keep the named loading line up
     and let it take as long as the source needs. (Live keeps its
     own fast-fail branches below; a VOD that HAS played and then
     stalls is judged by the normal rules.) */
  if (!isLiveCtx() && !hasPlayed) { setPlayerStatus(loadingText()); return; }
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
  /* v1.3.3 (addendum J): LIVE starts fast or fails visibly — no
     endless «Loading...». v1.3.4: the first pipeline switch fires
     at ~4s (was ~7s — the owner watched the loading line for far
     too long on slow live/sports sources). ~15s total with no
     picture on either pipeline: error + retry. */
  if (isLiveCtx() && video.videoWidth === 0 && video.readyState < 3) {
    var liveSince = now - (liveStartAt || playStartAt);
    if (sinceStart > 4000 && liveSince <= 15000) {
      if (playerMode === 'hls' && !stallSwitchDone) { switchToNative(); return; }
      if (playerMode === 'native' && !liveRetried) {
        liveRetried = true;
        setPlayerStatus(t('loading'));
        startPlayback('native');
        return;
      }
    }
    if (liveSince > 15000) { showPlayError(); return; }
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
  hidePlayerRetry();
  $('player-bar').className = 'player-bar';
  syncEpisodeBadge(false);
  /* v1.3.8: pause/trial state never leaks into the next item */
  userPaused = false; pauseStartedAt = 0; hlsTrial = null;
  /* v1.3.11 (item 2): start-phase state never leaks either */
  startPhase = false;
  if (startRetryTimer) { clearTimeout(startRetryTimer); startRetryTimer = null; }
  if (liveResumeTimer) { clearTimeout(liveResumeTimer); liveResumeTimer = null; }
  stopPlaybackInternal();
  playerCtx = null;
  setPlayerStatus('');
  hidePlayerHint();
  /* pop exactly one level: the screen the item was opened from, with
     its DOM/scroll/focus intact (the player trip never tears it down) */
  if (!popNav()) showScreen('screen-home');
}

/* ---------------- mini player (v1.3.12) ----------------
   The owner's request: «اشغل فيديو وانزله في الخلفية، اصغر الشاشة
   وادور على حاجات تانية في البرنامج». The bar's «تصغير» button
   returns to the browse screen while playback continues in a
   small floating picture; OK on the picture (or تكبير) restores
   the fullscreen player; إغلاق stops playback for real; starting
   another item takes over fullscreen (see playMedia). Back keeps
   its long-standing behavior — the button is the only way in.

   v1.3.12 REBUILD — why: v1.3.11 physically REPARENTED the <video>
   element into a floating frame ($('mini-frame').appendChild(video)
   in shrinkPlayer, restoreVideoHome() on grow/close). Desktop
   Chrome survives moving a media element; webOS's media stack
   does NOT — the move reset the pipeline on the owner's TV:
   pressing «تصغير» raised «جارٍ إعادة المحاولة», then the
   «تعذر التشغيل» error screen, the frame sat black in the right
   corner, and growing back inherited the dead pipeline.
   So mini is now a pure CSS state of the player screen itself:
   shrink/grow only flip the miniActive flag and let showScreen
   rebuild the screen's class ('mini' shrinks it to a 26vw corner
   box floating over the browse UI). The <video> element, its
   hls.js instance, its src and its position are NEVER touched by
   a transition — zero load()/play()/pause() calls, proven by spy
   counters in both suites. The watchdog, bar tick and resume
   saves keep running throughout, exactly as before. */
var miniActive = false, miniReturnFocus = null;
/* v1.3.12: timestamp of the last mini transition. A pure layout
   resize can make a media stack cough up a spurious 'waiting' or
   'error' blip; for ~1s around a class flip the watchdog's
   restart branches and the native error handler stand down (see
   watchdogTick) — steady-state stall detection is untouched. */
var miniTransitionUntil = 0;
function miniGuardActive() { return Date.now() < miniTransitionUntil; }
function shrinkPlayer() {
  if (!playerCtx || miniActive || !video) return;
  if (popupMode) closePopupSilent();
  if (barTimer) { clearTimeout(barTimer); barTimer = null; }
  $('player-bar').className = 'player-bar' + (isLiveCtx() ? ' is-live' : '');
  syncEpisodeBadge(false);
  hidePlayerHint();
  miniTransitionUntil = Date.now() + 1000;
  miniActive = true;
  /* land on the origin screen exactly like exitPlayer — showScreen
     keeps the 'mini' class on the player screen while miniActive,
     so the untouched video floats over the browse UI in its
     corner; the playback machinery (watchdog, bar tick, resume
     saves) keeps running against it */
  if (!popNav()) showScreen('screen-home');
  miniReturnFocus = focusedEl;
}
function growPlayer() {
  if (!miniActive || !playerCtx) return;
  miniTransitionUntil = Date.now() + 1000;
  miniActive = false;
  pushNav(null);                 /* Back from the player returns here */
  showScreen('screen-player');
  showPlayerBar();
  setFocus($('pb-toggle'));
}
function closeMiniPlayer() {
  if (!miniActive) return;
  saveResumeNow();
  /* v1.3.16 (item 2): closing the mini runs NO showScreen — when
     home is the screen underneath, refresh its continue pill from
     the position just saved instead of leaving the stale one */
  var pillStale = (activeScreen === 'screen-home');
  miniActive = false;
  /* no showScreen runs on this path (the user stays on the browse
     screen), so strip the mini classes off the player screen
     explicitly — it must not linger as a floating black box */
  $('screen-player').classList.remove('mini');
  $('screen-player').classList.remove('has-focus');
  if (popupMode) closePopupSilent();
  if (barTimer) { clearTimeout(barTimer); barTimer = null; }
  if (barTick) { clearInterval(barTick); barTick = null; }
  hidePlayerRetry();
  /* the same per-item cleanup exitPlayer performs */
  userPaused = false; pauseStartedAt = 0; hlsTrial = null;
  if (liveResumeTimer) { clearTimeout(liveResumeTimer); liveResumeTimer = null; }
  startPhase = false;
  if (startRetryTimer) { clearTimeout(startRetryTimer); startRetryTimer = null; }
  stopPlaybackInternal();
  playerCtx = null;
  var tf = (miniReturnFocus && document.contains(miniReturnFocus)) ? miniReturnFocus : firstContentFocusable(activeScreen);
  miniReturnFocus = null;
  if (tf) setFocus(tf);
  if (pillStale) refreshContinuePill();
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
  else if (nav === 'reload') {
    /* v1.3.14: «تحديث» — a full catalog reload for the active
       account (categories + lists), plus a clock/greeting refresh */
    resetCatalog();
    loadCatalog();
    updateClock();
    checkForUpdate();
  }
}

/* ---------------- language picker (v1.3.4; v1.3.5: 30 languages) ---
   The settings language row no longer CYCLES on every press (the
   owner kept landing on the wrong language): it opens a menu listing
   all thirty languages in their native names. The list is a
   scrollable pane — D-pad focus scrolls it (ensureVisible), and the
   wheel + drag-to-scroll are wired like every other pane. Focus
   starts on the current language, OK applies and closes, Back
   closes unchanged. The settings row itself keeps showing the
   current language's name (t('lang_value')). */
var LANG_ORDER = LANG_CODES;
var LANG_NAMES = { ar: 'العربية', en: 'English', fr: 'Français', it: 'Italiano', hi: 'हिन्दी',
  es: 'Español', de: 'Deutsch', tr: 'Türkçe', ru: 'Русский', pt: 'Português', ur: 'اردو',
  zh: '中文', ja: '日本語', ko: '한국어', id: 'Bahasa Indonesia', vi: 'Tiếng Việt', th: 'ไทย',
  pl: 'Polski', nl: 'Nederlands', sv: 'Svenska', uk: 'Українська', el: 'Ελληνικά', ro: 'Română',
  hu: 'Magyar', cs: 'Čeština', da: 'Dansk', fi: 'Suomi', he: 'עברית', fa: 'فارسی', bn: 'বাংলা' };
var langMenuOpen = false;
var langReturnFocus = null;
function openLangMenu() {
  if (langMenuOpen) return;
  langMenuOpen = true;
  langReturnFocus = focusedEl;
  var html = '';
  for (var i = 0; i < LANG_ORDER.length; i++) {
    var code = LANG_ORDER[i];
    html += '<div class="lang-opt focusable' + (code === lang ? ' current' : '') +
      '" data-lang="' + code + '"><span class="lang-dot"></span>' + esc(LANG_NAMES[code]) + '</div>';
  }
  var list = $('lang-list');
  list.innerHTML = html;
  var rows = list.querySelectorAll('.lang-opt');
  for (var j = 0; j < rows.length; j++) rows[j].addEventListener('click', onLangOptClick);
  $('lang-dialog').className = 'dialog-overlay open';
  var cur = list.querySelector('.lang-opt.current') || rows[0];
  if (cur) setFocus(cur);
}
function closeLangMenu() {
  if (!langMenuOpen) return;
  langMenuOpen = false;
  $('lang-dialog').className = 'dialog-overlay';
  var main = $('set-main');
  var row = main ? main.querySelector('.set-opt[data-act="lang"]') : null;
  var tf = row || ((langReturnFocus && document.contains(langReturnFocus) &&
    langReturnFocus.offsetParent !== null) ? langReturnFocus : firstContentFocusable(activeScreen));
  langReturnFocus = null;
  if (tf) setFocus(tf);
}
function onLangOptClick() {
  var l = this.getAttribute('data-lang');
  closeLangMenu();
  if (l && l !== lang) {
    setLanguage(l);
    /* setLanguage re-rendered Settings — land back on the language row */
    var main = $('set-main');
    var row = main ? main.querySelector('.set-opt[data-act="lang"]') : null;
    if (row) setFocus(row);
  }
}

/* ---------------- language switching ---------------- */
function setLanguage(l) {
  lang = (LANG_CODES.indexOf(l) >= 0 && STRINGS[l]) ? l : 'ar';
  try { localStorage.setItem(LANG_KEY, lang); } catch (e) {}
  document.documentElement.lang = lang;
  document.documentElement.dir = RTL_LANGS[lang] ? 'rtl' : 'ltr';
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
  /* v1.3.3 (addendum H): the player chrome is re-translated on EVERY
     switch, whichever screen is open. The bar is built once from
     static markup and its labels were previously refreshed only
     while the player screen was active — but the language is changed
     in Settings, so the bar kept Arabic «الصوت/الإضاءة» next to
     English Play (the owner's photo). */
  var pbLiveEl = $('pb-live'); if (pbLiveEl) pbLiveEl.textContent = t('live');
  var pbVolEl = $('pb-vol'); if (pbVolEl) pbVolEl.textContent = t('volume');
  var pbBrightEl = $('pb-bright'); if (pbBrightEl) pbBrightEl.textContent = t('brightness');
  var pbResetEl = $('pb-pop-reset'); if (pbResetEl) pbResetEl.textContent = t('reset');
  var pbRetryEl = $('player-retry'); if (pbRetryEl) pbRetryEl.textContent = t('retry');
  renderVersionStamp();
  updateToggleLabel(); updateSeekLabels();
  if (popupMode) $('pb-pop-label').textContent = popupMode === 'vol' ? t('volume') : t('brightness');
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
  else if (activeScreen === 'screen-detail') renderDetail();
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
  if (exitDialogOpen) { closeExitDialog(); return; }
  if (confirmOpen) { closeConfirm(false); return; }
  if (langMenuOpen) { closeLangMenu(); return; }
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

/* ---------------- form Enter advancement (v1.3.13) ----------------
   The owner's report: «كل لما بملا أي خانة وبدوس Enter مش بيجيبني
   للي بعديها» — filling the add-account form field by field on the
   TV, pressing Enter (the on-screen keyboard's confirm key, or a
   physical keyboard's Enter) did NOTHING: the keydown handler
   deliberately ignores every key while a field is being edited, and
   inside a <form>-less page the native Enter has no default action,
   so focus stayed on the finished field. The only way onward was to
   leave the field and D-pad to the next one — the flow that let him
   file a whole subscription's values one box off. Now Enter on a
   form field ADVANCES through the form:
     add-account:  name → server → username → password → «حفظ ودخول»
     edit-account: username → password → «حفظ»
   The search box belongs to NO chain — its Enter behavior is
   unchanged. Spatial/arrow navigation is untouched. */
var FORM_CHAINS = [
  ['add-name', 'add-server', 'add-user', 'add-pass', 'add-save-btn'],
  ['edit-user', 'edit-pass', 'edit-save-btn']
];
/* The webOS IME can deliver ONE confirm as TWO Enter keydowns: the
   second lands on the field focus just advanced to. Remember the
   advance target + timestamp so that echo is swallowed instead of
   skipping a field. */
var formAdvanceMark = { to: null, at: 0 };
function formNextField(el) {
  for (var c = 0; c < FORM_CHAINS.length; c++) {
    var ids = FORM_CHAINS[c], idx = -1, i, n;
    for (i = 0; i < ids.length; i++) if ($(ids[i]) === el) { idx = i; break; }
    if (idx < 0) continue;
    for (i = idx + 1; i < ids.length; i++) {
      n = $(ids[i]);
      /* skip stops that are not stops right now — the account name
         is readOnly and loses .focusable while the server is our
         gateway (the name-lock), so it is never an advance target */
      if (n && n.classList.contains('focusable') && !n.readOnly) return n;
    }
    return null;      /* el is in this chain; nothing follows it */
  }
  return null;        /* el belongs to no form chain */
}
function advanceFormField(el) {
  var next = formNextField(el);
  if (!next) return false;
  formAdvanceMark.to = next;
  formAdvanceMark.at = Date.now();
  if (next.tagName === 'INPUT') {
    setFocus(next);   /* visual focus first … */
    next.focus();     /* … then DOM focus: the on-screen keyboard
                         reopens on the next field and typing
                         continues there; if the keyboard is later
                         dismissed, focus sits on THIS field */
  } else {
    /* the save button: close the keyboard and land on the button —
       focus ends on a real element, never stranded on <body> */
    try { el.blur(); } catch (e) {}
    setFocus(next);
  }
  return true;
}

/* ---------------- keyboard ----------------
   CAPTURE phase on window: webOS reserves the Back key at platform level
   (and the <video> pipeline can swallow keys in the player), so a
   bubble-phase document listener may never see 461. Intercept first,
   before any element or typing state can consume the event. */
/* v1.3.16 (addendum 15): the Back safety net — the owner's report:
   «بيخرج من برة الصفحة خالص», Back sometimes closed the app to
   the TV launcher. The main handler below consumes Back on every
   traced path, but consumption must not depend on any branch
   completing: this capture listener is registered FIRST and
   preventDefaults 461/10009 unconditionally, on keydown and on
   keyup (some firmwares act on the release). It never navigates —
   the main handler still performs every back step. An unconsumed
   Back can no longer reach the platform, whatever throws later. */
function consumeBackKey(ev) {
  var c = ev.keyCode || ev.which;
  if (c === 461 || c === 10009) ev.preventDefault();
}
window.addEventListener('keydown', consumeBackKey, true);
window.addEventListener('keyup', consumeBackKey, true);
window.addEventListener('keydown', function (ev) {
  var code = ev.keyCode || ev.which;
  /* v1.3.5 (item 2a): stamp every remote keypress — hover-focus
     yields to the keys for 1.5s after any of them (see the mouseover
     handler in the pointer section) */
  lastKeyAt = Date.now();
  /* v1.3.17: touch mode — IME traffic passes through UNTOUCHED.
     An Android soft keyboard delivers composition keydowns with
     keyCode 229 (and isComposing events); the text itself commits
     through the input connection, not the key stream. If any app
     branch below preventDefaults or reroutes one of these — or
     the event arrives while the typing detection momentarily
     sees no focused input (the WebView can drop DOM focus
     mid-composition) — the composition dies and the keystrokes
     never land (the owner's «مش عارف اضيفه» on his phone). In
     touch mode a composition key is never the app's business.
     (229 is never a remote key, so the dialog traps below lose
     nothing by this early return.) */
  if (touchMode && (code === 229 || ev.isComposing === true)) return;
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
  /* language menu open: trap input to its rows (Up/Down move, OK
     applies, Back cancels with no change) */
  if (langMenuOpen) {
    ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
    if (code === 461 || code === 10009 || code === 27) closeLangMenu();
    else if (code === 38 || code === 40) {
      var lrows = $('lang-list').querySelectorAll('.lang-opt');
      var li = -1;
      for (var ri = 0; ri < lrows.length; ri++) if (lrows[ri] === focusedEl) li = ri;
      if (li < 0) li = 0;
      var nx = code === 40 ? Math.min(lrows.length - 1, li + 1) : Math.max(0, li - 1);
      if (lrows[nx]) setFocus(lrows[nx]);
    }
    else if (code === 13) activate(focusedEl);
    return;
  }
  /* v1.3.4: the player bar wakes on ANY key while the player screen
     is active — unconditionally, BEFORE the typing/popup branches
     below can return early or throw (on the TV the bar hid after 4s
     and no key brought it back). Back never wakes it: Back exits. */
  if (activeScreen === 'screen-player' && playerCtx &&
      code !== 461 && code !== 10009 && code !== 27) {
    try { showPlayerBar(); } catch (e) {}
  }
  /* v1.3.6 (item 2b): «typing» is decided by the event TARGET as
     well as document.activeElement, and covers TEXTAREA too — the
     guard must hold for the exact events the TV/IME delivers, not
     only for the focus states the old tests simulated. */
  var ae = document.activeElement;
  var tgt = ev.target;
  var inputEl = (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) ? ae
    : ((tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA')) ? tgt : null);
  var typing = !!inputEl && activeScreen !== 'screen-player';
  /* v1.3.17: touch mode — a key event aimed at a text field is
     the keyboard's, full stop: printable keys and caret arrows
     are never the spatial navigation's. Back / Enter / Escape
     keep the shared semantics handled below (Back blurs, Enter
     advances the form chain, Escape blurs). */
  if (touchMode && inputEl && code !== 461 && code !== 10009 && code !== 13 && code !== 27) return;
  if (code === 461 || code === 10009) {
    ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
    if (openPanel) {          /* Back closes ONLY the dropdown panel */
      closePanel(openPanel === 'server' ? $('add-server') : $('add-name'));
      return;
    }
    if (typing) {
      /* Back while EDITING only leaves the field (blur — the
         on-screen keyboard closes, visual focus stays on the
         field); it no longer also pops the screen under a
         half-typed form. A second Back, no longer typing,
         navigates back as usual. */
      inputEl.blur();
      if (focusedEl !== inputEl) setFocus(inputEl);
      return;
    }
    goBack();
    return;
  }
  if (typing) {
    /* v1.3.13: Enter is the ONE key intercepted while editing — on
       a form field it advances to the next field (see the
       form-chain block above). The IME-confirm echo (a second Enter
       landing on the field focus just advanced to, within 400ms of
       the advance) is swallowed so one confirm never skips two
       fields. While a combobox panel is open, Enter keeps its old
       behavior (nothing) — the panel owns the field. */
    if (code === 13 && !openPanel) {
      if (formAdvanceMark.to === inputEl &&
          Date.now() - formAdvanceMark.at < 400) {
        ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        return;
      }
      if (advanceFormField(inputEl)) {
        ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        return;
      }
    }
    /* v1.3.16 (addendum 15): Escape while editing takes the same
       consumed blur step as the Back key — it must not fall
       through unconsumed either */
    if (code === 27) {
      ev.preventDefault();
      if (ev.stopPropagation) ev.stopPropagation();
      inputEl.blur();
      if (focusedEl !== inputEl) setFocus(inputEl);
      return;
    }
    /* While a text field is being edited, the handler intercepts
       NOTHING else: no preventDefault, no rerouting. Character
       keys, Backspace and the webOS on-screen keyboard work
       untouched (in 1.3.5 Enter submitted the form and Up/Down
       blurred the field mid-edit — keys the IME itself sends —
       which is part of why the form felt hung). */
    return;
  }
  /* ---------------- player screen keys (v1.3.0) ----------------
     Any key wakes the bottom bar. With a slider popup open, Left/Right
     adjust the slider (focus is trapped in the popup) and OK activates
     the reset button. v1.3.29: on a VOD context Left/Right SEEK by the
     skip interval whatever bar element holds focus (a hidden-bar press
     wakes and seeks together); Up/Down walk the bar row; standing on
     the الصوت/الإضاءة buttons Left/Right still adjust the value; live
     keeps the spatial focus walk. Back was already routed to goBack()
     above. */
  if (activeScreen === 'screen-player' && playerCtx) {
    var isBackKey = (code === 461 || code === 10009 || code === 27);
    if (!isBackKey) {
      var rtl = document.documentElement.dir === 'rtl';
      var fwdCode = rtl ? 37 : 39, backCode = rtl ? 39 : 37;
      /* v1.3.27: the remote's dedicated MEDIA TRANSPORT keys —
         webOS delivers fast-forward 417 / rewind 412 (Chrome:
         228 / 227), play 415, pause 19 and play-pause 179 as
         keydowns, and nothing in this handler consumed them, so
         the physical ⏩ / ⏪ buttons were dead (the owner's
         report on 1.3.26: «الزرار اللي بيقدم وبيأخر… ما بيقدمش
         ولا بيأخر»). They act on the loaded video only, here in
         the player screen; a held key repeats the keydown, so
         holding ⏩ scrubs by the skip interval again and again.
         Play / pause route through togglePlay() — the same
         helper the on-screen button uses — so the live resume
         semantics and the user-pause bookkeeping stay identical;
         the play key only plays when paused and the pause key
         only pauses when playing. seekBy() itself no-ops on
         live streams, so ⏩ / ⏪ are inert on live channels. */
      if (code === 417 || code === 228 || code === 412 || code === 227 ||
          code === 415 || code === 19 || code === 179) {
        ev.preventDefault();
        if (code === 417 || code === 228) seekBy(settings.skip);
        else if (code === 412 || code === 227) seekBy(-settings.skip);
        else if (code === 415) { if (video && video.paused) togglePlay(); }
        else if (code === 19) { if (video && !video.paused) togglePlay(); }
        else togglePlay();
        showPlayerBar();
        return;
      }
      /* v1.3.27: the remote's VOLUME keys — 447 up / 448 down /
         449 mute. webOS usually lets the system own these, but
         when the event DOES reach the app it must not land dead:
         the step routes through the SAME machinery as the bar's
         الصوت button (adjustBarValue — stored value, applied
         value and the «الصوت N» bubble move together; with the
         volume popup open, through adjustPopup so its fill and
         readout follow). Mute toggles the element's muted flag —
         the app keeps no mute state of its own. Player screen
         only: anywhere else these keys are never consumed, so
         the system's own volume path is not fought. */
      if (code === 447 || code === 448 || code === 449) {
        ev.preventDefault();
        if (code === 449) {
          var mv = activeVideo();
          if (mv) { try { mv.muted = !mv.muted; } catch (e) {} }
          showPlayerBar();
        } else if (popupMode === 'vol') {
          adjustPopup(code === 447 ? 5 : -5);
        } else {
          adjustBarValue('vol', code === 447 ? 5 : -5);
        }
        return;
      }
      /* v1.3.27: the remote's CHANNEL keys — 427 up / 428 down
         zap through the live list being browsed (zapChannel).
         Live contexts only: on a film or an episode the key is
         not ours and falls through unconsumed, exactly as
         before, and outside the player it is never touched. */
      if (code === 427 || code === 428) {
        if (isLiveCtx() && zapChannel(code === 427 ? 1 : -1)) {
          ev.preventDefault();
          showPlayerBar();
          return;
        }
      }
      /* v1.3.27: the remote's STOP key (413) — a clean player
         exit, the very path Back takes (exitPlayer): resume
         saved, stream released, one nav level popped. */
      if (code === 413) {
        ev.preventDefault();
        exitPlayer();
        return;
      }
      if (popupMode) {
        ev.preventDefault();
        if (code === 37 || code === 39) {
          /* v1.3.3 (addendum E): adjust whichever popup element holds
             focus — gating on the slider element silently broke
             adjustment whenever focus sat on a popup button */
          adjustPopup((code === fwdCode ? 5 : -5));
        } else if (code === 38 || code === 40) {
          /* v1.3.5: Up/Down walk the popup's own controls so the
             − / + step buttons are reachable by remote — the popup
             never swallows navigation into a dead end */
          cyclePopupFocus(code === 40 ? 1 : -1);
        } else if (code === 13) {
          /* v1.3.6 (item 1c): OK on the SLIDER itself closes the
             popup — in 1.3.5 it dispatched a click on an element
             with no click handler, a dead key at the exact spot
             focus lands when the popup opens. OK on − / + / reset
             still activates them. */
          if (focusedEl === $('pb-pop-slider')) closePopup();
          else activate(focusedEl);
        }
        return;
      }
      var barWasHidden = !$('player-bar').className.match(/open/);
      showPlayerBar();
      if (barWasHidden && (code === 37 || code === 38 || code === 39 || code === 40)) {
        ev.preventDefault();
        /* v1.3.29: a hidden-bar Left/Right on a VOD context wakes
           AND seeks in the same press (before, the first press
           only woke the bar and the video never moved). Standing
           on الصوت / الإضاءة keeps the wake-only first press —
           the next press adjusts, as since v1.3.6. */
        if (!miniActive && !isLiveCtx() && (code === 37 || code === 39) &&
            focusedEl !== $('pb-vol') && focusedEl !== $('pb-bright')) {
          seekBy(code === fwdCode ? settings.skip : -settings.skip);
        }
        return;
      }
      /* v1.3.6 (item 1a): standing on the الصوت / الإضاءة bar button,
         Left/Right adjust that value immediately (with the value
         bubble) instead of walking focus away; OK opens the popup */
      if ((code === 37 || code === 39) &&
          (focusedEl === $('pb-vol') || focusedEl === $('pb-bright'))) {
        ev.preventDefault();
        adjustBarValue(focusedEl === $('pb-vol') ? 'vol' : 'bright',
                       code === fwdCode ? 5 : -5);
        return;
      }
      /* v1.3.29: Left/Right on a VOD context SEEK immediately,
         whatever bar element holds focus — the convention of
         every normal player, and the owner's report on 1.3.28:
         «المفروض لما ادوس يمين وشمال علشان أجري بالفيديو مش
         بيتحرك معايا — لازم ادوس يدوي علشان أجري». Until now a
         seek needed focus standing exactly on the track; from
         the default toggle landing the arrows only walked focus
         along the bar and the video never moved (the old
         track-only branch is subsumed — the seek is the same).
         LIVE keeps the focus walk (the generic switch below):
         seekBy no-ops there and the key must not die. Mini mode
         never reaches this block (its active screen is the
         origin screen) — the !miniActive gate is belt-and-braces. */
      if (!miniActive && !isLiveCtx() && (code === 37 || code === 39)) {
        ev.preventDefault();
        seekBy(code === fwdCode ? settings.skip : -settings.skip);
        return;
      }
      /* v1.3.29: Up/Down walk the BAR ROW while the bar is open
         and focus stands on one of its controls (cycleBarFocus:
         DOM order, wrapping, context-hidden entries skipped) —
         this is what keeps every bar control reachable by remote
         now that Left/Right seek. Focus outside the bar falls
         through to the spatial walk untouched. */
      if (!miniActive && (code === 38 || code === 40) && isBarRowEl(focusedEl)) {
        ev.preventDefault();
        cycleBarFocus(code === 38 ? -1 : 1);
        return;
      }
    }
  }
  /* v1.3.3 (addendum M/Q): tile badges are focus stops on a tiny
     per-tile chain — Up from a tile lands on its HEART (one key);
     Up again lands on the ✕ (Recently Watched) or moves on; Down
     unwinds ✕ -> heart -> tile. OK on a badge activates it. */
  if ((activeScreen === 'screen-browse' || activeScreen === 'screen-search') && focusedEl) {
    if (code === 38 && focusedEl.classList.contains('tile')) {
      var hh = focusedEl.querySelector('.fav-heart');
      if (hh) { ev.preventDefault(); setFocus(hh); return; }
    }
    if (code === 38 && focusedEl.classList.contains('fav-heart')) {
      var hostUp = heartHost(focusedEl);
      var xx = hostUp ? hostUp.el.querySelector('.tile-x') : null;
      if (xx) { ev.preventDefault(); setFocus(xx); return; }
    }
    if (code === 40 && (focusedEl.classList.contains('fav-heart') || focusedEl.classList.contains('tile-x'))) {
      var hostDn = heartHost(focusedEl);
      if (hostDn) {
        ev.preventDefault();
        if (focusedEl.classList.contains('tile-x')) {
          setFocus(hostDn.el.querySelector('.fav-heart') || hostDn.el);
        } else setFocus(hostDn.el);
        return;
      }
    }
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
      if (activeScreen !== 'screen-splash') { ev.preventDefault(); goBack(); }
      break;
  }
}, true);

/* pointer parity (magic remote): moving/clicking an item focuses it;
   the item's own click listener performs the action. */
document.addEventListener('click', function (ev) {
  /* v1.3.17: touch mode — a tap anywhere outside an open combo
     panel (and not on the panel's own field or arrow) dismisses
     it: on the phone there is no remote Back to close it with,
     and an open panel must never strand the fields it sits over.
     Runs before the focus walk below; the tapped element's own
     handler (an option pick, the arrow's toggle) already ran. */
  if (touchMode && openPanel) {
    var pn = $(openPanel === 'server' ? 'server-panel' : 'name-panel');
    var ow = $(openPanel === 'server' ? 'add-server' : 'add-name');
    var ar = $(openPanel === 'server' ? 'server-arrow' : 'name-arrow');
    var tg = ev.target;
    if (pn && !pn.contains(tg) && !(ow && ow.contains(tg)) && !(ar && ar.contains(tg))) hidePanels();
  }
  var el = ev.target;
  while (el && el !== document.body) {
    if (el.classList && (el.classList.contains('focusable') || el.classList.contains('home-tile') ||
        el.classList.contains('cat-chip') || el.classList.contains('tile') || el.classList.contains('ep-row'))) {
      /* v1.3.17: touch mode — a tapped TEXT FIELD takes the light
         focus path (visual class + DOM focus only, no scroll):
         the full setFocus() would scroll the form at the exact
         moment the soft keyboard is opening, which can drop the
         IME's input connection on Android. */
      if (touchMode && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) { lightInputFocus(el); return; }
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

/* ---------------- pointer / mouse (v1.3.4, item 7) ----------------
   The owner drives the TV with his phone remote app's mouse, and in
   1.3.3 the pointer did almost nothing: no hover focus, the wheel
   only worked over the thin scrollbar, drags did not scroll, and
   moving the pointer never woke the player bar. Now:
   - hovering any focusable tile/row/button focuses it (click then
     activates it via its own handler, as before);
   - the wheel steps focus over every scrollable content pane
     (attachSbWheel, wired in init for grids, lists and settings);
   - press-and-drag on a content pane scrolls the view; a press that
     moves <6px is still a click, a real drag suppresses the click
     that follows it so nothing plays/opens by accident;
   - on the player, ANY pointer movement wakes the bottom bar, and
     clicking the video toggles play/pause. */
function focusableAncestor(el) {
  while (el && el !== document.body) {
    if (el.classList && (el.classList.contains('focusable') || el.classList.contains('home-tile') ||
        el.classList.contains('cat-chip') || el.classList.contains('tile') || el.classList.contains('ep-row'))) return el;
    el = el.parentElement;
  }
  return null;
}
/* v1.3.5 (item 2a): hover-focus must never fight the remote. On the
   TV the phone-remote pointer parks over a tile and the browser
   re-fires mouseover at the SAME coordinates whenever the DOM shifts
   (scroll, re-render, jitter) — in 1.3.4 each refire snapped focus
   back to the parked tile, so the arrow keys looked dead («مش
   بتنزلش تحت خالص»). Two guards, mouse events only (Chromium 53 has
   no Pointer Events — nothing here may reference them):
   - a mouseover whose coordinates equal the last PROCESSED hover's
     is not movement at all: ignore it;
   - for 1.5s after ANY remote keypress, keys win: ignore hovers.
   lastKeyAt is stamped at the top of the keydown handler. */
var lastHoverX = -1, lastHoverY = -1;
/* last RECORDED pointer position across all pointer events — the
   player-bar wake uses it to tell a real pointer move (a wake
   gesture) from a layout-induced re-hover at identical coordinates
   (the bar sliding out from under a parked pointer) */
var lastPtrX = -1, lastPtrY = -1;
var lastKeyAt = 0;
/* v1.3.29: the bar wakes on pointer movement only past a REAL
   distance. The Magic Remote / phone-remote pointer jitters by
   a few px on its own (and the browser synthesizes extra move /
   mouseover events), so the old any-move wake read on the TV as
   «the bar appears by itself» (owner: «كل شوية الرسالة اللي
   تحت دي بتظهر — المفروض تظهر لما أحرك الماوس»). The anchor
   is the last position that woke the bar — kept synced to the
   pointer while the bar is open (moves then also refresh the
   auto-hide timer, as before). Once hidden, a move must travel
   ~30px from the anchor to wake again; small moves accumulate
   against the fixed anchor, so a genuine slow move still wakes,
   and the first move of a fresh pointer always can (v1.3.4's
   lesson: a hidden bar no gesture could revive was worse). */
var ptrWakeX = -1, ptrWakeY = -1;
function ptrBarWake(x, y) {
  if (activeScreen !== 'screen-player' || !playerCtx) return;
  if (typeof x !== 'number' || x < 0 || typeof y !== 'number' || y < 0) return;
  var bar = $('player-bar');
  if (bar && bar.className.match(/open/)) {
    ptrWakeX = x; ptrWakeY = y;
    try { showPlayerBar(); } catch (e) {}
    return;
  }
  if (ptrWakeX >= 0) {
    var dx = x - ptrWakeX, dy = y - ptrWakeY;
    if (dx * dx + dy * dy < 900) return;   /* < ~30px: jitter, not a gesture */
  }
  ptrWakeX = x; ptrWakeY = y;
  try { showPlayerBar(); } catch (e) {}
}
/* v1.3.6 (item 2a): screens built around text inputs get NO
   hover-focus at all. On the TV the phone-remote pointer parks or
   jitters over the form, and every processed hover stole the visual
   focus from the field being edited (proven by an event-level
   storm test) — combined with the scroll-retrigger below, the
   add-account form felt completely hung. Clicks still focus and
   activate there (the document click handler is untouched), and
   the D-pad works as before. */
var FORM_SCREENS = { 'screen-accounts': true, 'screen-add-account': true,
                     'screen-edit-account': true, 'screen-search': true };
document.addEventListener('mouseover', function (ev) {
  /* v1.3.37: on touch devices the browser synthesizes compat
     mouseover events after a touch scroll/tap; hover-focusing the
     tile under the finger made ensureVisible yank the pane back
     mid-scroll («التمرير زبالة»). Touch needs no hover at all —
     taps click directly, and the player bar wakes on touchstart. */
  if (touchMode) return;
  if (dragState) return;              /* no focus churn mid-drag */
  var hx = (typeof ev.clientX === 'number') ? ev.clientX : -1;
  var hy = (typeof ev.clientY === 'number') ? ev.clientY : -1;
  /* v1.3.6: the bar wakes on pointer MOVEMENT only. When the bar
     auto-hides it slides out from under the parked pointer and the
     browser fires a fresh mouseover (on the video) at the SAME
     coordinates — counting that as a wake gesture made the bar
     re-open itself forever and the popup with it (proven in the
     real-Chrome probe: popup closed at the 4s tick, bar instantly
     back). Identical coordinates = not a gesture. */
  var ptrMoved = (hx !== lastPtrX || hy !== lastPtrY);
  if (ptrMoved) { lastPtrX = hx; lastPtrY = hy; }
  if (ptrMoved) ptrBarWake(hx, hy);   /* v1.3.29: distance-gated wake */
  if (FORM_SCREENS[activeScreen]) return;               /* no hover-focus on form screens */
  /* v1.3.6 (item 2e): a hover fired because a PROGRAMMATIC scroll
     (focus-follow, drag, scrollbar jump) moved content under the
     stationary pointer is not pointer movement — ignore hovers for
     300ms after any such scroll */
  if (Date.now() - lastProgScrollAt < 300) return;
  if (hx === lastHoverX && hy === lastHoverY) return;   /* parked pointer */
  if (Date.now() - lastKeyAt < 1500) return;            /* remote is driving */
  lastHoverX = hx; lastHoverY = hy;
  var el = focusableAncestor(ev.target);
  if (!el || el === focusedEl) return;
  /* only controls of the ACTIVE screen (or a dialog above it) take
     hover focus — never a tile of a screen underneath an overlay.
     (No visibility check needed: a real pointer can only hover
     elements that are actually rendered.) */
  var scr = el.parentElement;
  while (scr && !(scr.classList && scr.classList.contains('screen'))) scr = scr.parentElement;
  if (scr && scr.id !== activeScreen) return;
  /* viaNav=false: hover is not explicit navigation — setFocus will
     refuse to pull focus away from a text input being edited */
  setFocus(el, false);
});
document.addEventListener('mousemove', function (ev) {
  if (ev && typeof ev.clientX === 'number') { lastPtrX = ev.clientX; lastPtrY = ev.clientY; }
  if (ev) ptrBarWake(ev.clientX, ev.clientY);   /* v1.3.29: distance-gated wake */
});
/* ---- drag-to-scroll ---- */
var dragState = null;      /* {container, y, scrollTop, moved} */
var suppressClick = false;
var DRAG_PANES = ['browse-grid', 'browse-side', 'ep-list', 'search-grid', 'set-main', 'set-side', 'accounts-list', 'lang-list'];
function paneAncestor(el) {
  while (el && el !== document.body) {
    if (el.id && DRAG_PANES.indexOf(el.id) >= 0) return el;
    el = el.parentElement;
  }
  return null;
}
document.addEventListener('mousedown', function (ev) {
  if (typeof ev.button === 'number' && ev.button !== 0) return;
  var c = paneAncestor(ev.target);
  if (!c) return;
  dragState = { container: c, y: ev.clientY, scrollTop: c.scrollTop, moved: false };
});
document.addEventListener('mousemove', function (ev) {
  if (!dragState) return;
  var dy = ev.clientY - dragState.y;
  if (!dragState.moved && Math.abs(dy) < 6) return;   /* <6px: still a click */
  dragState.moved = true;
  dragState.container.scrollTop = dragState.scrollTop - dy;
  lastProgScrollAt = Date.now();   /* v1.3.6 (2e): scroll-retrigger guard */
});
document.addEventListener('mouseup', function () {
  if (!dragState) return;
  var ds = dragState;
  dragState = null;
  if (ds.moved) {
    suppressClick = true;
    settleDragFocus(ds.container);
    setTimeout(function () { suppressClick = false; }, 80);
  }
});
/* v1.3.7 (item 5): seek-track scrubbing — a press on the track that
   moves keeps seeking; the pane drag-scroll above never engages
   (the track is not inside a DRAG_PANE), and the click that follows
   mouseup simply re-seeks to the same fraction (idempotent) */
document.addEventListener('mousemove', function (ev) {
  if (trackDrag) seekFromTrackEvent(ev);
});
document.addEventListener('mouseup', function () { trackDrag = false; });
/* a drag ends with a click event on whatever sits under the pointer —
   swallow exactly that one (capture phase, before any tile handler) */
document.addEventListener('click', function (ev) {
  if (!suppressClick) return;
  suppressClick = false;
  ev.preventDefault();
  if (ev.stopPropagation) ev.stopPropagation();
}, true);
function settleDragFocus(container) {
  /* pager grids: focus is deliberately LEFT where it was — settling
     it onto a tile at the viewport edge made ensureVisible pull the
     view back up by the focused tile's context margin, undoing most
     of the drag. The next pointer move re-focuses by hover anyway.
     Plain row lists settle on their first visible row (short rows,
     no meaningful pull-back). */
  if (pagers[container.id]) return;
  sbSettleFocus(container);
}

/* ---------------- boot ---------------- */
function init() {
  /* v1.3.17: touch mode (phones) — detected once at boot; the
     .touch class switches the combo panels to in-flow layout,
     and the flag gates the IME-hostile TV mechanisms (see
     detectTouchMode). A real touchstart upgrades the flag if
     detection missed it (a client spoofing a desktop UA) —
     never on webOS. */
  touchMode = detectTouchMode();
  if (touchMode) document.documentElement.classList.add('touch');
  /* v1.3.19: keep the viewport meta matched to the orientation
     (portrait = real device width, landscape = fitted canvas) */
  if (touchMode) {
    applyTouchViewport();
    window.addEventListener('orientationchange', applyTouchViewport, false);
    window.addEventListener('resize', applyTouchViewport, false);
    /* v1.3.23 (item 1): the WebView does not guarantee a resize
       after a cold start, and its first layout can land before
       the window reaches its final size — re-check on pageshow
       and once shortly after boot so a wrong first meta heals
       itself instead of persisting for the whole session */
    window.addEventListener('pageshow', applyTouchViewport, false);
    setTimeout(applyTouchViewport, 600);
  }
  /* v1.3.23 (item 2): hand the persisted orientation lock to the
     Android wrapper (no-op everywhere else) */
  applyOrientation();
  document.addEventListener('touchstart', function () {
    if (!touchMode && !isWebOS()) {
      touchMode = true;
      document.documentElement.classList.add('touch');
      applyTouchViewport();
      window.addEventListener('orientationchange', applyTouchViewport, false);
      window.addEventListener('resize', applyTouchViewport, false);
      window.addEventListener('pageshow', applyTouchViewport, false);
    }
  }, false);
  video = $('video');
  video.addEventListener('playing', function () {
    /* v1.3.31: the episode really started — mark it watched, saved
       at once so the mark survives an immediate close */
    if (playerCtx && playerCtx.episode) markEpisodeWatched(playerCtx.episode.id);
    /* v1.3.8 (item 10): the paused state wins over every async
       pipeline path — if a restart/recovery lands while the user
       is paused, re-pause immediately and touch nothing else */
    hasPlayed = true;
    $('player-title').style.display = 'none';
    if (userPaused) { try { video.pause(); } catch (e) {} return; }
    /* v1.3.4: the loading overlay clears on the 'playing' event
       itself — the first frame (or first sound, for audio-first
       channels). v1.3.3 waited for videoWidth > 0, so live channels
       whose picture arrives late sat on «جاري التحميل…» long after
       they were already playing. */
    setPlayerStatus('');
    /* v1.3.7 (item 2a): device prefs re-asserted on every 'playing'
       too — a pipeline switch that resets the element can no longer
       silently drop the stored volume/brightness */
    applyVolume(); applyBrightness();
    /* v1.3.7 (item 6): playback running at (or past) the resume
       target confirms the resume landed — the target is spent, so
       later seeks/pipeline switches are the user's own */
    if (playerCtx && resumeTarget > 0 && (video.currentTime || 0) >= resumeTarget - 2) {
      resumeTarget = 0; resumeDone = true;
    }
    updateToggleLabel();
  });
  video.addEventListener('pause', function () { updateToggleLabel(); });
  video.addEventListener('waiting', function () {
    /* v1.3.8 (item 10): a paused buffer draining fires 'waiting' —
       it is NOT a stall; the loading pill stays off while paused */
    if (playerCtx && !userPaused) setPlayerStatus(loadingText());
  });
  video.addEventListener('error', function () {
    if (!playerCtx || userPaused) return;
    if (playerMode === 'hls' && hls) return; /* hls.js owns error handling */
    /* v1.3.12: an error landing inside the mini transition window
       is a resize blip until proven otherwise — if the stream is
       truly dead, the watchdog's steady-state rules say so once
       the window closes */
    if (miniGuardActive()) return;
    /* v1.3.11 (item 2): a hard error before the first frame is a
       failed START attempt (backoff restart), not the error
       screen — the old instant showPlayError here is what made a
       flaky channel look broken on its first hiccup */
    if (startPhase) { failStartAttempt(); return; }
    if (video.videoWidth === 0 && video.currentTime === 0) showPlayError();
  }, true);
  /* resume: seek when metadata is available — and RE-apply on every
     later pipeline's metadata until 'playing' confirms the position
     landed. v1.3.7 (item 6): the old one-shot flag lost the resume
     whenever the watchdog switched pipelines (hls.js -> native)
     after the first seek — the new pipeline restarted at 0 and the
     flag said «already resumed». The «تم الاستكمال من» note shows
     once per open, on the first application. */
  video.addEventListener('loadedmetadata', function () {
    applyVolume(); applyBrightness();
    if (playerCtx && resumeTarget > 0 &&
        Math.abs((video.currentTime || 0) - resumeTarget) > 2) {
      try { video.currentTime = resumeTarget; } catch (e) {}
      if (!resumeNoted) {
        resumeNoted = true;
        $('pb-note').textContent = t('resumed_from') + fmtTime(resumeTarget);
        /* v1.3.29: the note TEXT always lands, but the bar wakes
           only on the open's FIRST pipeline — loadedmetadata
           re-fires on every mid-watch pipeline switch (watchdog
           restart, brightness switch), and waking there is the
           «bar appears by itself» the owner reported («كل شوية
           الرسالة اللي تحت دي بتظهر») */
        if (playbackStarts <= 1) showPlayerBar();
        setTimeout(function () { if (playerCtx) $('pb-note').textContent = ''; }, 6000);
      }
    }
    /* the brightness-driven pipeline switch preserved the
       position — land back on it once the new pipeline has
       metadata (the resume seek above owns its own one-shot flag) */
    if (playerCtx && pendingSwitchSeek > 0) {
      var ps = pendingSwitchSeek; pendingSwitchSeek = 0;
      try { video.currentTime = ps; } catch (e) {}
    }
    updateProgress();
  });
  video.addEventListener('ended', function () {
    if (playerCtx && playerCtx.resumeKey) resumeClear(playerCtx.resumeKey);
    if (playerCtx && playerCtx.episode) markEpisodeWatched(playerCtx.episode.id);
    updateToggleLabel();
    /* v1.3.31 (owner request): an episode that finishes rolls
       straight into the next one by itself; the last episode
       simply stays on its end frame */
    if (playerCtx && playerCtx.episode && playerCtx.episode.next) playNextEpisode();
  });
  /* v1.3.7 (item 6): the abrupt exits save too — webOS kills or
     backgrounds apps without ceremony (Home button, memory killer,
     power), and NONE of visibilitychange / pagehide / beforeunload
     was wired, so leaving any way other than the player's own Back
     lost the position since the last periodic save. saveResumeNow
     no-ops unless an item with a resume key is open. */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) saveResumeNow();
  });
  window.addEventListener('pagehide', function () { saveResumeNow(); });
  window.addEventListener('beforeunload', function () { saveResumeNow(); });

  /* apply the persisted UI language before anything renders */
  document.documentElement.lang = lang;
  document.documentElement.dir = RTL_LANGS[lang] ? 'rtl' : 'ltr';
  applyLanguage();

  updateClock();
  setInterval(updateClock, 30000);
  checkForUpdate();
  setTimeout(function () { checkForUpdate(); }, 20000);
  setTimeout(function () { checkForUpdate(); }, 60000);
  setInterval(function () { checkForUpdate(); }, 300000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) checkForUpdate();
  });
  var verEl = $('set-version');
  if (verEl) {
    verEl.className = 'set-version focusable';
    verEl.title = 'فحص التحديث';
    verEl.addEventListener('click', function () { checkForUpdate(true); });
  }

  var homeTiles = document.querySelectorAll('.home-tile, .home-btn');
  for (var i = 0; i < homeTiles.length; i++) homeTiles[i].addEventListener('click', onHomeTileClick);
  /* home side column (v1.3.19 order): QR tile, the WhatsApp
     display label (NO handler — addendum 7: it is not a control),
     then the continue pill, the column's only action */
  $('home-continue').addEventListener('click', onContinueClick);
  /* v1.3.14: browse header — the sort toggle re-renders the grid
     in the chosen order; the search box hands over to the
     section's search screen with whatever was typed */
  renderSortBtn();
  $('browse-sort').addEventListener('click', function () {
    browseSortAz = !browseSortAz;
    renderSortBtn();
    if (activeScreen === 'screen-browse') renderBrowse();
  });
  var bsInp = $('browse-search');
  function openBrowseSearch() {
    var txt = bsInp.value;
    if (activeScreen === 'screen-browse') {
      openSearch();
      if (txt) { $('search-input').value = txt; renderSearch(); }
      $('search-input').focus();
    } else if (activeScreen === 'screen-search' && txt && $('search-input').value !== txt) {
      $('search-input').value = txt;
      renderSearch();
    }
  }
  bsInp.addEventListener('focus', openBrowseSearch);
  bsInp.addEventListener('input', openBrowseSearch);
  /* v1.3.14: detail page actions (its back button rides the
     global .back-btn binding below) */
  $('detail-watch').addEventListener('click', onDetailWatch);
  $('detail-continue').addEventListener('click', onDetailContinue);
  $('detail-restart').addEventListener('click', onDetailRestart);
  $('detail-fav').addEventListener('click', onDetailFav);
  $('browse-back').addEventListener('click', function () { goBack(); });
  $('ep-back').addEventListener('click', function () { goBack(); });
  $('browse-grid').addEventListener('scroll', onGridScroll);
  $('search-grid').addEventListener('scroll', onGridScroll);
  /* visible overlay scrollbars (v1.3.2): register the bars and keep
     them in sync on every scroll of their pane */
  sbBars['browse-grid'] = $('browse-grid-sb');
  sbBars['browse-side'] = $('browse-side-sb');
  sbBars['ep-list'] = $('ep-sb');
  attachSbPointer('browse-grid'); attachSbPointer('browse-side'); attachSbPointer('ep-list');
  attachSbWheel('browse-grid'); attachSbWheel('browse-side'); attachSbWheel('ep-list');
  /* v1.3.4 (item 7): the wheel also steps focus over the SEARCH
     grid, the settings panes and the accounts list — in 1.3.3 it
     only worked over the three scrollbar panes, so scrolling with
     the phone-app mouse did nothing on those screens */
  attachSbWheel('search-grid'); attachSbWheel('set-main'); attachSbWheel('set-side'); attachSbWheel('accounts-list');
  attachSbWheel('lang-list');   /* v1.3.5: the 30-row language menu wheels too */
  /* clicking the picture itself toggles play/pause (item 7).
     v1.3.11 (item 4): in mini mode the click belongs to the frame
     (it grows back to fullscreen) — never a surprise pause */
  video.addEventListener('click', function () {
    if (playerCtx && !miniActive) { togglePlay(); showPlayerBar(); }
  });
  /* v1.3.34: any touch on the player wakes the bar + episode
     badge (they fade together after 4s idle) */
  document.addEventListener('touchstart', function () {
    if (activeScreen === 'screen-player' && playerCtx && !miniActive) {
      try { showPlayerBar(); } catch (e) {}
    }
  }, false);
  /* v1.3.37: scrollbar refresh coalesced to one per frame — a
     touch fling fires scroll far faster than the display, and
     each refresh writes thumb geometry (layout/paint on the
     phone and the TV alike) */
  var sbRafPending = {};
  function queueSbRefresh(el) {
    if (sbRafPending[el.id]) return;
    sbRafPending[el.id] = true;
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    raf(function () { sbRafPending[el.id] = false; refreshSb(el); });
  }
  $('browse-grid').addEventListener('scroll', function () { queueSbRefresh(this); });
  $('browse-side').addEventListener('scroll', function () { queueSbRefresh(this); });
  $('ep-list').addEventListener('scroll', function () { queueSbRefresh(this); });
  $('exit-yes').addEventListener('click', function () { doExitApp(); });
  $('exit-no').addEventListener('click', function () { closeExitDialog(); });
  $('update-yes').addEventListener('click', function () { startUpdateDownload(); });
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
  /* v1.3.13: keyboard-dismissal focus net for the form fields. When
     the webOS on-screen keyboard closes it can drop DOM focus to
     <body>; the field that was being edited (or the one Enter
     advanced to) must keep the app's focus — never nothing. The net
     only re-asserts when focus went NOWHERE (activeElement is
     <body>) and the app focus is the blurred field itself or truly
     lost, so it can never fight a deliberate focus move. */
  var formInputIds = ['add-name', 'add-server', 'add-user', 'add-pass', 'edit-user', 'edit-pass'];
  for (var fi = 0; fi < formInputIds.length; fi++) {
    (function (inp) {
      if (!inp) return;
      inp.addEventListener('blur', function () {
        /* v1.3.17: touch mode — the net stays OFF. On the phone a
           blur is a normal part of keyboard show/hide and field
           hopping; re-asserting focus (and the scroll that rides
           with it) from a timer races the IME and can drop its
           input connection mid-typing. Native tap focus needs
           no net. */
        if (touchMode) return;
        setTimeout(function () {
          var ae = document.activeElement;
          if (ae && ae !== document.body) return;   /* focus moved somewhere real */
          var scr = inp;
          while (scr && !(scr.classList && scr.classList.contains('screen'))) scr = scr.parentElement;
          if (!scr || scr.id !== activeScreen) return;   /* its screen is no longer up */
          if (focusedEl && focusedEl !== inp && document.contains(focusedEl)) return;
          if (focusedEl !== inp) setFocus(inp);
          inp.classList.add('focused');
        }, 0);
      });
    })($(formInputIds[fi]));
  }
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
  /* v1.3.11 (item 4): mini player controls.
     v1.3.16 (item 3): the mini FRAME itself now toggles pause/play
     (the owner taps the picture with the phone-remote pointer; it
     must NOT grow or close), the round X badge closes the mini
     (a real stop, same as «إغلاق»), and «تكبير» still grows. */
  $('pb-shrink').addEventListener('click', function () { shrinkPlayer(); });
  $('pb-next').addEventListener('click', function () { playNextEpisode(); });
  $('mini-frame').addEventListener('click', function () { togglePlay(); });
  $('mini-x').addEventListener('click', function () { closeMiniPlayer(); });
  $('mini-grow').addEventListener('click', function () { growPlayer(); });
  $('mini-close').addEventListener('click', function () { closeMiniPlayer(); });
  /* v1.3.7 (item 5): the progress track finally answers the mouse —
     press seeks at once, drag scrubs (document move/up below), and
     a plain click seeks (covers taps that arrive as click only) */
  $('pb-track').addEventListener('mousedown', function (ev) {
    if (typeof ev.button === 'number' && ev.button !== 0) return;
    if (seekFromTrackEvent(ev)) trackDrag = true;
  });
  $('pb-track').addEventListener('click', function (ev) { seekFromTrackEvent(ev); });
  /* addendum E root cause (fixed v1.3.3): openPopup() puts focus on
     the slider, but the document click handler runs AFTER the
     button's own handler and used to yank focus back onto the button
     itself — the popup key branch then never saw the slider focused
     and Left/Right did nothing («ثابتة على ١٠٠٪»). The popup buttons
     carry .self-focus in index.html (the handler skips those), and
     the key branch no longer gates on the slider element. */
  /* v1.3.5: the bar buttons toggle their popup (press again to close,
     press the other to swap); the popup's − / + step buttons adjust
     by 5 per tap/OK, exactly like Left/Right on the slider */
  $('pb-vol').addEventListener('click', function () { togglePopup('vol', this); });
  $('pb-bright').addEventListener('click', function () { togglePopup('bright', this); });
  $('pb-pop-minus').addEventListener('click', function () { adjustPopup(-5); });
  $('pb-pop-plus').addEventListener('click', function () { adjustPopup(5); });
  $('pb-pop-reset').addEventListener('click', function () { resetBrightness(); });
  $('player-retry').addEventListener('click', function () { retryPlayback(); });
  /* every visible back button routes through goBack() — same path as the remote key */
  var backBtns = document.querySelectorAll('.back-btn');
  for (var b = 0; b < backBtns.length; b++) backBtns[b].addEventListener('click', function () { goBack(); });
  $('search-btn').addEventListener('click', function () { renderSearch(); });
  $('search-input').addEventListener('input', function () { renderSearch(); });

  /* migration: silently normalize any saved gateway account's label
     to «Wesal TV» so existing installs are never locked out */
  migrateGatewayUrls();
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
        storeAccountExp(saved.server, saved.username, r.exp);   /* v1.3.14 */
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
