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
  const DAUBER_KEY = 'bingo-studio-v2-dauber';

  const dom = {
    joinView: document.getElementById('joinView'),
    joinForm: document.getElementById('joinForm'),
    joinCodeInput: document.getElementById('joinCodeInput'),
    btnJoinGame: document.getElementById('btnJoinGame'),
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

    playView: document.getElementById('playView'),
    playCodePill: document.getElementById('playCodePill'),
    cardPagerGroup: document.getElementById('cardPagerGroup'),
    btnPrevCard: document.getElementById('btnPrevCard'),
    cardPagerText: document.getElementById('cardPagerText'),
    btnNextCard: document.getElementById('btnNextCard'),
    btnToggleMultiCardView: document.getElementById('btnToggleMultiCardView'),
    btnBuyMoreCards: document.getElementById('btnBuyMoreCards'),
    btnLockLandscape: document.getElementById('btnLockLandscape'),
    btnClearDaubs: document.getElementById('btnClearDaubs'),
    btnLeaveGame: document.getElementById('btnLeaveGame'),
    cardViewport: document.getElementById('cardViewport'),
    cardsStage: document.getElementById('cardsStage'),
    playerSeedLabel: document.getElementById('playerSeedLabel'),
    playerSeedValue: document.getElementById('playerSeedValue')
  };

  let activeGame = null;
  let activeCards = [];
  let activeCardIdx = 0;
  let multiCardViewMode = 'stacked';
  let stageSlots = [];
  let buyContext = null;
  let manualRotate90 = false;
  let isLandscapeLocked = false;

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
    const inFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (supportsNativeLandscapeLock()) {
      const locked = inFs && isLandscapeLocked;
      btn.classList.toggle('active', locked);
      btn.textContent = inFs ? '✕ Exit Full' : '⛶ Landscape';
      btn.title = inFs ? 'Exit landscape fullscreen' : 'Lock screen in landscape fullscreen';
    } else {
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
    dom.buyView.style.display = 'none';
    dom.playView.style.display = 'none';
    dom.joinView.style.display = 'flex';
    refreshResumePrompt();
    setTimeout(function () { dom.joinCodeInput.focus(); }, 30);
  }

  function showPlayView() {
    dom.joinView.style.display = 'none';
    dom.buyView.style.display = 'none';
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
    dom.buyGameTitle.textContent = info.gameTitle || info.libraryName || 'Bingo Studio';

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

  function refreshResumePrompt() {
    try {
      const lastCode = localStorage.getItem(LAST_CODE_KEY);
      if (!lastCode) {
        dom.resumeBox.style.display = 'none';
        return;
      }
      const saved = loadSavedPlayerSession(lastCode);
      if (!saved || !saved.cards || saved.cards.length === 0) {
        dom.resumeBox.style.display = 'none';
        return;
      }
      dom.resumeBox.style.display = 'block';
      if (saved.cards.length === 1) {
        dom.btnResumeCard.textContent = 'Resume Card #' + saved.cards[0].seed + ' (Game ' + lastCode + ')';
      } else if (saved.cards.length === 2) {
        dom.btnResumeCard.textContent = 'Resume 2 Cards (#' + saved.cards[0].seed + ', #' + saved.cards[1].seed + ' · Game ' + lastCode + ')';
      } else {
        dom.btnResumeCard.textContent = 'Resume ' + saved.cards.length + ' Cards (Game ' + lastCode + ')';
      }
      dom.btnResumeCard.onclick = function () {
        const wantLandscape = saved.cards.length === 1 || saved.viewMode === 'single';
        if (wantLandscape) enterLandscapeFullscreen(false);
        joinByCode(lastCode, saved.cards.length >= 2 ? saved.viewMode : undefined);
      };
    } catch (e) {
      dom.resumeBox.style.display = 'none';
    }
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

    frame.appendChild(canvas);
    frame.appendChild(overlay);
    slot.appendChild(header);
    slot.appendChild(frame);

    return {
      slot: slot,
      header: header,
      tag: tag,
      seedText: seedText,
      frame: frame,
      canvas: canvas,
      overlay: overlay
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
  }

  function syncPlayToolbarUI() {
    const count = activeCards.length;
    const hasMulti = count >= 2;
    const isStacked = hasMulti && multiCardViewMode === 'stacked';

    dom.cardPagerGroup.style.display = (hasMulti && !isStacked) ? '' : 'none';
    if (hasMulti) {
      dom.cardPagerText.textContent = (activeCardIdx + 1) + ' / ' + count;
    }

    if (hasMulti) {
      dom.btnToggleMultiCardView.style.display = '';
      dom.btnToggleMultiCardView.textContent = isStacked ? '⛶ 1-at-a-Time' : ('⇅ Stack All (' + count + ')');
      dom.btnToggleMultiCardView.title = isStacked
        ? 'Switch to Landscape Fullscreen (1 card at a time with Prev/Next)'
        : 'Switch to Vertical Stacked View (scroll through all ' + count + ' cards)';
    } else {
      dom.btnToggleMultiCardView.style.display = 'none';
    }

    const priceCents = activeGame ? (Number(activeGame.cardPriceCents) || 0) : 0;
    const maxAllowed = activeGame ? Math.max(1, Number(activeGame.maxCardsPerPlayer) || 1) : 1;
    const canBuyMore = Boolean(activeGame && priceCents > 0 && !activeGame.started && count < maxAllowed);
    dom.btnBuyMoreCards.style.display = canBuyMore ? '' : 'none';

    dom.btnLockLandscape.style.display = isStacked ? 'none' : '';
    updateLandscapeLockButton();

    dom.playCodePill.textContent = 'GAME ' + (activeGame ? activeGame.code : '---');

    if (isStacked) {
      dom.playerSeedLabel.textContent = 'Your Cards';
      if (count === 2) {
        dom.playerSeedValue.textContent = '#' + activeCards[0].card.seed + ' · #' + activeCards[1].card.seed;
      } else {
        dom.playerSeedValue.textContent = count + ' Cards';
      }
    } else if (hasMulti) {
      dom.playerSeedLabel.textContent = 'Card ' + (activeCardIdx + 1) + ' of ' + count;
      dom.playerSeedValue.textContent = String(activeCards[activeCardIdx].card.seed);
    } else if (activeCards[0]) {
      dom.playerSeedLabel.textContent = 'Your Card #';
      dom.playerSeedValue.textContent = String(activeCards[0].card.seed);
    }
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
        slotObj.header.style.display = 'flex';
        slotObj.tag.textContent = 'Card ' + (i + 1) + ' of ' + count;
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
    const resp = await fetch(apiUrl('/play/info?code=' + encodeURIComponent(code)), { cache: 'no-store' });
    const data = await resp.json();
    if (!resp.ok || !data.ok || !data.info) {
      throw new Error((data && data.error) || 'Could not find that game code.');
    }
    return data.info;
  }

  async function issueCardsAndOpen(code, savedSeeds, preferredViewMode) {
    const resp = await fetch(apiUrl('/play/issue-card'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        code: code,
        existingSeeds: savedSeeds
      })
    });
    const data = await resp.json();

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

    if (!resp.ok || !data.ok || !data.game || (!Array.isArray(data.seeds) && !data.seed)) {
      throw new Error((data && data.error) || 'Could not find that game code.');
    }

    const issuedSeeds = Array.isArray(data.seeds) && data.seeds.length > 0 ? data.seeds : [data.seed];
    activeGame = data.game;
    buildActiveCards(activeGame, issuedSeeds, preferredViewMode);
    showPlayView();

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
      exitLandscapeFullscreen();
      showJoinError(err.message);
      showJoinView();
    } finally {
      dom.btnJoinGame.disabled = false;
      dom.btnJoinGame.textContent = 'Get My Bingo Card';
    }
  }

  function setupDauberPalette() {
    const dots = document.querySelectorAll('.dauber-dot');
    function applyDot(dot, save) {
      dots.forEach(function (d) { d.classList.remove('active'); });
      dot.classList.add('active');
      document.documentElement.style.setProperty('--dauber-fill', dot.dataset.color);
      document.documentElement.style.setProperty('--dauber-ring', dot.dataset.ring);
      if (save) {
        try { localStorage.setItem(DAUBER_KEY, dot.dataset.ring); } catch (e) {}
      }
    }

    let savedRing = null;
    try { savedRing = localStorage.getItem(DAUBER_KEY); } catch (e) {}
    dots.forEach(function (dot) {
      if (savedRing && dot.dataset.ring === savedRing) {
        applyDot(dot, false);
      }
      dot.addEventListener('click', function () { applyDot(dot, true); });
    });
  }

  // ==================== EVENT BINDINGS ====================
  dom.joinForm.addEventListener('submit', function (e) {
    e.preventDefault();
    const code = sanitizeCode(dom.joinCodeInput.value);
    if (code.length >= 3) {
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

  dom.joinCodeInput.addEventListener('input', function () {
    dom.joinCodeInput.value = sanitizeCode(dom.joinCodeInput.value);
  });

  if (dom.btnRetryJoin) {
    dom.btnRetryJoin.addEventListener('click', function () {
      const code = sanitizeCode(dom.joinCodeInput.value);
      if (code.length >= 3) {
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

  dom.btnPayCheckout.addEventListener('click', function () {
    if (!buyContext) return;
    dom.buyPaymentNotice.classList.add('highlighted');
    dom.buyPaymentNotice.textContent = 'Payment processing is not connected yet — no charge was made.';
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
      enterLandscapeFullscreen(false).then(function () {
        scheduleResizeRender();
      });
      renderPlayerCards();
    } else {
      multiCardViewMode = 'stacked';
      savePlayerSession();
      exitLandscapeFullscreen();
      renderPlayerCards();
    }
  });

  dom.btnBuyMoreCards.addEventListener('click', function () {
    if (!activeGame) return;
    showBuyView({
      code: activeGame.code,
      gameTitle: activeGame.gameTitle || activeGame.libraryName || 'Bingo Studio',
      libraryName: activeGame.libraryName || 'Bingo Studio',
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

  dom.btnClearDaubs.addEventListener('click', function () {
    if (!activeGame || activeCards.length === 0) return;
    const n = activeCards.length;
    const msg = n > 1
      ? ('Clear all daubed marks on all ' + n + ' cards for a new round?')
      : 'Clear all daubed marks on this card for a new round?';
    if (!window.confirm(msg)) return;
    const tpl = getMergedTemplate(activeGame);
    activeCards.forEach(function (entry) {
      entry.markedSet = new Set();
      if (tpl.freeSpace) entry.markedSet.add(12);
    });
    savePlayerSession();
    renderPlayerCards();
  });

  dom.btnLeaveGame.addEventListener('click', function () {
    exitLandscapeFullscreen();
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('code');
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}
    dom.joinCodeInput.value = '';
    showJoinView();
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

  // Bootstrap
  setupDauberPalette();
  updateLandscapeLockButton();
  refreshResumePrompt();

  const params = new URLSearchParams(window.location.search);
  const urlCode = sanitizeCode(params.get('code') || '');
  if (urlCode.length >= 3) {
    dom.joinCodeInput.value = urlCode;
    const existing = loadSavedPlayerSession(urlCode);
    joinByCode(urlCode, (existing && existing.cards.length >= 2) ? existing.viewMode : undefined);
  } else {
    showJoinView();
  }
})();
