/**
 * Bingo Studio v2 — Multi-Tenant Web Studio Controller
 * Backed by PHP 8.2 + MySQL (/api/v1/).
 * Zero user image uploads: supports Text-Only Column Gradients, user-supplied public https:// URLs,
 * and Owner-curated Shared Catalog Packs.
 */
(function () {
  'use strict';

  const Api = window.BingoApi;
  const Core = window.BingoCore;
  const Themes = window.BingoThemes;
  const Renderer = window.BingoRenderer;
  const PDF = window.BingoPDF;
  const Sync = window.BingoSync;
  const QR = window.BingoQR;
  const Cast = window.BingoCastSender;
  const $ = (id) => document.getElementById(id);

  // URL deep-link / Android companion hand-off parameters
  const urlParams = new URLSearchParams(window.location.search || '');
  const initialUrlTab = (urlParams.get('tab') || '').toLowerCase();
  const initialUrlLibraryId = parseInt(urlParams.get('libraryId'), 10) || 0;
  const stayInWebCaller = urlParams.get('webCaller') === '1';

  function isAndroidMobileBrowser() {
    return /Android/i.test(navigator.userAgent || '');
  }

  function getStudioBasePath() {
    const p = window.location.pathname || '';
    return p.replace(/\/studio(?:\/.*)?$/i, '').replace(/\/+$/, '');
  }

  function launchAndroidCallerApp(libId) {
    const cleanId = (Number.isInteger(libId) && libId > 0) ? libId : 0;
    const basePath = getStudioBasePath();
    const hostPath = window.location.host + basePath + '/caller/' + (cleanId ? String(cleanId) : '');
    const fallbackUrl = window.location.origin + basePath + '/studio/?tab=caller'
      + (cleanId ? ('&libraryId=' + cleanId) : '')
      + '&webCaller=1';
    const androidPkg = (window.BingoBranding && window.BingoBranding.current && window.BingoBranding.current.androidPackageName)
      ? window.BingoBranding.current.androidPackageName
      : 'party.ultimatebingo.caller';
    const intentUrl = 'intent://' + hostPath
      + '#Intent;scheme=https;package=' + encodeURIComponent(androidPkg) + ';S.browser_fallback_url='
      + encodeURIComponent(fallbackUrl) + ';end';
    window.location.href = intentUrl;
  }

  const state = {
    user: null,
    pending2faChallengeToken: null,
    defaultCastAppId: '',
    studioAdConfig: { adsenseClient: '', adsenseSlot: '' },
    adSlotMounted: false,
    libraries: [],
    activeLibId: null,
    catalogPacks: [],
    activeCatalogPackId: null,
    activeCatalogPack: null,
    catalogSaveTimer: null,
    pendingCatRowUploadIdx: null,
    activeTab: 'library',
    displayConfig: {
      theme: 'dark',
      imageFit: 'cover',
      boardFontScale: 1.0,
      showNumberOnOverlay: true,
      includeCurrentInHistory: true,
      enableBingoFlash: true,
      bingoMessage: 'BINGO',
      bingoColor: '#fbbf24',
      bingoFlashSpeed: 0.65,
      noBingoMessage: 'No Bingo',
      noBingoColor: '#f87171',
      cardPriceCents: 0,
      maxCardsPerPlayer: 1,
      castAppId: ''
    },
    drawnKeys: [],
    overlayState: null,
    activeVerifiedSeed: null,
    previewSeed: 482917,
    lastGeneratedSeeds: [],
    hostSessions: [],
    activeSession: null,
    sessionIssuedSeeds: {},
    sessionSeedCounts: { paper: 0, mobile: 0, total: 0 },
    sessionHasFreeSpace: true,
    pdfIncludeFreeSpace: true,
    showQrLobby: true,
    showLabel: (function () {
      try { return localStorage.getItem('bingo_show_call_label') !== 'false'; } catch (e) { return true; }
    })(),
    waitToShowLabel: (function () {
      try { return localStorage.getItem('bingo_wait_show_call_label') === 'true'; } catch (e) { return false; }
    })(),
    timedDrawsEnabled: (function () {
      try { return localStorage.getItem('bingo_timed_draws_enabled') === 'true'; } catch (e) { return false; }
    })(),
    autoDrawSeconds: (function () {
      try {
        const v = parseInt(localStorage.getItem('bingo_auto_draw_seconds'), 10);
        if (Number.isFinite(v) && v >= 5 && v <= 60) return v;
      } catch (e) {}
      return 15;
    })(),
    autoDrawRunning: false,
    autoDrawNextAtMs: 0,
    isPaused: false,
    pauseOverlayVisible: false,
    timerRemainingMs: (function () {
      try {
        const v = parseInt(localStorage.getItem('bingo_auto_draw_seconds'), 10);
        if (Number.isFinite(v) && v >= 5 && v <= 60) return v * 1000;
      } catch (e) {}
      return 15000;
    })(),
    autoDrawWasRunningBeforeOverlay: false,
    lobbyPlayers: [],
    lastLobbyPlayersSig: '',
    pricingRepublishTimer: null,
    saveTimer: null,
    saveRevision: 0,
    displaySaveTimer: null
  };

  function isOwnerUser() {
    return Boolean(state.user && state.user.role === 'owner');
  }

  function isAdminUser() {
    return Boolean(state.user && (state.user.isAdmin || state.user.role === 'owner' || state.user.role === 'admin'));
  }

  function renderCompanionAppLinks(branding) {
    const card = $('companionAppLinksCard');
    const row = $('companionAppLinksRow');
    const attr = $('companionPlayAttribution');
    if (!card || !row) return;
    const b = branding || (window.BingoBranding && window.BingoBranding.current) || {};
    const playUrl = (b.googlePlayUrl || '').trim();
    const appleUrl = (b.appleAppStoreUrl || '').trim();
    row.innerHTML = '';
    if (!playUrl && !appleUrl) {
      card.style.display = 'none';
      if (attr) attr.style.display = 'none';
      return;
    }
    if (playUrl) {
      const a = document.createElement('a');
      a.className = 'play-badge-link';
      a.href = playUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = 'Get it on Google Play';
      const img = document.createElement('img');
      img.src = '../assets/badges/google-play-badge.svg';
      img.alt = 'Get it on Google Play';
      a.appendChild(img);
      row.appendChild(a);
    }
    if (attr) attr.style.display = playUrl ? 'block' : 'none';
    if (appleUrl) {
      const a = document.createElement('a');
      a.className = 'btn btn-sm';
      a.href = appleUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'App Store';
      a.style.textDecoration = 'none';
      row.appendChild(a);
    }
    card.style.display = 'block';
  }

  function proTiersEnabled() {
    return Boolean(state.user && state.user.proTiersEnabled);
  }

  function isProUser() {
    if (!state.user) return false;
    if (!proTiersEnabled()) return true;
    if (state.user.role === 'owner') return true;
    if (state.user.entitlements && typeof state.user.entitlements.isPro === 'boolean') {
      return state.user.entitlements.isPro;
    }
    return state.user.plan === 'pro';
  }

  function canSellCards() {
    if (!state.user) return false;
    return Boolean(state.user.canSellCards || state.user.role === 'owner' || state.user.role === 'admin');
  }

  function openProUpgradeModal() {
    if (!proTiersEnabled()) return;
    $('proUpgradeModal').style.display = 'flex';
  }

  function effectiveShowQrLobby() {
    if (!isProUser()) return true;
    const chk = $('chkCallerShowQr');
    return chk ? Boolean(chk.checked) : Boolean(state.showQrLobby !== false);
  }

  let proPluginLoaded = false;

  function loadProStudioPlugin() {
    if (proPluginLoaded) return;
    proPluginLoaded = true;
    window.__UBP_STUDIO_HOOK__ = {
      api: (route, opts) => Api.request(route, opts),
      showToast: toast,
      esc: esc,
      getCurrentUser: () => state.user,
      refreshAuthAndLibraries: async () => {
        const me = await Api.request('/auth/me');
        if (me.authenticated && me.user) {
          state.user = me.user;
          syncPlanUi();
        }
        const res = await Api.request('/libraries');
        state.libraries = res.libraries || [];
        renderLibraryTab();
        syncDesignerControls();
        return state.libraries;
      },
      openCatalogModal: openCatalogModal
    };
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '../plugins/pro/pro.css?v=1';
    document.head.appendChild(link);
    const script = document.createElement('script');
    script.src = '../plugins/pro/studio-pro.js?v=1';
    document.body.appendChild(script);
  }

  function syncPlanUi() {
    const tiersOn = proTiersEnabled();
    if (tiersOn) {
      loadProStudioPlugin();
    }
    const pro = isProUser();
    const owner = isOwnerUser();

    // Pro-only "Show QR code" checkbox next to Cast to TV
    const qrWrap = $('callerShowQrWrap');
    const qrChk = $('chkCallerShowQr');
    if (pro) {
      if (qrWrap) qrWrap.style.display = 'inline-flex';
    } else {
      if (qrWrap) qrWrap.style.display = 'none';
      if (qrChk) qrChk.checked = true;
      state.showQrLobby = true;
    }

    // Topbar plan badge
    const pill = $('planPill');
    if (pill) {
      pill.style.display = tiersOn ? '' : 'none';
      pill.className = 'btn btn-sm ' + (pro ? 'plan-pill-pro' : 'plan-pill-free');
      pill.textContent = owner ? '⭐ Pro (Owner)' : (pro ? '⭐ Pro' : 'Free · Upgrade');
      pill.title = pro ? 'Lifetime Pro license active (zero ads, paper PDFs & digital card sales unlocked)' : 'Free plan — click to see Lifetime Pro benefits';
    }

    // Tab 2 Designer Pro badge & PDF gate
    $('tabDesignerProLock').style.display = (!tiersOn || pro) ? 'none' : 'inline-block';
    $('designerProGateBanner').style.display = (!tiersOn || pro) ? 'none' : 'flex';
    const pdfBtn = $('btnGeneratePdf');
    pdfBtn.textContent = pro ? '📄 Generate PDF' : '🔒 Pro Required — Generate PDF';
    pdfBtn.className = pro ? 'btn btn-primary' : 'btn btn-warn';
    $('pdfCardCount').disabled = !pro;

    // Tab 4 Settings Plan Card & Pricing gate (Free accounts only when Pro tiers enabled)
    const planCard = $('settingsPlanCard');
    if (planCard) planCard.style.display = (tiersOn && !pro) ? '' : 'none';
    $('settingsPlanBadge').textContent = 'Free Plan';
    $('settingsPlanDesc').textContent = 'Free plan for personal parties & events — ad-supported in Studio (zero ads in Player View, Audience Display, or Cast TV).';
    $('settingsUpgradeRow').style.display = (tiersOn && !pro) ? 'flex' : 'none';

    const canSell = canSellCards();
    $('pricingProGateBanner').style.display = canSell ? 'none' : 'flex';
    $('gameCardPrice').disabled = !canSell;
    $('btnSetCardFree').disabled = !canSell;
    if (!canSell) {
      state.displayConfig.cardPriceCents = 0;
      $('gameCardPrice').value = '0.00';
    }

    // Studio-only Ad Banner (ONLY when Pro tiers enabled AND Free account)
    const adWrap = $('studioAdBanner');
    const adSlot = $('studioAdSlot');
    if (!tiersOn || pro) {
      adWrap.style.display = 'none';
      adSlot.innerHTML = '';
      state.adSlotMounted = false;
    } else {
      adWrap.style.display = 'block';
      if (!state.adSlotMounted) {
        state.adSlotMounted = true;
        const cfg = state.studioAdConfig || {};
        if (cfg.adsenseClient && cfg.adsenseSlot) {
          adSlot.innerHTML =
            '<ins class="adsbygoogle" style="display:block; width:100%;" ' +
            'data-ad-client="' + esc(cfg.adsenseClient) + '" ' +
            'data-ad-slot="' + esc(cfg.adsenseSlot) + '" ' +
            'data-ad-format="horizontal" data-full-width-responsive="true"></ins>';
          if (!document.querySelector('script[data-bingo-adsense]')) {
            const sc = document.createElement('script');
            sc.async = true;
            sc.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(cfg.adsenseClient);
            sc.crossOrigin = 'anonymous';
            sc.setAttribute('data-bingo-adsense', '1');
            document.head.appendChild(sc);
          }
          try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {}
        } else {
          adSlot.innerHTML =
            '<div><strong>Studio Ad Slot (Free Plan)</strong> — Ads appear only here in Web Studio, never on Player phones, Audience Display, or Cast TV.</div>';
        }
      }
    }
  }

  function isAllowedImageRef(val) {
    const s = String(val || '').trim();
    if (!s) return true;
    if (/^https:\/\//i.test(s)) return true;
    if (/^assets\/curated\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+\.(?:jpe?g|png|webp|gif)$/i.test(s)) return true;
    return false;
  }

  function resolveAssetUrl(ref) {
    const s = String(ref || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:/i.test(s) || s.startsWith('/')) return s;
    if (s.startsWith('assets/')) {
      try {
        return new URL('../' + s, window.location.href).href;
      } catch (e) {
        return '../' + s;
      }
    }
    return s;
  }

  function toast(msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'ok' ? ' ok' : (kind === 'err' ? ' err' : ''));
    el.textContent = msg;
    $('toastStack').appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getPlayerBaseUrl() {
    try {
      return new URL('../', window.location.href);
    } catch (e) {
      return null;
    }
  }

  function buildJoinUrlFull(code) {
    const base = getPlayerBaseUrl();
    if (base && (base.protocol === 'http:' || base.protocol === 'https:')) {
      const u = new URL(base.href);
      if (code) u.searchParams.set('code', code);
      return u.toString();
    }
    return code ? ('../?code=' + encodeURIComponent(code)) : '../';
  }

  function buildJoinUrlShort() {
    const base = getPlayerBaseUrl();
    if (base && (base.protocol === 'http:' || base.protocol === 'https:')) {
      return base.host + base.pathname.replace(/\/+$/, '');
    }
    return '';
  }

  function localStudioStateKey() {
    return state.user ? ('bingo-studio-v2-state:' + state.user.id) : null;
  }

  function readLocalStudioState() {
    const k = localStudioStateKey();
    if (!k) return {};
    try {
      const raw = localStorage.getItem(k);
      const parsed = raw ? JSON.parse(raw) : null;
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveLocalStudioState() {
    const k = localStudioStateKey();
    if (!k) return;
    try {
      const cur = readLocalStudioState();
      cur.activeLibId = state.activeLibId;
      cur.activeTab = state.activeTab;
      if (!cur.drawsByLib || typeof cur.drawsByLib !== 'object') cur.drawsByLib = {};
      if (state.activeLibId) {
        cur.drawsByLib[String(state.activeLibId)] = state.drawnKeys.slice();
      }
      localStorage.setItem(k, JSON.stringify(cur));
    } catch (e) {}
  }

  function formatUsdCents(cents) {
    return '$' + (Math.max(0, Math.round(Number(cents) || 0)) / 100).toFixed(2);
  }

  function getActiveLib() {
    return state.libraries.find((l) => l.id === state.activeLibId) || null;
  }

  function getResolvedColLabels(lib) {
    return Core.resolveColumnShortCodes(lib && lib.columns ? lib.columns.labels : null);
  }

  function getResolvedColFullNames(lib) {
    return Core.resolveColumnFullNames(lib && lib.columns ? lib.columns.fullNames : null);
  }

  function getResolvedColColors(lib) {
    return Core.resolveColumnColors(lib && lib.columns ? lib.columns.colors : null);
  }

  function getEffectiveTemplate(lib) {
    const base = Renderer.getDefaultTemplate();
    const raw = (lib && lib.template && typeof lib.template === 'object') ? lib.template : {};
    const merged = Object.assign({}, base, raw);
    // Apply theme preset if library saved only themeId (e.g., freshly imported from Shared Catalog!)
    if (raw.themeId && !raw.cardBgColor && Themes && Themes.getThemeById) {
      Object.assign(merged, Themes.getThemeById(raw.themeId).template);
    }
    merged.templateImages = [];
    merged.freeSpace = lib ? Boolean(lib.hasFreeSpace) : true;
    merged.columnLabels = getResolvedColLabels(lib);
    merged.columnColors = getResolvedColColors(lib);
    if (!raw.headerTitle && lib) merged.headerTitle = lib.name.toUpperCase();
    return merged;
  }

  function applyColumnColorsCss(lib) {
    const colors = getResolvedColColors(lib);
    const root = document.documentElement;
    for (let i = 0; i < 5; i++) {
      root.style.setProperty('--col-' + (i + 1) + '-bg', colors[i]);
      root.style.setProperty('--col-' + (i + 1) + '-text', Core.getContrastTextColor(colors[i]));
    }
  }

  // ==================== 2-SCREEN DISPLAY SYNC ====================
  const sync = Sync.createSyncNode('caller', (msg) => {
    if (msg.type === 'REQUEST_STATE') {
      broadcastDisplayState();
    } else if (msg.type === 'CMD_DRAW_NEXT') {
      handleDrawNext();
    } else if (msg.type === 'CMD_RESET_GAME') {
      handleResetGame(true);
    } else if (msg.type === 'CMD_DISMISS_OVERLAY') {
      state.overlayState = null;
      $('btnDismissOverlay').style.display = 'none';
      broadcastDisplayState();
    } else if ((msg.type === 'CMD_VERIFY_CARD' || msg.type === 'CMD_VERIFY_SEED') && msg.payload) {
      const res = runCardVerification(msg.payload.seed, true, { triggerOverlay: true });
      sync.send('VERIFY_RESULT', res);
    }
  });

  // Keep Audience Display connection alive continuously so +, V, and X shortcuts always route to Studio
  setInterval(() => {
    if (state.user) sync.send('PING', { ts: Date.now() });
  }, 3000);

  function getEffectiveSessionFreeSpace(lib) {
    if (!lib) return true;
    const itemCount = (lib.items || []).length;
    if (itemCount < 25) return true;
    if (state.activeSession && Number(state.activeSession.libraryId) === Number(lib.id) && typeof state.activeSession.hasFreeSpace === 'boolean') {
      return state.activeSession.hasFreeSpace;
    }
    if (typeof state.sessionHasFreeSpace === 'boolean') {
      return state.sessionHasFreeSpace;
    }
    return Boolean(lib.hasFreeSpace);
  }

  function buildDisplayPayload() {
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const part = Core.partitionLibraryIntoColumns(items);
    const byKey = new Map();
    items.forEach((it) => byKey.set(Core.getItemKey(it), it));

    const drawnItems = state.drawnKeys.map((k) => byKey.get(k)).filter(Boolean);
    const current = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const currentKey = current ? Core.getItemKey(current) : null;

    const activeCode = (state.activeSession && lib && state.activeSession.libraryId === lib.id)
      ? state.activeSession.code
      : null;

    return {
      // Title ALWAYS equals active library name!
      displayConfig: Object.assign({}, state.displayConfig, {
        title: lib ? lib.name : 'ULTIMATE BINGO PARTY',
        includeCurrentInHistory: (state.displayConfig.includeCurrentInHistory !== false) && !isLabelRevealRestricted(),
        showLabel: state.showLabel !== false,
        waitToShowLabel: Boolean(state.waitToShowLabel)
      }),
      overlayState: state.overlayState ? Object.assign({}, state.overlayState) : null,
      columnLabels: getResolvedColLabels(lib),
      columnFullNames: getResolvedColFullNames(lib),
      columnColors: getResolvedColColors(lib),
      gameCode: activeCode,
      joinUrlFull: activeCode ? buildJoinUrlFull(activeCode) : null,
      joinUrlShort: activeCode ? buildJoinUrlShort() : null,
      showQrLobby: effectiveShowQrLobby(),
      showLabel: state.showLabel !== false,
      waitToShowLabel: Boolean(state.waitToShowLabel),
      autoDrawEnabled: Boolean(state.timedDrawsEnabled),
      autoDrawSeconds: getAutoDrawIntervalSec(),
      autoDrawNextAtMs: (state.autoDrawRunning && !state.isPaused) ? Number(state.autoDrawNextAtMs || 0) : 0,
      isPaused: Boolean(state.isPaused),
      timerRemainingMs: Math.round(getCurrentTimerRemainingMs()),
      autoDrawTimer: buildAutoDrawTimerPayload(),
      pauseState: buildPauseStatePayload(),
      players: Array.isArray(state.lobbyPlayers) ? state.lobbyPlayers : [],
      freeSpace: getEffectiveSessionFreeSpace(lib),
      currentItem: current ? {
        key: currentKey,
        number: current.number,
        label: current.label,
        column: part.columnByKey.get(currentKey) || 1,
        imageDataUrl: resolveAssetUrl(current.imageRef || '')
      } : null,
      allItems: part.sorted.map((it) => {
        const k = Core.getItemKey(it);
        return {
          key: k,
          number: it.number,
          label: it.label,
          column: part.columnByKey.get(k) || 1,
          imageDataUrl: resolveAssetUrl(it.imageRef || '')
        };
      }),
      drawnItems: drawnItems.map((it) => {
        const k = Core.getItemKey(it);
        return { key: k, number: it.number, label: it.label, column: part.columnByKey.get(k) || 1 };
      }),
      totalLibraryCount: items.length
    };
  }

  function getCastReceiverUrl() {
    try {
      return new URL('../cast-receiver/', window.location.href).href;
    } catch (e) {
      return '../cast-receiver/';
    }
  }

  function getEffectiveCastAppId() {
    const userVal = String((state.displayConfig && state.displayConfig.castAppId) || '').trim().toUpperCase();
    if (userVal) return userVal;
    return String(state.defaultCastAppId || '').trim().toUpperCase();
  }

  function buildCastStateSyncPayload() {
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const part = Core.partitionLibraryIntoColumns(items);
    const byKey = new Map();
    items.forEach((it) => byKey.set(Core.getItemKey(it), it));
    const drawnItems = state.drawnKeys.map((k) => byKey.get(k)).filter(Boolean);
    const current = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const activeCode = (state.activeSession && lib && state.activeSession.libraryId === lib.id)
      ? state.activeSession.code
      : null;

    return {
      libraryName: lib ? lib.name : 'ULTIMATE BINGO PARTY',
      hasFreeSpace: getEffectiveSessionFreeSpace(lib),
      columnLabels: getResolvedColLabels(lib),
      columnFullNames: getResolvedColFullNames(lib),
      columnColors: getResolvedColColors(lib),
      // Keep items lean (under Cast 64 KB limit); send currentImageUrl separately for the active call
      items: part.sorted.map((it) => {
        const k = Core.getItemKey(it);
        return {
          key: k,
          number: it.number,
          label: it.label,
          column: part.columnByKey.get(k) || 1
        };
      }),
      drawnKeys: state.drawnKeys.slice(),
      currentImageUrl: current ? resolveAssetUrl(current.imageRef || '') : '',
      gameCode: activeCode,
      joinUrl: activeCode ? buildJoinUrlFull(activeCode) : null,
      joinUrlShort: activeCode ? buildJoinUrlShort() : null,
      showQrLobby: effectiveShowQrLobby(),
      showLabel: state.showLabel !== false,
      waitToShowLabel: Boolean(state.waitToShowLabel),
      autoDrawEnabled: Boolean(state.timedDrawsEnabled),
      autoDrawSeconds: getAutoDrawIntervalSec(),
      autoDrawNextAtMs: (state.autoDrawRunning && !state.isPaused) ? Number(state.autoDrawNextAtMs || 0) : 0,
      isPaused: Boolean(state.isPaused),
      timerRemainingMs: Math.round(getCurrentTimerRemainingMs()),
      autoDrawTimer: buildAutoDrawTimerPayload(),
      pauseState: buildPauseStatePayload(),
      players: Array.isArray(state.lobbyPlayers) ? state.lobbyPlayers : [],
      displaySettings: Object.assign({}, state.displayConfig, {
        includeCurrentInHistory: (state.displayConfig.includeCurrentInHistory !== false) && !isLabelRevealRestricted(),
        showLabel: state.showLabel !== false,
        waitToShowLabel: Boolean(state.waitToShowLabel)
      }),
      overlayState: state.overlayState ? {
        status: state.overlayState.type,
        playerName: state.overlayState.playerName || '',
        seed: state.overlayState.seed,
        linesText: state.overlayState.linesText || '',
        detailText: state.overlayState.detailText || '',
        winningCards: Array.isArray(state.overlayState.winningCards) ? state.overlayState.winningCards : []
      } : null
    };
  }

  function updateCastButtonUi(info) {
    const btn = $('btnCastToTv');
    if (!btn) return;
    if (info && info.connected) {
      btn.className = 'btn btn-success';
      btn.textContent = '📺 Casting: ' + (info.deviceName || 'TV');
    } else if (info && info.status === 'connecting') {
      btn.className = 'btn btn-warn';
      btn.textContent = '📺 Connecting…';
    } else {
      btn.className = 'btn btn-warn';
      btn.textContent = '📺 Cast to TV';
    }
  }

  function configureCastSender() {
    if (!Cast) return;
    const appId = getEffectiveCastAppId();
    Cast.configure(appId, {
      onStateChange: updateCastButtonUi,
      onReadyForSync: () => {
        Cast.sendMessage('STATE_SYNC', buildCastStateSyncPayload());
      },
      onError: (msg) => toast(msg, 'err')
    });
  }

  let autoDrawIntervalId = null;

  function getAutoDrawIntervalSec() {
    const v = parseInt(state.autoDrawSeconds, 10);
    if (!Number.isFinite(v)) return 15;
    return Math.max(5, Math.min(60, v));
  }

  function getCurrentRemainingItemsCount() {
    const lib = getActiveLib();
    const total = lib && Array.isArray(lib.items) ? lib.items.length : 0;
    return Math.max(0, total - state.drawnKeys.length);
  }

  function getCurrentTimerRemainingMs() {
    const intervalMs = getAutoDrawIntervalSec() * 1000;
    if (state.autoDrawRunning && !state.isPaused && state.autoDrawNextAtMs > 0) {
      return Math.max(0, state.autoDrawNextAtMs - Date.now());
    }
    const rem = Number(state.timerRemainingMs);
    if (!Number.isFinite(rem) || rem < 0) return intervalMs;
    return Math.min(intervalMs, rem);
  }

  function buildAutoDrawTimerPayload() {
    const durationSec = getAutoDrawIntervalSec();
    const remainingItems = getCurrentRemainingItemsCount();
    const hasDrawn = state.drawnKeys.length > 0;
    const active = Boolean(
      state.timedDrawsEnabled &&
      hasDrawn &&
      remainingItems > 0 &&
      (state.autoDrawRunning || state.isPaused || state.autoDrawWasRunningBeforeOverlay)
    );
    const remainingMs = getCurrentTimerRemainingMs();
    const paused = Boolean(active && (!state.autoDrawRunning || state.isPaused || state.overlayState));
    return {
      active: active,
      paused: paused,
      durationSec: durationSec,
      remainingSec: Math.ceil(remainingMs / 1000),
      nextAtMs: (active && !paused) ? Number(state.autoDrawNextAtMs || 0) : 0
    };
  }

  function buildPauseStatePayload() {
    return {
      paused: Boolean(state.isPaused),
      showOverlay: Boolean(state.isPaused && state.pauseOverlayVisible)
    };
  }

  function clearAutoDrawTick() {
    if (autoDrawIntervalId !== null) {
      clearInterval(autoDrawIntervalId);
      autoDrawIntervalId = null;
    }
  }

  function stopAutoDrawTimer(opts) {
    const o = opts || {};
    clearAutoDrawTick();
    state.autoDrawRunning = false;
    state.autoDrawNextAtMs = 0;
    if (o.clearPause) {
      state.isPaused = false;
      state.pauseOverlayVisible = false;
      state.autoDrawWasRunningBeforeOverlay = false;
    }
    if (o.resetRemaining) {
      state.timerRemainingMs = getAutoDrawIntervalSec() * 1000;
    }
  }

  function startAutoDrawTimer(opts) {
    const o = opts || {};
    if (!state.timedDrawsEnabled) return;
    if (getCurrentRemainingItemsCount() <= 0) {
      stopAutoDrawTimer({ clearPause: false, resetRemaining: true });
      syncTimedDrawsUi();
      return;
    }
    if (state.overlayState) {
      state.autoDrawWasRunningBeforeOverlay = true;
      syncTimedDrawsUi();
      return;
    }
    clearAutoDrawTick();
    const intervalMs = getAutoDrawIntervalSec() * 1000;
    if (o.resetFull || !Number.isFinite(state.timerRemainingMs) || state.timerRemainingMs <= 0) {
      state.timerRemainingMs = intervalMs;
    } else {
      state.timerRemainingMs = Math.min(intervalMs, state.timerRemainingMs);
    }
    state.autoDrawRunning = true;
    state.isPaused = false;
    state.pauseOverlayVisible = false;
    state.autoDrawNextAtMs = Date.now() + state.timerRemainingMs;

    autoDrawIntervalId = setInterval(() => {
      if (!state.autoDrawRunning || state.isPaused || state.overlayState || !state.timedDrawsEnabled) {
        return;
      }
      const leftMs = Math.max(0, state.autoDrawNextAtMs - Date.now());
      state.timerRemainingMs = leftMs;
      if (leftMs <= 0) {
        if (getCurrentRemainingItemsCount() <= 0) {
          stopAutoDrawTimer({ clearPause: false, resetRemaining: true });
          syncTimedDrawsUi();
          broadcastDisplayState();
          return;
        }
        handleDrawNext({ fromTimer: true });
        return;
      }
      syncTimedDrawsUi();
    }, 200);

    syncTimedDrawsUi();
    if (!o.skipBroadcast) {
      broadcastDisplayState();
    }
  }

  function pauseHostGame() {
    if (state.drawnKeys.length === 0) return;
    if (!state.isPaused) {
      state.timerRemainingMs = getCurrentTimerRemainingMs();
      clearAutoDrawTick();
      state.autoDrawRunning = false;
      state.autoDrawNextAtMs = 0;
      state.isPaused = true;
      state.pauseOverlayVisible = true;
      state.autoDrawWasRunningBeforeOverlay = false;
      syncTimedDrawsUi();
      broadcastDisplayState();
    }
  }

  function resumeHostGame() {
    if (!state.isPaused && state.autoDrawRunning) return;
    state.isPaused = false;
    state.pauseOverlayVisible = false;
    if (state.timedDrawsEnabled && getCurrentRemainingItemsCount() > 0 && !state.overlayState) {
      startAutoDrawTimer({ resetFull: state.timerRemainingMs <= 0 });
    } else {
      syncTimedDrawsUi();
      broadcastDisplayState();
    }
  }

  function dismissPauseOverlay() {
    if (!state.isPaused) return;
    state.pauseOverlayVisible = false;
    syncTimedDrawsUi();
    broadcastDisplayState();
  }

  function syncTimedDrawsUi() {
    const chk = $('chkTimedDraws');
    const cfg = $('timedDrawsConfig');
    const lbl = $('timedDrawsIntervalLabel');
    const rng = $('rngTimedDrawsSeconds');
    const sel = $('selTimedDrawsSeconds');
    const presetsWrap = $('timedDrawsPresets');
    const actionsWrap = $('callerTimerActions');
    const btnPause = $('btnPauseResume');
    const statusEl = $('callerTimerStatus');
    const btnDismissPause = $('btnDismissPauseOverlay');
    const btnDraw = $('btnDrawNext');

    const intervalSec = getAutoDrawIntervalSec();
    const enabled = Boolean(state.timedDrawsEnabled);
    const remaining = getCurrentRemainingItemsCount();
    const drawnCount = state.drawnKeys.length;
    const total = remaining + drawnCount;

    if (chk) chk.checked = enabled;
    if (cfg) cfg.style.display = enabled ? 'block' : 'none';
    if (lbl) {
      lbl.style.display = enabled ? 'inline' : 'none';
      lbl.textContent = intervalSec + 's';
    }
    if (rng && document.activeElement !== rng) rng.value = String(intervalSec);
    if (sel && document.activeElement !== sel) sel.value = String(intervalSec);
    if (presetsWrap) {
      presetsWrap.querySelectorAll('.timed-preset-chip').forEach((chip) => {
        chip.classList.toggle('active', parseInt(chip.dataset.seconds, 10) === intervalSec);
      });
    }

    if (btnDraw) {
      if (state.isPaused) {
        btnDraw.disabled = true;
        btnDraw.textContent = 'Game Paused';
      } else if (remaining === 0 && total > 0) {
        btnDraw.disabled = true;
        btnDraw.textContent = 'All Labels Drawn';
      } else {
        btnDraw.disabled = false;
        btnDraw.textContent = 'Draw Next';
      }
    }

    const showActions = drawnCount > 0 && (enabled || state.isPaused);
    if (actionsWrap) actionsWrap.style.display = showActions ? 'block' : 'none';
    if (btnPause) {
      const showResume = state.isPaused || (enabled && !state.autoDrawRunning);
      btnPause.textContent = (remaining === 0 && !state.isPaused)
        ? 'All Drawn'
        : (showResume ? '▶ Resume' : '⏸ Pause');
      btnPause.disabled = remaining === 0 && !state.isPaused;
      btnPause.className = 'btn btn-sm btn-full ' + (showResume ? 'btn-success' : 'btn-warn');
    }
    if (statusEl) {
      if (showActions) {
        statusEl.style.display = 'block';
        statusEl.classList.toggle('is-paused', Boolean(state.isPaused || (enabled && !state.autoDrawRunning && remaining > 0)));
        if (state.isPaused && !state.pauseOverlayVisible) {
          statusEl.textContent = '⏸ Paused · Board visible to players';
        } else if (state.isPaused) {
          statusEl.textContent = '⏸ Paused';
        } else if (state.autoDrawRunning && enabled) {
          const leftSec = Math.max(0, Math.ceil(getCurrentTimerRemainingMs() / 1000));
          statusEl.textContent = '⏱ Next draw in ' + leftSec + 's';
        } else if (remaining === 0) {
          statusEl.textContent = 'All labels drawn';
        } else {
          statusEl.textContent = '⏸ Timer paused';
        }
      } else {
        statusEl.style.display = 'none';
      }
    }
    if (btnDismissPause) {
      btnDismissPause.style.display = (state.isPaused && state.pauseOverlayVisible) ? 'inline-flex' : 'none';
    }
  }

  function broadcastDisplayState() {
    sync.send('STATE_UPDATE', buildDisplayPayload());
    if (Cast && Cast.isConnected()) {
      Cast.sendMessage('STATE_SYNC', buildCastStateSyncPayload());
    }
  }

  // ==================== PERSISTENCE (MySQL API) ====================
  function scheduleLibrarySave(clearPaperSeeds) {
    const lib = getActiveLib();
    if (!lib) return;
    const revision = ++state.saveRevision;
    $('libSaveIndicator').textContent = 'Saving…';
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(async () => {
      try {
        const res = await Api.request('/libraries/save', {
          method: 'POST',
          body: {
            id: lib.id,
            name: lib.name,
            hasFreeSpace: Boolean(lib.hasFreeSpace),
            columns: lib.columns,
            template: lib.template,
            items: lib.items,
            clearPaperSeeds: Boolean(clearPaperSeeds)
          }
        });
        if (revision !== state.saveRevision) return;
        const idx = state.libraries.findIndex((l) => l.id === lib.id);
        if (idx !== -1 && res.library) {
          const currentLib = state.libraries[idx];
          const currentItems = Array.isArray(currentLib.items) ? currentLib.items : [];
          const savedItems = Array.isArray(res.library.items) ? res.library.items : [];
          savedItems.forEach((savedItem, itemIdx) => {
            if (currentItems[itemIdx]) Object.assign(currentItems[itemIdx], savedItem);
            else currentItems[itemIdx] = savedItem;
          });
          currentItems.length = savedItems.length;
          Object.assign(currentLib, res.library, { items: currentItems });
        }
        $('libSaveIndicator').textContent = 'Saved';
        updatePaperSeedIndicators();
      } catch (err) {
        if (revision !== state.saveRevision) return;
        $('libSaveIndicator').textContent = 'Save failed';
        toast('Could not save library: ' + err.message, 'err');
      }
    }, 350);
  }

  function confirmSeedInvalidationIfNeeded(actionDesc) {
    const lib = getActiveLib();
    if (!lib || !lib.paperSeeds || lib.paperSeeds.length === 0) return true;
    const ok = window.confirm(
      'This library has ' + lib.paperSeeds.length + ' registered paper card seed(s). ' +
      actionDesc + ' will invalidate those previously printed cards and clear their registered seeds.\n\n' +
      'Tip: Cancel and click "Duplicate" if you want to keep your old printed cards valid.\n\nProceed anyway?'
    );
    if (ok) {
      lib.paperSeeds = [];
      lib.paperSeedCount = 0;
    }
    return ok;
  }

  function scheduleDisplaySettingsSave() {
    $('settingsSavePill').textContent = 'Saving…';
    clearTimeout(state.displaySaveTimer);
    state.displaySaveTimer = setTimeout(async () => {
      try {
        const res = await Api.request('/settings/display', {
          method: 'PUT',
          body: state.displayConfig
        });
        if (res.displaySettings) state.displayConfig = Object.assign(state.displayConfig, res.displaySettings);
        $('settingsSavePill').textContent = 'Synced';
      } catch (err) {
        $('settingsSavePill').textContent = 'Error';
        toast('Could not save display settings: ' + err.message, 'err');
      }
    }, 300);
  }

  // ==================== TOPBAR & TABS ====================
  function switchTab(tab, opts) {
    const skipAppHandoff = Boolean(opts && opts.skipAppHandoff);
    if (tab === 'caller' && !skipAppHandoff && isAndroidMobileBrowser() && !stayInWebCaller) {
      const libId = state.activeLibId ? parseInt(state.activeLibId, 10) : 0;
      launchAndroidCallerApp(libId);
      return;
    }
    if (tab === 'catalog' && !isOwnerUser()) {
      tab = 'library';
    }
    state.activeTab = tab;
    saveLocalStudioState();
    document.querySelectorAll('.nav-tab').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === 'panel-' + tab);
    });
    if (tab === 'designer') renderDesignerPreview();
    if (tab === 'caller') {
      renderCallerTab();
      refreshHostSessions(false);
      if (state.activeSession) refreshActiveSessionLedger();
    }
    if (tab === 'settings') loadApiTokens();
    if (tab === 'catalog' && isOwnerUser()) {
      if (!state.activeCatalogPack && state.catalogPacks.length > 0) {
        loadActiveCatalogPack(state.activeCatalogPackId || state.catalogPacks[0].id);
      } else if (state.catalogPacks.length === 0) {
        loadCatalogPacksList(true);
      } else {
        renderCatalogBuilderTab();
      }
    }
  }

  function updateTopbar() {
    const lib = getActiveLib();
    const count = lib ? (lib.items || []).length : 0;
    $('tabLibraryCount').textContent = String(count);
    $('tabDrawnCount').textContent = String(state.drawnKeys.length);
    $('topbarLibName').innerHTML = lib
      ? ('<strong>' + esc(lib.name) + '</strong> (' + count + ')')
      : '<strong>No Library</strong>';
    applyColumnColorsCss(lib);
  }

  function updatePaperSeedIndicators() {
    const lib = getActiveLib();
    const cnt = lib ? (lib.paperSeeds ? lib.paperSeeds.length : 0) : 0;
    const isPro = isProUser();
    const libNote = $('paperSeedsLibNote');
    if (!isPro && cnt === 0) {
      libNote.style.display = 'none';
    } else {
      libNote.style.display = '';
      libNote.textContent = cnt + ' registered paper seed' + (cnt === 1 ? '' : 's');
    }
    $('registeredSeedsBadge').textContent = cnt + ' paper seed' + (cnt === 1 ? '' : 's') + ' registered';
    $('btnClearPaperSeeds').style.display = cnt > 0 ? 'inline-flex' : 'none';
  }

  // ==================== TAB 1: LIBRARY ====================
  function renderLibraryTab() {
    updateTopbar();
    const sel = $('librarySelect');
    sel.innerHTML = '';
    state.libraries.forEach((l) => {
      const opt = document.createElement('option');
      opt.value = String(l.id);
      opt.textContent = l.name + ' (' + (l.items ? l.items.length : 0) + ')';
      if (l.id === state.activeLibId) opt.selected = true;
      sel.appendChild(opt);
    });

    const lib = getActiveLib();
    const hasLib = Boolean(lib);
    const isReadOnly = Boolean(lib && (lib.sourceCatalogPackId != null || lib.sourcePackId != null));
    $('noLibsEmptyState').style.display = hasLib ? 'none' : 'block';
    $('libFreeSpaceWrap').style.display = hasLib ? 'flex' : 'none';
    $('columnsBarCard').style.display = hasLib ? 'block' : 'none';
    $('libraryEditorWrap').style.display = hasLib ? 'grid' : 'none';
    $('btnDupLib').disabled = !hasLib || isReadOnly;
    $('btnDupLib').style.display = isReadOnly ? 'none' : '';
    $('btnRenameLib').disabled = !hasLib || isReadOnly;
    $('btnDeleteLib').disabled = !hasLib;
    if ($('libReadOnlyBadge')) $('libReadOnlyBadge').style.display = isReadOnly ? 'inline-flex' : 'none';
    if ($('btnResetAutoCols')) $('btnResetAutoCols').disabled = isReadOnly;
    if ($('btnImportCsv')) $('btnImportCsv').disabled = isReadOnly;
    if ($('btnClearItems')) $('btnClearItems').disabled = isReadOnly;
    const addForm = $('addItemForm');
    if (addForm) {
      addForm.querySelectorAll('input, select, button').forEach((el) => { el.disabled = isReadOnly; });
    }

    if (!lib) {
      $('libraryStatusBanner').className = 'status-banner info';
      $('libraryStatusText').textContent = 'Create a library or import a starter pack from the Shared Catalog to get started.';
      renderSessionBanners();
      return;
    }
    const itemCount = (lib.items || []).length;
    $('libFreeSpaceToggle').checked = Boolean(lib.hasFreeSpace);
    $('libFreeSpaceToggle').disabled = Boolean(lib.hasFreeSpace) && itemCount < 25;
    renderSessionBanners();

    const items = lib.items || [];
    const part = Core.partitionLibraryIntoColumns(items);
    const val = Core.validateColumnCounts(items, lib.hasFreeSpace);
    const colLabels = getResolvedColLabels(lib);
    const colFull = getResolvedColFullNames(lib);
    const colColors = getResolvedColColors(lib);
    const needed = lib.hasFreeSpace ? 24 : 25;

    const banner = $('libraryStatusBanner');
    banner.className = 'status-banner';
    if (items.length < needed) {
      banner.classList.add('info');
      $('libraryStatusText').textContent = 'Add ' + (needed - items.length) + ' more item(s) to reach the ' + needed + '-item minimum (' + (lib.hasFreeSpace ? 'FREE space on' : '25 labels, no FREE space') + ').';
    } else if (!val.valid) {
      banner.classList.add('warn');
      $('libraryStatusText').textContent = 'Column minimum not met — ensure at least 5 items per column (4 in middle column with FREE space).';
    } else {
      banner.classList.add('ok');
      const withImgs = items.filter((it) => Boolean(it.imageRef)).length;
      $('libraryStatusText').textContent = 'Ready for Bingo! ' + items.length + ' items (' + (withImgs === 0 ? 'text-only gradients' : (withImgs + ' with image URLs')) + ') · ' + (lib.hasFreeSpace ? 'FREE center space ON' : '25 labels (no FREE space)');
    }

    // Populate Add Item column dropdown labels
    const addCol = $('addCol');
    for (let i = 1; i <= 5; i++) {
      addCol.options[i].textContent = 'Col ' + i + ' (' + colLabels[i - 1] + ')';
    }

    // Render 5-column summary pills
    const qBar = $('quintileBar');
    qBar.innerHTML = '';
    part.columnRanges.forEach((r, idx) => {
      const minReq = (lib.hasFreeSpace && r.col === 3) ? 4 : 5;
      const pill = document.createElement('div');
      pill.className = 'quintile-pill' + (r.count < minReq ? ' is-short' : '');

      const rawLbl = (lib.columns && lib.columns.labels && lib.columns.labels[idx]) || '';
      const rawFull = (lib.columns && lib.columns.fullNames && lib.columns.fullNames[idx]) || '';

      pill.innerHTML =
        '<div class="quintile-head">' +
          '<span class="col-badge col-' + r.col + '">' + esc(colLabels[idx]) + '</span>' +
          '<div style="display:flex; align-items:center; gap:6px;">' +
            '<span style="font-size:11px; color:var(--muted);">' + r.count + ' items</span>' +
            '<input class="quintile-color" type="color" value="' + esc(colColors[idx]) + '" title="Column ' + r.col + ' color" />' +
          '</div>' +
        '</div>' +
        '<input class="input col-short-in" type="text" maxlength="20" placeholder="' + Core.DEFAULT_COLUMN_CODES[idx] + '" value="' + esc(rawLbl) + '" title="Short code on cards" />' +
        '<input class="input col-full-in" type="text" maxlength="32" placeholder="Optional full name" value="' + esc(rawFull) + '" title="Full name shown when drawn" />';

      pill.querySelector('.quintile-color').disabled = isReadOnly;
      pill.querySelector('.col-short-in').disabled = isReadOnly;
      pill.querySelector('.col-full-in').disabled = isReadOnly;
      pill.querySelector('.quintile-color').addEventListener('input', (e) => {
        lib.columns.colors[idx] = e.target.value;
        applyColumnColorsCss(lib);
        scheduleLibrarySave(false);
        broadcastDisplayState();
      });
      pill.querySelector('.col-short-in').addEventListener('input', (e) => {
        lib.columns.labels[idx] = e.target.value;
        pill.querySelector('.col-badge').textContent = e.target.value.trim() || Core.DEFAULT_COLUMN_CODES[idx];
        scheduleLibrarySave(false);
        broadcastDisplayState();
      });
      pill.querySelector('.col-full-in').addEventListener('input', (e) => {
        lib.columns.fullNames[idx] = e.target.value;
        scheduleLibrarySave(false);
        broadcastDisplayState();
      });

      qBar.appendChild(pill);
    });

    // Items Table
    $('itemsCountLbl').textContent = String(items.length);
    updatePaperSeedIndicators();
    const q = ($('itemSearchInput').value || '').trim().toLowerCase();
    const filtered = items
      .map((it, origIdx) => ({ it, origIdx }))
      .filter((x) => !q || String(x.it.number).includes(q) || x.it.label.toLowerCase().includes(q));

    const tbody = $('itemsTableBody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">' + (items.length === 0 ? 'No items yet. Add items on the left or import a CSV.' : 'No items match filter.') + '</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    const frag = document.createDocumentFragment();
    filtered.forEach(({ it, origIdx }) => {
      const tr = document.createElement('tr');
      const pinned = Core.getPinnedColumn(it);
      const assignedCol = part.columnByKey.get(Core.getItemKey(it)) || 1;

      const tdNum = document.createElement('td');
      const inNum = document.createElement('input');
      inNum.className = 'input';
      inNum.type = 'number';
      inNum.value = String(it.number);
      inNum.disabled = isReadOnly;
      inNum.addEventListener('change', () => {
        const nv = parseInt(inNum.value, 10);
        if (!Number.isFinite(nv)) { inNum.value = String(it.number); return; }
        if (!confirmSeedInvalidationIfNeeded('Changing an item number')) { inNum.value = String(it.number); return; }
        it.number = nv;
        scheduleLibrarySave(true);
        renderLibraryTab();
      });
      tdNum.appendChild(inNum);

      const tdLbl = document.createElement('td');
      const inLbl = document.createElement('input');
      inLbl.className = 'input';
      inLbl.type = 'text';
      inLbl.maxLength = 200;
      inLbl.value = it.label;
      inLbl.disabled = isReadOnly;
      inLbl.addEventListener('change', () => {
        const nv = inLbl.value.trim();
        if (!nv) { inLbl.value = it.label; return; }
        if (!confirmSeedInvalidationIfNeeded('Renaming a label')) { inLbl.value = it.label; return; }
        it.label = nv;
        scheduleLibrarySave(true);
        renderLibraryTab();
      });
      tdLbl.appendChild(inLbl);

      const tdCol = document.createElement('td');
      const selCol = document.createElement('select');
      selCol.className = 'input';
      selCol.disabled = isReadOnly;
      const optAuto = document.createElement('option');
      optAuto.value = '';
      optAuto.textContent = 'Auto (' + colLabels[assignedCol - 1] + ')';
      selCol.appendChild(optAuto);
      for (let c = 1; c <= 5; c++) {
        const o = document.createElement('option');
        o.value = String(c);
        o.textContent = colLabels[c - 1];
        if (pinned === c) o.selected = true;
        selCol.appendChild(o);
      }
      selCol.addEventListener('change', () => {
        if (!confirmSeedInvalidationIfNeeded('Reassigning a column')) {
          selCol.value = pinned ? String(pinned) : '';
          return;
        }
        it.column = selCol.value ? parseInt(selCol.value, 10) : null;
        scheduleLibrarySave(true);
        renderLibraryTab();
      });
      tdCol.appendChild(selCol);

      const tdImg = document.createElement('td');
      const imgWrap = document.createElement('div');
      imgWrap.style.display = 'flex';
      imgWrap.style.alignItems = 'center';
      imgWrap.style.gap = '6px';
      if (it.imageRef) {
        const th = document.createElement('img');
        th.className = 'mini-thumb';
        th.src = resolveAssetUrl(it.imageRef);
        th.onerror = () => { th.style.opacity = '0.25'; th.title = 'Image failed to load — will fall back to column gradient'; };
        imgWrap.appendChild(th);
      }
      const inUrl = document.createElement('input');
      inUrl.className = 'input';
      inUrl.type = 'text';
      inUrl.placeholder = 'https://… (optional)';
      inUrl.value = it.imageRef || '';
      inUrl.disabled = isReadOnly;
      inUrl.addEventListener('change', () => {
        const valUrl = inUrl.value.trim();
        if (valUrl && !isAllowedImageRef(valUrl)) {
          toast('Image URLs must start with https://', 'err');
          inUrl.value = it.imageRef || '';
          return;
        }
        it.imageRef = valUrl;
        scheduleLibrarySave(false);
        renderLibraryTab();
      });
      imgWrap.appendChild(inUrl);
      tdImg.appendChild(imgWrap);

      const tdAct = document.createElement('td');
      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-sm btn-danger';
      btnDel.textContent = '×';
      btnDel.title = 'Remove item';
      btnDel.disabled = isReadOnly;
      btnDel.style.visibility = isReadOnly ? 'hidden' : 'visible';
      btnDel.addEventListener('click', () => {
        if (!confirmSeedInvalidationIfNeeded('Removing an item')) return;
        lib.items.splice(origIdx, 1);
        scheduleLibrarySave(true);
        renderLibraryTab();
      });
      tdAct.appendChild(btnDel);

      tr.append(tdNum, tdLbl, tdCol, tdImg, tdAct);
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
  }

  // ==================== TAB 2: DESIGNER & PDF ====================
  function renderThemePicker() {
    const lib = getActiveLib();
    const tpl = getEffectiveTemplate(lib);
    const grid = $('themePickerGrid');
    grid.innerHTML = '';
    Themes.getThemes().forEach((th) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-card' + (tpl.themeId === th.id ? ' active' : '');
      const sw = th.previewColors.map((c) => '<span class="theme-swatch" style="background:' + c + '"></span>').join('');
      btn.innerHTML =
        '<div style="display:flex; justify-content:space-between; align-items:center; gap:4px;">' +
          '<strong style="font-size:12px;">' + esc(th.name) + '</strong>' +
        '</div>' +
        '<div style="display:flex; align-items:center; justify-content:space-between;">' +
          '<div class="theme-swatches">' + sw + '</div>' +
          '<span style="font-size:10.5px; color:var(--muted);">' + esc(th.badge) + '</span>' +
        '</div>';
      btn.addEventListener('click', () => {
        const activeLib = getActiveLib();
        if (!activeLib) return;
        activeLib.template = Themes.applyTheme(getEffectiveTemplate(activeLib), th.id);
        syncDesignerControls();
        renderDesignerPreview();
        scheduleLibrarySave(false);
      });
      grid.appendChild(btn);
    });
  }

  function syncDesignerControls() {
    const lib = getActiveLib();
    const t = getEffectiveTemplate(lib);
    renderThemePicker();
    $('tplFreeSpace').checked = lib ? Boolean(lib.hasFreeSpace) : true;
    $('tplFreeText').value = t.freeText || 'FREE';
    $('tplFreeBg').value = t.freeBgColor || '#dbeafe';
    $('tplFreeColor').value = t.freeTextColor || '#1e3a8a';
    $('tplHeaderTitle').value = t.headerTitle || (lib ? lib.name.toUpperCase() : 'BINGO');
    $('tplSubtitle').value = t.headerSubtitle || '';
    $('tplFontFamily').value = t.fontFamily || '"Segoe UI", system-ui, -apple-system, sans-serif';
    $('tplCellMode').value = t.cellContentMode || 'label';
    $('tplBgColor').value = t.cardBgColor || '#ffffff';
    $('tplHeaderColor').value = t.headerColor || '#1e3a8a';
    $('tplColBg').value = t.columnHeaderBg || '#1e3a8a';
    $('tplColText').value = t.columnHeaderText || '#ffffff';
    $('tplCellBg').value = t.cellBgColor || '#ffffff';
    $('tplTextColor').value = t.textColor || '#0f172a';
    $('tplGridBorderColor').value = t.gridBorderColor || '#1e293b';
    $('tplFontScale').value = String(t.fontScale || 1);
    $('valFontScale').textContent = Math.round((t.fontScale || 1) * 100) + '%';
    $('tplPagePreset').value = t.pagePreset || 'letter';
    $('tplOrientation').value = t.orientation || 'portrait';
    $('pdfCardCount').value = String(t.cardCount || 20);
    const cpp = Number(t.cardsPerPage) === 1 ? 1 : 2;
    $('btnPerPage1').classList.toggle('active', cpp === 1);
    $('btnPerPage2').classList.toggle('active', cpp === 2);
    updatePaperSeedIndicators();
    renderPdfFreeSpaceControls(lib);
  }

  async function renderDesignerPreview() {
    const lib = getActiveLib();
    const canvas = $('cardPreviewCanvas');
    if (!lib || !canvas) return;
    const t = getEffectiveTemplate(lib);
    const layout = Renderer.computePageLayout(t);
    const slot0 = (layout.slots && layout.slots[0]) ? layout.slots[0] : { wIn: 7.5, hIn: 5.0 };
    const cpp = Number(t.cardsPerPage) === 1 ? 1 : 2;
    $('layoutSummaryText').textContent = 'Sheet: ' + layout.pageWIn.toFixed(1) + '" × ' + layout.pageHIn.toFixed(1) + '" · Card: ' + slot0.wIn.toFixed(2) + '" × ' + slot0.hIn.toFixed(2) + '" (' + cpp + ' per page)';
    $('previewSeedBadge').textContent = 'Seed #' + state.previewSeed;

    const items = (lib.items || []).map((it) => ({
      number: it.number,
      label: it.label,
      column: it.column,
      imageDataUrl: resolveAssetUrl(it.imageRef || '')
    }));

    const needed = lib.hasFreeSpace ? 24 : 25;
    const val = Core.validateColumnCounts(items, Boolean(lib.hasFreeSpace));
    const maxPreviewW = 680;
    const aspect = slot0.hIn / Math.max(0.1, slot0.wIn);
    canvas.width = maxPreviewW;
    canvas.height = Math.round(maxPreviewW * aspect);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (items.length < needed || !val.valid) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 18px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Add at least ' + needed + ' valid items (min 5 per column) to preview cards.', canvas.width / 2, canvas.height / 2);
      return;
    }

    const card = Core.generateCardFromSeed(items, state.previewSeed, {
      freeSpace: Boolean(lib.hasFreeSpace),
      freeText: t.freeText || 'FREE'
    });
    await Renderer.renderCard(ctx, card, t, 0, 0, canvas.width, canvas.height, { showDesignGuides: false });
  }

  function renderPdfFreeSpaceControls(lib) {
    const chk = $('pdfIncludeFreeSpace');
    const note = $('pdfFreeSpaceNote');
    if (!chk) return;
    const itemCount = lib ? (lib.items || []).length : 0;
    if (itemCount < 25) {
      state.pdfIncludeFreeSpace = true;
      chk.checked = true;
      chk.disabled = true;
      if (note) {
        note.style.display = 'block';
        note.textContent = 'Add at least 25 items to print without a FREE space.';
      }
    } else {
      chk.disabled = false;
      chk.checked = Boolean(state.pdfIncludeFreeSpace);
      if (note) {
        note.style.display = 'none';
        note.textContent = '';
      }
    }
  }

  async function handleGeneratePdf() {
    if (!isProUser()) {
      openProUpgradeModal();
      return;
    }
    const lib = getActiveLib();
    if (!lib) return;
    const items = (lib.items || []).map((it) => ({
      number: it.number,
      label: it.label,
      column: it.column,
      imageDataUrl: resolveAssetUrl(it.imageRef || '')
    }));
    const includeFreeSpace = items.length < 25 ? true : Boolean($('pdfIncludeFreeSpace') ? $('pdfIncludeFreeSpace').checked : state.pdfIncludeFreeSpace);
    const needed = includeFreeSpace ? 24 : 25;
    if (items.length < needed) {
      toast('Library needs at least ' + needed + ' items before generating a PDF.', 'err');
      return;
    }
    const val = Core.validateColumnCounts(items, includeFreeSpace);
    if (!val.valid) {
      toast('Column minimum not met — ensure at least 5 items per column (4 in middle column with FREE space).', 'err');
      return;
    }

    const t = getEffectiveTemplate(lib);
    t.freeSpace = includeFreeSpace;
    const cardCount = Math.max(1, Math.min(500, parseInt($('pdfCardCount').value, 10) || 20));
    t.cardCount = cardCount;
    const freeLabel = includeFreeSpace ? 'With FREE Space' : 'No FREE Space';

    const btn = $('btnGeneratePdf');
    btn.disabled = true;
    $('pdfProgressWrap').style.display = 'block';
    $('pdfProgressFill').style.width = '5%';
    $('pdfProgressText').textContent = 'Generating ' + cardCount + ' unique cards (' + freeLabel + ')…';

    try {
      const cards = Core.generateUniqueCardBatch(items, cardCount, {
        freeSpace: includeFreeSpace,
        freeText: t.freeText || 'FREE'
      });
      const seeds = cards.map((c) => c.seed);

      const res = await PDF.generateCardsPdf(cards, t, (done, total, msg) => {
        const pct = total > 0 ? Math.max(8, Math.round((done / total) * 90)) : 50;
        $('pdfProgressFill').style.width = pct + '%';
        $('pdfProgressText').textContent = msg || ('Rendering page ' + done + ' of ' + total + '…');
      });

      const freeSlug = includeFreeSpace ? 'with-free-space' : 'no-free-space';
      const filename = (lib.slug || 'bingo') + '-' + freeSlug + '-' + cardCount + '-cards.pdf';
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);

      state.lastGeneratedSeeds = seeds;
      $('btnDownloadSeeds').style.display = 'inline-flex';
      $('pdfProgressFill').style.width = '100%';
      $('pdfProgressText').textContent = 'Registering ' + seeds.length + ' paper seeds (' + freeLabel + ')…';

      const regRes = await Api.request('/libraries/paper-seeds/register', {
        method: 'POST',
        body: { libraryId: lib.id, seeds: seeds, batchLabel: filename, hasFreeSpace: includeFreeSpace }
      });
      lib.paperSeeds = regRes.paperSeeds || [];
      lib.paperSeedMeta = regRes.paperSeedMeta || lib.paperSeedMeta || {};
      lib.paperSeedCount = lib.paperSeeds.length;
      updatePaperSeedIndicators();
      $('pdfProgressText').textContent = 'Done! Downloaded ' + filename + ' (' + freeLabel + ') & registered ' + seeds.length + ' paper seeds.';
      toast('Generated ' + cardCount + ' cards (' + freeLabel + ', ' + res.pageCount + ' pages) & registered paper seeds!', 'ok');
    } catch (err) {
      toast('PDF generation failed: ' + err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  // ==================== TAB 3: LIVE CALLER ====================
  function renderCallerTab() {
    updateTopbar();
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const part = Core.partitionLibraryIntoColumns(items);
    const byKey = new Map();
    items.forEach((it) => byKey.set(Core.getItemKey(it), it));

    const drawnItems = state.drawnKeys.map((k) => byKey.get(k)).filter(Boolean);
    const total = items.length;
    const drawnCount = drawnItems.length;
    const remaining = Math.max(0, total - drawnCount);
    const current = drawnCount > 0 ? drawnItems[drawnCount - 1] : null;
    const currentKey = current ? Core.getItemKey(current) : null;

    const effectiveFree = getEffectiveSessionFreeSpace(lib);
    $('callerFreeBadge').textContent = effectiveFree ? 'FREE Space On' : 'No FREE Space';
    const chkCallerFree = $('chkCallerFreeSpace');
    const noteCallerFree = $('callerFreeSpaceNote');
    const activePlayerCount = Array.isArray(state.lobbyPlayers) ? state.lobbyPlayers.length : 0;
    if (chkCallerFree) {
      chkCallerFree.checked = effectiveFree;
      if (total < 25) {
        chkCallerFree.disabled = true;
        if (noteCallerFree) noteCallerFree.textContent = 'Add at least 25 items to play without a FREE space.';
      } else if (drawnCount > 0 || activePlayerCount > 0) {
        chkCallerFree.disabled = true;
        if (noteCallerFree) noteCallerFree.textContent = 'Locked once players join or the round starts.';
      } else {
        chkCallerFree.disabled = false;
        if (noteCallerFree) noteCallerFree.textContent = '';
      }
    }
    renderPdfFreeSpaceControls(lib);
    syncLabelRevealControls();
    $('statDrawn').textContent = String(drawnCount);
    $('statRemaining').textContent = String(remaining);
    $('statTotal').textContent = String(total);
    $('btnDrawNext').disabled = remaining === 0 || state.isPaused;
    $('btnDrawNext').textContent = state.isPaused ? 'Game Paused' : (remaining === 0 && total > 0 ? 'All Labels Drawn' : 'Draw Next');
    $('btnUndoDraw').disabled = drawnCount === 0;
    $('btnDismissOverlay').style.display = state.overlayState ? 'inline-flex' : 'none';
    syncTimedDrawsUi();

    const colLabels = getResolvedColLabels(lib);
    const colFull = getResolvedColFullNames(lib);
    const colColors = getResolvedColColors(lib);

    const previewBox = $('callerPreviewBox');
    const previewImg = $('callerPreviewImg');
    const previewOverlay = $('callerPreviewOverlay');
    const previewEmpty = $('callerPreviewEmpty');
    const previewLabel = $('callerPreviewLabel');

    function applyGradientPreview(colIdx) {
      previewBox.classList.add('text-only-draw');
      previewImg.style.display = 'none';
      const grad = Core.buildColumnGradient(colColors[colIdx]);
      previewBox.style.background = grad.background;
      previewLabel.style.color = grad.textColor;
      previewLabel.style.textShadow = grad.textShadow;
    }

    if (!current) {
      previewBox.classList.remove('text-only-draw');
      previewBox.style.background = '';
      previewEmpty.style.display = 'block';
      previewImg.style.display = 'none';
      previewOverlay.style.display = 'none';
    } else {
      const cNum = part.columnByKey.get(currentKey) || 1;
      const cIdx = cNum - 1;
      previewEmpty.style.display = 'none';
      previewOverlay.style.display = 'flex';
      $('callerPreviewCol').className = 'caller-current-col col-' + cNum;
      $('callerPreviewCol').textContent = colFull[cIdx] || colLabels[cIdx];
      $('callerPreviewNum').textContent = '#' + current.number;
      previewLabel.textContent = current.label;

      if (current.imageRef) {
        previewBox.classList.remove('text-only-draw');
        previewBox.style.background = '';
        previewLabel.style.color = '';
        previewLabel.style.textShadow = '';
        previewImg.onerror = () => applyGradientPreview(cIdx);
        previewImg.src = resolveAssetUrl(current.imageRef);
        previewImg.style.display = 'block';
      } else {
        previewImg.onerror = null;
        applyGradientPreview(cIdx);
      }
    }

    // Flashboard
    const board = $('callerBoardColumns');
    const calledSet = new Set(state.drawnKeys);
    if (items.length === 0) {
      board.innerHTML = '<div class="caller-board-empty">Select a library to populate the 5-column board.</div>';
    } else {
      board.innerHTML = '';
      for (let c = 0; c < 5; c++) {
        const colWrap = document.createElement('div');
        colWrap.className = 'caller-board-col';
        const hdr = document.createElement('div');
        hdr.className = 'caller-board-header col-' + (c + 1);
        hdr.textContent = colLabels[c];
        colWrap.appendChild(hdr);
        (part.columns[c] || []).forEach((it) => {
          const k = Core.getItemKey(it);
          const cell = document.createElement('div');
          cell.className = 'caller-board-cell col-' + (c + 1) + (calledSet.has(k) ? ' called' : '') + (k === currentKey ? ' latest' : '');
          cell.textContent = it.label;
          colWrap.appendChild(cell);
        });
        board.appendChild(colWrap);
      }
    }

    // Drawn History (newest first)
    $('callerHistoryCount').textContent = drawnCount + ' item' + (drawnCount === 1 ? '' : 's');
    const hist = $('callerHistoryList');
    if (drawnCount === 0) {
      hist.innerHTML = '<span class="card-desc">No labels drawn yet.</span>';
    } else {
      hist.innerHTML = '';
      for (let i = drawnCount - 1; i >= 0; i--) {
        const it = drawnItems[i];
        const k = Core.getItemKey(it);
        const cNum = part.columnByKey.get(k) || 1;
        const row = document.createElement('div');
        row.className = 'history-chip' + (i === drawnCount - 1 ? ' latest' : '');
        row.innerHTML =
          '<span style="font-family:ui-monospace,Consolas,monospace; font-size:11px; color:var(--muted); min-width:24px;">#' + (i + 1) + '</span>' +
          '<span class="col-badge col-' + cNum + '">' + esc(colLabels[cNum - 1]) + '</span>' +
          '<span style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + esc(it.label) + '</span>';
        hist.appendChild(row);
      }
    }

    if (state.activeVerifiedSeed !== null) {
      runCardVerification(state.activeVerifiedSeed, true, { triggerOverlay: false });
    }
    renderPhoneCardsPanel();
    renderSessionBanners();
  }

  // ==================== LIVE MYSQL SESSIONS & PHONE CARDS ====================
  const MIN_PAID_PRICE_CENTS = 100; // $1.00 minimum when not free (authorized sellers only)

  function readPricingInputs(enforceMin) {
    let priceCents = 0;
    let belowMin = false;
    if (canSellCards()) {
      const rawPrice = parseFloat($('gameCardPrice').value);
      priceCents = Number.isFinite(rawPrice) ? Math.max(0, Math.min(50000, Math.round(rawPrice * 100))) : 0;
      if (priceCents > 0 && priceCents < MIN_PAID_PRICE_CENTS) {
        belowMin = true;
        if (enforceMin) priceCents = MIN_PAID_PRICE_CENTS;
      }
    }
    const rawMax = parseInt($('gameMaxCardsPerPlayer').value, 10);
    const maxCards = Number.isFinite(rawMax) ? Math.max(1, Math.min(20, rawMax)) : 1;
    return { cardPriceCents: priceCents, maxCardsPerPlayer: maxCards, belowMin: belowMin };
  }

  function updatePricingSummaryHint() {
    const p = readPricingInputs(false);
    const el = $('gamePricingSummaryHint');
    const policyEl = $('settingsPricingPolicyDesc');
    const callerSummaryEl = $('callerPricingSummaryText');

    if (policyEl) {
      policyEl.textContent = "Free games are always free. Authorized card sellers can charge for digital phone cards in $0.25 increments via the site's Stripe gateway (standard Stripe processing applies).";
    }

    if (el) {
      if (!canSellCards()) {
        el.className = 'status-banner ok';
        el.textContent = p.maxCardsPerPlayer === 1
          ? 'Free ($0.00) — each phone receives 1 free digital card. Only authorized card sellers can charge for digital cards.'
          : ('Free ($0.00) — each phone receives ' + p.maxCardsPerPlayer + ' free digital cards. Only authorized card sellers can charge for digital cards.');
      } else if (p.belowMin) {
        el.className = 'status-banner warn';
        el.textContent = 'Minimum paid card price is $1.00 — this will be adjusted to $1.00 (or click Free for $0.00).';
      } else if (p.cardPriceCents === 0) {
        el.className = 'status-banner ok';
        el.textContent = p.maxCardsPerPlayer === 1
          ? 'Free ($0.00) — each phone automatically receives 1 card. No fees.'
          : ('Free ($0.00) — each phone automatically receives ' + p.maxCardsPerPlayer + ' cards. No fees.');
      } else {
        el.className = 'status-banner info';
        el.textContent = 'Paid (' + formatUsdCents(p.cardPriceCents) + ' / card · up to ' + p.maxCardsPerPlayer + ' card' + (p.maxCardsPerPlayer === 1 ? '' : 's') + '/phone) — processed via the site\'s Stripe gateway (standard Stripe processing applies).';
      }
    }

    if (callerSummaryEl) {
      const effectivePrice = !canSellCards()
        ? 0
        : ((state.activeSession && typeof state.activeSession.cardPriceCents === 'number')
            ? state.activeSession.cardPriceCents
            : (p.belowMin ? MIN_PAID_PRICE_CENTS : p.cardPriceCents));
      const effectiveMax = (state.activeSession && state.activeSession.maxCardsPerPlayer)
        ? state.activeSession.maxCardsPerPlayer
        : p.maxCardsPerPlayer;
      if (effectivePrice === 0) {
        callerSummaryEl.textContent = 'Free ($0.00) · ' + effectiveMax + ' card' + (effectiveMax === 1 ? '' : 's') + ' per phone';
      } else {
        callerSummaryEl.textContent = formatUsdCents(effectivePrice) + ' / card · Up to ' + effectiveMax + ' card' + (effectiveMax === 1 ? '' : 's') + ' per phone';
      }
    }
  }

  function getSessionForLibrary(libId) {
    if (!libId) return null;
    return state.hostSessions.find((s) => Number(s.libraryId) === Number(libId)) || null;
  }

  function renderPhoneCardsPanel() {
    updatePricingSummaryHint();
    const lib = getActiveLib();
    const s = (state.activeSession && lib && Number(state.activeSession.libraryId) === Number(lib.id))
      ? state.activeSession
      : null;

    const lockBadge = $('activeGameLockBadge');
    const activeBox = $('gameCodeActiveBox');
    const btnPub = $('btnPublishGameCode');
    const btnNew = $('btnNewGameCode');
    const btnEnd = $('btnEndGameCode');

    if (!s) {
      lockBadge.style.display = 'none';
      activeBox.style.display = 'none';
      btnPub.textContent = '📱 Publish Game Code';
      btnNew.style.display = 'none';
      btnEnd.style.display = 'none';
      return;
    }

    const isStarted = Boolean(s.started || state.drawnKeys.length > 0);
    lockBadge.style.display = 'inline-flex';
    lockBadge.textContent = isStarted ? '🔒 Locked (Started)' : '🟢 Open for Joins';
    lockBadge.style.background = isStarted ? 'rgba(245, 158, 11, 0.16)' : 'rgba(16, 185, 129, 0.14)';
    lockBadge.style.borderColor = isStarted ? 'rgba(245, 158, 11, 0.5)' : 'rgba(16, 185, 129, 0.4)';
    lockBadge.style.color = isStarted ? '#fde68a' : '#a7f3d0';

    btnPub.textContent = '📷 Show / Refresh Code';
    btnNew.style.display = 'inline-flex';
    btnEnd.style.display = 'inline-flex';
    activeBox.style.display = 'block';

    const joinUrl = buildJoinUrlFull(s.code);
    $('activeGameCodeText').textContent = s.code;
    $('activeGameCodeUrl').textContent = joinUrl;
    $('linkOpenPlayerPreview').href = joinUrl;

    const mobileCnt = state.sessionSeedCounts ? state.sessionSeedCounts.mobile : (s.seedCounts ? s.seedCounts.mobile : 0);
    const paperCnt = Math.max(
      state.sessionSeedCounts ? state.sessionSeedCounts.paper : 0,
      (lib && lib.paperSeeds) ? lib.paperSeeds.length : 0
    );
    $('gameCodeLedgerInfo').textContent =
      mobileCnt + ' phone card' + (mobileCnt === 1 ? '' : 's') +
      ' · ' + paperCnt + ' paper card' + (paperCnt === 1 ? '' : 's') +
      ' · ' + (isStarted ? 'New joins locked until New Code / Reset' : 'Accepting new phone players');
  }

  function renderSessionBanners() {
    const lib = getActiveLib();
    const libSess = lib ? getSessionForLibrary(lib.id) : null;

    // Tab 1: Active Live Session Banner for currently selected library
    const libBanner = $('libraryResumeBanner');
    if (libSess) {
      const mCnt = libSess.seedCounts ? libSess.seedCounts.mobile : 0;
      libBanner.style.display = 'flex';
      libBanner.dataset.code = libSess.code;
      libBanner.dataset.libraryId = String(libSess.libraryId);
      $('libraryResumeTitle').textContent = 'Live Session Active — Code ' + libSess.code;
      $('libraryResumeMeta').textContent =
        libSess.drawnCount + ' drawn · ' + mCnt + ' phone card' + (mCnt === 1 ? '' : 's') +
        ' · ' + (libSess.started ? 'In Progress (Joins Locked)' : 'Open for Joins');
    } else {
      libBanner.style.display = 'none';
    }

    // Tab 3: Caller Resume Banner (shown if there is an unattached session for this library OR a session on another library)
    const callerBanner = $('callerResumeBanner');
    const attachedCode = state.activeSession ? state.activeSession.code : null;
    let bannerSess = null;
    let isOtherLib = false;
    if (libSess && libSess.code !== attachedCode) {
      bannerSess = libSess;
    } else if (!libSess && state.hostSessions.length > 0) {
      bannerSess = state.hostSessions[0];
      isOtherLib = true;
    }

    if (bannerSess) {
      const mCnt = bannerSess.seedCounts ? bannerSess.seedCounts.mobile : 0;
      callerBanner.style.display = 'flex';
      callerBanner.dataset.code = bannerSess.code;
      callerBanner.dataset.libraryId = String(bannerSess.libraryId);
      $('callerResumeTitle').textContent = isOtherLib
        ? ('Active Session on "' + bannerSess.libraryName + '" — Code ' + bannerSess.code)
        : ('Resume Live Session — Code ' + bannerSess.code);
      $('callerResumeMeta').textContent =
        bannerSess.drawnCount + ' drawn · ' + mCnt + ' phone card' + (mCnt === 1 ? '' : 's') +
        ' · ' + (bannerSess.started ? 'In Progress' : 'Open for Joins');
      $('btnCallerResumeSession').textContent = isOtherLib ? '▶ Switch & Resume' : '▶ Resume Session';
      const btnSwitchGame = $('btnCallerSwitchActiveGame');
      if (btnSwitchGame) {
        if (isOtherLib && lib) {
          btnSwitchGame.style.display = 'inline-flex';
          btnSwitchGame.textContent = '🔄 Switch Game ' + bannerSess.code + ' to This Library (New Round)';
        } else {
          btnSwitchGame.style.display = 'none';
        }
      }
    } else {
      callerBanner.style.display = 'none';
    }
  }

  async function attachSession(sessionObj, opts) {
    const o = Object.assign({ switchToCaller: false }, opts || {});
    if (!sessionObj) return;
    if (Number(state.activeLibId) !== Number(sessionObj.libraryId)) {
      const exists = state.libraries.some((l) => Number(l.id) === Number(sessionObj.libraryId));
      if (exists) {
        state.activeLibId = Number(sessionObj.libraryId);
      }
    }
    state.activeSession = sessionObj;
    state.sessionHasFreeSpace = typeof sessionObj.hasFreeSpace === 'boolean'
      ? sessionObj.hasFreeSpace
      : getEffectiveSessionFreeSpace(getActiveLib());
    state.drawnKeys = Array.isArray(sessionObj.drawnKeys) ? sessionObj.drawnKeys.slice() : [];
    state.sessionSeedCounts = sessionObj.seedCounts || { paper: 0, mobile: 0, total: 0 };
    saveLocalStudioState();
    renderLibraryTab();
    syncDesignerControls();
    renderCallerTab();
    broadcastDisplayState();
    await refreshActiveSessionLedger();
    if (o.switchToCaller) switchTab('caller');
  }

  async function refreshHostSessions(autoAttachActiveLib) {
    if (!state.user) return;
    try {
      const res = await Api.request('/sessions');
      state.hostSessions = Array.isArray(res.sessions) ? res.sessions : [];
      const lib = getActiveLib();
      const match = lib ? getSessionForLibrary(lib.id) : null;

      if (autoAttachActiveLib && match) {
        await attachSession(match, { switchToCaller: false });
        return;
      }
      if (state.activeSession) {
        const updated = state.hostSessions.find((s) => s.code === state.activeSession.code);
        if (updated) {
          state.activeSession = updated;
          state.sessionSeedCounts = updated.seedCounts || state.sessionSeedCounts;
        } else {
          state.activeSession = null;
          state.sessionIssuedSeeds = {};
          state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
        }
      }
      renderPhoneCardsPanel();
      renderSessionBanners();
    } catch (e) {}
  }

  async function refreshActiveSessionLedger() {
    if (!state.activeSession || !state.user) return;
    const code = state.activeSession.code;
    try {
      const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/ledger');
      if (!state.activeSession || state.activeSession.code !== code) return;
      state.sessionIssuedSeeds = res.issuedSeeds || {};
      state.sessionSeedCounts = res.seedCounts || { paper: 0, mobile: 0, total: 0 };
      state.activeSession.started = Boolean(res.started);
      state.activeSession.drawnCount = Number(res.drawnCount) || state.drawnKeys.length;
      state.activeSession.seedCounts = state.sessionSeedCounts;
      renderPhoneCardsPanel();
      renderSessionBanners();
    } catch (err) {
      if (err && err.status === 404) {
        state.activeSession = null;
        state.sessionIssuedSeeds = {};
        state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
        state.lobbyPlayers = [];
        state.lastLobbyPlayersSig = '';
        state.hostSessions = state.hostSessions.filter((s) => s.code !== code);
        renderPhoneCardsPanel();
        renderSessionBanners();
        broadcastDisplayState();
      }
    }
  }

  let lobbyPollBusy = false;
  const resolvingClaimIds = new Set();
  let autoDismissOverlayTimerId = null;

  function clearAutoDismissOverlayTimer() {
    if (autoDismissOverlayTimerId !== null) {
      clearTimeout(autoDismissOverlayTimerId);
      autoDismissOverlayTimerId = null;
    }
  }

  function dismissOverlayAndResumeTimer() {
    clearAutoDismissOverlayTimer();
    state.overlayState = null;
    const btn = $('btnDismissOverlay');
    if (btn) btn.style.display = 'none';
    if (state.autoDrawWasRunningBeforeOverlay && state.timedDrawsEnabled && !state.isPaused && getCurrentRemainingItemsCount() > 0) {
      state.autoDrawWasRunningBeforeOverlay = false;
      startAutoDrawTimer({ resetFull: false, skipBroadcast: true });
    }
    if (Cast && Cast.isConnected()) {
      Cast.sendMessage('VERIFY_OVERLAY', { status: 'clear' });
    }
    syncTimedDrawsUi();
    broadcastDisplayState();
  }

  async function handleIncomingBingoClaim(code, claim) {
    if (!claim || !claim.id) return;
    const claimId = Number(claim.id);
    if (!claimId || resolvingClaimIds.has(claimId)) return;
    if (!state.activeSession || state.activeSession.code !== code) return;
    const lib = getActiveLib();
    if (!lib) return;

    resolvingClaimIds.add(claimId);
    clearAutoDismissOverlayTimer();

    // Immediately pause Timed Draws while verifying/displaying the claim
    if (state.autoDrawRunning) {
      state.timerRemainingMs = getCurrentTimerRemainingMs();
      state.autoDrawWasRunningBeforeOverlay = true;
      clearAutoDrawTick();
      state.autoDrawRunning = false;
      state.autoDrawNextAtMs = 0;
      syncTimedDrawsUi();
    }

    const playerName = String(claim.displayName || 'Player').trim() || 'Player';
    const items = lib.items || [];
    const drawnSet = new Set(state.drawnKeys);
    const freeSpace = getEffectiveSessionFreeSpace(lib);
    const freeText = (lib.template && lib.template.freeText) || 'FREE';

    const alreadyWonSet = new Set(
      (Array.isArray(claim.wonSeeds) ? claim.wonSeeds : [])
        .map((n) => Number(n))
        .filter((n) => n > 0)
    );
    const rawSeeds = Array.isArray(claim.cardSeeds)
      ? claim.cardSeeds
      : (Array.isArray(claim.seeds) ? claim.seeds : []);
    const allPlayerSeeds = (Array.isArray(claim.allSeeds) && claim.allSeeds.length > 0 ? claim.allSeeds : rawSeeds)
      .map((n) => Number(n))
      .filter((n) => n > 0);
    const seedsToCheck = rawSeeds
      .map((n) => Number(n))
      .filter((n) => n > 0 && !alreadyWonSet.has(n));

    const winningCards = [];
    for (let i = 0; i < seedsToCheck.length; i++) {
      const seed = seedsToCheck[i];
      try {
        const check = Core.verifyCardBingo(items, seed, drawnSet, {
          freeSpace: freeSpace,
          freeText: freeText
        });
        if (check && check.hasBingo) {
          const cardIdx = allPlayerSeeds.indexOf(seed);
          const cardNumber = (cardIdx >= 0 ? cardIdx : winningCards.length) + 1;
          const cardLines = (check.winningLines || []).map((l) => l.name).join(', ');
          winningCards.push({
            seed: seed,
            linesText: cardLines,
            cardNumber: cardNumber
          });
        }
      } catch (e) {
        // ignore single bad seed
      }
    }

    const hasWin = winningCards.length > 0;
    const firstWin = hasWin ? winningCards[0] : null;
    const linesText = hasWin
      ? (winningCards.length === 1
          ? firstWin.linesText
          : winningCards.map((wc) => wc.linesText ? ('Card ' + wc.cardNumber + ': ' + wc.linesText) : ('Card ' + wc.cardNumber)).join(' · '))
      : '';

    const resolveBody = hasWin
      ? {
          claimId: claimId,
          result: 'bingo',
          winningSeed: firstWin.seed,
          winningDetail: linesText,
          winningCards: winningCards,
          supersedeRemaining: false
        }
      : {
          claimId: claimId,
          result: 'no_bingo',
          supersedeRemaining: false
        };

    try {
      await Api.request('/sessions/' + encodeURIComponent(code) + '/claims/resolve', {
        method: 'POST',
        body: resolveBody
      });
    } catch (err) {
      toast('Could not resolve BINGO claim on server: ' + (err && err.message ? err.message : err), 'err');
    }

    if (!state.activeSession || state.activeSession.code !== code) return;

    if (hasWin) {
      const detailText = winningCards.length > 1
        ? linesText
        : (linesText ? ('Card #' + firstWin.seed + ' · ' + linesText) : ('Card #' + firstWin.seed));
      state.overlayState = {
        type: 'bingo',
        status: 'bingo',
        playerName: playerName,
        seed: firstWin.seed,
        linesText: linesText,
        detailText: detailText,
        winningCards: winningCards,
        ts: Date.now()
      };
      const btn = $('btnDismissOverlay');
      if (btn) btn.style.display = 'inline-flex';
      syncTimedDrawsUi();
      broadcastDisplayState();
      if (Cast && Cast.isConnected()) {
        Cast.sendMessage('VERIFY_OVERLAY', {
          status: 'bingo',
          playerName: playerName,
          seed: firstWin.seed,
          linesText: linesText,
          detailText: detailText,
          winningCards: winningCards
        });
      }
      toast('🏆 BINGO! ' + playerName + ' won!', 'ok');
    } else {
      const firstSeed = seedsToCheck.length > 0 ? seedsToCheck[0] : null;
      const notYetDetail = 'Not a valid Bingo yet';
      state.overlayState = {
        type: 'no-bingo',
        status: 'no-bingo',
        playerName: playerName,
        seed: firstSeed,
        linesText: '',
        detailText: notYetDetail,
        winningCards: [],
        ts: Date.now()
      };
      const btn = $('btnDismissOverlay');
      if (btn) btn.style.display = 'inline-flex';
      syncTimedDrawsUi();
      broadcastDisplayState();
      if (Cast && Cast.isConnected()) {
        Cast.sendMessage('VERIFY_OVERLAY', {
          status: 'no-bingo',
          playerName: playerName,
          seed: firstSeed,
          linesText: '',
          detailText: notYetDetail,
          winningCards: []
        });
      }
      toast('Not yet — ' + playerName, 'warn');
      clearAutoDismissOverlayTimer();
      autoDismissOverlayTimerId = setTimeout(() => {
        autoDismissOverlayTimerId = null;
        if (state.overlayState && state.overlayState.type === 'no-bingo' && state.overlayState.playerName === playerName) {
          dismissOverlayAndResumeTimer();
        }
      }, 4500);
    }
  }

  async function refreshActiveSessionPlayers() {
    if (lobbyPollBusy || !state.user || !state.activeSession) return;
    const lib = getActiveLib();
    if (!lib || Number(state.activeSession.libraryId) !== Number(lib.id)) return;
    const code = state.activeSession.code;
    lobbyPollBusy = true;
    try {
      const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/poll');
      if (!state.activeSession || state.activeSession.code !== code) return;
      const list = Array.isArray(res && res.players) ? res.players : [];
      const sig = list.map((p) => String(p.id || p.playerToken || p.displayName || '') + ':' + (p.isHost ? '1' : '0') + ':' + String(p.displayName || '')).join('|');
      if (sig !== state.lastLobbyPlayersSig) {
        state.lobbyPlayers = list;
        state.lastLobbyPlayersSig = sig;
        broadcastDisplayState();
      }
      const pending = Array.isArray(res && res.pendingClaims) ? res.pendingClaims : [];
      if (pending.length > 0 && !(state.overlayState && state.overlayState.type === 'bingo')) {
        const nextClaim = pending.find((c) => c && c.id && !resolvingClaimIds.has(Number(c.id)));
        if (nextClaim) {
          await handleIncomingBingoClaim(code, nextClaim);
        }
      }
    } catch (e) {
      if (e && (e.status === 404 || e.status === 410) && state.activeSession && state.activeSession.code === code) {
        stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
        state.activeSession = null;
        state.hostSessions = state.hostSessions.filter((s) => s.code !== code);
        state.lobbyPlayers = [];
        state.lastLobbyPlayersSig = '';
        state.sessionIssuedSeeds = {};
        state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
        renderPhoneCardsPanel();
        renderSessionBanners();
        syncTimedDrawsUi();
        broadcastDisplayState();
        toast('Game ' + code + ' has ended.', 'info');
      }
      // ignore transient network errors
    } finally {
      lobbyPollBusy = false;
    }
  }

  async function syncSessionProgress() {
    saveLocalStudioState();
    if (!state.activeSession) return;
    const code = state.activeSession.code;
    const keys = state.drawnKeys.slice();
    state.activeSession.drawnKeys = keys;
    state.activeSession.drawnCount = keys.length;
    state.activeSession.started = keys.length > 0;
    renderPhoneCardsPanel();
    renderSessionBanners();
    try {
      await Api.request('/sessions/progress', {
        method: 'POST',
        body: { code: code, drawnKeys: keys }
      });
    } catch (e) {}
  }

  function buildQrPopupHtml(code, joinUrl, libName, svgStr) {
    return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />' +
      '<title>Join Bingo — ' + esc(code) + '</title>' +
      '<style>' +
      '*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;' +
      'background:#0b1020;color:#f8fafc;font-family:"Segoe UI",system-ui,sans-serif;text-align:center;}' +
      '.card{background:#121a2f;border:1px solid #253357;border-radius:20px;padding:24px 26px;max-width:440px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.6);}' +
      '.lib{font-size:15px;color:#93c5fd;font-weight:800;text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px;}' +
      'h1{margin:0 0 14px;font-size:24px;font-weight:900;}' +
      '.qr{background:#fff;padding:16px;border-radius:16px;width:min(300px,82vw);aspect-ratio:1/1;margin:0 auto 14px;}' +
      '.qr svg{width:100%;height:100%;display:block;}' +
      '.code{font-family:ui-monospace,Consolas,monospace;font-size:44px;font-weight:900;letter-spacing:.2em;color:#fbbf24;margin:4px 0;}' +
      '.url{font-family:ui-monospace,Consolas,monospace;font-size:13px;color:#94a3b8;word-break:break-all;}' +
      '</style></head><body><div class="card">' +
      '<div class="lib">' + esc(libName || 'Ultimate Bingo Party') + '</div>' +
      '<h1>Scan to Get Your Bingo Card</h1>' +
      '<div class="qr">' + svgStr + '</div>' +
      '<div class="code">' + esc(code) + '</div>' +
      '<div class="url">' + esc(joinUrl) + '</div>' +
      '</div></body></html>';
  }

  function showQrFallbackModal(code, joinUrl, libName) {
    if (!QR) return;
    $('qrFallbackLibName').textContent = libName || 'Ultimate Bingo Party';
    $('qrFallbackSvgBox').innerHTML = QR.toSvgString(joinUrl, { quietZone: 4 });
    $('qrFallbackCode').textContent = code;
    $('qrFallbackUrl').textContent = joinUrl;
    $('qrFallbackModal').style.display = 'flex';
  }

  function renderQrIntoPopupOrModal(popupWin, code, libName) {
    const joinUrl = buildJoinUrlFull(code);
    const svgStr = QR ? QR.toSvgString(joinUrl, { quietZone: 4 }) : '';
    if (popupWin && !popupWin.closed) {
      try {
        popupWin.document.open();
        popupWin.document.write(buildQrPopupHtml(code, joinUrl, libName, svgStr));
        popupWin.document.close();
        popupWin.focus();
        return;
      } catch (e) {}
    }
    showQrFallbackModal(code, joinUrl, libName);
  }

  function openQrPopupShell() {
    try {
      const w = window.open('', 'BingoStudioJoinQR', 'width=500,height=640');
      if (w && !w.closed) {
        w.document.open();
        w.document.write('<!DOCTYPE html><html><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1020;color:#f8fafc;font-family:system-ui,sans-serif;"><h2>Generating Game Code &amp; QR…</h2></body></html>');
        w.document.close();
        return w;
      }
    } catch (e) {}
    return null;
  }

  async function publishGameCode(opts) {
    const o = Object.assign({ forceNewCode: false, openQrPopup: true }, opts || {});
    const lib = getActiveLib();
    if (!lib) return toast('Select or create a library first.', 'err');
    const items = lib.items || [];
    const sessionFree = getEffectiveSessionFreeSpace(lib);
    const needed = sessionFree ? 24 : 25;
    if (items.length < needed) {
      return toast('Library needs at least ' + needed + ' items before publishing a Game Code.', 'err');
    }
    const val = Core.validateColumnCounts(items, sessionFree);
    if (!val.valid) {
      return toast('Each column needs at least 5 items (4 in middle with FREE space) before publishing.', 'err');
    }

    const prevSession = (state.activeSession && Number(state.activeSession.libraryId) === Number(lib.id))
      ? state.activeSession
      : null;

    if (o.forceNewCode && prevSession) {
      const ok = window.confirm(
        'Generate a brand-new Game Code?\n\n' +
        'This will END session ' + prevSession.code + ', invalidate all phone cards issued under ' + prevSession.code + ', and start a fresh round with 0 draws.'
      );
      if (!ok) return;
    }

    // Open QR popup synchronously inside the click gesture so browsers allow it
    const popupWin = o.openQrPopup ? openQrPopupShell() : null;
    const pricing = readPricingInputs(true);

    $('btnPublishGameCode').disabled = true;
    $('btnNewGameCode').disabled = true;
    try {
      const res = await Api.request('/sessions/publish', {
        method: 'POST',
        body: {
          libraryId: lib.id,
          code: (!o.forceNewCode && prevSession) ? prevSession.code : null,
          oldCode: (o.forceNewCode && prevSession) ? prevSession.code : null,
          forceNewCode: Boolean(o.forceNewCode),
          hasFreeSpace: sessionFree,
          cardPriceCents: pricing.cardPriceCents,
          maxCardsPerPlayer: pricing.maxCardsPerPlayer,
          drawnKeys: o.forceNewCode ? [] : state.drawnKeys,
          started: !o.forceNewCode && state.drawnKeys.length > 0
        }
      });

      const sess = res.session;
      if (o.forceNewCode) {
        state.drawnKeys = [];
        state.overlayState = null;
        clearVerification();
      }
      state.activeSession = sess;
      state.sessionSeedCounts = sess.seedCounts || { paper: 0, mobile: 0, total: 0 };
      // Replace or prepend in hostSessions list
      state.hostSessions = state.hostSessions.filter((x) => {
        if (prevSession && o.forceNewCode && x.code === prevSession.code) return false;
        return x.code !== sess.code;
      });
      state.hostSessions.unshift(sess);
      saveLocalStudioState();
      renderCallerTab();
      broadcastDisplayState();
      refreshActiveSessionLedger();

      if (o.openQrPopup) {
        renderQrIntoPopupOrModal(popupWin, sess.code, lib.name);
      }
      toast((o.forceNewCode ? 'New Game Code ready: ' : 'Published Game Code: ') + sess.code, 'ok');
    } catch (err) {
      if (popupWin && !popupWin.closed) {
        try { popupWin.close(); } catch (e) {}
      }
      toast('Could not publish Game Code: ' + err.message, 'err');
    } finally {
      $('btnPublishGameCode').disabled = false;
      $('btnNewGameCode').disabled = false;
    }
  }

  async function endSessionByCode(code, skipConfirm) {
    if (!code) return;
    if (!skipConfirm && !window.confirm('End live Game Code "' + code + '"? Phone cards issued for this code will no longer verify.')) {
      return;
    }
    try {
      await Api.request('/sessions/end', { method: 'POST', body: { code: code } });
      state.hostSessions = state.hostSessions.filter((s) => s.code !== code);
      if (state.activeSession && state.activeSession.code === code) {
        state.activeSession = null;
        state.sessionIssuedSeeds = {};
        state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
        state.lobbyPlayers = [];
        state.lastLobbyPlayersSig = '';
      }
      renderPhoneCardsPanel();
      renderSessionBanners();
      broadcastDisplayState();
      toast('Ended Game Code ' + code + '.', 'ok');
    } catch (err) {
      toast('Could not end session: ' + err.message, 'err');
    }
  }

  function schedulePricingRepublish() {
    updatePricingSummaryHint();
    if (!state.activeSession) return;
    clearTimeout(state.pricingRepublishTimer);
    state.pricingRepublishTimer = setTimeout(() => {
      publishGameCode({ forceNewCode: false, openQrPopup: false });
    }, 500);
  }

  // Gentle 12s ledger poll while on Live Caller with an active Game Code
  setInterval(() => {
    if (state.user && state.activeTab === 'caller' && state.activeSession) {
      refreshActiveSessionLedger();
    }
  }, 12000);

  // Live 2.5s player roster poll while an active Game Code exists for the current library
  setInterval(() => {
    if (state.user && state.activeSession) {
      refreshActiveSessionPlayers();
    }
  }, 2500);

  function handleDrawNext(opts) {
    const o = opts || {};
    if (!o.fromTimer && state.isPaused) return;
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    if (items.length === 0) {
      stopAutoDrawTimer({ clearPause: false, resetRemaining: true });
      return toast('Add items to your library first!', 'err');
    }
    state.overlayState = null;
    state.autoDrawWasRunningBeforeOverlay = false;
    const next = Core.drawRandomUnselected(items, new Set(state.drawnKeys));
    if (!next) {
      stopAutoDrawTimer({ clearPause: false, resetRemaining: true });
      renderCallerTab();
      broadcastDisplayState();
      return toast('All labels have been drawn!', 'ok');
    }
    state.drawnKeys.push(Core.getItemKey(next));
    const remainingAfter = Math.max(0, items.length - state.drawnKeys.length);
    if (remainingAfter === 0) {
      stopAutoDrawTimer({ clearPause: false, resetRemaining: true });
    } else if (state.timedDrawsEnabled) {
      startAutoDrawTimer({ resetFull: true, skipBroadcast: true });
    }
    renderCallerTab();
    broadcastDisplayState();
    syncSessionProgress();
  }

  function handleUndoDraw() {
    if (state.drawnKeys.length === 0) return;
    state.overlayState = null;
    state.autoDrawWasRunningBeforeOverlay = false;
    state.drawnKeys.pop();
    if (state.drawnKeys.length === 0) {
      stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
    }
    renderCallerTab();
    broadcastDisplayState();
    syncSessionProgress();
  }

  async function handleResetGame(skipConfirm) {
    if (!skipConfirm && state.drawnKeys.length > 0 && !window.confirm('Start a new game and clear all drawn labels?')) {
      return;
    }
    stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
    clearAutoDismissOverlayTimer();
    resolvingClaimIds.clear();
    const lib = getActiveLib();
    const activeSess = (!skipConfirm && state.activeSession && lib && Number(state.activeSession.libraryId) === Number(lib.id))
      ? state.activeSession
      : null;

    if (activeSess && activeSess.code) {
      try {
        const res = await Api.request('/sessions/' + encodeURIComponent(activeSess.code) + '/new-round', {
          method: 'POST',
          body: JSON.stringify({})
        });
        if (res && res.session) {
          state.activeSession = Object.assign({}, state.activeSession, res.session);
          const idx = state.hostSessions.findIndex((s) => s.code === activeSess.code);
          if (idx >= 0) {
            state.hostSessions[idx] = Object.assign({}, state.hostSessions[idx], res.session);
          }
        }
        state.drawnKeys = [];
        state.overlayState = null;
        clearVerification();
        renderCallerTab();
        broadcastDisplayState();
        const roundNum = state.activeSession && state.activeSession.roundNumber ? state.activeSession.roundNumber : null;
        toast(roundNum ? ('Started Round ' + roundNum + ' — player cards cleared.') : 'Started a fresh game.', 'ok');
        return;
      } catch (err) {
        toast('Could not start new round on server: ' + (err.message || err), 'err');
        return;
      }
    }

    state.drawnKeys = [];
    state.overlayState = null;
    clearVerification();
    renderCallerTab();
    broadcastDisplayState();
    syncSessionProgress();
    toast('Started a fresh game.', 'ok');
  }

  function clearVerification() {
    state.activeVerifiedSeed = null;
    $('verifySeedInput').value = '';
    $('verifyVerdict').style.display = 'none';
    $('verifyGridWrap').style.display = 'none';
    if (state.overlayState) {
      dismissOverlayAndResumeTimer();
    }
  }

  function runCardVerification(rawSeed, silent, opts) {
    const o = Object.assign({ triggerOverlay: true }, opts || {});
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const seed = Core.parseSeedInput(rawSeed);
    if (!seed) {
      if (!silent) toast('Enter a valid numeric card seed.', 'err');
      return { ok: false, error: 'Invalid seed.' };
    }
    state.activeVerifiedSeed = seed;

    const paperSet = new Set((lib && lib.paperSeeds) || []);
    const sessionSeedsMap = state.sessionIssuedSeeds || {};
    const regSeeds = new Set(paperSet);
    Object.keys(sessionSeedsMap).forEach((k) => {
      const n = parseInt(k, 10);
      if (n > 0) regSeeds.add(n);
    });
    const hasLedger = regSeeds.size > 0;
    const isRegistered = !hasLedger || regSeeds.has(seed);
    const seedSource = sessionSeedsMap[String(seed)]
      ? (sessionSeedsMap[String(seed)].source === 'mobile' ? 'Phone Card' : 'Paper Card')
      : (paperSet.has(seed) ? 'Paper Card' : null);

    const paperMeta = (lib && lib.paperSeedMeta) || {};
    const seedMetaEntry = paperMeta[String(seed)];
    const verifyFreeSpace = (seedSource === 'Paper Card' && seedMetaEntry && typeof seedMetaEntry.hasFreeSpace === 'boolean')
      ? seedMetaEntry.hasFreeSpace
      : getEffectiveSessionFreeSpace(lib);
    const check = Core.verifyCardBingo(items, seed, new Set(state.drawnKeys), {
      freeSpace: verifyFreeSpace,
      freeText: (lib.template && lib.template.freeText) || 'FREE'
    });
    const card = check.card;
    const validWin = check.hasBingo && isRegistered;

    const verdict = $('verifyVerdict');
    verdict.style.display = 'block';
    verdict.className = 'verify-verdict ' + (validWin ? 'bingo' : 'nobingo');
    const srcTag = seedSource ? (' (' + seedSource + ')') : '';
    if (!isRegistered) {
      $('verdictTitle').textContent = '⚠️ Unregistered Card #' + seed;
      $('verdictDetail').textContent = 'This seed is not in this library\'s registered paper or phone card ledger.';
    } else if (check.hasBingo) {
      $('verdictTitle').textContent = '🎉 BINGO! Card #' + seed + srcTag;
      $('verdictDetail').textContent = 'Winning line(s): ' + check.winningLines.map((l) => l.name).join(', ');
    } else {
      $('verdictTitle').textContent = '❌ No Bingo — Card #' + seed + srcTag;
      $('verdictDetail').textContent = check.matchedCount + ' of 25 spaces matched so far.';
    }

    // Reconstructed 5x5 grid
    const colLabels = getResolvedColLabels(lib);
    const colColors = getResolvedColColors(lib);
    const hdrs = $('verifyColHeaders');
    hdrs.innerHTML = '';
    for (let c = 0; c < 5; c++) {
      const h = document.createElement('div');
      h.className = 'verify-col-head';
      h.style.background = colColors[c];
      h.style.color = Core.getContrastTextColor(colColors[c]);
      h.textContent = colLabels[c];
      hdrs.appendChild(h);
    }
    const grid = $('verifyGrid');
    grid.innerHTML = '';
    const winSet = new Set();
    check.winningLines.forEach((l) => l.indices.forEach((i) => winSet.add(i)));
    const drawnSet = new Set(state.drawnKeys);
    card.cells.forEach((cell, idx) => {
      const d = document.createElement('div');
      const isDrawn = cell.isFree || drawnSet.has(cell.key);
      d.className = 'verify-cell' + (winSet.has(idx) ? ' winning' : (isDrawn ? ' drawn' : ''));
      d.textContent = cell.isFree ? 'FREE' : cell.label;
      grid.appendChild(d);
    });
    $('verifyGridWrap').style.display = 'block';

    if (o.triggerOverlay) {
      clearAutoDismissOverlayTimer();
      if (state.autoDrawRunning) {
        state.timerRemainingMs = getCurrentTimerRemainingMs();
        state.autoDrawWasRunningBeforeOverlay = true;
        clearAutoDrawTick();
        state.autoDrawRunning = false;
        state.autoDrawNextAtMs = 0;
      }
      state.overlayState = {
        type: validWin ? 'bingo' : 'no-bingo',
        seed: seed,
        linesText: validWin ? check.winningLines.map((l) => l.name).join(', ') : '',
        detailText: !isRegistered ? ('Card #' + seed + ' is not registered') : ('Card #' + seed),
        ts: Date.now()
      };
      $('btnDismissOverlay').style.display = 'inline-flex';
      syncTimedDrawsUi();
      broadcastDisplayState();
    }
    return { ok: true, hasBingo: validWin, seed: seed };
  }

  // ==================== SHARED CATALOG MODAL ====================
  async function openCatalogModal() {
    $('catalogModal').style.display = 'flex';
    $('catalogModalDesc').textContent = isOwnerUser()
      ? 'Import any Published or Unpublished (Admin Only) catalog pack into your own playable & printable library. Non-admin users only see published packs.'
      : 'Import any curated pack into your own playable & printable library. Choose whether your copy uses a FREE center space.';
    const grid = $('catalogPacksGrid');
    grid.innerHTML = '<div class="card-desc">Loading Shared Catalog…</div>';
    try {
      const res = await Api.request('/catalog');
      state.catalogPacks = res.packs || [];
      if (state.catalogPacks.length === 0) {
        grid.innerHTML = '<div class="card-desc">No shared catalog packs published yet.' +
          (isOwnerUser() ? ' Open the 📚 Catalogs tab to create packs or seed starter packs!' : '') + '</div>';
        return;
      }
      grid.innerHTML = '';
      state.catalogPacks.forEach((p) => {
        const card = document.createElement('div');
        card.className = 'catalog-card';
        const cols = (p.defaultColumns && p.defaultColumns.labels) || Core.DEFAULT_COLUMN_CODES;
        const colors = (p.defaultColumns && p.defaultColumns.colors) || Core.DEFAULT_COLUMN_COLORS;
        const pills = colors.map((c, i) => '<span class="col-badge" style="background:' + c + '; color:' + Core.getContrastTextColor(c) + ';">' + esc(cols[i] || Core.DEFAULT_COLUMN_CODES[i]) + '</span>').join(' ');
        const tier = p.accessTier || (p.isPublished ? 'published' : 'draft');
        const tiersOn = proTiersEnabled();
        const isLockedPro = tiersOn && tier === 'pro' && p.canImport === false;
        let tierBadge = '';
        if (tier === 'draft' || !p.isPublished) {
          tierBadge = ' <span class="catalog-badge-draft">Unpublished (Admin)</span>';
        } else if (tiersOn && tier === 'pro') {
          tierBadge = isLockedPro
            ? ' <span class="catalog-badge-pro">🔒 Pro</span>'
            : ' <span class="catalog-badge-pro-unlocked">🔓 Pro</span>';
        }
        card.innerHTML =
          '<div>' +
            '<div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;">' +
              '<strong style="font-size:15px;">' + esc(p.name) + '</strong>' + tierBadge +
            '</div>' +
            '<div class="card-desc" style="margin-top:4px;">' + esc(p.description || '') + '</div>' +
            '<div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:8px;">' + pills + '</div>' +
          '</div>' +
          '<div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:6px;">' +
            '<span class="card-desc" style="margin:0;">' + p.itemCount + ' items</span>' +
            '<button class="btn btn-sm ' + (isLockedPro ? '' : 'btn-primary ') + 'btn-open-import" type="button"' + (isLockedPro ? ' disabled title="Upgrade to Pro to import this pack"' : '') + '>' + (isLockedPro ? '🔒 Pro Only' : 'Import…') + '</button>' +
          '</div>';
        if (!isLockedPro) {
          card.querySelector('.btn-open-import').addEventListener('click', () => openImportPackModal(p));
        }
        grid.appendChild(card);
      });
    } catch (err) {
      grid.innerHTML = '<div class="alert-error">' + esc(err.message) + '</div>';
    }
  }

  async function openImportPackModal(packSummary) {
    $('importPackId').value = String(packSummary.id);
    const isDraft = packSummary.isPublished === false;
    $('importPackTitle').textContent = 'Import "' + packSummary.name + '"' + (isDraft ? ' (Unpublished)' : '');
    $('importPackName').value = packSummary.name;
    const thSel = $('importPackTheme');
    thSel.innerHTML = '';
    Themes.getThemes().forEach((th) => {
      const o = document.createElement('option');
      o.value = th.id;
      o.textContent = th.name;
      thSel.appendChild(o);
    });
    $('importPackPreview').textContent = 'Loading item preview…';
    $('importPackModal').style.display = 'flex';
    try {
      const res = await Api.request('/catalog/' + packSummary.id);
      const items = (res.pack && res.pack.items) || [];
      $('importPackPreview').textContent = items.slice(0, 20).map((it) => '#' + it.number + ' ' + it.label).join(' · ') + (items.length > 20 ? (' … (+' + (items.length - 20) + ' more)') : '');
    } catch (e) {
      $('importPackPreview').textContent = packSummary.itemCount + ' items ready to import.';
    }
  }

  // ==================== TAB 5: OWNER-ONLY CATALOG BUILDER ====================
  function getCatalogColLabels(pack) {
    return Core.resolveColumnShortCodes(pack && pack.defaultColumns ? pack.defaultColumns.labels : null);
  }

  function getCatalogColColors(pack) {
    return Core.resolveColumnColors(pack && pack.defaultColumns ? pack.defaultColumns.colors : null);
  }

  function updateCatalogSummaryInList(pack) {
    if (!pack) return;
    const summary = {
      id: pack.id,
      slug: pack.slug,
      name: pack.name,
      description: pack.description || '',
      defaultColumns: pack.defaultColumns,
      isPublished: Boolean(pack.isPublished),
      itemCount: (pack.items || []).length,
      importCount: Number(pack.importCount) || 0,
      updatedAt: pack.updatedAt || ''
    };
    const idx = state.catalogPacks.findIndex((p) => Number(p.id) === Number(pack.id));
    if (idx !== -1) state.catalogPacks[idx] = summary;
    else state.catalogPacks.unshift(summary);
    if ($('tabCatalogCount')) $('tabCatalogCount').textContent = String(state.catalogPacks.length);
  }

  async function loadCatalogPacksList(autoSelect) {
    if (!isOwnerUser() || !$('catalogSelect')) return;
    try {
      const res = await Api.request('/catalog');
      state.catalogPacks = Array.isArray(res.packs) ? res.packs : [];
      if ($('tabCatalogCount')) $('tabCatalogCount').textContent = String(state.catalogPacks.length);
      if (state.catalogPacks.length === 0) {
        state.activeCatalogPackId = null;
        state.activeCatalogPack = null;
        renderCatalogBuilderTab();
        return;
      }
      const exists = state.activeCatalogPackId && state.catalogPacks.some((p) => Number(p.id) === Number(state.activeCatalogPackId));
      if (!exists && autoSelect) {
        await loadActiveCatalogPack(state.catalogPacks[0].id);
      } else if (exists && (!state.activeCatalogPack || Number(state.activeCatalogPack.id) !== Number(state.activeCatalogPackId))) {
        await loadActiveCatalogPack(state.activeCatalogPackId);
      } else {
        renderCatalogBuilderTab();
      }
    } catch (err) {
      toast('Could not load catalog packs: ' + err.message, 'err');
    }
  }

  async function loadActiveCatalogPack(packId) {
    if (!isOwnerUser() || !packId) {
      state.activeCatalogPackId = null;
      state.activeCatalogPack = null;
      renderCatalogBuilderTab();
      return;
    }
    try {
      const res = await Api.request('/catalog/' + packId);
      if (res.pack) {
        if (!res.pack.defaultColumns) {
          res.pack.defaultColumns = {
            labels: ['', '', '', '', ''],
            fullNames: ['', '', '', '', ''],
            colors: Core.DEFAULT_COLUMN_COLORS.slice()
          };
        }
        state.activeCatalogPackId = res.pack.id;
        state.activeCatalogPack = res.pack;
        updateCatalogSummaryInList(res.pack);
      }
      renderCatalogBuilderTab();
    } catch (err) {
      toast('Could not open catalog pack: ' + err.message, 'err');
    }
  }

  async function saveCatalogPackNow(pack) {
    if (!pack || !isOwnerUser()) return;
    clearTimeout(state.catalogSaveTimer);
    state.catalogSaveTimer = null;
    $('catalogSaveIndicator').textContent = 'Saving…';
    try {
      const res = await Api.request('/catalog/save', {
        method: 'POST',
        body: {
          id: pack.id,
          name: (pack.name || '').trim() || 'Untitled Pack',
          description: pack.description || '',
          isPublished: Boolean(pack.isPublished),
          defaultColumns: pack.defaultColumns,
          items: pack.items || []
        }
      });
      if (res.pack && state.activeCatalogPack && Number(state.activeCatalogPack.id) === Number(pack.id)) {
        // Preserve in-memory _csvImageHint across saves so subsequent batch uploads can strictly match exact CSV filenames
        const hintByKey = new Map();
        (pack.items || []).forEach((it) => {
          if (it._csvImageHint) hintByKey.set(Core.getItemKey(it), it._csvImageHint);
        });
        (res.pack.items || []).forEach((it) => {
          const h = hintByKey.get(Core.getItemKey(it));
          if (h) it._csvImageHint = h;
        });
        state.activeCatalogPack = res.pack;
        updateCatalogSummaryInList(res.pack);
      }
      $('catalogSaveIndicator').textContent = 'Saved';
      renderCatalogSelectDropdown();
      updateCatalogStatusBanner();
    } catch (err) {
      $('catalogSaveIndicator').textContent = 'Save failed';
      toast('Could not save catalog pack: ' + err.message, 'err');
    }
  }

  function scheduleCatalogSave() {
    const pack = state.activeCatalogPack;
    if (!pack || !isOwnerUser()) return;
    $('catalogSaveIndicator').textContent = 'Saving…';
    clearTimeout(state.catalogSaveTimer);
    state.catalogSaveTimer = setTimeout(() => {
      state.catalogSaveTimer = null;
      saveCatalogPackNow(pack);
    }, 350);
  }

  async function flushPendingCatalogSave() {
    if (state.catalogSaveTimer && state.activeCatalogPack) {
      await saveCatalogPackNow(state.activeCatalogPack);
    }
  }

  function renderCatalogSelectDropdown() {
    const sel = $('catalogSelect');
    if (!sel) return;
    sel.innerHTML = '';
    state.catalogPacks.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = String(p.id);
      opt.textContent = (p.isPublished ? '🌐 ' : '📝 [Draft] ') + p.name + ' (' + p.itemCount + ')';
      if (Number(p.id) === Number(state.activeCatalogPackId)) opt.selected = true;
      sel.appendChild(opt);
    });
    if ($('tabCatalogCount')) $('tabCatalogCount').textContent = String(state.catalogPacks.length);
  }

  function updateCatalogStatusBanner() {
    const pack = state.activeCatalogPack;
    const banner = $('catalogStatusBanner');
    const txt = $('catalogStatusText');
    if (!pack) {
      banner.className = 'status-banner info';
      txt.textContent = 'Create a curated catalog pack here, then import it into Libraries to choose FREE space, card themes, and print PDFs.';
      return;
    }
    const items = pack.items || [];
    const val = Core.validateColumnCounts(items, true);
    const withImgs = items.filter((it) => Boolean(it.imageRef)).length;
    const imports = Number(pack.importCount) || 0;
    const importStr = imports + ' user import' + (imports === 1 ? '' : 's');

    banner.className = 'status-banner';
    if (items.length < 24) {
      banner.classList.add('info');
      txt.textContent = 'Unpublished Draft (Admin Only) — add ' + (24 - items.length) + ' more item(s) to publish for all users. Admins can still import drafts to their own Libraries anytime. (' + withImgs + ' with images · ' + importStr + ')';
    } else if (!val.valid) {
      banner.classList.add('warn');
      txt.textContent = 'Column balance warning — ensure at least 5 items per column (4 in middle column) so imported libraries play cleanly. (' + items.length + ' items · ' + importStr + ')';
    } else if (pack.isPublished) {
      banner.classList.add('ok');
      txt.textContent = 'Published in Shared Catalog! ' + items.length + ' items (' + (withImgs === 0 ? 'text-only gradients' : (withImgs + ' with curated/HTTPS images')) + ') · ' + importStr + '. Users pick FREE space & card theme on import.';
    } else {
      banner.classList.add('warn');
      txt.textContent = 'Unpublished (Admin Only) — ' + items.length + ' items ready (' + (withImgs === 0 ? 'text-only gradients' : (withImgs + ' with images')) + '). Admins can import this pack to their own Libraries now, or check "Published" to share with all users.';
    }
  }

  function renderCatalogBuilderTab() {
    if (!isOwnerUser()) return;
    renderCatalogSelectDropdown();

    const pack = state.activeCatalogPack;
    const hasPack = Boolean(pack);
    $('noCatalogPacksEmptyState').style.display = hasPack ? 'none' : 'block';
    $('catalogMetaRow').style.display = hasPack ? 'grid' : 'none';
    $('catColumnsBarCard').style.display = hasPack ? 'block' : 'none';
    $('catalogEditorWrap').style.display = hasPack ? 'grid' : 'none';
    $('btnImportActivePack').disabled = !hasPack;
    $('btnDeleteCatalogPack').disabled = !hasPack;

    updateCatalogStatusBanner();
    if (!pack) return;

    if (document.activeElement !== $('catPackName')) $('catPackName').value = pack.name || '';
    if (document.activeElement !== $('catPackDesc')) $('catPackDesc').value = pack.description || '';
    $('catPackPublished').checked = Boolean(pack.isPublished);
    $('catPackSlugNote').textContent = 'Media folder: assets/curated/' + (pack.slug || 'curated') + '/ · Blueprint only (no paper seeds or card theme until imported).';

    const items = pack.items || [];
    const part = Core.partitionLibraryIntoColumns(items);
    const colLabels = getCatalogColLabels(pack);
    const colColors = getCatalogColColors(pack);

    // Populate Add Catalog Item column dropdown labels
    const addCol = $('catAddCol');
    for (let i = 1; i <= 5; i++) {
      addCol.options[i].textContent = 'Col ' + i + ' (' + colLabels[i - 1] + ')';
    }

    // Render 5-column summary pills (using inline colors so active Library CSS vars stay untouched!)
    const qBar = $('catQuintileBar');
    qBar.innerHTML = '';
    part.columnRanges.forEach((r, idx) => {
      const minReq = r.col === 3 ? 4 : 5;
      const pill = document.createElement('div');
      pill.className = 'quintile-pill' + (r.count < minReq ? ' is-short' : '');

      const rawLbl = (pack.defaultColumns && pack.defaultColumns.labels && pack.defaultColumns.labels[idx]) || '';
      const rawFull = (pack.defaultColumns && pack.defaultColumns.fullNames && pack.defaultColumns.fullNames[idx]) || '';
      const badgeBg = colColors[idx];
      const badgeFg = Core.getContrastTextColor(badgeBg);

      pill.innerHTML =
        '<div class="quintile-head">' +
          '<span class="col-badge" style="background:' + esc(badgeBg) + '; color:' + esc(badgeFg) + ';">' + esc(colLabels[idx]) + '</span>' +
          '<div style="display:flex; align-items:center; gap:6px;">' +
            '<span style="font-size:11px; color:var(--muted);">' + r.count + ' items</span>' +
            '<input class="quintile-color" type="color" value="' + esc(badgeBg) + '" title="Column ' + r.col + ' color" />' +
          '</div>' +
        '</div>' +
        '<input class="input col-short-in" type="text" maxlength="20" placeholder="' + Core.DEFAULT_COLUMN_CODES[idx] + '" value="' + esc(rawLbl) + '" title="Short code on cards" />' +
        '<input class="input col-full-in" type="text" maxlength="32" placeholder="Optional full name" value="' + esc(rawFull) + '" title="Full name shown when drawn" />';

      pill.querySelector('.quintile-color').disabled = isReadOnly;
      pill.querySelector('.col-short-in').disabled = isReadOnly;
      pill.querySelector('.col-full-in').disabled = isReadOnly;
      pill.querySelector('.quintile-color').addEventListener('input', (e) => {
        pack.defaultColumns.colors[idx] = e.target.value;
        const b = pill.querySelector('.col-badge');
        b.style.background = e.target.value;
        b.style.color = Core.getContrastTextColor(e.target.value);
        scheduleCatalogSave();
      });
      pill.querySelector('.col-short-in').addEventListener('input', (e) => {
        pack.defaultColumns.labels[idx] = e.target.value;
        pill.querySelector('.col-badge').textContent = e.target.value.trim() || Core.DEFAULT_COLUMN_CODES[idx];
        scheduleCatalogSave();
      });
      pill.querySelector('.col-full-in').addEventListener('input', (e) => {
        pack.defaultColumns.fullNames[idx] = e.target.value;
        scheduleCatalogSave();
      });

      qBar.appendChild(pill);
    });

    // Catalog Items Table
    $('catItemsCountLbl').textContent = String(items.length);
    const q = ($('catItemSearchInput').value || '').trim().toLowerCase();
    const filtered = items
      .map((it, origIdx) => ({ it, origIdx }))
      .filter((x) => !q || String(x.it.number).includes(q) || x.it.label.toLowerCase().includes(q));

    const tbody = $('catItemsTableBody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">' + (items.length === 0 ? 'No catalog items yet. Add items on the left, import a CSV, or batch-upload curated images.' : 'No items match filter.') + '</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    const frag = document.createDocumentFragment();
    filtered.forEach(({ it, origIdx }) => {
      const tr = document.createElement('tr');
      const pinned = Core.getPinnedColumn(it);
      const assignedCol = part.columnByKey.get(Core.getItemKey(it)) || 1;

      const tdNum = document.createElement('td');
      const inNum = document.createElement('input');
      inNum.className = 'input';
      inNum.type = 'number';
      inNum.value = String(it.number);
      inNum.disabled = isReadOnly;
      inNum.addEventListener('change', () => {
        const nv = parseInt(inNum.value, 10);
        if (!Number.isFinite(nv)) { inNum.value = String(it.number); return; }
        it.number = nv;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      tdNum.appendChild(inNum);

      const tdLbl = document.createElement('td');
      const inLbl = document.createElement('input');
      inLbl.className = 'input';
      inLbl.type = 'text';
      inLbl.maxLength = 200;
      inLbl.value = it.label;
      inLbl.disabled = isReadOnly;
      inLbl.addEventListener('change', () => {
        const nv = inLbl.value.trim();
        if (!nv) { inLbl.value = it.label; return; }
        it.label = nv;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      tdLbl.appendChild(inLbl);

      const tdCol = document.createElement('td');
      const selCol = document.createElement('select');
      selCol.className = 'input';
      selCol.disabled = isReadOnly;
      const optAuto = document.createElement('option');
      optAuto.value = '';
      optAuto.textContent = 'Auto (' + colLabels[assignedCol - 1] + ')';
      selCol.appendChild(optAuto);
      for (let c = 1; c <= 5; c++) {
        const o = document.createElement('option');
        o.value = String(c);
        o.textContent = colLabels[c - 1];
        if (pinned === c) o.selected = true;
        selCol.appendChild(o);
      }
      selCol.addEventListener('change', () => {
        it.column = selCol.value ? parseInt(selCol.value, 10) : null;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      tdCol.appendChild(selCol);

      const tdImg = document.createElement('td');
      const imgWrap = document.createElement('div');
      imgWrap.style.display = 'flex';
      imgWrap.style.alignItems = 'center';
      imgWrap.style.gap = '6px';
      if (it.imageRef) {
        const th = document.createElement('img');
        th.className = 'mini-thumb';
        th.src = resolveAssetUrl(it.imageRef);
        th.onerror = () => { th.style.opacity = '0.25'; th.title = 'Image failed to load — will fall back to column gradient'; };
        imgWrap.appendChild(th);
      }
      const inUrl = document.createElement('input');
      inUrl.className = 'input';
      inUrl.type = 'text';
      inUrl.placeholder = 'Upload or https://…';
      inUrl.value = it.imageRef || '';
      inUrl.addEventListener('change', () => {
        const valUrl = inUrl.value.trim();
        if (valUrl && !isAllowedImageRef(valUrl)) {
          toast('Image URL must be a curated upload or start with https://', 'err');
          inUrl.value = it.imageRef || '';
          return;
        }
        it.imageRef = valUrl;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      imgWrap.appendChild(inUrl);

      const btnRowUp = document.createElement('button');
      btnRowUp.type = 'button';
      btnRowUp.className = 'btn btn-sm btn-warn';
      btnRowUp.textContent = '📤';
      btnRowUp.title = 'Upload curated image for this catalog item';
      btnRowUp.addEventListener('click', () => {
        state.pendingCatRowUploadIdx = origIdx;
        $('catRowImgInput').click();
      });
      imgWrap.appendChild(btnRowUp);
      tdImg.appendChild(imgWrap);

      const tdAct = document.createElement('td');
      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-sm btn-danger';
      btnDel.textContent = '×';
      btnDel.title = 'Remove catalog item';
      btnDel.addEventListener('click', () => {
        pack.items.splice(origIdx, 1);
        if (pack.isPublished && pack.items.length < 24) {
          pack.isPublished = false;
          toast('Switched pack to Draft because it now has fewer than 24 items.', 'err');
        }
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      tdAct.appendChild(btnDel);

      tr.append(tdNum, tdLbl, tdCol, tdImg, tdAct);
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
  }

  // ==================== TAB 4: SETTINGS ====================
  function syncDisplaySettingsUI() {
    const d = state.displayConfig;
    $('dispTheme').value = d.theme || 'dark';
    $('dispImageFit').value = d.imageFit || 'cover';
    const bfs = Math.max(0.5, Math.min(2.0, Number(d.boardFontScale) || 1.0));
    $('dispBoardFontScale').value = String(bfs);
    $('valDispBoardFontScale').textContent = Math.round(bfs * 100) + '%';
    $('dispShowNum').checked = d.showNumberOnOverlay !== false;
    $('dispIncludeCurrent').checked = d.includeCurrentInHistory !== false;
    syncLabelRevealControls();
    $('dispEnableBingoFlash').checked = d.enableBingoFlash !== false;
    $('dispBingoMsg').value = d.bingoMessage || 'BINGO';
    $('dispFlashSpeed').value = String(d.bingoFlashSpeed || 0.65);
    $('dispBingoColor').value = d.bingoColor || '#fbbf24';
    $('dispNoBingoMsg').value = d.noBingoMessage || 'No Bingo';
    $('dispNoBingoColor').value = d.noBingoColor || '#f87171';
    const pCents = Number(d.cardPriceCents) || 0;
    const clampedPrice = (pCents > 0 && pCents < MIN_PAID_PRICE_CENTS) ? MIN_PAID_PRICE_CENTS : pCents;
    $('gameCardPrice').value = (clampedPrice / 100).toFixed(2);
    $('gameMaxCardsPerPlayer').value = String(Math.max(1, Math.min(20, Number(d.maxCardsPerPlayer) || 1)));
    $('dispCastAppId').value = d.castAppId || state.defaultCastAppId || '';
    $('dispCastReceiverUrl').value = getCastReceiverUrl();
    updatePricingSummaryHint();
  }

  async function loadApiTokens() {
    const box = $('apiTokensList');
    try {
      const res = await Api.request('/auth/tokens');
      const list = res.tokens || [];
      if (list.length === 0) {
        box.innerHTML = '<div class="card-desc">No active Android API tokens. Sign in from the Android Caller app to register a device.</div>';
        return;
      }
      box.innerHTML = '';
      list.forEach((t) => {
        const row = document.createElement('div');
        row.className = 'toolbar';
        row.style.padding = '8px 10px';
        row.style.borderRadius = '9px';
        row.style.background = 'var(--bg)';
        row.style.border = '1px solid var(--border)';
        row.innerHTML =
          '<div><strong>' + esc(t.deviceName) + '</strong><div class="card-desc">Last used: ' + esc(t.lastUsedAt || 'Never') + '</div></div>' +
          '<button class="btn btn-sm btn-danger" type="button">Revoke</button>';
        row.querySelector('button').addEventListener('click', async () => {
          try {
            await Api.request('/auth/token-revoke', { method: 'POST', body: { tokenId: t.id } });
            toast('Revoked ' + t.deviceName, 'ok');
            loadApiTokens();
          } catch (err) {
            toast(err.message, 'err');
          }
        });
        box.appendChild(row);
      });
    } catch (e) {}
  }

  // ==================== AUTH & BOOT ====================
  async function enterStudio() {
    document.body.classList.remove('auth-locked');
    $('authGate').style.display = 'none';
    $('studioShell').style.display = 'block';
    $('userPill').textContent = state.user.username;
    const adminBtn = $('btnOpenAdminPortal');
    if (adminBtn) adminBtn.style.display = isAdminUser() ? 'inline-flex' : 'none';
    const setupBanner = $('studio2faSetupBanner');
    if (setupBanner) setupBanner.style.display = (state.user && state.user.requires2faSetup) ? 'flex' : 'none';
    if (window.BingoBranding && window.BingoBranding.ready) {
      window.BingoBranding.ready.then(renderCompanionAppLinks).catch(() => {});
    } else {
      renderCompanionAppLinks();
    }
    if (state.user.displaySettings) {
      state.displayConfig = Object.assign(state.displayConfig, state.user.displaySettings);
    }
    syncPlanUi();
    syncDisplaySettingsUI();
    configureCastSender();

    const res = await Api.request('/libraries');
    state.libraries = res.libraries || [];

    // Restore last active library (or deep-link ?libraryId=), local draws, and active tab across page refreshes
    const savedLocal = readLocalStudioState();
    const urlLibExists = initialUrlLibraryId > 0 && state.libraries.some((l) => l.id === initialUrlLibraryId);
    const savedLibExists = savedLocal.activeLibId && state.libraries.some((l) => l.id === Number(savedLocal.activeLibId));
    state.activeLibId = urlLibExists
      ? initialUrlLibraryId
      : (savedLibExists
        ? Number(savedLocal.activeLibId)
        : (state.libraries.length > 0 ? state.libraries[0].id : null));

    const savedDraws = (state.activeLibId && savedLocal.drawsByLib && Array.isArray(savedLocal.drawsByLib[String(state.activeLibId)]))
      ? savedLocal.drawsByLib[String(state.activeLibId)].slice()
      : [];
    state.drawnKeys = savedDraws;
    state.activeSession = null;
    state.sessionIssuedSeeds = {};
    state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };

    renderLibraryTab();
    syncDesignerControls();
    renderCallerTab();
    broadcastDisplayState();

    // Load Owner-only Catalog Builder packs list in background
    if (isOwnerUser()) {
      await loadCatalogPacksList(true);
    } else {
      state.catalogPacks = [];
      state.activeCatalogPackId = null;
      state.activeCatalogPack = null;
    }

    // Load active MySQL game sessions and auto-resume if this library has a live session
    await refreshHostSessions(true);
    const allowedTabs = ['library', 'designer', 'caller', 'settings'];
    if (initialUrlTab === 'caller') {
      switchTab('caller', { skipAppHandoff: true });
    } else if (savedLocal.activeTab && allowedTabs.includes(savedLocal.activeTab)) {
      switchTab(savedLocal.activeTab, { skipAppHandoff: true });
    } else {
      switchTab('library', { skipAppHandoff: true });
    }
  }

  async function boot() {
    try {
      const me = await Api.request('/auth/me');
      Api.setCsrfToken(me.csrfToken || null);
      state.defaultCastAppId = me.defaultCastAppId || '';
      state.studioAdConfig = me.studioAdConfig || { adsenseClient: '', adsenseSlot: '' };
      if (me.authenticated && me.user) {
        state.user = me.user;
        await enterStudio();
      } else {
        document.body.classList.add('auth-locked');
        $('studioShell').style.display = 'none';
        $('authGate').style.display = 'flex';
      }
    } catch (err) {
      $('authError').style.display = 'block';
      $('authError').textContent = err.message;
    }
  }

  // ==================== EVENT WIRING ====================
  function showAuthErr(msg) {
    $('authError').style.display = msg ? 'block' : 'none';
    $('authError').textContent = msg || '';
    if (msg && $('authSuccess')) $('authSuccess').style.display = 'none';
  }
  function showAuthSuccess(msg) {
    if (!$('authSuccess')) return;
    $('authSuccess').style.display = msg ? 'block' : 'none';
    $('authSuccess').textContent = msg || '';
    if (msg) $('authError').style.display = 'none';
  }

  // Handle ?resetToken=... and ?verifyEmailToken=... on boot
  const resetTokenParam = (urlParams.get('resetToken') || '').trim();
  const verifyEmailTokenParam = (urlParams.get('verifyEmailToken') || '').trim();

  function cleanAuthQueryParams() {
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('resetToken');
      u.searchParams.delete('verifyEmailToken');
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}
  }

  if (resetTokenParam && $('studioResetPwCard')) {
    $('authModeTabs').style.display = 'none';
    $('loginForm').style.display = 'none';
    $('registerForm').style.display = 'none';
    $('studio2faVerifyForm').style.display = 'none';
    $('studioResetPwCard').style.display = 'block';
  }

  if (verifyEmailTokenParam) {
    Api.request('/auth/verify-email', { method: 'POST', body: { token: verifyEmailTokenParam } })
      .then(() => {
        showAuthSuccess('Email address confirmed! You can now sign in.');
        cleanAuthQueryParams();
      })
      .catch((err) => {
        showAuthErr(err.message || 'Could not verify email address.');
      });
  }

  if ($('btnToggleResetPwNew')) {
    $('btnToggleResetPwNew').addEventListener('click', () => {
      const inp = $('resetPwNew');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }
  if ($('btnToggleResetPwConfirm')) {
    $('btnToggleResetPwConfirm').addEventListener('click', () => {
      const inp = $('resetPwConfirm');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }
  if ($('btnStudioResetPwCancel')) {
    $('btnStudioResetPwCancel').addEventListener('click', () => {
      $('studioResetPwCard').style.display = 'none';
      $('authModeTabs').style.display = 'flex';
      $('loginForm').style.display = 'flex';
      cleanAuthQueryParams();
      showAuthErr('');
    });
  }
  if ($('studioResetPwForm')) {
    $('studioResetPwForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthErr('');
      const pw1 = $('resetPwNew').value;
      const pw2 = $('resetPwConfirm').value;
      if (pw1.length < 8) return showAuthErr('New password must be at least 8 characters.');
      if (pw1 !== pw2) return showAuthErr('Passwords do not match.');
      $('btnStudioResetPwSubmit').disabled = true;
      try {
        await Api.request('/auth/reset-password', {
          method: 'POST',
          body: { token: resetTokenParam, newPassword: pw1 }
        });
        $('resetPwNew').value = '';
        $('resetPwConfirm').value = '';
        $('studioResetPwCard').style.display = 'none';
        $('authModeTabs').style.display = 'flex';
        $('loginForm').style.display = 'flex';
        cleanAuthQueryParams();
        showAuthSuccess('Password updated! Please sign in with your new password.');
        toast('Password reset successfully!', 'ok');
      } catch (err) {
        showAuthErr(err.message);
      } finally {
        $('btnStudioResetPwSubmit').disabled = false;
      }
    });
  }

  $('tabAuthLogin').addEventListener('click', () => {
    $('tabAuthLogin').classList.add('active');
    $('tabAuthRegister').classList.remove('active');
    $('loginForm').style.display = 'flex';
    $('registerForm').style.display = 'none';
    showAuthErr('');
  });
  $('tabAuthRegister').addEventListener('click', () => {
    $('tabAuthRegister').classList.add('active');
    $('tabAuthLogin').classList.remove('active');
    $('registerForm').style.display = 'flex';
    $('loginForm').style.display = 'none';
    showAuthErr('');
  });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthErr('');
    $('btnLogin').disabled = true;
    try {
      const res = await Api.request('/auth/login', {
        method: 'POST',
        body: { login: $('loginId').value.trim(), password: $('loginPw').value }
      });
      $('loginPw').value = '';
      if (res.requires2fa && res.challengeToken) {
        state.pending2faChallengeToken = res.challengeToken;
        $('authModeTabs').style.display = 'none';
        $('loginForm').style.display = 'none';
        $('registerForm').style.display = 'none';
        $('studio2faVerifyForm').style.display = 'flex';
        $('studio2faCodeInput').value = '';
        setTimeout(() => $('studio2faCodeInput').focus(), 50);
        return;
      }
      state.user = res.user;
      await enterStudio();
    } catch (err) {
      showAuthErr(err.message);
    } finally {
      $('btnLogin').disabled = false;
    }
  });

  $('studio2faVerifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthErr('');
    const code = $('studio2faCodeInput').value.trim();
    if (!state.pending2faChallengeToken || !code) {
      return showAuthErr('Enter your 6-digit authentication code or recovery code.');
    }
    $('btnStudio2faVerify').disabled = true;
    try {
      const res = await Api.request('/auth/2fa/verify', {
        method: 'POST',
        body: { challengeToken: state.pending2faChallengeToken, code: code }
      });
      state.pending2faChallengeToken = null;
      state.user = res.user;
      $('studio2faCodeInput').value = '';
      $('studio2faVerifyForm').style.display = 'none';
      $('authModeTabs').style.display = 'flex';
      $('loginForm').style.display = 'flex';
      if (res.usedRecoveryCode) toast('Signed in with a one-time recovery code.', 'ok');
      await enterStudio();
    } catch (err) {
      showAuthErr(err.message);
    } finally {
      $('btnStudio2faVerify').disabled = false;
    }
  });

  $('btnStudio2faBack').addEventListener('click', () => {
    state.pending2faChallengeToken = null;
    $('studio2faCodeInput').value = '';
    $('studio2faVerifyForm').style.display = 'none';
    $('authModeTabs').style.display = 'flex';
    $('loginForm').style.display = 'flex';
    showAuthErr('');
  });

  $('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthErr('');
    if ($('regPw').value !== $('regPw2').value) return showAuthErr('Passwords do not match.');
    $('btnRegister').disabled = true;
    try {
      const res = await Api.request('/auth/register', {
        method: 'POST',
        body: { email: $('regEmail').value.trim(), username: $('regUser').value.trim(), password: $('regPw').value }
      });
      $('regPw').value = '';
      $('regPw2').value = '';
      if (res.requiresEmailVerification) {
        $('registerForm').style.display = 'none';
        $('loginForm').style.display = 'flex';
        $('tabAuthLogin').classList.add('active');
        $('tabAuthRegister').classList.remove('active');
        showAuthSuccess('Account created! Check your email (' + (res.email || 'inbox') + ') to confirm your address before signing in.');
        return;
      }
      state.user = res.user;
      toast('Account created! Welcome to Ultimate Bingo Party.', 'ok');
      await enterStudio();
    } catch (err) {
      showAuthErr(err.message);
    } finally {
      $('btnRegister').disabled = false;
    }
  });

  $('btnSignOut').addEventListener('click', async () => {
    try { await Api.request('/auth/logout', { method: 'POST' }); } catch (e) {}
    state.user = null;
    state.libraries = [];
    state.activeLibId = null;
    state.catalogPacks = [];
    state.activeCatalogPackId = null;
    state.activeCatalogPack = null;
    state.drawnKeys = [];
    state.hostSessions = [];
    state.activeSession = null;
    state.sessionIssuedSeeds = {};
    state.lobbyPlayers = [];
    state.lastLobbyPlayersSig = '';
    const adminBtn = $('btnOpenAdminPortal');
    if (adminBtn) adminBtn.style.display = 'none';
    $('studioAdBanner').style.display = 'none';
    $('studioAdSlot').innerHTML = '';
    state.adSlotMounted = false;
    await boot();
  });

  const _btnOpenAdminPortal = $('btnOpenAdminPortal');
  if (_btnOpenAdminPortal) {
    _btnOpenAdminPortal.addEventListener('click', () => {
      window.location.href = '../admin/';
    });
  }

  document.querySelectorAll('.nav-tab[data-tab]').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
  });

  $('librarySelect').addEventListener('change', async (e) => {
    state.activeLibId = parseInt(e.target.value, 10) || null;
    stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
    state.overlayState = null;
    state.activeSession = null;
    state.sessionIssuedSeeds = {};
    state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
    state.lobbyPlayers = [];
    state.lastLobbyPlayersSig = '';
    clearVerification();

    const savedLocal = readLocalStudioState();
    const libSess = getSessionForLibrary(state.activeLibId);
    if (libSess) {
      await attachSession(libSess, { switchToCaller: false });
      return;
    }
    state.drawnKeys = (state.activeLibId && savedLocal.drawsByLib && Array.isArray(savedLocal.drawsByLib[String(state.activeLibId)]))
      ? savedLocal.drawsByLib[String(state.activeLibId)].slice()
      : [];
    const nextLib = getActiveLib();
    state.sessionHasFreeSpace = nextLib ? Boolean(nextLib.hasFreeSpace) : true;
    state.pdfIncludeFreeSpace = nextLib ? Boolean(nextLib.hasFreeSpace) : true;
    saveLocalStudioState();
    renderLibraryTab();
    syncDesignerControls();
    renderCallerTab();
    broadcastDisplayState();
  });

  async function createBlankLibrary() {
    const name = window.prompt('New Library Name:', 'My Custom Bingo');
    if (!name || !name.trim()) return;
    try {
      const res = await Api.request('/libraries/save', {
        method: 'POST',
        body: {
          name: name.trim(),
          hasFreeSpace: true,
          columns: { labels: ['', '', '', '', ''], fullNames: ['', '', '', '', ''], colors: Core.DEFAULT_COLUMN_COLORS.slice() },
          template: Themes.applyTheme(Renderer.getDefaultTemplate(), 'classic-hall'),
          items: []
        }
      });
      state.libraries.unshift(res.library);
      state.activeLibId = res.library.id;
      state.drawnKeys = [];
      renderLibraryTab();
      syncDesignerControls();
      renderCallerTab();
      toast('Created library "' + res.library.name + '"', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  $('btnNewLib').addEventListener('click', createBlankLibrary);
  $('btnEmptyNewLib').addEventListener('click', createBlankLibrary);

  $('btnDupLib').addEventListener('click', async () => {
    const lib = getActiveLib();
    if (!lib) return;
    const name = window.prompt('Duplicate library as:', lib.name + ' (Copy)');
    if (!name || !name.trim()) return;
    try {
      const res = await Api.request('/libraries/duplicate', {
        method: 'POST',
        body: { libraryId: lib.id, name: name.trim() }
      });
      state.libraries.unshift(res.library);
      state.activeLibId = res.library.id;
      state.drawnKeys = [];
      renderLibraryTab();
      syncDesignerControls();
      toast('Duplicated into "' + res.library.name + '"' + (isProUser() ? ' (0 paper seeds)' : '') + '.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnRenameLib').addEventListener('click', () => {
    const lib = getActiveLib();
    if (!lib) return;
    const name = window.prompt('Rename library:', lib.name);
    if (!name || !name.trim() || name.trim() === lib.name) return;
    lib.name = name.trim();
    renderLibraryTab();
    broadcastDisplayState();
    scheduleLibrarySave(false);
  });

  $('btnDeleteLib').addEventListener('click', async () => {
    const lib = getActiveLib();
    if (!lib) return;
    if (!window.confirm('Permanently delete "' + lib.name + '" and its registered paper seeds?')) return;
    try {
      await Api.request('/libraries/delete', { method: 'POST', body: { libraryId: lib.id } });
      state.libraries = state.libraries.filter((l) => l.id !== lib.id);
      state.activeLibId = state.libraries.length > 0 ? state.libraries[0].id : null;
      state.drawnKeys = [];
      renderLibraryTab();
      syncDesignerControls();
      renderCallerTab();
      toast('Deleted library "' + lib.name + '"', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnBrowseCatalog').addEventListener('click', openCatalogModal);
  $('btnEmptyCatalog').addEventListener('click', openCatalogModal);
  $('btnCloseCatalogModal').addEventListener('click', () => { $('catalogModal').style.display = 'none'; });
  $('btnCloseImportModal').addEventListener('click', () => { $('importPackModal').style.display = 'none'; });
  $('btnCancelImportModal').addEventListener('click', () => { $('importPackModal').style.display = 'none'; });

  $('importPackForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btnConfirmImportPack');
    btn.disabled = true;
    try {
      const res = await Api.request('/catalog/import', {
        method: 'POST',
        body: {
          packId: parseInt($('importPackId').value, 10),
          name: $('importPackName').value.trim(),
          hasFreeSpace: true,
          themeId: $('importPackTheme').value
        }
      });
      state.libraries.unshift(res.library);
      state.activeLibId = res.library.id;
      state.drawnKeys = [];
      $('importPackModal').style.display = 'none';
      $('catalogModal').style.display = 'none';
      renderLibraryTab();
      syncDesignerControls();
      renderCallerTab();
      switchTab('library');
      if (isOwnerUser()) loadCatalogPacksList(false);
      toast('Imported "' + res.library.name + '" to My Libraries!', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // Live URL thumbnail preview on Tab 1 Add Item
  function updateAddImgPreview() {
    const url = $('addImageUrl').value.trim();
    const wrap = $('addImgPreviewWrap');
    if (!url) { wrap.style.display = 'none'; return; }
    wrap.style.display = 'flex';
    if (!isAllowedImageRef(url)) {
      $('addImgPreview').style.display = 'none';
      $('addImgPreviewStatus').textContent = 'Must start with https://';
      return;
    }
    $('addImgPreviewStatus').textContent = 'Loading preview…';
    const img = $('addImgPreview');
    img.style.display = 'block';
    img.onload = () => { $('addImgPreviewStatus').textContent = '✓ Image loaded'; };
    img.onerror = () => { $('addImgPreviewStatus').textContent = '⚠ Image could not load (will fall back to gradient)'; };
    img.src = resolveAssetUrl(url);
  }
  $('addImageUrl').addEventListener('input', updateAddImgPreview);

  function parseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; }
          else { inQuotes = false; }
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') { inQuotes = true; }
        else if (ch === ',') { out.push(cur.trim()); cur = ''; }
        else { cur += ch; }
      }
    }
    out.push(cur.trim());
    return out;
  }

  /**
   * Strict filename matcher (Owner curated uploads in Catalog Builder):
   * Links an uploaded/server image ONLY when its filename strictly matches
   * the item's CSV image filename (case-insensitive exact leaf match).
   * No fuzzy number or substring guessing.
   */
  function matchCuratedImagesToItems(items, mediaEntries) {
    const byExact = new Map();
    (mediaEntries || []).forEach((u) => {
      const orig = String(u.originalName || '').replace(/^.*[\\/]/, '').toLowerCase();
      const fname = String(u.filename || '').replace(/^.*[\\/]/, '').toLowerCase();
      if (orig) byExact.set(orig, u.imageRef);
      if (fname) byExact.set(fname, u.imageRef);
    });

    let matched = 0;
    (items || []).forEach((it) => {
      const hint = it._csvImageHint ? String(it._csvImageHint).replace(/^.*[\\/]/, '').toLowerCase() : '';
      if (!hint) return;
      const hit = byExact.get(hint);
      if (hit) {
        it.imageRef = hit;
        matched++;
      }
    });
    return matched;
  }

  async function uploadCuratedFilesForFolder(folderName, filesList, onProgress) {
    const folder = folderName || 'curated';
    const allUploaded = [];
    const arr = Array.from(filesList || []);
    const maxChunkFiles = 6;
    const maxChunkBytes = 4 * 1024 * 1024; // stay safely under shared PHP post_max_size
    let idx = 0;
    while (idx < arr.length) {
      const batch = [];
      let bytes = 0;
      while (idx < arr.length && batch.length < maxChunkFiles) {
        const f = arr[idx];
        if (batch.length > 0 && (bytes + f.size) > maxChunkBytes) break;
        batch.push(f);
        bytes += f.size;
        idx++;
      }
      const fd = new FormData();
      fd.append('folder', folder);
      batch.forEach((f) => fd.append('files[]', f));
      const res = await Api.uploadFormData('/curated/upload', fd);
      if (Array.isArray(res.uploaded)) {
        allUploaded.push.apply(allUploaded, res.uploaded);
      }
      if (typeof onProgress === 'function') {
        onProgress(allUploaded.length, arr.length);
      }
    }
    return allUploaded;
  }

  // ==================== CATALOG BUILDER MOVED TO ADMIN PORTAL ====================
  // Note: Studio keeps only the Shared Catalog import modal; pack editing lives in ../admin/.
  const _catSel = $('catalogSelect');
  if (_catSel) {
  _catSel.addEventListener('change', async (e) => {
    await flushPendingCatalogSave();
    const id = parseInt(e.target.value, 10) || null;
    if (id) await loadActiveCatalogPack(id);
  });

  async function createBlankCatalogPack() {
    if (!isOwnerUser()) return;
    const name = window.prompt('New Catalog Pack Name:', 'New Curated Theme');
    if (!name || !name.trim()) return;
    try {
      const res = await Api.request('/catalog/save', {
        method: 'POST',
        body: {
          name: name.trim(),
          description: '',
          isPublished: false,
          defaultColumns: { labels: ['', '', '', '', ''], fullNames: ['', '', '', '', ''], colors: Core.DEFAULT_COLUMN_COLORS.slice() },
          items: []
        }
      });
      if (res.pack) {
        state.activeCatalogPackId = res.pack.id;
        state.activeCatalogPack = res.pack;
        updateCatalogSummaryInList(res.pack);
        renderCatalogBuilderTab();
        toast('Created Draft catalog pack "' + res.pack.name + '"', 'ok');
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  $('btnNewCatalogPack').addEventListener('click', createBlankCatalogPack);
  $('btnEmptyNewPack').addEventListener('click', createBlankCatalogPack);

  async function handleSeedStarterPacks() {
    if (!isOwnerUser()) return;
    const btn = $('btnSeedStarterPacks');
    btn.disabled = true;
    try {
      const res = await Api.request('/catalog/seed-starters', { method: 'POST', body: {} });
      const created = res.created || [];
      await loadCatalogPacksList(true);
      toast(created.length > 0 ? ('Seeded ' + created.length + ' starter pack(s)!') : 'All starter packs already exist.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }
  $('btnSeedStarterPacks').addEventListener('click', handleSeedStarterPacks);
  $('btnEmptySeedStarters').addEventListener('click', handleSeedStarterPacks);

  $('btnImportActivePack').addEventListener('click', async () => {
    await flushPendingCatalogSave();
    const pack = state.activeCatalogPack;
    if (!pack) return;
    openImportPackModal({
      id: pack.id,
      name: pack.name,
      isPublished: Boolean(pack.isPublished),
      itemCount: (pack.items || []).length
    });
  });

  $('btnDeleteCatalogPack').addEventListener('click', async () => {
    const pack = state.activeCatalogPack;
    if (!pack || !isOwnerUser()) return;
    if (!window.confirm('Delete catalog pack "' + pack.name + '"? Existing user libraries imported from it will NOT be affected.')) return;
    try {
      await Api.request('/catalog/delete', { method: 'POST', body: { packId: pack.id } });
      state.catalogPacks = state.catalogPacks.filter((p) => Number(p.id) !== Number(pack.id));
      state.activeCatalogPack = null;
      state.activeCatalogPackId = state.catalogPacks.length > 0 ? state.catalogPacks[0].id : null;
      if (state.activeCatalogPackId) {
        await loadActiveCatalogPack(state.activeCatalogPackId);
      } else {
        renderCatalogBuilderTab();
      }
      toast('Deleted catalog pack "' + pack.name + '"', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('catPackName').addEventListener('input', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    pack.name = $('catPackName').value;
    scheduleCatalogSave();
  });
  $('catPackDesc').addEventListener('input', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    pack.description = $('catPackDesc').value;
    scheduleCatalogSave();
  });
  $('catPackPublished').addEventListener('change', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    const wantPub = $('catPackPublished').checked;
    if (wantPub && (pack.items || []).length < 24) {
      $('catPackPublished').checked = false;
      pack.isPublished = false;
      toast('Add at least 24 items before publishing this catalog pack.', 'err');
      return;
    }
    pack.isPublished = wantPub;
    updateCatalogStatusBanner();
    scheduleCatalogSave();
  });

  function updateCatAddImgPreview() {
    const url = $('catAddImageUrl').value.trim();
    const wrap = $('catAddImgPreviewWrap');
    if (!url) { wrap.style.display = 'none'; return; }
    wrap.style.display = 'flex';
    if (!isAllowedImageRef(url)) {
      $('catAddImgPreview').style.display = 'none';
      $('catAddImgPreviewStatus').textContent = 'Upload an image or paste https://…';
      return;
    }
    $('catAddImgPreviewStatus').textContent = 'Loading preview…';
    const img = $('catAddImgPreview');
    img.style.display = 'block';
    img.onload = () => { $('catAddImgPreviewStatus').textContent = '✓ Image loaded'; };
    img.onerror = () => { $('catAddImgPreviewStatus').textContent = '⚠ Image could not load (will fall back to gradient)'; };
    img.src = resolveAssetUrl(url);
  }
  $('catAddImageUrl').addEventListener('input', updateCatAddImgPreview);

  $('btnCatUploadSingleImg').addEventListener('click', () => $('catSingleImgInput').click());
  $('catSingleImgInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const pack = state.activeCatalogPack;
    if (!file || !pack) return;
    const btn = $('btnCatUploadSingleImg');
    btn.disabled = true;
    btn.textContent = 'Uploading…';
    try {
      const up = await uploadCuratedFilesForFolder(pack.slug, [file]);
      if (up[0]) {
        $('catAddImageUrl').value = up[0].imageRef;
        updateCatAddImgPreview();
        toast('Uploaded ' + up[0].filename, 'ok');
      }
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '📤 Upload';
    }
  });

  $('catRowImgInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const idx = state.pendingCatRowUploadIdx;
    state.pendingCatRowUploadIdx = null;
    const pack = state.activeCatalogPack;
    if (!file || !pack || idx === null || !pack.items[idx]) return;
    try {
      toast('Uploading ' + file.name + '…');
      const up = await uploadCuratedFilesForFolder(pack.slug, [file]);
      if (up[0]) {
        pack.items[idx].imageRef = up[0].imageRef;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
        toast('Attached ' + up[0].filename + ' to "' + pack.items[idx].label + '"', 'ok');
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnCatBatchUpload').addEventListener('click', () => $('catBatchImgInput').click());
  $('catBatchImgInput').addEventListener('change', async (e) => {
    // Snapshot FileList into an array BEFORE clearing e.target.value (FileList is live!)
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const pack = state.activeCatalogPack;
    if (files.length === 0 || !pack) return;
    const btn = $('btnCatBatchUpload');
    btn.disabled = true;
    btn.textContent = 'Uploading 0 / ' + files.length + '…';
    try {
      const uploaded = await uploadCuratedFilesForFolder(pack.slug, files, (done, total) => {
        btn.textContent = 'Uploading ' + done + ' / ' + total + '…';
      });

      let matched = 0;
      let created = 0;
      if ((pack.items || []).length === 0) {
        uploaded.forEach((u, i) => {
          const base = u.originalName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
          const numMatch = base.match(/(\d+)/);
          const num = numMatch ? parseInt(numMatch[1], 10) : (i + 1);
          pack.items.push({ number: num, label: base || ('Item ' + (i + 1)), column: null, imageRef: u.imageRef });
          created++;
        });
      } else {
        matched = matchCuratedImagesToItems(pack.items, uploaded);
      }

      scheduleCatalogSave();
      renderCatalogBuilderTab();
      toast(created > 0
        ? ('Uploaded ' + uploaded.length + ' image(s) & created ' + created + ' items!')
        : ('Uploaded ' + uploaded.length + ' image(s) & matched ' + matched + ' of ' + pack.items.length + ' item(s)!'), 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '📤 Batch Upload Images';
    }
  });

  $('btnCatMatchUploaded').addEventListener('click', async () => {
    const pack = state.activeCatalogPack;
    if (!pack || (pack.items || []).length === 0) return toast('Add or import items first, then match uploaded images.', 'err');
    const btn = $('btnCatMatchUploaded');
    btn.disabled = true;
    btn.textContent = 'Matching…';
    try {
      let res = await Api.request('/curated/list?folder=' + encodeURIComponent(pack.slug || ''));
      let imgs = res.images || [];
      if (imgs.length === 0) {
        res = await Api.request('/curated/list');
        imgs = res.images || [];
      }
      if (imgs.length === 0) {
        toast('No curated images found on the server yet. Use Batch Upload Images first.', 'err');
        return;
      }
      const matched = matchCuratedImagesToItems(pack.items, imgs);
      scheduleCatalogSave();
      renderCatalogBuilderTab();
      toast('Matched ' + matched + ' of ' + pack.items.length + ' items from ' + imgs.length + ' server image(s)!', matched > 0 ? 'ok' : 'err');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔗 Match Uploaded Images';
    }
  });

  $('catAddItemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const pack = state.activeCatalogPack;
    if (!pack) return;
    const num = parseInt($('catAddNum').value, 10);
    const lbl = $('catAddLabel').value.trim();
    const col = $('catAddCol').value ? parseInt($('catAddCol').value, 10) : null;
    const url = $('catAddImageUrl').value.trim();
    if (!Number.isFinite(num) || !lbl) return;
    if (url && !isAllowedImageRef(url)) return toast('Image URL must be a curated upload or start with https://', 'err');

    pack.items.push({ number: num, label: lbl, column: col, imageRef: url });
    $('catAddNum').value = String(num + 1);
    $('catAddLabel').value = '';
    $('catAddImageUrl').value = '';
    $('catAddImgPreviewWrap').style.display = 'none';
    scheduleCatalogSave();
    renderCatalogBuilderTab();
  });

  $('btnCatResetAutoCols').addEventListener('click', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    (pack.items || []).forEach((it) => { it.column = null; });
    scheduleCatalogSave();
    renderCatalogBuilderTab();
  });

  $('btnCatClearItems').addEventListener('click', () => {
    const pack = state.activeCatalogPack;
    if (!pack || (pack.items || []).length === 0) return;
    if (!window.confirm('Clear all ' + pack.items.length + ' items from catalog pack "' + pack.name + '"?')) return;
    pack.items = [];
    if (pack.isPublished) pack.isPublished = false;
    scheduleCatalogSave();
    renderCatalogBuilderTab();
  });

  $('catItemSearchInput').addEventListener('input', renderCatalogBuilderTab);

  $('btnCatImportCsv').addEventListener('click', () => $('catCsvFileInput').click());
  $('catCsvFileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const pack = state.activeCatalogPack;
    if (!file || !pack) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    let added = 0;
    lines.forEach((line, idx) => {
      const cols = parseCsvLine(line);
      if (idx === 0 && /label/i.test(cols.join(','))) return;
      const num = parseInt(cols[0], 10);
      const lbl = cols[1] || cols[0] || '';
      const rawImg = cols[2] || '';
      const imgUrl = isAllowedImageRef(rawImg) ? rawImg : '';
      const pinned = cols[3] ? parseInt(cols[3], 10) : null;
      if (lbl) {
        const entry = {
          number: Number.isFinite(num) ? num : (pack.items.length + 1),
          label: lbl,
          column: (pinned >= 1 && pinned <= 5) ? pinned : null,
          imageRef: imgUrl
        };
        if (!imgUrl && rawImg) {
          entry._csvImageHint = rawImg;
        }
        pack.items.push(entry);
        added++;
      }
    });

    let autoMatched = 0;
    if (added > 0) {
      try {
        const res = await Api.request('/curated/list?folder=' + encodeURIComponent(pack.slug || ''));
        if (res.images && res.images.length > 0) {
          autoMatched = matchCuratedImagesToItems(pack.items, res.images);
        }
      } catch (e2) {}
    }

    scheduleCatalogSave();
    renderCatalogBuilderTab();
    toast('Imported ' + added + ' catalog item(s) from CSV' + (autoMatched > 0 ? (' · auto-linked ' + autoMatched + ' server image(s)!') : '.'), 'ok');
  });

  $('btnCatExportCsv').addEventListener('click', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    const rows = ['number,label,image_url,column'];
    (pack.items || []).forEach((it) => {
      const q = (s) => '"' + String(s ?? '').replace(/"/g, '""') + '"';
      rows.push([it.number, q(it.label), q(it.imageRef || ''), it.column || ''].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (pack.slug || 'catalog-pack') + '.csv';
    a.click();
  });
  } // end if (_catSel)

  $('addItemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const lib = getActiveLib();
    if (!lib) return;
    const num = parseInt($('addNum').value, 10);
    const lbl = $('addLabel').value.trim();
    const col = $('addCol').value ? parseInt($('addCol').value, 10) : null;
    const url = $('addImageUrl').value.trim();
    if (!Number.isFinite(num) || !lbl) return;
    if (url && !isAllowedImageRef(url)) return toast('Image URL must start with https://', 'err');
    if (!confirmSeedInvalidationIfNeeded('Adding a new item')) return;

    lib.items.push({ number: num, label: lbl, column: col, imageRef: url });
    $('addNum').value = String(num + 1);
    $('addLabel').value = '';
    $('addImageUrl').value = '';
    $('addImgPreviewWrap').style.display = 'none';
    scheduleLibrarySave(true);
    renderLibraryTab();
  });

  $('btnResetAutoCols').addEventListener('click', () => {
    const lib = getActiveLib();
    if (!lib) return;
    if (!confirmSeedInvalidationIfNeeded('Resetting all columns to Auto')) return;
    (lib.items || []).forEach((it) => { it.column = null; });
    scheduleLibrarySave(true);
    renderLibraryTab();
  });

  $('btnClearItems').addEventListener('click', () => {
    const lib = getActiveLib();
    if (!lib || lib.items.length === 0) return;
    if (!window.confirm('Clear all ' + lib.items.length + ' items from "' + lib.name + '"?')) return;
    lib.items = [];
    lib.paperSeeds = [];
    scheduleLibrarySave(true);
    renderLibraryTab();
  });

  $('itemSearchInput').addEventListener('input', renderLibraryTab);

  // RFC-4180 CSV Import/Export (Tab 1: User Libraries)
  $('btnImportCsv').addEventListener('click', () => $('csvFileInput').click());
  $('csvFileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const lib = getActiveLib();
    if (!file || !lib) return;
    if (!confirmSeedInvalidationIfNeeded('Importing CSV items')) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    let added = 0;
    lines.forEach((line, idx) => {
      const cols = parseCsvLine(line);
      if (idx === 0 && /label/i.test(cols.join(','))) return;
      const num = parseInt(cols[0], 10);
      const lbl = cols[1] || cols[0] || '';
      const rawImg = cols[2] || '';
      const imgUrl = isAllowedImageRef(rawImg) ? rawImg : '';
      const pinned = cols[3] ? parseInt(cols[3], 10) : null;
      if (lbl) {
        lib.items.push({
          number: Number.isFinite(num) ? num : (lib.items.length + 1),
          label: lbl,
          column: (pinned >= 1 && pinned <= 5) ? pinned : null,
          imageRef: imgUrl
        });
        added++;
      }
    });

    scheduleLibrarySave(true);
    renderLibraryTab();
    toast('Imported ' + added + ' item(s) from CSV.', 'ok');
  });

  $('btnExportCsv').addEventListener('click', () => {
    const lib = getActiveLib();
    if (!lib) return;
    const rows = ['number,label,image_url,column'];
    (lib.items || []).forEach((it) => {
      const q = (s) => '"' + String(s ?? '').replace(/"/g, '""') + '"';
      rows.push([it.number, q(it.label), q(it.imageRef || ''), it.column || ''].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (lib.slug || 'library') + '.csv';
    a.click();
  });

  // Designer controls
  function bindTemplateField(id, prop, parseFn) {
    const el = $(id);
    const evt = (el.tagName === 'SELECT' || el.type === 'checkbox') ? 'change' : 'input';
    el.addEventListener(evt, () => {
      const lib = getActiveLib();
      if (!lib) return;
      const t = getEffectiveTemplate(lib);
      t[prop] = parseFn ? parseFn(el) : (el.type === 'checkbox' ? el.checked : el.value);
      lib.template = t;
      if (id === 'tplFontScale') $('valFontScale').textContent = Math.round(t.fontScale * 100) + '%';
      renderDesignerPreview();
      scheduleLibrarySave(false);
    });
  }

  function toggleActiveLibFreeSpace(nextChecked) {
    const lib = getActiveLib();
    if (!lib) return;
    if (!nextChecked && (lib.items || []).length < 25) {
      $('tplFreeSpace').checked = true;
      $('libFreeSpaceToggle').checked = true;
      return;
    }
    if (!confirmSeedInvalidationIfNeeded('Toggling FREE Center Space')) {
      $('tplFreeSpace').checked = Boolean(lib.hasFreeSpace);
      $('libFreeSpaceToggle').checked = Boolean(lib.hasFreeSpace);
      return;
    }
    lib.hasFreeSpace = Boolean(nextChecked);
    $('tplFreeSpace').checked = lib.hasFreeSpace;
    $('libFreeSpaceToggle').checked = lib.hasFreeSpace;
    lib.template = Object.assign(getEffectiveTemplate(lib), { freeSpace: lib.hasFreeSpace });
    renderDesignerPreview();
    renderLibraryTab();
    renderCallerTab();
    scheduleLibrarySave(true);
    broadcastDisplayState();
  }

  $('tplFreeSpace').addEventListener('change', () => toggleActiveLibFreeSpace($('tplFreeSpace').checked));
  $('libFreeSpaceToggle').addEventListener('change', () => toggleActiveLibFreeSpace($('libFreeSpaceToggle').checked));

  // Plan & Upgrade modal listeners
  $('planPill').addEventListener('click', () => {
    if (isProUser()) {
      switchTab('settings');
    } else {
      openProUpgradeModal();
    }
  });
  $('btnDesignerUpgradePro').addEventListener('click', openProUpgradeModal);
  $('btnSettingsUpgradePro').addEventListener('click', openProUpgradeModal);
  if ($('btnPricingUpgradePro')) $('btnPricingUpgradePro').addEventListener('click', openProUpgradeModal);
  $('btnAdUpgradePro').addEventListener('click', openProUpgradeModal);
  $('btnCloseProModal').addEventListener('click', () => { $('proUpgradeModal').style.display = 'none'; });
  $('btnProModalDone').addEventListener('click', () => { $('proUpgradeModal').style.display = 'none'; });

  bindTemplateField('tplFreeText', 'freeText');
  bindTemplateField('tplFreeBg', 'freeBgColor');
  bindTemplateField('tplFreeColor', 'freeTextColor');
  bindTemplateField('tplHeaderTitle', 'headerTitle');
  bindTemplateField('tplSubtitle', 'headerSubtitle');
  bindTemplateField('tplFontFamily', 'fontFamily');
  bindTemplateField('tplCellMode', 'cellContentMode');
  bindTemplateField('tplBgColor', 'cardBgColor');
  bindTemplateField('tplHeaderColor', 'headerColor');
  bindTemplateField('tplColBg', 'columnHeaderBg');
  bindTemplateField('tplColText', 'columnHeaderText');
  bindTemplateField('tplCellBg', 'cellBgColor');
  bindTemplateField('tplTextColor', 'textColor');
  bindTemplateField('tplGridBorderColor', 'gridBorderColor');
  bindTemplateField('tplFontScale', 'fontScale', (el) => parseFloat(el.value) || 1);
  bindTemplateField('tplPagePreset', 'pagePreset');
  bindTemplateField('tplOrientation', 'orientation');
  bindTemplateField('pdfCardCount', 'cardCount', (el) => Math.max(1, Math.min(500, parseInt(el.value, 10) || 20)));

  $('btnPerPage1').addEventListener('click', () => {
    const lib = getActiveLib(); if (!lib) return;
    lib.template = Object.assign(getEffectiveTemplate(lib), { cardsPerPage: 1 });
    syncDesignerControls(); renderDesignerPreview(); scheduleLibrarySave(false);
  });
  $('btnPerPage2').addEventListener('click', () => {
    const lib = getActiveLib(); if (!lib) return;
    lib.template = Object.assign(getEffectiveTemplate(lib), { cardsPerPage: 2 });
    syncDesignerControls(); renderDesignerPreview(); scheduleLibrarySave(false);
  });
  $('btnShufflePreview').addEventListener('click', () => {
    state.previewSeed = Core.cryptoRandomInt(100000, 999999);
    renderDesignerPreview();
  });
  $('btnGeneratePdf').addEventListener('click', handleGeneratePdf);
  if ($('pdfIncludeFreeSpace')) {
    $('pdfIncludeFreeSpace').addEventListener('change', () => {
      const lib = getActiveLib();
      const itemCount = lib ? (lib.items || []).length : 0;
      if (itemCount < 25) {
        $('pdfIncludeFreeSpace').checked = true;
        state.pdfIncludeFreeSpace = true;
        return;
      }
      state.pdfIncludeFreeSpace = Boolean($('pdfIncludeFreeSpace').checked);
      renderPdfFreeSpaceControls(lib);
    });
  }
  if ($('chkCallerFreeSpace')) {
    $('chkCallerFreeSpace').addEventListener('change', async () => {
      const lib = getActiveLib();
      if (!lib) return;
      const itemCount = (lib.items || []).length;
      const activePlayerCount = Array.isArray(state.lobbyPlayers) ? state.lobbyPlayers.length : 0;
      if (itemCount < 25 || state.drawnKeys.length > 0 || activePlayerCount > 0) {
        renderCallerTab();
        return;
      }
      const next = Boolean($('chkCallerFreeSpace').checked);
      state.sessionHasFreeSpace = next;
      if (state.activeSession && Number(state.activeSession.libraryId) === Number(lib.id)) {
        state.activeSession.hasFreeSpace = next;
        try {
          const pricing = readPricingInputs(true);
          const res = await Api.request('/sessions/publish', {
            method: 'POST',
            body: {
              libraryId: lib.id,
              code: state.activeSession.code,
              forceNewCode: false,
              hasFreeSpace: next,
              cardPriceCents: pricing.cardPriceCents,
              maxCardsPerPlayer: pricing.maxCardsPerPlayer,
              drawnKeys: [],
              started: false
            }
          });
          if (res && res.session) {
            state.activeSession = res.session;
          }
        } catch (err) {
          toast('Could not update FREE space setting: ' + err.message, 'err');
        }
      }
      renderCallerTab();
      broadcastDisplayState();
    });
  }
  $('btnDownloadSeeds').addEventListener('click', () => {
    const lib = getActiveLib();
    const seeds = state.lastGeneratedSeeds.length ? state.lastGeneratedSeeds : ((lib && lib.paperSeeds) || []);
    const blob = new Blob(['seed\n' + seeds.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = ((lib && lib.slug) || 'bingo') + '-seeds.csv';
    a.click();
  });
  $('btnClearPaperSeeds').addEventListener('click', async () => {
    const lib = getActiveLib();
    if (!lib || !lib.paperSeeds || lib.paperSeeds.length === 0) return;
    if (!window.confirm('Clear all ' + lib.paperSeeds.length + ' registered paper seeds for "' + lib.name + '"? Old printed cards will no longer pass verification.')) return;
    try {
      await Api.request('/libraries/paper-seeds/clear', { method: 'POST', body: { libraryId: lib.id } });
      lib.paperSeeds = [];
      lib.paperSeedCount = 0;
      updatePaperSeedIndicators();
      toast('Cleared registered paper seeds.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Caller controls
  $('btnCastToTv').addEventListener('click', () => {
    if (!getEffectiveCastAppId()) {
      toast('Enter your Google Cast Receiver App ID in ⚙️ Settings first.', 'err');
      switchTab('settings');
      const inp = $('dispCastAppId');
      if (inp) setTimeout(() => inp.focus(), 60);
      return;
    }
    if (Cast) Cast.toggleCast();
  });
  const chkShowQr = $('chkCallerShowQr');
  if (chkShowQr) {
    chkShowQr.addEventListener('change', () => {
      state.showQrLobby = effectiveShowQrLobby();
      broadcastDisplayState();
    });
  }
  const chkShowCallLabel = $('chkShowCallLabel');
  const chkWaitShowCallLabel = $('chkWaitShowCallLabel');
  const chkDispIncludeCurrent = $('dispIncludeCurrent');
  const lblDispIncludeCurrent = $('lblDispIncludeCurrent');
  const callerTextOnlyWarning = $('callerTextOnlyWarning');
  function isLabelRevealRestricted() {
    return state.showLabel === false || Boolean(state.waitToShowLabel);
  }
  function countTextOnlyItems(lib) {
    const items = lib && Array.isArray(lib.items) ? lib.items : [];
    let count = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const img = it && (it.imageRef || it.imageUrl || it.img || it.image);
      if (!String(img || '').trim()) count++;
    }
    return count;
  }
  function syncLabelRevealControls() {
    const show = state.showLabel !== false;
    const restricted = isLabelRevealRestricted();
    if (chkShowCallLabel) chkShowCallLabel.checked = show;
    if (chkWaitShowCallLabel) {
      chkWaitShowCallLabel.checked = Boolean(state.waitToShowLabel);
      chkWaitShowCallLabel.disabled = !show;
    }
    if (chkDispIncludeCurrent) {
      chkDispIncludeCurrent.disabled = restricted;
      chkDispIncludeCurrent.checked = restricted
        ? false
        : (state.displayConfig.includeCurrentInHistory !== false);
    }
    if (lblDispIncludeCurrent) {
      lblDispIncludeCurrent.style.opacity = restricted ? '0.5' : '';
      lblDispIncludeCurrent.title = restricted
        ? 'Disabled while "Show label" is off or "Wait to show label" is enabled.'
        : '';
    }
    if (callerTextOnlyWarning) {
      const lib = getActiveLib();
      const textOnlyCount = countTextOnlyItems(lib);
      if (restricted && textOnlyCount > 0) {
        const noun = textOnlyCount === 1
          ? 'item in this library is'
          : 'items in this library are';
        callerTextOnlyWarning.textContent = '⚠️ ' + textOnlyCount + ' ' + noun + ' text-only (no image) — their labels will still show immediately.';
        callerTextOnlyWarning.style.display = 'block';
      } else {
        callerTextOnlyWarning.textContent = '';
        callerTextOnlyWarning.style.display = 'none';
      }
    }
  }
  syncLabelRevealControls();
  if (chkShowCallLabel) {
    chkShowCallLabel.addEventListener('change', () => {
      state.showLabel = Boolean(chkShowCallLabel.checked);
      try { localStorage.setItem('bingo_show_call_label', String(state.showLabel)); } catch (e) {}
      syncLabelRevealControls();
      broadcastDisplayState();
    });
  }
  if (chkWaitShowCallLabel) {
    chkWaitShowCallLabel.addEventListener('change', () => {
      state.waitToShowLabel = Boolean(chkWaitShowCallLabel.checked);
      try { localStorage.setItem('bingo_wait_show_call_label', String(state.waitToShowLabel)); } catch (e) {}
      syncLabelRevealControls();
      broadcastDisplayState();
    });
  }

  // Timed Draws controls (matches Android CallerViewModel / LiveCallerScreen)
  function applyAutoDrawSeconds(rawSec) {
    const clamped = Math.max(5, Math.min(60, parseInt(rawSec, 10) || 15));
    state.autoDrawSeconds = clamped;
    try { localStorage.setItem('bingo_auto_draw_seconds', String(clamped)); } catch (e) {}
    if (state.autoDrawRunning && !state.isPaused) {
      const maxMs = clamped * 1000;
      const leftMs = Math.min(maxMs, getCurrentTimerRemainingMs());
      state.timerRemainingMs = leftMs;
      state.autoDrawNextAtMs = Date.now() + leftMs;
    } else {
      state.timerRemainingMs = clamped * 1000;
    }
    syncTimedDrawsUi();
    broadcastDisplayState();
  }
  const chkTimedDraws = $('chkTimedDraws');
  const rngTimedDrawsSeconds = $('rngTimedDrawsSeconds');
  const selTimedDrawsSeconds = $('selTimedDrawsSeconds');
  const timedDrawsPresets = $('timedDrawsPresets');
  const btnPauseResume = $('btnPauseResume');
  const btnDismissPauseOverlay = $('btnDismissPauseOverlay');
  if (chkTimedDraws) {
    chkTimedDraws.addEventListener('change', () => {
      state.timedDrawsEnabled = Boolean(chkTimedDraws.checked);
      try { localStorage.setItem('bingo_timed_draws_enabled', String(state.timedDrawsEnabled)); } catch (e) {}
      if (!state.timedDrawsEnabled) {
        stopAutoDrawTimer({ clearPause: false, resetRemaining: true });
      } else {
        state.timerRemainingMs = getAutoDrawIntervalSec() * 1000;
        if (state.drawnKeys.length > 0 && !state.isPaused && !state.overlayState && getCurrentRemainingItemsCount() > 0) {
          startAutoDrawTimer({ resetFull: true, skipBroadcast: true });
        }
      }
      syncTimedDrawsUi();
      broadcastDisplayState();
    });
  }
  if (rngTimedDrawsSeconds) {
    rngTimedDrawsSeconds.addEventListener('input', () => {
      const v = Math.max(5, Math.min(60, parseInt(rngTimedDrawsSeconds.value, 10) || 15));
      if (selTimedDrawsSeconds) selTimedDrawsSeconds.value = String(v);
      const lbl = $('timedDrawsIntervalLabel');
      if (lbl) lbl.textContent = v + 's';
    });
    rngTimedDrawsSeconds.addEventListener('change', () => applyAutoDrawSeconds(rngTimedDrawsSeconds.value));
  }
  if (selTimedDrawsSeconds) {
    selTimedDrawsSeconds.addEventListener('change', () => applyAutoDrawSeconds(selTimedDrawsSeconds.value));
  }
  if (timedDrawsPresets) {
    timedDrawsPresets.addEventListener('click', (e) => {
      const chip = e.target.closest('.timed-preset-chip');
      if (!chip) return;
      applyAutoDrawSeconds(chip.dataset.seconds);
    });
  }
  if (btnPauseResume) {
    btnPauseResume.addEventListener('click', () => {
      if (state.isPaused) {
        resumeHostGame();
      } else if (state.timedDrawsEnabled && !state.autoDrawRunning) {
        resumeHostGame();
      } else {
        pauseHostGame();
      }
    });
  }
  if (btnDismissPauseOverlay) {
    btnDismissPauseOverlay.addEventListener('click', dismissPauseOverlay);
  }
  syncTimedDrawsUi();
  $('btnLaunchDisplay').addEventListener('click', async () => {
    const w = window.open('../display/', 'BingoStudioDisplay', 'width=1280,height=760');
    if (w) sync.registerPeerWindow(w);
    const lib = getActiveLib();
    const hasActiveForLib = Boolean(
      state.activeSession && lib && Number(state.activeSession.libraryId) === Number(lib.id)
    );
    if (effectiveShowQrLobby() && !hasActiveForLib && lib) {
      await publishGameCode({ forceNewCode: false, openQrPopup: false });
      refreshActiveSessionPlayers();
    } else {
      setTimeout(broadcastDisplayState, 600);
      if (hasActiveForLib) refreshActiveSessionPlayers();
    }
  });
  $('btnDrawNext').addEventListener('click', handleDrawNext);
  $('btnUndoDraw').addEventListener('click', handleUndoDraw);
  $('btnResetGame').addEventListener('click', () => handleResetGame(false));
  $('btnDismissOverlay').addEventListener('click', dismissOverlayAndResumeTimer);
  $('btnVerifyCard').addEventListener('click', () => runCardVerification($('verifySeedInput').value, false, { triggerOverlay: true }));
  $('verifySeedInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runCardVerification($('verifySeedInput').value, false, { triggerOverlay: true }); });
  $('btnClearVerify').addEventListener('click', clearVerification);

  $('btnToggleCallerHistory').addEventListener('click', () => {
    const collapsed = $('callerHistoryCard').classList.toggle('history-collapsed');
    $('btnToggleCallerHistory').textContent = collapsed ? 'Show' : 'Hide';
    $('btnToggleCallerHistory').setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  });

  // Phone Digital Cards & Live Session Controls
  $('btnOpenPricingSettings').addEventListener('click', () => {
    switchTab('settings');
    const card = $('settingsPricingCard');
    if (card && card.scrollIntoView) {
      setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
    }
  });

  function applyPricingSettingChange(showMinToast) {
    const p = readPricingInputs(true);
    $('gameCardPrice').value = (p.cardPriceCents / 100).toFixed(2);
    $('gameMaxCardsPerPlayer').value = String(p.maxCardsPerPlayer);
    state.displayConfig.cardPriceCents = p.cardPriceCents;
    state.displayConfig.maxCardsPerPlayer = p.maxCardsPerPlayer;
    if (showMinToast && p.belowMin) {
      toast('Paid cards require a minimum price of $1.00 (click Free for $0.00).', 'err');
    }
    updatePricingSummaryHint();
    scheduleDisplaySettingsSave();
    schedulePricingRepublish();
  }

  $('btnSetCardFree').addEventListener('click', () => {
    $('gameCardPrice').value = '0.00';
    applyPricingSettingChange(false);
  });
  $('gameCardPrice').addEventListener('change', () => applyPricingSettingChange(true));
  $('gameCardPrice').addEventListener('input', updatePricingSummaryHint);
  $('gameMaxCardsPerPlayer').addEventListener('change', () => applyPricingSettingChange(false));
  $('gameMaxCardsPerPlayer').addEventListener('input', updatePricingSummaryHint);

  $('btnPublishGameCode').addEventListener('click', () => publishGameCode({ forceNewCode: false, openQrPopup: true }));
  $('btnNewGameCode').addEventListener('click', () => publishGameCode({ forceNewCode: true, openQrPopup: true }));
  $('btnEndGameCode').addEventListener('click', () => {
    if (state.activeSession) endSessionByCode(state.activeSession.code, false);
  });

  $('btnShowQrPopup').addEventListener('click', () => {
    if (!state.activeSession) return;
    const lib = getActiveLib();
    const w = openQrPopupShell();
    renderQrIntoPopupOrModal(w, state.activeSession.code, lib ? lib.name : 'Ultimate Bingo Party');
  });

  function copyActiveJoinLink() {
    if (!state.activeSession) return;
    const url = buildJoinUrlFull(state.activeSession.code);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => toast('Copied join link!', 'ok')).catch(() => toast(url, 'ok'));
    } else {
      window.prompt('Copy Join Link:', url);
    }
  }
  $('btnCopyJoinLink').addEventListener('click', copyActiveJoinLink);
  $('btnQrModalCopy').addEventListener('click', copyActiveJoinLink);
  $('btnCloseQrModal').addEventListener('click', () => { $('qrFallbackModal').style.display = 'none'; });
  $('btnQrModalDone').addEventListener('click', () => { $('qrFallbackModal').style.display = 'none'; });

  $('btnLibResumeSession').addEventListener('click', async () => {
    const code = $('libraryResumeBanner').dataset.code;
    const sess = state.hostSessions.find((s) => s.code === code);
    if (sess) await attachSession(sess, { switchToCaller: true });
  });
  $('btnLibEndSession').addEventListener('click', () => {
    const code = $('libraryResumeBanner').dataset.code;
    if (code) endSessionByCode(code, false);
  });
  $('btnCallerResumeSession').addEventListener('click', async () => {
    const code = $('callerResumeBanner').dataset.code;
    const sess = state.hostSessions.find((s) => s.code === code);
    if (sess) await attachSession(sess, { switchToCaller: false });
  });
  const btnCallerSwitchActiveGame = $('btnCallerSwitchActiveGame');
  if (btnCallerSwitchActiveGame) {
    btnCallerSwitchActiveGame.addEventListener('click', async () => {
      const code = $('callerResumeBanner').dataset.code;
      const lib = getActiveLib();
      const bannerSess = state.hostSessions.find((s) => s.code === code);
      if (!code || !lib || !bannerSess) return;
      const nextRound = Math.max(1, Number(bannerSess.roundNumber || 1)) + 1;
      const ok = window.confirm(
        'Switch Game ' + code + ' to "' + lib.name + '"?\n\n' +
        'Starts Round ' + nextRound + ' on the same Game Code — connected players will automatically receive fresh cards from the new library.'
      );
      if (!ok) return;
      try {
        const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/new-round', {
          method: 'POST',
          body: JSON.stringify({
            libraryId: lib.id,
            hasFreeSpace: getEffectiveSessionFreeSpace(lib)
          })
        });
        const updatedSess = (res && res.session) ? res.session : Object.assign({}, bannerSess, {
          libraryId: lib.id,
          libraryName: lib.name,
          roundNumber: nextRound,
          started: false,
          drawnCount: 0,
          drawnKeys: []
        });
        const idx = state.hostSessions.findIndex((s) => s.code === code);
        if (idx >= 0) {
          state.hostSessions[idx] = Object.assign({}, state.hostSessions[idx], updatedSess);
        }
        state.activeSession = Object.assign({}, updatedSess);
        state.sessionHasFreeSpace = typeof updatedSess.hasFreeSpace === 'boolean'
          ? updatedSess.hasFreeSpace
          : getEffectiveSessionFreeSpace(lib);
        state.drawnKeys = [];
        state.overlayState = null;
        state.sessionSeedCounts = updatedSess.seedCounts || { paper: (lib.paperSeeds || []).length, mobile: 0, total: (lib.paperSeeds || []).length };
        clearVerification();
        saveLocalStudioState();
        renderLibraryTab();
        syncDesignerControls();
        renderCallerTab();
        renderPhoneCardsPanel();
        renderSessionBanners();
        broadcastDisplayState();
        await refreshActiveSessionLedger();
        toast('Game ' + code + ' switched to ' + lib.name + ' — Round ' + (updatedSess.roundNumber || nextRound), 'ok');
      } catch (err) {
        toast('Could not switch game library: ' + (err.message || err), 'err');
      }
    });
  }
  $('btnCallerEndBannerSession').addEventListener('click', () => {
    const code = $('callerResumeBanner').dataset.code;
    if (code) endSessionByCode(code, false);
  });

  // Global Display Settings bindings (saved to MySQL!)
  function bindDisplayCtrl(id, key, parseFn) {
    const el = $(id);
    const evt = (el.tagName === 'SELECT' || el.type === 'checkbox') ? 'change' : 'input';
    el.addEventListener(evt, () => {
      state.displayConfig[key] = parseFn ? parseFn(el) : (el.type === 'checkbox' ? el.checked : el.value);
      if (id === 'dispBoardFontScale') $('valDispBoardFontScale').textContent = Math.round(state.displayConfig.boardFontScale * 100) + '%';
      scheduleDisplaySettingsSave();
      broadcastDisplayState();
    });
  }
  bindDisplayCtrl('dispTheme', 'theme');
  bindDisplayCtrl('dispImageFit', 'imageFit');
  bindDisplayCtrl('dispBoardFontScale', 'boardFontScale', (el) => parseFloat(el.value) || 1);
  $('btnResetBoardFontScale').addEventListener('click', () => {
    state.displayConfig.boardFontScale = 1.0;
    syncDisplaySettingsUI();
    configureCastSender();
    scheduleDisplaySettingsSave();
    broadcastDisplayState();
  });
  bindDisplayCtrl('dispShowNum', 'showNumberOnOverlay');
  bindDisplayCtrl('dispIncludeCurrent', 'includeCurrentInHistory');
  bindDisplayCtrl('dispEnableBingoFlash', 'enableBingoFlash');
  bindDisplayCtrl('dispBingoMsg', 'bingoMessage');
  bindDisplayCtrl('dispFlashSpeed', 'bingoFlashSpeed', (el) => parseFloat(el.value) || 0.65);
  bindDisplayCtrl('dispBingoColor', 'bingoColor');
  bindDisplayCtrl('dispNoBingoMsg', 'noBingoMessage');
  bindDisplayCtrl('dispNoBingoColor', 'noBingoColor');
  $('dispCastAppId').addEventListener('change', () => {
    const clean = $('dispCastAppId').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
    $('dispCastAppId').value = clean;
    state.displayConfig.castAppId = clean;
    scheduleDisplaySettingsSave();
    configureCastSender();
    if (clean) toast('Saved Cast Receiver App ID: ' + clean, 'ok');
  });

  $('btnRefreshTokens').addEventListener('click', loadApiTokens);
  $('changePwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('newPw').value !== $('newPw2').value) return toast('New passwords do not match.', 'err');
    try {
      await Api.request('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: $('curPw').value, newPassword: $('newPw').value }
      });
      $('curPw').value = ''; $('newPw').value = ''; $('newPw2').value = '';
      toast('Password updated!', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  boot();
})();
