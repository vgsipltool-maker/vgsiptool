'use strict';
/* The engine: loads the business rules (backend/*.gs, UNCHANGED) into a sandbox and gives them the same services Apps Script used to provide:
   repo (Postgres), lock (one transaction + one advisory lock), kv (sessions, lock-out counters), crypto, files, mail, clock, ids.
   VGS.handle(ctx, request) is the same function google.script.run reached; here it is called per HTTP request. */
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { SyncDb } = require('./db-sync');
const { makePgRepo, readMeta } = require('./pg-repo');

const BACKEND = path.join(__dirname, '..', '..', 'backend');
/* Everything except the Google-Sheets-only files: SheetsRepo (replaced by pg-repo), the seven-spreadsheet router and set-up, and the cross-spreadsheet
   journal (a Postgres transaction replaces it). Code.gs and Setup.gs are only function definitions; they are loaded because the rules call
   helpers defined there (VGS.bootstrapAdmin, VGS.PBKDF_ITERATIONS) and never run any Google service. */
const FILES = ['Core.gs', 'RMCore.gs', 'Service.gs', 'Access.gs', 'ServiceSales.gs', 'RMService.gs', 'RMMaster.gs', 'RMInward.gs', 'RMIssue.gs', 'RMIssues.gs', 'RMStock.gs', 'RMStockReport.gs', 'RMReconcile.gs', 'RMConsumption.gs',
  'ProdResin.gs', 'ProdCutting.gs', 'ProdPacking.gs', 'ProdPackingOps.gs', 'ProdDispatch.gs', 'ProdFinishedGoods.gs', 'ProdFGStock.gs', 'ProdPlanning.gs', 'ProdPlanFlow.gs', 'ProdDashboard.gs', 'ProdCommand.gs', 'HomeMonth.gs', 'Code.gs', 'Setup.gs'];

const sha256hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const TZ_OFFSET_MIN = 330;   // Asia/Kolkata, no daylight saving

/** 'yyyy-MM-ddTHH:mm:ss+05:30' for the given instant, in IST. */
function istStamp(ms) {
  const d = new Date(ms + TZ_OFFSET_MIN * 60000), p = (n) => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + 'T' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()) + '+05:30';
}

/**
 * options: { db: SyncDb | driver config, dataKey, appUrl, enforceLock (default true), clock: () => ms, uuid: () => string, files (list) }
 * Returns { VGS, db, handle(json|object), ctx(), close() }.
 */
