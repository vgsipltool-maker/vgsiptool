'use strict';
/* Copies the whole VGS FLOW database from one Postgres/Supabase project to another (for example to move to a different region).
     node tools/copy-database.cjs             DRY RUN: reads the old database, checks the new one, changes nothing, prints per-table row counts
     node tools/copy-database.cjs --apply     copies everything in ONE transaction into the new database, then verifies it
   Old database = DATABASE_URL, new database = NEW_DATABASE_URL (both in server/.env or the environment).
   Before --apply: create the new project, run  DATABASE_URL=<new> node tools/setup.cjs  (schema only, NO --admin-* options), and STOP the app server.
   What is copied: every table of the app, row for row, with exactly the same values and the same insertion order (row_seq).
   What is not: sign-in sessions and lock-out counters (kv_store: everyone signs in again), table_versions (the new database keeps its own),
   schema_migrations and the Google Sheets mirror lease (transient). The old database is only READ. Nothing in it changes. */
require('../src/load-env');
const { Client } = require('pg');

const OLD = process.env.OLD_DATABASE_URL || process.env.DATABASE_URL, NEW = process.env.NEW_DATABASE_URL;
const APPLY = process.argv.includes('--apply');
const LOCK_KEY = 8118321;   // the app's write lock (src/drivers.js): while held, the app cannot save, so the copy is a consistent moment
const SKIP = new Set(['kv_store', 'table_versions', 'schema_migrations', 'sheet_mirror_lease']);
const BATCH = 500;

