/* Verifies the generated schema on a real Postgres (PGlite = PostgreSQL 16 in WebAssembly, in-process; no server, no network).
     node verify.cjs [--dumps <dir>] [--real <real.json>]
   1. Loads the migration (with Supabase's default role privileges simulated first).
   2. Behaviour: append-only triggers, counters, request-id uniqueness, deferred foreign keys, row level security, audit hash chain.
   3. DATA: loads every row the backend's own tests produce (--dumps, made with dump-preload.cjs) and, optionally, your real sheet rows (--real),
      inside rolled-back transactions. Any wrong type, key or relationship assumption shows up as an error. Nothing is kept.        */
const { PGlite } = require('@electric-sql/pglite'); const fs = require('fs'), path = require('path');
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const DUMPS = arg('--dumps'), REAL = arg('--real');
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined && d !== '' ? '  — ' + d : '')); };
const sqlText = require('../../server/src/schema').schemaSql();
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };

async function fresh() {
  const db = new PGlite();
  // What Supabase does before any migration runs: its roles exist and new public tables are granted to them. The migration must take that back.
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  await db.exec(sqlText);
  return db;
}

/* ---------- coercion: sheet cell -> Postgres value, by the column's type ---------- */
function coerce(type, v) {
  if (v === null || v === undefined || v === '') return null;
  switch (type) {
    case 'boolean': { if (v === true || /^(true|yes|y|1)$/i.test(String(v))) return true; if (v === false || /^(false|no|n|0)$/i.test(String(v))) return false; throw new Error('not a flag: ' + JSON.stringify(v)); }
    case 'integer': case 'bigint': { const n = Number(v); if (!Number.isFinite(n) || Math.round(n) !== n) throw new Error('not a whole number: ' + JSON.stringify(v)); return String(n); }
    case 'numeric': { const n = Number(v); if (!Number.isFinite(n)) throw new Error('not a number: ' + JSON.stringify(v)); return String(n); }
    case 'date': { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v)); if (!m) throw new Error('not a date: ' + JSON.stringify(v)); return m[1]; }
    case 'timestamp with time zone': { if (isNaN(Date.parse(String(v)))) throw new Error('not a timestamp: ' + JSON.stringify(v)); return String(v); }
    case 'jsonb': { if (typeof v === 'object') return JSON.stringify(v); try { JSON.parse(String(v)); } catch (e) { throw new Error('not JSON: ' + String(v).slice(0, 40)); } return String(v); }
    default: return typeof v === 'number' ? String(Number.isInteger(v) ? v : v) : String(v);
  }
}

async function typesOf(db) {
  const r = await db.query("select table_name t, column_name c, data_type d from information_schema.columns where table_schema = 'public'");
  const m = {}; r.rows.forEach((x) => { (m[x.t] = m[x.t] || {})[x.c] = x.d; }); return m;
}

