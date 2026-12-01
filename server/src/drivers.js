'use strict';
/* Database drivers. They run inside the DB helper thread (db-worker.js) and are async; the rules thread talks to them through the synchronous bridge
   (db-sync.js). Two implementations of one small interface:
     pg      real Postgres / Supabase (node-postgres pool)
     pglite  PostgreSQL 16 in WebAssembly, in-process: for tests and local trials, no server needed
   Interface: init() q(sql, params) begin(lockKey, lockMs) tq(sql, params) commit() rollback() exec(sql) kvGet/kvPut/kvDel blobs are ordinary queries. */

const crypto = require('crypto');

const LOCK_KEY = 8118321;   // one advisory lock serialises every write transaction (the old script-wide lock)

function busyError() { const e = new Error('The system is busy saving another change. Please try again in a few seconds.'); e.vgsCode = 'BUSY'; return e; }

/* ------------------------------------------------------------------ real Postgres / Supabase */
async function makePg(cfg) {
  const { Pool, types } = require('pg');
  types.setTypeParser(20, (v) => v);      // bigint as text: never silently rounded
  types.setTypeParser(1700, (v) => v);    // numeric as text: exact
  const local = /(localhost|127\.0\.0\.1)/.test(cfg.url || '');
  const ssl = cfg.ssl === false || (cfg.ssl === undefined && local) ? false : { rejectUnauthorized: false };   // Supabase requires TLS
  const pool = new Pool({ connectionString: cfg.url, ssl, max: cfg.max || 4, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 });
  pool.on('error', () => { /* an idle client dropped: the pool replaces it */ });
  let tx = null;
  const d = {
    async init() { await pool.query('select 1'); },
    async q(sql, params) { const r = await pool.query(sql, params); return r.rows; },
    async begin(lockMs) {
      tx = await pool.connect();
      try {   // ONE round trip: begin, wait at most lockMs for the write lock, take it, stop timing
        await tx.query(`begin; set local lock_timeout = '${Math.max(1000, lockMs | 0)}ms'; select pg_advisory_xact_lock(${LOCK_KEY}); set local lock_timeout = 0`);
      } catch (e) { const c = tx; tx = null; try { await c.query('rollback'); } catch (x) { /* ignore */ } c.release(true); if (e.code === '55P03') throw busyError(); throw e; }
    },
    async tq(sql, params) { const r = await tx.query(sql, params); return r.rows; },
    async commit() { const c = tx; tx = null; try { await c.query('commit'); } finally { c.release(); } },
    async rollback() { const c = tx; if (!c) return; tx = null; try { await c.query('rollback'); } catch (e) { /* the connection may be gone */ } c.release(); },
    async exec(sql) { await pool.query(sql); },
    async kvGet(k) { const r = await (cfg.kvViaTx && tx ? tx : pool).query('select "value" from kv_store where "key" = $1 and (expires_at is null or expires_at > now())', [k]); return r.rows.length ? r.rows[0].value : null; },
    async kvPut(k, v, ttl) { await (cfg.kvViaTx && tx ? tx : pool).query(`insert into kv_store ("key", "value", expires_at) values ($1, $2, now() + ($3 || ' seconds')::interval) on conflict ("key") do update set "value" = excluded."value", expires_at = excluded.expires_at`, [k, String(v), String(ttl || 600)]); if (Math.random() < 0.02) await pool.query('delete from kv_store where expires_at < now()'); },
    async kvDel(k) { await (cfg.kvViaTx && tx ? tx : pool).query('delete from kv_store where "key" = $1', [k]); },
    async kvKeys(prefix) { const r = await pool.query('select "key" from kv_store where "key" like $1 and (expires_at is null or expires_at > now())', [String(prefix).replace(/[\\%_]/g, '\\$&') + '%']); return r.rows.map((x) => x.key); },   // kvViaTx: single-connection test servers only
    async close() { await pool.end(); }
  };
  return d;
}

/* ------------------------------------------------------------------ PGlite (tests, local trials) */
async function makePglite(cfg) {
  const { PGlite } = require('@electric-sql/pglite');
  const db = new PGlite(cfg.dataDir || undefined);
  let inTx = false; const kv = new Map();   // one connection only: the key/value store stays in memory so it behaves like autocommit
  const run = async (sql, params) => (await db.query(sql, params)).rows;
  const d = {
    async init() {
      await db.waitReady;
      if (cfg.schemaSql) { await db.exec("do $$ begin if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if; if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if; if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if; end $$;"); await db.exec(cfg.schemaSql); }
    },
    q: run,
    async begin() { await db.exec('begin'); inTx = true; },
    tq: run,
    async commit() { await db.exec('commit'); inTx = false; },
    async rollback() { if (inTx) { await db.exec('rollback'); inTx = false; } },
    async exec(sql) { await db.exec(sql); },
    async kvGet(k) { const e = kv.get(k); if (!e) return null; if (e.exp && e.exp < Date.now()) { kv.delete(k); return null; } return e.v; },
    async kvPut(k, v, ttl) { kv.set(k, { v: String(v), exp: Date.now() + (ttl || 600) * 1000 }); },
    async kvDel(k) { kv.delete(k); },
    async kvKeys(prefix) { const out = []; kv.forEach((e, k) => { if (k.indexOf(prefix) === 0 && !(e.exp && e.exp < Date.now())) out.push(k); }); return out; },
    async close() { await db.close(); }
  };
  return d;
}

/* ------------------------------------------------------------------ mail (SMTP) */
function makeMailer(cfg) {
  if (cfg.sink) { const mailer = { sent: [], fail: false, send: async (m) => { if (mailer.fail) throw new Error('Service invoked too many times'); mailer.sent.push(m); } }; return mailer; }   // tests: nothing is sent, messages are kept
  if (!cfg.smtpUrl) return { send: async () => { throw new Error('Email is not configured on this server (set SMTP_URL).'); } };
  const nodemailer = require('nodemailer'); const t = nodemailer.createTransport(cfg.smtpUrl);
  return { send: async (m) => { await t.sendMail({ from: cfg.from || 'VGS FLOW <no-reply@localhost>', to: m.to, subject: m.subject, text: m.body }); } };
}

async function makeDriver(cfg) {
  const d = cfg.kind === 'pglite' ? await makePglite(cfg) : await makePg(cfg);
  await d.init();
  d.mailer = makeMailer(cfg.mail || {});
  return d;
}

module.exports = { makeDriver, LOCK_KEY, busyError, sha256hex: (s) => crypto.createHash('sha256').update(String(s)).digest('hex') };
