/**
 * Custom Bingo Studio — Second-Screen Audience Display Controller
 *
 * Renders:
 *  - Left stage (default 50%): Most recently drawn picture with label overlaid on top + Column 1-5 badge
 *  - Draggable divider (20%-80%, double-click to reset to 50/50)
 *  - Right board (default 50%): All library labels across 5 columns (black = uncalled, rainbow pastel = called)
 *  - Bottom bar: 5 most recent calls, ordered most-recent on the furthest left
 *  - Full-screen configurable flashing BINGO / No-Bingo overlay + single-screen Verify modal
 *
 * Keyboard Shortcuts (works in both 2-screen synced mode & 1-screen standalone mode):
 *  - "+" (or "=" / Numpad +): Draw Next (and dismiss any active BINGO/No-Bingo overlay)
 *  - "v": Open Verify Card modal
 *  - "x": Reset game (clears drawn calls & overlay)
 *  - "Esc": Close Verify modal or dismiss overlay
 */
(function () {
  'use strict';

  const dom = {
    title: document.getElementById('displayTitle'),
    counter: document.getElementById('displayCounter'),
    gameCodeBadge: document.getElementById('displayGameCodeBadge'),
    gameCodeUrl: document.getElementById('displayJoinUrl'),
    gameCodeVal: document.getElementById('displayGameCodeVal'),
    displayGrid: document.getElementById('displayGrid'),
    splitDivider: document.getElementById('splitDivider'),
    stageBox: document.getElementById('stageBox'),
    stageWaiting: document.getElementById('stageWaiting'),
    stageWaitingDefault: document.getElementById('stageWaitingDefault'),
    stageJoinQrWrap: document.getElementById('stageJoinQrWrap'),
    stageJoinQrBox: document.getElementById('stageJoinQrBox'),
    stageJoinQrUrl: document.getElementById('stageJoinQrUrl'),
    stageJoinQrCode: document.getElementById('stageJoinQrCode'),
    stageLobbyPlayersWrap: document.getElementById('stageLobbyPlayersWrap'),
    stageLobbyPlayersHeading: document.getElementById('stageLobbyPlayersHeading'),
    stageLobbyPlayersList: document.getElementById('stageLobbyPlayersList'),
    stageBackdrop: document.getElementById('stageBackdrop'),
    stageImageWrap: document.getElementById('stageImageWrap'),
    stageImage: document.getElementById('stageImage'),
    stageOverlay: document.getElementById('stageOverlay'),
    stageColumnBadge: document.getElementById('stageColumnBadge'),
    stageNumberBadge: document.getElementById('stageNumberBadge'),
    stageLabel: document.getElementById('stageLabel'),
    boardColumns: document.getElementById('boardColumns'),
    boardPlayersPanel: document.getElementById('boardPlayersPanel'),
    boardPlayersHeading: document.getElementById('boardPlayersHeading'),
    boardPlayersList: document.getElementById('boardPlayersList'),
    boardPlayersEmpty: document.getElementById('boardPlayersEmpty'),
    recentCallsTrack: document.getElementById('recentCallsTrack'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),
    resultOverlay: document.getElementById('resultOverlay'),
    resultOverlayPlayer: document.getElementById('resultOverlayPlayer'),
    resultOverlayTitle: document.getElementById('resultOverlayTitle'),
    resultOverlayDetail: document.getElementById('resultOverlayDetail'),
    resultOverlayHints: document.getElementById('resultOverlayHints'),
    roundSummaryOverlay: document.getElementById('roundSummaryOverlay'),
    roundSummaryHeading: document.getElementById('roundSummaryHeading'),
    roundSummaryList: document.getElementById('roundSummaryList'),
    pauseOverlay: document.getElementById('pauseOverlay'),
    verifyModalBackdrop: document.getElementById('verifyModalBackdrop'),
    modalCloseBtn: document.getElementById('modalCloseBtn'),
    modalSeedInput: document.getElementById('modalSeedInput'),
    modalVerifyBtn: document.getElementById('modalVerifyBtn'),
    modalInlineFeedback: document.getElementById('modalInlineFeedback'),
    autoDrawTimerWrap: document.getElementById('autoDrawTimerWrap'),
    autoDrawTimerFill: document.getElementById('autoDrawTimerFill'),
    displayJoinOverlay: document.getElementById('displayJoinOverlay'),
    displayJoinForm: document.getElementById('displayJoinForm'),
    displayCodeInput: document.getElementById('displayCodeInput'),
    displayJoinBtn: document.getElementById('displayJoinBtn'),
    displayJoinError: document.getElementById('displayJoinError')
  };

  let lastRenderedDrawKey = null;
  let lastSeenCallKey = null;
  let currentCallShownAtMs = 0;
  let labelRevealCheckTimer = null;
  let autoDrawTimerMeta = { active: false, paused: false, durationMs: 0, remainingMs: 0, startPerfMs: 0, nextAtMs: 0 };
  let lastRenderedQrUrl = null;
  let lastState = null;
  const preloadedImageUrls = new Set();
  let receivedCallerState = false;
  let lastCallerContactTs = 0;
  let overlayTimerA = null;
  let overlayTimerB = null;
  let currentRoundSummary = null;
  let currentCustomOverlay = null;
  let currentPauseState = { paused: false, showOverlay: false };

  function clearOverlayTimers() {
    if (overlayTimerA !== null) {
      clearTimeout(overlayTimerA);
      overlayTimerA = null;
    }
    if (overlayTimerB !== null) {
      clearTimeout(overlayTimerB);
      overlayTimerB = null;
    }
  }

  // Read optional ?code=XXXX directly from the display URL (works even across devices/browsers)
  const urlGameCode = (function () {
    try {
      const p = new URLSearchParams(window.location.search);
      const raw = (p.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      return (raw.length >= 3 && raw.length <= 10) ? raw : null;
    } catch (e) {
      return null;
    }
  })();

  function readLocalStorageGameCode() {
    return null;
  }

  // Standalone 1-screen local cache (loaded from IndexedDB)
  let localLib = null;
  let localGameState = { libraryId: null, drawnKeys: [] };
  let localDisplayConfig = {};
  let localFreeSpace = true;
  let localOverlayState = null;
  let localPublishedGame = null;

  function isCallerConnected() {
    return (Date.now() - lastCallerContactTs) < 8500;
  }

  let autoDrawRafId = null;

  function stopAutoDrawRaf() {
    if (autoDrawRafId !== null) {
      cancelAnimationFrame(autoDrawRafId);
      autoDrawRafId = null;
    }
  }

  function stopLabelRevealTimer() {
    if (labelRevealCheckTimer !== null) {
      clearInterval(labelRevealCheckTimer);
      labelRevealCheckTimer = null;
    }
  }

  function resolveLabelRevealFlags(st) {
    const cfg = (st && st.displayConfig) || localDisplayConfig || {};
    const showLabel = (st && typeof st.showLabel === 'boolean')
      ? st.showLabel
      : (typeof cfg.showLabel === 'boolean' ? cfg.showLabel : true);
    const waitToShowLabel = (st && typeof st.waitToShowLabel === 'boolean')
      ? st.waitToShowLabel
      : (typeof cfg.waitToShowLabel === 'boolean' ? cfg.waitToShowLabel : false);
    return { showLabel: showLabel, waitToShowLabel: waitToShowLabel };
  }

  function shouldHideCurrentLabel(st, currentItem) {
    if (!currentItem) return false;
    const hasImage = Boolean(currentItem.imageDataUrl && String(currentItem.imageDataUrl).trim() !== '');
    if (!hasImage) return false; // Text-only items always show their label
    const flags = resolveLabelRevealFlags(st);
    if (!flags.showLabel) return true;
    if (!flags.waitToShowLabel) return false;

    const explicitNextAt = Number((st && st.autoDrawNextAtMs) || autoDrawTimerMeta.nextAtMs || 0);
    if (autoDrawTimerMeta.active || explicitNextAt > 0) {
      if (autoDrawTimerMeta.paused || (currentPauseState && currentPauseState.paused)) return true;
      const remainingMs = explicitNextAt > 0
        ? (explicitNextAt - Date.now())
        : (autoDrawTimerMeta.remainingMs - (performance.now() - autoDrawTimerMeta.startPerfMs));
      return remainingMs > 3000;
    }
    if (currentPauseState && currentPauseState.paused) return true;
    if (currentCallShownAtMs <= 0) return false;
    return (Date.now() - currentCallShownAtMs) < 3000;
  }

  function ensureLabelRevealTimer(shouldWait) {
    if (!shouldWait) {
      stopLabelRevealTimer();
      return;
    }
    if (labelRevealCheckTimer !== null) return;
    labelRevealCheckTimer = setInterval(function () {
      if (!lastState || !lastState.currentItem) {
        stopLabelRevealTimer();
        return;
      }
      if (!shouldHideCurrentLabel(lastState, lastState.currentItem)) {
        stopLabelRevealTimer();
        renderState(lastState, { keepTimer: true });
      }
    }, 250);
  }

  function applyAutoDrawTimer(timer) {
    if (!dom.autoDrawTimerWrap || !dom.autoDrawTimerFill) return;
    stopAutoDrawRaf();
    if (!timer || !timer.active || !(Number(timer.durationSec) > 0)) {
      autoDrawTimerMeta = { active: false, paused: false, durationMs: 0, remainingMs: 0, startPerfMs: 0, nextAtMs: 0 };
      dom.autoDrawTimerWrap.style.display = 'none';
      dom.autoDrawTimerFill.classList.remove('is-paused');
      dom.autoDrawTimerFill.style.width = '0%';
      return;
    }
    const durationMs = Number(timer.durationSec) * 1000;
    const remainingMs = Math.max(0, (Number(timer.remainingSec) || 0) * 1000);
    const startFrac = Math.max(0, Math.min(1, remainingMs / durationMs));
    const startedAt = performance.now();
    autoDrawTimerMeta = {
      active: true,
      paused: Boolean(timer.paused),
      durationMs: durationMs,
      remainingMs: remainingMs,
      startPerfMs: startedAt,
      nextAtMs: Number(timer.nextAtMs) || 0
    };
    dom.autoDrawTimerWrap.style.display = 'block';
    dom.autoDrawTimerFill.style.width = (startFrac * 100).toFixed(3) + '%';

    if (timer.paused || remainingMs <= 0) {
      dom.autoDrawTimerFill.classList.add('is-paused');
      return;
    }

    dom.autoDrawTimerFill.classList.remove('is-paused');
    function tick(now) {
      const elapsed = now - startedAt;
      const leftMs = Math.max(0, remainingMs - elapsed);
      const frac = Math.max(0, Math.min(1, leftMs / durationMs));
      dom.autoDrawTimerFill.style.width = (frac * 100).toFixed(3) + '%';
      if (leftMs > 0) {
        autoDrawRafId = requestAnimationFrame(tick);
      } else {
        autoDrawRafId = null;
      }
    }
    autoDrawRafId = requestAnimationFrame(tick);
  }

  function applyTheme(theme) {
    document.body.classList.remove('theme-dark', 'theme-light', 'theme-hall');
    if (theme === 'light') document.body.classList.add('theme-light');
    else if (theme === 'hall') document.body.classList.add('theme-hall');
    else document.body.classList.add('theme-dark');
  }

  function itemKey(it) {
    if (!it) return '';
    if (it.key) return it.key;
    return String(Number(it.number)) + '|' + String(it.label || '').trim().toLowerCase();
  }

  function preloadImages(items) {
    if (!Array.isArray(items)) return;
    items.forEach(function (item) {
      const imageUrl = String((item && item.imageDataUrl) || '').trim();
      if (!imageUrl || preloadedImageUrls.has(imageUrl)) return;
      preloadedImageUrls.add(imageUrl);
      const image = new Image();
      image.onerror = function () {
        preloadedImageUrls.delete(imageUrl);
      };
      image.src = imageUrl;
    });
  }

  /**
   * Compute one uniform font size for ALL cells on the 5-column flashboard
   * based on available cell height. Labels longer than their cell cleanly clip
   * at the right boundary via CSS overflow: hidden / text-overflow: clip.
   */
  function fitBoardText() {
    const sampleCell = dom.boardColumns.querySelector('.board-cell:not(.filler)');
    if (!sampleCell) return;

    const cellH = sampleCell.getBoundingClientRect().height;
    if (cellH <= 0) return;

    const scale = Math.max(0.5, Math.min(2.0, parseFloat(localDisplayConfig.boardFontScale) || 1.0));
    // Calibrated so 100% equals the previous 75% size (compact, readable baseline; scales 50%–200% from here)
    const basePx = Math.max(7.1, Math.min(16.5, cellH * 0.39));
    const maxAllowed = Math.max(8, cellH * 0.9);
    const uniformPx = Math.max(5.5, Math.min(maxAllowed, Math.min(36, basePx * scale)));
    dom.boardColumns.style.setProperty('--board-font-size', uniformPx.toFixed(1) + 'px');
  }

  /**
   * Draggable 50/50 split divider between current call picture (left)
   * and labels flashboard (right). Persists preference in localStorage;
   * double-click resets cleanly to 50%.
   */
  function setupSplitDivider() {
    const SPLIT_STORAGE_KEY = 'custom-bingo-display-split-pct';
    let currentPct = 50;

    function applySplit(pct, save) {
      currentPct = Math.max(20, Math.min(80, Math.round(pct * 10) / 10));
      dom.displayGrid.style.setProperty('--split-left', currentPct + '%');
      if (save) {
        try { localStorage.setItem(SPLIT_STORAGE_KEY, String(currentPct)); } catch (e) {}
      }
    }

    try {
      const saved = parseFloat(localStorage.getItem(SPLIT_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 20 && saved <= 80) {
        applySplit(saved, false);
      } else {
        applySplit(50, false);
      }
    } catch (e) {
      applySplit(50, false);
    }

    let dragging = false;

    dom.splitDivider.addEventListener('pointerdown', function (evt) {
      dragging = true;
      document.body.classList.add('is-resizing');
      dom.splitDivider.setPointerCapture(evt.pointerId);
      evt.preventDefault();
    });

    dom.splitDivider.addEventListener('pointermove', function (evt) {
      if (!dragging) return;
      const rect = dom.displayGrid.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((evt.clientX - rect.left) / rect.width) * 100;
      applySplit(pct, false);
    });

    function stopDrag() {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('is-resizing');
      applySplit(currentPct, true);
    }

    dom.splitDivider.addEventListener('pointerup', stopDrag);
    dom.splitDivider.addEventListener('pointercancel', stopDrag);

    dom.splitDivider.addEventListener('dblclick', function () {
      applySplit(50, true);
    });
  }

  setupSplitDivider();

  function resolveColumnLabels(arr) {
    if (window.BingoCore && window.BingoCore.resolveColumnShortCodes) {
      return window.BingoCore.resolveColumnShortCodes(arr);
    }
    const defaults = ['B', 'I', 'N', 'G', 'O'];
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(raw || defaults[i]);
    }
    return out;
  }

  function resolveColumnFullNames(arr) {
    if (window.BingoCore && window.BingoCore.resolveColumnFullNames) {
      return window.BingoCore.resolveColumnFullNames(arr);
    }
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(raw);
    }
    return out;
  }

  function resolveColumnColors(arr) {
    if (window.BingoCore && window.BingoCore.resolveColumnColors) {
      return window.BingoCore.resolveColumnColors(arr);
    }
    const defaults = ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'];
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(/^#[0-9a-fA-F]{6}$/.test(raw) ? raw : defaults[i]);
    }
    return out;
  }

  function applyColumnColorsToRoot(colors) {
    const resolved = resolveColumnColors(colors);
    const root = document.documentElement;
    for (let i = 0; i < 5; i++) {
      const hex = resolved[i];
      const text = (window.BingoCore && window.BingoCore.getContrastTextColor)
        ? window.BingoCore.getContrastTextColor(hex)
        : '#111827';
      root.style.setProperty('--col' + (i + 1) + '-bg', hex);
      root.style.setProperty('--col' + (i + 1) + '-text', text);
    }
    return resolved;
  }

  function renderBoard(allItems, calledKeySet, currentKey, columnLabels, columnFullNames) {
    if (!Array.isArray(allItems) || allItems.length === 0) {
      dom.boardColumns.innerHTML = '<div class="board-empty">Load a library in the Caller Console to show all labels here.</div>';
      return;
    }

    const colNames = resolveColumnLabels(columnLabels);
    const colFull = resolveColumnFullNames(columnFullNames);
    const cols = [[], [], [], [], []];
    for (let i = 0; i < allItems.length; i++) {
      const it = allItems[i];
      const cIdx = Math.max(0, Math.min(4, (Number(it.column) || 1) - 1));
      cols[cIdx].push(it);
    }

    let maxRows = 1;
    for (let c = 0; c < 5; c++) {
      cols[c].sort(function (a, b) {
        const diff = Number(a.number) - Number(b.number);
        if (diff !== 0) return diff;
        return String(a.label || '').localeCompare(String(b.label || ''));
      });
      if (cols[c].length > maxRows) maxRows = cols[c].length;
    }

    const frag = document.createDocumentFragment();
    for (let c = 0; c < 5; c++) {
      const colNum = c + 1;
      const colWrap = document.createElement('div');
      colWrap.className = 'board-col';

      const hdr = document.createElement('div');
      hdr.className = 'board-col-header col-' + colNum;
      hdr.textContent = colNames[c];
      hdr.title = colFull[c] ? (colNames[c] + ' — ' + colFull[c]) : colNames[c];
      colWrap.appendChild(hdr);

      const cellsWrap = document.createElement('div');
      cellsWrap.className = 'board-col-cells';
      cellsWrap.style.gridTemplateRows = 'repeat(' + maxRows + ', minmax(0, 1fr))';

      for (let r = 0; r < maxRows; r++) {
        const cell = document.createElement('div');
        if (r < cols[c].length) {
          const it = cols[c][r];
          const k = itemKey(it);
          const isCalled = calledKeySet.has(k);
          const isLatest = currentKey && k === currentKey;

          cell.className = 'board-cell col-' + colNum +
            (isCalled ? ' called' : '') +
            (isLatest ? ' latest' : '');
          cell.title = '#' + it.number + ' — ' + it.label;

          const span = document.createElement('span');
          span.className = 'board-cell-text';
          span.textContent = it.label;
          cell.appendChild(span);
        } else {
          cell.className = 'board-cell filler';
        }
        cellsWrap.appendChild(cell);
      }

      colWrap.appendChild(cellsWrap);
      frag.appendChild(colWrap);
    }

    dom.boardColumns.innerHTML = '';
    dom.boardColumns.appendChild(frag);

    fitBoardText();
    requestAnimationFrame(fitBoardText);
  }

  function renderRecentCallsBar(drawnItems, includeCurrent, columnLabels) {
    const colNames = resolveColumnLabels(columnLabels);
    const allDrawn = Array.isArray(drawnItems) ? drawnItems : [];
    const pool = (includeCurrent === false && allDrawn.length > 0)
      ? allDrawn.slice(0, -1)
      : allDrawn;
    const recent = pool.slice(-5).reverse();
    const frag = document.createDocumentFragment();

    for (let i = 0; i < 5; i++) {
      const slot = document.createElement('div');
      if (i < recent.length) {
        const it = recent[i];
        const colNum = Math.max(1, Math.min(5, Number(it.column) || 1));
        slot.className = 'recent-slot col-' + colNum + (i === 0 && includeCurrent !== false ? ' most-recent' : '');

        const tag = document.createElement('span');
        tag.className = 'recent-col-tag';
        tag.textContent = colNames[colNum - 1];

        const lbl = document.createElement('span');
        lbl.className = 'recent-label';
        lbl.textContent = it.label;

        slot.appendChild(tag);
        slot.appendChild(lbl);
      } else {
        slot.className = 'recent-slot empty';
        slot.innerHTML = '<span class="recent-empty-dash">—</span>';
      }
      frag.appendChild(slot);
    }

    dom.recentCallsTrack.innerHTML = '';
    dom.recentCallsTrack.appendChild(frag);
  }

  function renderPauseOverlay() {
    if (!dom.pauseOverlay) return;
    const ps = currentPauseState;
    const visible = Boolean(ps && ps.paused && ps.showOverlay);
    if (!visible) {
      dom.pauseOverlay.style.display = 'none';
      dom.pauseOverlay.style.visibility = 'hidden';
      dom.pauseOverlay.hidden = true;
      return;
    }
    dom.pauseOverlay.hidden = false;
    dom.pauseOverlay.style.visibility = 'visible';
    dom.pauseOverlay.style.display = 'flex';
  }

  function renderRoundSummaryOverlay(rs) {
    if (!dom.roundSummaryOverlay) return;
    if (!rs) {
      dom.roundSummaryOverlay.style.display = 'none';
      dom.roundSummaryOverlay.style.visibility = 'hidden';
      dom.roundSummaryOverlay.hidden = true;
      dom.roundSummaryList.innerHTML = '';
      return;
    }
    const rnd = Number(rs.roundNumber) || 1;
    const winners = Array.isArray(rs.winners) ? rs.winners : [];
    const trophyEl = dom.roundSummaryOverlay.querySelector('.trophy-wrap');
    if (trophyEl) trophyEl.style.display = winners.length === 0 ? 'none' : '';
    dom.roundSummaryHeading.textContent = winners.length === 0 ? 'Round Complete' : ('Round ' + rnd + ' Champions');
    const frag = document.createDocumentFragment();
    if (winners.length === 0) {
      // No winner: just the Round Complete message (no trophy, no list)
    } else {
      winners.forEach(function (w, idx) {
        const li = document.createElement('li');
        li.className = 'round-summary-item';
        const left = document.createElement('span');
        left.className = 'round-summary-rank-name';
        const pName = String((w && (w.playerName || w.displayName)) || 'Player').toUpperCase();
        left.textContent = (idx + 1) + '. ' + pName;
        li.appendChild(left);
        if (w && w.linesText) {
          const right = document.createElement('span');
          right.className = 'round-summary-meta';
          right.textContent = String(w.linesText);
          li.appendChild(right);
        }
        frag.appendChild(li);
      });
    }
    dom.roundSummaryList.innerHTML = '';
    dom.roundSummaryList.appendChild(frag);
    dom.roundSummaryOverlay.hidden = false;
    dom.roundSummaryOverlay.style.visibility = 'visible';
    dom.roundSummaryOverlay.style.display = 'flex';
  }

  function renderResultOverlay(overlayState, cfg) {
    const enabled = cfg.enableBingoFlash !== false;
    const st = overlayState ? String(overlayState.type || overlayState.status || '').toLowerCase() : '';
    if (!overlayState || (!enabled && st !== 'verifying' && st !== 'false_x')) {
      dom.resultOverlay.style.display = 'none';
      dom.resultOverlay.style.visibility = 'hidden';
      dom.resultOverlay.hidden = true;
      dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x');
      dom.resultOverlayTitle.textContent = '';
      dom.resultOverlayDetail.textContent = '';
      if (dom.resultOverlayPlayer) {
        dom.resultOverlayPlayer.textContent = '';
        dom.resultOverlayPlayer.style.display = 'none';
      }
      return;
    }

    const isVerifying = st === 'verifying';
    const isFalseX = st === 'false_x';
    const isBingo = st === 'bingo';
    const speedSec = Math.max(0.15, Math.min(3, parseFloat(cfg.bingoFlashSpeed) || 0.65));

    dom.resultOverlay.hidden = false;
    dom.resultOverlay.style.visibility = 'visible';
    dom.resultOverlay.style.display = 'flex';
    dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x');
    void dom.resultOverlay.offsetWidth;

    if (dom.resultOverlayPlayer) {
      const pName = String(overlayState.playerName || '').trim();
      const winCards = Array.isArray(overlayState.winningCards) ? overlayState.winningCards : [];
      if (pName && !isFalseX) {
        dom.resultOverlayPlayer.textContent = (isBingo && winCards.length > 1)
          ? (pName.toUpperCase() + ' · ' + winCards.length + ' WINNING CARDS!')
          : pName.toUpperCase();
        dom.resultOverlayPlayer.style.display = 'block';
      } else {
        dom.resultOverlayPlayer.textContent = '';
        dom.resultOverlayPlayer.style.display = 'none';
      }
    }

    if (isVerifying) {
      dom.resultOverlay.classList.add('is-verifying');
      dom.resultOverlay.style.setProperty('--overlay-color', '#93c5fd');
      dom.resultOverlayTitle.textContent = 'Verifying...';
      dom.resultOverlayDetail.textContent = '';
      dom.resultOverlayHints.innerHTML = '';
    } else if (isFalseX) {
      dom.resultOverlay.classList.add('is-false-x');
      dom.resultOverlay.style.setProperty('--overlay-color', '#ef4444');
      dom.resultOverlayTitle.textContent = '✕';
      dom.resultOverlayDetail.textContent = '';
      dom.resultOverlayHints.innerHTML = '';
    } else if (isBingo) {
      const winCards = Array.isArray(overlayState.winningCards) ? overlayState.winningCards : [];
      dom.resultOverlay.classList.add('is-bingo');
      const msg = (cfg.bingoMessage !== undefined && String(cfg.bingoMessage).trim() !== '')
        ? String(cfg.bingoMessage).trim()
        : 'BINGO';
      const color = cfg.bingoColor || '#fbbf24';
      dom.resultOverlay.style.setProperty('--overlay-color', color);
      dom.resultOverlay.style.setProperty('--flash-speed', speedSec + 's');
      dom.resultOverlayTitle.textContent = msg;
      if (winCards.length > 1) {
        dom.resultOverlayDetail.textContent = winCards.map(function (wc, i) {
          const num = wc && wc.cardNumber ? wc.cardNumber : (i + 1);
          const lt = wc && wc.linesText ? String(wc.linesText).trim() : '';
          return 'Card ' + num + (lt ? (': ' + lt) : '');
        }).join(' · ');
      } else {
        dom.resultOverlayDetail.textContent = overlayState.detailText || (overlayState.seed ? ('Card #' + overlayState.seed) : '');
      }
      dom.resultOverlayHints.innerHTML =
        'Press <kbd>+</kbd> to continue current game · Press <kbd>X</kbd> to reset game · <kbd>Esc</kbd> to dismiss';
    } else {
      dom.resultOverlay.classList.add('is-no-bingo');
      const msg = (cfg.noBingoMessage !== undefined && String(cfg.noBingoMessage).trim() !== '')
        ? String(cfg.noBingoMessage).trim()
        : 'No Bingo';
      const color = cfg.noBingoColor || '#f87171';
      dom.resultOverlay.style.setProperty('--overlay-color', color);
      dom.resultOverlayTitle.textContent = msg;
      dom.resultOverlayDetail.textContent = overlayState.detailText || (overlayState.playerName ? String(overlayState.playerName).toUpperCase() : (overlayState.seed ? ('Card #' + overlayState.seed) : ''));
      dom.resultOverlayHints.innerHTML =
        'Press <kbd>+</kbd> to draw next · Press <kbd>V</kbd> to verify another · <kbd>Esc</kbd> to dismiss';
    }
  }

  function buildFallbackJoinUrl(code) {
    try {
      const base = new URL('../', window.location.href);
      if (base.protocol === 'http:' || base.protocol === 'https:') {
        if (code) base.searchParams.set('code', code);
        return base.toString();
      }
      const u = new URL('../play.html', window.location.href);
      if (code) u.searchParams.set('code', code);
      return u.toString();
    } catch (e) {
      return code ? ('../?code=' + encodeURIComponent(code)) : '../';
    }
  }

  function renderBoardPlayersPanel(list) {
    if (!dom.boardPlayersPanel || !dom.boardPlayersList) return;
    const players = Array.isArray(list) ? list : [];
    if (dom.boardPlayersHeading) {
      dom.boardPlayersHeading.textContent = 'Joined Players (' + players.length + ')';
    }
    const frag = document.createDocumentFragment();
    players.forEach(function (pl) {
      const pill = document.createElement('span');
      const isHost = Boolean(pl && pl.isHost);
      pill.className = 'board-player-pill' + (isHost ? ' is-host' : '');
      const nameSpan = document.createElement('span');
      nameSpan.textContent = String((pl && (pl.displayName || pl.name)) || 'Player');
      pill.appendChild(nameSpan);
      if (isHost) {
        const badge = document.createElement('span');
        badge.className = 'board-player-host-badge';
        badge.textContent = 'Host';
        pill.appendChild(badge);
      }
      frag.appendChild(pill);
    });
    dom.boardPlayersList.innerHTML = '';
    dom.boardPlayersList.appendChild(frag);
    if (dom.boardPlayersEmpty) {
      dom.boardPlayersEmpty.style.display = players.length === 0 ? 'flex' : 'none';
    }
    if (dom.boardPlayersList) {
      dom.boardPlayersList.style.display = players.length === 0 ? 'none' : 'flex';
    }
  }

  function renderLobbyPlayers() {
    if (dom.stageLobbyPlayersWrap) {
      dom.stageLobbyPlayersWrap.style.display = 'none';
    }
    if (dom.stageLobbyPlayersList) {
      dom.stageLobbyPlayersList.innerHTML = '';
    }
  }

  function renderPreGameQr(showCode, gameCode, joinUrlFull, joinUrlShort, showQrLobby, players) {
    if (!dom.stageJoinQrWrap || !dom.stageWaitingDefault) return;
    const allowQr = showQrLobby !== false;
    if (allowQr && showCode && gameCode && window.BingoQR) {
      const targetUrl = joinUrlFull || buildFallbackJoinUrl(gameCode);
      dom.stageWaitingDefault.style.display = 'none';
      dom.stageJoinQrWrap.style.display = 'flex';
      dom.stageJoinQrCode.textContent = String(gameCode);
      dom.stageJoinQrUrl.textContent = targetUrl.replace(/^https?:\/\//i, '');
      if (targetUrl !== lastRenderedQrUrl) {
        try {
          dom.stageJoinQrBox.innerHTML = window.BingoQR.toSvgString(targetUrl, { quietZone: 4 });
          lastRenderedQrUrl = targetUrl;
        } catch (e) {
          dom.stageJoinQrBox.innerHTML = '';
          lastRenderedQrUrl = null;
        }
      }
    } else {
      dom.stageJoinQrWrap.style.display = 'none';
      dom.stageWaitingDefault.style.display = 'flex';
    }
    renderLobbyPlayers(players);
  }

  function renderState(state, opts) {
    if (!state) return;
    const keepTimer = Boolean(opts && opts.keepTimer);
    lastState = state;
    const cfg = state.displayConfig || {};
    localDisplayConfig = Object.assign({}, localDisplayConfig, cfg);
    if (typeof state.freeSpace === 'boolean') {
      localFreeSpace = state.freeSpace;
    }

    const current = state.currentItem || null;
    const drawnItems = Array.isArray(state.drawnItems) ? state.drawnItems : [];
    const allItems = Array.isArray(state.allItems) && state.allItems.length > 0
      ? state.allItems
      : drawnItems;
    preloadImages(allItems);
    const totalCount = Number(state.totalLibraryCount) || allItems.length || 0;

    applyTheme(cfg.theme || 'dark');
    dom.title.textContent = cfg.title || 'CUSTOM BINGO';
    dom.counter.textContent = totalCount > 0
      ? (drawnItems.length + ' / ' + totalCount + ' called')
      : (drawnItems.length + ' called');

    // Projected Game Code badge for mobile players (always shown when a Game Code is active)
    const effectiveGameCode = state.gameCode || urlGameCode || null;
    const showCode = Boolean(effectiveGameCode);
    if (showCode) {
      dom.gameCodeBadge.style.display = 'inline-flex';
      dom.gameCodeVal.textContent = String(effectiveGameCode);
      if (state.joinUrlShort && !/^127\.0\.0\.1|^localhost/i.test(state.joinUrlShort)) {
        dom.gameCodeUrl.textContent = state.joinUrlShort + ' ·';
        dom.gameCodeUrl.style.display = 'inline';
      } else {
        dom.gameCodeUrl.textContent = 'Phone Play ·';
        dom.gameCodeUrl.style.display = 'inline';
      }
    } else {
      dom.gameCodeBadge.style.display = 'none';
    }

    const resolvedColors = applyColumnColorsToRoot(state.columnColors);
    const colNames = resolveColumnLabels(state.columnLabels);
    const colFullNames = resolveColumnFullNames(state.columnFullNames);

    // Left Stage: Current drawn picture with label overlaid on top (or column gradient for text-only, or pre-game QR)
    let hideCurrentLabel = false;
    if (!current) {
      lastRenderedDrawKey = null;
      lastSeenCallKey = null;
      currentCallShownAtMs = 0;
      stopLabelRevealTimer();
      dom.stageBox.classList.remove('text-only-draw');
      dom.stageBox.style.background = '';
      dom.stageLabel.style.display = '';
      dom.stageLabel.style.color = '';
      dom.stageLabel.style.textShadow = '';
      dom.stageWaiting.style.display = 'flex';
      dom.stageBackdrop.style.display = 'none';
      dom.stageImageWrap.style.display = 'none';
      dom.stageOverlay.style.display = 'none';
      renderPreGameQr(showCode, effectiveGameCode, state.joinUrlFull || null, state.joinUrlShort || null, state.showQrLobby, state.players);
    } else {
      dom.stageWaiting.style.display = 'none';
      dom.stageOverlay.style.display = 'flex';

      const drawKey = itemKey(current) + ':' + drawnItems.length;
      if (drawKey !== lastSeenCallKey) {
        lastSeenCallKey = drawKey;
        currentCallShownAtMs = Date.now();
      }
      if (drawKey !== lastRenderedDrawKey) {
        lastRenderedDrawKey = drawKey;
        dom.stageBox.classList.remove('animate-draw');
        void dom.stageBox.offsetWidth;
        dom.stageBox.classList.add('animate-draw');
      }

      if (!keepTimer && state.autoDrawTimer !== undefined) {
        applyAutoDrawTimer(state.autoDrawTimer);
      }
      hideCurrentLabel = shouldHideCurrentLabel(state, current);
      const revealFlags = resolveLabelRevealFlags(state);
      ensureLabelRevealTimer(hideCurrentLabel && revealFlags.showLabel && revealFlags.waitToShowLabel);

      const colIdx = (current.column >= 1 && current.column <= 5) ? (current.column - 1) : 0;

      function applyTextOnlyGradientStage() {
        dom.stageBox.classList.add('text-only-draw');
        dom.stageBackdrop.style.display = 'none';
        dom.stageImageWrap.style.display = 'none';
        const grad = (window.BingoCore && window.BingoCore.buildColumnGradient)
          ? window.BingoCore.buildColumnGradient(resolvedColors[colIdx])
          : { background: resolvedColors[colIdx], textColor: '#111827', textShadow: 'none' };
        dom.stageBox.style.background = grad.background;
        dom.stageLabel.style.color = '';
        dom.stageLabel.style.textShadow = '';
      }

      if (current.imageDataUrl) {
        dom.stageBox.classList.remove('text-only-draw');
        dom.stageBox.style.background = '';
        dom.stageLabel.style.color = '';
        dom.stageLabel.style.textShadow = '';
        dom.stageBackdrop.style.display = 'block';
        dom.stageBackdrop.style.backgroundImage = 'url("' + current.imageDataUrl + '")';
        dom.stageImageWrap.style.display = 'flex';
        dom.stageImage.onerror = function () {
          applyTextOnlyGradientStage();
        };
        dom.stageImage.src = current.imageDataUrl;
        dom.stageImage.alt = current.label || '';
        dom.stageImage.classList.toggle('fit-contain', cfg.imageFit === 'contain');
      } else {
        dom.stageImage.onerror = null;
        applyTextOnlyGradientStage();
      }

      dom.stageColumnBadge.className = 'stage-column-badge';
      if (current.column >= 1 && current.column <= 5) {
        dom.stageColumnBadge.style.display = 'inline-flex';
        dom.stageColumnBadge.classList.add('col-' + current.column);
        dom.stageColumnBadge.textContent = colFullNames[colIdx] || colNames[colIdx];
      } else {
        dom.stageColumnBadge.style.display = 'none';
      }

      if (cfg.showNumberOnOverlay === false) {
        dom.stageNumberBadge.style.display = 'none';
      } else {
        dom.stageNumberBadge.style.display = 'inline-flex';
        dom.stageNumberBadge.textContent = '#' + current.number;
      }

      if (hideCurrentLabel) {
        dom.stageLabel.textContent = '';
        dom.stageLabel.style.display = 'none';
      } else {
        dom.stageLabel.textContent = current.label || '';
        dom.stageLabel.style.display = '';
      }
    }

    const calledKeySet = new Set();
    const visibleDrawnItems = hideCurrentLabel ? drawnItems.slice(0, -1) : drawnItems;
    for (let i = 0; i < visibleDrawnItems.length; i++) {
      calledKeySet.add(itemKey(visibleDrawnItems[i]));
    }
    const currentKey = (!hideCurrentLabel && current) ? itemKey(current) : null;

    if (state.roundSummary !== undefined) {
      currentRoundSummary = state.roundSummary;
    }
    if (state.pauseState && typeof state.pauseState === 'object') {
      currentPauseState = {
        paused: Boolean(state.pauseState.paused),
        showOverlay: Boolean(state.pauseState.showOverlay)
      };
    } else if (state.pauseState === null) {
      currentPauseState = { paused: false, showOverlay: false };
    }
    const showingQrLobby = (drawnItems.length === 0) && (state.showQrLobby !== false) && Boolean(effectiveGameCode);
    if (showingQrLobby) {
      if (dom.boardColumns) dom.boardColumns.style.display = 'none';
      if (dom.boardPlayersPanel) dom.boardPlayersPanel.style.display = 'flex';
      renderBoardPlayersPanel(state.players);
    } else {
      if (dom.boardPlayersPanel) dom.boardPlayersPanel.style.display = 'none';
      if (dom.boardColumns) dom.boardColumns.style.display = '';
      renderBoard(allItems, calledKeySet, currentKey, colNames, colFullNames);
    }
    const effectiveRevealFlags = resolveLabelRevealFlags(state);
    const effectiveIncludeCurrent = (cfg.includeCurrentInHistory !== false)
      && effectiveRevealFlags.showLabel
      && !effectiveRevealFlags.waitToShowLabel
      && !hideCurrentLabel;
    renderRecentCallsBar(visibleDrawnItems, effectiveIncludeCurrent, colNames);
    renderRoundSummaryOverlay(currentRoundSummary);
    renderResultOverlay(currentCustomOverlay || state.overlayState || null, cfg);
    renderPauseOverlay();
    if (!keepTimer) {
      if (state.autoDrawTimer !== undefined) {
        applyAutoDrawTimer(state.autoDrawTimer);
      } else if (currentRoundSummary || drawnItems.length === 0) {
        applyAutoDrawTimer(null);
      }
    }
  }

  // ==================== VERIFY MODAL & SINGLE-SCREEN ACTIONS ====================
  function isVerifyModalOpen() {
    return dom.verifyModalBackdrop.style.display === 'flex';
  }

  function openVerifyModal() {
    dom.modalInlineFeedback.style.display = 'none';
    dom.verifyModalBackdrop.style.display = 'flex';
    dom.modalSeedInput.value = '';
    setTimeout(function () {
      dom.modalSeedInput.focus();
    }, 20);
  }

  function closeVerifyModal() {
    dom.verifyModalBackdrop.style.display = 'none';
  }

  function showModalFeedback(kind, text) {
    dom.modalInlineFeedback.className = 'modal-feedback ' + kind;
    dom.modalInlineFeedback.textContent = text;
    dom.modalInlineFeedback.style.display = 'block';
  }

  function buildStandalonePayload() {
    const items = localLib ? (localLib.items || []) : [];
    const Core = window.BingoCore;
    const part = Core ? Core.partitionLibraryIntoColumns(items) : null;
    const byKey = new Map();
    const byNum = new Map();
    items.forEach(function (it) {
      if (Core) byKey.set(Core.getItemKey(it), it);
      if (!byNum.has(Number(it.number))) byNum.set(Number(it.number), it);
    });

    let drawnItems = [];
    if (localGameState && Array.isArray(localGameState.drawnKeys)) {
      drawnItems = localGameState.drawnKeys.map(function (k) { return byKey.get(k); }).filter(Boolean);
    } else if (localGameState && Array.isArray(localGameState.drawnNumbers)) {
      drawnItems = localGameState.drawnNumbers.map(function (n) { return byNum.get(Number(n)); }).filter(Boolean);
    }

    const currentItem = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const allItems = (part ? part.sorted : items).map(function (it) {
      const k = Core ? Core.getItemKey(it) : '';
      return {
        key: k,
        number: it.number,
        label: it.label,
        column: (part && Core) ? part.columnByKey.get(k) : 1,
        imageDataUrl: it.imageDataUrl || ''
      };
    });

    const effectiveStandaloneCode = (localPublishedGame && localPublishedGame.code) || readLocalStorageGameCode() || urlGameCode || null;
    return {
      displayConfig: Object.assign({}, localDisplayConfig),
      overlayState: localOverlayState ? Object.assign({}, localOverlayState) : null,
      columnLabels: resolveColumnLabels(localLib && localLib.columnLabels),
      columnFullNames: resolveColumnFullNames(localLib && localLib.columnFullNames),
      columnColors: resolveColumnColors(localLib && localLib.columnColors),
      gameCode: effectiveStandaloneCode,
      joinUrlFull: effectiveStandaloneCode ? buildFallbackJoinUrl(effectiveStandaloneCode) : null,
      joinUrlShort: (function () {
        try {
          const u = new URL('./', window.location.href);
          return (u.protocol === 'http:' || u.protocol === 'https:') ? (u.host + u.pathname.replace(/\/+$/, '')) : 'play.html';
        } catch (e) { return 'play.html'; }
      })(),
      freeSpace: localFreeSpace,
      currentItem: currentItem ? {
        key: Core ? Core.getItemKey(currentItem) : '',
        number: currentItem.number,
        label: currentItem.label,
        column: (part && Core) ? part.columnByKey.get(Core.getItemKey(currentItem)) : null,
        imageDataUrl: currentItem.imageDataUrl || ''
      } : null,
      allItems: allItems,
      drawnItems: drawnItems.map(function (it) {
        const k = Core ? Core.getItemKey(it) : '';
        return {
          key: k,
          number: it.number,
          label: it.label,
          column: (part && Core) ? part.columnByKey.get(k) : null
        };
      }),
      totalLibraryCount: items.length
    };
  }

  function notifyServerStartedStatus(started) {
    const code = (localPublishedGame && localPublishedGame.code) || readLocalStorageGameCode() || urlGameCode;
    if (!code) return;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (displayCsrfToken) headers['X-CSRF-Token'] = displayCsrfToken;
      fetch('api.php?action=set_status', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        body: JSON.stringify({ code: code, started: Boolean(started) })
      }).catch(function () {});
    } catch (e) {}
  }

  function triggerDrawNext() {
    sync.send('CMD_DRAW_NEXT', { ts: Date.now() });
  }

  function triggerResetGame() {
    sync.send('CMD_RESET_GAME', { ts: Date.now() });
  }

  function triggerDismissOverlay() {
    clearOverlayTimers();
    currentCustomOverlay = null;
    currentRoundSummary = null;
    sync.send('CMD_DISMISS_OVERLAY', { ts: Date.now() });
    localOverlayState = null;
    renderRoundSummaryOverlay(null);
    if (lastState) {
      lastState = Object.assign({}, lastState, { overlayState: null });
      renderResultOverlay(null, lastState.displayConfig || localDisplayConfig);
    } else {
      renderResultOverlay(null, localDisplayConfig);
    }
  }

  function handleModalVerifyResult(res) {
    if (!res) return;
    if (!res.ok) {
      showModalFeedback('err', res.error || 'Could not verify card seed.');
      return;
    }
    const cfg = (lastState && lastState.displayConfig) || localDisplayConfig || {};
    const flashEnabled = cfg.enableBingoFlash !== false;
    if (flashEnabled) {
      closeVerifyModal();
    } else {
      const msg = res.hasBingo
        ? ((cfg.bingoMessage || 'BINGO').trim() || 'BINGO')
        : ((cfg.noBingoMessage || 'No Bingo').trim() || 'No Bingo');
      showModalFeedback(res.hasBingo ? 'win' : 'no-win', msg + ' — ' + (res.detailText || ('Card #' + res.seed)));
    }
  }

  function submitModalVerification() {
    const rawSeed = dom.modalSeedInput.value.trim();
    const freeSpace = Boolean(localFreeSpace);
    if (!rawSeed) {
      showModalFeedback('err', 'Please enter a card seed number.');
      dom.modalSeedInput.focus();
      return;
    }
    sync.send('CMD_VERIFY_CARD', { seed: rawSeed, freeSpace: freeSpace });
  }

  // Modal UI bindings
  dom.modalVerifyBtn.addEventListener('click', submitModalVerification);
  dom.modalCloseBtn.addEventListener('click', closeVerifyModal);
  dom.modalSeedInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitModalVerification();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeVerifyModal();
    }
  });
  dom.verifyModalBackdrop.addEventListener('click', function (e) {
    if (e.target === dom.verifyModalBackdrop) closeVerifyModal();
  });

  // Keyboard shortcuts on Audience Display:
  // "+" (or "=" / Numpad +) = Draw Next (and dismiss BINGO/No-Bingo overlay to continue)
  // "v" = Open Verify Card modal
  // "x" = Reset game
  // "Esc" = Close modal / dismiss overlay
  document.addEventListener('keydown', function (e) {
    if (isVerifyModalOpen()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeVerifyModal();
      }
      return;
    }

    const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
      e.preventDefault();
      triggerDrawNext();
      return;
    }

    if (e.key === 'v' || e.key === 'V') {
      e.preventDefault();
      openVerifyModal();
      return;
    }

    if (e.key === 'x' || e.key === 'X') {
      e.preventDefault();
      triggerResetGame();
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      triggerDismissOverlay();
    }
  });

  function handleDisplayMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const p = msg.payload || {};
    if (msg.type === 'PAUSE_STATE') {
      lastCallerContactTs = Date.now();
      currentPauseState = {
        paused: Boolean(p.paused),
        showOverlay: Boolean(p.showOverlay)
      };
      renderPauseOverlay();
      if (p.autoDrawTimer !== undefined) {
        applyAutoDrawTimer(p.autoDrawTimer);
      }
      return;
    }
    if (msg.type === 'AUTO_DRAW_TIMER') {
      lastCallerContactTs = Date.now();
      applyAutoDrawTimer(p);
      return;
    }
    if (msg.type === 'STATE_UPDATE' || msg.type === 'STATE_SYNC') {
      lastCallerContactTs = Date.now();
      receivedCallerState = true;
      stopRemotePolling();
      hideDisplayJoinOverlay();
      renderState(p);
      sync.send('PONG', { ts: Date.now() });
    } else if (msg.type === 'PING') {
      lastCallerContactTs = Date.now();
      sync.send('PONG', { ts: Date.now() });
    } else if (msg.type === 'VERIFY_RESULT') {
      lastCallerContactTs = Date.now();
      handleModalVerifyResult(p);
    } else if (msg.type === 'CLAIM_VERIFYING') {
      clearOverlayTimers();
      currentRoundSummary = null;
      renderRoundSummaryOverlay(null);
      currentCustomOverlay = {
        type: 'verifying',
        playerName: String(p.playerName || 'Player').trim()
      };
      renderResultOverlay(currentCustomOverlay, (lastState && lastState.displayConfig) || localDisplayConfig);
    } else if (msg.type === 'CLAIM_FALSE_X') {
      clearOverlayTimers();
      currentRoundSummary = null;
      renderRoundSummaryOverlay(null);
      const playerName = String(p.playerName || '').trim();
      const xFlashMs = Math.max(200, Number(p.xFlashMs) || 700);
      const noBingoMs = Math.max(500, Number(p.noBingoMs) || 2000);
      const cfg = (lastState && lastState.displayConfig) || localDisplayConfig;
      currentCustomOverlay = { type: 'false_x', playerName: playerName };
      renderResultOverlay(currentCustomOverlay, cfg);
      overlayTimerA = setTimeout(function () {
        overlayTimerA = null;
        currentCustomOverlay = {
          type: 'no-bingo',
          playerName: playerName,
          detailText: playerName ? playerName.toUpperCase() : ''
        };
        renderResultOverlay(currentCustomOverlay, cfg);
        overlayTimerB = setTimeout(function () {
          overlayTimerB = null;
          currentCustomOverlay = null;
          renderResultOverlay(null, cfg);
        }, noBingoMs);
      }, xFlashMs);
    } else if (msg.type === 'ROUND_SUMMARY') {
      clearOverlayTimers();
      applyAutoDrawTimer(null);
      currentCustomOverlay = null;
      currentPauseState = { paused: false, showOverlay: false };
      currentRoundSummary = {
        roundNumber: Number(p.roundNumber) || 1,
        winners: Array.isArray(p.winners) ? p.winners : []
      };
      renderPauseOverlay();
      renderResultOverlay(null, (lastState && lastState.displayConfig) || localDisplayConfig);
      renderRoundSummaryOverlay(currentRoundSummary);
    } else if (msg.type === 'VERIFY_OVERLAY' || msg.type === 'CLEAR_OVERLAY') {
      clearOverlayTimers();
      const st = String(p.status || p.type || '').toLowerCase();
      if (msg.type === 'CLEAR_OVERLAY' || !st || st === 'clear' || st === 'none' || st === 'dismiss') {
        currentCustomOverlay = null;
        if (p.clearRoundSummary !== false) currentRoundSummary = null;
      } else {
        currentRoundSummary = null;
        currentCustomOverlay = {
          type: st,
          playerName: p.playerName ? String(p.playerName).trim() : '',
          seed: p.seed,
          detailText: p.detailText || p.detail || ''
        };
      }
      renderRoundSummaryOverlay(currentRoundSummary);
      renderResultOverlay(currentCustomOverlay, (lastState && lastState.displayConfig) || localDisplayConfig);
    }
  }

  // Initialize sync node
  const sync = window.BingoSync.createSyncNode('display', handleDisplayMessage);
  window.__bingoHandleDisplayMessage = handleDisplayMessage;

  // Fallback load from IndexedDB (supports standalone 1-screen mode & page refresh)
  async function loadFallbackFromDB() {
    try {
      const activeLibId = await window.BingoStorage.getKV('activeLibraryId', null);
      const libs = await window.BingoStorage.getAllLibraries();
      localLib = libs.find(function (l) { return l.id === activeLibId; }) || libs[0] || null;
      const savedGame = await window.BingoStorage.getKV('gameState', null);
      const savedDisp = await window.BingoStorage.getKV('displayConfig', null);
      const savedTpl = await window.BingoStorage.getKV('templateConfig', null);
      const savedPub = await window.BingoStorage.getKV('publishedGame', null);
      const lsCode = readLocalStorageGameCode();
      if (savedPub && savedPub.code) {
        localPublishedGame = savedPub;
      } else if (lsCode) {
        localPublishedGame = { code: lsCode };
      } else if (urlGameCode) {
        localPublishedGame = { code: urlGameCode };
      } else {
        localPublishedGame = null;
      }

      localDisplayConfig = Object.assign({
        title: 'CUSTOM BINGO',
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
        showGameCode: true
      }, savedDisp || {});

      if (savedTpl && typeof savedTpl.freeSpace === 'boolean') {
        localFreeSpace = savedTpl.freeSpace;
        dom.modalFreeSpace.checked = localFreeSpace;
      }

      if (localLib && savedGame && savedGame.libraryId === localLib.id) {
        if (Array.isArray(savedGame.drawnKeys)) {
          localGameState = savedGame;
        } else if (Array.isArray(savedGame.drawnNumbers)) {
          const byNum = new Map();
          (localLib.items || []).forEach(function (it) {
            if (!byNum.has(Number(it.number))) byNum.set(Number(it.number), window.BingoCore.getItemKey(it));
          });
          localGameState = {
            libraryId: localLib.id,
            drawnKeys: savedGame.drawnNumbers.map(function (n) { return byNum.get(Number(n)); }).filter(Boolean)
          };
        }
      } else {
        localGameState = { libraryId: localLib ? localLib.id : null, drawnKeys: [] };
      }

      // Only render DB fallback if a live STATE_UPDATE from the caller hasn't already arrived
      if (!receivedCallerState && (localLib || (localPublishedGame && localPublishedGame.code))) {
        renderState(buildStandalonePayload());
      }
    } catch (e) {
      // ignore fallback errors
    }
  }

  // Instant cross-tab fallback if active Game Code changes in localStorage
  window.addEventListener('storage', function (evt) {
    if (evt.key !== 'custom-bingo-active-game-code') return;
    const code = readLocalStorageGameCode();
    localPublishedGame = code ? { code: code } : null;
    if (lastState) {
      renderState(Object.assign({}, lastState, { gameCode: code || urlGameCode || null }));
    } else {
      renderState(buildStandalonePayload());
    }
  });

  let resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(fitBoardText, 80);
  });

  function showFullscreenUnavailableHint() {
    const prev = dom.fullscreenBtn.textContent;
    dom.fullscreenBtn.textContent = '⚠ Open in Chrome/Edge (F11)';
    dom.fullscreenBtn.title = 'Embedded browsers block Fullscreen API — open this URL in a normal browser window or press F11.';
    setTimeout(function () {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        dom.fullscreenBtn.textContent = prev === '⚠ Open in Chrome/Edge (F11)' ? '⛶ Fullscreen' : prev;
      }
    }, 3200);
  }

  dom.fullscreenBtn.addEventListener('click', function () {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (!fsEl) {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!req || document.fullscreenEnabled === false) {
        showFullscreenUnavailableHint();
        return;
      }
      try {
        const p = req.call(el);
        if (p && typeof p.catch === 'function') {
          p.catch(showFullscreenUnavailableHint);
        }
      } catch (e) {
        showFullscreenUnavailableHint();
      }
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        try {
          const p = exit.call(document);
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      }
    }
  });

  function onFullscreenChange() {
    const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    dom.fullscreenBtn.textContent = active ? '✕ Exit Fullscreen' : '⛶ Fullscreen';
    setTimeout(fitBoardText, 120);
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  // Expose hook for automated visual verification
  window.__bingoRenderDisplayState = renderState;
  window.__bingoOpenVerifyModal = openVerifyModal;

  let activeRemoteCode = urlGameCode || null;
  let lastRemoteEventSeq = 0;
  let remoteHydrated = false;
  let remotePollTimer = null;
  let remoteInfoChecked = false;
  const remoteState = {
    inStandby: false,
    libraryName: 'Ultimate Bingo Party',
    hasFreeSpace: true,
    columnLabels: ['B', 'I', 'N', 'G', 'O'],
    columnFullNames: ['', '', '', '', ''],
    columnColors: ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
    items: [],
    itemByKey: new Map(),
    drawnKeys: [],
    currentImageUrlOverride: '',
    gameCode: null,
    joinUrl: null,
    joinUrlShort: null,
    showQrLobby: true,
    showLabel: true,
    waitToShowLabel: false,
    players: [],
    roundSummary: null,
    overlayState: null,
    pauseState: { paused: false, showOverlay: false },
    autoDrawTimer: null,
    displaySettings: {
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
      noBingoColor: '#f87171'
    }
  };

  function resolveRemoteImageUrl(ref) {
    const s = String(ref || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:/i.test(s) || s.startsWith('/')) return s;
    try {
      return new URL('../' + s.replace(/^\.?\//, ''), window.location.href).href;
    } catch (e) {
      return s;
    }
  }

  function showDisplayJoinOverlay(errorMsg) {
    if (!dom.displayJoinOverlay) return;
    dom.displayJoinOverlay.style.display = 'flex';
    if (dom.displayJoinError) {
      if (errorMsg) {
        dom.displayJoinError.textContent = errorMsg;
        dom.displayJoinError.style.display = 'block';
      } else {
        dom.displayJoinError.textContent = '';
        dom.displayJoinError.style.display = 'none';
      }
    }
    if (dom.displayCodeInput) {
      setTimeout(function () {
        try { dom.displayCodeInput.focus(); } catch (e) {}
      }, 40);
    }
  }

  function hideDisplayJoinOverlay() {
    if (!dom.displayJoinOverlay) return;
    dom.displayJoinOverlay.style.display = 'none';
    if (dom.displayJoinError) {
      dom.displayJoinError.textContent = '';
      dom.displayJoinError.style.display = 'none';
    }
  }

  function stopRemotePolling() {
    if (remotePollTimer !== null) {
      clearInterval(remotePollTimer);
      remotePollTimer = null;
    }
  }

  function buildRenderStateFromRemote() {
    const drawnItems = [];
    for (let i = 0; i < remoteState.drawnKeys.length; i++) {
      const k = String(remoteState.drawnKeys[i]);
      const found = remoteState.itemByKey.get(k);
      if (found) drawnItems.push(found);
    }
    let currentItem = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    if (currentItem) {
      const imgUrl = remoteState.currentImageUrlOverride
        ? resolveRemoteImageUrl(remoteState.currentImageUrlOverride)
        : (currentItem.imageDataUrl ? resolveRemoteImageUrl(currentItem.imageDataUrl) : '');
      currentItem = Object.assign({}, currentItem, { imageDataUrl: imgUrl });
    }
    const ds = remoteState.displaySettings || {};
    return {
      displayConfig: Object.assign({}, ds, {
        title: remoteState.libraryName || ds.title || 'ULTIMATE BINGO PARTY',
        showGameCode: true
      }),
      freeSpace: remoteState.hasFreeSpace,
      columnLabels: remoteState.columnLabels,
      columnFullNames: remoteState.columnFullNames,
      columnColors: remoteState.columnColors,
      gameCode: remoteState.gameCode || activeRemoteCode,
      joinUrlFull: remoteState.joinUrl || buildFallbackJoinUrl(remoteState.gameCode || activeRemoteCode),
      joinUrlShort: remoteState.joinUrlShort || 'ultimatebingo.party',
      showQrLobby: remoteState.showQrLobby !== false,
      showLabel: remoteState.showLabel !== false,
      waitToShowLabel: Boolean(remoteState.waitToShowLabel),
      players: Array.isArray(remoteState.players) ? remoteState.players : [],
      currentItem: currentItem,
      allItems: remoteState.items,
      drawnItems: drawnItems,
      totalLibraryCount: remoteState.items.length,
      roundSummary: remoteState.roundSummary,
      overlayState: remoteState.overlayState,
      pauseState: remoteState.pauseState,
      autoDrawTimer: remoteState.autoDrawTimer
    };
  }

  function hydrateRemoteState(p) {
    if (!p || typeof p !== 'object') return;
    remoteState.inStandby = Boolean(p.inStandby);
    if (p.libraryName !== undefined) remoteState.libraryName = String(p.libraryName || 'Ultimate Bingo Party');
    if (typeof p.hasFreeSpace === 'boolean') remoteState.hasFreeSpace = p.hasFreeSpace;
    if (Array.isArray(p.columnLabels)) remoteState.columnLabels = p.columnLabels;
    if (Array.isArray(p.columnFullNames)) remoteState.columnFullNames = p.columnFullNames;
    if (Array.isArray(p.columnColors)) remoteState.columnColors = p.columnColors;
    if (Array.isArray(p.items)) {
      remoteState.items = p.items.map(function (it) {
        return Object.assign({}, it, {
          imageDataUrl: it && it.imageDataUrl ? resolveRemoteImageUrl(it.imageDataUrl) : ''
        });
      });
      remoteState.itemByKey = new Map();
      remoteState.items.forEach(function (it) {
        remoteState.itemByKey.set(itemKey(it), it);
      });
    }
    if (Array.isArray(p.drawnKeys)) remoteState.drawnKeys = p.drawnKeys.map(String);
    if (p.currentImageUrl !== undefined) remoteState.currentImageUrlOverride = String(p.currentImageUrl || '');
    if (p.gameCode !== undefined) remoteState.gameCode = p.gameCode ? String(p.gameCode) : activeRemoteCode;
    if (p.joinUrl !== undefined) remoteState.joinUrl = p.joinUrl ? String(p.joinUrl) : null;
    if (p.joinUrlShort !== undefined) remoteState.joinUrlShort = p.joinUrlShort ? String(p.joinUrlShort) : null;
    if (typeof p.showQrLobby === 'boolean') remoteState.showQrLobby = p.showQrLobby;
    if (typeof p.showLabel === 'boolean') remoteState.showLabel = p.showLabel;
    if (typeof p.waitToShowLabel === 'boolean') remoteState.waitToShowLabel = p.waitToShowLabel;
    if (Array.isArray(p.players)) remoteState.players = p.players;
    if (p.displaySettings && typeof p.displaySettings === 'object') {
      remoteState.displaySettings = Object.assign({}, remoteState.displaySettings, p.displaySettings);
      if (typeof p.displaySettings.showLabel === 'boolean') remoteState.showLabel = p.displaySettings.showLabel;
      if (typeof p.displaySettings.waitToShowLabel === 'boolean') remoteState.waitToShowLabel = p.displaySettings.waitToShowLabel;
    }
    if (p.roundSummary !== undefined) {
      remoteState.roundSummary = p.roundSummary || null;
      currentRoundSummary = remoteState.roundSummary;
    }
    if (p.pauseState && typeof p.pauseState === 'object') {
      remoteState.pauseState = {
        paused: Boolean(p.pauseState.paused),
        showOverlay: Boolean(p.pauseState.showOverlay)
      };
      currentPauseState = remoteState.pauseState;
    } else if (p.pauseState === null) {
      remoteState.pauseState = { paused: false, showOverlay: false };
      currentPauseState = remoteState.pauseState;
    }
    if (p.overlayState !== undefined) {
      remoteState.overlayState = p.overlayState || null;
      if (remoteState.overlayState) {
        const st = String(remoteState.overlayState.status || remoteState.overlayState.type || '').toLowerCase();
        if (st && st !== 'clear' && st !== 'none' && st !== 'dismiss') {
          currentCustomOverlay = Object.assign({}, remoteState.overlayState, { type: st });
        } else {
          currentCustomOverlay = null;
        }
      } else {
        currentCustomOverlay = null;
      }
    }
    if (p.autoDrawTimer !== undefined) {
      remoteState.autoDrawTimer = p.autoDrawTimer || null;
    }
    renderState(buildRenderStateFromRemote());
    renderPauseOverlay();
    renderRoundSummaryOverlay(currentRoundSummary);
    renderResultOverlay(currentCustomOverlay, remoteState.displaySettings);
    applyAutoDrawTimer(remoteState.autoDrawTimer);
  }

  function applyRemoteEvent(type, payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    switch (type) {
      case 'STATE_SYNC':
        clearOverlayTimers();
        hydrateRemoteState(p);
        break;
      case 'DRAW_UPDATE':
        clearOverlayTimers();
        if (Array.isArray(p.drawnKeys)) remoteState.drawnKeys = p.drawnKeys.map(String);
        if (p.currentImageUrl !== undefined) remoteState.currentImageUrlOverride = String(p.currentImageUrl || '');
        if (p.gameCode !== undefined) remoteState.gameCode = p.gameCode ? String(p.gameCode) : activeRemoteCode;
        if (p.joinUrl !== undefined) remoteState.joinUrl = p.joinUrl ? String(p.joinUrl) : null;
        if (p.joinUrlShort !== undefined) remoteState.joinUrlShort = p.joinUrlShort ? String(p.joinUrlShort) : null;
        if (typeof p.showQrLobby === 'boolean') remoteState.showQrLobby = p.showQrLobby;
        if (typeof p.showLabel === 'boolean') remoteState.showLabel = p.showLabel;
        if (typeof p.waitToShowLabel === 'boolean') remoteState.waitToShowLabel = p.waitToShowLabel;
        if (Array.isArray(p.players)) remoteState.players = p.players;
        if (p.autoDrawTimer !== undefined) remoteState.autoDrawTimer = p.autoDrawTimer || null;
        remoteState.roundSummary = null;
        currentRoundSummary = null;
        remoteState.pauseState = { paused: false, showOverlay: false };
        currentPauseState = remoteState.pauseState;
        if (p.clearOverlay !== false) {
          remoteState.overlayState = null;
          currentCustomOverlay = null;
        }
        remoteState.inStandby = false;
        renderState(buildRenderStateFromRemote());
        break;
      case 'PAUSE_STATE':
        currentPauseState = {
          paused: Boolean(p.paused),
          showOverlay: Boolean(p.showOverlay)
        };
        remoteState.pauseState = currentPauseState;
        renderPauseOverlay();
        if (p.autoDrawTimer !== undefined) {
          remoteState.autoDrawTimer = p.autoDrawTimer || null;
          applyAutoDrawTimer(remoteState.autoDrawTimer);
        }
        break;
      case 'AUTO_DRAW_TIMER':
        remoteState.autoDrawTimer = p;
        applyAutoDrawTimer(p);
        break;
      case 'CLAIM_VERIFYING':
      case 'CLAIM_FALSE_X':
      case 'ROUND_SUMMARY':
      case 'VERIFY_OVERLAY':
      case 'CLEAR_OVERLAY':
        handleDisplayMessage({ type: type, payload: p });
        break;
      case 'DISPLAY_SETTINGS':
        remoteState.displaySettings = Object.assign({}, remoteState.displaySettings, p);
        if (typeof p.showLabel === 'boolean') remoteState.showLabel = p.showLabel;
        if (typeof p.waitToShowLabel === 'boolean') remoteState.waitToShowLabel = p.waitToShowLabel;
        renderState(buildRenderStateFromRemote());
        break;
      case 'STANDBY':
        clearOverlayTimers();
        applyAutoDrawTimer(null);
        remoteState.inStandby = true;
        remoteState.overlayState = null;
        remoteState.roundSummary = null;
        remoteState.autoDrawTimer = null;
        remoteState.pauseState = { paused: false, showOverlay: false };
        remoteState.drawnKeys = [];
        currentCustomOverlay = null;
        currentRoundSummary = null;
        currentPauseState = remoteState.pauseState;
        renderState(buildRenderStateFromRemote());
        break;
    }
  }

  async function pollRemoteDisplayOnce() {
    if (!activeRemoteCode || receivedCallerState) return;
    const code = activeRemoteCode;
    try {
      const resp = await fetch('../assets/live/display_' + encodeURIComponent(code) + '.json?_t=' + Date.now(), {
        cache: 'no-store'
      });
      if (resp.status === 404 || resp.status === 410) {
        if (remoteHydrated) {
          stopRemotePolling();
          clearOverlayTimers();
          applyAutoDrawTimer(null);
          currentCustomOverlay = null;
          currentRoundSummary = null;
          renderResultOverlay(null, remoteState.displaySettings);
          renderRoundSummaryOverlay(null);
          activeRemoteCode = null;
          remoteHydrated = false;
          lastRemoteEventSeq = 0;
          showDisplayJoinOverlay('Game ' + code + ' has ended. Enter a new Game Code to connect.');
          return;
        }
        if (!remoteInfoChecked) {
          remoteInfoChecked = true;
          try {
            const infoResp = await fetch('../api/v1/play/info?code=' + encodeURIComponent(code), { cache: 'no-store' });
            if (infoResp.status === 404 || infoResp.status === 410) {
              stopRemotePolling();
              activeRemoteCode = null;
              showDisplayJoinOverlay('Game code ' + code + ' not found or has ended.');
              return;
            }
            const infoData = await infoResp.json().catch(function () { return null; });
            if (infoData && infoData.ok && infoData.info) {
              hydrateRemoteState({
                libraryName: infoData.info.libraryName || infoData.info.gameTitle || 'Ultimate Bingo Party',
                gameCode: code,
                joinUrl: buildFallbackJoinUrl(code),
                joinUrlShort: 'ultimatebingo.party',
                showQrLobby: true,
                drawnKeys: [],
                items: []
              });
            }
          } catch (e) {}
        }
        return;
      }
      if (!resp.ok) return;
      const data = await resp.json();
      if (!data || typeof data !== 'object') return;
      if (activeRemoteCode !== code) return;

      if (data.ended === true || data.status === 'ended' || data.st === 'ended') {
        stopRemotePolling();
        clearOverlayTimers();
        applyAutoDrawTimer(null);
        currentCustomOverlay = null;
        currentRoundSummary = null;
        renderResultOverlay(null, remoteState.displaySettings);
        renderRoundSummaryOverlay(null);
        activeRemoteCode = null;
        remoteHydrated = false;
        lastRemoteEventSeq = 0;
        showDisplayJoinOverlay('Game ' + code + ' has ended. Enter a new Game Code to connect.');
        return;
      }

      hideDisplayJoinOverlay();
      const seq = Number(data.eventSeq) || 0;
      if (!remoteHydrated || seq > lastRemoteEventSeq + 1) {
        hydrateRemoteState(data.state || {});
        remoteHydrated = true;
        lastRemoteEventSeq = seq;
      } else if (seq > lastRemoteEventSeq && data.lastEvent && data.lastEvent.type) {
        lastRemoteEventSeq = seq;
        applyRemoteEvent(String(data.lastEvent.type), data.lastEvent.payload || {});
      }
    } catch (e) {
      // Transient network hiccup — next 700ms poll retries silently
    }
  }

  function startRemoteDisplaySync(code) {
    const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
    if (clean.length < 3) {
      showDisplayJoinOverlay('Please enter a valid 3-letter Game Code.');
      return;
    }
    stopRemotePolling();
    activeRemoteCode = clean;
    lastRemoteEventSeq = 0;
    remoteHydrated = false;
    remoteInfoChecked = false;
    hideDisplayJoinOverlay();
    try {
      const u = new URL(window.location.href);
      u.searchParams.set('code', clean);
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}
    pollRemoteDisplayOnce();
    remotePollTimer = setInterval(pollRemoteDisplayOnce, 700);
  }

  if (dom.displayCodeInput) {
    dom.displayCodeInput.addEventListener('input', function () {
      dom.displayCodeInput.value = dom.displayCodeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    });
  }

  if (dom.displayJoinForm) {
    dom.displayJoinForm.addEventListener('submit', function (e) {
      e.preventDefault();
      startRemoteDisplaySync(dom.displayCodeInput ? dom.displayCodeInput.value : '');
    });
  }

  // Request live state immediately from Studio Caller (never load legacy prototype IndexedDB)
  sync.send('REQUEST_STATE', { ts: Date.now() });
  sync.send('PONG', { ts: Date.now() });

  if (activeRemoteCode) {
    startRemoteDisplaySync(activeRemoteCode);
  } else {
    // Brief grace period for local Web Studio BroadcastChannel caller before showing join overlay
    setTimeout(function () {
      if (!receivedCallerState && !activeRemoteCode) {
        showDisplayJoinOverlay('');
      }
    }, 300);
  }

  setInterval(function () {
    sync.send('PONG', { ts: Date.now() });
    if (!receivedCallerState && !activeRemoteCode) {
      sync.send('REQUEST_STATE', { ts: Date.now() });
    }
  }, 3000);
})();
