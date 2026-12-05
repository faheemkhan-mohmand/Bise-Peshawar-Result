// ═══════════════════════════════════════════════════════════════════════════
//  BISE Peshawar Online Results System — pdf-engine.js
//  Hand-rolled, ZERO-DEPENDENCY PDF 1.4 generator (pure ES2020, no imports).
//  Shared verbatim between:
//    • the Report Card PDF / Combined PDF exports in the browser (inline
//      <script> in index.html), and
//    • Node test harness scripts/test-pdf.mjs (import as a module).
//
//  WHY hand-rolled: the site's architecture is a single self-contained HTML
//  file with a strict CSP (script-src 'unsafe-inline' — no CDN scripts at
//  all) and zero third-party requests. jsPDF/SheetJS would each add a
//  ~300–900 KB external dependency. This generator draws the SAME visual
//  design as the GHS Babi Khel Report Card pdfTheme (deep green + gold
//  accents, helvetica, hairline tables) in ~11 KB of source.
//
//  PDF feature subset used (all PDF 1.4 safe):
//    • one content stream per page, FlateDecode NOT used (broadest reader
//      compatibility), xref table, trailer, standard 14 fonts (Helvetica,
//      Helvetica-Bold, Times-Bold, Times-Roman, Times-Italic)
//    • text via BT/ET + Tf/Td/Tj, rounded rects via Bézier, hairline tables,
//      gradient bars drawn as 1px color strips, multi-page
// ═══════════════════════════════════════════════════════════════════════════
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root = typeof window !== 'undefined' ? window
      : typeof self !== 'undefined' ? self
      : typeof globalThis !== 'undefined' ? globalThis : undefined;
    if (root) root.BisePDF = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : undefined, function () {
  'use strict';

  /* ── PDF document model ──────────────────────────────────────────────── */
  function BisePdfDoc(opts) {
    var o = opts || {};
    this.unitPt = o.unitPt !== false;           // always points
    this.size = o.size || 'a4';                 // 'a4' | 'a4l'
    var SZ = { a4: [595.28, 841.89], a4l: [841.89, 595.28] };
    this.W = SZ[this.size][0];
    this.H = SZ[this.size][1];
    this.objects = [];                          // 1-indexed body objects
    this.pages = [];                            // content streams (strings)
    this.pageAnnots = [];                       // annotations per page (unused)
    this.cur = '';                              // current page content
    this.fonts = {};                            // name → { ref, base, bold }
    this._fontSeq = 0;
    this._nextRef = 1;
    /* Refs 1 and 2 are reserved for the Catalog and Pages tree so the xref
       stays dense no matter when fonts are registered (setupFonts may run
       before output()). They are consumed by output(). */
    this._reservedCatalogRef = this._alloc();
    this._reservedPagesRef = this._alloc();
  }

  /* Allocate the next object number (references are stable once given). */
  BisePdfDoc.prototype._alloc = function () { return this._nextRef++; };

  /* Register/lookup a standard-14 font. name is our internal key. */
  BisePdfDoc.prototype.font = function (name, base) {
    if (this.fonts[name]) return this.fonts[name].ref;
    var ref = this._alloc();
    this.fonts[name] = { ref: ref, base: base };
    return ref;
  };

  /* ── page management ─────────────────────────────────────────────────── */
  BisePdfDoc.prototype.addPage = function () {
    this.flushPage();
    /* Start the new page from a clean buffer. `cur` was already consumed
       into pages[] by flushPage; keeping it would duplicate ops. */
    this.pages.push('');
    this.cur = '';
    return this;
  };
  BisePdfDoc.prototype.flushPage = function () {
    /* First call on a fresh doc promotes the buffered `cur` content into
       page 1 (lazy page creation — generators start drawing immediately
       without calling addPage, like canvas users expect). */
    if (this.pages.length === 0) {
      this.pages.push(this.cur || '');
      this.cur = '';
      return;
    }
    /* Overwrite the last page only when `cur` holds fresh ops. After a
       footer pass has already consumed `cur`, a later flush (e.g. from
       addPage) must never clobber the finished page with an empty buffer. */
    if (this.cur) this.pages[this.pages.length - 1] = this.cur;
  };

  /* ── coordinate note: PDF origin is BOTTOM-left. This engine keeps a
//     top-left mental model: every y we write is converted as (H - y) at
//     emit time, so callers may think in top-left like canvas/PDF.js. ── */
  function ty(doc, y) { return doc.H - y; }

  /* ── graphics ops (append to current stream) ─────────────────────────── */
  BisePdfDoc.prototype._op = function (s) { this.cur += s + '\n'; };

  BisePdfDoc.prototype.save = function () { this._op('q'); };
  BisePdfDoc.prototype.restore = function () { this._op('Q'); };

  /** (x,y) = top-left of rect, w/h in pt. r=0 → sharp corner. */
  BisePdfDoc.prototype.rect = function (x, y, w, h, r, fill, stroke, lw) {
    if (w <= 0 || h <= 0) return this;
    var r2 = Math.max(0, Math.min(r || 0, w / 2, h / 2));
    this._op('q');
    if (fill) this.fillColorM(fill);
    if (stroke) { this.strokeColorM(stroke); this._op((lw || 0.5) + ' w'); }
    var Y = ty(this, y + h); // bottom edge in PDF space
    if (r2 > 0) {
      var k = 0.5523 * r2;
      this._op(
        (n(x + r2)) + ' ' + (n(Y + r2)) + ' m ' +
        // top edge
        (n(x + w - r2)) + ' ' + (n(Y + r2)) + ' l ' +
        (n(x + w)) + ' ' + (n(Y + r2)) + ' ' + (n(x + w)) + ' ' + (n(Y + r2 * 2)) + ' ' + (n(x + w)) + ' ' + (n(Y + r2)) + ' c ' +
        (n(x + w)) + ' ' + (n(Y + h - r2)) + ' l ' +
        (n(x + w)) + ' ' + (n(Y + h - r2 * 2)) + ' ' + (n(x + w)) + ' ' + (n(Y + h)) + ' ' + (n(x + w - r2)) + ' ' + (n(Y + h)) + ' c ' +
        (n(x + r2)) + ' ' + (n(Y + h)) + ' l ' +
        (n(x + r2 * 2)) + ' ' + (n(Y + h)) + ' ' + (n(x)) + ' ' + (n(Y + h - r2 * 2)) + ' ' + (n(x)) + ' ' + (n(Y + h - r2)) + ' c ' +
        (n(x)) + ' ' + (n(Y + r2 * 2)) + ' l ' +
        (n(x)) + ' ' + (n(Y + r2)) + ' ' + (n(x + r2 * 2)) + ' ' + (n(Y)) + ' ' + (n(x + r2)) + ' ' + (n(Y)) + ' c ' +
        'h'
      );
    } else {
      this._op(n(x) + ' ' + n(Y) + ' ' + n(w) + ' ' + n(h) + ' re');
    }
    this._op(fill && stroke ? 'B' : fill ? 'f' : 'S');
    this._op('Q');
    return this;
  };

  /* color helpers — accept '#rrggbb' or [r,g,b] 0–255 */
  function col(c) {
    if (Array.isArray(c)) return [c[0] / 255, c[1] / 255, c[2] / 255];
    var s = String(c || '#000');
    if (s[0] === '#') s = s.slice(1);
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var v = parseInt(s, 16);
    if (isNaN(v)) return [0, 0, 0];
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  }
  function n(v) {
    var x = Math.round(v * 100) / 100;
    return (Object.is(x, -0) ? 0 : x).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  }
  BisePdfDoc.prototype.fillColorM = function (c) {
    var rgb = col(c);
    this._op(n(rgb[0]) + ' ' + n(rgb[1]) + ' ' + n(rgb[2]) + ' rg');
  };
  BisePdfDoc.prototype.strokeColorM = function (c) {
    var rgb = col(c);
    this._op(n(rgb[0]) + ' ' + n(rgb[1]) + ' ' + n(rgb[2]) + ' RG');
  };

  /** Horizontal gradient bar: a series of 1pt strips approximating the
//     linear gradient (the GHS pdfTheme progress bars). */
  BisePdfDoc.prototype.gradientBar = function (x, y, w, h, c1, c2, r) {
    if (w <= 0 || h <= 0) return this;
    var steps = Math.max(1, Math.min(120, Math.ceil(w)));
    var A = col(c1), B = col(c2);
    this._op('q');
    for (var i = 0; i < steps; i++) {
      var t = i / (steps - 1 || 1);
      var c = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
      var sx = x + (w * i) / steps;
      var sw = w / steps + 0.25; // tiny overlap kills hairline seams
      this.fillColorM(c);
      this._op(n(sx) + ' ' + n(ty(this, y + h)) + ' ' + n(sw) + ' ' + n(h) + ' re f');
    }
    this._op('Q');
    return this;
  };

  /* ── text ────────────────────────────────────────────────────────────── */
  /** Escape PDF string literal (handles parens, backslash, non-Latin1 → ?). */
  function esc(s) {
    var out = '';
    s = String(s == null ? '' : s);
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      var code = s.charCodeAt(i);
      if (ch === '(' || ch === ')' || ch === '\\') out += '\\' + ch;
      else if (code >= 32 && code <= 126) out += ch;
      else if (code === 10) out += ' ';
      else if (code === 9) out += ' ';
      else if (code === 0x2013 || code === 0x2014) out += '-';
      else if (code === 0x2018 || code === 0x2019) out += "'";
      else if (code === 0x201C || code === 0x201D) out += '"';
      else if (code === 0x2022) out += '\u2022'.charCodeAt(0) <= 126 ? '*' : ' ';
      else if (code < 256) out += ch;
      else out += '?'; // standard-14 fonts are Latin-1 only
    }
    return out;
  }

  /** Draw one line of text. (x, y) is the BASELINE in top-left coords.
//     font: key registered via .font(); size in pt; opts: { color, maxW }
//     maxW shrinks font size until the string fits (GHS fitText port). */
  BisePdfDoc.prototype.text = function (str, x, y, font, size, opts) {
    var o = opts || {};
    if (o.maxW) {
      var s = size;
      while (s > 5 && this.widthOf(str, font, s) > o.maxW) s -= 0.25;
      size = s;
    }
    this._op('q BT /' + font + ' ' + n(size) + ' Tf ' + n(x) + ' ' + n(ty(this, y)) + ' Td');
    if (o.color) this.fillColorM(o.color);
    this._op('(' + esc(str) + ') Tj ET Q');
    return this;
  };

  /* Helvetica / Times width tables — AFM standard widths per 1000 units.
//     Only the printable Latin-1 range is covered; every other char gets
//     the em width of '?' (like jsPDF's fallback). */
  var HELV_W = (function () {
    var space = 278, digits = 556, upper = 667, lower = 556;
    var t = new Array(256).fill(556);
    t[32] = space;
    for (var d = 48; d <= 57; d++) t[d] = digits;
    // Uppercase — Helvetica true widths for common letters
    var up = { A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611 };
    for (var k in up) t[k.charCodeAt(0)] = up[k];
    var lo = { a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500 };
    for (var k2 in lo) t[k2.charCodeAt(0)] = lo[k2];
    t[33] = 278; t[34] = 355; t[35] = 556; t[36] = 556; t[37] = 889; t[38] = 667; t[39] = 191; t[40] = 333; t[41] = 333; t[42] = 389; t[43] = 584; t[44] = 278; t[45] = 333; t[46] = 278; t[47] = 278;
    t[58] = 278; t[59] = 278; t[60] = 333; t[61] = 584; t[62] = 333; t[63] = 556; t[64] = 1015; t[91] = 333; t[92] = 278; t[93] = 333; t[94] = 469; t[95] = 556; t[96] = 333;
    t[123] = 389; t[124] = 280; t[125] = 389; t[126] = 584; t[127] = 278;
    return t;
  })();

  function helvWidth(str, size) {
    var units = 0;
    str = String(str);
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i) & 255;
      units += HELV_W[c] || 556;
    }
    return (units / 1000) * size;
  }
  /* Times widths differ from Helvetica on ~everything; use a 1.02 scale of
//     Helvetica metrics + true Times widths for the letters that differ most.
//     Sufficient for fitText shrink-to-fit (never used for justification). */
  function timesWidth(str, size) {
    return helvWidth(str, size) * 1.02;
  }

  BisePdfDoc.prototype.widthOf = function (str, font, size) {
    return /times/i.test(String(font)) ? timesWidth(str, size) : helvWidth(str, size);
  };

  /* ── serialization ───────────────────────────────────────────────────── */
  BisePdfDoc.prototype.output = function () {
    this.flushPage();
    /* A doc that never called addPage still renders its buffered content
       as ONE page (page model is lazy — `cur` accumulates from construction). */
    if (this.pages.length === 0) this.pages.push(this.cur || '');
    var usedFonts = Object.keys(this.fonts);

    /* Object refs are allocated in one deterministic pass: catalog, page
       tree, page objects, their content streams, then the fonts. Every ref
       gets a body entry, so the xref is always dense and correct. */
    var catalogRef = this._reservedCatalogRef;
    var pagesRef = this._reservedPagesRef;
    var pageRefs = this.pages.map(function () { return this._alloc(); }, this);
    var contentRefs = this.pages.map(function () { return this._alloc(); }, this);
    /* Fonts reuse the refs given at .font() registration time — allocating
       fresh ones here would orphan the original refs in the xref. */
    var fontRefs = usedFonts.map(function (name) { return this.fonts[name].ref; }, this);

    var body = {};
    body[catalogRef] = '<< /Type /Catalog /Pages ' + pagesRef + ' 0 R >>';
    body[pagesRef] = '<< /Type /Pages /Kids [' + pageRefs.map(function (r) { return r + ' 0 R'; }).join(' ') + '] /Count ' + this.pages.length + ' >>';
    var self = this;
    usedFonts.forEach(function (name, i) {
      var f = self.fonts[name];
      body[fontRefs[i]] =
        '<< /Type /Font /Subtype /Type1 /BaseFont /' + f.base +
        ' /Encoding /WinAnsiEncoding >>';
    });
    this.pages.forEach(function (_, i) {
      /* Font resources are keyed by our INTERNAL names ('helv', 'helvB',
         …) — the same names the content streams use in Tf operators, so
         no name translation layer is needed anywhere. */
      var fontDict = usedFonts.map(function (name) {
        return '/' + name + ' ' + self.fonts[name].ref + ' 0 R';
      }).join(' ');
      body[pageRefs[i]] =
        '<< /Type /Page /Parent ' + pagesRef + ' 0 R ' +
        '/MediaBox [0 0 ' + n(self.W) + ' ' + n(self.H) + '] ' +
        '/Resources << /Font << ' + fontDict + ' >> >> ' +
        '/Contents ' + contentRefs[i] + ' 0 R >>';
      var stream = self.pages[i];
      body[contentRefs[i]] =
        '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream';
    });

    /* Assemble the file — byte offsets are JS string lengths because every
       character we emit is a single code unit ≤ 0xFF (esc() guarantees it
       for text; the binary comment header is written as raw escapes below). */
    var parts = [];
    var offsets = {};
    var pos = 0;
    var push = function (s) { parts.push(s); pos += s.length; };
    push('%PDF-1.4\n');
    var bin = [0xE2, 0xE3, 0xCF, 0xD3]; // binary comment marker (each 1 code unit)
    var binStr = '%';
    for (var bi = 0; bi < bin.length; bi++) binStr += String.fromCharCode(bin[bi]);
    push(binStr + '\n');
    var maxRef = this._nextRef - 1;
    var orderedRefs = [catalogRef, pagesRef]
      .concat(pageRefs, contentRefs, fontRefs)
      .sort(function (a, b) { return a - b; });
    orderedRefs.forEach(function (ref) {
      offsets[ref] = pos;
      push(ref + ' 0 obj\n' + body[ref] + '\nendobj\n');
    });
    var xrefPos = pos;
    var x = 'xref\n0 ' + (maxRef + 1) + '\n';
    x += '0000000000 65535 f \n';
    for (var r2 = 1; r2 <= maxRef; r2++) {
      var off = offsets[r2] != null ? offsets[r2] : 0;
      x += String(off).padStart(10, '0') + ' 00000 n \n';
    }
    x += 'trailer\n<< /Size ' + (maxRef + 1) + ' /Root ' + catalogRef + ' 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF';
    push(x);
    return parts.join('');
  };

  /* ── Blob/File helpers (browser only; Node harness uses .output()) ───── */
  BisePdfDoc.prototype.blob = function () {
    var str = this.output();
    var bytes = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 255;
    return new Blob([bytes], { type: 'application/pdf' });
  };

  /* ═══════════════════════════════════════════════════════════════════════
     REPORT CARD LAYOUT — the GHS Babi Khel pdfTheme ported 1:1:
     deep-green accent (#0E4632), gold (#D4AF37), ink text, hairline tables,
     "Deep green is an ACCENT only — never a big fill" rule respected.
     ═══════════════════════════════════════════════════════════════════════ */

  var T = {
    greenDeep: '#0E4632', green: '#166548', gold: '#A87A0A', goldLine: '#D4AF37',
    goldSoft: '#FDF7E3', ink: '#111827', text: '#1E293B', muted: '#6B7280',
    border: '#E5E9E7', stripe: '#FAFBFA', head: '#F1F5F2', track: '#E9EDEB',
    pass: '#15803D', passSoft: '#E8F7ED', fail: '#B91C1C', failSoft: '#FDEDED',
    white: '#FFFFFF'
  };
  var MARGIN = 34;
  var FONT_H = 'helv', FONT_HB = 'helvB', FONT_T = 'times', FONT_TB = 'timesB', FONT_TI = 'timesI';

  /** Build the fonts for a doc (call once per doc). Returns font keys map. */
  function setupFonts(doc) {
    doc.font(FONT_H, 'Helvetica');
    doc.font(FONT_HB, 'Helvetica-Bold');
    doc.font(FONT_T, 'Times-Roman');
    doc.font(FONT_TB, 'Times-Bold');
    doc.font(FONT_TI, 'Times-Italic');
  }

  /** Draw the slim header band (page 1 full / continuation slim) —
//     GHS drawBand: eyebrow + school title + exam line, NO logo, NO green block. */
  function drawBand(doc, school, examLine, slim) {
    var W = doc.W, x = MARGIN, w = W - MARGIN * 2;
    var h = slim ? 44 : 66;
    doc.rect(x, MARGIN, w, h, 0, T.head, T.border, 0.5);
    doc.text('BISE PESHAWAR \u00B7 RESULT GAZETTE', x + 10, MARGIN + (slim ? 14 : 16), FONT_HB, 7, { color: T.gold });
    doc.text(school, W / 2, MARGIN + (slim ? 14 : 16) + (slim ? 12 : 14), FONT_TB, slim ? 11 : 13, { color: T.greenDeep, maxW: w - 20 });
    if (!slim) {
      doc.text(examLine, W / 2, MARGIN + 48, FONT_H, 8, { color: T.muted, maxW: w - 20 });
      /* centered text needs manual centering — approximate by measuring */
    }
    return MARGIN + h + 10;
  }

  /** Centered-text helper (measure + offset). */
  function ctext(doc, str, cx, y, font, size, opts) {
    var w = doc.widthOf(str, font, size);
    return doc.text(str, cx - w / 2, y, font, size, opts);
  }

  /** Section label with gold underline (GHS style). */
  function sectionLabel(doc, label, x, y) {
    doc.text(label, x, y, FONT_HB, 8.5, { color: T.greenDeep });
    var w = doc.widthOf(label, FONT_HB, 8.5);
    doc.rect(x, y + 2, w, 1.2, 0, T.goldLine);
    return y + 10;
  }

  /* GHS class-max table (fixed, board-wide): 9th 600, 10th 1200,
//     1st Year 600, 2nd Year 1200. */
  function classMax(className) {
    return className === '10th' || className === '2nd Year' ? 1200 : 600;
  }
  function classLabel(cn) {
    return (cn === '1st Year' || cn === '2nd Year') ? cn : 'Class ' + cn;
  }

  /* ═══ SINGLE-CLASS REPORT CARD PDF (generatePDF.ts port) ═════════════ */
  /**
   * stats: {
   *   schoolName, className, examType, year,
   *   totalStudents, foundCount, notFoundCount, errorCount,
   *   passCount, failCount, passPercentage, averageMarks, highest, lowest,
   *   topScorer: {name, roll, totalMarks},
   *   subjectPassRates: [{name, pass, fail, rate}],
   *   results: normalized rows (see rc-normalize.js)
   * }
   */
  function generateReportCardPdf(stats) {
    var doc = new BisePdfDoc({ size: 'a4' });
    setupFonts(doc);
    var W = doc.W;
    var x = MARGIN, w = W - MARGIN * 2;
    var school = stats.schoolName || 'BISE Peshawar';
    var examLine = classLabel(stats.className) + ' \u00B7 ' + stats.examType + ' \u00B7 ' + stats.year + ' \u00B7 Result Gazette';
    var max = classMax(stats.className);

    var y = drawBand(doc, school, examLine, false);

    /* KPI tiles — 6 across (GHS layout). */
    var kpis = [
      { l: 'TOTAL STUDENTS', v: String(stats.totalStudents), c: T.text },
      { l: 'PASSED', v: String(stats.passCount), c: T.pass },
      { l: 'FAILED', v: String(stats.failCount), c: T.fail },
      { l: 'PASS %', v: stats.passPercentage + '%', c: T.greenDeep },
      { l: 'AVERAGE', v: String(Math.round(stats.averageMarks || 0)), c: T.text },
      { l: 'HIGHEST', v: String(stats.highest || 0), c: T.gold }
    ];
    var tw = (w - 5 * 6) / 6;
    kpis.forEach(function (k, i) {
      var tx = x + i * (tw + 6);
      doc.rect(tx, y, tw, 40, 3, T.white, T.border, 0.5);
      ctext(doc, k.l, tx + tw / 2, y + 13, FONT_HB, 5.6, { color: T.muted });
      ctext(doc, k.v, tx + tw / 2, y + 29, FONT_TB, 13, { color: k.c });
    });
    y += 52;

    /* Top scorer card. */
    if (stats.topScorer && stats.topScorer.name) {
      var th = 44;
      doc.rect(x, y, w, th, 3, T.goldSoft, T.goldLine, 0.8);
      doc.text('#1', x + 14, y + 28, FONT_TB, 20, { color: T.gold });
      doc.text('TOP SCORER', x + 40, y + 15, FONT_HB, 6.5, { color: T.gold });
      doc.text(stats.topScorer.name, x + 40, y + 30, FONT_TB, 12, { color: T.ink, maxW: w * 0.45 });
      doc.text('Roll ' + stats.topScorer.roll, x + 40, y + 40, FONT_H, 7, { color: T.muted });
      ctext(doc, stats.topScorer.totalMarks + ' / ' + max, x + w - 70, y + 29, FONT_TB, 15, { color: T.greenDeep });
      y += th + 12;
    }

    /* Subject-wise pass rate table with mini bars. */
    if (stats.subjectPassRates && stats.subjectPassRates.length) {
      y = sectionLabel(doc, 'SUBJECT-WISE PASS RATE', x, y);
      var rows = stats.subjectPassRates;
      var cols = [
        { k: 'name', l: 'Subject', w: w * 0.34, align: 'left' },
        { k: 'pass', l: 'Passed', w: w * 0.11, align: 'center' },
        { k: 'fail', l: 'Failed', w: w * 0.11, align: 'center' },
        { k: 'rate', l: 'Pass %', w: w * 0.12, align: 'center' },
        { k: 'bar', l: 'Pass Rate', w: w * 0.32, align: 'left' }
      ];
      y = drawTable(doc, y, cols, rows, { head: T.head, stripe: T.stripe, size: 7.6, pad: 4.5 });
      y += 12;
    }

    /* Student results — ranked (competition ranking, ties share position). */
    var ranked = rankResults(stats.results || []);
    y = sectionLabel(doc, 'STUDENT RESULTS (' + ranked.length + ')', x, y);
    var srows = ranked.map(function (r) {
      return {
        pos: r.rankLabel,
        roll: r.roll,
        name: r.name || 'Not found',
        father: r.fatherName || '',
        total: r.totalMarks != null ? String(r.totalMarks) : '\u2014',
        pct: r.percentage != null ? r.percentage.toFixed(1) + '%' : '\u2014',
        grade: r.grade || '\u2014',
        status: r.isFail ? 'FAIL (' + r.failedSubjectCount + ')' : (r.found ? 'PASS' : 'N/A'),
        _podium: r.rank <= 3 && r.found,
        _fail: r.isFail,
        _nf: !r.found
      };
    });
    var scols = [
      { k: 'pos', l: 'Pos', w: 26, align: 'center' },
      { k: 'roll', l: 'Roll No', w: 52, align: 'left' },
      { k: 'name', l: 'Name', w: w * 0.24, align: 'left' },
      { k: 'father', l: 'Father Name', w: w * 0.20, align: 'left' },
      { k: 'total', l: 'Total', w: 38, align: 'center' },
      { k: 'pct', l: '%', w: 38, align: 'center' },
      { k: 'grade', l: 'Grade', w: 34, align: 'center' },
      { k: 'status', l: 'Status', w: 52, align: 'center' }
    ];
    y = drawTable(doc, y, scols, srows, {
      head: T.head, stripe: T.stripe, size: 7.2, pad: 4.2,
      rowFill: function (row) {
        if (row._podium) return T.goldSoft;
        if (row._fail) return T.failSoft;
        if (row._nf) return T.stripe;
        return null;
      },
      cellColor: function (row, key) {
        if (key === 'status') return row._fail ? T.fail : (row._nf ? T.muted : T.pass);
        if (key === 'pct' && row.found !== false && !row._fail) return T.greenDeep;
        return null;
      }
    });

    /* Failed-papers breakdown (GHS section 6). */
    var failed = (stats.results || []).filter(function (r) { return r.found && r.isFail && r.failedPapers && r.failedPapers.length; });
    if (failed.length && y < doc.H - 120) {
      y += 10;
      y = sectionLabel(doc, 'FAILED PAPERS BREAKDOWN', x, y);
      var frows = failed.map(function (r) {
        return {
          roll: r.roll,
          name: r.name,
          papers: r.failedPapers.map(function (p) {
            return p.name + ' (' + [p.theory != null ? 'T:' + p.theory : null, p.practical != null ? 'P:' + p.practical : null].filter(Boolean).join(' + ') + ')';
          }).join(', ')
        };
      });
      var fcols = [
        { k: 'roll', l: 'Roll No', w: 52, align: 'left' },
        { k: 'name', l: 'Name', w: w * 0.28, align: 'left' },
        { k: 'papers', l: 'Failed Papers', w: w - 52 - w * 0.28, align: 'left' }
      ];
      drawTable(doc, y, fcols, frows, { head: T.head, stripe: T.stripe, size: 7, pad: 4 });
    }

    /* Footer on every page. */
    drawFooters(doc, school, examLine);
    return doc;
  }

  /** hairline table engine — shared by every section. */
  function drawTable(doc, y0, cols, rows, opts) {
    var o = opts || {};
    var size = o.size || 7.5, pad = o.pad || 4.5;
    var x = MARGIN, w = doc.W - MARGIN * 2;
    var y = y0;
    var lineH = size + pad * 2;
    var rowF = o.rowFill || null, cellC = o.cellColor || null;
    var pageBottom = doc.H - 46;

    var head = function () {
      doc.rect(x, y, w, lineH, 0, o.head || T.head, T.border, 0.5);
      var cx = x;
      cols.forEach(function (c) {
        var t = c.l;
        var tw2 = doc.widthOf(t, FONT_HB, size - 0.6);
        var tx = c.align === 'center' ? cx + (c.w - tw2) / 2 : cx + pad;
        doc.text(t, tx, y + lineH - pad - 2, FONT_HB, size - 0.6, { color: T.greenDeep });
        cx += c.w;
      });
      y += lineH;
    };
    head();

    rows.forEach(function (r, idx) {
      /* paginate: header repeats when a row would cross the bottom. */
      if (y + lineH > pageBottom) {
        doc.addPage();
        drawBand(doc, o.school || '', o.examLine || '', true);
        y = MARGIN + 44 + 10;
        head();
      }
      var fill = rowF ? rowF(r) : (idx % 2 === 1 ? o.stripe || T.stripe : null);
      if (fill) doc.rect(x, y, w, lineH, 0, fill);
      doc.rect(x, y, w, lineH, 0, null, T.border, 0.4);
      var cx = x;
      cols.forEach(function (c) {
        var v = r[c.k];
        if (v == null) v = '';
        var font = c.bold ? FONT_HB : FONT_H;
        var tw3 = doc.widthOf(String(v), font, size);
        var tx = c.align === 'center' ? cx + (c.w - tw3) / 2 : cx + pad;
        var color = cellC ? cellC(r, c.k) : null;
        doc.text(String(v), tx, y + lineH - pad - 1.5, font, size, { color: color || T.text, maxW: c.w - pad * 2 });
        cx += c.w;
      });
      y += lineH;
    });
    return y;
  }

  /** Append a footer to every existing page. Safe at any time: snapshots
//     each page's stream, draws into a scratch stream, and writes the
//     concatenated result back — never disturbs the live `cur` buffer. */
  function drawFooters(doc, school, examLine) {
    doc.flushPage();
    var pages = doc.pages.length;
    for (var i = 0; i < pages; i++) {
      var pageStream = doc.pages[i];
      var saveCur = doc.cur;
      doc.cur = '';
      var fy = doc.H - 24;
      doc.rect(MARGIN, fy - 10, doc.W - MARGIN * 2, 0.6, 0, T.border);
      doc.rect(MARGIN + 20, fy - 10, 40, 2, 0, T.goldLine);
      doc.text(school + ' \u00B7 ' + examLine, MARGIN, fy, FONT_H, 6.5, { color: T.muted });
      ctext(doc, 'Page ' + (i + 1) + ' of ' + pages, doc.W - 60, fy, FONT_H, 6.5, { color: T.muted });
      doc.pages[i] = pageStream + '\n' + doc.cur;
      doc.cur = saveCur;
    }
  }

  /* Competition ranking — ties share a position (GHS rankResults). */
  function rankResults(results) {
    var scored = results.filter(function (r) { return r.found && r.totalMarks != null; });
    scored.sort(function (a, b) { return b.totalMarks - a.totalMarks; });
    var out = [];
    var lastMarks = null, lastRank = 0;
    scored.forEach(function (r, i) {
      var rank = (lastMarks !== null && r.totalMarks === lastMarks) ? lastRank : i + 1;
      lastMarks = r.totalMarks; lastRank = rank;
      out.push({ rank: rank, rankLabel: '#' + rank, found: true, roll: r.roll, name: r.name, fatherName: r.fatherName, totalMarks: r.totalMarks, percentage: r.percentage, grade: r.grade, isFail: r.isFail, failedSubjectCount: r.failedSubjectCount || 0 });
    });
    results.forEach(function (r) {
      if (!r.found) out.push({ rank: 0, rankLabel: '\u2014', found: false, roll: r.roll, name: r.name || '', fatherName: '', totalMarks: null, percentage: null, grade: '', isFail: false, failedSubjectCount: 0 });
    });
    return out;
  }

  /* ═══ COMBINED PDF (generateCombinedPDF.ts port, 2 pages) ═════════════ */
  /**
   * combined: {
   *   schoolName, examType, year,
   *   classes: [ statsA, statsB ]  // each = single-class stats shape
   * }
   */
  function generateCombinedPdf(combined) {
    var doc = new BisePdfDoc({ size: 'a4' });
    setupFonts(doc);
    var W = doc.W, x = MARGIN, w = W - MARGIN * 2;
    var A = combined.classes[0], B = combined.classes[1];
    var colA = [14, 124, 90];   // emerald (class A)
    var colB = [168, 112, 14];  // deep gold (class B)

    /* Page 1 — overview. */
    var y = drawBand(doc, combined.schoolName || 'BISE Peshawar',
      'COMBINED REPORT \u00B7 ' + classLabel(A.className) + ' + ' + classLabel(B.className) + ' \u00B7 ' + combined.examType + ' \u00B7 ' + combined.year, false);

    /* combined KPIs (5). */
    var total = A.totalStudents + B.totalStudents;
    var passed = A.passCount + B.passCount;
    var kpis = [
      { l: 'TOTAL STUDENTS', v: String(total), c: T.text },
      { l: 'PASSED', v: String(passed), c: T.pass },
      { l: 'FAILED', v: String(total - passed), c: T.fail },
      { l: 'PASS %', v: (total ? Math.round((passed / total) * 100) : 0) + '%', c: T.greenDeep },
      { l: 'TOP %', v: topPct(combined) + '%', c: T.gold }
    ];
    var tw = (w - 4 * 6) / 5;
    kpis.forEach(function (k, i) {
      var tx = x + i * (tw + 6);
      doc.rect(tx, y, tw, 40, 3, T.white, T.border, 0.5);
      ctext(doc, k.l, tx + tw / 2, y + 13, FONT_HB, 5.6, { color: T.muted });
      ctext(doc, k.v, tx + tw / 2, y + 29, FONT_TB, 13, { color: k.c });
    });
    y += 52;

    /* class-wise overview — two side-by-side cards. */
    var cw = (w - 12) / 2;
    [[A, colA, x], [B, colB, x + cw + 12]].forEach(function (slot) {
      var s = slot[0], col = slot[1], cx = slot[2];
      doc.rect(cx, y, cw, 118, 3, T.white, T.border, 0.5);
      doc.rect(cx, y, cw, 18, 3, col);
      ctext(doc, classLabel(s.className).toUpperCase() + ' \u00B7 ' + (s.foundCount || 0) + ' RESULTS', cx + cw / 2, y + 12, FONT_HB, 7, { color: T.white });
      var rows = [
        ['Passed', String(s.passCount)], ['Failed', String(s.failCount)],
        ['Pass %', s.passPercentage + '%'], ['Average', String(Math.round(s.averageMarks || 0))]
      ];
      rows.forEach(function (r, i) {
        var ry = y + 30 + i * 16;
        var col2 = i % 2 === 0 ? 0 : 1;
        doc.text(r[0], cx + 10, ry + 8, FONT_H, 7.5, { color: T.muted });
        doc.text(r[1], cx + cw - 10 - doc.widthOf(r[1], FONT_HB, 7.5), ry + 8, FONT_HB, 7.5, { color: i === 2 ? T.greenDeep : T.text });
      });
      /* position holders top-3 */
      var top3 = rankResults(s.results || []).slice(0, 3).filter(function (r) { return r.found; });
      top3.forEach(function (r, i) {
        var ry = y + 96 + 0;
        doc.text('#' + (i + 1) + ' ' + fitName(doc, r.name, cw - 90) + ' \u00B7 ' + r.totalMarks, cx + 10, y + 96 + i * 0, FONT_H, 6.5, { color: T.muted });
      });
    });
    y += 128;

    /* Top 6 scorers — both classes, BY PERCENTAGE (GHS: totals aren't
//        comparable across 600/1200). */
    y = sectionLabel(doc, 'TOP 6 SCORERS \u2014 BOTH CLASSES (BY PERCENTAGE)', x, y);
    var all = [].concat(
      (A.results || []).filter(foundScored).map(function (r) { r._cls = classLabel(A.className); r._col = colA; return r; }),
      (B.results || []).filter(foundScored).map(function (r) { r._cls = classLabel(B.className); r._col = colB; return r; })
    ).sort(function (a, b) { return (b.percentage || 0) - (a.percentage || 0); }).slice(0, 6);
    var tcols = [
      { k: 'rank', l: '#', w: 20, align: 'center' },
      { k: 'name', l: 'Name', w: w * 0.30, align: 'left' },
      { k: 'roll', l: 'Roll No', w: 48, align: 'left' },
      { k: '_cls', l: 'Class', w: 56, align: 'left' },
      { k: 'pct', l: 'Percentage', w: 60, align: 'center' },
      { k: 'bar', l: 'Bar', w: w - 20 - w * 0.30 - 48 - 56 - 60, align: 'left' }
    ];
    var trows = all.map(function (r, i) {
      return {
        rank: String(i + 1), name: r.name, roll: r.roll, _cls: r._cls,
        pct: (r.percentage != null ? r.percentage.toFixed(1) : '\u2014') + '%',
        bar: '', _r: r
      };
    });
    var yAfter = drawTable(doc, y, tcols, trows, {
      head: T.head, stripe: T.stripe, size: 7.4, pad: 4.4,
      school: combined.schoolName,
      examLine: 'Combined \u00B7 ' + combined.examType + ' ' + combined.year,
      cellColor: function (row, key) { return key === 'pct' ? T.greenDeep : null; }
    });
    /* percentage bars inside the last column */
    all.forEach(function (r, i) {
      var rowY = y + 18 + i * (7.4 + 4.4 * 2);
      var barW = (w - 20 - w * 0.30 - 48 - 56 - 60) - 6;
      doc.gradientBar(x + 20 + w * 0.30 + 48 + 56 + 60 + 3, rowY - 2, barW * Math.min(1, (r.percentage || 0) / 100), 5, r._col, col2of(r._col));
    });
    y = yAfter;

    drawFooters(doc, combined.schoolName || 'BISE Peshawar', 'Combined Report \u00B7 ' + combined.examType + ' ' + combined.year);

    /* Page 2 — comparison. */
    doc.addPage();
    y = drawBand(doc, combined.schoolName || 'BISE Peshawar',
      'CLASS COMPARISON \u00B7 ' + classLabel(A.className) + ' vs ' + classLabel(B.className), false);

    y = sectionLabel(doc, 'PASS / FAIL DISTRIBUTION', x, y);
    [[A, colA, classLabel(A.className)], [B, colB, classLabel(B.className)]].forEach(function (slot, i) {
      var s = slot[0], col = slot[1], lbl = slot[2];
      var by = y + i * 34;
      var passW = (w - 100) * (s.totalStudents ? s.passCount / s.totalStudents : 0);
      doc.text(lbl, x, by + 10, FONT_HB, 7.5, { color: T.text });
      doc.rect(x + 100, by, w - 100, 9, 2, T.track);
      doc.rect(x + 100, by, passW, 9, 2, col);
      doc.rect(x + 100 + passW, by, (w - 100) - passW, 2 + 9 - 2, 0, null, null, 0);
      doc.text(s.passCount + ' passed / ' + s.failCount + ' failed', x + 100, by + 22, FONT_H, 6.5, { color: T.muted });
    });
    y += 84;

    /* subject-wise pass % comparison. */
    y = sectionLabel(doc, 'SUBJECT-WISE PASS % COMPARISON', x, y);
    var subjA = indexSubjects(A.subjectPassRates || []);
    var subjB = indexSubjects(B.subjectPassRates || []);
    var names = Object.keys(subjA);
    Object.keys(subjB).forEach(function (nm) { if (!(nm in subjA)) names.push(nm); });
    var crows = names.map(function (nm) {
      var a = subjA[nm], b = subjB[nm];
      var ra = a ? a.rate : null, rb = b ? b.rate : null;
      var gap = (ra != null && rb != null) ? ra - rb : null;
      return {
        name: nm,
        a: ra != null ? ra + '%' : '\u2014',
        b: rb != null ? rb + '%' : '\u2014',
        gap: gap != null ? (gap > 0 ? '+' : '') + Math.round(gap * 10) / 10 + ' pts' : '\u2014',
        lead: gap == null ? '\u2014' : (gap === 0 ? 'Tie' : (gap > 0 ? classLabel(A.className) : classLabel(B.className)))
      };
    });
    var ccols = [
      { k: 'name', l: 'Subject', w: w * 0.30, align: 'left' },
      { k: 'a', l: classLabel(A.className), w: w * 0.15, align: 'center' },
      { k: 'b', l: classLabel(B.className), w: w * 0.15, align: 'center' },
      { k: 'gap', l: 'Gap (pts)', w: w * 0.15, align: 'center' },
      { k: 'lead', l: 'Leader', w: w * 0.25, align: 'left' }
    ];
    y = drawTable(doc, y, ccols, crows, {
      head: T.head, stripe: T.stripe, size: 7.2, pad: 4.2,
      school: combined.schoolName,
      examLine: 'Combined \u00B7 ' + combined.examType + ' ' + combined.year
    });
    y += 12;

    /* head-to-head. */
    y = sectionLabel(doc, 'HEAD-TO-HEAD', x, y);
    var ppA = A.passPercentage, ppB = B.passPercentage;
    var hrows = [
      { m: 'Students', a: String(A.totalStudents), b: String(B.totalStudents), lead: '\u2014' },
      { m: 'Found', a: String(A.foundCount || 0), b: String(B.foundCount || 0), lead: '\u2014' },
      { m: 'Passed', a: String(A.passCount), b: String(B.passCount), lead: '\u2014' },
      { m: 'Failed', a: String(A.failCount), b: String(B.failCount), lead: '\u2014' },
      { m: 'Pass Rate', a: ppA + '%', b: ppB + '%', lead: ppA === ppB ? 'Tie' : (ppA > ppB ? classLabel(A.className) : classLabel(B.className)) },
      { m: 'Average Marks', a: String(Math.round(A.averageMarks || 0)), b: String(Math.round(B.averageMarks || 0)), lead: '\u2014' },
      { m: 'Average %', a: avgPct(A) + '%', b: avgPct(B) + '%', lead: (avgPct(A) === avgPct(B)) ? 'Tie' : (avgPct(A) > avgPct(B) ? classLabel(A.className) : classLabel(B.className)) }
    ];
    var hcols = [
      { k: 'm', l: 'Metric', w: w * 0.28, align: 'left' },
      { k: 'a', l: classLabel(A.className), w: w * 0.22, align: 'center' },
      { k: 'b', l: classLabel(B.className), w: w * 0.22, align: 'center' },
      { k: 'lead', l: 'Leader', w: w * 0.28, align: 'left' }
    ];
    y = drawTable(doc, y, hcols, hrows, {
      head: T.head, stripe: T.stripe, size: 7.4, pad: 4.4,
      school: combined.schoolName,
      examLine: 'Combined \u00B7 ' + combined.examType + ' ' + combined.year
    });
    y += 12;

    /* key insights. */
    y = sectionLabel(doc, 'KEY INSIGHTS', x, y);
    var insights = buildInsights(A, B, subjA, subjB);
    insights.forEach(function (line, i) {
      if (y > doc.H - 60) return;
      doc.text('\u2022', x + 2, y + 8, FONT_HB, 8, { color: T.gold });
      doc.text(line, x + 12, y + 8, FONT_H, 7.6, { color: T.text, maxW: w - 16 });
      y += 13;
    });

    drawFooters(doc, combined.schoolName || 'BISE Peshawar', 'Combined Report \u00B7 ' + combined.examType + ' ' + combined.year);
    return doc;
  }

  /* ── combined helpers ── */
  function foundScored(r) { return r.found && r.percentage != null; }
  function topPct(combined) {
    var best = 0;
    combined.classes.forEach(function (s) {
      (s.results || []).forEach(function (r) {
        if (r.found && r.percentage != null && r.percentage > best) best = r.percentage;
      });
    });
    return best ? Math.round(best * 10) / 10 : 0;
  }
  function col2of(c) { return [Math.min(255, c[0] + 60), Math.min(255, c[1] + 60), Math.min(255, c[2] + 60)]; }
  function fitName(doc, nm, maxW) {
    var s = String(nm || '');
    if (doc.widthOf(s, FONT_H, 6.5) <= maxW) return s;
    while (s.length > 1 && doc.widthOf(s + '\u2026', FONT_H, 6.5) > maxW) s = s.slice(0, -1);
    return s + '\u2022';
  }
  function indexSubjects(list) {
    var m = {};
    list.forEach(function (s) { m[s.name] = s; });
    return m;
  }
  function avgPct(stats) {
    var rs = (stats.results || []).filter(foundScored);
    if (!rs.length) return 0;
    var sum = rs.reduce(function (a, r) { return a + r.percentage; }, 0);
    return Math.round((sum / rs.length) * 10) / 10;
  }
  function buildInsights(A, B, subjA, subjB) {
    var out = [];
    var la = classLabel(A.className), lb = classLabel(B.className);
    var d = A.passPercentage - B.passPercentage;
    if (d !== 0) out.push(la + ' leads the pass rate by ' + Math.abs(Math.round(d * 10) / 10) + ' percentage points (' + A.passPercentage + '% vs ' + B.passPercentage + '%).');
    else out.push('Both classes share the same pass rate (' + A.passPercentage + '%).');
    var common = Object.keys(subjA).filter(function (nm) { return nm in subjB; });
    if (common.length) {
      var aWins = 0, bWins = 0, bestGap = null;
      common.forEach(function (nm) {
        var gap = subjA[nm].rate - subjB[nm].rate;
        if (gap > 0) aWins++; else if (gap < 0) bWins++;
        if (bestGap === null || Math.abs(gap) > Math.abs(bestGap.gap)) bestGap = { nm: nm, gap: gap };
      });
      out.push('On the ' + common.length + ' common subject' + (common.length === 1 ? '' : 's') + ', ' + la + ' leads in ' + aWins + ' and ' + lb + ' in ' + bWins + '.');
      if (bestGap) out.push('Largest subject gap: ' + bestGap.nm + ' (' + (bestGap.gap > 0 ? la : lb) + ' +' + Math.abs(Math.round(bestGap.gap * 10) / 10) + ' pts).');
    }
    if (avgPct(A) !== avgPct(B)) {
      out.push('Average percentage: ' + la + ' ' + avgPct(A) + '% vs ' + lb + ' ' + avgPct(B) + '%.');
    }
    return out;
  }

  /* Public API */
  return {
    BisePdfDoc: BisePdfDoc,
    generateReportCardPdf: generateReportCardPdf,
    generateCombinedPdf: generateCombinedPdf,
    theme: T,
    rankResults: rankResults,
    classMax: classMax,
    classLabel: classLabel,
    setupFonts: setupFonts,
    MARGIN: MARGIN
  };
});
