/**
 * Custom Bingo Studio — Visual Card Template Renderer
 *
 * Renders any 5x5 bingo card onto an HTML5 Canvas with exact proportions,
 * supporting custom background templates (PNG/JPG/SVG/PDF), configurable grid bounds,
 * FREE center space, text/number/image cell modes, auto-fit word wrapping,
 * and the card's deterministic seed printed along the bottom.
 */
(function (global) {
  'use strict';

  const PAGE_PRESETS = {
    'letter':      { label: 'US Letter (8.5 × 11 in)',   wIn: 8.5,      hIn: 11.0 },
    'legal':       { label: 'US Legal (8.5 × 14 in)',    wIn: 8.5,      hIn: 14.0 },
    'half-letter': { label: 'Half Letter (5.5 × 8.5 in)', wIn: 5.5,     hIn: 8.5 },
    'a4':          { label: 'A4 (210 × 297 mm)',          wIn: 210/25.4, hIn: 297/25.4 },
    'a5':          { label: 'A5 (148 × 210 mm)',          wIn: 148/25.4, hIn: 210/25.4 },
    'index-4x6':   { label: 'Card 4 × 6 in',              wIn: 4.0,      hIn: 6.0 },
    'square-6x6':  { label: 'Square 6 × 6 in',            wIn: 6.0,      hIn: 6.0 },
    'custom':      { label: 'Custom Size…',               wIn: 8.5,      hIn: 11.0 }
  };

  function getDefaultTemplate() {
    return {
      // Page & print geometry
      pagePreset: 'letter',
      customUnit: 'in',
      customWidth: 8.5,
      customHeight: 11.0,
      orientation: 'portrait',
      cardsPerPage: 2,
      pageMarginIn: 0.35,
      cardGapIn: 0.22,
      showCutMarks: true,
      cardCount: 20,
      dpi: 200,

      // Card base & multiple placed template images
      cardBgColor: '#ffffff',
      templateImages: [],

      // Card outer border
      showCardBorder: true,
      cardBorderColor: '#1e293b',
      cardBorderWidth: 2,

      // Optional header
      showHeader: true,
      headerTitle: 'CUSTOM BINGO',
      headerSubtitle: '',
      headerColor: '#0f172a',
      headerSize: 1.0,

      // Optional 5-column header strip
      showColumnHeaders: true,
      columnLetters: 'BINGO',
      columnLabels: ['B', 'I', 'N', 'G', 'O'],
      columnHeaderBg: '#1e293b',
      columnHeaderText: '#ffffff',

      // Grid placement (% of card dimensions)
      gridLeftPct: 6,
      gridRightPct: 6,
      gridTopPct: 19,
      gridBottomPct: 9,

      // Free space & cell display
      freeSpace: true,
      freeText: 'FREE',
      freeBgColor: '#fef3c7',
      freeTextColor: '#92400e',
      cellContentMode: 'label', // 'label' | 'number-label' | 'image-label'
      cellBgColor: '#ffffff',
      cellBgOpacity: 0.90,
      imageScrimOpacity: 0.52,
      gridBorderColor: '#334155',
      gridBorderWidth: 2,

      // Typography
      fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif',
      textColor: '#0f172a',
      fontScale: 1.0,

      // Bottom card seed number
      seedPrefix: 'Card #',
      seedColor: '#475569',
      seedSizeScale: 1.0,
      seedBottomPct: 2.6
    };
  }

  /**
   * Compute physical page dimensions (in inches) and card layout slots.
   */
  function computePageLayout(tpl) {
    let wIn, hIn;
    if (tpl.pagePreset === 'custom') {
      const factor = tpl.customUnit === 'mm' ? (1 / 25.4) : 1;
      wIn = Math.max(2, Math.min(36, (Number(tpl.customWidth) || 8.5) * factor));
      hIn = Math.max(2, Math.min(36, (Number(tpl.customHeight) || 11) * factor));
    } else {
      const preset = PAGE_PRESETS[tpl.pagePreset] || PAGE_PRESETS.letter;
      wIn = preset.wIn;
      hIn = preset.hIn;
    }

    if (tpl.orientation === 'landscape' && hIn > wIn) {
      const tmp = wIn; wIn = hIn; hIn = tmp;
    } else if (tpl.orientation === 'portrait' && wIn > hIn) {
      const tmp = wIn; wIn = hIn; hIn = tmp;
    }

    const perPage = Number(tpl.cardsPerPage) || 1;
    let cols = 1, rows = 1;
    if (perPage === 2) {
      if (wIn >= hIn) { cols = 2; rows = 1; } else { cols = 1; rows = 2; }
    } else if (perPage === 4) {
      cols = 2; rows = 2;
    } else if (perPage === 6) {
      if (wIn >= hIn) { cols = 3; rows = 2; } else { cols = 2; rows = 3; }
    }

    const marginIn = Math.max(0, Math.min(2, Number(tpl.pageMarginIn) || 0));
    const gapIn = perPage > 1 ? Math.max(0, Math.min(1.5, Number(tpl.cardGapIn) || 0)) : 0;

    const usableW = Math.max(1, wIn - marginIn * 2 - gapIn * (cols - 1));
    const usableH = Math.max(1, hIn - marginIn * 2 - gapIn * (rows - 1));
    const cardWIn = usableW / cols;
    const cardHIn = usableH / rows;

    const slots = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        slots.push({
          xIn: marginIn + c * (cardWIn + gapIn),
          yIn: marginIn + r * (cardHIn + gapIn),
          wIn: cardWIn,
          hIn: cardHIn
        });
      }
    }

    return {
      pageWIn: wIn,
      pageHIn: hIn,
      pageWPt: wIn * 72,
      pageHPt: hIn * 72,
      cardWIn: cardWIn,
      cardHIn: cardHIn,
      cols: cols,
      rows: rows,
      slots: slots
    };
  }

  // Image decode cache
  const imageCache = new Map();

  function loadImageCached(dataUrl) {
    if (!dataUrl) return Promise.resolve(null);
    if (imageCache.has(dataUrl)) return imageCache.get(dataUrl);

    const p = new Promise(function (resolve) {
      const img = new Image();
      if (/^https?:\/\//i.test(dataUrl)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = dataUrl;
    });

    // Keep cache bounded
    if (imageCache.size > 350) {
      imageCache.clear();
    }
    imageCache.set(dataUrl, p);
    return p;
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '#ffffff').replace('#', '');
    let r = 255, g = 255, b = 255;
    if (clean.length === 3) {
      r = parseInt(clean[0] + clean[0], 16);
      g = parseInt(clean[1] + clean[1], 16);
      b = parseInt(clean[2] + clean[2], 16);
    } else if (clean.length >= 6) {
      r = parseInt(clean.slice(0, 2), 16);
      g = parseInt(clean.slice(2, 4), 16);
      b = parseInt(clean.slice(4, 6), 16);
    }
    return 'rgba(' + r + ',' + g + ',' + b + ',' + Math.max(0, Math.min(1, alpha)) + ')';
  }

  function drawImageFitted(ctx, img, x, y, w, h, fit) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (fit === 'stretch') {
      ctx.drawImage(img, x, y, w, h);
      return;
    }
    const scale = fit === 'contain'
      ? Math.min(w / iw, h / ih)
      : Math.max(w / iw, h / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = x + (w - dw) / 2;
    const dy = y + (h - dh) / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  /**
   * Word-wrap text and auto-shrink font size to fit neatly inside (maxW, maxH).
   */
  function wrapLines(ctx, text, maxW, allowBreakWords) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [''];

    const lines = [];
    let current = '';

    for (let i = 0; i < words.length; i++) {
      let word = words[i];
      // Only break inside a single word as a last resort at minimum font size
      if (allowBreakWords && ctx.measureText(word).width > maxW && word.length > 3) {
        if (current) {
          lines.push(current);
          current = '';
        }
        let chunk = '';
        for (let c = 0; c < word.length; c++) {
          if (ctx.measureText(chunk + word[c]).width > maxW && chunk.length > 0) {
            lines.push(chunk);
            chunk = word[c];
          } else {
            chunk += word[c];
          }
        }
        current = chunk;
        continue;
      }

      const candidate = current ? (current + ' ' + word) : word;
      if (ctx.measureText(candidate).width <= maxW || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function drawFittedText(ctx, text, cx, cy, maxW, maxH, opts) {
    const fontFamily = opts.fontFamily || 'sans-serif';
    const fontWeight = opts.fontWeight || '600';
    const maxFontPx = Math.max(8, opts.maxFontPx || 24);
    const minFontPx = Math.max(6, opts.minFontPx || 7);
    const lineHeightRatio = opts.lineHeightRatio || 1.16;

    let fontSize = maxFontPx;
    let lines = [String(text || '')];
    let fitWholeWords = false;

    while (fontSize >= minFontPx) {
      ctx.font = fontWeight + ' ' + fontSize + 'px ' + fontFamily;
      lines = wrapLines(ctx, text, maxW, false);
      const totalH = lines.length * fontSize * lineHeightRatio;
      let widest = 0;
      for (let i = 0; i < lines.length; i++) {
        const w = ctx.measureText(lines[i]).width;
        if (w > widest) widest = w;
      }
      if (totalH <= maxH && widest <= maxW + 1) {
        fitWholeWords = true;
        break;
      }
      fontSize = Math.max(minFontPx - 0.5, fontSize - Math.max(0.75, fontSize * 0.08));
    }

    fontSize = Math.max(minFontPx, fontSize);
    ctx.font = fontWeight + ' ' + fontSize + 'px ' + fontFamily;
    lines = wrapLines(ctx, text, maxW, !fitWholeWords);

    const lineStep = fontSize * lineHeightRatio;
    const blockH = lines.length * lineStep;
    const startY = cy - blockH / 2 + lineStep / 2;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (opts.shadow) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = Math.max(3, fontSize * 0.25);
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 1;
      ctx.fillStyle = opts.color || '#ffffff';
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], cx, startY + i * lineStep);
      }
      ctx.restore();
    } else {
      ctx.fillStyle = opts.color || '#0f172a';
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], cx, startY + i * lineStep);
      }
    }
  }

  /**
   * Resolve the 5 column header short codes for a template (supports custom multi-char codes
   * like "'22".." '26", legacy 5-char columnLetters, or default "B".."O").
   */
  function getColumnLabels(tpl) {
    const defaults = ['B', 'I', 'N', 'G', 'O'];
    if (tpl && Array.isArray(tpl.columnLabels) && tpl.columnLabels.length > 0) {
      const out = [];
      for (let i = 0; i < 5; i++) {
        const val = tpl.columnLabels[i] !== undefined && tpl.columnLabels[i] !== null
          ? String(tpl.columnLabels[i]).trim()
          : '';
        out.push(val || defaults[i]);
      }
      return out;
    }
    if (tpl && typeof tpl.columnLetters === 'string' && tpl.columnLetters.trim() !== '' && tpl.columnLetters !== '12345') {
      const chars = tpl.columnLetters.padEnd(5, ' ').slice(0, 5);
      return [0, 1, 2, 3, 4].map(function (i) {
        return chars[i].trim() || defaults[i];
      });
    }
    return defaults;
  }

  /**
   * Compute the grid bounding box in card-local pixel coordinates.
   */
  function getGridRect(cardW, cardH, tpl) {
    const leftPct = Math.max(0, Math.min(45, Number(tpl.gridLeftPct) || 0));
    const rightPct = Math.max(0, Math.min(45, Number(tpl.gridRightPct) || 0));
    const topPct = Math.max(0, Math.min(70, Number(tpl.gridTopPct) || 0));
    const bottomPct = Math.max(0, Math.min(70, Number(tpl.gridBottomPct) || 0));

    const x = cardW * (leftPct / 100);
    const y = cardH * (topPct / 100);
    const w = Math.max(cardW * 0.15, cardW * (1 - (leftPct + rightPct) / 100));
    const h = Math.max(cardH * 0.15, cardH * (1 - (topPct + bottomPct) / 100));
    return { x: x, y: y, w: w, h: h };
  }

  /**
   * Compute the 5x5 playable cells bounding box (excluding optional column header strip)
   * in card-local pixel coordinates — used by mobile play.html for exact touch alignment.
   */
  function getCellsRect(cardW, cardH, tpl) {
    const gridRect = getGridRect(cardW, cardH, tpl);
    let colHeaderH = 0;
    if (tpl && tpl.showColumnHeaders) {
      colHeaderH = Math.min(gridRect.h * 0.14, gridRect.w / 5 * 0.52);
    }
    return {
      x: gridRect.x,
      y: gridRect.y + colHeaderH,
      w: gridRect.w,
      h: gridRect.h - colHeaderH
    };
  }

  /**
   * Ensure template.templateImages is an array and migrate any legacy single backgroundImageDataUrl.
   */
  function normalizeTemplateImages(tpl) {
    if (!tpl) return [];
    if (!Array.isArray(tpl.templateImages)) {
      tpl.templateImages = [];
    }
    if (tpl.backgroundImageDataUrl && tpl.templateImages.length === 0) {
      tpl.templateImages.push({
        id: 'timg_migrated_' + Date.now().toString(36),
        name: tpl.backgroundImageName || 'Custom Image',
        dataUrl: tpl.backgroundImageDataUrl,
        fit: tpl.backgroundFit || 'custom',
        layer: tpl.bgLayer || 'behind',
        opacity: tpl.backgroundOpacity !== undefined ? Number(tpl.backgroundOpacity) : 1.0,
        xPct: Number.isFinite(Number(tpl.bgXPct)) ? Number(tpl.bgXPct) : 10,
        yPct: Number.isFinite(Number(tpl.bgYPct)) ? Number(tpl.bgYPct) : 5,
        wPct: Math.max(2, Number(tpl.bgWPct) || 80),
        hPct: Math.max(2, Number(tpl.bgHPct) || 40),
        lockAspect: tpl.bgLockAspect !== false,
        naturalRatio: Number(tpl.bgNaturalRatio) || 0
      });
      tpl.backgroundImageDataUrl = '';
      tpl.backgroundImageName = '';
    }
    return tpl.templateImages;
  }

  /**
   * Compute a placed template image's bounding rectangle in card-local pixels.
   */
  function getTemplateImageRect(cardW, cardH, imgItem) {
    if (!imgItem || imgItem.fit !== 'custom') {
      return { x: 0, y: 0, w: cardW, h: cardH };
    }
    const xPct = Number(imgItem.xPct);
    const yPct = Number(imgItem.yPct);
    const wPct = Math.max(2, Number(imgItem.wPct) || 50);
    const hPct = Math.max(2, Number(imgItem.hPct) || 50);
    return {
      x: cardW * ((Number.isFinite(xPct) ? xPct : 0) / 100),
      y: cardH * ((Number.isFinite(yPct) ? yPct : 0) / 100),
      w: cardW * (wPct / 100),
      h: cardH * (hPct / 100)
    };
  }

  /**
   * Compute the center & radius of the little red X remove button in the upper-right
   * corner of a placed image (clamped inside the card canvas so it is always clickable).
   */
  function getImageRemoveButtonCenter(rect, cardW, cardH) {
    const r = 10;
    const pad = r + 2;
    return {
      x: Math.max(pad, Math.min(cardW - pad, rect.x + rect.w)),
      y: Math.max(pad, Math.min(cardH - pad, rect.y)),
      r: r
    };
  }

  function drawSingleTemplateImage(ctx, decodedImg, imgItem, cardW, cardH) {
    if (!decodedImg || !imgItem) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, Number(imgItem.opacity ?? 1)));
    if (imgItem.fit === 'custom') {
      const r = getTemplateImageRect(cardW, cardH, imgItem);
      ctx.drawImage(decodedImg, r.x, r.y, r.w, r.h);
    } else {
      drawImageFitted(ctx, decodedImg, 0, 0, cardW, cardH, imgItem.fit || 'cover');
    }
    ctx.restore();
  }

  /**
   * Render a single 5x5 bingo card onto `ctx` inside rectangle (ox, oy, cardW, cardH).
   */
  async function renderCard(ctx, card, tpl, ox, oy, cardW, cardH, options) {
    const renderOpts = options || {};
    const scaleUnit = Math.min(cardW, cardH);
    const tplImages = normalizeTemplateImages(tpl);

    // Preload all placed template images + cell images in parallel
    const tplImagePromises = tplImages.map(function (im) {
      return im && im.dataUrl ? loadImageCached(im.dataUrl) : Promise.resolve(null);
    });
    const cellImagePromises = new Array(25);
    for (let i = 0; i < 25; i++) {
      const cell = card.cells[i];
      if (tpl.cellContentMode === 'image-label' && cell && !cell.isFree && cell.item && cell.item.imageDataUrl) {
        cellImagePromises[i] = loadImageCached(cell.item.imageDataUrl);
      } else {
        cellImagePromises[i] = Promise.resolve(null);
      }
    }

    const decodedTplImgs = await Promise.all(tplImagePromises);
    const cellImgs = await Promise.all(cellImagePromises);

    ctx.save();
    ctx.translate(ox, oy);

    // Clip to card rectangle
    ctx.beginPath();
    ctx.rect(0, 0, cardW, cardH);
    ctx.clip();

    // 1. Base background fill
    ctx.fillStyle = tpl.cardBgColor || '#ffffff';
    ctx.fillRect(0, 0, cardW, cardH);

    // 2. Placed template images behind the grid
    for (let i = 0; i < tplImages.length; i++) {
      if (decodedTplImgs[i] && tplImages[i].layer !== 'front') {
        drawSingleTemplateImage(ctx, decodedTplImgs[i], tplImages[i], cardW, cardH);
      }
    }

    const gridRect = getGridRect(cardW, cardH, tpl);

    // 3. Optional Header Title & Subtitle (placed neatly above the grid)
    if (tpl.showHeader && (tpl.headerTitle || tpl.headerSubtitle)) {
      const headerZoneH = Math.max(scaleUnit * 0.08, gridRect.y * 0.92);
      const titlePx = Math.max(12, Math.min(headerZoneH * 0.56, cardW * 0.095)) * (Number(tpl.headerSize) || 1);

      if (tpl.headerTitle) {
        const titleCy = tpl.headerSubtitle ? (headerZoneH * 0.42) : (headerZoneH * 0.52);
        drawFittedText(ctx, tpl.headerTitle, cardW / 2, titleCy, cardW * 0.88, headerZoneH * 0.65, {
          fontFamily: tpl.fontFamily,
          fontWeight: '800',
          maxFontPx: titlePx,
          minFontPx: 10,
          color: tpl.headerColor || '#0f172a'
        });
      }
      if (tpl.headerSubtitle) {
        const subPx = titlePx * 0.42;
        drawFittedText(ctx, tpl.headerSubtitle, cardW / 2, headerZoneH * 0.78, cardW * 0.86, headerZoneH * 0.28, {
          fontFamily: tpl.fontFamily,
          fontWeight: '500',
          maxFontPx: subPx,
          minFontPx: 8,
          color: tpl.headerColor || '#0f172a'
        });
      }
    }

    // 4. Optional Column Header Strip (e.g. B-I-N-G-O) inside top of gridRect
    let colHeaderH = 0;
    let cellsTopY = gridRect.y;
    let cellsTotalH = gridRect.h;

    if (tpl.showColumnHeaders) {
      colHeaderH = Math.min(gridRect.h * 0.14, gridRect.w / 5 * 0.52);
      cellsTopY = gridRect.y + colHeaderH;
      cellsTotalH = gridRect.h - colHeaderH;

      const colLabels = getColumnLabels(tpl);
      const colW = gridRect.w / 5;
      for (let c = 0; c < 5; c++) {
        const cx = gridRect.x + c * colW;
        ctx.fillStyle = tpl.columnHeaderBg || '#1e293b';
        ctx.fillRect(cx, gridRect.y, colW, colHeaderH);

        drawFittedText(ctx, colLabels[c] || ['B', 'I', 'N', 'G', 'O'][c], cx + colW / 2, gridRect.y + colHeaderH / 2, colW * 0.88, colHeaderH * 0.82, {
          fontFamily: tpl.fontFamily,
          fontWeight: '800',
          maxFontPx: colHeaderH * 0.66,
          minFontPx: 7,
          color: tpl.columnHeaderText || '#ffffff'
        });
      }
    }

    // 5. Render 5x5 cells
    const cellW = gridRect.w / 5;
    const cellH = cellsTotalH / 5;
    const cellBgRgba = hexToRgba(tpl.cellBgColor || '#ffffff', Number(tpl.cellBgOpacity ?? 0.9));
    const baseMaxFont = Math.min(cellW, cellH) * 0.23 * (Number(tpl.fontScale) || 1);

    for (let idx = 0; idx < 25; idx++) {
      const row = Math.floor(idx / 5);
      const col = idx % 5;
      const x = gridRect.x + col * cellW;
      const y = cellsTopY + row * cellH;
      const cell = card.cells[idx];
      const cellImg = cellImgs[idx];

      // Cell background
      if (cell.isFree) {
        ctx.fillStyle = tpl.freeBgColor || '#fef3c7';
        ctx.fillRect(x, y, cellW, cellH);
      } else if (tpl.cellContentMode === 'image-label' && cellImg) {
        drawImageFitted(ctx, cellImg, x, y, cellW, cellH, 'cover');
        const scrim = Math.max(0, Math.min(0.9, Number(tpl.imageScrimOpacity ?? 0.52)));
        ctx.fillStyle = 'rgba(10, 14, 24, ' + scrim + ')';
        ctx.fillRect(x, y, cellW, cellH);
      } else {
        ctx.fillStyle = cellBgRgba;
        ctx.fillRect(x, y, cellW, cellH);
      }

      // Cell contents
      const padX = cellW * 0.08;
      const padY = cellH * 0.08;

      if (cell.isFree) {
        drawFittedText(ctx, cell.label || 'FREE', x + cellW / 2, y + cellH / 2, cellW - padX * 2, cellH - padY * 2, {
          fontFamily: tpl.fontFamily,
          fontWeight: '800',
          maxFontPx: baseMaxFont * 1.25,
          minFontPx: 8,
          color: tpl.freeTextColor || '#92400e'
        });
      } else {
        const isImageMode = tpl.cellContentMode === 'image-label' && !!cellImg;
        const showNumBadge = tpl.cellContentMode === 'number-label';

        if (showNumBadge) {
          const numPx = Math.max(7, Math.min(cellW, cellH) * 0.145 * (Number(tpl.fontScale) || 1));
          ctx.save();
          ctx.font = '700 ' + numPx + 'px ' + (tpl.fontFamily || 'sans-serif');
          ctx.fillStyle = hexToRgba(tpl.textColor || '#0f172a', 0.62);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText('#' + cell.number, x + padX * 0.85, y + padY * 0.7);
          ctx.restore();

          const topOffset = numPx * 1.15;
          drawFittedText(
            ctx,
            cell.label,
            x + cellW / 2,
            y + topOffset + (cellH - topOffset) / 2,
            cellW - padX * 2,
            cellH - topOffset - padY * 1.3,
            {
              fontFamily: tpl.fontFamily,
              fontWeight: '600',
              maxFontPx: baseMaxFont,
              minFontPx: 6,
              color: tpl.textColor || '#0f172a'
            }
          );
        } else {
          drawFittedText(ctx, cell.label, x + cellW / 2, y + cellH / 2, cellW - padX * 2, cellH - padY * 2, {
            fontFamily: tpl.fontFamily,
            fontWeight: isImageMode ? '700' : '600',
            maxFontPx: baseMaxFont,
            minFontPx: 6,
            color: isImageMode ? '#ffffff' : (tpl.textColor || '#0f172a'),
            shadow: isImageMode
          });
        }
      }
    }

    // 6. Grid Lines
    const borderPx = Math.max(0.5, (Number(tpl.gridBorderWidth) || 2) * (scaleUnit / 600));
    if (Number(tpl.gridBorderWidth) > 0) {
      ctx.strokeStyle = tpl.gridBorderColor || '#334155';
      ctx.lineWidth = borderPx;

      // Outer grid frame
      ctx.strokeRect(gridRect.x, gridRect.y, gridRect.w, gridRect.h);

      // Vertical dividers
      for (let c = 1; c < 5; c++) {
        const vx = gridRect.x + c * cellW;
        ctx.beginPath();
        ctx.moveTo(vx, gridRect.y);
        ctx.lineTo(vx, gridRect.y + gridRect.h);
        ctx.stroke();
      }
      // Horizontal dividers
      if (tpl.showColumnHeaders) {
        ctx.beginPath();
        ctx.moveTo(gridRect.x, cellsTopY);
        ctx.lineTo(gridRect.x + gridRect.w, cellsTopY);
        ctx.stroke();
      }
      for (let r = 1; r < 5; r++) {
        const hy = cellsTopY + r * cellH;
        ctx.beginPath();
        ctx.moveTo(gridRect.x, hy);
        ctx.lineTo(gridRect.x + gridRect.w, hy);
        ctx.stroke();
      }
    }

    // 7. Card Seed Number in bottom-left and bottom-right corners + centered attribution
    const seedFontPx = Math.max(7, scaleUnit * 0.024 * (Number(tpl.seedSizeScale) || 1));
    const seedY = cardH * (1 - (Math.max(0.5, Math.min(15, Number(tpl.seedBottomPct) || 2.6)) / 100));
    const seedLabel = String(tpl.seedPrefix !== undefined ? tpl.seedPrefix : 'Card #') + String(card.seed);
    const footerLeftX = Math.max(cardW * 0.03, gridRect.x);
    const footerRightX = Math.min(cardW * 0.97, gridRect.x + gridRect.w);

    ctx.save();
    ctx.font = '600 ' + seedFontPx + 'px ui-monospace, "Cascadia Code", Consolas, monospace';
    ctx.fillStyle = tpl.seedColor || '#475569';
    ctx.textBaseline = 'middle';
    const seedWidth = ctx.measureText(seedLabel).width;

    ctx.textAlign = 'left';
    ctx.fillText(seedLabel, footerLeftX, seedY);

    ctx.textAlign = 'right';
    ctx.fillText(seedLabel, footerRightX, seedY);
    ctx.restore();

    // 7b. Hardcoded attribution footer (independent of siteName branding)
    if (!renderOpts.hideAttribution) {
      const attrText = 'Powered by Ultimate Bingo Party';
      const availAttrW = Math.max(0, (footerRightX - footerLeftX) - seedWidth * 2 - seedFontPx * 1.5);
      if (availAttrW > 20) {
        ctx.save();
        ctx.font = '600 ' + seedFontPx + 'px "Segoe UI", system-ui, -apple-system, sans-serif';
        ctx.fillStyle = tpl.seedColor || '#475569';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(attrText, cardW / 2, seedY, availAttrW);
        ctx.restore();
      }
    }

    // 8. Optional outer card border
    if (tpl.showCardBorder && Number(tpl.cardBorderWidth) > 0) {
      const outerPx = Math.max(1, Number(tpl.cardBorderWidth) * (scaleUnit / 600));
      ctx.strokeStyle = tpl.cardBorderColor || '#1e293b';
      ctx.lineWidth = outerPx;
      ctx.strokeRect(outerPx / 2, outerPx / 2, cardW - outerPx, cardH - outerPx);
    }

    // 8b. Placed template images in front of the grid (logos / overlays)
    for (let i = 0; i < tplImages.length; i++) {
      if (decodedTplImgs[i] && tplImages[i].layer === 'front') {
        drawSingleTemplateImage(ctx, decodedTplImgs[i], tplImages[i], cardW, cardH);
      }
    }

    // 9. Optional designer guide overlay (interactive preview only, NEVER in PDF!)
    if (renderOpts.showDesignGuides) {
      const dragTarget = renderOpts.dragTarget || 'grid';
      const selectedImageId = renderOpts.selectedImageId || null;

      // Grid guides (blue)
      ctx.save();
      const gridActive = dragTarget === 'grid';
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = gridActive ? 2.5 : 1.5;
      ctx.globalAlpha = gridActive ? 1 : 0.4;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(gridRect.x, gridRect.y, gridRect.w, gridRect.h);
      ctx.setLineDash([]);
      if (gridActive) {
        const hs = 10;
        const gCorners = [
          [gridRect.x, gridRect.y],
          [gridRect.x + gridRect.w, gridRect.y],
          [gridRect.x, gridRect.y + gridRect.h],
          [gridRect.x + gridRect.w, gridRect.y + gridRect.h]
        ];
        ctx.fillStyle = '#2563eb';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        for (let k = 0; k < gCorners.length; k++) {
          ctx.fillRect(gCorners[k][0] - hs / 2, gCorners[k][1] - hs / 2, hs, hs);
          ctx.strokeRect(gCorners[k][0] - hs / 2, gCorners[k][1] - hs / 2, hs, hs);
        }
      }
      ctx.restore();

      // Guides + little red X remove button for every placed template image
      for (let i = 0; i < tplImages.length; i++) {
        const im = tplImages[i];
        if (!decodedTplImgs[i]) continue;
        const rect = getTemplateImageRect(cardW, cardH, im);
        const isSelected = (dragTarget === 'image' && im.id === selectedImageId);

        ctx.save();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = isSelected ? 2.5 : 1.4;
        ctx.globalAlpha = isSelected ? 1 : 0.55;
        ctx.setLineDash(isSelected ? [6, 4] : [4, 4]);
        ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
        ctx.setLineDash([]);

        // Resize handles on TL, BL, BR corners for the selected custom image
        // (TR corner holds the little red X remove button so they never collide)
        if (isSelected && im.fit === 'custom') {
          const hs = 10;
          const imgCorners = [
            [rect.x, rect.y],
            [rect.x, rect.y + rect.h],
            [rect.x + rect.w, rect.y + rect.h]
          ];
          ctx.fillStyle = '#d97706';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          for (let k = 0; k < imgCorners.length; k++) {
            ctx.fillRect(imgCorners[k][0] - hs / 2, imgCorners[k][1] - hs / 2, hs, hs);
            ctx.strokeRect(imgCorners[k][0] - hs / 2, imgCorners[k][1] - hs / 2, hs, hs);
          }
        }
        ctx.restore();

        // Little red X remove button in upper-right corner of every placed image
        const btn = getImageRemoveButtonCenter(rect, cardW, cardH);
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 1;
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(btn.x, btn.y, btn.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // Crisp white X cross
        const d = 4;
        ctx.beginPath();
        ctx.moveTo(btn.x - d, btn.y - d);
        ctx.lineTo(btn.x + d, btn.y + d);
        ctx.moveTo(btn.x + d, btn.y - d);
        ctx.lineTo(btn.x - d, btn.y + d);
        ctx.lineCap = 'round';
        ctx.lineWidth = 2.1;
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  /**
   * Draw optional crop / cut marks around card slots on a multi-card sheet.
   */
  function drawCutMarks(ctx, layout, dpi) {
    const markLen = Math.round(0.14 * dpi);
    const offset = Math.round(0.04 * dpi);
    ctx.save();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = Math.max(1, Math.round(dpi / 200));

    for (let i = 0; i < layout.slots.length; i++) {
      const s = layout.slots[i];
      const x0 = Math.round(s.xIn * dpi);
      const y0 = Math.round(s.yIn * dpi);
      const x1 = Math.round((s.xIn + s.wIn) * dpi);
      const y1 = Math.round((s.yIn + s.hIn) * dpi);

      // Top-left
      ctx.beginPath();
      ctx.moveTo(x0 - offset - markLen, y0); ctx.lineTo(x0 - offset, y0);
      ctx.moveTo(x0, y0 - offset - markLen); ctx.lineTo(x0, y0 - offset);
      // Top-right
      ctx.moveTo(x1 + offset, y0); ctx.lineTo(x1 + offset + markLen, y0);
      ctx.moveTo(x1, y0 - offset - markLen); ctx.lineTo(x1, y0 - offset);
      // Bottom-left
      ctx.moveTo(x0 - offset - markLen, y1); ctx.lineTo(x0 - offset, y1);
      ctx.moveTo(x0, y1 + offset); ctx.lineTo(x0, y1 + offset + markLen);
      // Bottom-right
      ctx.moveTo(x1 + offset, y1); ctx.lineTo(x1 + offset + markLen, y1);
      ctx.moveTo(x1, y1 + offset); ctx.lineTo(x1, y1 + offset + markLen);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Rasterize page 1 of a user-uploaded PDF template file into a high-res PNG data URL.
   * Dynamically loads PDF.js only when a .pdf background template is uploaded.
   */
  function loadPdfJsIfNeeded() {
    if (global.pdfjsLib) return Promise.resolve(global.pdfjsLib);
    return new Promise(function (resolve, reject) {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      script.onload = function () {
        if (global.pdfjsLib) {
          global.pdfjsLib.GlobalWorkerOptions.workerSrc =
            'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          resolve(global.pdfjsLib);
        } else {
          reject(new Error('PDF.js failed to initialize.'));
        }
      };
      script.onerror = function () {
        reject(new Error('Could not load PDF.js (you appear to be offline). Please export your PDF template page as PNG or JPG and upload it instead.'));
      };
      document.head.appendChild(script);
    });
  }

  async function pdfFileToImageDataUrl(pdfFile) {
    const pdfjs = await loadPdfJsIfNeeded();
    const arrayBuffer = await pdfFile.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: arrayBuffer }).promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 2.5 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: viewport }).promise;
    return canvas.toDataURL('image/png');
  }

  global.BingoRenderer = {
    PAGE_PRESETS: PAGE_PRESETS,
    getDefaultTemplate: getDefaultTemplate,
    computePageLayout: computePageLayout,
    normalizeTemplateImages: normalizeTemplateImages,
    getGridRect: getGridRect,
    getCellsRect: getCellsRect,
    getColumnLabels: getColumnLabels,
    getTemplateImageRect: getTemplateImageRect,
    getImageRemoveButtonCenter: getImageRemoveButtonCenter,
    renderCard: renderCard,
    drawCutMarks: drawCutMarks,
    pdfFileToImageDataUrl: pdfFileToImageDataUrl
  };
})(window);