/* Loads one world (tabs: {Name: {headers, rows}}) into a transaction, returns per-table counts and every problem; always rolls back. */
async function loadWorld(db, types, tabs, afterLoad) {
  const probs = [], counts = {}, unknownCols = {};
  await db.exec('begin; set constraints all deferred;');
  for (const [tab, data] of Object.entries(tabs)) {
    const t = tab.toLowerCase(); if (!types[t]) { if (!/^(Sheet1|Posting_Journal|Schema_Versions|Backup_Log)$/.test(tab)) probs.push({ t: tab, kind: 'no table', msg: 'sheet tab has no table' }); continue; }
    const idx = []; data.headers.forEach((h, i) => { if (types[t][h]) idx.push([h, i]); else if (h) (unknownCols[tab] = unknownCols[tab] || new Set()).add(h); });
    const cols = idx.map((x) => x[0]), ph = cols.map((_, i) => '$' + (i + 1)).join(', ');
    const sql = `insert into ${t} (${cols.join(', ')}) values (${ph})`;
    for (const row of data.rows) {
      let vals; try { vals = idx.map(([h, i]) => coerce(types[t][h], row[i])); } catch (e) { probs.push({ t, kind: 'value', msg: e.message, col: idx.find(([h, i]) => { try { coerce(types[t][h], row[i]); return false; } catch (x) { return true; } })[0] }); continue; }
      await db.exec('savepoint s');
      try { await db.query(sql, vals); counts[t] = (counts[t] || 0) + 1; await db.exec('release savepoint s'); }
      catch (e) { await db.exec('rollback to savepoint s'); probs.push({ t, kind: /duplicate key/.test(e.message) ? 'duplicate' : /violates check/.test(e.message) ? 'check' : 'insert', msg: e.message.slice(0, 160) }); }
    }
  }
  // every foreign key, every orphan (works for single and composite keys)
  const fks = (await db.query(`select c.conrelid::regclass::text child, c.confrelid::regclass::text parent,
      (select array_agg(a.attname order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) ccols,
      (select array_agg(a.attname order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) pcols
      from pg_constraint c where c.contype = 'f'`)).rows;
  for (const f of fks) {
    if (!counts[f.child]) continue;
    const on = f.ccols.map((c, i) => `p.${f.pcols[i]} = c.${c}`).join(' and '), nn = f.ccols.map((c) => `c.${c} is not null`).join(' and ');
    // Carton links of a dispatch that FAILED are marked 'Reversed' by the old compensation code and their header never exists: leftovers that a
    // Postgres rollback makes impossible. They are counted apart; every other orphan is a real problem.
    const leftover = f.child === 'packing_dispatch_lines' ? " and coalesce(c.state, '') = 'Reversed'" : '';
    const r = await db.query(`select count(*)::int n, min(${f.ccols[0]}::text) ex from ${f.child} c where ${nn}${f.child === 'packing_dispatch_lines' ? " and coalesce(c.state, '') <> 'Reversed'" : ''} and not exists (select 1 from ${f.parent} p where ${on})`);
    if (r.rows[0].n) probs.push({ t: f.child, kind: 'orphan', msg: `${f.ccols.join('+')} -> ${f.parent}: ${r.rows[0].n} row(s) with no parent, e.g. ${JSON.stringify(r.rows[0].ex)}`, dispatches: counts.dispatch_entries || 0 });
    if (leftover) { const l = await db.query(`select count(*)::int n from ${f.child} c where ${nn}${leftover} and not exists (select 1 from ${f.parent} p where ${on})`); if (l.rows[0].n) probs.push({ t: f.child, kind: 'failed-dispatch leftover', msg: l.rows[0].n + ' Reversed carton link(s) of a dispatch that was never written (impossible after migration; the loader sets dispatch_entry_id to NULL)' }); }
  }
  const extra = afterLoad ? await afterLoad(db, counts) : null;
  await db.exec('rollback');
  return { probs, counts, unknownCols, extra };
}

