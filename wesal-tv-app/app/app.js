/* Wesal TV — original webOS app (vanilla JS, ES6/Promise style for Chromium 53+).
   Talks to the owner's Xtream gateway: player_api.php JSON + /live /movie /series URLs. */
(function () {
'use strict';

/* v1.3.3 (addendum #10): our gateway answers at the short
   Cloudflare Worker URL; the long Supabase URL is the SAME gateway
   and stays recognized (name lock, fast path) and is silently
   migrated to the short one on load */
var DEFAULT_SERVER = 'https://tv.wesaltv.workers.dev';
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
try {
  var savedLang = localStorage.getItem(LANG_KEY);
  if (savedLang === 'en' || savedLang === 'fr' || savedLang === 'it' || savedLang === 'hi') lang = savedLang;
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
  search_prompt: 'اكتب كلمة للبحث في القنوات والأفلام والمسلسلات',
  search_loading: 'جاري تحميل القوائم…', search_partial: 'البحث شغال في الأقسام المحمّلة بس — افتح «الكل» عشان يتحمّل الباقي', no_results: 'لا توجد نتائج مطابقة',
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
  search_loading: 'Loading lists…', search_partial: 'Searching loaded sections only — open “All” to load the rest', no_results: 'No matching results',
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
  search_prompt: 'Tapez un mot pour rechercher parmi les chaînes, films et séries',
  search_loading: 'Chargement des listes…', search_partial: 'Recherche dans les sections déjà chargées — ouvrez « Tout » pour charger le reste',
  no_results: 'Aucun résultat', no_saved_yet: 'Aucun compte enregistré pour le moment',
  exit_q: 'Voulez-vous quitter Wesal TV ?', yes: 'Oui', no: 'Non', confirm: 'Confirmer',
  player_hint: 'Retour pour quitter le lecteur',
  play_error: 'Impossible de lire ce contenu — appuyez sur Retour et réessayez',
  audio_only: 'Chaîne audio — le son sans l’image',
  live: 'DIRECT', play: 'Lecture', pause: 'Pause',
  volume: 'Volume', brightness: 'Luminosité', speed: 'Vitesse', reset: 'Réinit.',
  resumed_from: 'Reprise à ',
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
  logout: 'Se déconnecter', expiry_label: 'Fin de l’abonnement', account_label: 'Compte'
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
  search_prompt: 'Scrivi una parola per cercare tra canali, film e serie',
  search_loading: 'Caricamento elenchi…', search_partial: 'Ricerca solo nelle sezioni già caricate — apri «Tutto» per caricare il resto',
  no_results: 'Nessun risultato', no_saved_yet: 'Nessun account salvato',
  exit_q: 'Vuoi uscire da Wesal TV?', yes: 'Sì', no: 'No', confirm: 'Conferma',
  player_hint: 'Indietro per uscire dal lettore',
  play_error: 'Impossibile riprodurre questo contenuto — premi Indietro e riprova',
  audio_only: 'Canale audio — solo suono, senza immagine',
  live: 'DIRETTA', play: 'Play', pause: 'Pausa',
  volume: 'Volume', brightness: 'Luminosità', speed: 'Velocità', reset: 'Reimposta',
  resumed_from: 'Ripreso da ',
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
  logout: 'Disconnetti', expiry_label: 'Scadenza abbonamento', account_label: 'Account'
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
  search_prompt: 'चैनल, फ़िल्में और सीरीज़ खोजने के लिए लिखें',
  search_loading: 'सूचियाँ लोड हो रही हैं…', search_partial: 'सिर्फ़ लोड हुए हिस्सों में खोज हो रही है — बाक़ी के लिए "सभी" खोलें', no_results: 'कोई मेल खाता परिणाम नहीं',
  no_saved_yet: 'अभी कोई अकाउंट सेव नहीं है',
  exit_q: 'क्या आप Wesal TV से बाहर निकलना चाहते हैं?', yes: 'हाँ', no: 'नहीं', confirm: 'पुष्टि करें',
  player_hint: 'प्लेयर से निकलने के लिए वापस दबाएँ',
  play_error: 'यह कंटेंट चल नहीं सका — वापस दबाकर फिर कोशिश करें',
  audio_only: 'ऑडियो चैनल — बिना तस्वीर के आवाज़',
  live: 'लाइव', play: 'चलाएँ', pause: 'रोकें',
  volume: 'आवाज़', brightness: 'रोशनी', speed: 'गति', reset: 'रीसेट',
  resumed_from: 'यहाँ से जारी: ',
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
  logout: 'साइन आउट', expiry_label: 'सदस्यता समाप्ति', account_label: 'अकाउंट'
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
  catsLoaded: false, gateway: false,
  liveCats: [], live: [], vodCats: [], vod: [], serCats: [], series: [],
  byCat: { live: {}, movies: {}, series: {} },
  catLoaded: { live: {}, movies: {}, series: {} },
  allLoaded: { live: false, movies: false, series: false },
  iconFreq: { live: {}, movies: {}, series: {} }, iconBad: {} };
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
  allLoaded: { live: false, movies: false, series: false },
  iconFreq: { live: {}, movies: {}, series: {} }, iconBad: {} };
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
var domGen = 0;   /* bumped by every render that rebuilds focusables */
var focusGeom = { key: '', els: null, rects: null };
function focusCacheKey() {
  var bar = $('player-bar'), rt = $('player-retry');
  return activeScreen + '|' + domGen + '|' + (popupMode || '') + '|' + (openPanel || '') + '|' +
    (bar && bar.className.indexOf('open') >= 0 ? '1' : '0') + '|' +
    (rt && rt.className.indexOf('hidden') < 0 ? '1' : '0');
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
  var loc = lang === 'ar' ? 'ar-EG' : (lang === 'fr' ? 'fr-FR' : (lang === 'it' ? 'it-IT' : (lang === 'hi' ? 'hi-IN' : 'en-GB')));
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
  var oldNorms = [norm(GATEWAY_URL_OLD), norm('https://wesaltv.eslamfifty40.workers.dev')];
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
    return { series_id: raw.series_id, name: raw.name, cover: raw.cover || '', category_id: raw.category_id };
  }
  var o = { stream_id: raw.stream_id, name: raw.name, stream_icon: raw.stream_icon || '', category_id: raw.category_id };
  if (raw.container_extension) o.container_extension = raw.container_extension;
  return o;
}
/* v1.3.3 (addendum K): placeholder-poster detection. Some panels ship
   ONE generic banner URL (a «LyngSat» image) as the icon of hundreds
   of unrelated channels, so every tile looks the same. A poster URL
   shared by more than 10 distinct items of a kind is a generic
   placeholder — tiles fall back to a clean name tile instead. */