function createEngine(options) {
  options = options || {};
  const db = options.db instanceof SyncDb ? options.db : new SyncDb(options.db);
  const sandbox = vm.createContext({ console });
  (options.files || FILES).forEach((f) => vm.runInContext(fs.readFileSync(path.join(BACKEND, f), 'utf8'), sandbox, { filename: f }));
  const VGS = vm.runInContext('VGS', sandbox);
  const meta = readMeta(db);
  const clock = options.clock || (() => Date.now()), newUuid = options.uuid || (() => crypto.randomUUID());
  const shared = { rows: {} };   // table contents remembered across requests (validated by table_versions, see pg-repo.js)
  const touched = new Set();   // tables written by the last request (used by the test harness)

  /** A fresh context per request (own cache, own lock depth), like VGS.gasContext() was. */
  function ctx() {
    let depth = 0; const c = {};
    const read = (sql, params) => (depth > 0 ? db.call('tq', [sql, params]) : db.call('q', [sql, params]));
    const write = (sql, params) => (depth > 0 ? db.call('tq', [sql, params]) : db.call('q', [sql, params]));
    const repo = makePgRepo(VGS, meta, { shared: options.noCache ? null : shared, read, write, inLock: () => depth > 0, enforceLock: options.enforceLock !== false });
    const kvKey = (k) => (k.indexOf('sess:') === 0 ? 'sess:' + sha256hex(k.slice(5)) : k);   // session tokens are never stored, only their hash
    repo.hooks.after = (name) => { touched.add(name); };
    c.repo = repo;
    c.req = null;
    c.lock = {
      run(fn) {
        if (depth > 0) return fn();
        try { db.call('begin', [25000]); }
        catch (e) { if (e.vgsCode === 'BUSY') throw VGS.Err('BUSY', 'The system is busy saving another change. Please try again in a few seconds.'); throw e; }
        depth++; repo.invalidate();   // anything read before the lock may be stale
        try { const out = fn(); db.call('commit'); return out; }
        catch (e) { try { db.call('rollback'); } catch (x) { /* connection gone */ } repo.invalidate(); throw e; }   // all-or-nothing: a failed save leaves no trace
        finally { depth--; }
      }
    };
    c.kv = {
      get: (k) => db.call('kvGet', [kvKey(k)]),
      put: (k, v, ttl) => { db.call('kvPut', [kvKey(k), String(v), Math.min(ttl || 600, 21600)]); },
      del: (k) => { db.call('kvDel', [kvKey(k)]); }
    };
    c.now = () => istStamp(clock());
    c.uuid = () => newUuid();
    c.crypto = {
      /* Production: random bytes. options.deterministic (tests only) derives them from the injected uuid source, exactly like Code.gs did, so two engines can be compared. */
      salt: () => (options.deterministic ? newUuid().replace(/-/g, '') : crypto.randomBytes(16).toString('hex')),
      token: () => (options.deterministic ? newUuid().replace(/-/g, '') + newUuid().replace(/-/g, '') : crypto.randomBytes(32).toString('hex')),
      /* Same recipe as Code.gs: HMAC-SHA256 keyed by the salt, repeated VGS.PBKDF_ITERATIONS times. Existing password hashes stay valid. */
      hash: (pw, salt) => {
        const key = Buffer.from(String(salt), 'utf8'); let sig = crypto.createHmac('sha256', key).update(Buffer.from(String(pw), 'utf8')).digest();
        for (let i = 0; i < VGS.PBKDF_ITERATIONS; i++) sig = crypto.createHmac('sha256', key).update(sig).digest();
        return sig.toString('base64');
      },
      hmacBytes: (key, msg) => Array.from(crypto.createHmac('sha256', Buffer.from(String(key), 'utf8')).update(Buffer.from(String(msg), 'utf8')).digest()),
      dataKey: () => options.dataKey || ''
    };
    c.files = {
      save(name, mime, b64) {
        const id = options.deterministic ? 'F' + read('select count(*)::int as n from attachment_blobs', [])[0].n : 'F-' + newUuid().replace(/-/g, '');
        write('insert into attachment_blobs (file_id, name, mime, data) values ($1, $2, $3, decode($4, \'base64\'))', [id, name, mime, b64]);
        return { file_id: id };
      },
      load(id) {
        const r = read("select name, mime, encode(data, 'base64') as b64 from attachment_blobs where file_id = $1", [id]);
        if (!r.length) throw new Error('No such file');
        return { name: r[0].name, mime: r[0].mime, base64: String(r[0].b64).replace(/\s+/g, '') };
      }
    };
    c.mail = { send: (to, subject, body) => { db.call('mail', [{ to, subject, body }]); } };
    c.appUrl = () => options.appUrl || '';
    c.log = (e) => { console.error(e && e.stack || e); };
    return c;
  }

  /** Same contract as apiCall(): one request in, one { ok, data | error } out. Accepts a JSON string or an object. */
  function handle(request) {
    let res;
    try { res = VGS.handle(ctx(), typeof request === 'string' ? JSON.parse(request) : request); }
    catch (e) {
      const known = e && e.code;
      if (!known) console.error(e && e.stack || e);
      res = { ok: false, error: { code: known || 'INTERNAL', message: known ? e.message : 'Unexpected server error.', details: known ? (e.details || null) : null } };
    }
    return res;
  }

  return { VGS, db, ctx, handle, istStamp, touched, shared, options, meta, close: () => db.close() };
}

module.exports = { createEngine, FILES, istStamp };
