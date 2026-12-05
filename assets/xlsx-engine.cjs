// ═══════════════════════════════════════════════════════════════════════════
//  BISE Peshawar Online Results System — xlsx-engine.cjs
//  Hand-rolled, ZERO-DEPENDENCY .xlsx (Office Open XML / SpreadsheetML)
//  workbook writer. Pure ES2020, no imports. Shared verbatim between the
//  browser (inline <script>) and the Node test harness.
//
//  WHY: same single-file CSP-locked architecture as pdf-engine.cjs — SheetJS
//  would be a ~900 KB external dependency. XLSX is just a ZIP of small XML
//  parts; we emit a STORED (uncompressed) ZIP which every Excel/LibreOffice/
//  Google-Sheets opens natively, using only built-in CRC-32.
//
//  Emits (minimal but complete OOXML):
//    [Content_Types].xml, _rels/.rels, xl/workbook.xml, xl/_rels/workbook.xml.rels,
//    xl/styles.xml (fonts/fills/borders/cellXfs incl. ARGB fills + bold),
//    xl/worksheets/sheetN.xml (inline strings, number formats, column widths,
//    merged cells, freeze panes), docProps/core.xml + app.xml
// ═══════════════════════════════════════════════════════════════════════════
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root = typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : root;
    root.BiseXLSX = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : undefined, function () {
  'use strict';

  /* ── XML helpers ─────────────────────────────────────────────────────── */
  function xesc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
      /* strip control chars that are illegal in XML 1.0 */
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  }
  /* Column number → A1 letters (1→A, 27→AA). */
  function colName(c) {
    var s = '';
    while (c > 0) { var m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = (c - m - 1) / 26; }
    return s;
  }

  /* ── CRC-32 (IEEE 0xEDB88320, table-driven) ──────────────────────────── */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* ── UTF-8 encode ────────────────────────────────────────────────────── */
  function utf8(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xC0 | (c >> 6), 0x80 | (c & 63)); }
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        var c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xDC00 && c2 <= 0xDFFF) {
          var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
          out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
          i++;
        } else { out.push(0xE0 | (0xFFFD >> 12), 0x80 | ((0xFFFD >> 6) & 63), 0x80 | (0xFFFD & 63)); }
      } else { out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
    }
    return Uint8Array.from(out);
  }
  function latin1Bytes(str) {
    var b = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xFF;
    return b;
  }

  /* ── STORED-zip writer (no compression — valid & universally readable) ── */
  function ZipWriter() {
    this.parts = [];      // { name, data:Uint8Array, crc, size }
  }
  ZipWriter.prototype.add = function (name, data) {
    var bytes = typeof data === 'string' ? utf8(data) : data;
    this.parts.push({ name: name, data: bytes, crc: crc32(bytes), size: bytes.length });
  };
  ZipWriter.prototype.build = function () {
    var local = [], central = [], offset = 0;
    this.parts.forEach(function (p) {
      var nameB = utf8(p.name);
      /* local file header */
      var lh = new Uint8Array(30 + nameB.length);
      var dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);        // version needed
      dv.setUint16(6, 0, true);         // flags
      dv.setUint16(8, 0, true);         // method STORED
      dv.setUint16(10, 0, true);        // time
      dv.setUint16(12, 0x21, true);     // date (1996-01-01 stable)
      dv.setUint32(14, p.crc, true);
      dv.setUint32(18, p.size, true);   // compressed
      dv.setUint32(22, p.size, true);   // uncompressed
      dv.setUint16(26, nameB.length, true);
      dv.setUint16(28, 0, true);
      lh.set(nameB, 30);
      local.push(lh, p.data);
      /* central directory record */
      var ch = new Uint8Array(46 + nameB.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);        // version made by
      cv.setUint16(6, 20, true);        // version needed
      cv.setUint16(8, 0, true); cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);        // time
      cv.setUint16(14, 0x21, true);     // date
      cv.setUint32(16, p.crc, true);
      cv.setUint32(20, p.size, true); cv.setUint32(24, p.size, true);
      cv.setUint16(28, nameB.length, true);
      cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true); cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameB, 46);
      central.push(ch);
      offset += lh.length + p.size;
    });
    var centralSize = central.reduce(function (a, c) { return a + c.length; }, 0);
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
    ev.setUint16(8, this.parts.length, true);
    ev.setUint16(10, this.parts.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var total = local.reduce(function (a, c) { return a + c.length; }, 0) + centralSize + 22;
    var out = new Uint8Array(total), pos = 0;
    local.concat(central, [eocd]).forEach(function (chunk) { out.set(chunk, pos); pos += chunk.length; });
    return out;
  };

  /* ── Workbook model ──────────────────────────────────────────────────── */
  /**
   * sheet: { name, cols: [{w}], rows: [cell...], merges: ['A1:B1'], freeze: 'A5',
   *          rowHeights: {1: 30} }
   * cell:  { v, t: 's'|'n'|'p', s: styleIndex, f: numFmt }
   * style: { bold, size, color: 'FFRRGGBB', fill: 'FFRRGGBB', halign, valign,
   *          border: true, wrap: true }
   */
  function BiseWorkbook() {
    this.sheets = [];
    this.styles = [];        // list of style objects (index = xfId +1 handling)
    this._styleIndex = {};   // key → xf index
  }

  var BASE_FONTS = 1;  // font 0 is the default
  var BASE_FILLS = 2;  // fill 0 none, fill 1 gray125 (Excel requires)
  var BASE_BORDERS = 1;

  BiseWorkbook.prototype.sheet = function (spec) {
    this.sheets.push(spec);
    return spec;
  };

  /* Intern: map a style object to a <xf> index (dedup via JSON key). */
  BiseWorkbook.prototype._xf = function (st) {
    var key = JSON.stringify(st || {});
    if (key in this._styleIndex) return this._styleIndex[key];
    this.styles.push(st || {});
    var idx = this.styles.length; // xf ids are 0-based; our default xf=0 is added first
    this._styleIndex[key] = idx;
    return idx;
  };

  BiseWorkbook.prototype.buildXmlParts = function () {
    var wb = this;
    var parts = [];

    /* [Content_Types].xml */
    var overrides = this.sheets.map(function (s, i) {
      return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
    }).join('');
    parts.push(['[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      overrides +
      '</Types>']);

    /* _rels/.rels */
    parts.push(['_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>']);

    /* docProps */
    parts.push(['docProps/core.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      '<dc:title>BISE Peshawar Result Gazette</dc:title>' +
      '<dc:creator>BISE Peshawar Online Results System</dc:creator>' +
      '<dcterms:created xsi:type="dcterms:W3CDTF">' + new Date().toISOString() + '</dcterms:created>' +
      '</cp:coreProperties>']);
    parts.push(['docProps/app.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>BISE Peshawar Online Results System</Application></Properties>']);

    /* xl/workbook.xml */
    var sheetTags = this.sheets.map(function (s, i) {
      return '<sheet name="' + xesc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
    }).join('');
    parts.push(['xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' + sheetTags + '</sheets></workbook>']);

    /* xl/_rels/workbook.xml.rels */
    var rels = this.sheets.map(function (s, i) {
      return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
    }).join('');
    parts.push(['xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels +
      '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>']);

    /* xl/styles.xml — dedup styles collected via _xf during sheet building.
       The caller pre-registers styles; we emit exactly what was used. */
    var fonts = [{ sz: 10, color: null, bold: false }];       // default font (id 0)
    var fills = [{ p: 'none' }, { p: 'gray125' }];            // Excel-required
    var borders = [{}];                                        // default border (id 0)
    var xfs = [{ font: 0, fill: 0, border: 0, halign: null, valign: null, wrap: false, numFmt: 0 }];
    var numFmts = [];                                          // custom numFmts (ids ≥ 164)
    var numFmtIds = { '0.0': 164, '0.00': 165, '0.0"%"': 166 };
    for (var k in numFmtIds) numFmts.push({ id: numFmtIds[k], code: k });

    this.styles.forEach(function (st) {
      var fId = fonts.findIndex(function (f) { return f.bold === !!st.bold && f.sz === (st.size || 10) && f.color === (st.color || null); });
      if (fId < 0) { fonts.push({ sz: st.size || 10, color: st.color || null, bold: !!st.bold }); fId = fonts.length - 1; }
      var fillId = 0;
      if (st.fill) {
        fillId = fills.findIndex(function (f) { return f.rgb === st.fill; });
        if (fillId < 0) { fills.push({ rgb: st.fill }); fillId = fills.length - 1; }
      }
      var bId = st.border ? borders.findIndex(function (b) { return b.on; }) : 0;
      if (st.border && bId < 0) { borders.push({ on: true }); bId = borders.length - 1; }
      var nf = st.numFmt ? (numFmtIds[st.numFmt] || 0) : 0;
      xfs.push({ font: fId, fill: fillId, border: bId, halign: st.halign || null, valign: st.valign || null, wrap: !!st.wrap, numFmt: nf });
    });

    var fontsXml = fonts.map(function (f) {
      return '<font>' + (f.bold ? '<b/>' : '') + '<sz val="' + (f.sz || 10) + '"/>' +
        (f.color ? '<color rgb="' + f.color + '"/>' : '<color theme="1"/>') + '<name val="Calibri"/><family val="2"/></font>';
    }).join('');
    var fillsXml = fills.map(function (f) {
      if (f.rgb) return '<fill><patternFill patternType="solid"><fgColor rgb="' + f.rgb + '"/><bgColor indexed="64"/></patternFill></fill>';
      return '<fill><patternFill patternType="' + (f.p || 'none') + '"/></fill>';
    }).join('');
    var bordersXml = borders.map(function (b) {
      if (b.on) return '<border><left style="thin"><color rgb="FFD9E2DC"/></left><right style="thin"><color rgb="FFD9E2DC"/></right><top style="thin"><color rgb="FFD9E2DC"/></top><bottom style="thin"><color rgb="FFD9E2DC"/></bottom><diagonal/></border>';
      return '<border><left/><right/><top/><bottom/><diagonal/></border>';
    }).join('');
    var cellXfsXml = xfs.map(function (x) {
      return '<xf numFmtId="' + x.numFmt + '" fontId="' + x.font + '" fillId="' + x.fill + '" borderId="' + x.border + '"' +
        (x.numFmt ? ' applyNumberFormat="1"' : '') + ' applyFont="1"' + (x.fill ? ' applyFill="1"' : '') + (x.border ? ' applyBorder="1"' : '') +
        ' applyAlignment="1">' +
        '<alignment' + (x.halign ? ' horizontal="' + x.halign + '"' : '') + (x.valign ? ' vertical="' + x.valign + '"' : '') + (x.wrap ? ' wrapText="1"' : '') + '/>' +
        '</xf>';
    }).join('');
    parts.push(['xl/styles.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (numFmts.length ? '<numFmts count="' + numFmts.length + '">' + numFmts.map(function (f) { return '<numFmt numFmtId="' + f.id + '" formatCode="' + xesc(f.code) + '"/>'; }).join('') + '</numFmts>' : '') +
      '<fonts count="' + fonts.length + '">' + fontsXml + '</fonts>' +
      '<fills count="' + fills.length + '">' + fillsXml + '</fills>' +
      '<borders count="' + borders.length + '">' + bordersXml + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + xfs.length + '">' + cellXfsXml + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>']);

    /* worksheets */
    this.sheets.forEach(function (s, i) {
      parts.push(wb._sheetXml(s, i));
    });

    return parts;
  };

  BiseWorkbook.prototype._sheetXml = function (s) {
    var rowsXml = [];
    var maxCol = 0;
    s.rows.forEach(function (cells, rIdx) {
      var rowCells = [];
      (cells || []).forEach(function (cell, cIdx) {
        if (!cell) return;
        var ref = colName(cIdx + 1) + (rIdx + 1);
        maxCol = Math.max(maxCol, cIdx + 1);
        var styleAttr = cell.s ? ' s="' + cell.s + '"' : '';
        if (cell.t === 'n') {
          rowCells.push('<c r="' + ref + '"' + styleAttr + '><v>' + cell.v + '</v></c>');
        } else {
          rowCells.push('<c r="' + ref + '" t="inlineStr"' + styleAttr + '><is><t xml:space="preserve">' + xesc(cell.v) + '</t></is></c>');
        }
      });
      if (rowCells.length) {
        var ht = s.rowHeights && s.rowHeights[rIdx + 1];
        rowsXml.push('<row r="' + (rIdx + 1) + '"' + (ht ? ' ht="' + ht + '" customHeight="1"' : '') + '>' + rowCells.join('') + '</row>');
      }
    });
    var colsXml = '';
    if (s.cols && s.cols.length) {
      colsXml = '<cols>' + s.cols.map(function (c, i) {
        if (!c || !c.w) return '';
        return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + c.w + '" customWidth="1"/>';
      }).join('') + '</cols>';
    }
    var mergeXml = s.merges && s.merges.length
      ? '<mergeCells count="' + s.merges.length + '">' + s.merges.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join('') + '</mergeCells>'
      : '';
    var freezeXml = '';
    if (s.freeze) {
      freezeXml = '<sheetViews><sheetView workbookViewId="0"><pane ySplit="' + (parseInt(s.freeze, 10) - 1) + '" topLeftCell="' + s.freeze + '" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="' + s.freeze + '" sqref="' + s.freeze + '"/></sheetView></sheetViews>';
    } else {
      freezeXml = '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
    }
    return ['xl/worksheets/sheet' + (this.sheets.indexOf(s) + 1) + '.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      freezeXml +
      '<sheetPr><outlinePr summaryBelow="1" summaryRight="1"/></sheetPr>' +
      '<dimension ref="A1:' + colName(Math.max(1, maxCol)) + Math.max(1, s.rows.length) + '"/>' +
      colsXml +
      '<sheetData>' + rowsXml.join('') + '</sheetData>' +
      mergeXml +
      '</worksheet>'];
  };

  /* Build → Uint8Array */
  BiseWorkbook.prototype.build = function () {
    var zip = new ZipWriter();
    this.buildXmlParts().forEach(function (p) { zip.add(p[0], p[1]); });
    return zip.build();
  };

  /* Browser helper */
  BiseWorkbook.prototype.blob = function () {
    return new Blob([this.build()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  };

  /* ═══ REPORT CARD EXCEL (GHS generateExcel.ts port) ═══════════════════
     Two sheets:
       1. "Summary" — banner, key statistics, top scorer, subject pass rates
       2. "Results" — landscape-ready, frozen header, one column per subject
                      (+ separate Practical column when any student has one),
                      totals, %, PASS/FAIL status; failed papers "45 (F)" red.
     ARGB palette mirrors the PDF theme. */
  var C = {
    greenDeep: 'FF0E4632', green: 'FF166548', gold: 'FFA87A0A', goldLine: 'FFD4AF37',
    goldSoft: 'FFFDF7E3', ink: 'FF111827', text: 'FF1E293B', muted: 'FF6B7280',
    border: 'FFE5E9E7', head: 'FFF1F5F2', stripe: 'FFFAFBFA',
    pass: 'FF15803D', passSoft: 'FFE8F7ED', fail: 'FFB91C1C', failSoft: 'FFFDEDED',
    white: 'FFFFFFFF', track: 'FFE9EDEB'
  };

  function generateReportCardXlsx(stats) {
    var wb = new BiseWorkbook();
    var xf = wb._xf.bind(wb);

    /* style ids */
    var sTitle = xf({ bold: true, size: 16, color: C.greenDeep });
    var sSub = xf({ size: 10, color: C.muted });
    var sH2 = xf({ bold: true, size: 11, color: C.greenDeep });
    var sHead = xf({ bold: true, size: 10, color: C.greenDeep, fill: C.head, border: true, halign: 'center', valign: 'center' });
    var sCell = xf({ size: 10, border: true, valign: 'center' });
    var sCellC = xf({ size: 10, border: true, halign: 'center', valign: 'center' });
    var sCellB = xf({ bold: true, size: 10, border: true, valign: 'center' });
    var sNum = xf({ size: 10, border: true, halign: 'center', valign: 'center', numFmt: '0.0' });
    var sPass = xf({ bold: true, size: 10, color: C.pass, fill: C.passSoft, border: true, halign: 'center' });
    var sFail = xf({ bold: true, size: 10, color: C.fail, fill: C.failSoft, border: true, halign: 'center' });
    var sGold = xf({ bold: true, size: 10, color: C.gold, fill: C.goldSoft, border: true });
    var sKpiL = xf({ bold: true, size: 9, color: C.muted });
    var sKpiV = xf({ bold: true, size: 13, color: C.ink });

    var classLbl = stats.className === '1st Year' || stats.className === '2nd Year' ? stats.className : 'Class ' + stats.className;
    var maxMarks = stats.className === '10th' || stats.className === '2nd Year' ? 1200 : 600;
    var school = stats.schoolName || 'BISE Peshawar Online Results System';
    var examLine = classLbl + ' \u00B7 ' + stats.examType + ' \u00B7 ' + stats.year;

    /* ── Sheet 1: Summary ── */
    var sum = { name: 'Summary', cols: [{ w: 3 }, { w: 22 }, { w: 14 }, { w: 14 }, { w: 12 }, { w: 22 }, { w: 3 }], rows: [], merges: [], freeze: null, rowHeights: {} };
    var pad = function (cells) { sum.rows.push([null].concat(cells, [null])); };
    pad([]);
    pad([{ v: school, t: 's', s: sTitle }]); sum.merges.push('B2:F2'); sum.rowHeights[2] = 24;
    pad([{ v: examLine + ' \u00B7 Result Gazette', t: 's', s: sSub }]); sum.merges.push('B3:F3');
    pad([]);
    pad([{ v: 'KEY STATISTICS', t: 's', s: sH2 }]); sum.merges.push('B5:F5');
    pad([
      { v: 'Total Students', t: 's', s: sKpiL }, { v: stats.totalStudents, t: 'n', s: sKpiV },
      null,
      { v: 'Average Marks', t: 's', s: sKpiL }, { v: Math.round(stats.averageMarks || 0), t: 'n', s: sKpiV }
    ]);
    pad([
      { v: 'Passed', t: 's', s: sKpiL }, { v: stats.passCount, t: 'n', s: sKpiV },
      null,
      { v: 'Highest Marks', t: 's', s: sKpiL }, { v: stats.highest || 0, t: 'n', s: sKpiV }
    ]);
    pad([
      { v: 'Failed', t: 's', s: sKpiL }, { v: stats.failCount, t: 'n', s: sKpiV },
      null,
      { v: 'Lowest Marks', t: 's', s: sKpiL }, { v: stats.lowest || 0, t: 'n', s: sKpiV }
    ]);
    pad([
      { v: 'Pass %', t: 's', s: sKpiL }, { v: stats.passPercentage + '%', t: 's', s: sKpiV },
      null,
      { v: 'Out Of', t: 's', s: sKpiL }, { v: maxMarks, t: 'n', s: sKpiV }
    ]);
    pad([]);
    if (stats.topScorer && stats.topScorer.name) {
      pad([{ v: 'TOP SCORER', t: 's', s: sH2 }]); sum.merges.push('B11:F11');
      pad([
        { v: stats.topScorer.name, t: 's', s: sGold }, null,
        { v: 'Roll ' + stats.topScorer.roll, t: 's', s: sCell }, null,
        { v: stats.topScorer.totalMarks + ' / ' + maxMarks, t: 's', s: sGold }
      ]);
      pad([]);
    }
    if (stats.subjectPassRates && stats.subjectPassRates.length) {
      var r0 = sum.rows.length + 1;
      pad([{ v: 'SUBJECT-WISE PASS RATE', t: 's', s: sH2 }]); sum.merges.push('B' + r0 + ':F' + r0);
      pad([
        { v: 'Subject', t: 's', s: sHead }, null,
        { v: 'Passed', t: 's', s: sHead }, { v: 'Failed', t: 's', s: sHead }, { v: 'Pass %', t: 's', s: sHead }
      ]);
      sum.merges.push('B' + (r0 + 1) + ':C' + (r0 + 1));
      stats.subjectPassRates.forEach(function (s, i) {
        var rowN = sum.rows.length + 1;
        pad([
          { v: s.name, t: 's', s: sCell }, null,
          { v: s.pass, t: 'n', s: sCellC },
          { v: s.fail, t: 'n', s: sCellC },
          { v: s.rate, t: 'n', s: sNum }
        ]);
        sum.merges.push('B' + rowN + ':C' + rowN);
      });
    }
    wb.sheet(sum);

    /* ── Sheet 2: Results — one column per subject (+ Practical when present) ── */
    var res = { name: 'Results', cols: [], rows: [], merges: [], freeze: null, rowHeights: {} };
    /* Subject column order = first student's paper order (board order). */
    var anyPractical = false;
    (stats.results || []).forEach(function (r) {
      (r.subjects || []).forEach(function (s) { if (s.practical && s.practical !== '' && s.practical !== '\u2014') anyPractical = true; });
    });
    var subjectNames = [];
    (stats.results || []).forEach(function (r) {
      (r.subjects || []).forEach(function (s) {
        var sn = s.name || s.subject;
        if (sn && subjectNames.indexOf(sn) < 0) subjectNames.push(sn);
      });
    });

    /* Header row (row 1; freeze at row 2). */
    var header = [
      { v: 'Pos', t: 's', s: sHead },
      { v: 'Roll No', t: 's', s: sHead },
      { v: 'Name', t: 's', s: sHead },
      { v: 'Father Name', t: 's', s: sHead }
    ];
    var colTypes = [];
    subjectNames.forEach(function (nm) {
      header.push({ v: nm + ' (Theory)', t: 's', s: sHead }); colTypes.push('th-' + nm);
      if (anyPractical) { header.push({ v: nm + ' (Practical)', t: 's', s: sHead }); colTypes.push('pr-' + nm); }
    });
    header.push({ v: 'Total (of ' + maxMarks + ')', t: 's', s: sHead });
    header.push({ v: '%', t: 's', s: sHead });
    header.push({ v: 'Status', t: 's', s: sHead });
    res.rows.push(header);

    /* ranked rows (same competition ranking as the PDF). */
    var ranked = (typeof BisePDFRank === 'function') ? BisePDFRank(stats.results || []) : localRank(stats.results || []);
    ranked.forEach(function (r, i) {
      var row = [
        { v: r.found ? r.rankLabel : '\u2014', t: 's', s: sCellC },
        { v: r.roll, t: 's', s: sCell },
        { v: r.found ? (r.name || '') : (r.error ? 'Not found' : ''), t: 's', s: sCell },
        { v: r.found ? (r.fatherName || '') : '', t: 's', s: sCell }
      ];
      var byName = {};
      (r.subjects || []).forEach(function (s) { byName[s.name || s.subject] = s; });
      subjectNames.forEach(function (nm) {
        var s = byName[nm];
        if (!s) {
          row.push({ v: '\u2014', t: 's', s: sCellC });
          if (anyPractical) row.push({ v: '\u2014', t: 's', s: sCellC });
          return;
        }
        var th = s.theory != null ? String(s.theory) : '\u2014';
        var thFail = s.theory_fail === true || s.theoryFail === true;
        row.push(thFail
          ? { v: th + ' (F)', t: 's', s: sFail }
          : { v: th, t: 's', s: sCellC });
        if (anyPractical) {
          var pr = s.practical != null ? String(s.practical) : '\u2014';
          var prFail = s.practical_fail === true || s.practicalFail === true;
          row.push(prFail
            ? { v: pr + ' (F)', t: 's', s: sFail }
            : { v: pr, t: 's', s: sCellC });
        }
      });
      row.push(r.totalMarks != null ? { v: r.totalMarks, t: 'n', s: sCellB } : { v: '\u2014', t: 's', s: sCellC });
      row.push(r.percentage != null ? { v: Math.round(r.percentage * 10) / 10, t: 'n', s: sNum } : { v: '\u2014', t: 's', s: sCellC });
      if (!r.found) row.push({ v: 'N/A', t: 's', s: sCellC });
      else if (r.isFail) row.push({ v: 'FAIL (' + (r.failedSubjectCount || 0) + ')', t: 's', s: sFail });
      else row.push({ v: 'PASS', t: 's', s: sPass });
      res.rows.push(row);
    });

    /* column widths: fixed for the first four, sized to the longest WORD of
       each subject header so "Mathematics" never breaks. */
    res.cols = [{ w: 6 }, { w: 12 }, { w: 24 }, { w: 22 }];
    subjectNames.forEach(function (nm) {
      var longest = nm.split(/[\s-]+/).reduce(function (a, w) { return Math.max(a, w.length); }, 4);
      res.cols.push({ w: Math.min(18, Math.max(9, longest + 2)) });
      if (anyPractical) res.cols.push({ w: 9 });
    });
    res.cols.push({ w: 9 }, { w: 8 }, { w: 10 });
    res.freeze = 'A2';
    wb.sheet(res);

    return wb;
  }

  /* local competition ranking (mirror of the PDF engine's rankResults). */
  function localRank(results) {
    var scored = results.filter(function (r) { return r.found && r.totalMarks != null; });
    scored.sort(function (a, b) { return b.totalMarks - a.totalMarks; });
    var out = [];
    var lastMarks = null, lastRank = 0;
    scored.forEach(function (r, i) {
      var rank = (lastMarks !== null && r.totalMarks === lastMarks) ? lastRank : i + 1;
      lastMarks = r.totalMarks; lastRank = rank;
      out.push(Object.assign({}, r, { rank: rank, rankLabel: '#' + rank }));
    });
    results.forEach(function (r) { if (!r.found) out.push(Object.assign({}, r, { rank: 0, rankLabel: '\u2014' })); });
    return out;
  }

  return {
    BiseWorkbook: BiseWorkbook,
    ZipWriter: ZipWriter,
    generateReportCardXlsx: generateReportCardXlsx,
    localRank: localRank,
    colName: colName,
    crc32: crc32,
    utf8: utf8,
    ARGB: C
  };
});
