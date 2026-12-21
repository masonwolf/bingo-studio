/**
 * Custom Bingo Studio — Minimal Zero-Dependency ISO/IEC 18004 QR Code Generator
 *
 * Encodes UTF-8 strings (Byte Mode, Error Correction Level M, Versions 1–10)
 * into a boolean module matrix or crisp inline SVG suitable for projection on
 * large audience screens with zero external CDN dependencies.
 */
(function (global) {
  'use strict';

  // GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGaloisTables() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(ecCount) {
    let poly = [1];
    for (let i = 0; i < ecCount; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecCount - 1; j++) {
        rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
      }
      rem[ecCount - 1] = gfMul(gen[ecCount], factor);
    }
    return rem;
  }

  // ISO/IEC 18004 Table 9 — EC Level M for Versions 1..10
  // Format: [version, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCoords, versionInfoBits]
  const VERSION_SPECS_M = [
    null,
    { v: 1,  ec: 10, g1b: 1, g1d: 16, g2b: 0, g2d: 0,  align: [],            vBits: 0 },
    { v: 2,  ec: 16, g1b: 1, g1d: 28, g2b: 0, g2d: 0,  align: [6, 18],       vBits: 0 },
    { v: 3,  ec: 26, g1b: 1, g1d: 44, g2b: 0, g2d: 0,  align: [6, 22],       vBits: 0 },
    { v: 4,  ec: 18, g1b: 2, g1d: 32, g2b: 0, g2d: 0,  align: [6, 26],       vBits: 0 },
    { v: 5,  ec: 24, g1b: 2, g1d: 43, g2b: 0, g2d: 0,  align: [6, 30],       vBits: 0 },
    { v: 6,  ec: 16, g1b: 4, g1d: 27, g2b: 0, g2d: 0,  align: [6, 34],       vBits: 0 },
    { v: 7,  ec: 18, g1b: 4, g1d: 31, g2b: 0, g2d: 0,  align: [6, 22, 38],   vBits: 0x07C94 },
    { v: 8,  ec: 22, g1b: 2, g1d: 38, g2b: 2, g2d: 39, align: [6, 24, 42],   vBits: 0x085BC },
    { v: 9,  ec: 22, g1b: 3, g1d: 36, g2b: 2, g2d: 37, align: [6, 26, 46],   vBits: 0x09A99 },
    { v: 10, ec: 26, g1b: 4, g1d: 43, g2b: 1, g2d: 44, align: [6, 28, 50],   vBits: 0x0A4D3 }
  ];

  function utf8Bytes(str) {
    if (typeof TextEncoder === 'function') {
      return Array.from(new TextEncoder().encode(String(str)));
    }
    const enc = unescape(encodeURIComponent(String(str)));
    const out = [];
    for (let i = 0; i < enc.length; i++) out.push(enc.charCodeAt(i));
    return out;
  }

  function pickVersionSpec(byteLen) {
    for (let v = 1; v <= 10; v++) {
      const spec = VERSION_SPECS_M[v];
      const totalDataBytes = spec.g1b * spec.g1d + spec.g2b * spec.g2d;
      const countBits = v >= 10 ? 16 : 8;
      const headerBits = 4 + countBits;
      if (headerBits + byteLen * 8 <= totalDataBytes * 8) {
        return spec;
      }
    }
    throw new Error('QR payload too long (max 213 bytes).');
  }

  function encodeDataCodewords(bytes, spec) {
    const totalDataBytes = spec.g1b * spec.g1d + spec.g2b * spec.g2d;
    const totalBits = totalDataBytes * 8;
    const bits = [];

    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    }

    // Mode indicator: Byte mode = 0100
    pushBits(0b0100, 4);
    // Character count indicator (8 bits for V1–9, 16 bits for V10)
    pushBits(bytes.length, spec.v >= 10 ? 16 : 8);
    // Payload bytes
    for (let i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }
    // Terminator (up to 4 zero bits)
    const termLen = Math.min(4, totalBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);
    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      codewords.push(b);
    }

    // Pad codewords alternating 0xEC, 0x11
    let padToggle = 0;
    while (codewords.length < totalDataBytes) {
      codewords.push(padToggle === 0 ? 0xEC : 0x11);
      padToggle ^= 1;
    }

    // Split into blocks and compute Reed-Solomon EC codewords
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < spec.g1b; i++) {
      const blk = codewords.slice(offset, offset + spec.g1d);
      offset += spec.g1d;
      dataBlocks.push(blk);
      ecBlocks.push(rsComputeRemainder(blk, spec.ec));
    }
    for (let i = 0; i < spec.g2b; i++) {
      const blk = codewords.slice(offset, offset + spec.g2d);
      offset += spec.g2d;
      dataBlocks.push(blk);
      ecBlocks.push(rsComputeRemainder(blk, spec.ec));
    }

    // Interleave data codewords, then EC codewords
    const interleaved = [];
    const maxDataLen = Math.max(spec.g1d, spec.g2d);
    for (let col = 0; col < maxDataLen; col++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (col < dataBlocks[b].length) interleaved.push(dataBlocks[b][col]);
      }
    }
    for (let col = 0; col < spec.ec; col++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        interleaved.push(ecBlocks[b][col]);
      }
    }
    return interleaved;
  }

  function computeFormatBitsM(maskId) {
    // EC Level M = 00 (2 bits), maskId = 3 bits
    const data = (0b00 << 3) | (maskId & 7);
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) {
        rem ^= (0x537 << (i - 10));
      }
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function buildBaseMatrix(spec) {
    const size = spec.v * 4 + 17;
    const mod = Array.from({ length: size }, function () { return new Int8Array(size); }); // 0=unset, 1=dark, -1=light
    const isFunc = Array.from({ length: size }, function () { return new Uint8Array(size); });

    function setFunc(r, c, dark) {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      mod[r][c] = dark ? 1 : -1;
      isFunc[r][c] = 1;
    }

    // 3 Finder patterns + separators
    function drawFinder(top, left) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          const dark = inOuter && (dist !== 2);
          setFunc(r, c, dark);
        }
      }
    }
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const centers = spec.align;
    for (let i = 0; i < centers.length; i++) {
      for (let j = 0; j < centers.length; j++) {
        const cr = centers[i];
        const cc = centers[j];
        // Skip areas overlapping the 3 finder patterns
        if ((cr <= 8 && cc <= 8) || (cr <= 8 && cc >= size - 9) || (cr >= size - 9 && cc <= 8)) {
          continue;
        }
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(cr + dr, cc + dc, dist !== 1);
          }
        }
      }
    }

    // Reserve format info areas
    for (let i = 0; i <= 8; i++) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, size - 1 - i, false);
      setFunc(size - 1 - i, 8, false);
    }
    // Fixed dark module
    setFunc(spec.v * 4 + 9, 8, true);

    // Version info blocks for V7..V10
    if (spec.v >= 7 && spec.vBits) {
      for (let i = 0; i < 18; i++) {
        const dark = Boolean((spec.vBits >>> i) & 1);
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setFunc(a, b, dark);
        setFunc(b, a, dark);
      }
    }

    return { size: size, mod: mod, isFunc: isFunc };
  }

  function placeCodewords(base, codewords) {
    const size = base.size;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // Skip vertical timing column
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? (size - 1 - vert) : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (base.isFunc[r][c]) continue;
          let dark = false;
          if (bitIdx < totalBits) {
            dark = Boolean((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1);
            bitIdx++;
          }
          base.mod[r][c] = dark ? 1 : -1;
        }
      }
      upward = !upward;
    }
  }

  function maskCondition(maskId, r, c) {
    switch (maskId) {
      case 0: return ((r + c) % 2) === 0;
      case 1: return (r % 2) === 0;
      case 2: return (c % 3) === 0;
      case 3: return ((r + c) % 3) === 0;
      case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
      case 5: return (((r * c) % 2) + ((r * c) % 3)) === 0;
      case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
      case 7: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
      default: return false;
    }
  }

  function applyFormatBits(grid, size, maskId) {
    const bits = computeFormatBitsM(maskId);
    // Bit 14..0: copy 1 around top-left finder
    const coords1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    for (let i = 0; i < 15; i++) {
      const dark = Boolean((bits >>> (14 - i)) & 1);
      grid[coords1[i][0]][coords1[i][1]] = dark ? 1 : -1;
    }
    // Copy 2: bottom-left vertical (bits 14..8) + top-right horizontal (bits 7..0)
    for (let i = 0; i < 7; i++) {
      const dark = Boolean((bits >>> (14 - i)) & 1);
      grid[size - 1 - i][8] = dark ? 1 : -1;
    }
    for (let i = 0; i < 8; i++) {
      const dark = Boolean((bits >>> (7 - i)) & 1);
      grid[8][size - 8 + i] = dark ? 1 : -1;
    }
  }

  function computePenalty(grid, size) {
    let penalty = 0;

    // Rule 1: 5+ consecutive same-colored modules in row or column
    for (let r = 0; r < size; r++) {
      let runColor = grid[r][0], runLen = 1;
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === runColor) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runColor = grid[r][c];
          runLen = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let runColor = grid[0][c], runLen = 1;
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === runColor) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runColor = grid[r][c];
          runLen = 1;
        }
      }
    }

    // Rule 2: 2x2 same-colored blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 3: Finder-like 1:1:3:1:1 patterns
    function hasFinderPattern(arr) {
      let hits = 0;
      for (let i = 0; i <= arr.length - 11; i++) {
        const p1 = arr[i] === 1 && arr[i+1] === -1 && arr[i+2] === 1 && arr[i+3] === 1 && arr[i+4] === 1 &&
                   arr[i+5] === -1 && arr[i+6] === 1 && arr[i+7] === -1 && arr[i+8] === -1 && arr[i+9] === -1 && arr[i+10] === -1;
        const p2 = arr[i] === -1 && arr[i+1] === -1 && arr[i+2] === -1 && arr[i+3] === -1 && arr[i+4] === 1 &&
                   arr[i+5] === -1 && arr[i+6] === 1 && arr[i+7] === 1 && arr[i+8] === 1 && arr[i+9] === -1 && arr[i+10] === 1;
        if (p1 || p2) hits++;
      }
      return hits;
    }
    const colBuf = new Int8Array(size);
    for (let r = 0; r < size; r++) penalty += hasFinderPattern(grid[r]) * 40;
    for (let c = 0; c < size; c++) {
      for (let r = 0; r < size; r++) colBuf[r] = grid[r][c];
      penalty += hasFinderPattern(colBuf) * 40;
    }

    // Rule 4: Dark/light ratio balance
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c] === 1) darkCount++;
      }
    }
    const pct = (darkCount * 100) / (size * size);
    const k = Math.floor(Math.abs(pct - 50) / 5);
    penalty += k * 10;

    return penalty;
  }

  /**
   * Generate a QR code boolean matrix (size x size) for `text`.
   */
  function generateMatrix(text) {
    const bytes = utf8Bytes(text);
    const spec = pickVersionSpec(bytes.length);
    const codewords = encodeDataCodewords(bytes, spec);
    const base = buildBaseMatrix(spec);
    placeCodewords(base, codewords);

    const size = base.size;
    let bestMask = 0;
    let bestPenalty = Infinity;
    let bestGrid = null;

    for (let m = 0; m < 8; m++) {
      const candidate = Array.from({ length: size }, function (_, r) {
        const row = new Int8Array(size);
        for (let c = 0; c < size; c++) {
          let v = base.mod[r][c];
          if (!base.isFunc[r][c] && maskCondition(m, r, c)) {
            v = -v;
          }
          row[c] = v;
        }
        return row;
      });
      applyFormatBits(candidate, size, m);
      const p = computePenalty(candidate, size);
      if (p < bestPenalty) {
        bestPenalty = p;
        bestMask = m;
        bestGrid = candidate;
      }
    }

    return {
      version: spec.v,
      mask: bestMask,
      size: size,
      modules: bestGrid.map(function (row) {
        const out = new Array(size);
        for (let c = 0; c < size; c++) out[c] = row[c] === 1;
        return out;
      })
    };
  }

  /**
   * Render a crisp inline SVG string with a 4-module white quiet zone.
   */
  function toSvgString(text, opts) {
    const o = Object.assign({ quietZone: 4, darkColor: '#000000', lightColor: '#ffffff' }, opts || {});
    const qr = generateMatrix(text);
    const qz = Math.max(2, Number(o.quietZone) || 4);
    const total = qr.size + qz * 2;

    const pathParts = [];
    for (let r = 0; r < qr.size; r++) {
      let c = 0;
      while (c < qr.size) {
        if (!qr.modules[r][c]) {
          c++;
          continue;
        }
        let run = 1;
        while (c + run < qr.size && qr.modules[r][c + run]) run++;
        pathParts.push('M' + (c + qz) + ',' + (r + qz) + 'h' + run + 'v1h-' + run + 'z');
        c += run;
      }
    }

    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" shape-rendering="crispEdges" role="img" aria-label="QR Code">' +
      '<rect width="100%" height="100%" fill="' + o.lightColor + '"/>' +
      '<path fill="' + o.darkColor + '" d="' + pathParts.join('') + '"/>' +
      '</svg>';
  }

  global.BingoQR = {
    generateMatrix: generateMatrix,
    toSvgString: toSvgString
  };
})(window);