function noteIcons(kind, items) {
  var freq = cache.iconFreq[kind];
  for (var i = 0; i < items.length; i++) {
    var u = kind === 'series' ? items[i].cover : items[i].stream_icon;
    if (!u) continue;
    freq[u] = (freq[u] || 0) + 1;
    if (freq[u] > 10) cache.iconBad[u] = true;
  }
}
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
  noteIcons(kind, items);
  cache.byCat[kind][String(catId)] = items;
  cache.catLoaded[kind][String(catId)] = true;
  rebuildKindItems(kind);
  return items;
}
function ingestFull(kind, raws) {
  var items = [];
  for (var i = 0; i < (raws || []).length; i++) items.push(slimItem(kind, raws[i]));
  noteIcons(kind, items);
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
function localizeCatName(name) {
  var raw = String(name == null ? '' : name);
  if (lang === 'ar') return localizeCatNameAr(raw);
  if (lang === 'en') return localizeCatNameEn(raw);
  return raw;   /* fr/it/hi: category names stay as the server sent them */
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
/* v1.3.3 (addendum O): long names SHRINK instead of being cut —
   above ~24 chars the title steps down a size, above ~40 the
   smallest size; ellipsis remains only as the last resort */
function nameSizeClass(name) {
  var n = String(name == null ? '' : name).length;
  return n > 40 ? ' nm-xl' : (n > 24 ? ' nm-lg' : '');
}
function sideRowHtml(view, catId, label, selected) {
  return '<div class="side-row focusable' + (selected ? ' selected' : '') + nameSizeClass(label) + '" data-view="' + view + '"' +
    (catId != null ? ' data-cat="' + esc(catId) + '"' : '') + '>' + esc(label) + '</div>';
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
    renderSnapTiles(gridEl, favs, 'favs');
    restoreGridState(gridEl, favs);
  } else if (v === 'history') {
    /* v1.3.3 (addendum #7): Recently Watched renders EVERYTHING the
       account watched lately, newest first — the old per-section
       kind filter (live section -> live only, series section ->
       episodes only) made the view look empty whenever the recent
       plays were of another type, which is what the owner reported */
    var histItems = storeList(HIST_KEY);
    renderSnapTiles(gridEl, histItems, 'history');
    restoreGridState(gridEl, histItems);
  } else if (v === 'latest') {
    var latest = data.items.slice().sort(function (a, b) {
      return (Number(itemIdOf(b, browse.kind)) || 0) - (Number(itemIdOf(a, browse.kind)) || 0);
    });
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
    if (data.items.length) { renderTiles(gridEl, data.items, browse.kind); restoreGridState(gridEl, data.items); }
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
    if (items.length) { renderTiles(gridEl, items, browse.kind); restoreGridState(gridEl, items); }   /* server default order — no sorting */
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
  return '<div class="fav-heart focusable' + (isFav(kind, id) ? ' on' : '') + '" data-heart="1">' + HEART_SVG + '</div>';
}
function tileHtml(it, kind) {
  var isSeries = kind === 'series';
  var rawImg = isSeries ? it.cover : it.stream_icon;
  /* v1.3.3 (addendum K): a placeholder-detected poster (one generic
     banner shared by >10 items) is NOT rendered — the tile falls back
     to a clean name tile, exactly as for a missing poster; a poster
     that fails to load swaps to the name tile the same way */
  var img = rawImg && !cache.iconBad[rawImg] ? rawImg : '';
  var id = isSeries ? it.series_id : it.stream_id;
  var poster = kind !== 'live';
  var badge = kind === 'live' ? '' : '<div class="type-badge">' + (isSeries ? t('type_series') : t('type_movie')) + '</div>';
  var thumb = img
    ? '<img src="' + esc(img) + '" alt="" onerror="this.parentNode.classList.add(\'nt-on\');this.remove();">'
    : '<div class="nt-name' + nameSizeClass(it.name) + '">' + esc(it.name) + '</div>';
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') +
    '" data-kind="' + kind + '" data-id="' + esc(id) + '">' + badge +
    '<div class="thumb" data-nm="' + esc(it.name) + '">' + thumb + '</div>' +
    heartHtml(kind, id) +
    '<div class="tname' + nameSizeClass(it.name) + '">' + esc(it.name) + '</div></div>';
}
/* tiles rendered from favorite/history snapshots (item may be an episode,
   which is not part of the catalog arrays — it carries its own play URL) */
function tileSnapHtml(snap, mode) {
  var poster = snap.kind !== 'live';
  /* history tiles (addendum Q) carry a ✕ in the top inline-end
     corner INSTEAD of the type badge, which sits in that same
     corner since v1.3.4 (the heart took the inline-start corner) */
  var badge = (snap.kind === 'live' || mode === 'history') ? '' :
    '<div class="type-badge">' + (snap.kind === 'series' ? t('type_series') : (snap.kind === 'episode' ? t('type_episode') : t('type_movie'))) + '</div>';
  var xHtml = mode === 'history' ? '<div class="tile-x focusable" data-x="1">' + X_SVG + '</div>' : '';
  return '<div class="tile focusable ' + (poster ? 'poster' : 'chan') +
    '" data-kind="' + snap.kind + '" data-id="' + esc(snap.id) + '" data-title="' + esc(snap.name) + '"' +
    (snap.url ? ' data-url="' + esc(snap.url) + '" data-type="' + esc(snap.type || 'mp4') + '"' : '') + '>' + badge +
    '<div class="thumb" data-nm="' + esc(snap.name) + '">' +
    (snap.logo && !cache.iconBad[snap.logo]
      ? '<img src="' + esc(snap.logo) + '" alt="" onerror="this.parentNode.classList.add(\'nt-on\');this.remove();">'
      : '<div class="nt-name' + nameSizeClass(snap.name) + '">' + esc(snap.name) + '</div>') + '</div>' +
    heartHtml(snap.kind, snap.id) + xHtml +
    '<div class="tname' + nameSizeClass(snap.name) + '">' + esc(snap.name) + '</div></div>';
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
function growPagerDown(p) {
  if (p.end >= p.items.length) return;
  var to = Math.min(p.items.length, p.end + BATCH_SIZE);
  var nodes = parseTiles(sliceHtml(p, p.end, to));
  for (var i = 0; i < nodes.length; i++) p.container.appendChild(nodes[i]);
  attachTileNodes(nodes, p.end);
  p.end = to;
  domGen++;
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
  domGen++;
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
  p.lastFocusIdx = idx;   /* v1.3.4: grid view-state anchor (item 2d) */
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
    url: seriesUrl(row.getAttribute('data-epid'), row.getAttribute('data-ext')), type: 'mp4' };
}
/* every visible heart for one item flips together, instantly */
function syncHearts(kind, id) {
  var on = isFav(kind, id);
  var hearts = document.querySelectorAll('.fav-heart');
  for (var i = 0; i < hearts.length; i++) {
    var host = heartHost(hearts[i]);
    if (host && host.kind === kind && String(host.id) === String(id)) {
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
  syncHearts(snap.kind, snap.id);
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
  all[k] = arr.filter(function (s) { return !(s.kind === kind && String(s.id) === String(id)); });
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
  if (!it) {
    /* a favorite/history snapshot whose item sits in a category that
       has not been fetched yet (external servers load category-first):
       play from the snapshot's own identity instead of a dead click */
    var snapTitle = el.getAttribute('data-title');
    if (!snapTitle) return;
    if (kind === 'live') {
      playMedia({ title: snapTitle, url: liveUrl(id), type: 'hls', live: true, hist: snapshotFromTile(el) });
    } else if (kind === 'movies') {
      playMedia({ title: snapTitle, url: movieUrl(id, 'mp4'), type: 'mp4',
                  hist: snapshotFromTile(el), resumeKey: 'movies|' + id });
    }
    return;
  }
  if (kind === 'live') {
    /* v1.3.3 (addendum J): route by URL shape — hls.js CANNOT play a
       raw MPEG-TS stream, so a .ts live URL goes NATIVE first; .m3u8
       keeps the hls.js-first pipeline (the v1.0.5 split-rendition
       lesson stands) */
    var liveUrlStr = liveUrl(it.stream_id, it.container_extension);
    playMedia({ title: it.name, url: liveUrlStr, live: true,
                type: /\.ts($|\?)/i.test(liveUrlStr) ? 'native' : 'hls', hist: snapshotFromTile(el) });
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
      esc(ep.container_extension || 'mp4') + '" data-title="' + esc(label) + '">' +
      '<div class="ep-num">' + esc(ep.episode_num || (j + 1)) + '</div>' +
      '<div class="ep-name' + nameSizeClass(label) + '">' + esc(label) + '</div>' +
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
    case 'lang': openLangMenu(); break;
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
var playStartAt = 0, lastTime = -1, lastProgressAt = 0, stallSwitchDone = false, liveRetried = false, liveStartAt = 0;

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
function isLiveCtx() { return playerCtx && (playerCtx.type === 'hls' || playerCtx.live === true); }
function showPlayerBar() {
  var bar = $('player-bar');
  if (!bar) return;
  /* v1.3.4: the class flip and the auto-hide timer are set FIRST and
     unconditionally, and the label refreshes are best-effort — on the
     TV the bar hid and never came back, because the wake-up depended
     on every label update in this function (and every branch of one
     monolithic key handler) succeeding first. */
  bar.className = 'player-bar open' + (isLiveCtx() ? ' is-live' : '');
  if (barTimer) clearTimeout(barTimer);
  barTimer = setTimeout(hidePlayerBar, 4000);
  try {
    updateToggleLabel();
    updateSeekLabels();
    updateSpeedLabel();
    updateProgress();
  } catch (e) {}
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
    if (hk && hid) ctx.hist = { kind: hk, id: String(hid), name: ctx.title, logo: '' };
  }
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
  liveRetried = false; liveStartAt = Date.now();
  hidePlayerRetry();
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
  showPlayerRetry();
}
/* v1.3.3 (addendum J): a terminal playback failure offers a visible
   «إعادة المحاولة» — never an endless Loading spinner */
function showPlayerRetry() {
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
  hidePlayerRetry();
  stallSwitchDone = false;
  liveRetried = false;
  liveStartAt = Date.now();
  startPlayback(playerMode);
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

/* ---------------- language picker (v1.3.4) ----------------
   The settings language row no longer CYCLES on every press (the
   owner kept landing on the wrong language): it opens a menu listing
   all five languages in their native names. Focus starts on the
   current language, OK applies and closes, Back closes unchanged.
   The settings row itself keeps showing the current language's name
   (t('lang_value')). */
var LANG_ORDER = ['ar', 'en', 'fr', 'it', 'hi'];
var LANG_NAMES = { ar: 'العربية', en: 'English', fr: 'Français', it: 'Italiano', hi: 'हिन्दी' };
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
  lang = (l === 'en' || l === 'fr' || l === 'it' || l === 'hi') ? l : 'ar';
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
  /* v1.3.3 (addendum H): the player chrome is re-translated on EVERY
     switch, whichever screen is open. The bar is built once from
     static markup and its labels were previously refreshed only
     while the player screen was active — but the language is changed
     in Settings, so the bar kept Arabic «الصوت/الإضاءة» next to
     English Play/Speed (the owner's photo). */
  var pbLiveEl = $('pb-live'); if (pbLiveEl) pbLiveEl.textContent = t('live');
  var pbVolEl = $('pb-vol'); if (pbVolEl) pbVolEl.textContent = t('volume');
  var pbBrightEl = $('pb-bright'); if (pbBrightEl) pbBrightEl.textContent = t('brightness');
  var pbResetEl = $('pb-pop-reset'); if (pbResetEl) pbResetEl.textContent = t('reset');
  var pbRetryEl = $('player-retry'); if (pbRetryEl) pbRetryEl.textContent = t('retry');
  updateToggleLabel(); updateSeekLabels(); updateSpeedLabel();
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

/* ---------------- keyboard ----------------
   CAPTURE phase on window: webOS reserves the Back key at platform level
   (and the <video> pipeline can swallow keys in the player), so a
   bubble-phase document listener may never see 461. Intercept first,
   before any element or typing state can consume the event. */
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
        if (code === 37 || code === 39) {
          /* v1.3.3 (addendum E): adjust whichever popup element holds
             focus — gating on the slider element silently broke
             adjustment whenever focus sat on a popup button */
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
document.addEventListener('mouseover', function (ev) {
  if (dragState) return;              /* no focus churn mid-drag */
  if (activeScreen === 'screen-player' && playerCtx) { try { showPlayerBar(); } catch (e) {} }
  var el = focusableAncestor(ev.target);
  if (!el || el === focusedEl) return;
  /* only controls of the ACTIVE screen (or a dialog above it) take
     hover focus — never a tile of a screen underneath an overlay.
     (No visibility check needed: a real pointer can only hover
     elements that are actually rendered.) */
  var scr = el.parentElement;
  while (scr && !(scr.classList && scr.classList.contains('screen'))) scr = scr.parentElement;
  if (scr && scr.id !== activeScreen) return;
  setFocus(el);
});
document.addEventListener('mousemove', function () {
  if (activeScreen === 'screen-player' && playerCtx) { try { showPlayerBar(); } catch (e) {} }
});
/* ---- drag-to-scroll ---- */
var dragState = null;      /* {container, y, scrollTop, moved} */
var suppressClick = false;
var DRAG_PANES = ['browse-grid', 'browse-side', 'ep-list', 'search-grid', 'set-main', 'set-side', 'accounts-list'];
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
  video = $('video');
  video.addEventListener('playing', function () {
    /* v1.3.4: the loading overlay clears on the 'playing' event
       itself — the first frame (or first sound, for audio-first
       channels). v1.3.3 waited for videoWidth > 0, so live channels
       whose picture arrives late sat on «جاري التحميل…» long after
       they were already playing. */
    setPlayerStatus('');
    applySpeed();          /* the chosen rate survives pipeline switches */
    updateToggleLabel();
  });
  video.addEventListener('seeked', function () { applySpeed(); });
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
  attachSbPointer('browse-grid'); attachSbPointer('browse-side'); attachSbPointer('ep-list');
  attachSbWheel('browse-grid'); attachSbWheel('browse-side'); attachSbWheel('ep-list');
  /* v1.3.4 (item 7): the wheel also steps focus over the SEARCH
     grid, the settings panes and the accounts list — in 1.3.3 it
     only worked over the three scrollbar panes, so scrolling with
     the phone-app mouse did nothing on those screens */
  attachSbWheel('search-grid'); attachSbWheel('set-main'); attachSbWheel('set-side'); attachSbWheel('accounts-list');
  /* clicking the picture itself toggles play/pause (item 7) */
  video.addEventListener('click', function () {
    if (playerCtx) { togglePlay(); showPlayerBar(); }
  });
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
  /* addendum E root cause (fixed v1.3.3): openPopup() puts focus on
     the slider, but the document click handler runs AFTER the
     button's own handler and used to yank focus back onto the button
     itself — the popup key branch then never saw the slider focused
     and Left/Right did nothing («ثابتة على ١٠٠٪»). The popup buttons
     carry .self-focus in index.html (the handler skips those), and
     the key branch no longer gates on the slider element. */
  $('pb-vol').addEventListener('click', function () { openPopup('vol'); });
  $('pb-bright').addEventListener('click', function () { openPopup('bright'); });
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
