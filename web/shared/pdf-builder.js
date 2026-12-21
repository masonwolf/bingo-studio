/**
 * Custom Bingo Studio — Pure-JS Printable PDF 1.4 Generator
 *
 * Builds standards-compliant, exact-dimension printable PDFs entirely in the browser
 * with zero external dependencies. Embeds each rendered high-DPI sheet as a crisp
 * baseline JPEG stream (/DCTDecode) with exact physical /MediaBox dimensions in points.
 */
(function (global) {
  'use strict';

  const encoder = new TextEncoder();

  function strBytes(s) {
    return encoder.encode(s);
  }

  function dataUrlToUint8Array(dataUrl) {
    const commaIdx = dataUrl.indexOf(',');
    const b64 = dataUrl.slice(commaIdx + 1);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function escapePdfString(str) {
    return String(str || '').replace(/([()\\])/g, '\\$1').replace(/[^\x20-\x7E]/g, '?');
  }

  /**
   * Assemble an array of page entries into a binary PDF Blob.
   * Each page entry: { widthPt, heightPt, pxWidth, pxHeight, jpegBytes }
   */
  function buildPdfBlob(pages, title) {
    const chunks = [];
    let byteOffset = 0;

    function pushBytes(u8) {
      chunks.push(u8);
      byteOffset += u8.length;
    }

    function pushStr(s) {
      pushBytes(strBytes(s));
    }

    // PDF 1.4 Header + binary marker comment
    pushBytes(new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34, 0x0A, // %PDF-1.4\n
      0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A                    // % binary comment\n
    ]));

    // Object layout:
    // 1: Catalog
    // 2: Pages
    // For each page i (0..N-1):
    //   imgObjId     = 3 + i*3
    //   contentObjId = 4 + i*3
    //   pageObjId    = 5 + i*3
    // infoObjId = 3 + N*3
    const n = pages.length;
    const totalObjs = 3 + n * 3;
    const offsets = new Array(totalObjs + 1);
    offsets[0] = 0;

    const pageObjIds = [];
    for (let i = 0; i < n; i++) {
      pageObjIds.push(5 + i * 3);
    }

    // Object 1: Catalog
    offsets[1] = byteOffset;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // Object 2: Pages
    offsets[2] = byteOffset;
    pushStr(
      '2 0 obj\n<< /Type /Pages /Kids [' +
      pageObjIds.map(function (id) { return id + ' 0 R'; }).join(' ') +
      '] /Count ' + n + ' >>\nendobj\n'
    );

    // Page objects
    for (let i = 0; i < n; i++) {
      const pg = pages[i];
      const imgObjId = 3 + i * 3;
      const contentObjId = 4 + i * 3;
      const pageObjId = 5 + i * 3;

      // Image XObject
      offsets[imgObjId] = byteOffset;
      pushStr(
        imgObjId + ' 0 obj\n' +
        '<< /Type /XObject /Subtype /Image ' +
        '/Width ' + pg.pxWidth + ' /Height ' + pg.pxHeight + ' ' +
        '/ColorSpace /DeviceRGB /BitsPerComponent 8 ' +
        '/Filter /DCTDecode /Length ' + pg.jpegBytes.length + ' >>\n' +
        'stream\n'
      );
      pushBytes(pg.jpegBytes);
      pushStr('\nendstream\nendobj\n');

      // Content Stream
      const wStr = pg.widthPt.toFixed(2);
      const hStr = pg.heightPt.toFixed(2);
      const contentStream = 'q\n' + wStr + ' 0 0 ' + hStr + ' 0 0 cm\n/Im0 Do\nQ\n';
      const contentBytes = strBytes(contentStream);

      offsets[contentObjId] = byteOffset;
      pushStr(
        contentObjId + ' 0 obj\n' +
        '<< /Length ' + contentBytes.length + ' >>\n' +
        'stream\n'
      );
      pushBytes(contentBytes);
      pushStr('endstream\nendobj\n');

      // Page Dictionary
      offsets[pageObjId] = byteOffset;
      pushStr(
        pageObjId + ' 0 obj\n' +
        '<< /Type /Page /Parent 2 0 R ' +
        '/MediaBox [0 0 ' + wStr + ' ' + hStr + '] ' +
        '/Resources << /ProcSet [/PDF /ImageC] /XObject << /Im0 ' + imgObjId + ' 0 R >> >> ' +
        '/Contents ' + contentObjId + ' 0 R >>\n' +
        'endobj\n'
      );
    }

    // Info Object
    const infoObjId = totalObjs;
    offsets[infoObjId] = byteOffset;
    pushStr(
      infoObjId + ' 0 obj\n' +
      '<< /Title (' + escapePdfString(title || 'Custom Bingo Cards') + ') ' +
      '/Creator (Custom Bingo Studio) ' +
      '/Producer (Custom Bingo Studio PDF Engine) >>\n' +
      'endobj\n'
    );

    // Cross-reference table
    const xrefOffset = byteOffset;
    pushStr('xref\n0 ' + (totalObjs + 1) + '\n');
    pushStr('0000000000 65535 f \n');
    for (let id = 1; id <= totalObjs; id++) {
      pushStr(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
    }

    // Trailer
    pushStr(
      'trailer\n' +
      '<< /Size ' + (totalObjs + 1) + ' /Root 1 0 R /Info ' + infoObjId + ' 0 R >>\n' +
      'startxref\n' +
      xrefOffset + '\n' +
      '%%EOF\n'
    );

    return new Blob(chunks, { type: 'application/pdf' });
  }

  /**
   * Render a batch of unique bingo cards into multi-page PDF sheets and return { blob, pageCount }.
   */
  async function generateCardsPdf(cards, tpl, onProgress) {
    const layout = global.BingoRenderer.computePageLayout(tpl);
    const dpi = Math.max(100, Math.min(300, Number(tpl.dpi) || 200));
    const perPage = layout.slots.length;
    const totalPages = Math.ceil(cards.length / perPage);

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(layout.pageWIn * dpi);
    canvas.height = Math.round(layout.pageHIn * dpi);
    const ctx = canvas.getContext('2d');

    const pdfPages = [];

    for (let p = 0; p < totalPages; p++) {
      if (typeof onProgress === 'function') {
        onProgress(p, totalPages, 'Rendering page ' + (p + 1) + ' of ' + totalPages + '…');
      }
      // Yield to browser paint so progress bar animates smoothly
      await new Promise(function (r) { setTimeout(r, 0); });

      // Clear sheet to crisp white
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      for (let s = 0; s < perPage; s++) {
        const cardIdx = p * perPage + s;
        if (cardIdx >= cards.length) break;

        const slot = layout.slots[s];
        const ox = Math.round(slot.xIn * dpi);
        const oy = Math.round(slot.yIn * dpi);
        const cw = Math.round(slot.wIn * dpi);
        const ch = Math.round(slot.hIn * dpi);

        await global.BingoRenderer.renderCard(ctx, cards[cardIdx], tpl, ox, oy, cw, ch, {
          showDesignGuides: false
        });
      }

      if (perPage > 1 && tpl.showCutMarks) {
        global.BingoRenderer.drawCutMarks(ctx, layout, dpi);
      }

      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      pdfPages.push({
        widthPt: layout.pageWPt,
        heightPt: layout.pageHPt,
        pxWidth: canvas.width,
        pxHeight: canvas.height,
        jpegBytes: dataUrlToUint8Array(dataUrl)
      });
    }

    if (typeof onProgress === 'function') {
      onProgress(totalPages, totalPages, 'Assembling PDF document…');
    }
    await new Promise(function (r) { setTimeout(r, 0); });

    const blob = buildPdfBlob(pdfPages, (tpl.headerTitle || 'Custom Bingo') + ' (' + cards.length + ' Cards)');
    return {
      blob: blob,
      pageCount: totalPages,
      cardCount: cards.length
    };
  }

  global.BingoPDF = {
    buildPdfBlob: buildPdfBlob,
    generateCardsPdf: generateCardsPdf
  };
})(window);
