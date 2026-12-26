/**
 * Bingo Studio — Google Cast Custom Web Receiver (CAF SDK v3)
 *
 * Implements docs/CAST-PROTOCOL.md on namespace:
 *   urn:x-cast:com.custombingo.game
 *
 * Sender -> Receiver messages:
 *   - STATE_SYNC       : Full game hydration (library, columns, items, drawnKeys, gameCode, displaySettings)
 *   - DRAW_UPDATE      : Fast incremental draw/undo/reset update (drawnKeys, currentKey, currentImageUrl)
 *   - VERIFY_OVERLAY   : Flashing BINGO / No-Bingo verification banner (status: 'bingo'|'no-bingo'|'clear')
 *   - DISPLAY_SETTINGS : Live theme / font scale / image fit / overlay config updates
 *   - STANDBY          : Returns TV to "Ready for Next Game" splash without disconnecting Cast
 *   - PING             : Keepalive heartbeat (replied with PONG)
 *
 * Receiver -> Sender messages:
 *   - RECEIVER_READY   : Sent when CAF finishes booting and whenever a sender connects
 *   - PONG             : Heartbeat ack
 */
(function () {
  'use strict';

  const CAST_NAMESPACE = 'urn:x-cast:com.custombingo.game';
  const RECEIVER_VERSION = '1.0.0';
  const Core = window.BingoCore;
  const QR = window.BingoQR;

  const dom = {
    standbyScreen: document.getElementById('standbyScreen'),
    standbyTitle: document.getElementById('standbyTitle'),
    standbySub: document.getElementById('standbySub'),
    standbyStatusPill: document.getElementById('standbyStatusPill'),
    tvShell: document.getElementById('tvShell'),
    tvTitle: document.getElementById('tvTitle'),
    tvCounter: document.getElementById('tvCounter'),
    tvGameCodeBadge: document.getElementById('tvGameCodeBadge'),
    tvJoinUrl: document.getElementById('tvJoinUrl'),
    tvGameCodeVal: document.getElementById('tvGameCodeVal'),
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
    resultOverlay: document.getElementById('resultOverlay'),
    resultOverlayPlayer: document.getElementById('resultOverlayPlayer'),
    resultOverlayTitle: document.getElementById('resultOverlayTitle'),
    resultOverlayDetail: document.getElementById('resultOverlayDetail'),
    roundSummaryOverlay: document.getElementById('roundSummaryOverlay'),
    roundSummaryHeading: document.getElementById('roundSummaryHeading'),
    roundSummaryList: document.getElementById('roundSummaryList'),
    pauseOverlay: document.getElementById('pauseOverlay'),
    autoDrawTimerWrap: document.getElementById('autoDrawTimerWrap'),
    autoDrawTimerFill: document.getElementById('autoDrawTimerFill')
  };

  const state = {
    inStandby: true,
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

  let lastRenderedDrawKey = null;
  let lastSeenCallKey = null;
  let currentCallShownAtMs = 0;
  let labelRevealCheckTimer = null;
  let autoDrawTimerMeta = { active: false, paused: false, durationMs: 0, remainingMs: 0, startPerfMs: 0, nextAtMs: 0 };
  let lastRenderedQrUrl = null;
  let castContext = null;
  let overlayTimerA = null;
  let overlayTimerB = null;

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

  function itemKey(it) {
    if (!it) return '';
    if (it.key) return String(it.key);
    return String(Number(it.number)) + '|' + String(it.label || '').trim().toLowerCase();
  }

  function resolveImageUrl(ref) {
    const s = String(ref || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:/i.test(s) || s.startsWith('/')) return s;
    try {
      return new URL('../' + s.replace(/^\.?\//, ''), window.location.href).href;
    } catch (e) {
      return s;
    }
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

  function resolveLabelRevealFlags() {
    const cfg = state.displaySettings || {};
    const showLabel = typeof state.showLabel === 'boolean'
      ? state.showLabel
      : (typeof cfg.showLabel === 'boolean' ? cfg.showLabel : true);
    const waitToShowLabel = typeof state.waitToShowLabel === 'boolean'
      ? state.waitToShowLabel
      : (typeof cfg.waitToShowLabel === 'boolean' ? cfg.waitToShowLabel : false);
    return { showLabel: showLabel, waitToShowLabel: waitToShowLabel };
  }

  function shouldHideCurrentLabel(currentItem, hasImage) {
    if (!currentItem || !hasImage) return false;
    const flags = resolveLabelRevealFlags();
    if (!flags.showLabel) return true;
    if (!flags.waitToShowLabel) return false;

    const explicitNextAt = Number(autoDrawTimerMeta.nextAtMs || 0);
    if (autoDrawTimerMeta.active || explicitNextAt > 0) {
      if (autoDrawTimerMeta.paused || (state.pauseState && state.pauseState.paused)) return true;
      const remainingMs = explicitNextAt > 0
        ? (explicitNextAt - Date.now())
        : (autoDrawTimerMeta.remainingMs - (performance.now() - autoDrawTimerMeta.startPerfMs));
      return remainingMs > 3000;
    }
    if (state.pauseState && state.pauseState.paused) return true;
    if (currentCallShownAtMs <= 0) return false;
    return (Date.now() - currentCallShownAtMs) < 3000;
  }

  function ensureLabelRevealTimer(shouldWait) {
    if (!shouldWait) {
      stopLabelRevealTimer();
      return;
    }
    if (labelRevealCheckTimer !== null) return;
    labelRevealCheckTimer = setInterval(() => {
      if (state.inStandby || state.drawnKeys.length === 0) {
        stopLabelRevealTimer();
        return;
      }
      const cur = state.itemByKey.get(state.drawnKeys[state.drawnKeys.length - 1]);
      const rawImg = state.currentImageUrlOverride || (cur && (cur.imageUrl || cur.imageDataUrl)) || '';
      const hasImg = Boolean(resolveImageUrl(rawImg));
      if (!shouldHideCurrentLabel(cur, hasImg)) {
        stopLabelRevealTimer();
        renderAll();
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

  function resolveColumnLabels(arr) {
    if (Core && Core.resolveColumnShortCodes) return Core.resolveColumnShortCodes(arr);
    const defs = ['B', 'I', 'N', 'G', 'O'];
    return defs.map((d, i) => (Array.isArray(arr) && arr[i] ? String(arr[i]).trim() : '') || d);
  }

  function resolveColumnFullNames(arr) {
    if (Core && Core.resolveColumnFullNames) return Core.resolveColumnFullNames(arr);
    return [0, 1, 2, 3, 4].map((i) => (Array.isArray(arr) && arr[i] ? String(arr[i]).trim() : ''));
  }

  function resolveColumnColors(arr) {
    if (Core && Core.resolveColumnColors) return Core.resolveColumnColors(arr);
    const defs = ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'];
    return defs.map((d, i) => (Array.isArray(arr) && /^#[0-9a-fA-F]{6}$/.test(String(arr[i] || '').trim())) ? String(arr[i]).trim() : d);
  }

  function applyColumnColorsToRoot(colors) {
    const resolved = resolveColumnColors(colors);
    const root = document.documentElement;
    for (let i = 0; i < 5; i++) {
      const hex = resolved[i];
      const text = (Core && Core.getContrastTextColor) ? Core.getContrastTextColor(hex) : '#111827';
      root.style.setProperty('--col' + (i + 1) + '-bg', hex);
      root.style.setProperty('--col' + (i + 1) + '-text', text);
    }
    return resolved;
  }

  function fitBoardText() {
    const sampleCell = dom.boardColumns.querySelector('.board-cell:not(.filler)');
    if (!sampleCell) return;
    const cellH = sampleCell.getBoundingClientRect().height;
    if (cellH <= 0) return;

    const scale = Math.max(0.5, Math.min(2.0, parseFloat(state.displaySettings.boardFontScale) || 1.0));
    // Same calibrated 100% baseline as Audience Display
    const basePx = Math.max(7.1, Math.min(16.5, cellH * 0.39));
    const maxAllowed = Math.max(8, cellH * 0.9);
    const uniformPx = Math.max(5.5, Math.min(maxAllowed, Math.min(36, basePx * scale)));
    dom.boardColumns.style.setProperty('--board-font-size', uniformPx.toFixed(1) + 'px');
  }

  function renderBoardPlayersPanel(list) {
    if (!dom.boardPlayersPanel || !dom.boardPlayersList) return;
    const players = Array.isArray(list) ? list : [];
    if (dom.boardPlayersHeading) {
      dom.boardPlayersHeading.textContent = 'Joined Players (' + players.length + ')';
    }
    const frag = document.createDocumentFragment();
    players.forEach((pl) => {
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

  function renderPreGameQr(gameCode, joinUrl) {
    const showQr = state.showQrLobby !== false;
    if (showQr && gameCode && QR) {
      const targetUrl = joinUrl || (function () {
        try {
          const u = new URL('../', window.location.href);
          u.searchParams.set('code', gameCode);
          return u.toString();
        } catch (e) {
          return '?code=' + encodeURIComponent(gameCode);
        }
      })();
      dom.stageWaitingDefault.style.display = 'none';
      dom.stageJoinQrWrap.style.display = 'flex';
      dom.stageJoinQrCode.textContent = String(gameCode);
      dom.stageJoinQrUrl.textContent = targetUrl.replace(/^https?:\/\//i, '');
      if (targetUrl !== lastRenderedQrUrl) {
        try {
          dom.stageJoinQrBox.innerHTML = QR.toSvgString(targetUrl, { quietZone: 4 });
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
    renderLobbyPlayers();
  }

  function renderBoard(items, calledSet, currentKey, colNames) {
    if (!Array.isArray(items) || items.length === 0) {
      dom.boardColumns.innerHTML = '<div class="board-empty">Waiting for bingo library…</div>';
      return;
    }

    const cols = [[], [], [], [], []];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const cIdx = Math.max(0, Math.min(4, (Number(it.column) || 1) - 1));
      cols[cIdx].push(it);
    }

    let maxRows = 1;
    for (let c = 0; c < 5; c++) {
      cols[c].sort((a, b) => {
        const diff = Number(a.number) - Number(b.number);
        return diff !== 0 ? diff : String(a.label || '').localeCompare(String(b.label || ''));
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
      colWrap.appendChild(hdr);

      const cellsWrap = document.createElement('div');
      cellsWrap.className = 'board-col-cells';
      cellsWrap.style.gridTemplateRows = 'repeat(' + maxRows + ', minmax(0, 1fr))';

      for (let r = 0; r < maxRows; r++) {
        const cell = document.createElement('div');
        if (r < cols[c].length) {
          const it = cols[c][r];
          const k = itemKey(it);
          const isCalled = calledSet.has(k);
          const isLatest = currentKey && k === currentKey;
          cell.className = 'board-cell col-' + colNum + (isCalled ? ' called' : '') + (isLatest ? ' latest' : '');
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

  function renderRecentCallsBar(drawnItems, includeCurrent, colNames) {
    const pool = (includeCurrent === false && drawnItems.length > 0)
      ? drawnItems.slice(0, -1)
      : drawnItems;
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
    const ps = state.pauseState;
    const visible = Boolean(ps && ps.paused && ps.showOverlay && !state.inStandby);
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

  function renderRoundSummaryOverlay() {
    if (!dom.roundSummaryOverlay) return;
    const rs = state.roundSummary;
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
      winners.forEach((w, idx) => {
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

  function renderResultOverlay() {
    const cfg = state.displaySettings || {};
    const ov = state.overlayState;
    if (!ov || (cfg.enableBingoFlash === false && ov.status !== 'verifying' && ov.status !== 'false_x')) {
      dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x');
      dom.resultOverlay.style.display = 'none';
      dom.resultOverlay.style.visibility = 'hidden';
      dom.resultOverlay.hidden = true;
      dom.resultOverlayTitle.textContent = '';
      dom.resultOverlayDetail.textContent = '';
      if (dom.resultOverlayPlayer) {
        dom.resultOverlayPlayer.textContent = '';
        dom.resultOverlayPlayer.style.display = 'none';
      }
      return;
    }

    const st = String(ov.status || ov.type || '').toLowerCase();
    const isVerifying = st === 'verifying';
    const isFalseX = st === 'false_x';
    const isBingo = st === 'bingo';
    const speedSec = Math.max(0.15, Math.min(3, parseFloat(cfg.bingoFlashSpeed) || 0.65));

    dom.resultOverlay.hidden = false;
    dom.resultOverlay.style.visibility = 'visible';
    dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x');
    dom.resultOverlay.style.display = 'flex';
    void dom.resultOverlay.offsetWidth;

    if (dom.resultOverlayPlayer) {
      const pName = String(ov.playerName || '').trim();
      const winCards = Array.isArray(ov.winningCards) ? ov.winningCards : [];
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
    } else if (isFalseX) {
      dom.resultOverlay.classList.add('is-false-x');
      dom.resultOverlay.style.setProperty('--overlay-color', '#ef4444');
      dom.resultOverlayTitle.textContent = '✕';
      dom.resultOverlayDetail.textContent = '';
    } else if (isBingo) {
      const winCards = Array.isArray(ov.winningCards) ? ov.winningCards : [];
      dom.resultOverlay.classList.add('is-bingo');
      dom.resultOverlay.style.setProperty('--flash-speed', speedSec + 's');
      dom.resultOverlay.style.setProperty('--overlay-color', cfg.bingoColor || '#fbbf24');
      dom.resultOverlayTitle.textContent = (cfg.bingoMessage || 'BINGO').trim() || 'BINGO';
      if (winCards.length > 1) {
        dom.resultOverlayDetail.textContent = winCards.map((wc, i) => {
          const num = wc && wc.cardNumber ? wc.cardNumber : (i + 1);
          const lt = wc && wc.linesText ? String(wc.linesText).trim() : '';
          return 'Card ' + num + (lt ? (': ' + lt) : '');
        }).join(' · ');
      } else {
        dom.resultOverlayDetail.textContent = ov.detailText || (ov.linesText ? (ov.seed ? ('Card #' + ov.seed + ' · ' + ov.linesText) : ov.linesText) : (ov.seed ? ('Card #' + ov.seed) : ''));
      }
    } else {
      dom.resultOverlay.classList.add('is-no-bingo');
      dom.resultOverlay.style.setProperty('--flash-speed', speedSec + 's');
      dom.resultOverlay.style.setProperty('--overlay-color', cfg.noBingoColor || '#f87171');
      dom.resultOverlayTitle.textContent = (cfg.noBingoMessage || 'No Bingo').trim() || 'No Bingo';
      dom.resultOverlayDetail.textContent = ov.detailText || (ov.playerName ? String(ov.playerName).toUpperCase() : (ov.seed ? ('Card #' + ov.seed) : ''));
    }
  }

  function renderAll() {
    const cfg = state.displaySettings;
    applyTheme(cfg.theme || 'dark');

    if (state.inStandby) {
      dom.standbyScreen.style.display = 'flex';
      dom.tvShell.style.display = 'none';
      dom.resultOverlay.style.display = 'none';
      dom.resultOverlay.hidden = true;
      if (dom.roundSummaryOverlay) {
        dom.roundSummaryOverlay.style.display = 'none';
        dom.roundSummaryOverlay.hidden = true;
      }
      renderPauseOverlay();
      return;
    }

    dom.standbyScreen.style.display = 'none';
    dom.tvShell.style.display = 'grid';

    const resolvedColors = applyColumnColorsToRoot(state.columnColors);
    const colNames = resolveColumnLabels(state.columnLabels);
    const colFullNames = resolveColumnFullNames(state.columnFullNames);

    const drawnItems = state.drawnKeys.map((k) => state.itemByKey.get(k)).filter(Boolean);
    const current = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const currentKey = current ? itemKey(current) : null;

    dom.tvTitle.textContent = state.libraryName || 'ULTIMATE BINGO PARTY';
    dom.tvCounter.textContent = state.items.length > 0
      ? (drawnItems.length + ' / ' + state.items.length + ' called')
      : (drawnItems.length + ' called');

    if (state.gameCode) {
      dom.tvGameCodeBadge.style.display = 'inline-flex';
      dom.tvGameCodeVal.textContent = String(state.gameCode);
      const shortHost = state.joinUrlShort || (state.joinUrl ? state.joinUrl.replace(/^https?:\/\//i, '').replace(/\?.*$/, '').replace(/\/+$/, '') : '');
      dom.tvJoinUrl.textContent = shortHost ? (shortHost + ' ·') : 'Phone Play ·';
    } else {
      dom.tvGameCodeBadge.style.display = 'none';
    }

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
      renderPreGameQr(state.gameCode, state.joinUrl);
    } else {
      dom.stageWaiting.style.display = 'none';
      dom.stageOverlay.style.display = 'flex';

      const drawKey = currentKey + ':' + drawnItems.length;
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

      const colNum = Math.max(1, Math.min(5, Number(current.column) || 1));
      const colIdx = colNum - 1;

      function applyGradientStage() {
        dom.stageBox.classList.add('text-only-draw');
        dom.stageBackdrop.style.display = 'none';
        dom.stageImageWrap.style.display = 'none';
        const grad = (Core && Core.buildColumnGradient)
          ? Core.buildColumnGradient(resolvedColors[colIdx])
          : { background: resolvedColors[colIdx], textColor: '#111827', textShadow: 'none' };
        dom.stageBox.style.background = grad.background;
        dom.stageLabel.style.color = '';
        dom.stageLabel.style.textShadow = '';
      }

      const rawImg = state.currentImageUrlOverride || current.imageUrl || current.imageDataUrl || '';
      const imgUrl = resolveImageUrl(rawImg);
      hideCurrentLabel = shouldHideCurrentLabel(current, Boolean(imgUrl));
      const revealFlags = resolveLabelRevealFlags();
      ensureLabelRevealTimer(hideCurrentLabel && revealFlags.showLabel && revealFlags.waitToShowLabel);

      if (imgUrl) {
        dom.stageBox.classList.remove('text-only-draw');
        dom.stageBox.style.background = '';
        dom.stageLabel.style.color = '';
        dom.stageLabel.style.textShadow = '';
        dom.stageBackdrop.style.display = 'block';
        dom.stageBackdrop.style.backgroundImage = 'url("' + imgUrl + '")';
        dom.stageImageWrap.style.display = 'flex';
        dom.stageImage.onerror = applyGradientStage;
        dom.stageImage.src = imgUrl;
        dom.stageImage.alt = current.label || '';
        dom.stageImage.classList.toggle('fit-contain', cfg.imageFit === 'contain');
      } else {
        dom.stageImage.onerror = null;
        applyGradientStage();
      }

      dom.stageColumnBadge.className = 'stage-column-badge col-' + colNum;
      dom.stageColumnBadge.textContent = colFullNames[colIdx] || colNames[colIdx];
      dom.stageColumnBadge.style.display = 'inline-flex';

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

    const visibleDrawnItems = hideCurrentLabel ? drawnItems.slice(0, -1) : drawnItems;
    const visibleDrawnKeys = hideCurrentLabel ? state.drawnKeys.slice(0, -1) : state.drawnKeys;
    const visibleCurrentKey = hideCurrentLabel ? null : currentKey;
    const showingQrLobby = (drawnItems.length === 0) && (state.showQrLobby !== false) && Boolean(state.gameCode);
    if (showingQrLobby) {
      if (dom.boardColumns) dom.boardColumns.style.display = 'none';
      if (dom.boardPlayersPanel) dom.boardPlayersPanel.style.display = 'flex';
      renderBoardPlayersPanel(state.players);
    } else {
      if (dom.boardPlayersPanel) dom.boardPlayersPanel.style.display = 'none';
      if (dom.boardColumns) dom.boardColumns.style.display = '';
      renderBoard(state.items, new Set(visibleDrawnKeys), visibleCurrentKey, colNames);
    }
    const effectiveRevealFlags = resolveLabelRevealFlags();
    const effectiveIncludeCurrent = (cfg.includeCurrentInHistory !== false)
      && effectiveRevealFlags.showLabel
      && !effectiveRevealFlags.waitToShowLabel
      && !hideCurrentLabel;
    renderRecentCallsBar(visibleDrawnItems, effectiveIncludeCurrent, colNames);
    renderRoundSummaryOverlay();
    renderResultOverlay();
    renderPauseOverlay();
  }

  // ==================== CAST MESSAGE HANDLER ====================
  function sendToSender(senderId, type, payload) {
    if (!castContext) return;
    try {
      const msg = { type: type, payload: payload || {} };
      if (senderId) {
        castContext.sendCustomMessage(CAST_NAMESPACE, senderId, msg);
      } else {
        castContext.sendCustomMessage(CAST_NAMESPACE, undefined, msg);
      }
    } catch (e) {}
  }

  function handleMessage(rawData, senderId) {
    let msg = rawData;
    if (typeof rawData === 'string') {
      try { msg = JSON.parse(rawData); } catch (e) { return; }
    }
    if (!msg || typeof msg !== 'object' || !msg.type) return;
    const p = msg.payload || {};

    if (msg.type === 'PING') {
      sendToSender(senderId, 'PONG', { ts: Date.now() });
      return;
    }

    if (msg.type === 'STANDBY') {
      clearOverlayTimers();
      applyAutoDrawTimer(null);
      state.inStandby = true;
      state.overlayState = null;
      state.roundSummary = null;
      state.pauseState = { paused: false, showOverlay: false };
      dom.standbyTitle.textContent = p.title || 'Ultimate Bingo Party';
      dom.standbySub.textContent = p.subtitle || 'Connected to TV · Waiting for the caller to select a game…';
      dom.standbyStatusPill.textContent = p.pill || 'Ready for Next Game';
      renderAll();
      return;
    }

    if (msg.type === 'PAUSE_STATE') {
      state.pauseState = {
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
      applyAutoDrawTimer(p);
      return;
    }

    if (msg.type === 'STATE_SYNC') {
      state.inStandby = false;
      state.libraryName = p.libraryName || 'Ultimate Bingo Party';
      if (typeof p.hasFreeSpace === 'boolean') state.hasFreeSpace = p.hasFreeSpace;
      if (Array.isArray(p.columnLabels)) state.columnLabels = p.columnLabels;
      if (Array.isArray(p.columnFullNames)) state.columnFullNames = p.columnFullNames;
      if (Array.isArray(p.columnColors)) state.columnColors = p.columnColors;
      if (Array.isArray(p.items)) {
        state.items = p.items;
        state.itemByKey = new Map();
        p.items.forEach((it) => state.itemByKey.set(itemKey(it), it));
      }
      state.drawnKeys = Array.isArray(p.drawnKeys) ? p.drawnKeys.map(String) : [];
      state.currentImageUrlOverride = p.currentImageUrl ? String(p.currentImageUrl) : '';
      state.gameCode = p.gameCode || null;
      state.joinUrl = p.joinUrl || null;
      state.joinUrlShort = p.joinUrlShort || null;
      if (typeof p.showQrLobby === 'boolean') state.showQrLobby = p.showQrLobby;
      if (typeof p.showLabel === 'boolean') state.showLabel = p.showLabel;
      if (typeof p.waitToShowLabel === 'boolean') state.waitToShowLabel = p.waitToShowLabel;
      if (Array.isArray(p.players)) state.players = p.players;
      if (p.roundSummary !== undefined) state.roundSummary = p.roundSummary;
      if (p.displaySettings && typeof p.displaySettings === 'object') {
        state.displaySettings = Object.assign({}, state.displaySettings, p.displaySettings);
        if (typeof p.displaySettings.showLabel === 'boolean') state.showLabel = p.displaySettings.showLabel;
        if (typeof p.displaySettings.waitToShowLabel === 'boolean') state.waitToShowLabel = p.displaySettings.waitToShowLabel;
      }
      if (p.overlayState !== undefined) {
        state.overlayState = p.overlayState;
      }
      if (p.pauseState && typeof p.pauseState === 'object') {
        state.pauseState = {
          paused: Boolean(p.pauseState.paused),
          showOverlay: Boolean(p.pauseState.showOverlay)
        };
      } else {
        state.pauseState = { paused: false, showOverlay: false };
      }
      if (p.autoDrawTimer !== undefined) {
        applyAutoDrawTimer(p.autoDrawTimer);
      } else if (state.roundSummary || state.drawnKeys.length === 0) {
        applyAutoDrawTimer(null);
      }
      renderAll();
      return;
    }

    if (msg.type === 'DRAW_UPDATE') {
      clearOverlayTimers();
      state.inStandby = false;
      state.roundSummary = null;
      state.pauseState = { paused: false, showOverlay: false };
      if (Array.isArray(p.drawnKeys)) {
        state.drawnKeys = p.drawnKeys.map(String);
      }
      state.currentImageUrlOverride = p.currentImageUrl !== undefined ? String(p.currentImageUrl || '') : '';
      if (p.gameCode !== undefined) state.gameCode = p.gameCode;
      if (p.joinUrl !== undefined) state.joinUrl = p.joinUrl;
      if (p.joinUrlShort !== undefined) state.joinUrlShort = p.joinUrlShort;
      if (typeof p.showQrLobby === 'boolean') state.showQrLobby = p.showQrLobby;
      if (typeof p.showLabel === 'boolean') state.showLabel = p.showLabel;
      if (typeof p.waitToShowLabel === 'boolean') state.waitToShowLabel = p.waitToShowLabel;
      if (Array.isArray(p.players)) state.players = p.players;
      if (p.clearOverlay !== false) state.overlayState = null;
      if (p.autoDrawTimer !== undefined) {
        applyAutoDrawTimer(p.autoDrawTimer);
      }
      renderAll();
      return;
    }

    if (msg.type === 'CLAIM_VERIFYING') {
      clearOverlayTimers();
      state.inStandby = false;
      state.roundSummary = null;
      dom.standbyScreen.style.display = 'none';
      dom.tvShell.style.display = 'grid';
      renderRoundSummaryOverlay();
      state.overlayState = {
        status: 'verifying',
        playerName: String(p.playerName || 'Player').trim()
      };
      renderResultOverlay();
      return;
    }

    if (msg.type === 'CLAIM_FALSE_X') {
      clearOverlayTimers();
      state.inStandby = false;
      state.roundSummary = null;
      dom.standbyScreen.style.display = 'none';
      dom.tvShell.style.display = 'grid';
      renderRoundSummaryOverlay();
      const playerName = String(p.playerName || '').trim();
      const xFlashMs = Math.max(200, Number(p.xFlashMs) || 700);
      const noBingoMs = Math.max(500, Number(p.noBingoMs) || 2000);
      state.overlayState = { status: 'false_x', playerName: playerName };
      renderResultOverlay();
      overlayTimerA = setTimeout(() => {
        overlayTimerA = null;
        state.overlayState = {
          status: 'no-bingo',
          playerName: playerName,
          detailText: playerName ? playerName.toUpperCase() : ''
        };
        renderResultOverlay();
        overlayTimerB = setTimeout(() => {
          overlayTimerB = null;
          state.overlayState = null;
          renderResultOverlay();
        }, noBingoMs);
      }, xFlashMs);
      return;
    }

    if (msg.type === 'ROUND_SUMMARY') {
      clearOverlayTimers();
      applyAutoDrawTimer(null);
      state.inStandby = false;
      state.overlayState = null;
      state.pauseState = { paused: false, showOverlay: false };
      state.roundSummary = {
        roundNumber: Number(p.roundNumber) || 1,
        winners: Array.isArray(p.winners) ? p.winners : []
      };
      dom.standbyScreen.style.display = 'none';
      dom.tvShell.style.display = 'grid';
      renderPauseOverlay();
      renderResultOverlay();
      renderRoundSummaryOverlay();
      return;
    }

    if (msg.type === 'VERIFY_OVERLAY' || msg.type === 'CLEAR_OVERLAY') {
      clearOverlayTimers();
      const st = String(p.status || p.type || '').toLowerCase();
      if (msg.type === 'CLEAR_OVERLAY' || !st || st === 'clear' || st === 'none' || st === 'dismiss') {
        state.overlayState = null;
        if (p.clearRoundSummary !== false) state.roundSummary = null;
      } else {
        state.inStandby = false;
        state.roundSummary = null;
        dom.standbyScreen.style.display = 'none';
        dom.tvShell.style.display = 'grid';
        state.overlayState = {
          status: st,
          playerName: p.playerName ? String(p.playerName).trim() : '',
          seed: p.seed,
          linesText: p.linesText || p.winningLines || '',
          detailText: p.detailText || p.detail || '',
          winningCards: Array.isArray(p.winningCards) ? p.winningCards : []
        };
      }
      renderRoundSummaryOverlay();
      renderResultOverlay();
      return;
    }

    if (msg.type === 'DISPLAY_SETTINGS') {
      const prevInclude = state.displaySettings.includeCurrentInHistory;
      const prevFit = state.displaySettings.imageFit;
      const prevShowNum = state.displaySettings.showNumberOnOverlay;
      const prevShowLabel = state.showLabel;
      const prevWaitLabel = state.waitToShowLabel;
      state.displaySettings = Object.assign({}, state.displaySettings, p);
      if (typeof p.showLabel === 'boolean') state.showLabel = p.showLabel;
      if (typeof p.waitToShowLabel === 'boolean') state.waitToShowLabel = p.waitToShowLabel;
      applyTheme(state.displaySettings.theme || 'dark');
      fitBoardText();
      renderResultOverlay();
      if (
        state.displaySettings.includeCurrentInHistory !== prevInclude ||
        state.displaySettings.imageFit !== prevFit ||
        state.displaySettings.showNumberOnOverlay !== prevShowNum ||
        state.showLabel !== prevShowLabel ||
        state.waitToShowLabel !== prevWaitLabel
      ) {
        renderAll();
      }
      return;
    }
  }

  // ==================== CAF RECEIVER BOOT ====================
  function bootCastReceiver() {
    if (!window.cast || !window.cast.framework || !window.cast.framework.CastReceiverContext) {
      return false;
    }
    try {
      castContext = window.cast.framework.CastReceiverContext.getInstance();

      castContext.addCustomMessageListener(CAST_NAMESPACE, (event) => {
        handleMessage(event.data, event.senderId);
      });

      const sysEvents = window.cast.framework.system.EventType;
      castContext.addEventListener(sysEvents.READY, () => {
        sendToSender(undefined, 'RECEIVER_READY', {
          receiverVersion: RECEIVER_VERSION,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight
        });
      });

      castContext.addEventListener(sysEvents.SENDER_CONNECTED, (event) => {
        sendToSender(event.senderId, 'RECEIVER_READY', {
          receiverVersion: RECEIVER_VERSION,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight
        });
      });

      const options = new window.cast.framework.CastReceiverOptions();
      options.customNamespaces = {};
      options.customNamespaces[CAST_NAMESPACE] = window.cast.framework.system.MessageType.JSON;
      options.disableIdleTimeout = true;
      options.maxInactivity = 3600; // 1 hour inactivity tolerance for live bingo halls

      castContext.start(options);
      return true;
    } catch (e) {
      return false;
    }
  }

  window.addEventListener('resize', () => setTimeout(fitBoardText, 80));

  // Expose test/preview hook
  window.__castHandleMessage = handleMessage;

  // Browser preview mode (?preview=1 or ?preview=qr) for testing without a physical Chromecast
  const params = new URLSearchParams(window.location.search);
  const previewMode = params.get('preview');
  if (previewMode) {
    const sampleItems = [];
    const colNames = ['Lakes', 'Rivers', 'Bridges', 'Islands', 'Waterfalls'];
    const samples = [
      ['Lake Tahoe', 'Crater Lake', 'Lake Superior', 'Lake Como', 'Lake Baikal', 'Lake Victoria'],
      ['Amazon River', 'Nile River', 'Danube River', 'Colorado River', 'Thames River', 'Mekong River'],
      ['Golden Gate', 'Brooklyn Bridge', 'Tower Bridge', 'Sydney Harbour', 'Rialto Bridge', 'Millau Viaduct'],
      ['Santorini', 'Maui', 'Iceland', 'Bora Bora', 'Madagascar', 'Kyushu'],
      ['Niagara Falls', 'Victoria Falls', 'Iguazu Falls', 'Angel Falls', 'Yosemite Falls', 'Gullfoss']
    ];
    let num = 1;
    for (let c = 0; c < 5; c++) {
      for (let r = 0; r < samples[c].length; r++) {
        sampleItems.push({
          key: num + '|' + samples[c][r].toLowerCase(),
          number: num,
          label: samples[c][r],
          column: c + 1,
          imageUrl: ''
        });
        num++;
      }
    }
    const drawn = previewMode === 'qr' ? [] : [sampleItems[0].key, sampleItems[7].key, sampleItems[12].key, sampleItems[24].key];
    handleMessage({
      type: 'STATE_SYNC',
      payload: {
        libraryName: 'World Geography Bingo (TV Preview)',
        hasFreeSpace: true,
        columnLabels: ['B', 'I', 'N', 'G', 'O'],
        columnFullNames: colNames,
        columnColors: ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
        items: sampleItems,
        drawnKeys: drawn,
        gameCode: 'TVX',
        joinUrl: 'https://ultimatebingo.party/?code=TVX',
        joinUrlShort: 'ultimatebingo.party',
        displaySettings: state.displaySettings
      }
    });
  } else {
    bootCastReceiver();
  }
})();