(async () => {
  try { await main(); } catch (e) { console.log('VERIFY CRASH:', String(e.message).slice(0, 300)); process.exit(2); }
})();
async function main() {
  console.log('== 1. migration');
  let db; try { db = await fresh(); check('01 the migration loads into PostgreSQL 16 without error', true); } catch (e) { check('01 the migration loads', false, e.message); process.exit(1); }
  const types = await typesOf(db);
  const base = (await db.query("select count(*)::int n from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")).rows[0].n;
  check('02 76 tables: 68 carried over + kv_store, attachment_blobs, table_versions, sheet_sync_state, sheet_sync_log, sheet_mirror_state, sheet_mirror_rows, sheet_mirror_lease', base === 76, base);
  const rls = (await db.query("select count(*)::int n from pg_tables where schemaname='public' and not rowsecurity")).rows[0].n;
  check('03 row level security is ON for every table', rls === 0, rls ? rls + ' without' : '');
  const pol = (await db.query("select count(*)::int n from pg_policies where schemaname='public'")).rows[0].n;
  check('04 no policies at all: default deny (only the server gets in)', pol === 0, pol);

  console.log('\n== 2. behaviour');
  const hasPriv = async (role, priv) => (await db.query(`select has_table_privilege('${role}', 'public.customers', '${priv}') ok`)).rows[0].ok;
  check('05 anon and authenticated have no privilege on the tables; service_role does', !(await hasPriv('anon', 'select')) && !(await hasPriv('authenticated', 'select')) && !(await hasPriv('anon', 'insert')) && (await hasPriv('service_role', 'select')) && (await hasPriv('service_role', 'insert')));
  await db.exec("set role anon"); const eAnon = await rejects(db.query('select * from customers')); await db.exec('reset role');
  await db.exec("set role authenticated"); const eAuth = await rejects(db.query('select * from sales_orders')); const eAuth2 = await rejects(db.query("insert into customers (customer_id) values ('X')")); await db.exec('reset role');
  check('06 a browser key (anon / authenticated) is refused: cannot read or write', /permission denied/.test(eAnon || '') && /permission denied/.test(eAuth || '') && /permission denied/.test(eAuth2 || ''), eAnon);
  await db.exec("set role service_role"); const sOk = await rejects(db.query('select count(*) from customers')); await db.exec('reset role');
  check('07 the server role (service_role) can read', sOk === null, sOk || '');
  await db.exec("set role anon"); const eFn = await rejects(db.query("select next_counter('X')")); await db.exec('reset role');
  check('08 anon cannot call the counter function either', /permission denied/.test(eFn || ''), eFn);

  const n1 = (await db.query("select next_counter('CUSTOMER') n")).rows[0].n, n2 = (await db.query("select next_counter('CUSTOMER') n")).rows[0].n, n3 = (await db.query("select next_counter('ORDER_2026', 41) n")).rows[0].n, n4 = (await db.query("select next_counter('ORDER_2026', 0) n")).rows[0].n;
  check('09 counters: 1, 2, 3 ...; a floor lifts the next number (floor 41 gives 42, then 43)', Number(n1) === 1 && Number(n2) === 2 && Number(n3) === 42 && Number(n4) === 43, [n1, n2, n3, n4].join(','));

  await db.exec("insert into audit_log (audit_id, seq, timestamp, user_id, module, action) values ('A1', 1, '2026-11-16T01:00:00+05:30', 'U', 'm', 'a')");
  const eU = await rejects(db.query("update audit_log set module = 'x'")), eD = await rejects(db.query('delete from audit_log')), eT = await rejects(db.query('truncate audit_log'));
  check('10 audit_log: edit, delete and truncate are all refused', /append-only/.test(eU || '') && /append-only/.test(eD || '') && /append-only/.test(eT || ''), (eU || '').slice(0, 70));
  await db.exec("insert into rm_master (rm_id) values ('RM1'); insert into rm_stock_ledger (ledger_id, seq, rm_id) values ('L1', 1, 'RM1'); insert into fg_stock_movements (txn_id) values ('T1')");
  const eL = await rejects(db.query("update rm_stock_ledger set qty = 5")), eM = await rejects(db.query('delete from fg_stock_movements'));
  check('11 stock ledgers (RM and Finished Goods): rows can be added, never edited or deleted', /append-only/.test(eL || '') && /append-only/.test(eM || ''));
  const hist = await Promise.all(['order_status_history', 'order_revision_history', 'model_spec_history', 'deletion_log'].map((t) => rejects(db.query(`delete from ${t}`).then(() => db.query(`insert into ${t} (${t === 'deletion_log' ? 'log_id' : t === 'order_status_history' ? 'event_id' : t === 'order_revision_history' ? 'revision_id' : 'history_id'}) values ('H1')`).then(() => db.query(`update ${t} set ${t === 'deletion_log' ? 'reason' : 'user_name'} = 'x'`))))));
  check('12 history tables (status, revisions, spec versions, deletion log) are append-only too', hist.every((m) => /append-only/.test(m || '')), hist.map((m) => (m || 'allowed').slice(0, 30)).join(' | '));

  await db.exec("insert into customers (customer_id, name_key) values ('CUST-0001', 'alpha|delhi')");
  const eDup = await rejects(db.query("insert into customers (customer_id, name_key) values ('CUST-0002', 'alpha|delhi')"));
  check('13 duplicate customer (same name key) is refused, even a deleted one (today\'s behaviour)', /duplicate key/.test(eDup || ''), (eDup || '').slice(0, 60));
  await db.exec("insert into sales_orders (order_id, customer_id, year, seq, status, entry_type, request_id) values ('VGS-SO-2026-0001', 'CUST-0001', 2026, 1, 'New', 'Order', 'rq-1')");
  const eReq = await rejects(db.query("insert into sales_orders (order_id, customer_id, year, seq, status, entry_type, request_id) values ('VGS-SO-2026-0002', 'CUST-0001', 2026, 2, 'New', 'Order', 'rq-1')"));
  check('14 the same request_id twice is refused (double-click writes nothing)', /duplicate key/.test(eReq || ''));
  await db.exec("insert into sales_orders (order_id, customer_id, year, seq, status, entry_type, request_id) values ('VGS-SO-2026-0003', 'CUST-0001', 2026, 3, 'New', 'Order', ''), ('VGS-SO-2026-0004', 'CUST-0001', 2026, 4, 'New', 'Order', null)");
  check('15 blank request_ids are not treated as duplicates', true);
  const eSeq = await rejects(db.query("insert into sales_orders (order_id, customer_id, year, seq, status, entry_type) values ('VGS-SO-2026-0009', 'CUST-0001', 2026, 1, 'New', 'Order')"));
  check('16 an order number can be used only once per year', /duplicate key/.test(eSeq || ''));
  const eSt = await rejects(db.query("insert into sales_orders (order_id, customer_id, year, seq, status, entry_type) values ('VGS-SO-2026-0010', 'CUST-0001', 2026, 10, 'Whatever', 'Order')"));
  const eEt = await rejects(db.query("insert into sales_orders (order_id, customer_id, year, seq, status, entry_type) values ('VGS-SO-2026-0011', 'CUST-0001', 2026, 11, 'New', 'Bogus')"));
  check('17 an unknown order status or entry type is refused', /ck_sales_orders_status/.test(eSt || '') && /ck_sales_orders_entry_type/.test(eEt || ''));
  await db.exec("begin; insert into sales_order_models (model_line_id, items_version, order_id) values ('M1', 1, 'VGS-SO-2026-0099'); insert into sales_orders (order_id, customer_id, year, seq, status, entry_type) values ('VGS-SO-2026-0099', 'CUST-0001', 2026, 99, 'New', 'Order'); commit;");
  check('18 header and detail may be written in any order inside one transaction (deferred keys)', true);
  const eFk = await rejects(db.exec("begin; insert into sales_order_models (model_line_id, items_version, order_id) values ('M2', 1, 'NO-SUCH-ORDER'); commit;")); await db.exec('rollback').catch(() => {});
  check('19 a detail row whose order does not exist is refused at commit', /foreign key/.test(eFk || ''), (eFk || '').slice(0, 70));
  const eCust = await rejects(db.exec("insert into users (user_id, role) values ('USR-X', 'Boss')"));
  check('20 an unknown user role is refused', /ck_users_role/.test(eCust || ''));

  console.log('\n== 3. data');
  const scoreboard = {}; const pr = {}; let orphanWithRealDispatch = 0, worlds = 0, rowsTotal = 0, auditChecked = 0, auditOk = 0, auditBad = [];
  const addP = (p) => { const k = p.t + ' | ' + p.kind + ' | ' + (p.col ? p.col + ': ' : '') + p.msg.replace(/[0-9a-f-]{8,}|"[^"]*"/g, '…').slice(0, 110); pr[k] = pr[k] || { n: 0, ex: p }; pr[k].n++; };
  const audit = async (d, counts) => { if (!counts.audit_log) return null; const r = (await d.query('select * from audit_verify()')).rows[0]; auditChecked++; if (r.ok) auditOk++; else auditBad.push(r.message); return r; };
  if (DUMPS) {
    for (const f of fs.readdirSync(DUMPS).filter((x) => x.endsWith('.json'))) {
      for (const w of JSON.parse(fs.readFileSync(path.join(DUMPS, f), 'utf8'))) {
        worlds++; const dbw = await fresh(); const r = await loadWorld(dbw, types, w.tabs, audit); await dbw.close();
        r.probs.forEach((p) => { addP(p); if (p.kind === 'orphan' && p.t === 'packing_dispatch_lines' && p.dispatches > 0) orphanWithRealDispatch++; }); Object.entries(r.counts).forEach(([t, n]) => { scoreboard[t] = (scoreboard[t] || 0) + n; rowsTotal += n; });
        Object.entries(r.unknownCols).forEach(([t, s]) => s.forEach((c) => addP({ t, kind: 'column not in table', msg: c })));
      }
    }
    console.log(`   loaded ${worlds} test worlds, ${rowsTotal} rows`);
    const kinds = Object.values(pr).reduce((a, x) => { a[x.ex.kind] = (a[x.ex.kind] || 0) + x.n; return a; }, {});
    check('21 every row the backend tests produce loads: types, keys, uniqueness, checks', !(kinds.value || kinds.insert || kinds.duplicate || kinds.check || kinds['no table']), JSON.stringify(kinds));
    check('22 every relationship holds across all worlds (only exceptions: Packing tests that fake a dispatch id in a world with no dispatches at all)', orphanWithRealDispatch === 0 && Object.values(pr).filter((x) => x.ex.kind === 'orphan' && x.ex.t !== 'packing_dispatch_lines').length === 0, 'orphans: ' + (kinds.orphan || 0) + ' (in worlds with real dispatches: ' + orphanWithRealDispatch + ')');
    console.log('   failed-dispatch leftovers (Reversed links, no header): ' + (kinds['failed-dispatch leftover'] || 0) + ' world(s), see README, migration rule 4');
    check('23 no sheet column is missing from the tables', !kinds['column not in table'], kinds['column not in table'] || '');
    check('24 the SQL audit chain check (audit_verify) agrees with the JS one on every world', auditChecked > 0 && auditOk === auditChecked, `${auditOk}/${auditChecked}` + (auditBad[0] ? ' first problem: ' + auditBad[0] : ''));
    const untouched = Object.keys(types).filter((t) => !scoreboard[t] && !['sessions', 'login_failures', 'idempotency_keys'].includes(t));
    console.log('   tables that received data from the tests:', Object.keys(scoreboard).length + '/' + (Object.keys(types).length - 3), untouched.length ? '| no data at all for: ' + untouched.join(', ') : '');
    Object.entries(pr).sort((a, b) => b[1].n - a[1].n).slice(0, 25).forEach(([k, v]) => console.log('   problem x' + v.n + '  ' + k));
  }
  if (REAL) {
    const real = JSON.parse(fs.readFileSync(REAL, 'utf8')); const dbr = await fresh();
    const r = await loadWorld(dbr, types, real, async (d, counts) => (counts.audit_log ? (await d.query('select * from audit_verify()')).rows[0] : null)); await dbr.close();
    const rp = r.probs.filter((p) => p.kind !== 'column not in table' && p.kind !== 'no table');
    const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
    check('25 YOUR real sheet rows load too (' + total + ' rows in ' + Object.keys(r.counts).length + ' tables)', rp.length === 0, rp.slice(0, 4).map((p) => p.t + ': ' + p.msg).join(' | '));
    check('26 YOUR real audit chain verifies in SQL', r.extra && r.extra.ok === true, r.extra ? r.extra.message : 'no audit rows');
    const extraTabs = r.probs.filter((p) => p.kind === 'no table').map((p) => p.t);
    console.log('   sheet tabs with no table (the earlier-design leftovers):', extraTabs.length, '|', extraTabs.slice(0, 40).join(', '));
    const extraCols = Object.entries(r.unknownCols).reduce((a, [t, s]) => a + s.size, 0); console.log('   sheet columns the schema does not carry (leftovers):', extraCols, 'in', Object.keys(r.unknownCols).length, 'tabs');
  }
  const pass = results.filter(Boolean).length; console.log('\n' + pass + '/' + results.length + ' checks passed'); process.exit(pass === results.length ? 0 : 1);
}
