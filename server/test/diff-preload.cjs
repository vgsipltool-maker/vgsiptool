/* DIFFERENTIAL HARNESS (test-time only). Preload for the existing backend test suite:
     VGS_DIFF_DIR=<dir> NODE_OPTIONS="--require $PWD/server/test/diff-preload.cjs" node --test tests/*.test.js
   The tests keep running on the Google-Sheets mock exactly as before. In addition, EVERY API call a test makes (sandbox.apiCall) is also run on the
   Postgres engine (server/src/engine.js, embedded PostgreSQL 16), and the harness requires:
     1. the same response, and
     2. the same data afterwards (every table the call changed, compared as the rules would read it).
   Anything the test does outside the API (editing cells, calling backend functions directly) is copied into Postgres before the next call.
   Both engines get the same clock and the same id source, so their answers can be compared exactly. Differences are written to $VGS_DIFF_DIR/<pid>.json. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..', '..');
const helpers = require(path.join(root, 'tests', 'helpers.js'));
const dir = process.env.VGS_DIFF_DIR; if (!dir) return;
fs.mkdirSync(dir, { recursive: true });
const { createEngine } = require(path.join(root, 'server', 'src', 'engine.js'));
const schemaSql = require('../src/schema').schemaSql();

const report = { calls: 0, mirrored: 0, resyncs: 0, mismatches: {}, resync_errors: {}, skipped_worlds: 0 };
const note = (kind, action, detail, test) => { const k = kind + ' | ' + action; const m = report.mismatches[k] = report.mismatches[k] || { n: 0, sample: detail, test }; m.n++; };

/* ---- shared deterministic sources ---- */
const det = { seed: 0, n: 0, now: Date.now() };
det.reset = (seed) => { det.seed = seed; det.n = 0; };
det.uuid = () => { const h = crypto.createHash('sha1').update(det.seed + ':' + (det.n++)).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
let seedCounter = 0;

let engine = null, currentWorld = null;
function getEngine() {
  if (!engine) engine = createEngine({ db: { kind: 'pglite', schemaSql, mail: { sink: true } }, deterministic: true, enforceLock: true, noCache: process.env.VGS_NOCACHE === '1', clock: () => det.now, uuid: () => det.uuid() });
  return engine;
}

/* ---- comparison ---- */
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d/;
const tEq = (a, b) => { const x = Date.parse(a), y = Date.parse(b); return !isNaN(x) && !isNaN(y) && Math.abs(x - y) <= 3000; };
function deepDiff(a, b, p) {
  if (a === b) return null;
  if (typeof a === 'string' && typeof b === 'string' && ISO.test(a) && ISO.test(b) && tEq(a, b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (Array.isArray(a) !== Array.isArray(b)) return p + ': array vs object';
    const keys = new Set(Object.keys(a).concat(Object.keys(b)));
    for (const k of keys) { const d = deepDiff(a[k], b[k], p + '.' + k); if (d) return d; }
    return null;
  }
  return p + ': ' + JSON.stringify(a) + ' vs ' + JSON.stringify(b);
}
function cellEq(VGS, type, col, a, b) {
  if (VGS.NUMERIC_COLS[col]) return Number(a) === Number(b);
  a = a === null || a === undefined ? '' : String(a); b = b === null || b === undefined ? '' : String(b);
  if (type === 'date') return a.slice(0, 10) === b.slice(0, 10);
  if (type === 'timestamp with time zone') return a === b || (a !== '' && b !== '' && tEq(a, b)) || (a.slice(0, 19) === b.slice(0, 19));
  return a === b;
}
function rowsDiff(eng, name, mockRows, pgRows) {
  const meta = eng.meta[name.toLowerCase()];
  if (mockRows.length !== pgRows.length) return `${name}: ${mockRows.length} rows in the sheets engine vs ${pgRows.length} in Postgres`;
  const cols = eng.VGS.SCHEMA[name];
  for (let i = 0; i < mockRows.length; i++) for (const c of cols) {
    if (!cellEq(eng.VGS, meta[c], c, mockRows[i][c], pgRows[i][c])) return `${name} row ${i + 1} ${c}: ${JSON.stringify(mockRows[i][c])} vs ${JSON.stringify(pgRows[i][c])}`;
  }
  return null;
}

/* ---- keeping Postgres equal to the mock ---- */
const tableNames = () => Object.keys(getEngine().VGS.SCHEMA).filter((n) => getEngine().meta[n.toLowerCase()]);
const gridHash = (t, name) => { const sh = t.env.ss.getSheetByName(name); return sh ? crypto.createHash('md5').update(JSON.stringify(sh.grid)).digest('hex') : ''; };
const mockRows = (t, name) => t.gctx().repo.t(name).all();

function resync(w, names, why) {
  const eng = getEngine(); report.resyncs++;
  const ctx = eng.ctx(); ctx.repo.hooks.after = null;
  try {
    ctx.lock.run(() => {
      eng.db.call('tq', ['set local session_replication_role = replica', []]);     // load as-is: no triggers, no foreign-key checks
      eng.db.call('tq', ['update table_versions set v = v + 1', []]);              // triggers are off, so tell the table cache that everything changed
      names.forEach((n) => {
        eng.db.call('tq', ['delete from ' + n.toLowerCase(), []]);
        const rows = mockRows(w.t, n); if (rows.length) ctx.repo.t(n).insert(rows);
      });
    });
  } catch (e) { const k = 'resync ' + e.message.slice(0, 110); report.resync_errors[k] = (report.resync_errors[k] || 0) + 1; }
}
function syncKv(w, ctx) {
  const mock = w.t.env.state.cache, seen = new Set();
  mock.forEach((v, k) => { seen.add(k); if (w.kv[k] !== v) { ctx.kv.put(k, v, 21600); w.kv[k] = v; } });
  Object.keys(w.kv).forEach((k) => { if (!seen.has(k)) { ctx.kv.del(k); delete w.kv[k]; } });
}

function wrapWorld(t, label) {
  const w = { t, hashes: {}, kv: {}, label, mails: 0 };
  const orig = t.sandbox.apiCall;
  t.sandbox.apiCall = function (json) {
    report.calls++; const T0 = Date.now(); const slow = (what) => { const d = Date.now() - T0; if (d > 1500) process.stderr.write('SLOW ' + d + 'ms ' + what + ' ' + (JSON.parse(json).action || '') + '\n'); };
    let req; try { req = JSON.parse(json); } catch (e) { return orig(json); }
    const eng = getEngine(), state = t.env.state, names = tableNames();
    try {
      /* 1. make Postgres equal to the mock again if the test changed anything outside the API (or this is a new world) */
      const stale = currentWorld !== w ? names : names.filter((n) => gridHash(t, n) !== w.hashes[n]);
      if (stale.length) { resync(w, stale, currentWorld !== w ? 'new world' : 'direct edit'); stale.forEach((n) => { w.hashes[n] = gridHash(t, n); }); }
      currentWorld = w;
      eng.options.dataKey = state.props.DATA_KEY || ''; eng.options.appUrl = state.webAppUrl || '';
      syncKv(w, eng.ctx());
      eng.db.call('mailMode', [!!state.mailFail]);
      const mailsBefore = (state.mails || []).length, pgMailsBefore = eng.db.call('mailSent').length;

      /* 2. run on the mock (the test's own engine) and on Postgres with the same clock and ids */
      const seed = ++seedCounter, hadFixed = !!state.fixedNow; det.now = hadFixed ? state.fixedNow.getTime() : Date.now();
      const realUuid = t.sandbox.Utilities.getUuid; t.sandbox.Utilities.getUuid = () => det.uuid();
      if (!hadFixed) state.fixedNow = new Date(det.now);
      const before = {}; names.forEach((n) => { before[n] = gridHash(t, n); });
      det.reset(seed); let out1;
      try { out1 = orig(json); } finally { t.sandbox.Utilities.getUuid = realUuid; if (!hadFixed) state.fixedNow = null; }
      det.reset(seed); eng.touched.clear();
      let dbg = ''; if (process.env.VGS_DEBUG && req.action === 'rm.inwards.create') { const h = eng.shared.rows['RM_Stock_Ledger']; dbg = 'BEFORE pg handle: shared ledger label ' + (h && h.v) + ' rows ' + (h && h.rows.length) + ' | db version ' + JSON.stringify(eng.db.q('select v::int v from table_versions where "name"=\'rm_stock_ledger\'', [])) + ' db rows ' + eng.db.q('select count(*)::int c from rm_stock_ledger', [])[0].c + ' | world resynced this call: ' + (typeof stale !== 'undefined' && stale.length); }
      const r2 = eng.handle(req), r1 = JSON.parse(out1); report.mirrored++; if (dbg) process.stderr.write(dbg + '\n');

      /* 3. same answer? */
      const d = deepDiff(r1, JSON.parse(JSON.stringify(r2)), 'response');
      if (d) note(r1.ok === r2.ok ? 'response differs' : (r1.ok ? 'sheets ok, postgres error' : 'sheets error, postgres ok'), req.action, d + (r2.ok ? '' : ' [pg error: ' + r2.error.code + ' ' + String(r2.error.message).slice(0, 80) + ']'), label);

      /* 4. same data? (only the tables either side changed) */
      const after = {}; names.forEach((n) => { after[n] = gridHash(t, n); });
      const changed = names.filter((n) => after[n] !== before[n] || eng.touched.has(n));
      let allSame = true;
      for (const n of changed) {
        const dd = rowsDiff(eng, n, mockRows(t, n), eng.ctx().repo.t(n).all());
        if (dd) { allSame = false; let extra = ''; if (process.env.VGS_DEBUG) { const tl = n.toLowerCase(); extra = ' | direct count ' + eng.db.q('select count(*)::int c from ' + tl, [])[0].c + ', table_versions ' + JSON.stringify(eng.db.q('select v::int v from table_versions where "name" = $1', [tl])) + ', handler touched: ' + [...eng.touched].join(','); } if (process.env.VGS_DEBUG && n === 'RM_Stock_Ledger') { const m = mockRows(t, n).map((x) => x.movement_key + '/' + x.doc_id), p = eng.ctx().repo.t(n).all().map((x) => x.movement_key + '/' + x.doc_id); extra += ' | MOCK keys ' + JSON.stringify(m) + ' | PG keys ' + JSON.stringify(p) + ' | payload ' + JSON.stringify(req.payload).slice(0, 300); } if (r1.ok && r2.ok) note('data differs', req.action, dd + extra, label); }
      }
      if (allSame) names.forEach((n) => { w.hashes[n] = after[n]; });
      else { changed.forEach((n) => { delete w.hashes[n]; }); }   // force a copy from the mock before the next call
      /* 5. same e-mails? */
      const newMock = (state.mails || []).slice(mailsBefore), newPg = eng.db.call('mailSent').slice(pgMailsBefore);
      if (newMock.length !== newPg.length) note('mail count differs', req.action, newMock.length + ' vs ' + newPg.length, label);
      else newMock.forEach((m, i) => { if (m.to !== newPg[i].to || m.subject !== newPg[i].subject || m.body !== newPg[i].body) note('mail differs', req.action, 'message ' + i, label); });
      slow('done'); return out1;
    } catch (e) {
      note('harness error', req.action, String(e && e.stack || e).slice(0, 300), label);
      return orig(json);
    }
  };
  return w;
}

const origBoot = helpers.boot;
helpers.boot = function (opts) {
  const t = origBoot.apply(this, arguments);
  if ((opts && opts.multi) || process.env.VGS_MULTI === '1') { report.skipped_worlds++; return t; }   // seven-spreadsheet mode is Google-only
  wrapWorld(t, (new Error().stack.split('\n').find((l) => /tests\/[\w.-]+\.test\.js/.test(l)) || '').replace(/.*tests\//, '').replace(/\).*/, ''));
  return t;
};

process.on('exit', () => {
  try { fs.writeFileSync(path.join(dir, process.pid + '.json'), JSON.stringify(report)); } catch (e) { /* never break a test run */ }
});