const fail = (m) => { console.error('Not done: ' + m); process.exit(1); };
if (!OLD || !NEW) fail('Set DATABASE_URL (old database) and NEW_DATABASE_URL (new database).');
const hostOf = (u) => { try { const x = new URL(u); return x.hostname + ':' + (x.port || '5432') + x.pathname + '|' + decodeURIComponent(x.username); } catch (e) { return u; } };
if (hostOf(OLD) === hostOf(NEW)) fail('The old and new database are the same one.');
if (/\[YOUR-DATABASE-PASSWORD\]|\[YOUR-PASSWORD\]/.test(OLD + NEW)) fail('A connection string still contains the [YOUR-DATABASE-PASSWORD] placeholder. Put the real password in.');
const mk = (u) => new Client({ connectionString: u, ssl: /(localhost|127\.0\.0\.1)/.test(u) ? false : { rejectUnauthorized: false }, connectionTimeoutMillis: 20000 });
const q = (s) => '"' + s.replace(/"/g, '""') + '"';

async function tables(c) {
  return (await c.query("select table_name::text t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1")).rows.map((r) => r.t);
}
async function columns(c, t) {
  return (await c.query("select column_name::text c from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position", [t])).rows.map((r) => r.c);
}
async function count(c, t) { return (await c.query(`select count(*)::int n from ${q(t)}`)).rows[0].n; }
/* a fingerprint of a table's content that does not depend on physical storage order */
async function digest(c, t) {
  return (await c.query(`select md5(coalesce(string_agg(x, '|' order by x), '')) d from (select row_to_json(t)::text x from ${q(t)} t) s`)).rows[0].d;
}

(async () => {
  const a = mk(OLD), b = mk(NEW);
  try { await a.connect(); } catch (e) { fail('cannot connect to the OLD database: ' + e.message); }
  try { await b.connect(); } catch (e) { fail('cannot connect to the NEW database: ' + e.message); }
  for (const c of [a, b]) await c.query("set time zone 'UTC'");

  const ta = (await tables(a)).filter((t) => !SKIP.has(t)), tb = new Set(await tables(b));
  const missing = ta.filter((t) => !tb.has(t));
  if (missing.length) fail('the NEW database has no table(s): ' + missing.join(', ') + '. Run  DATABASE_URL=<new> node tools/setup.cjs  first.');

  const plan = [];
  for (const t of ta) {
    const ca = await columns(a, t), cb = new Set(await columns(b, t));
    const lost = ca.filter((c) => !cb.has(c));
    if (lost.length) fail(`table ${t}: the NEW database lacks column(s) ${lost.join(', ')} (schemas differ; run setup.cjs on the new database).`);
    plan.push({ t, cols: ca, n: await count(a, t), existing: await count(b, t) });
  }
  const dirty = plan.filter((p) => p.existing > 0);
  if (dirty.length) fail('the NEW database is not empty (' + dirty.map((p) => p.t + ': ' + p.existing).join(', ') + '). It must be a fresh set-up with no administrator created.');

  const total = plan.reduce((s, p) => s + p.n, 0);
  console.log(`Old database: ${ta.length} tables, ${total} rows to copy. New database: schema present, empty. Skipped: ${[...SKIP].join(', ')}.`);
  plan.filter((p) => p.n).forEach((p) => console.log('  ' + p.t.padEnd(36) + String(p.n).padStart(7)));
  if (!APPLY) { console.log('\nDRY RUN: nothing was changed. Stop the app server, then run again with --apply.'); await a.end(); await b.end(); return; }

  /* 1. block the app's writes on the OLD database (reads still work), then read a single consistent snapshot */
  console.log('\nTaking the old database\'s write lock (up to 60 s)...');
  await a.query("set lock_timeout = '60s'");
  try { await a.query('select pg_advisory_lock($1)', [LOCK_KEY]); } catch (e) { fail('could not get the write lock on the old database (is a save stuck?): ' + e.message); }
  await a.query("set lock_timeout = 0; begin isolation level repeatable read read only");

  /* 2. write everything into the NEW database in one transaction */
  await b.query('begin');
  try {
    await b.query('set constraints all deferred');
    for (const p of plan) {
      if (!p.n) continue;
      const cols = p.cols.map(q).join(', ');
      let done = 0;
      while (done < p.n) {
        const r = await a.query(`select coalesce(json_agg(t), '[]'::json)::text j from (select * from ${q(p.t)} order by ctid limit ${BATCH} offset ${done}) t`);
        // the rows travel as text and are never parsed in JavaScript, so no number or date can be altered on the way
        await b.query(`insert into ${q(p.t)} (${cols}) overriding system value select ${cols} from json_populate_recordset(null::${q(p.t)}, $1::json)`, [r.rows[0].j]);
        done += BATCH;
      }
      process.stdout.write('  copied ' + p.t + '\n');
    }
    // the insertion-order counters continue after the highest copied value
    for (const p of plan) {
      if (!p.cols.includes('row_seq')) continue;
      await b.query(`select setval(pg_get_serial_sequence($1, 'row_seq'), greatest(coalesce((select max(row_seq) from ${q(p.t)}), 0), 1), (select count(*) > 0 from ${q(p.t)}))`, [p.t]);
    }
    await b.query('commit');
  } catch (e) {
    try { await b.query('rollback'); } catch (x) { /* ignore */ }
    await a.query('rollback'); await a.query('select pg_advisory_unlock($1)', [LOCK_KEY]);
    fail('copy failed, NOTHING was written to the new database: ' + e.message);
  }

  /* 3. verify: counts and content fingerprints must match table by table, and the audit chain must hold */
  let bad = 0;
  for (const p of plan) {
    const n = await count(b, p.t), da = await digest(a, p.t), db = await digest(b, p.t);
    if (n !== p.n || da !== db) { bad++; console.error(`  MISMATCH ${p.t}: old ${p.n} rows, new ${n} rows, content ${da === db ? 'same' : 'DIFFERENT'}`); }
  }
  await a.query('commit'); await a.query('select pg_advisory_unlock($1)', [LOCK_KEY]);
  const audit = (await b.query('select message from audit_verify()')).rows[0].message;
  console.log('\nAudit trail in the new database: ' + audit);
  if (bad) { console.error(bad + ' table(s) do not match. Do NOT switch to the new database.'); process.exitCode = 1; }
  else console.log(`VERIFIED: all ${plan.length} tables match the old database (row counts and content). Now set DATABASE_URL to the new database and start the server.`);
  await a.end(); await b.end();
})().catch((e) => { console.error('Failed: ' + e.message); process.exit(1); });
