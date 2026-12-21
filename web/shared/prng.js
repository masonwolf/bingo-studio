/**
 * Custom Bingo Studio — Core Deterministic PRNG, Card Generator & Bingo Verifier
 *
 * Cards are deterministically generated from (sortedLibrary, seed, freeSpace).
 * Given the seed number printed at the bottom of any card, the exact 5x5 card
 * can be reconstructed instantly and checked for horizontal, vertical, or diagonal bingos.
 */
(function (global) {
  'use strict';

  const DEFAULT_COLUMN_CODES = ['B', 'I', 'N', 'G', 'O'];
  const DEFAULT_COLUMN_COLORS = ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'];

  function normalizeHexColor(raw, fallback) {
    const s = String(raw || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
    }
    return fallback || '#93c5fd';
  }

  function hexToRgb(hex) {
    const h = normalizeHexColor(hex, '#93c5fd');
    return {
      r: parseInt(h.slice(1, 3), 16),
      g: parseInt(h.slice(3, 5), 16),
      b: parseInt(h.slice(5, 7), 16)
    };
  }

  function rgbToHex(r, g, b) {
    const clamp = function (v) { return Math.max(0, Math.min(255, Math.round(v))); };
    return '#' +
      clamp(r).toString(16).padStart(2, '0') +
      clamp(g).toString(16).padStart(2, '0') +
      clamp(b).toString(16).padStart(2, '0');
  }

  function mixHexColors(hexA, hexB, weightB) {
    const a = hexToRgb(hexA);
    const b = hexToRgb(hexB);
    const w = Math.max(0, Math.min(1, Number(weightB) || 0));
    return rgbToHex(
      a.r * (1 - w) + b.r * w,
      a.g * (1 - w) + b.g * w,
      a.b * (1 - w) + b.b * w
    );
  }

  function hexToRgbaString(hex, alpha) {
    const rgb = hexToRgb(hex);
    const a = Math.max(0, Math.min(1, Number(alpha)));
    return 'rgba(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ', ' + a + ')';
  }

  /**
   * Return high-contrast text color (#111827 or #ffffff) for any hex background color.
   */
  function getContrastTextColor(hex) {
    const rgb = hexToRgb(hex);
    const toLin = function (c) {
      const s = c / 255;
      return s <= 0.03928 ? (s / 12.92) : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const lum = 0.2126 * toLin(rgb.r) + 0.7152 * toLin(rgb.g) + 0.0722 * toLin(rgb.b);
    return lum > 0.36 ? '#111827' : '#ffffff';
  }

  function resolveColumnShortCodes(arr) {
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(raw || DEFAULT_COLUMN_CODES[i]);
    }
    return out;
  }

  function resolveColumnFullNames(arr) {
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(raw);
    }
    return out;
  }

  function resolveColumnDisplayName(colNum, shortCodes, fullNames) {
    const idx = Number(colNum) - 1;
    if (idx < 0 || idx > 4) return '';
    const full = resolveColumnFullNames(fullNames)[idx];
    if (full) return full;
    return resolveColumnShortCodes(shortCodes)[idx];
  }

  function resolveColumnColors(arr) {
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(normalizeHexColor(raw, DEFAULT_COLUMN_COLORS[i]));
    }
    return out;
  }

  /**
   * Build a rich stage-worthy gradient & readable text style derived from a column's color
   * for text-only draws (labels with no associated image).
   */
  function buildColumnGradient(hex) {
    const base = normalizeHexColor(hex, '#93c5fd');
    const lightStop = mixHexColors(base, '#ffffff', 0.24);
    const midStop = mixHexColors(base, '#0f172a', 0.14);
    const deepStop = mixHexColors(base, '#050814', 0.52);
    const textColor = getContrastTextColor(midStop);
    const isDarkText = textColor === '#111827';
    return {
      background: 'radial-gradient(circle at 22% 18%, ' + lightStop + ' 0%, transparent 56%), ' +
        'linear-gradient(140deg, ' + base + ' 0%, ' + midStop + ' 52%, ' + deepStop + ' 100%)',
      textColor: textColor,
      textShadow: isDarkText
        ? '0 2px 14px rgba(255, 255, 255, 0.45), 0 1px 2px rgba(255, 255, 255, 0.35)'
        : '0 4px 22px rgba(0, 0, 0, 0.65), 0 1px 4px rgba(0, 0, 0, 0.8)'
    };
  }

  const WINNING_LINES = [
    // Horizontal (Across)
    { name: 'Row 1 (Across)', type: 'across', indices: [0, 1, 2, 3, 4] },
    { name: 'Row 2 (Across)', type: 'across', indices: [5, 6, 7, 8, 9] },
    { name: 'Row 3 (Across)', type: 'across', indices: [10, 11, 12, 13, 14] },
    { name: 'Row 4 (Across)', type: 'across', indices: [15, 16, 17, 18, 19] },
    { name: 'Row 5 (Across)', type: 'across', indices: [20, 21, 22, 23, 24] },
    // Vertical
    { name: 'Column 1 (Vertical)', type: 'vertical', indices: [0, 5, 10, 15, 20] },
    { name: 'Column 2 (Vertical)', type: 'vertical', indices: [1, 6, 11, 16, 21] },
    { name: 'Column 3 (Vertical)', type: 'vertical', indices: [2, 7, 12, 17, 22] },
    { name: 'Column 4 (Vertical)', type: 'vertical', indices: [3, 8, 13, 18, 23] },
    { name: 'Column 5 (Vertical)', type: 'vertical', indices: [4, 9, 14, 19, 24] },
    // Diagonal
    { name: 'Main Diagonal (↘)', type: 'diagonal', indices: [0, 6, 12, 18, 24] },
    { name: 'Anti-Diagonal (↙)', type: 'diagonal', indices: [4, 8, 12, 16, 20] }
  ];

  /**
   * Mulberry32 deterministic 32-bit PRNG.
   * Returns a function yielding floats in [0, 1).
   */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Cryptographically strong random integer in [min, max] inclusive.
   */
  function cryptoRandomInt(min, max) {
    const range = max - min + 1;
    if (range <= 1) return min;
    if (global.crypto && global.crypto.getRandomValues) {
      const maxUnbiased = Math.floor(0x100000000 / range) * range;
      const buf = new Uint32Array(1);
      let val;
      do {
        global.crypto.getRandomValues(buf);
        val = buf[0];
      } while (val >= maxUnbiased);
      return min + (val % range);
    }
    return min + Math.floor(Math.random() * range);
  }

  /**
   * Canonical deterministic identifier for an item: "number|normalized-label".
   * Allows multiple items to share the same number (e.g. Odd Fellows #1 and Rebekah #1)
   * while remaining 100% deterministic across CSV re-imports and card verification.
   */
  function getItemKey(item) {
    if (!item) return '';
    return String(Number(item.number)) + '|' + String(item.label || '').trim().toLowerCase();
  }

  /**
   * Sort library items deterministically by numeric value ascending,
   * then label lexicographically as tie-breaker.
   * Gaps and duplicate numbers (with distinct labels) are fully supported.
   */
  function normalizeLibrary(items) {
    if (!Array.isArray(items)) return [];
    return items.slice().sort(function (a, b) {
      const numDiff = Number(a.number) - Number(b.number);
      if (numDiff !== 0) return numDiff;
      return String(a.label || '').localeCompare(String(b.label || ''));
    });
  }

  /**
   * Normalize an optional manual column override on an item (1..5), or null for Auto (quintile).
   */
  function getPinnedColumn(item) {
    if (!item || item.column === null || item.column === undefined || item.column === '') return null;
    const n = Number(item.column);
    if (Number.isInteger(n) && n >= 1 && n <= 5) return n;
    return null;
  }

  /**
   * Short deterministic fingerprint (FNV-1a 32-bit hex) of the sorted library numbers, labels,
   * and any manual column assignments.
   */
  function computeLibraryFingerprint(items) {
    const sorted = normalizeLibrary(items);
    let hash = 0x811c9dc5;
    for (let i = 0; i < sorted.length; i++) {
      const pinned = getPinnedColumn(sorted[i]);
      const str = String(sorted[i].number) + ':' + String(sorted[i].label || '') + (pinned ? ('@' + pinned) : '') + '|';
      for (let j = 0; j < str.length; j++) {
        hash ^= str.charCodeAt(j);
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
    }
    return hash.toString(16).toUpperCase().padStart(8, '0').slice(0, 6);
  }

  /**
   * Parse a user-entered card seed string (accepts "482917", "#482917", "Card #482917", etc.)
   */
  function parseSeedInput(raw) {
    if (raw === null || raw === undefined) return null;
    const cleaned = String(raw).trim().replace(/^.*?(\d+)\s*$/, '$1');
    if (!/^\d+$/.test(cleaned)) return null;
    const num = Number(cleaned);
    if (!Number.isSafeInteger(num) || num < 0 || num > 0xFFFFFFFF) return null;
    return num >>> 0;
  }

  /**
   * Partition a sorted library into 5 groups corresponding to Columns 1..5 (left to right).
   *
   * - Items with an explicit `column` (1..5) are always placed into that exact column
   *   (columns may be unbalanced, e.g. themed categories like Lakes/Rivers/Bridges/Islands/Waterfalls).
   * - Remaining "Auto" items are distributed in ascending numeric order across columns:
   *     * When NO items are pinned, uses the exact classic quintile split (balanced [base+1..base],
   *       or [5, 5, 4, 5, 5] when N === 24).
   *     * When some items are pinned and some are Auto, water-fills the shortest columns first
   *       so auto items keep columns balanced while still ordered lowest-to-highest left-to-right.
   */
  function partitionLibraryIntoColumns(items) {
    const sorted = normalizeLibrary(items);
    const n = sorted.length;

    const pinnedByCol = [[], [], [], [], []];
    const autoItems = [];
    let pinnedCount = 0;

    for (let i = 0; i < n; i++) {
      const pCol = getPinnedColumn(sorted[i]);
      if (pCol !== null) {
        pinnedByCol[pCol - 1].push(sorted[i]);
        pinnedCount++;
      } else {
        autoItems.push(sorted[i]);
      }
    }

    // Determine how many auto items go into each column
    const autoSizes = [0, 0, 0, 0, 0];
    if (pinnedCount === 0) {
      if (n === 24) {
        autoSizes[0] = 5; autoSizes[1] = 5; autoSizes[2] = 4; autoSizes[3] = 5; autoSizes[4] = 5;
      } else {
        const base = Math.floor(n / 5);
        const rem = n % 5;
        for (let c = 0; c < 5; c++) {
          autoSizes[c] = base + (c < rem ? 1 : 0);
        }
      }
    } else if (autoItems.length > 0) {
      const totals = [
        pinnedByCol[0].length,
        pinnedByCol[1].length,
        pinnedByCol[2].length,
        pinnedByCol[3].length,
        pinnedByCol[4].length
      ];
      let remaining = autoItems.length;
      while (remaining > 0) {
        let minIdx = 0;
        for (let c = 1; c < 5; c++) {
          if (totals[c] < totals[minIdx]) minIdx = c;
        }
        totals[minIdx]++;
        autoSizes[minIdx]++;
        remaining--;
      }
    }

    const columns = [[], [], [], [], []];
    const columnByKey = new Map();
    const columnByNumber = new Map();
    const columnRanges = [];
    let offset = 0;

    for (let c = 0; c < 5; c++) {
      const autoSlice = autoItems.slice(offset, offset + autoSizes[c]);
      offset += autoSizes[c];
      const combined = pinnedByCol[c].length > 0 && autoSlice.length > 0
        ? normalizeLibrary(pinnedByCol[c].concat(autoSlice))
        : (pinnedByCol[c].length > 0 ? pinnedByCol[c].slice() : autoSlice);

      columns[c] = combined;
      for (let i = 0; i < combined.length; i++) {
        columnByKey.set(getItemKey(combined[i]), c + 1);
        if (!columnByNumber.has(Number(combined[i].number))) {
          columnByNumber.set(Number(combined[i].number), c + 1);
        }
      }
      columnRanges.push({
        col: c + 1,
        count: combined.length,
        pinnedCount: pinnedByCol[c].length,
        autoCount: autoSlice.length,
        min: combined.length > 0 ? Number(combined[0].number) : null,
        max: combined.length > 0 ? Number(combined[combined.length - 1].number) : null
      });
    }

    return {
      sorted: sorted,
      columns: columns,
      columnByKey: columnByKey,
      columnByNumber: columnByNumber,
      columnRanges: columnRanges,
      pinnedCount: pinnedCount
    };
  }

  /**
   * Check whether every column has enough items to generate a 5x5 card
   * (at least 5 items in cols 1, 2, 4, 5, and at least 4 in col 3 when freeSpace is true).
   */
  function validateColumnCounts(items, freeSpace) {
    const useFree = freeSpace !== false;
    const part = partitionLibraryIntoColumns(items);
    const deficits = [];
    for (let c = 0; c < 5; c++) {
      const need = (useFree && c === 2) ? 4 : 5;
      const have = part.columns[c].length;
      if (have < need) {
        deficits.push({ col: c + 1, have: have, need: need });
      }
    }
    return {
      valid: deficits.length === 0,
      deficits: deficits,
      pinnedCount: part.pinnedCount,
      part: part
    };
  }

  /**
   * Return the 1-based column (1..5, left to right) for an item object or item number.
   */
  function getItemColumn(items, itemOrNumber) {
    const part = partitionLibraryIntoColumns(items);
    if (itemOrNumber && typeof itemOrNumber === 'object') {
      const col = part.columnByKey.get(getItemKey(itemOrNumber));
      return col !== undefined ? col : null;
    }
    const col = part.columnByNumber.get(Number(itemOrNumber));
    return col !== undefined ? col : null;
  }

  /**
   * Deterministically generate a single 5x5 bingo card from a library and integer seed.
   * Items are partitioned into 5 numeric quintiles so each item ALWAYS appears in its
   * assigned column (1..5, left to right) on every card that contains it.
   *
   * @param {Array} items - Library items ({ number, label, imageDataUrl, ... })
   * @param {number} seed - Non-negative 32-bit integer seed
   * @param {object} [options]
   * @param {boolean} [options.freeSpace=true] - Whether cell index 12 (center) is FREE
   * @param {string} [options.freeText='FREE'] - Text displayed in FREE center cell
   */
  function generateCardFromSeed(items, seed, options) {
    const opts = Object.assign({ freeSpace: true, freeText: 'FREE' }, options || {});
    const part = partitionLibraryIntoColumns(items);
    const needed = opts.freeSpace ? 24 : 25;

    if (part.sorted.length < needed) {
      throw new Error(
        'Library needs at least ' + needed + ' items to generate a 5x5 card' +
        (opts.freeSpace ? ' (with FREE center space).' : ' (without FREE center space).') +
        ' Currently has ' + part.sorted.length + '.'
      );
    }

    const normalizedSeed = seed >>> 0;
    const rng = mulberry32(normalizedSeed);

    const cells = new Array(25);
    const sigParts = new Array(25);

    // Shuffle and pick independently within each column's quintile group (cols 0..4)
    for (let col = 0; col < 5; col++) {
      const group = part.columns[col];
      const hasFreeInCol = opts.freeSpace && col === 2;
      const colNeeded = hasFreeInCol ? 4 : 5;

      if (group.length < colNeeded) {
        throw new Error(
          'Column ' + (col + 1) + ' only has ' + group.length + ' items but needs ' + colNeeded + '.'
        );
      }

      const pool = new Array(group.length);
      for (let i = 0; i < group.length; i++) pool[i] = i;

      for (let i = 0; i < colNeeded; i++) {
        const j = i + Math.floor(rng() * (group.length - i));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
      }

      let pickIdx = 0;
      for (let row = 0; row < 5; row++) {
        const cellIdx = row * 5 + col;
        if (hasFreeInCol && row === 2) {
          cells[cellIdx] = {
            index: cellIdx,
            row: row,
            col: col,
            column: col + 1,
            isFree: true,
            key: 'FREE',
            number: null,
            label: opts.freeText || 'FREE',
            item: null
          };
          sigParts[cellIdx] = 'FREE';
        } else {
          const item = group[pool[pickIdx++]];
          const itemKey = getItemKey(item);
          cells[cellIdx] = {
            index: cellIdx,
            row: row,
            col: col,
            column: col + 1,
            isFree: false,
            key: itemKey,
            number: Number(item.number),
            label: String(item.label || ''),
            item: item
          };
          sigParts[cellIdx] = itemKey;
        }
      }
    }

    return {
      seed: normalizedSeed,
      freeSpace: Boolean(opts.freeSpace),
      cells: cells,
      signature: sigParts.join(',')
    };
  }

  /**
   * Generate `count` unique 5x5 bingo cards, each with a unique random seed
   * and guaranteed unique cell arrangement.
   */
  function generateUniqueCardBatch(items, count, options) {
    const opts = Object.assign({
      freeSpace: true,
      freeText: 'FREE',
      seedMin: 100000,
      seedMax: 999999
    }, options || {});

    const targetCount = Math.max(1, Math.floor(Number(count) || 1));
    const cards = [];
    const usedSeeds = new Set();
    const usedSignatures = new Set();
    const maxAttempts = targetCount * 40 + 500;
    let attempts = 0;

    while (cards.length < targetCount && attempts < maxAttempts) {
      attempts++;
      const seed = cryptoRandomInt(opts.seedMin, opts.seedMax);
      if (usedSeeds.has(seed)) continue;

      const card = generateCardFromSeed(items, seed, opts);
      if (usedSignatures.has(card.signature)) continue;

      usedSeeds.add(seed);
      usedSignatures.add(card.signature);
      cards.push(card);
    }

    if (cards.length < targetCount) {
      throw new Error(
        'Could only generate ' + cards.length + ' unique cards out of ' + targetCount +
        ' requested. Try adding more items to the library.'
      );
    }

    return cards;
  }

  /**
   * Reconstruct a card from its seed and verify whether it has achieved a bingo
   * (horizontal/across, vertical, or diagonal) given the drawn item keys (or legacy numbers).
   *
   * @param {Array} items - Complete library
   * @param {number|string} rawSeed - Card seed number
   * @param {Set|Array} drawnKeysOrNumbers - Item keys ("number|label") or legacy numbers
   * @param {object} [options] - { freeSpace, freeText, lastDrawnKey, lastDrawnNumber }
   */
  function verifyCardBingo(items, rawSeed, drawnKeysOrNumbers, options) {
    const seed = typeof rawSeed === 'number' ? (rawSeed >>> 0) : parseSeedInput(rawSeed);
    if (seed === null) {
      throw new Error('Invalid card seed number. Please enter a valid integer printed at the bottom of the card.');
    }

    const opts = Object.assign({
      freeSpace: true,
      freeText: 'FREE',
      lastDrawnKey: null,
      lastDrawnNumber: null
    }, options || {});

    const rawList = drawnKeysOrNumbers instanceof Set
      ? Array.from(drawnKeysOrNumbers)
      : (Array.isArray(drawnKeysOrNumbers) ? drawnKeysOrNumbers : []);
    const drawnKeySet = new Set();
    const drawnNumSet = new Set();
    for (let i = 0; i < rawList.length; i++) {
      const v = rawList[i];
      if (typeof v === 'string' && v.includes('|')) {
        drawnKeySet.add(v);
      } else if (v !== null && v !== undefined && v !== '') {
        drawnNumSet.add(Number(v));
      }
    }

    const card = generateCardFromSeed(items, seed, opts);
    let totalMatched = 0;

    for (let i = 0; i < 25; i++) {
      const cell = card.cells[i];
      cell.matched = cell.isFree || drawnKeySet.has(cell.key) || drawnNumSet.has(cell.number);
      cell.isLastDrawn = !cell.isFree && (
        (opts.lastDrawnKey !== null && cell.key === opts.lastDrawnKey) ||
        (opts.lastDrawnKey === null && opts.lastDrawnNumber !== null && cell.number === Number(opts.lastDrawnNumber))
      );
      cell.inWinningLine = false;
      if (cell.matched) totalMatched++;
    }

    const winningLines = [];
    const winningCellIndices = new Set();
    let bestLine = null;

    for (let l = 0; l < WINNING_LINES.length; l++) {
      const line = WINNING_LINES[l];
      let matchedCount = 0;
      const missingCells = [];
      let lineIncludesLast = false;

      for (let k = 0; k < line.indices.length; k++) {
        const idx = line.indices[k];
        const cell = card.cells[idx];
        if (cell.matched) {
          matchedCount++;
          if (cell.isLastDrawn) lineIncludesLast = true;
        } else {
          missingCells.push(cell);
        }
      }

      if (matchedCount === 5) {
        winningLines.push({
          name: line.name,
          type: line.type,
          indices: line.indices.slice(),
          includesLastDrawn: lineIncludesLast
        });
        for (let k = 0; k < line.indices.length; k++) {
          winningCellIndices.add(line.indices[k]);
          card.cells[line.indices[k]].inWinningLine = true;
        }
      }

      if (!bestLine || matchedCount > bestLine.matchedCount) {
        bestLine = {
          name: line.name,
          type: line.type,
          indices: line.indices.slice(),
          matchedCount: matchedCount,
          missingCells: missingCells
        };
      }
    }

    return {
      seed: seed,
      card: card,
      hasBingo: winningLines.length > 0,
      winningLines: winningLines,
      winningCellIndices: winningCellIndices,
      bestLine: bestLine,
      totalMatched: totalMatched,
      includesLastDrawn: winningLines.some(function (w) { return w.includesLastDrawn; })
    };
  }

  /**
   * Pick a random unselected item from the library using unbiased randomness.
   * Supports drawn sets of canonical item keys ("number|label") or legacy numbers.
   */
  function drawRandomUnselected(items, drawnSet) {
    const set = drawnSet instanceof Set ? drawnSet : new Set(drawnSet || []);
    const remaining = [];
    for (let i = 0; i < items.length; i++) {
      const key = getItemKey(items[i]);
      const num = Number(items[i].number);
      if (!set.has(key) && !set.has(num)) {
        remaining.push(items[i]);
      }
    }
    if (remaining.length === 0) return null;
    const pick = cryptoRandomInt(0, remaining.length - 1);
    return remaining[pick];
  }

  global.BingoCore = {
    DEFAULT_COLUMN_CODES: DEFAULT_COLUMN_CODES,
    DEFAULT_COLUMN_COLORS: DEFAULT_COLUMN_COLORS,
    normalizeHexColor: normalizeHexColor,
    hexToRgbaString: hexToRgbaString,
    getContrastTextColor: getContrastTextColor,
    resolveColumnShortCodes: resolveColumnShortCodes,
    resolveColumnFullNames: resolveColumnFullNames,
    resolveColumnDisplayName: resolveColumnDisplayName,
    resolveColumnColors: resolveColumnColors,
    buildColumnGradient: buildColumnGradient,
    WINNING_LINES: WINNING_LINES,
    mulberry32: mulberry32,
    cryptoRandomInt: cryptoRandomInt,
    getItemKey: getItemKey,
    getPinnedColumn: getPinnedColumn,
    normalizeLibrary: normalizeLibrary,
    partitionLibraryIntoColumns: partitionLibraryIntoColumns,
    validateColumnCounts: validateColumnCounts,
    getItemColumn: getItemColumn,
    computeLibraryFingerprint: computeLibraryFingerprint,
    parseSeedInput: parseSeedInput,
    generateCardFromSeed: generateCardFromSeed,
    generateUniqueCardBatch: generateUniqueCardBatch,
    verifyCardBingo: verifyCardBingo,
    drawRandomUnselected: drawRandomUnselected
  };
})(window);
