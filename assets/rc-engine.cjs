// ═══════════════════════════════════════════════════════════════════════════
//  BISE Peshawar Online Results System — rc-engine.cjs
//  Report Card engine: normalize board results → statistics → ranking →
//  parallel swarm fetching (roll list OR From/To range). Pure ES2020,
//  zero dependencies. Ported 1:1 from the GHS Babi Khel Report Card:
//    • normalize.ts   — parseMark / normalizeResult / computeStats
//    • classMaxMarks  — CLASS_MAX_MARKS fixed board totals
//    • bulkFetch.ts   — pool() concurrency engine (v6: no board rate limit,
//                       concurrency 8, gentle second sweep)
//  plus the NEW Range feature: From→To rolls expanded, swarm-fetched with a
//  live progress callback, all served through the shared device cache.
//  Shared between the browser (inline) and Node tests.
// ═══════════════════════════════════════════════════════════════════════════
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root = typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : root;
    root.BiseRC = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : undefined, function () {
  'use strict';

  /* ── fixed board maximums (GHS classMaxMarks.ts, deliberately fixed) ── */
  var CLASS_MAX_MARKS = { '9th': 600, '10th': 1200, '1st Year': 600, '2nd Year': 1200 };
  function classMax(cn) { return CLASS_MAX_MARKS[cn] || null; }
  function classLabel(cn) {
    return (cn === '1st Year' || cn === '2nd Year') ? cn : 'Class ' + cn;
  }
  function combinedPairFor(cn) {
    return (cn === '1st Year' || cn === '2nd Year') ? ['1st Year', '2nd Year'] : ['9th', '10th'];
  }

  /* ── parse a single theory/practical mark cell (GHS parseMark) ───────── */
  function parseMark(v) {
    var s = String(v == null ? '' : v).trim();
    if (s === '') return null;
    if (/^ab(sent)?$/i.test(s)) return 0;
    if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    return null;
  }

  /* ── normalize one board result (GHS normalize.ts) ───────────────────── */
  /**
   * raw: the proxy's found result { roll_no, name, father_name, marks, grade,
   * remarks, collect_dmc_from, subjects[] } OR a failure { message/error }.
   */
  function normalizeResult(roll, raw, className) {
    /* Accept BOTH shapes: the raw proxy payload ({found:true, ...}) and the
       parsed result object fetchBiseResult returns after its defensive pass
       (which drops the `found` flag but keeps roll_no + subjects). */
    var isFound = raw && (raw.found === true || (raw.roll_no && Array.isArray(raw.subjects)));
    if (!isFound) {
      var msg = raw && (raw.message || raw.error) || 'No result found for this roll number.';
      return {
        roll: String(roll), found: false,
        name: '', fatherName: '', rawMarks: '', grade: '', remarks: '',
        subjects: [], totalMarks: null, percentage: null, isFail: false,
        failedSubjectCount: 0, failedPapers: [],
        notFound: /no result found|not found|record/i.test(msg),
        error: msg
      };
    }
    var max = classMax(className);
    var subjects = (raw.subjects || []).map(function (s) {
      var theory = parseMark(s.theory);
      var practical = parseMark(s.practical);
      return {
        name: s.subject || '',
        theory: theory, practical: practical,
        theoryFail: s.theory_fail === true,
        practicalFail: s.practical_fail === true,
        isFail: s.theory_fail === true || s.practical_fail === true
      };
    });
    var failedPapers = subjects.filter(function (s) { return s.isFail; })
      .map(function (s) { return { name: s.name, theory: s.theory, practical: s.practical }; });
    var failedSubjectCount = failedPapers.length;

    /* Board total when it is a real non-zero number, else SUMMED from
       theory+practical of every paper (failed students often have a blank
       total on the board's marksheet). */
    var boardTotal = parseMark(raw.marks);
    var summed = subjects.reduce(function (a, s) {
      return a + (s.theory || 0) + (s.practical || 0);
    }, 0);
    var total = (boardTotal && boardTotal > 0) ? boardTotal : summed;
    var pct = (max && total != null) ? Math.round((total / max) * 1000) / 10 : null;

    return {
      roll: String(roll), found: true,
      name: raw.name || '', fatherName: raw.father_name || '',
      rawMarks: raw.marks || '', grade: raw.grade || '', remarks: raw.remarks || '',
      collectDmcFrom: raw.collect_dmc_from || '',
      subjects: subjects, totalMarks: total, percentage: pct,
      isFail: failedSubjectCount > 0,
      failedSubjectCount: failedSubjectCount, failedPapers: failedPapers,
      error: null
    };
  }

  /* ── aggregate statistics (GHS computeStats, exact formulas) ─────────── */
  function computeStats(results) {
    var totalStudents = results.length;
    var foundRows = results.filter(function (r) { return r.found; });
    var notFoundCount = results.filter(function (r) { return !r.found && r.notFound; }).length;
    var errorCount = results.filter(function (r) { return !r.found && !r.notFound; }).length;
    var passCount = foundRows.filter(function (r) { return !r.isFail; }).length;
    var failCount = foundRows.length - passCount;
    var passPercentage = foundRows.length ? Math.round((passCount / foundRows.length) * 100) : 0;
    /* average across ALL found rows — excluding failed students would
       silently inflate the class average. */
    var averageMarks = foundRows.length
      ? Math.round(foundRows.reduce(function (a, r) { return a + (r.totalMarks || 0); }, 0) / foundRows.length)
      : 0;
    var totals = foundRows.map(function (r) { return r.totalMarks || 0; });
    var highest = totals.length ? Math.max.apply(null, totals) : 0;
    var lowest = totals.length ? Math.min.apply(null, totals) : 0;
    var topRow = foundRows.slice().sort(function (a, b) { return (b.totalMarks || 0) - (a.totalMarks || 0); })[0] || null;
    var topScorer = topRow ? { name: topRow.name, roll: topRow.roll, totalMarks: topRow.totalMarks } : null;

    /* subject pass rates (board subject codes). */
    var agg = {};
    foundRows.forEach(function (r) {
      r.subjects.forEach(function (s) {
        var k = s.name;
        if (!agg[k]) agg[k] = { name: k, pass: 0, fail: 0 };
        if (s.isFail) agg[k].fail++; else agg[k].pass++;
      });
    });
    var subjectPassRates = Object.keys(agg).map(function (k) {
      var s = agg[k];
      s.rate = (s.pass + s.fail) ? Math.round((s.pass / (s.pass + s.fail)) * 100) : 0;
      return s;
    });

    return {
      totalStudents: totalStudents, foundCount: foundRows.length,
      notFoundCount: notFoundCount, errorCount: errorCount,
      passCount: passCount, failCount: failCount, passPercentage: passPercentage,
      averageMarks: averageMarks, highest: highest, lowest: lowest,
      topScorer: topScorer, subjectPassRates: subjectPassRates, results: results
    };
  }

  /* ── competition ranking (ties share a position) ────────────────────── */
  function rankResults(results) {
    var scored = results.filter(function (r) { return r.found && r.totalMarks != null; });
    scored.sort(function (a, b) { return b.totalMarks - a.totalMarks; });
    var out = [];
    var lastMarks = null, lastRank = 0;
    scored.forEach(function (r, i) {
      var rank = (lastMarks !== null && r.totalMarks === lastMarks) ? lastRank : i + 1;
      lastMarks = r.totalMarks; lastRank = rank;
      out.push(Object.assign({}, r, { rank: rank, rankLabel: '#' + rank }));
    });
    results.forEach(function (r) {
      if (!r.found) out.push(Object.assign({}, r, { rank: 0, rankLabel: '\u2014' }));
    });
    return out;
  }

  /* ── range expansion (the NEW feature) ─────────────────────────────────
     From 356658 To 356800 → every integer roll in between. Guards:
       • 4–10 digit numeric rolls (board format)
       • range span cap (default 500) so a typo'd 1–999999 never fires a
         million requests
       • From ≤ To (swap silently — friendlier than an error) */
  function expandRange(from, to, cap) {
    var a = String(from || '').trim(), b = String(to || '').trim();
    if (!/^\d{4,10}$/.test(a) || !/^\d{4,10}$/.test(b)) return { error: 'Both From and To must be 4\u201310 digit roll numbers.' };
    var na = parseInt(a, 10), nb = parseInt(b, 10);
    if (na > nb) { var t = na; na = nb; nb = t; }
    var span = nb - na + 1;
    var maxSpan = cap || 500;
    if (span > maxSpan) return { error: 'That range is ' + span + ' rolls (max ' + maxSpan + '). Split it into smaller ranges.' };
    var rolls = [];
    for (var i = na; i <= nb; i++) rolls.push(String(i));
    return { rolls: rolls, span: span };
  }

  /* ── generic concurrency pool (GHS bulkFetch pool) ──────────────────── */
  /**
   * pool(items, worker, concurrency) → Promise<results in input order>.
   * worker(item, index) → Promise<any>. Never rejects; a worker error
   * becomes undefined at that position (callers pre-catch).
   */
  function pool(items, worker, concurrency) {
    return new Promise(function (resolve) {
      var results = new Array(items.length);
      var next = 0, active = 0, done = 0;
      var total = items.length;
      if (!total) { resolve([]); return; }
      var launch = function () {
        while (active < concurrency && next < total) {
          (function (idx) {
            active++;
            Promise.resolve().then(function () { return worker(items[idx], idx); })
              .catch(function () { return undefined; })
              .then(function (r) {
                results[idx] = r;
                active--; done++;
                if (done === total) resolve(results);
                else launch();
              });
          })(next++);
        }
      };
      launch();
    });
  }

  /* ── swarm fetch (list OR range) ────────────────────────────────────────
     fetchOne(roll) → Promise<normalized result>  — supplied by the caller
     (browser: proxy + device cache; tests: fixtures) so the engine stays
     environment-agnostic. onProgress(done, total, currentRoll). */
  function swarmFetch(rolls, opts) {
    var o = opts || {};
    var fetchOne = o.fetchOne;
    var concurrency = o.concurrency || 8;
    var onProgress = o.onProgress || function () {};
    if (typeof fetchOne !== 'function') return Promise.reject(new Error('fetchOne required'));
    var done = 0;
    return pool(rolls, function (roll) {
      return Promise.resolve().then(function () { return fetchOne(roll); })
        .catch(function () { return null; })
        .then(function (r) {
          done++;
          onProgress(done, rolls.length, roll);
          return r;
        });
    }, concurrency);
  }

  return {
    CLASS_MAX_MARKS: CLASS_MAX_MARKS,
    classMax: classMax,
    classLabel: classLabel,
    combinedPairFor: combinedPairFor,
    parseMark: parseMark,
    normalizeResult: normalizeResult,
    computeStats: computeStats,
    rankResults: rankResults,
    expandRange: expandRange,
    pool: pool,
    swarmFetch: swarmFetch
  };
});
