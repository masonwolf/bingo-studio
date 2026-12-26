/**
 * Bingo Studio v2 — Stateless Mobile Player Digital Bingo Card Controller
 *
 * Backed by MySQL /api/v1/play/info and /api/v1/play/issue-card (no login required).
 * Supports 1 to 20 deterministic server-issued cards per browser:
 *  - Free games ($0.00): players automatically receive the caller's configured card count.
 *  - Paid games (> $0.00): shows Buy Cards checkout preview (Stripe Connect arrives in Milestone 7).
 *  - Game-started lock (HTTP 409): prevents late joins/cheating once Draw #1 happens.
 *  - Multi-card playback: Vertical Stacked scroll OR Landscape 1-at-a-Time with Prev/Next.
 */
(function () {
  'use strict';

  const Core = window.BingoCore;
  const Themes = window.BingoThemes;
  const Renderer = window.BingoRenderer;

  const STORAGE_PREFIX = 'bingo-studio-v2-player:';
  const LAST_CODE_KEY = 'bingo-studio-v2-last-code';
  const PLAYER_NAME_KEY = 'bingo-studio-v2-player-name';
  const PLAYER_TOKEN_KEY = 'bingo-studio-v2-player-token';
  const PLAYER_NAME_REQUIRED_MESSAGE = 'Please enter your name before getting a bingo card.';

  const dom = {
    joinView: document.getElementById('joinView'),
    joinForm: document.getElementById('joinForm'),
    playerNameInput: document.getElementById('playerNameInput'),
    joinCodeInput: document.getElementById('joinCodeInput'),
    btnJoinGame: document.getElementById('btnJoinGame'),
    btnJoinAsDisplay: document.getElementById('btnJoinAsDisplay'),
    joinError: document.getElementById('joinError'),
    joinStartedBox: document.getElementById('joinStartedBox'),
    joinStartedText: document.getElementById('joinStartedText'),
    btnRetryJoin: document.getElementById('btnRetryJoin'),
    resumeBox: document.getElementById('resumeBox'),
    btnResumeCard: document.getElementById('btnResumeCard'),

    buyView: document.getElementById('buyView'),
    buyCodeBadge: document.getElementById('buyCodeBadge'),
    buyPricePill: document.getElementById('buyPricePill'),
    buyGameTitle: document.getElementById('buyGameTitle'),
    buySubtitle: document.getElementById('buySubtitle'),
    buyExistingNote: document.getElementById('buyExistingNote'),
    btnQtyMinus: document.getElementById('btnQtyMinus'),
    btnQtyPlus: document.getElementById('btnQtyPlus'),
    buyQtyValue: document.getElementById('buyQtyValue'),
    buyQtyUnit: document.getElementById('buyQtyUnit'),
    buyQtyMaxHint: document.getElementById('buyQtyMaxHint'),
    buyTotalFormula: document.getElementById('buyTotalFormula'),
    buyTotalAmount: document.getElementById('buyTotalAmount'),
    btnPayCheckout: document.getElementById('btnPayCheckout'),
    buyPaymentNotice: document.getElementById('buyPaymentNotice'),
    btnBuyBack: document.getElementById('btnBuyBack'),

    newRoundView: document.getElementById('newRoundView'),
    newRoundTitle: document.getElementById('newRoundTitle'),
    newRoundSub: document.getElementById('newRoundSub'),
    btnNewRoundBuy: document.getElementById('btnNewRoundBuy'),
    btnNewRoundExit: document.getElementById('btnNewRoundExit'),

    sessionEndedView: document.getElementById('sessionEndedView'),
    sessionEndedTitle: document.getElementById('sessionEndedTitle'),
    sessionEndedSub: document.getElementById('sessionEndedSub'),
    btnJoinAnotherGame: document.getElementById('btnJoinAnotherGame'),

    playView: document.getElementById('playView'),
    playCodePill: document.getElementById('playCodePill'),
    playNamePill: document.getElementById('playNamePill'),
    cardPagerGroup: document.getElementById('cardPagerGroup'),
    btnPrevCard: document.getElementById('btnPrevCard'),
    cardPagerText: document.getElementById('cardPagerText'),
    btnNextCard: document.getElementById('btnNextCard'),
    btnToggleMultiCardView: document.getElementById('btnToggleMultiCardView'),
    btnBuyMoreCards: document.getElementById('btnBuyMoreCards'),
    btnLockLandscape: document.getElementById('btnLockLandscape'),
    btnLeaveGame: document.getElementById('btnLeaveGame'),
    cardViewport: document.getElementById('cardViewport'),
    cardsStage: document.getElementById('cardsStage'),
    btnClaimBingo: document.getElementById('btnClaimBingo'),
    claimStatusBanner: document.getElementById('claimStatusBanner'),
    playToast: document.getElementById('playToast')
  };

  let activeGame = null;
  let activeCards = [];
  let activeCardIdx = 0;
  let multiCardViewMode = 'stacked';
  let stageSlots = [];
  let buyContext = null;
  let manualRotate90 = false;
  let isLandscapeLocked = false;

  // Milestone 8.2 live state
  let currentPlayerToken = '';
  let currentPlayerName = '';
  let currentRound = 1;
  let liveDrawnCount = 0;
  let liveMinDraws = 4;
  let lastClaimedDraw = -1;
  let claimSubmitting = false;
  let activeClaimId = null;
  let wonSeeds = new Set();
  let livePollTimer = null;
  let claimPollTimer = null;
  let toastTimer = null;
  let isRefreshingRound = false;
  let resumePromptCheckId = 0;
  let isEmbeddedHost = false;
  let hostTokenParam = '';
  let hostNameParam = '';
  let isHostPaused = false;

  function sanitizeCode(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  }

  function formatUsdCents(cents) {
    const n = Math.max(0, Math.round(Number(cents) || 0));
    return '$' + (n / 100).toFixed(2);
  }

  function resolveAssetUrl(ref) {
    const s = String(ref || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:/i.test(s) || s.startsWith('/')) return s;
    try {
      return new URL(s, window.location.href).href;
    } catch (e) {
      return s;
    }
  }

  function apiUrl(path) {
    try {
      return new URL('api/v1' + path, window.location.href).href;
    } catch (e) {
      return 'api/v1' + path;
    }
  }

  function liveHeartbeatUrl(code) {
    try {
      return new URL('assets/live/' + encodeURIComponent(code) + '.json', window.location.href).href;
    } catch (e) {
      return 'assets/live/' + encodeURIComponent(code) + '.json';
    }
  }

  function loadStoredPlayerName() {
    try {
      return String(localStorage.getItem(PLAYER_NAME_KEY) || '').trim().slice(0, 15);
    } catch (e) {
      return '';
    }
  }

  function saveStoredPlayerName(name) {
    const clean = String(name || '').trim().slice(0, 15);
    try {
      localStorage.setItem(PLAYER_NAME_KEY, clean);
    } catch (e) {}
    return clean;
  }

  function getOrCreatePlayerToken() {
    try {
      const existing = String(localStorage.getItem(PLAYER_TOKEN_KEY) || '').trim();
      if (/^[A-Za-z0-9-]{16,36}$/.test(existing)) {
        return existing;
      }
    } catch (e) {}
    let tok = '';
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      tok = window.crypto.randomUUID();
    } else {
      tok = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        const r = Math.random() * 16 | 0;
        const v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
      });
    }
    try {
      localStorage.setItem(PLAYER_TOKEN_KEY, tok);
    } catch (e) {}
    return tok;
  }

  function showToast(msg, durationMs) {
    if (!dom.playToast) return;
    dom.playToast.textContent = String(msg || '');
    dom.playToast.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      dom.playToast.style.display = 'none';
    }, durationMs || 3400);
  }

  function setClaimStatusBanner(text, variant) {
    if (!dom.claimStatusBanner) return;
    if (!text) {
      dom.claimStatusBanner.style.display = 'none';
      dom.claimStatusBanner.textContent = '';
      dom.claimStatusBanner.className = 'claim-status-banner';
      return;
    }
    dom.claimStatusBanner.textContent = text;
    dom.claimStatusBanner.className = 'claim-status-banner' + (variant ? (' is-' + variant) : '');
    dom.claimStatusBanner.style.display = 'block';
  }

  function allPlayerCardsWon() {
    if (!activeCards || activeCards.length === 0) return false;
    return activeCards.every(function (entry) {
      return wonSeeds.has(entry.card.seed >>> 0);
    });
  }

  function applyWonSeedsFromServer(rawWonSeeds, rawWinningCards) {
    let changed = false;
    if (Array.isArray(rawWonSeeds)) {
      rawWonSeeds.forEach(function (s) {
        const n = Number(s) >>> 0;
        if (n > 0 && !wonSeeds.has(n)) {
          wonSeeds.add(n);
          changed = true;
        }
      });
    }
    if (Array.isArray(rawWinningCards)) {
      rawWinningCards.forEach(function (wc) {
        const n = wc && Number(wc.seed) >>> 0;
        if (n > 0 && !wonSeeds.has(n)) {
          wonSeeds.add(n);
          changed = true;
        }
      });
    }
    if (changed) {
      updateWinnerOverlaysInPlace();
      syncPlayToolbarUI();
    }
    return changed;
  }

  function updateWinnerOverlaysInPlace() {
    const count = activeCards.length;
    const isStacked = count >= 2 && multiCardViewMode === 'stacked';
    for (let i = 0; i < stageSlots.length; i++) {
      const slotObj = stageSlots[i];
      const cardIdx = isStacked ? i : activeCardIdx;
      const entry = activeCards[cardIdx];
      if (!entry) continue;
      const isWon = wonSeeds.has(entry.card.seed >>> 0);
      if (slotObj.winnerStamp) {
        slotObj.winnerStamp.style.display = isWon ? 'flex' : 'none';
      }
      if (isStacked && slotObj.tag) {
        slotObj.tag.textContent = (isWon ? '🏆 ' : '') + 'Card ' + (cardIdx + 1) + ' of ' + count;
        slotObj.tag.classList.toggle('is-winner', isWon);
      }
    }
  }

  function updateBingoButtonState() {
    const btn = dom.btnClaimBingo;
    if (!btn) return;
    if (allPlayerCardsWon()) {
      btn.disabled = true;
      btn.textContent = '🏆 WINNER — All Cards Won!';
      return;
    }
    if (isHostPaused) {
      btn.disabled = true;
      btn.textContent = 'Game Paused';
      return;
    }
    if (claimSubmitting || activeClaimId !== null) {
      btn.disabled = true;
      btn.textContent = 'Verifying…';
      return;
    }
    if (liveDrawnCount < liveMinDraws) {
      btn.disabled = true;
      btn.textContent = 'BINGO! (Unlocks at draw #' + liveMinDraws + ')';
      return;
    }
    if (liveDrawnCount <= lastClaimedDraw) {
      btn.disabled = true;
      btn.textContent = 'BINGO! (Unlocks on next draw)';
      return;
    }
    btn.disabled = false;
    btn.textContent = '🎉 BINGO!';
  }

  function stopClaimPolling() {
    if (claimPollTimer !== null) {
      clearInterval(claimPollTimer);
      claimPollTimer = null;
    }
  }

  function stopLivePolling() {
    if (livePollTimer !== null) {
      clearInterval(livePollTimer);
      livePollTimer = null;
    }
  }

  function sendLeaveBeacon(mode) {
    if (isEmbeddedHost) return;
    if (!activeGame || !activeGame.code || !currentPlayerToken) return;
    // Per policy: only send away/back grace beacons on FREE games (cardPriceCents === 0)
    const isPaid = (Number(activeGame.cardPriceCents) || 0) > 0;
    if (isPaid && (mode === 'away' || mode === 'back')) return;
    const payload = JSON.stringify({
      code: activeGame.code,
      playerToken: currentPlayerToken,
      mode: mode
    });
    const url = apiUrl('/play/leave');
    if (mode === 'away' && navigator.sendBeacon) {
      try {
        const blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
        if (navigator.sendBeacon(url, blob)) return;
      } catch (e) {}
    }
    try {
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true
      }).catch(function () {});
    } catch (e) {}
  }

  function pollClaimStatusOnce(code, claimId) {
    const qs = '?code=' + encodeURIComponent(code) +
      '&claimId=' + encodeURIComponent(String(claimId)) +
      '&playerToken=' + encodeURIComponent(currentPlayerToken);
    return fetch(apiUrl('/play/claim-status' + qs), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.ok || !data.claim) return;
        const st = String(data.claim.status || '').toLowerCase();
        if (st === 'pending' || st === 'verifying') {
          setClaimStatusBanner('Verifying…', 'verifying');
          return;
        }
        stopClaimPolling();
        activeClaimId = null;
        applyWonSeedsFromServer(
          data.wonSeeds || data.claim.wonSeeds,
          data.claim.winningCards
        );
        if (st === 'bingo') {
          if (data.claim.winningSeed) {
            applyWonSeedsFromServer([data.claim.winningSeed], null);
          }
          const wcCount = Array.isArray(data.claim.winningCards) ? data.claim.winningCards.length : 1;
          setClaimStatusBanner(
            wcCount > 1
              ? ('🎉 BINGO! Confirmed on ' + wcCount + ' cards!')
              : '🎉 BINGO! Confirmed!',
            'bingo'
          );
        } else if (st === 'no_bingo') {
          setClaimStatusBanner('No Bingo — unlocks on next draw', 'no-bingo');
        } else if (st === 'superseded') {
          lastClaimedDraw = -1;
          setClaimStatusBanner('Claim superseded — waiting for next draw', '');
        }
        updateBingoButtonState();
      })
      .catch(function () {});
  }

  function startClaimPolling(code, claimId) {
    stopClaimPolling();
    pollClaimStatusOnce(code, claimId);
    claimPollTimer = setInterval(function () {
      pollClaimStatusOnce(code, claimId);
    }, 1000);
  }

  async function handleNewRoundDetected(newRound, priceCents) {
    if (!activeGame || isRefreshingRound) return;
    isRefreshingRound = true;
    const code = activeGame.code;
    stopClaimPolling();
    activeClaimId = null;
    claimSubmitting = false;
    lastClaimedDraw = -1;
    wonSeeds = new Set();
    setClaimStatusBanner('', '');

    try {
      if (priceCents > 0) {
        // Paid game: keep saved Name & Game Code and show Buy New Cards prompt
        stopLivePolling();
        try { localStorage.removeItem(STORAGE_PREFIX + code); } catch (e) {}
        activeCards = [];
        exitLandscapeFullscreen();
        if (dom.newRoundTitle) {
          dom.newRoundTitle.textContent = 'Round ' + newRound + ' Started — Buy New Cards';
        }
        if (dom.newRoundSub) {
          dom.newRoundSub.textContent = 'Round ' + newRound + ' is ready! Your name and Game Code (' + code + ') are saved — buy fresh cards to keep playing.';
        }
        dom.joinView.style.display = 'none';
        dom.buyView.style.display = 'none';
        dom.playView.style.display = 'none';
        if (dom.newRoundView) dom.newRoundView.style.display = 'flex';
        return;
      }

      // Free game: automatically deal fresh Round N cards
      try { localStorage.removeItem(STORAGE_PREFIX + code); } catch (e) {}
      await issueCardsAndOpen(code, [], multiCardViewMode);
      showToast('Round ' + newRound + ' started — new card dealt!');
    } catch (e) {
      showToast('Round ' + newRound + ' started — tap Refresh if cards do not update.');
    } finally {
      isRefreshingRound = false;
    }
  }

  function showSessionEndedView(endedCode) {
    stopLivePolling();
    stopClaimPolling();
    if (endedCode) {
      removeSavedPlayerSession(endedCode);
    } else if (activeGame && activeGame.code) {
      removeSavedPlayerSession(activeGame.code);
    }
    try { localStorage.removeItem(LAST_CODE_KEY); } catch (e) {}
    activeGame = null;
    activeCards = [];
    activeClaimId = null;
    claimSubmitting = false;
    lastClaimedDraw = -1;
    wonSeeds = new Set();
    setClaimStatusBanner('', '');
    exitLandscapeFullscreen();
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('code');
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}
    if (dom.sessionEndedTitle) {
      dom.sessionEndedTitle.textContent = 'This game session has ended';
    }
    if (dom.sessionEndedSub) {
      dom.sessionEndedSub.textContent = endedCode
        ? ('Game ' + endedCode + ' has ended or was replaced by a new session. Enter a new Game Code to join another game.')
        : 'The host started a new game or closed this session. Enter a new Game Code to join another game.';
    }
    dom.joinView.style.display = 'none';
    dom.buyView.style.display = 'none';
    dom.playView.style.display = 'none';
    if (dom.newRoundView) dom.newRoundView.style.display = 'none';
    if (dom.sessionEndedView) dom.sessionEndedView.style.display = 'flex';
  }

  function isSessionEndedPayload(obj) {
    if (!obj || typeof obj !== 'object') return false;
    return obj.ended === true || obj.st === 'ended' || obj.status === 'ended';
  }

  function pollLiveHeartbeatOnce() {
    if (!activeGame || !activeGame.code || dom.playView.style.display === 'none') return;
    const code = activeGame.code;
    fetch(liveHeartbeatUrl(code) + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (r.status === 404 || r.status === 410) {
          return { ended: true };
        }
        if (!r.ok) return null;
        return r.json();
      })
      .then(function (hb) {
        if (!hb || typeof hb !== 'object') return;
        if (!activeGame || activeGame.code !== code) return;
        if (isSessionEndedPayload(hb)) {
          showSessionEndedView(code);
          return;
        }
        const newDraw = Number.isFinite(Number(hb.d)) ? Number(hb.d) : liveDrawnCount;
        const newMin = Number.isFinite(Number(hb.min)) && Number(hb.min) > 0 ? Number(hb.min) : liveMinDraws;
        const newRound = Number.isFinite(Number(hb.r)) && Number(hb.r) > 0 ? Number(hb.r) : currentRound;
        const priceCents = Number.isFinite(Number(hb.p)) ? Number(hb.p) : (Number(activeGame.cardPriceCents) || 0);

        if (newRound > currentRound) {
          handleNewRoundDetected(newRound, priceCents);
          return;
        }

        const drawAdvanced = newDraw > liveDrawnCount;
        liveDrawnCount = newDraw;
        liveMinDraws = newMin;

        if (drawAdvanced && activeClaimId === null && lastClaimedDraw >= 0 && liveDrawnCount > lastClaimedDraw) {
          setClaimStatusBanner('', '');
        }
        updateBingoButtonState();
      })
      .catch(function () {});
  }

  function startLivePolling() {
    stopLivePolling();
    pollLiveHeartbeatOnce();
    livePollTimer = setInterval(pollLiveHeartbeatOnce, 2500);
  }

  async function submitBingoClaim() {
    if (isHostPaused) return;
    if (!activeGame || !activeGame.code || claimSubmitting || activeClaimId !== null) return;
    if (allPlayerCardsWon()) return;
    if (liveDrawnCount < liveMinDraws || liveDrawnCount <= lastClaimedDraw) return;

    claimSubmitting = true;
    const claimedAtDraw = liveDrawnCount;
    lastClaimedDraw = claimedAtDraw;
    updateBingoButtonState();
    setClaimStatusBanner('Sending BINGO! claim…', 'verifying');

    try {
      const resp = await fetch(apiUrl('/play/claim-bingo'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          code: activeGame.code,
          playerToken: currentPlayerToken
        })
      });
      const data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data || !data.ok || !data.claim) {
        claimSubmitting = false;
        if (resp.status === 400) {
          lastClaimedDraw = -1;
        }
        setClaimStatusBanner((data && data.error) || 'Could not submit BINGO! claim.', 'no-bingo');
        updateBingoButtonState();
        return;
      }
      claimSubmitting = false;
      activeClaimId = Number(data.claim.id);
      if (Number.isFinite(Number(data.claim.drawnCountAtClaim))) {
        lastClaimedDraw = Number(data.claim.drawnCountAtClaim);
      }
      const qPos = Number(data.claim.queuePosition) || 1;
      setClaimStatusBanner(qPos > 1 ? ('In queue (#' + qPos + ') — Verifying…') : 'Verifying…', 'verifying');
      startClaimPolling(activeGame.code, activeClaimId);
    } catch (e) {
      claimSubmitting = false;
      lastClaimedDraw = -1;
      setClaimStatusBanner('Network error — please try again.', 'no-bingo');
      updateBingoButtonState();
    }
  }

  function supportsNativeLandscapeLock() {
    const el = document.documentElement;
    const hasFs = Boolean(el && (el.requestFullscreen || el.webkitRequestFullscreen));
    const hasOriLock = Boolean(window.screen && window.screen.orientation && typeof window.screen.orientation.lock === 'function');
    return hasFs && hasOriLock;
  }

  function isMobileDevice() {
    return (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  }

  function updateLandscapeLockButton() {
    const btn = dom.btnLockLandscape;
    if (!btn) return;
    if (isEmbeddedHost) {
      btn.style.display = 'none';
      return;
    }
    const isMulti = activeCards.length >= 2;
    const isStacked = isMulti && multiCardViewMode === 'stacked';
    if (isStacked) {
      btn.style.display = 'none';
      return;
    }
    const inFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (supportsNativeLandscapeLock()) {
      if (isMulti) {
        // Multi-card: "Stack All (n)" already exits fullscreen, so hide the redundant button
        if (inFs) {
          btn.style.display = 'none';
          btn.classList.remove('active');
          return;
        }
        btn.style.display = '';
        btn.classList.remove('active');
        btn.textContent = '⛶ 1-at-a-Time';
        btn.title = 'View 1 card at a time in fullscreen';
      } else {
        // Single card: Fullscreen / Exit Full
        btn.style.display = '';
        btn.classList.toggle('active', inFs);
        btn.textContent = inFs ? '✕ Exit Full' : '⛶ Fullscreen';
        btn.title = inFs ? 'Exit fullscreen' : 'View card in fullscreen';
      }
    } else {
      btn.style.display = '';
      btn.classList.toggle('active', manualRotate90);
      btn.textContent = manualRotate90 ? '↻ Unrotate' : '↻ Rotate';
      btn.title = 'Rotate card 90°';
    }
  }

  function enterLandscapeFullscreen(forceEvenOnDesktop) {
    if (!forceEvenOnDesktop && !isMobileDevice()) return Promise.resolve(false);
    const el = document.documentElement;
    const reqFs = el && (el.requestFullscreen || el.webkitRequestFullscreen);
    if (!reqFs) return Promise.resolve(false);

    try {
      const fsPromise = (document.fullscreenElement || document.webkitFullscreenElement)
        ? Promise.resolve()
        : Promise.resolve(reqFs.call(el, { navigationUI: 'hide' }));

      return fsPromise.then(function () {
        if (window.screen && window.screen.orientation && typeof window.screen.orientation.lock === 'function') {
          return window.screen.orientation.lock('landscape').then(function () {
            isLandscapeLocked = true;
            manualRotate90 = false;
            updateLandscapeLockButton();
            return true;
          }).catch(function () {
            isLandscapeLocked = false;
            updateLandscapeLockButton();
            return true;
          });
        }
        updateLandscapeLockButton();
        return true;
      }).catch(function () {
        isLandscapeLocked = false;
        updateLandscapeLockButton();
        return false;
      });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function exitLandscapeFullscreen() {
    isLandscapeLocked = false;
    manualRotate90 = false;
    try {
      if (window.screen && window.screen.orientation && typeof window.screen.orientation.unlock === 'function') {
        window.screen.orientation.unlock();
      }
    } catch (e) {}
    try {
      const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFs && (document.fullscreenElement || document.webkitFullscreenElement)) {
        Promise.resolve(exitFs.call(document)).catch(function () {});
      }
    } catch (e) {}
    updateLandscapeLockButton();
  }

  function loadSavedPlayerSession(code) {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + code);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;

      if (Array.isArray(parsed.cards) && parsed.cards.length > 0) {
        const cleanCards = parsed.cards
          .filter(function (c) { return c && Number.isInteger(Number(c.seed)) && Number(c.seed) > 0; })
          .slice(0, 20)
          .map(function (c) {
            return {
              seed: Number(c.seed) >>> 0,
              marked: Array.isArray(c.marked) ? c.marked : []
            };
          });
        if (cleanCards.length > 0) {
          const savedIdx = Number(parsed.activeCardIdx);
          return {
            code: parsed.code || code,
            cards: cleanCards,
            viewMode: parsed.viewMode === 'single' ? 'single' : 'stacked',
            activeCardIdx: (Number.isInteger(savedIdx) && savedIdx >= 0 && savedIdx < cleanCards.length) ? savedIdx : 0
          };
        }
      }
    } catch (e) {}
    return null;
  }

  function removeSavedPlayerSession(code) {
    try { localStorage.removeItem(STORAGE_PREFIX + code); } catch (e) {}
    try {
      if (localStorage.getItem(LAST_CODE_KEY) === code) {
        localStorage.removeItem(LAST_CODE_KEY);
      }
    } catch (e) {}
  }

  function savePlayerSession() {
    if (!activeGame || activeCards.length === 0) return;
    const record = {
      code: activeGame.code,
      cards: activeCards.map(function (entry) {
        return {
          seed: entry.card.seed,
          marked: Array.from(entry.markedSet)
        };
      }),
      viewMode: multiCardViewMode,
      activeCardIdx: activeCardIdx,
      updatedAt: Date.now()
    };
    try {
      localStorage.setItem(STORAGE_PREFIX + activeGame.code, JSON.stringify(record));
      localStorage.setItem(LAST_CODE_KEY, activeGame.code);
    } catch (e) {}
  }

  function showJoinError(msg) {
    if (dom.joinStartedBox) dom.joinStartedBox.style.display = 'none';
    if (!msg) {
      dom.joinError.style.display = 'none';
      dom.joinError.textContent = '';
      return;
    }
    dom.joinError.textContent = msg;
    dom.joinError.style.display = 'block';
  }

  function validatePlayerName() {
    const input = dom.playerNameInput;
    if (!input || input.value.trim()) {
      if (input) {
        input.classList.remove('is-required');
        input.removeAttribute('aria-invalid');
      }
      return true;
    }

    input.classList.add('is-required');
    input.setAttribute('aria-invalid', 'true');
    showJoinError(PLAYER_NAME_REQUIRED_MESSAGE);
    input.focus();
    return false;
  }

  function showGameStartedMessage(msg) {
    dom.joinError.style.display = 'none';
    dom.joinError.textContent = '';
    if (dom.joinStartedText) {
      dom.joinStartedText.textContent = msg || 'This game has started, please be patient until the next round is ready to begin.';
    }
    if (dom.joinStartedBox) {
      dom.joinStartedBox.style.display = 'flex';
    }
  }

  function showJoinView() {
    stopLivePolling();
    stopClaimPolling();
    dom.buyView.style.display = 'none';
    dom.playView.style.display = 'none';
    if (dom.newRoundView) dom.newRoundView.style.display = 'none';
    if (dom.sessionEndedView) dom.sessionEndedView.style.display = 'none';
    dom.joinView.style.display = 'flex';
    if (dom.playerNameInput && !dom.playerNameInput.value) {
      dom.playerNameInput.value = loadStoredPlayerName();
    }
    refreshResumePrompt();
    setTimeout(function () {
      if (dom.playerNameInput && !dom.playerNameInput.value.trim()) {
        dom.playerNameInput.focus();
      } else {
        dom.joinCodeInput.focus();
      }
    }, 30);
  }

  function showPlayView() {
    dom.joinView.style.display = 'none';
    dom.buyView.style.display = 'none';
    if (dom.newRoundView) dom.newRoundView.style.display = 'none';
    if (dom.sessionEndedView) dom.sessionEndedView.style.display = 'none';
    dom.playView.style.display = 'grid';
  }

  // ==================== BUY CARDS CHECKOUT VIEW ====================
  function updateBuyViewSummary() {
    if (!buyContext) return;
    const qty = buyContext.qty;
    const maxBuy = buyContext.maxBuy;
    const unitCents = buyContext.info.cardPriceCents;
    const totalCents = qty * unitCents;

    dom.buyQtyValue.textContent = String(qty);
    dom.buyQtyUnit.textContent = qty === 1 ? 'card' : 'cards';
    dom.btnQtyMinus.disabled = qty <= 1;
    dom.btnQtyPlus.disabled = qty >= maxBuy;

    dom.buyTotalFormula.textContent = qty + ' card' + (qty === 1 ? '' : 's') + ' × ' + formatUsdCents(unitCents);
    dom.buyTotalAmount.textContent = formatUsdCents(totalCents);
    dom.btnPayCheckout.textContent = '💳 Pay ' + formatUsdCents(totalCents);
  }

  function showBuyView(info, returnToPlay) {
    exitLandscapeFullscreen();
    const existingCount = (returnToPlay && activeCards.length > 0) ? activeCards.length : 0;
    const maxAllowed = Math.max(1, Math.min(20, Number(info.maxCardsPerPlayer) || 1));
    const maxBuy = Math.max(1, maxAllowed - existingCount);

    buyContext = {
      info: info,
      qty: 1,
      maxBuy: maxBuy,
      existingCount: existingCount,
      returnToPlay: Boolean(returnToPlay)
    };

    dom.buyCodeBadge.textContent = 'GAME ' + info.code;
    dom.buyPricePill.textContent = formatUsdCents(info.cardPriceCents) + ' / card';
    dom.buyGameTitle.textContent = info.gameTitle || info.libraryName || 'Ultimate Bingo Party';

    if (existingCount > 0) {
      dom.buySubtitle.textContent = 'Add additional digital bingo cards to your hand before the round begins.';
      dom.buyExistingNote.textContent = 'You currently have ' + existingCount + ' card' + (existingCount === 1 ? '' : 's') + ' · You can add up to ' + maxBuy + ' more.';
      dom.buyExistingNote.style.display = 'block';
      dom.buyQtyMaxHint.textContent = 'Up to ' + maxBuy + ' additional card' + (maxBuy === 1 ? '' : 's') + ' (' + maxAllowed + ' max total)';
      dom.btnBuyBack.textContent = '← Back to My Cards';
    } else {
      dom.buySubtitle.textContent = 'Choose how many digital bingo cards you would like to purchase for this round.';
      dom.buyExistingNote.style.display = 'none';
      dom.buyQtyMaxHint.textContent = maxAllowed === 1
        ? '1 card per player for this game'
        : ('Up to ' + maxAllowed + ' cards per player');
      dom.btnBuyBack.textContent = '← Enter Different Code';
    }

    dom.buyPaymentNotice.classList.remove('highlighted');
    dom.buyPaymentNotice.textContent = 'Payment processing is not connected yet — this checkout button is a placeholder.';
    updateBuyViewSummary();

    dom.joinView.style.display = 'none';
    dom.playView.style.display = 'none';
    dom.buyView.style.display = 'flex';
  }

  async function refreshResumePrompt() {
    const checkId = ++resumePromptCheckId;
    dom.resumeBox.style.display = 'none';

    let lastCode;
    let saved;
    try {
      lastCode = sanitizeCode(localStorage.getItem(LAST_CODE_KEY));
      if (lastCode.length < 3) return;
      saved = loadSavedPlayerSession(lastCode);
    } catch (e) {
      return;
    }
    if (!saved || !saved.cards || saved.cards.length === 0) return;

    try {
      const info = await fetchGameInfo(lastCode);
      if (isSessionEndedPayload(info)) {
        removeSavedPlayerSession(lastCode);
        if (sanitizeCode(new URLSearchParams(window.location.search).get('code') || '') === lastCode) {
          showSessionEndedView(lastCode);
        }
        return;
      }
      // Cross-check live heartbeat JSON in case the session was just superseded
      try {
        const hbResp = await fetch(liveHeartbeatUrl(lastCode) + '?t=' + Date.now(), { cache: 'no-store' });
        if (hbResp.status === 404 || hbResp.status === 410) {
          removeSavedPlayerSession(lastCode);
          if (sanitizeCode(new URLSearchParams(window.location.search).get('code') || '') === lastCode) {
            showSessionEndedView(lastCode);
          }
          return;
        }
        if (hbResp.ok) {
          const hb = await hbResp.json().catch(function () { return null; });
          if (isSessionEndedPayload(hb)) {
            removeSavedPlayerSession(lastCode);
            if (sanitizeCode(new URLSearchParams(window.location.search).get('code') || '') === lastCode) {
              showSessionEndedView(lastCode);
            }
            return;
          }
        }
      } catch (hbErr) {}
    } catch (e) {
      if (checkId === resumePromptCheckId && (e.gameNotFound || e.sessionEnded)) {
        removeSavedPlayerSession(lastCode);
        if (sanitizeCode(new URLSearchParams(window.location.search).get('code') || '') === lastCode) {
          showSessionEndedView(lastCode);
        }
      }
      return;
    }

    if (checkId !== resumePromptCheckId) return;
    try {
      if (localStorage.getItem(LAST_CODE_KEY) !== lastCode) return;
    } catch (e) {
      return;
    }
    saved = loadSavedPlayerSession(lastCode);
    if (!saved || !saved.cards || saved.cards.length === 0) return;

    dom.resumeBox.style.display = 'block';
    if (saved.cards.length === 1) {
      dom.btnResumeCard.textContent = 'Resume Card #' + saved.cards[0].seed + ' (Game ' + lastCode + ')';
    } else if (saved.cards.length === 2) {
      dom.btnResumeCard.textContent = 'Resume 2 Cards (#' + saved.cards[0].seed + ', #' + saved.cards[1].seed + ' · Game ' + lastCode + ')';
    } else {
      dom.btnResumeCard.textContent = 'Resume ' + saved.cards.length + ' Cards (Game ' + lastCode + ')';
    }
    dom.btnResumeCard.onclick = function () {
      if (!validatePlayerName()) return;
      const wantLandscape = saved.cards.length === 1 || saved.viewMode === 'single';
      if (wantLandscape) enterLandscapeFullscreen(false);
      joinByCode(lastCode, saved.cards.length >= 2 ? saved.viewMode : undefined);
    };
  }

  function getMergedTemplate(game) {
    const base = Renderer.getDefaultTemplate();
    const raw = (game && game.template && typeof game.template === 'object') ? game.template : {};
    const merged = Object.assign({}, base, raw);
    if (raw.themeId && !raw.cardBgColor && Themes && Themes.getThemeById) {
      Object.assign(merged, Themes.getThemeById(raw.themeId).template);
    }
    merged.templateImages = [];
    merged.freeSpace = game && typeof game.hasFreeSpace === 'boolean' ? game.hasFreeSpace : Boolean(merged.freeSpace);
    if (game && game.columns) {
      merged.columnLabels = Core.resolveColumnShortCodes(game.columns.labels);
      merged.columnColors = Core.resolveColumnColors(game.columns.colors);
    }
    if (!raw.headerTitle && game && game.libraryName) {
      merged.headerTitle = String(game.libraryName).toUpperCase();
    }
    return merged;
  }

  function buildActiveCards(game, issuedSeeds, preferredViewMode) {
    const tpl = getMergedTemplate(game);
    const saved = loadSavedPlayerSession(game.code);
    const savedBySeed = new Map();
    if (saved && Array.isArray(saved.cards)) {
      saved.cards.forEach(function (c) { savedBySeed.set(c.seed >>> 0, c.marked); });
    }

    const items = (game.items || []).map(function (it) {
      return Object.assign({}, it, {
        imageDataUrl: it.imageDataUrl ? resolveAssetUrl(it.imageDataUrl) : ''
      });
    });

    const seedList = Array.isArray(issuedSeeds) && issuedSeeds.length > 0
      ? issuedSeeds.slice(0, 20)
      : [Core.cryptoRandomInt(100000, 999999)];

    activeCards = seedList.map(function (rawSeed) {
      const seed = Number(rawSeed) >>> 0;
      const card = Core.generateCardFromSeed(items, seed, {
        freeSpace: Boolean(tpl.freeSpace),
        freeText: tpl.freeText || 'FREE'
      });
      const markedSet = new Set();
      if (savedBySeed.has(seed)) {
        savedBySeed.get(seed).forEach(function (idx) {
          const n = Number(idx);
          if (Number.isInteger(n) && n >= 0 && n < 25) markedSet.add(n);
        });
      } else if (tpl.freeSpace) {
        markedSet.add(12);
      }
      return { card: card, markedSet: markedSet };
    });

    if (activeCards.length >= 2) {
      if (preferredViewMode === 'single' || preferredViewMode === 'stacked') {
        multiCardViewMode = preferredViewMode;
      } else if (saved && saved.cards && saved.cards.length >= 2 && (saved.viewMode === 'single' || saved.viewMode === 'stacked')) {
        multiCardViewMode = saved.viewMode;
      } else {
        multiCardViewMode = 'stacked';
      }
      activeCardIdx = (saved && saved.activeCardIdx >= 0 && saved.activeCardIdx < activeCards.length) ? saved.activeCardIdx : 0;
    } else {
      multiCardViewMode = 'single';
      activeCardIdx = 0;
    }

    savePlayerSession();
  }

  // ==================== DYNAMIC N-CARD STAGE SLOTS ====================
  function createCardSlotElement(idx) {
    const slot = document.createElement('div');
    slot.className = 'card-slot';
    slot.dataset.slotIndex = String(idx);

    const header = document.createElement('div');
    header.className = 'stacked-card-bar';
    header.style.display = 'none';

    const tag = document.createElement('span');
    tag.className = 'stacked-card-tag';
    tag.textContent = 'Card ' + (idx + 1);

    const seedText = document.createElement('span');
    seedText.className = 'stacked-card-seed';
    seedText.textContent = '#------';

    header.appendChild(tag);
    header.appendChild(seedText);

    const frame = document.createElement('div');
    frame.className = 'card-frame';

    const canvas = document.createElement('canvas');
    canvas.className = 'player-card-canvas';

    const overlay = document.createElement('div');
    overlay.className = 'daub-overlay';
    overlay.setAttribute('aria-label', 'Bingo Card ' + (idx + 1) + ' Squares');

    const winnerStamp = document.createElement('div');
    winnerStamp.className = 'card-winner-stamp';
    winnerStamp.style.display = 'none';
    winnerStamp.setAttribute('aria-label', 'Winning Card');
    const winnerLabel = document.createElement('span');
    winnerLabel.textContent = '🏆 WINNER';
    winnerStamp.appendChild(winnerLabel);

    frame.appendChild(canvas);
    frame.appendChild(overlay);
    frame.appendChild(winnerStamp);
    slot.appendChild(header);
    slot.appendChild(frame);

    return {
      slot: slot,
      header: header,
      tag: tag,
      seedText: seedText,
      frame: frame,
      canvas: canvas,
      overlay: overlay,
      winnerStamp: winnerStamp
    };
  }

  function ensureStageSlots(count) {
    const needed = Math.max(1, count);
    while (stageSlots.length < needed) {
      const obj = createCardSlotElement(stageSlots.length);
      stageSlots.push(obj);
      dom.cardsStage.appendChild(obj.slot);
    }
    for (let i = 0; i < stageSlots.length; i++) {
      stageSlots[i].slot.style.display = i < needed ? 'flex' : 'none';
    }
  }

  async function renderCardIntoSlot(slotObj, cardEntry, cw, ch, tpl, shouldRotate, cardLabelPrefix) {
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    slotObj.canvas.width = Math.round(cw * dpr);
    slotObj.canvas.height = Math.round(ch * dpr);
    slotObj.canvas.style.width = cw + 'px';
    slotObj.canvas.style.height = ch + 'px';
    slotObj.frame.style.width = cw + 'px';
    slotObj.frame.style.height = ch + 'px';
    slotObj.frame.classList.toggle('is-rotated', Boolean(shouldRotate));

    const ctx = slotObj.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    await Renderer.renderCard(ctx, cardEntry.card, tpl, 0, 0, cw, ch, {
      showDesignGuides: false
    });

    const cellsRect = Renderer.getCellsRect(cw, ch, tpl);
    const stampSize = Math.max(12, Math.floor(Math.min(cellsRect.w / 5, cellsRect.h / 5) * 0.78));
    slotObj.overlay.style.left = cellsRect.x + 'px';
    slotObj.overlay.style.top = cellsRect.y + 'px';
    slotObj.overlay.style.width = cellsRect.w + 'px';
    slotObj.overlay.style.height = cellsRect.h + 'px';
    slotObj.overlay.style.setProperty('--daub-size', stampSize + 'px');

    const colLabels = Renderer.getColumnLabels(tpl);
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 25; i++) {
      const cell = cardEntry.card.cells[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      const isMarked = cardEntry.markedSet.has(i);
      btn.className = 'daub-cell' + (isMarked ? ' marked' : '');
      btn.setAttribute('aria-pressed', isMarked ? 'true' : 'false');
      const colLabel = (cell.column >= 1 && cell.column <= 5) ? colLabels[cell.column - 1] : ('Col ' + cell.column);
      btn.setAttribute('aria-label', cardLabelPrefix + (cell.isFree ? 'FREE space' : (colLabel + ', ' + cell.label)));

      const stamp = document.createElement('span');
      stamp.className = 'daub-stamp';
      btn.appendChild(stamp);

      btn.addEventListener('click', function () {
        if (cardEntry.markedSet.has(i)) {
          cardEntry.markedSet.delete(i);
          btn.classList.remove('marked');
          btn.setAttribute('aria-pressed', 'false');
        } else {
          cardEntry.markedSet.add(i);
          btn.classList.add('marked');
          btn.setAttribute('aria-pressed', 'true');
        }
        savePlayerSession();
      });

      frag.appendChild(btn);
    }

    slotObj.overlay.innerHTML = '';
    slotObj.overlay.appendChild(frag);
    if (slotObj.winnerStamp) {
      slotObj.winnerStamp.style.display = wonSeeds.has(cardEntry.card.seed >>> 0) ? 'flex' : 'none';
    }
  }

  function syncPlayToolbarUI() {
    const count = activeCards.length;
    const hasMulti = count >= 2;
    const isStacked = hasMulti && multiCardViewMode === 'stacked';
    document.body.classList.toggle('single-card-mode', count < 2);

    dom.cardPagerGroup.style.display = (hasMulti && !isStacked) ? '' : 'none';
    if (hasMulti) {
      const curWon = activeCards[activeCardIdx] && wonSeeds.has(activeCards[activeCardIdx].card.seed >>> 0);
      dom.cardPagerText.textContent = (curWon ? '🏆 ' : '') + (activeCardIdx + 1) + ' / ' + count;
      dom.cardPagerText.classList.toggle('is-winner', Boolean(curWon));
    }

    if (hasMulti) {
      dom.btnToggleMultiCardView.style.display = '';
      dom.btnToggleMultiCardView.textContent = isStacked ? '⛶ 1-at-a-Time' : ('⇅ Stack All (' + count + ')');
      dom.btnToggleMultiCardView.title = isStacked
        ? 'Switch to 1-at-a-Time Fullscreen (with Prev/Next)'
        : 'Switch to Vertical Stacked View (scroll through all ' + count + ' cards)';
    } else {
      dom.btnToggleMultiCardView.style.display = 'none';
    }

    const priceCents = activeGame ? (Number(activeGame.cardPriceCents) || 0) : 0;
    const maxAllowed = activeGame ? Math.max(1, Number(activeGame.maxCardsPerPlayer) || 1) : 1;
    const canBuyMore = Boolean(activeGame && priceCents > 0 && !activeGame.started && count < maxAllowed);
    dom.btnBuyMoreCards.style.display = canBuyMore ? '' : 'none';

    updateLandscapeLockButton();

    dom.playCodePill.textContent = 'GAME ' + (activeGame ? activeGame.code : '---');
    if (dom.playNamePill) {
      if (currentPlayerName) {
        dom.playNamePill.textContent = currentPlayerName;
        dom.playNamePill.style.display = '';
      } else {
        dom.playNamePill.style.display = 'none';
      }
    }
    updateBingoButtonState();
  }

  async function renderPlayerCards() {
    if (!activeGame || activeCards.length === 0) return;
    const tpl = getMergedTemplate(activeGame);
    const layout = Renderer.computePageLayout(tpl);
    const cardRatio = layout.cardWIn / layout.cardHIn;

    const count = activeCards.length;
    const hasMulti = count >= 2;
    const isStacked = hasMulti && multiCardViewMode === 'stacked';

    for (let s = 0; s < stageSlots.length; s++) {
      stageSlots[s].frame.style.width = '0px';
      stageSlots[s].frame.style.height = '0px';
      stageSlots[s].frame.classList.remove('is-rotated');
    }

    syncPlayToolbarUI();

    const vpRect = dom.cardViewport.getBoundingClientRect();

    if (isStacked) {
      ensureStageSlots(count);
      const availW = Math.max(200, vpRect.width - 18);

      let cw, ch;
      let needsScroll = count > 2;

      if (count === 2) {
        const availEachH = Math.floor((vpRect.height - 68) / 2);
        if (availEachH >= 150) {
          needsScroll = false;
          if (availW / availEachH >= cardRatio) {
            ch = availEachH;
            cw = Math.floor(ch * cardRatio);
          } else {
            cw = Math.floor(availW);
            ch = Math.floor(cw / cardRatio);
          }
        } else {
          needsScroll = true;
        }
      }

      if (needsScroll) {
        const maxComfortableH = Math.max(240, Math.floor(vpRect.height * 0.68));
        const maxComfortableW = Math.floor(maxComfortableH * cardRatio);
        cw = Math.floor(Math.min(availW, Math.max(360, maxComfortableW)));
        ch = Math.floor(cw / cardRatio);
      }

      dom.cardViewport.classList.toggle('allow-scroll', needsScroll);
      dom.cardsStage.classList.toggle('is-scrollable', needsScroll);

      const tasks = [];
      for (let i = 0; i < count; i++) {
        const slotObj = stageSlots[i];
        const isWon = wonSeeds.has(activeCards[i].card.seed >>> 0);
        slotObj.header.style.display = 'flex';
        slotObj.tag.textContent = (isWon ? '🏆 ' : '') + 'Card ' + (i + 1) + ' of ' + count;
        slotObj.tag.classList.toggle('is-winner', isWon);
        slotObj.seedText.textContent = '#' + activeCards[i].card.seed;
        tasks.push(renderCardIntoSlot(slotObj, activeCards[i], cw, ch, tpl, false, 'Card ' + (i + 1) + ': '));
      }
      await Promise.all(tasks);
      return;
    }

    ensureStageSlots(1);
    dom.cardViewport.classList.remove('allow-scroll');
    dom.cardsStage.classList.remove('is-scrollable');
    stageSlots[0].header.style.display = 'none';

    const rawW = Math.max(160, vpRect.width - 14);
    const rawH = Math.max(160, vpRect.height - 14);
    if (rawW > rawH * 1.05 && manualRotate90) {
      manualRotate90 = false;
    }

    const shouldRotate = manualRotate90;
    const availW = shouldRotate ? rawH : rawW;
    const availH = shouldRotate ? rawW : rawH;

    let cw, ch;
    if (availW / availH >= cardRatio) {
      ch = Math.floor(availH);
      cw = Math.floor(ch * cardRatio);
    } else {
      cw = Math.floor(availW);
      ch = Math.floor(cw / cardRatio);
    }

    if (activeCardIdx < 0 || activeCardIdx >= count) activeCardIdx = 0;
    const currentEntry = activeCards[activeCardIdx];
    const prefix = hasMulti ? ('Card ' + (activeCardIdx + 1) + ': ') : '';
    await renderCardIntoSlot(stageSlots[0], currentEntry, cw, ch, tpl, shouldRotate, prefix);
    updateLandscapeLockButton();
  }

  function stepActiveCard(delta) {
    if (activeCards.length < 2) return;
    activeCardIdx = (activeCardIdx + delta + activeCards.length) % activeCards.length;
    savePlayerSession();
    renderPlayerCards();
  }

  // ==================== JOIN & ISSUE FLOW (/api/v1/play/*) ====================
  async function fetchGameInfo(code) {
    const resp = await fetch(apiUrl('/play/info?code=' + encodeURIComponent(code) + '&_=' + Date.now()), { cache: 'no-store' });
    const data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data.ok || !data.info || isSessionEndedPayload(data) || isSessionEndedPayload(data.info)) {
      const error = new Error((data && data.error) || 'Could not find that game code.');
      error.sessionEnded = resp.status === 404 || resp.status === 410 || isSessionEndedPayload(data) || isSessionEndedPayload(data && data.info);
      error.gameNotFound = error.sessionEnded;
      throw error;
    }
    return data.info;
  }

  async function issueCardsAndOpen(code, savedSeeds, preferredViewMode) {
    if (isEmbeddedHost && hostTokenParam) {
      currentPlayerToken = hostTokenParam;
    } else {
      currentPlayerToken = getOrCreatePlayerToken();
    }
    const typedName = dom.playerNameInput ? dom.playerNameInput.value : '';
    const savedName = (isEmbeddedHost && hostNameParam)
      ? hostNameParam
      : saveStoredPlayerName(typedName || loadStoredPlayerName());

    const resp = await fetch(apiUrl('/play/issue-card'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        code: code,
        existingSeeds: savedSeeds,
        displayName: savedName,
        playerToken: currentPlayerToken
      })
    });
    const data = await resp.json().catch(function () { return {}; });

    if (data && data.started) {
      exitLandscapeFullscreen();
      showJoinView();
      showGameStartedMessage(data.error);
      return;
    }

    if (data && data.paymentRequired) {
      const info = await fetchGameInfo(code);
      showBuyView(info, false);
      return;
    }

    if (resp.status === 404 || resp.status === 410 || isSessionEndedPayload(data)) {
      showSessionEndedView(code);
      return;
    }

    if (!resp.ok || !data.ok || !data.game || (!Array.isArray(data.seeds) && !data.seed)) {
      throw new Error((data && data.error) || 'Could not find that game code.');
    }

    if (data.playerToken) {
      currentPlayerToken = String(data.playerToken);
      if (!isEmbeddedHost) {
        try { localStorage.setItem(PLAYER_TOKEN_KEY, currentPlayerToken); } catch (e) {}
      }
    }
    if (data.displayName) {
      currentPlayerName = String(data.displayName);
      if (dom.playerNameInput && !dom.playerNameInput.value.trim()) {
        dom.playerNameInput.value = currentPlayerName;
      }
    }

    const issuedSeeds = Array.isArray(data.seeds) && data.seeds.length > 0 ? data.seeds : [data.seed];
    activeGame = data.game;
    currentRound = Math.max(1, Number(data.roundNumber || (activeGame && activeGame.roundNumber) || 1));
    liveDrawnCount = Math.max(0, Number(data.drawnCount !== undefined ? data.drawnCount : (activeGame.drawnCount || 0)));
    liveMinDraws = Math.max(1, Number(data.minDrawsForBingo || activeGame.minDrawsForBingo || (activeGame.hasFreeSpace ? 4 : 5)));
    lastClaimedDraw = -1;
    activeClaimId = null;
    claimSubmitting = false;
    wonSeeds = new Set(Array.isArray(data.wonSeeds) ? data.wonSeeds.map(function (s) { return Number(s) >>> 0; }) : []);
    setClaimStatusBanner('', '');

    buildActiveCards(activeGame, issuedSeeds, preferredViewMode);
    showPlayView();
    startLivePolling();

    if (activeCards.length >= 2 && multiCardViewMode === 'stacked') {
      exitLandscapeFullscreen();
    }

    requestAnimationFrame(function () {
      renderPlayerCards();
    });
  }

  async function joinByCode(rawCode, preferredViewMode) {
    const code = sanitizeCode(rawCode);
    showJoinError('');
    if (code.length < 3) {
      showJoinError('Please enter the 3-letter Game Code shown on the main screen.');
      return;
    }
    if (!validatePlayerName()) return;

    try {
      const u = new URL(window.location.href);
      u.searchParams.set('code', code);
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}

    const saved = loadSavedPlayerSession(code);
    const savedSeeds = saved && saved.cards ? saved.cards.map(function (c) { return c.seed; }) : [];

    dom.btnJoinGame.disabled = true;
    dom.btnJoinGame.textContent = 'Loading…';

    try {
      if (savedSeeds.length > 0) {
        await issueCardsAndOpen(code, savedSeeds, preferredViewMode);
        return;
      }

      const info = await fetchGameInfo(code);
      if (info.started) {
        exitLandscapeFullscreen();
        showJoinView();
        showGameStartedMessage('This game has started, please be patient until the next round is ready to begin.');
        return;
      }

      if (info.cardPriceCents > 0) {
        showBuyView(info, false);
        return;
      }

      await issueCardsAndOpen(code, [], preferredViewMode);
    } catch (err) {
      if (err && err.sessionEnded) {
        showSessionEndedView(code);
        return;
      }
      exitLandscapeFullscreen();
      showJoinError(err.message);
      showJoinView();
    } finally {
      dom.btnJoinGame.disabled = false;
      dom.btnJoinGame.textContent = 'Get My Bingo Card';
    }
  }

  // ==================== EVENT BINDINGS ====================
  if (dom.btnClaimBingo) {
    dom.btnClaimBingo.addEventListener('click', submitBingoClaim);
  }

  if (dom.btnNewRoundBuy) {
    dom.btnNewRoundBuy.addEventListener('click', async function () {
      const code = (activeGame && activeGame.code) || sanitizeCode(dom.joinCodeInput.value);
      if (!code) {
        showJoinView();
        return;
      }
      try {
        const info = await fetchGameInfo(code);
        showBuyView(info, false);
      } catch (e) {
        showJoinView();
      }
    });
  }

  if (dom.btnNewRoundExit) {
    dom.btnNewRoundExit.addEventListener('click', function () {
      handleExplicitExit(true);
    });
  }

  if (dom.btnJoinAnotherGame) {
    dom.btnJoinAnotherGame.addEventListener('click', function () {
      dom.joinCodeInput.value = '';
      showJoinError('');
      showJoinView();
    });
  }

  if (dom.playerNameInput) {
    dom.playerNameInput.addEventListener('input', function () {
      if (dom.playerNameInput.value.trim()) {
        dom.playerNameInput.classList.remove('is-required');
        dom.playerNameInput.removeAttribute('aria-invalid');
        if (dom.joinError.textContent === PLAYER_NAME_REQUIRED_MESSAGE) {
          showJoinError('');
        }
      }
      saveStoredPlayerName(dom.playerNameInput.value);
    });
  }

  function handleExplicitExit(skipConfirm) {
    const isPaid = Boolean(activeGame && (Number(activeGame.cardPriceCents) || 0) > 0);
    if (!skipConfirm) {
      const msg = isPaid
        ? 'Exit this paid game? You will be removed from the active player list.'
        : 'Exit this game? Your name will be removed from the active player list.';
      if (!window.confirm(msg)) {
        return;
      }
    }
    sendLeaveBeacon('leave');
    stopLivePolling();
    stopClaimPolling();
    if (activeGame && activeGame.code) {
      try { localStorage.removeItem(STORAGE_PREFIX + activeGame.code); } catch (e) {}
    }
    try { localStorage.removeItem(LAST_CODE_KEY); } catch (e) {}
    activeGame = null;
    activeCards = [];
    activeClaimId = null;
    claimSubmitting = false;
    lastClaimedDraw = -1;
    wonSeeds = new Set();
    setClaimStatusBanner('', '');
    exitLandscapeFullscreen();
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('code');
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}
    dom.joinCodeInput.value = '';
    showJoinView();
  }

  window.addEventListener('pagehide', function () {
    if (activeGame && (Number(activeGame.cardPriceCents) || 0) === 0) {
      sendLeaveBeacon('away');
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (!activeGame || (Number(activeGame.cardPriceCents) || 0) > 0) return;
    if (document.visibilityState === 'visible') {
      sendLeaveBeacon('back');
      pollLiveHeartbeatOnce();
    } else {
      sendLeaveBeacon('away');
    }
  });

  dom.joinForm.addEventListener('submit', function (e) {
    e.preventDefault();
    const code = sanitizeCode(dom.joinCodeInput.value);
    if (code.length >= 3) {
      if (!validatePlayerName()) return;
      const saved = loadSavedPlayerSession(code);
      const savedStacked = Boolean(saved && saved.cards.length >= 2 && saved.viewMode === 'stacked');
      if (!savedStacked) {
        enterLandscapeFullscreen(false);
      } else {
        exitLandscapeFullscreen();
      }
    }
    joinByCode(dom.joinCodeInput.value);
  });

  if (dom.btnJoinAsDisplay) {
    dom.btnJoinAsDisplay.addEventListener('click', function () {
      const code = sanitizeCode(dom.joinCodeInput.value);
      window.location.href = code.length >= 3
        ? ('display/?code=' + encodeURIComponent(code))
        : 'display/';
    });
  }

  dom.joinCodeInput.addEventListener('input', function () {
    dom.joinCodeInput.value = sanitizeCode(dom.joinCodeInput.value);
  });

  if (dom.btnRetryJoin) {
    dom.btnRetryJoin.addEventListener('click', function () {
      const code = sanitizeCode(dom.joinCodeInput.value);
      if (code.length >= 3) {
        if (!validatePlayerName()) return;
        const saved = loadSavedPlayerSession(code);
        const savedStacked = Boolean(saved && saved.cards.length >= 2 && saved.viewMode === 'stacked');
        if (!savedStacked) enterLandscapeFullscreen(false);
        joinByCode(code);
      } else {
        window.location.reload();
      }
    });
  }

  dom.btnQtyMinus.addEventListener('click', function () {
    if (!buyContext || buyContext.qty <= 1) return;
    buyContext.qty -= 1;
    updateBuyViewSummary();
  });

  dom.btnQtyPlus.addEventListener('click', function () {
    if (!buyContext || buyContext.qty >= buyContext.maxBuy) return;
    buyContext.qty += 1;
    updateBuyViewSummary();
  });

  dom.btnPayCheckout.addEventListener('click', async function () {
    if (!buyContext) return;
    dom.btnPayCheckout.disabled = true;
    dom.buyPaymentNotice.classList.remove('highlighted');
    dom.buyPaymentNotice.textContent = 'Starting secure checkout…';
    try {
      const resp = await fetch(API_BASE + '/play/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: buyContext.code,
          playerToken: currentPlayerToken,
          displayName: currentPlayerName || (dom.playerNameInput ? dom.playerNameInput.value.trim() : '') || 'Player',
          quantity: buyContext.qty
        })
      });
      const data = await resp.json().catch(function () { return {}; });
      if (data && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      if (data && data.stripeNotConfigured) {
        dom.buyPaymentNotice.classList.add('highlighted');
        dom.buyPaymentNotice.textContent = data.error || 'Payment processing is not configured on this server yet.';
        return;
      }
      dom.buyPaymentNotice.classList.add('highlighted');
      dom.buyPaymentNotice.textContent = (data && data.error) || 'Could not start checkout.';
    } catch (err) {
      dom.buyPaymentNotice.classList.add('highlighted');
      dom.buyPaymentNotice.textContent = 'Network error starting checkout. Please try again.';
    } finally {
      dom.btnPayCheckout.disabled = false;
    }
  });

  dom.btnBuyBack.addEventListener('click', function () {
    if (buyContext && buyContext.returnToPlay && activeGame && activeCards.length > 0) {
      showPlayView();
      requestAnimationFrame(renderPlayerCards);
      return;
    }
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('code');
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}
    showJoinView();
  });

  dom.btnPrevCard.addEventListener('click', function () { stepActiveCard(-1); });
  dom.btnNextCard.addEventListener('click', function () { stepActiveCard(1); });

  window.addEventListener('keydown', function (e) {
    if (dom.playView.style.display === 'none') return;
    if (activeCards.length < 2 || multiCardViewMode !== 'single') return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepActiveCard(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepActiveCard(1);
    }
  });

  dom.btnToggleMultiCardView.addEventListener('click', function () {
    if (activeCards.length < 2) return;
    if (multiCardViewMode === 'stacked') {
      multiCardViewMode = 'single';
      savePlayerSession();
      if (!isEmbeddedHost) {
        enterLandscapeFullscreen(false).then(function () {
          scheduleResizeRender();
        });
      }
      renderPlayerCards();
    } else {
      multiCardViewMode = 'stacked';
      savePlayerSession();
      if (!isEmbeddedHost) {
        exitLandscapeFullscreen();
      }
      renderPlayerCards();
    }
  });

  dom.btnBuyMoreCards.addEventListener('click', function () {
    if (!activeGame) return;
    showBuyView({
      code: activeGame.code,
      gameTitle: activeGame.gameTitle || activeGame.libraryName || 'Ultimate Bingo Party',
      libraryName: activeGame.libraryName || 'Ultimate Bingo Party',
      started: Boolean(activeGame.started),
      cardPriceCents: Number(activeGame.cardPriceCents) || 0,
      maxCardsPerPlayer: Number(activeGame.maxCardsPerPlayer) || 1
    }, true);
  });

  if (dom.btnLockLandscape) {
    dom.btnLockLandscape.addEventListener('click', function () {
      if (!activeGame || activeCards.length === 0) return;
      if (supportsNativeLandscapeLock()) {
        const inFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        if (inFs) {
          exitLandscapeFullscreen();
        } else {
          enterLandscapeFullscreen(true).then(function () {
            scheduleResizeRender();
          });
        }
      } else {
        manualRotate90 = !manualRotate90;
        renderPlayerCards();
      }
    });
  }

  dom.btnLeaveGame.addEventListener('click', function () {
    handleExplicitExit(false);
  });

  let resizeTimer = null;
  let orientSettleTimer = null;
  function scheduleResizeRender() {
    if (dom.playView.style.display === 'none') return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderPlayerCards, 100);
  }
  window.addEventListener('resize', scheduleResizeRender);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleResizeRender);
  }
  window.addEventListener('orientationchange', function () {
    manualRotate90 = false;
    scheduleResizeRender();
    clearTimeout(orientSettleTimer);
    orientSettleTimer = setTimeout(renderPlayerCards, 360);
  });
  if (window.screen && window.screen.orientation && typeof window.screen.orientation.addEventListener === 'function') {
    window.screen.orientation.addEventListener('change', function () {
      scheduleResizeRender();
      clearTimeout(orientSettleTimer);
      orientSettleTimer = setTimeout(renderPlayerCards, 360);
    });
  }
  document.addEventListener('fullscreenchange', function () {
    if (!document.fullscreenElement) {
      isLandscapeLocked = false;
      try {
        if (window.screen && window.screen.orientation && typeof window.screen.orientation.unlock === 'function') {
          window.screen.orientation.unlock();
        }
      } catch (e) {}
    }
    updateLandscapeLockButton();
    scheduleResizeRender();
    clearTimeout(orientSettleTimer);
    orientSettleTimer = setTimeout(renderPlayerCards, 320);
  });

  // Native-to-WebView bridge functions for embedded host mode
  window.__setHostPaused = function (paused) {
    isHostPaused = Boolean(paused);
    updateBingoButtonState();
  };
  window.__syncHostWonSeeds = function (seeds) {
    if (Array.isArray(seeds) && seeds.length > 0) {
      applyWonSeedsFromServer(seeds, null);
    }
  };

  // Bootstrap
  const params = new URLSearchParams(window.location.search);
  isEmbeddedHost = params.get('embedded') === '1';
  hostTokenParam = (params.get('hostToken') || '').trim();
  hostNameParam = (params.get('hostName') || '').trim();

  if (isEmbeddedHost) {
    document.body.classList.add('embedded-host');
    if (hostTokenParam) {
      currentPlayerToken = hostTokenParam;
    } else {
      currentPlayerToken = getOrCreatePlayerToken();
    }
    if (hostNameParam) {
      currentPlayerName = hostNameParam;
      if (dom.playerNameInput) dom.playerNameInput.value = hostNameParam;
    }
  } else {
    currentPlayerToken = getOrCreatePlayerToken();
  }
  updateLandscapeLockButton();

  const urlCode = sanitizeCode(params.get('code') || '');
  if (urlCode.length >= 3) {
    dom.joinCodeInput.value = urlCode;
  }

  const checkoutSuccess = params.get('checkoutSuccess') === '1';
  const checkoutOrderId = parseInt(params.get('orderId') || '0', 10);

  if (checkoutSuccess && checkoutOrderId > 0 && urlCode.length >= 3) {
    showJoinView();
    showJoinError('');
    (async function pollOrder() {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        try {
          const resp = await fetch(
            API_BASE + '/play/order-status?code=' + encodeURIComponent(urlCode) +
            '&orderId=' + encodeURIComponent(String(checkoutOrderId)) +
            '&playerToken=' + encodeURIComponent(currentPlayerToken)
          );
          const data = await resp.json().catch(function () { return {}; });
          if (resp.ok && data.status === 'paid' && Array.isArray(data.seeds) && data.seeds.length > 0) {
            try {
              const u = new URL(window.location.href);
              u.searchParams.delete('checkoutSuccess');
              u.searchParams.delete('orderId');
              u.searchParams.delete('checkoutCanceled');
              window.history.replaceState({}, '', u.toString());
            } catch (e) {}
            await issueCardsAndOpen(urlCode, data.seeds, null);
            return;
          }
        } catch (e) {}
        await new Promise(function (r) { setTimeout(r, 1200); });
      }
      showJoinError('Payment received — confirming your card(s). Tap Join Game in a moment to open them.');
    })();
  } else if (isEmbeddedHost && urlCode.length >= 3 && hostTokenParam) {
    const saved = loadSavedPlayerSession(urlCode);
    issueCardsAndOpen(urlCode, [], saved ? saved.viewMode : null).catch(function (err) {
      showJoinError((err && err.message) || 'Could not load your bingo card.');
      showJoinView();
    });
  } else {
    showJoinView();
  }
})();
