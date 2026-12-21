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
  const $ = (id) => document.getElementById(id);

  const state = {
    user: null,
    libraries: [],
    activeLibId: null,
    catalogPacks: [],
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
      noBingoColor: '#f87171'
    },
    drawnKeys: [],
    overlayState: null,
    activeVerifiedSeed: null,
    previewSeed: 482917,
    lastGeneratedSeeds: [],
    pendingRowUploadIdx: null,
    saveTimer: null,
    displaySaveTimer: null
  };

  function isOwnerUser() {
    return Boolean(state.user && state.user.role === 'owner');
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
    if (s.startsWith('assets/')) return '../' + s;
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
    merged.templateImages = [];
    merged.freeSpace = lib ? Boolean(lib.hasFreeSpace) : true;
    merged.columnLabels = getResolvedColLabels(lib);
    merged.columnColors = getResolvedColColors(lib);
    if (!merged.headerTitle && lib) merged.headerTitle = lib.name.toUpperCase();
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
    } else if (msg.type === 'CMD_VERIFY_SEED' && msg.payload) {
      const res = runCardVerification(msg.payload.seed, true, { triggerOverlay: true });
      sync.send('VERIFY_RESULT', res);
    }
  });

  function buildDisplayPayload() {
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const part = Core.partitionLibraryIntoColumns(items);
    const byKey = new Map();
    items.forEach((it) => byKey.set(Core.getItemKey(it), it));

    const drawnItems = state.drawnKeys.map((k) => byKey.get(k)).filter(Boolean);
    const current = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const currentKey = current ? Core.getItemKey(current) : null;

    return {
      // Title ALWAYS equals active library name!
      displayConfig: Object.assign({}, state.displayConfig, {
        title: lib ? lib.name : 'BINGO STUDIO'
      }),
      overlayState: state.overlayState ? Object.assign({}, state.overlayState) : null,
      columnLabels: getResolvedColLabels(lib),
      columnFullNames: getResolvedColFullNames(lib),
      columnColors: getResolvedColColors(lib),
      gameCode: null,
      freeSpace: lib ? Boolean(lib.hasFreeSpace) : true,
      currentItem: current ? {
        key: currentKey,
        number: current.number,
        label: current.label,
        column: part.columnByKey.get(currentKey) || 1,
        imageDataUrl: resolveAssetUrl(current.imageRef || '')
      } : null,
      allItems: part.sorted.map((it) => {
        const k = Core.getItemKey(it);
        return { key: k, number: it.number, label: it.label, column: part.columnByKey.get(k) || 1 };
      }),
      drawnItems: drawnItems.map((it) => {
        const k = Core.getItemKey(it);
        return { key: k, number: it.number, label: it.label, column: part.columnByKey.get(k) || 1 };
      }),
      totalLibraryCount: items.length
    };
  }

  function broadcastDisplayState() {
    sync.send('STATE_UPDATE', buildDisplayPayload());
  }

  // ==================== PERSISTENCE (MySQL API) ====================
  function scheduleLibrarySave(clearPaperSeeds) {
    const lib = getActiveLib();
    if (!lib) return;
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
        const idx = state.libraries.findIndex((l) => l.id === lib.id);
        if (idx !== -1 && res.library) {
          // Preserve in-memory _csvImageHint across saves so subsequent batch uploads can match exact CSV filenames
          const hintByKey = new Map();
          (lib.items || []).forEach((it) => {
            if (it._csvImageHint) hintByKey.set(Core.getItemKey(it), it._csvImageHint);
          });
          (res.library.items || []).forEach((it) => {
            const h = hintByKey.get(Core.getItemKey(it));
            if (h) it._csvImageHint = h;
          });
          state.libraries[idx] = res.library;
        }
        $('libSaveIndicator').textContent = 'Saved';
        updatePaperSeedIndicators();
      } catch (err) {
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
  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll('.nav-tab').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === 'panel-' + tab);
    });
    if (tab === 'designer') renderDesignerPreview();
    if (tab === 'caller') renderCallerTab();
    if (tab === 'settings') loadApiTokens();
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
    $('paperSeedsLibNote').textContent = cnt + ' registered paper seed' + (cnt === 1 ? '' : 's');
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
    $('noLibsEmptyState').style.display = hasLib ? 'none' : 'block';
    $('columnsBarCard').style.display = hasLib ? 'block' : 'none';
    $('libraryEditorWrap').style.display = hasLib ? 'grid' : 'none';
    $('btnDupLib').disabled = !hasLib;
    $('btnRenameLib').disabled = !hasLib;
    $('btnDeleteLib').disabled = !hasLib;
    $('btnPublishCatalog').style.display = (hasLib && isOwnerUser()) ? 'inline-flex' : 'none';
    $('btnOwnerUploadSingleImg').style.display = (hasLib && isOwnerUser()) ? 'inline-flex' : 'none';
    $('btnOwnerBatchUpload').style.display = (hasLib && isOwnerUser()) ? 'inline-flex' : 'none';
    $('btnOwnerMatchUploaded').style.display = (hasLib && isOwnerUser()) ? 'inline-flex' : 'none';

    if (!lib) {
      $('libraryStatusBanner').className = 'status-banner info';
      $('libraryStatusText').textContent = 'Create a library or import a starter pack from the Shared Catalog to get started.';
      return;
    }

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
      inUrl.placeholder = isOwnerUser() ? 'https://… or upload' : 'https://… (optional)';
      inUrl.value = it.imageRef || '';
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
      if (isOwnerUser()) {
        const btnRowUp = document.createElement('button');
        btnRowUp.type = 'button';
        btnRowUp.className = 'btn btn-sm btn-warn';
        btnRowUp.textContent = '📤';
        btnRowUp.title = 'Upload curated image for this item';
        btnRowUp.addEventListener('click', () => {
          state.pendingRowUploadIdx = origIdx;
          $('ownerRowImgInput').click();
        });
        imgWrap.appendChild(btnRowUp);
      }
      tdImg.appendChild(imgWrap);

      const tdAct = document.createElement('td');
      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-sm btn-danger';
      btnDel.textContent = '×';
      btnDel.title = 'Remove item';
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
        if (!lib) return;
        lib.template = Themes.applyTheme(getEffectiveTemplate(lib), th.id);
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
    $('tplSubtitle').value = t.subtitle || '';
    $('tplFontFamily').value = t.fontFamily || '"Segoe UI", system-ui, -apple-system, sans-serif';
    $('tplCellMode').value = t.cellContentMode || 'label';
    $('tplBgColor').value = t.bgColor || '#ffffff';
    $('tplHeaderColor').value = t.headerColor || '#1e3a8a';
    $('tplColBg').value = t.columnHeaderBg || '#1e3a8a';
    $('tplColText').value = t.columnHeaderColor || '#ffffff';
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
  }

  async function renderDesignerPreview() {
    const lib = getActiveLib();
    const canvas = $('cardPreviewCanvas');
    if (!lib) return;
    const t = getEffectiveTemplate(lib);
    const layout = Renderer.computeSheetLayout(t);
    const cpp = Number(t.cardsPerPage) === 1 ? 1 : 2;
    $('layoutSummaryText').textContent = 'Sheet: ' + layout.pageWIn.toFixed(1) + '" × ' + layout.pageHIn.toFixed(1) + '" · ' + cpp + ' card' + (cpp === 1 ? '' : 's') + ' per page';
    $('previewSeedBadge').textContent = 'Seed #' + state.previewSeed;

    const items = (lib.items || []).map((it) => ({
      number: it.number,
      label: it.label,
      column: it.column,
      imageDataUrl: resolveAssetUrl(it.imageRef || '')
    }));
    const card = Core.generateCardFromSeed(items, state.previewSeed, Boolean(lib.hasFreeSpace));
    const scale = 96;
    canvas.width = Math.round(layout.cardWIn * scale);
    canvas.height = Math.round(layout.cardHIn * scale);
    await Renderer.renderCardToCanvas(canvas, card, t, { showDesignGuides: false });
  }

  async function handleGeneratePdf() {
    const lib = getActiveLib();
    if (!lib) return;
    const items = (lib.items || []).map((it) => ({
      number: it.number,
      label: it.label,
      column: it.column,
      imageDataUrl: resolveAssetUrl(it.imageRef || '')
    }));
    const needed = lib.hasFreeSpace ? 24 : 25;
    if (items.length < needed) {
      toast('Library needs at least ' + needed + ' items before generating a PDF.', 'err');
      return;
    }
    const val = Core.validateColumnCounts(items, lib.hasFreeSpace);
    if (!val.valid) {
      toast('Column minimum not met — ensure at least 5 items per column (4 in middle column with FREE space).', 'err');
      return;
    }

    const t = getEffectiveTemplate(lib);
    const cardCount = Math.max(1, Math.min(500, parseInt($('pdfCardCount').value, 10) || 20));
    t.cardCount = cardCount;
    const layout = Renderer.computeSheetLayout(t);
    const cpp = Number(t.cardsPerPage) === 1 ? 1 : 2;
    const pageCount = Math.ceil(cardCount / cpp);

    const btn = $('btnGeneratePdf');
    btn.disabled = true;
    $('pdfProgressWrap').style.display = 'block';
    $('pdfProgressFill').style.width = '5%';
    $('pdfProgressText').textContent = 'Generating ' + cardCount + ' unique cards…';

    try {
      const seeds = Core.generateUniqueSeeds(cardCount, new Set(lib.paperSeeds || []));
      const dpi = 150;
      const cardWpx = Math.round(layout.cardWIn * dpi);
      const cardHpx = Math.round(layout.cardHIn * dpi);
      const pageWpt = layout.pageWIn * 72;
      const pageHpt = layout.pageHIn * 72;
      const marginPt = layout.marginIn * 72;
      const gapPt = layout.gapIn * 72;
      const cardWpt = layout.cardWIn * 72;
      const cardHpt = layout.cardHIn * 72;

      const off = document.createElement('canvas');
      off.width = cardWpx;
      off.height = cardHpx;

      const pdf = PDF.createBuilder();
      for (let p = 0; p < pageCount; p++) {
        const placements = [];
        for (let slot = 0; slot < cpp; slot++) {
          const idx = p * cpp + slot;
          if (idx >= seeds.length) break;
          const card = Core.generateCardFromSeed(items, seeds[idx], Boolean(lib.hasFreeSpace));
          await Renderer.renderCardToCanvas(off, card, t, { showDesignGuides: false });
          const jpegBytes = PDF.canvasToJpegBytes(off, 0.9);
          const xPt = cpp === 1 ? marginPt : (layout.sideBySide ? (marginPt + slot * (cardWpt + gapPt)) : marginPt);
          const yPt = cpp === 1 ? marginPt : (layout.sideBySide ? marginPt : (marginPt + slot * (cardHpt + gapPt)));
          placements.push({ jpegBytes, widthPx: cardWpx, heightPx: cardHpx, xPt, yPt, wPt: cardWpt, hPt: cardHpt });

          const pct = Math.round(((idx + 1) / cardCount) * 90);
          $('pdfProgressFill').style.width = pct + '%';
          $('pdfProgressText').textContent = 'Rendered card ' + (idx + 1) + ' of ' + cardCount + '…';
          if (idx % 4 === 0) await new Promise((r) => setTimeout(r, 0));
        }
        pdf.addPage(pageWpt, pageHpt, placements);
      }

      const blob = pdf.buildBlob();
      const filename = (lib.slug || 'bingo') + '-' + cardCount + 'cards.pdf';
      const url = URL.createObjectURL(blob);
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
      $('pdfProgressText').textContent = 'Registering ' + seeds.length + ' paper seeds…';

      const regRes = await Api.request('/libraries/paper-seeds/register', {
        method: 'POST',
        body: { libraryId: lib.id, seeds: seeds, batchLabel: filename }
      });
      lib.paperSeeds = regRes.paperSeeds || [];
      lib.paperSeedCount = lib.paperSeeds.length;
      updatePaperSeedIndicators();
      $('pdfProgressText').textContent = 'Done! Downloaded ' + filename + ' & registered ' + seeds.length + ' paper seeds.';
      toast('Generated ' + cardCount + ' cards & registered paper seeds!', 'ok');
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

    $('callerFreeBadge').textContent = lib && !lib.hasFreeSpace ? 'No FREE Space' : 'FREE Space On';
    $('statDrawn').textContent = String(drawnCount);
    $('statRemaining').textContent = String(remaining);
    $('statTotal').textContent = String(total);
    $('btnDrawNext').disabled = remaining === 0;
    $('btnDrawNext').textContent = remaining === 0 && total > 0 ? 'All Labels Drawn' : 'Draw Next';
    $('btnUndoDraw').disabled = drawnCount === 0;
    $('btnDismissOverlay').style.display = state.overlayState ? 'inline-flex' : 'none';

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
  }

  function handleDrawNext() {
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    if (items.length === 0) return toast('Add items to your library first!', 'err');
    state.overlayState = null;
    const next = Core.drawRandomUnselected(items, new Set(state.drawnKeys));
    if (!next) return toast('All labels have been drawn!', 'ok');
    state.drawnKeys.push(Core.getItemKey(next));
    renderCallerTab();
    broadcastDisplayState();
  }

  function handleUndoDraw() {
    if (state.drawnKeys.length === 0) return;
    state.overlayState = null;
    state.drawnKeys.pop();
    renderCallerTab();
    broadcastDisplayState();
  }

  function handleResetGame(skipConfirm) {
    if (!skipConfirm && state.drawnKeys.length > 0 && !window.confirm('Start a new game and clear all drawn labels?')) {
      return;
    }
    state.drawnKeys = [];
    state.overlayState = null;
    clearVerification();
    renderCallerTab();
    broadcastDisplayState();
    toast('Started a fresh game.', 'ok');
  }

  function clearVerification() {
    state.activeVerifiedSeed = null;
    $('verifySeedInput').value = '';
    $('verifyVerdict').style.display = 'none';
    $('verifyGridWrap').style.display = 'none';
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

    const regSeeds = new Set((lib && lib.paperSeeds) || []);
    const hasLedger = regSeeds.size > 0;
    const isRegistered = !hasLedger || regSeeds.has(seed);

    const card = Core.generateCardFromSeed(items, seed, Boolean(lib.hasFreeSpace));
    const check = Core.verifyCardBingo(card, new Set(state.drawnKeys));
    const validWin = check.hasBingo && isRegistered;

    const verdict = $('verifyVerdict');
    verdict.style.display = 'block';
    verdict.className = 'verify-verdict ' + (validWin ? 'bingo' : 'nobingo');
    if (!isRegistered) {
      $('verdictTitle').textContent = '⚠️ Unregistered Card #' + seed;
      $('verdictDetail').textContent = 'This seed is not in this library\'s registered card ledger.';
    } else if (check.hasBingo) {
      $('verdictTitle').textContent = '🎉 BINGO! Card #' + seed;
      $('verdictDetail').textContent = 'Winning line(s): ' + check.winningLines.map((l) => l.name).join(', ');
    } else {
      $('verdictTitle').textContent = '❌ No Bingo — Card #' + seed;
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
      state.overlayState = {
        type: validWin ? 'bingo' : 'no-bingo',
        seed: seed,
        linesText: validWin ? check.winningLines.map((l) => l.name).join(', ') : '',
        detailText: !isRegistered ? ('Card #' + seed + ' is not registered') : ('Card #' + seed),
        ts: Date.now()
      };
      $('btnDismissOverlay').style.display = 'inline-flex';
      broadcastDisplayState();
    }
    return { ok: true, hasBingo: validWin, seed: seed };
  }

  // ==================== SHARED CATALOG MODAL ====================
  async function openCatalogModal() {
    $('catalogModal').style.display = 'flex';
    const grid = $('catalogPacksGrid');
    grid.innerHTML = '<div class="card-desc">Loading Shared Catalog…</div>';
    try {
      const res = await Api.request('/catalog');
      state.catalogPacks = res.packs || [];
      if (state.catalogPacks.length === 0) {
        grid.innerHTML = '<div class="card-desc">No shared catalog packs published yet.' +
          (state.user && state.user.role === 'owner' ? ' Visit Owner Admin → Shared Catalog to seed 3 starter packs!' : '') + '</div>';
        return;
      }
      grid.innerHTML = '';
      state.catalogPacks.forEach((p) => {
        const card = document.createElement('div');
        card.className = 'catalog-card';
        const cols = (p.defaultColumns && p.defaultColumns.labels) || Core.DEFAULT_COLUMN_CODES;
        const colors = (p.defaultColumns && p.defaultColumns.colors) || Core.DEFAULT_COLUMN_COLORS;
        const pills = colors.map((c, i) => '<span class="col-badge" style="background:' + c + '; color:' + Core.getContrastTextColor(c) + ';">' + esc(cols[i] || Core.DEFAULT_COLUMN_CODES[i]) + '</span>').join(' ');
        card.innerHTML =
          '<div>' +
            '<strong style="font-size:15px;">' + esc(p.name) + '</strong>' +
            '<div class="card-desc" style="margin-top:4px;">' + esc(p.description || '') + '</div>' +
            '<div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:8px;">' + pills + '</div>' +
          '</div>' +
          '<div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:6px;">' +
            '<span class="card-desc" style="margin:0;">' + p.itemCount + ' items</span>' +
            '<button class="btn btn-sm btn-primary btn-open-import" type="button">Import…</button>' +
          '</div>';
        card.querySelector('.btn-open-import').addEventListener('click', () => openImportPackModal(p));
        grid.appendChild(card);
      });
    } catch (err) {
      grid.innerHTML = '<div class="alert-error">' + esc(err.message) + '</div>';
    }
  }

  async function openImportPackModal(packSummary) {
    $('importPackId').value = String(packSummary.id);
    $('importPackTitle').textContent = 'Import "' + packSummary.name + '"';
    $('importPackName').value = packSummary.name;
    $('importPackFree').checked = true;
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
    $('dispEnableBingoFlash').checked = d.enableBingoFlash !== false;
    $('dispBingoMsg').value = d.bingoMessage || 'BINGO';
    $('dispFlashSpeed').value = String(d.bingoFlashSpeed || 0.65);
    $('dispBingoColor').value = d.bingoColor || '#fbbf24';
    $('dispNoBingoMsg').value = d.noBingoMessage || 'No Bingo';
    $('dispNoBingoColor').value = d.noBingoColor || '#f87171';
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
    $('linkOwnerAdmin').style.display = state.user.role === 'owner' ? 'inline-flex' : 'none';
    if (state.user.displaySettings) {
      state.displayConfig = Object.assign(state.displayConfig, state.user.displaySettings);
    }
    syncDisplaySettingsUI();

    const res = await Api.request('/libraries');
    state.libraries = res.libraries || [];
    state.activeLibId = state.libraries.length > 0 ? state.libraries[0].id : null;
    state.drawnKeys = [];
    renderLibraryTab();
    syncDesignerControls();
    renderCallerTab();
    broadcastDisplayState();
  }

  async function boot() {
    try {
      const me = await Api.request('/auth/me');
      Api.setCsrfToken(me.csrfToken || null);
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
      state.user = res.user;
      $('loginPw').value = '';
      await enterStudio();
    } catch (err) {
      showAuthErr(err.message);
    } finally {
      $('btnLogin').disabled = false;
    }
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
      state.user = res.user;
      $('regPw').value = '';
      $('regPw2').value = '';
      toast('Account created! Welcome to Bingo Studio.', 'ok');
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
    state.drawnKeys = [];
    await boot();
  });

  document.querySelectorAll('.nav-tab').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
  });

  $('librarySelect').addEventListener('change', (e) => {
    state.activeLibId = parseInt(e.target.value, 10) || null;
    state.drawnKeys = [];
    state.overlayState = null;
    clearVerification();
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
      toast('Duplicated into "' + res.library.name + '" (0 paper seeds).', 'ok');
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

  $('btnPublishCatalog').addEventListener('click', async () => {
    const lib = getActiveLib();
    if (!lib) return;
    if ((lib.items || []).length < 24) return toast('Catalog packs need at least 24 items.', 'err');
    const desc = window.prompt('Short description for Shared Catalog users:', 'Curated bingo pack: ' + lib.name);
    if (desc === null) return;
    try {
      const res = await Api.request('/catalog/publish-from-library', {
        method: 'POST',
        body: { libraryId: lib.id, description: desc.trim(), isPublished: true }
      });
      toast('Published "' + res.pack.name + '" to Shared Catalog!', 'ok');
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
          hasFreeSpace: $('importPackFree').checked,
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
      toast('Imported "' + res.library.name + '"!', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // Live URL / Curated Asset thumbnail preview on Add Item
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

  async function uploadCuratedFiles(filesList, onProgress) {
    const lib = getActiveLib();
    const folder = (lib && lib.slug) ? lib.slug : 'curated';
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

  $('btnOwnerUploadSingleImg').addEventListener('click', () => $('ownerSingleImgInput').click());
  $('ownerSingleImgInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const btn = $('btnOwnerUploadSingleImg');
    btn.disabled = true;
    btn.textContent = 'Uploading…';
    try {
      const up = await uploadCuratedFiles([file]);
      if (up[0]) {
        $('addImageUrl').value = up[0].imageRef;
        updateAddImgPreview();
        toast('Uploaded ' + up[0].filename, 'ok');
      }
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '📤 Upload';
    }
  });

  $('ownerRowImgInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const idx = state.pendingRowUploadIdx;
    state.pendingRowUploadIdx = null;
    const lib = getActiveLib();
    if (!file || !lib || idx === null || !lib.items[idx]) return;
    try {
      toast('Uploading ' + file.name + '…');
      const up = await uploadCuratedFiles([file]);
      if (up[0]) {
        lib.items[idx].imageRef = up[0].imageRef;
        scheduleLibrarySave(false);
        renderLibraryTab();
        toast('Attached ' + up[0].filename + ' to "' + lib.items[idx].label + '"', 'ok');
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  });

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
   * Smart multi-signal matcher: links uploaded/server curated images to library items
   * by exact CSV hint, normalized filename containment, label-word overlap, or unique item number.
   */
  function matchCuratedImagesToLibrary(lib, mediaEntries) {
    const norm = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
    const wordsOf = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter((w) => w.length >= 2);
    const numsOf = (s) => (String(s || '').match(/\d+/g) || []).map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n));

    const candidates = (mediaEntries || []).map((u) => {
      const orig = String(u.originalName || u.filename || '');
      const fname = String(u.filename || orig);
      const base = orig.replace(/\.[^.]+$/, '');
      const fBase = fname.replace(/\.[^.]+$/, '');
      return {
        imageRef: u.imageRef,
        origLower: orig.toLowerCase(),
        fnameLower: fname.toLowerCase(),
        baseNorm: norm(base),
        fBaseNorm: norm(fBase),
        words: new Set(wordsOf(base + ' ' + fBase)),
        nums: new Set(numsOf(base + ' ' + fBase))
      };
    });

    // Index numbers that appear in exactly ONE candidate image for unambiguous numeric matching
    const byNum = new Map();
    candidates.forEach((c) => {
      c.nums.forEach((n) => {
        if (!byNum.has(n)) byNum.set(n, []);
        byNum.get(n).push(c);
      });
    });

    let matched = 0;
    (lib.items || []).forEach((it) => {
      let hit = null;

      // 1. Exact/normalized match on CSV image filename hint
      if (it._csvImageHint) {
        const leaf = String(it._csvImageHint).replace(/^.*[\\/]/, '').toLowerCase();
        const leafBaseNorm = norm(leaf.replace(/\.[^.]+$/, ''));
        hit = candidates.find((c) => c.origLower === leaf || c.fnameLower === leaf || c.baseNorm === leafBaseNorm || c.fBaseNorm === leafBaseNorm);
      }

      // 2. Number + label overlap (e.g. #160 "Love To Ride" -> bikeparty-160-love-to-ride.jpg, or #29 "Costa Mesa Lodge #29" -> CostaMesa29.jpg)
      const itNum = Number(it.number);
      const lblNorm = norm(it.label);
      const lblWords = wordsOf(it.label);

      if (!hit && Number.isFinite(itNum)) {
        const numHits = byNum.get(itNum) || [];
        if (numHits.length === 1) {
          hit = numHits[0];
        } else if (numHits.length > 1) {
          let best = null;
          let bestScore = 0;
          numHits.forEach((c) => {
            let score = 0;
            if (lblNorm && (c.baseNorm.includes(lblNorm) || c.fBaseNorm.includes(lblNorm))) score += 100;
            lblWords.forEach((w) => { if (c.words.has(w) || c.baseNorm.includes(w)) score += 10; });
            if (score > bestScore) { bestScore = score; best = c; }
          });
          if (best) hit = best;
        }
      }

      // 3. Full normalized label containment (even without number in filename)
      if (!hit && lblNorm.length >= 4) {
        hit = candidates.find((c) => c.baseNorm === lblNorm || c.fBaseNorm === lblNorm || c.baseNorm.includes(lblNorm) || c.fBaseNorm.includes(lblNorm));
      }

      if (hit) {
        it.imageRef = hit.imageRef;
        matched++;
      }
    });
    return matched;
  }

  $('btnOwnerBatchUpload').addEventListener('click', () => $('ownerBatchImgInput').click());
  $('ownerBatchImgInput').addEventListener('change', async (e) => {
    // Snapshot FileList into an array BEFORE clearing e.target.value (FileList is live!)
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const lib = getActiveLib();
    if (files.length === 0 || !lib) return;
    const btn = $('btnOwnerBatchUpload');
    btn.disabled = true;
    btn.textContent = 'Uploading 0 / ' + files.length + '…';
    try {
      const uploaded = await uploadCuratedFiles(files, (done, total) => {
        btn.textContent = 'Uploading ' + done + ' / ' + total + '…';
      });

      let matched = 0;
      let created = 0;
      if ((lib.items || []).length === 0) {
        uploaded.forEach((u, i) => {
          const base = u.originalName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
          const numMatch = base.match(/(\d+)/);
          const num = numMatch ? parseInt(numMatch[1], 10) : (i + 1);
          lib.items.push({ number: num, label: base || ('Item ' + (i + 1)), column: null, imageRef: u.imageRef });
          created++;
        });
      } else {
        matched = matchCuratedImagesToLibrary(lib, uploaded);
      }

      scheduleLibrarySave(created > 0);
      renderLibraryTab();
      toast(created > 0
        ? ('Uploaded ' + uploaded.length + ' image(s) & created ' + created + ' items!')
        : ('Uploaded ' + uploaded.length + ' image(s) & matched ' + matched + ' of ' + lib.items.length + ' item(s)!'), 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '📤 Batch Upload Images';
    }
  });

  $('btnOwnerMatchUploaded').addEventListener('click', async () => {
    const lib = getActiveLib();
    if (!lib || (lib.items || []).length === 0) return toast('Add or import items first, then match uploaded images.', 'err');
    const btn = $('btnOwnerMatchUploaded');
    btn.disabled = true;
    btn.textContent = 'Matching…';
    try {
      let res = await Api.request('/curated/list?folder=' + encodeURIComponent(lib.slug || ''));
      let imgs = res.images || [];
      if (imgs.length === 0) {
        res = await Api.request('/curated/list');
        imgs = res.images || [];
      }
      if (imgs.length === 0) {
        toast('No curated images found on the server yet. Use Batch Upload Images first.', 'err');
        return;
      }
      const matched = matchCuratedImagesToLibrary(lib, imgs);
      scheduleLibrarySave(false);
      renderLibraryTab();
      toast('Matched ' + matched + ' of ' + lib.items.length + ' items from ' + imgs.length + ' server image(s)!', matched > 0 ? 'ok' : 'err');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔗 Match Uploaded Images';
    }
  });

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

  // RFC-4180 CSV Import/Export (auto-links already-uploaded Owner curated images!)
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
        const entry = {
          number: Number.isFinite(num) ? num : (lib.items.length + 1),
          label: lbl,
          column: (pinned >= 1 && pinned <= 5) ? pinned : null,
          imageRef: imgUrl
        };
        if (!imgUrl && rawImg && isOwnerUser()) {
          entry._csvImageHint = rawImg;
        }
        lib.items.push(entry);
        added++;
      }
    });

    let autoMatched = 0;
    if (isOwnerUser() && added > 0) {
      try {
        const res = await Api.request('/curated/list?folder=' + encodeURIComponent(lib.slug || ''));
        if (res.images && res.images.length > 0) {
          autoMatched = matchCuratedImagesToLibrary(lib, res.images);
        }
      } catch (e2) {}
    }

    scheduleLibrarySave(true);
    renderLibraryTab();
    toast('Imported ' + added + ' item(s) from CSV' + (autoMatched > 0 ? (' · auto-linked ' + autoMatched + ' server image(s)!') : '.'), 'ok');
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

  $('tplFreeSpace').addEventListener('change', () => {
    const lib = getActiveLib();
    if (!lib) return;
    if (!confirmSeedInvalidationIfNeeded('Toggling FREE Center Space')) {
      $('tplFreeSpace').checked = Boolean(lib.hasFreeSpace);
      return;
    }
    lib.hasFreeSpace = $('tplFreeSpace').checked;
    lib.template = Object.assign(getEffectiveTemplate(lib), { freeSpace: lib.hasFreeSpace });
    renderDesignerPreview();
    renderLibraryTab();
    renderCallerTab();
    scheduleLibrarySave(true);
    broadcastDisplayState();
  });

  bindTemplateField('tplFreeText', 'freeText');
  bindTemplateField('tplFreeBg', 'freeBgColor');
  bindTemplateField('tplFreeColor', 'freeTextColor');
  bindTemplateField('tplHeaderTitle', 'headerTitle');
  bindTemplateField('tplSubtitle', 'subtitle');
  bindTemplateField('tplFontFamily', 'fontFamily');
  bindTemplateField('tplCellMode', 'cellContentMode');
  bindTemplateField('tplBgColor', 'bgColor');
  bindTemplateField('tplHeaderColor', 'headerColor');
  bindTemplateField('tplColBg', 'columnHeaderBg');
  bindTemplateField('tplColText', 'columnHeaderColor');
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
  $('btnLaunchDisplay').addEventListener('click', () => {
    window.open('../display/', 'BingoStudioDisplay', 'width=1280,height=760');
    setTimeout(broadcastDisplayState, 600);
  });
  $('btnDrawNext').addEventListener('click', handleDrawNext);
  $('btnUndoDraw').addEventListener('click', handleUndoDraw);
  $('btnResetGame').addEventListener('click', () => handleResetGame(false));
  $('btnDismissOverlay').addEventListener('click', () => {
    state.overlayState = null;
    $('btnDismissOverlay').style.display = 'none';
    broadcastDisplayState();
  });
  $('btnVerifyCard').addEventListener('click', () => runCardVerification($('verifySeedInput').value, false, { triggerOverlay: true }));
  $('verifySeedInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runCardVerification($('verifySeedInput').value, false, { triggerOverlay: true }); });
  $('btnClearVerify').addEventListener('click', clearVerification);

  $('btnToggleCallerHistory').addEventListener('click', () => {
    const collapsed = $('callerHistoryCard').classList.toggle('history-collapsed');
    $('btnToggleCallerHistory').textContent = collapsed ? 'Show' : 'Hide';
    $('btnToggleCallerHistory').setAttribute('aria-expanded', collapsed ? 'false' : 'true');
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
