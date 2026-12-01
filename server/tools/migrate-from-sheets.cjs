'use strict';
/* Moves the data out of the Google Sheets into Postgres / Supabase. READ-ONLY on the sheets; by default a DRY RUN that writes nothing.
     node tools/migrate-from-sheets.cjs --dir <folder of .xlsx>                 dry run on files you downloaded (File > Download > .xlsx, one per spreadsheet)
     node tools/migrate-from-sheets.cjs --download                              dry run; downloads the seven spreadsheets itself (they must be shared "anyone with the link")
     ... --apply                                                                 really loads the data (the database must be empty)
   Needs DATABASE_URL (or PGLITE=1 to rehearse) and, for the apply, the OLD data key as DATA_KEY (Apps Script > Project Settings > Script properties).
   What it does: reads every tab the app uses (by tab name), keeps the columns the app knows, skips the leftover tabs/columns of the earlier design,
   turns blank cells into NULL, checks every relationship before writing, loads everything in ONE transaction, then verifies row counts and the audit chain. */
require('../src/load-env');
const fs = require('fs'), path = require('path');
const { readXlsx } = require('./xlsx-read.cjs');
const { createEngine } = require('../src/engine');
const { SyncDb } = require('../src/db-sync');

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; }, flag = (n) => process.argv.indexOf(n) > 0;
const APPLY = flag('--apply'), LENIENT = flag('--lenient');
const root = path.join(__dirname, '..', '..');

async function loadWorkbooks() {
  const files = [];
  if (arg('--dir')) fs.readdirSync(arg('--dir')).filter((f) => /\.xlsx$/i.test(f)).forEach((f) => files.push([f, fs.readFileSync(path.join(arg('--dir'), f))]));
  else if (flag('--download')) {
    const src = fs.readFileSync(path.join(root, 'backend', 'DatabaseRouting.gs'), 'utf8'), block = /VGS\.DATABASES\s*=\s*\{([\s\S]*?)\};/.exec(src);
    const ids = []; const re = /(\w+):\s*'([0-9A-Za-z_-]{25,})'/g; let m; while ((m = re.exec(block ? block[1] : ''))) ids.push([m[1], m[2]]);
    if (!ids.length) throw new Error('No spreadsheet ids found in backend/DatabaseRouting.gs; use --dir instead.');
    for (const [name, id] of ids) {
      const r = await fetch('https://docs.google.com/spreadsheets/d/' + id + '/export?format=xlsx'); if (!r.ok) throw new Error(name + ': could not download (' + r.status + '). Is it shared with "anyone with the link"? Otherwise download it by hand and use --dir.');
      files.push([name + '.xlsx', Buffer.from(await r.arrayBuffer())]);
    }
  } else throw new Error('Say where the data is: --dir <folder of .xlsx files> or --download');
  const tabs = {};
  files.forEach(([f, buf]) => { const wb = readXlsx(buf); Object.keys(wb).forEach((n) => { if (wb[n].length) (tabs[n] = tabs[n] || []).push({ file: f, rows: wb[n] }); }); });
  return tabs;
}

(async () => {
  const sql = fs.readdirSync(path.join(root, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).sort().map((f) => fs.readFileSync(path.join(root, 'supabase', 'migrations', f), 'utf8')).join('\n');
  const pglite = process.env.PGLITE === '1';
  if (!pglite && !process.env.DATABASE_URL) throw new Error('Set DATABASE_URL (or PGLITE=1 to rehearse on an embedded database).');
  const db = new SyncDb(pglite ? { kind: 'pglite', schemaSql: sql } : { kind: 'pg', url: process.env.DATABASE_URL });
  if (!pglite && !db.q("select 1 from information_schema.tables where table_schema='public' and table_name='customers'", []).length) throw new Error('The schema is not in the database yet. Run: node tools/setup.cjs');
  const engine = createEngine({ db, dataKey: process.env.DATA_KEY || '' }), VGS = engine.VGS;

  console.log(APPLY ? 'APPLY: the data will be written.' : 'DRY RUN: nothing is written (add --apply to load).');
  const workbooks = await loadWorkbooks();

  /* ---- 1. read the tabs the app uses ---- */
  const live = Object.keys(VGS.SCHEMA).filter((t) => engine.meta[t.toLowerCase()]), data = {}, issues = [], leftoverTabs = [], leftoverCols = {};
  const full = (n) => live.find((t) => t === n) || (n.length === 31 ? live.find((t) => t.indexOf(n) === 0) : null);   // .xlsx cuts tab names at 31 characters
  Object.keys(workbooks).forEach((n) => {
    const tab = full(n); if (!tab) { if (n !== 'Sheet1') leftoverTabs.push(n); return; }
    if (workbooks[n].length > 1) issues.push('Tab ' + tab + ' appears in more than one file: ' + workbooks[n].map((x) => x.file).join(', '));
    const rows = workbooks[n][0].rows, head = rows[0].map(String), cols = VGS.SCHEMA[tab], idx = {}; head.forEach((h, i) => { idx[h] = i; });
    const miss = cols.filter((c) => idx[c] === undefined); if (miss.length) issues.push('Tab ' + tab + ' has no column(s): ' + miss.join(', ') + ' (cannot migrate it)');
    head.forEach((h) => { if (h && cols.indexOf(h) < 0) (leftoverCols[tab] = leftoverCols[tab] || []).push(h); });
    if (miss.length) return;
    data[tab] = rows.slice(1).filter((r) => r.some((x) => x !== '' && x !== undefined)).map((r) => { const o = {}; cols.forEach((c) => { o[c] = r[idx[c]] === undefined ? '' : r[idx[c]]; }); return o; });
  });

  /* ---- 2. checks before anything is written ---- */
  const pk = (t) => { const cs = engine.db.q(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = '${t.toLowerCase()}'::regclass and i.indisprimary order by array_position(i.indkey::int2[], a.attnum)`, []); return cs.map((x) => x.attname); };
  Object.keys(data).forEach((t) => {
    const cols = pk(t), seen = {};
    data[t] = data[t].filter((o) => { const k = cols.map((c) => String(o[c])).join('\u001f'); if (cols.some((c) => o[c] === '' || o[c] === null)) { issues.push(t + ': a row has no ' + cols.join('+') + ' and was skipped'); return false; } if (seen[k]) { issues.push(t + ': duplicate key ' + k.replace(/\u001f/g, '+') + ' (the later row was skipped)'); return false; } seen[k] = 1; return true; });
  });
  const fks = engine.db.q(`select c.conrelid::regclass::text child, c.confrelid::regclass::text parent,
      (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) ccols,
      (select array_agg(a.attname::text order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) pcols
      from pg_constraint c where c.contype = 'f'`, []);
  const byLower = {}; Object.keys(data).forEach((t) => { byLower[t.toLowerCase()] = t; });
  let repaired = 0;
  fks.forEach((f) => {
    const ct = byLower[f.child], pt = byLower[f.parent]; if (!ct || !data[ct]) return;
    const have = new Set((pt && data[pt] || []).map((o) => f.pcols.map((c) => String(o[c])).join('\u001f')));
    data[ct].forEach((o) => {
      if (f.ccols.some((c) => o[c] === '' || o[c] === null)) return;
      if (have.has(f.ccols.map((c) => String(o[c])).join('\u001f'))) return;
      if (ct === 'Packing_Dispatch_Lines' && f.ccols[0] === 'dispatch_entry_id' && o.state === 'Reversed') { o.dispatch_entry_id = ''; repaired++; return; }   // leftover of a failed dispatch: keep the row, drop the dead reference
      issues.push(ct + ' ' + f.ccols.join('+') + ' = ' + f.ccols.map((c) => o[c]).join('+') + ' has no matching row in ' + (pt || f.parent));
      if (LENIENT) f.ccols.forEach((c) => { o[c] = ''; });
    });
  });

  /* ---- 3. report ---- */
  const rowsTotal = Object.values(data).reduce((a, r) => a + r.length, 0);
  console.log('\nTabs read:', Object.keys(data).length, '| rows to migrate:', rowsTotal);
  Object.keys(data).filter((t) => data[t].length).forEach((t) => console.log('  ' + t.padEnd(36) + String(data[t].length).padStart(6)));
  console.log('Tabs of the earlier design, ignored:', leftoverTabs.length, leftoverTabs.length ? '(' + leftoverTabs.join(', ') + ')' : '');
  console.log('Columns of the earlier design, ignored:', Object.values(leftoverCols).reduce((a, c) => a + c.length, 0), 'in', Object.keys(leftoverCols).length, 'tabs');
  if (repaired) console.log('Failed-dispatch leftovers repaired (reference cleared, row kept):', repaired);
  const hard = issues.filter(Boolean);
  if (hard.length) { console.log('\nProblems (' + hard.length + '):'); hard.slice(0, 40).forEach((i) => console.log('  - ' + i)); if (hard.length > 40) console.log('  ... and ' + (hard.length - 40) + ' more'); }
  if (!APPLY) { console.log(hard.length ? '\nDry run found problems: fix or use --lenient, then re-run.' : '\nDry run clean. Add --apply to load it.'); await engine.close(); process.exit(hard.length ? 2 : 0); }
  if (hard.length && !LENIENT) { console.log('\nNot applied: fix the problems above (or --lenient to blank the dead references).'); await engine.close(); process.exit(2); }

  /* ---- 4. load: one transaction, target must be empty ---- */
  const nonEmpty = Object.keys(data).filter((t) => engine.db.q(`select 1 from ${t.toLowerCase()} limit 1`, []).length);
  if (nonEmpty.length) { console.log('\nNot applied: these tables already hold data: ' + nonEmpty.join(', ') + '. The migration only loads into an empty database.'); await engine.close(); process.exit(2); }
  const ctx = engine.ctx(); ctx.repo.hooks.after = null;
  ctx.lock.run(() => { Object.keys(data).forEach((t) => { if (data[t].length) ctx.repo.t(t).insert(data[t]); }); });   // foreign keys are checked once, at commit
  let bad = 0;
  Object.keys(data).forEach((t) => { const n = engine.db.q(`select count(*)::int n from ${t.toLowerCase()}`, [])[0].n; if (n !== data[t].length) { bad++; console.log('  COUNT MISMATCH', t, data[t].length, '->', n); } });
  const a = engine.db.q('select * from audit_verify()', [])[0];
  console.log('\nLoaded', rowsTotal, 'rows. Row counts', bad ? 'MISMATCH in ' + bad + ' table(s)' : 'all match. ', '| Audit trail:', a.message);
  /* ---- 5. does the app work on this data? Sign in as the Super Admin (a temporary 10-minute session; nothing is written) and run the app's own read actions ---- */
  const sup = ctx.repo.users.all().filter((u) => VGS.ACC.isSuper(u))[0];
  if (sup) {
    const tok = 'migration-check-' + engine.ctx().crypto.token(); engine.ctx().kv.put('sess:' + tok, sup.user_id, 600);
    const run = (action, payload) => engine.handle({ token: tok, action, payload: payload || {} });
    const first = (data.Sales_Orders || [])[0], checks = [['meta.get', {}, (d) => d.can.length + ' allowed actions'], ['customers.list', {}, (d) => d.customers.length + ' customers'], ['orders.list', {}, (d) => d.orders.length + ' orders'],
      ['home.month', {}, (d) => 'dashboard for ' + d.month + ', ' + d.kpi.total_orders + ' order(s) this month'], ['specs.list', {}, (d) => (d.specs || d.rows || []).length + ' saved specifications'], ['drafts.list', {}, (d) => (d.drafts || []).length + ' drafts'], ['audit.verify', {}, (d) => d.message]];
    if (first) checks.splice(3, 0, ['orders.get', { order_id: first.order_id }, (d) => 'order ' + first.order_id + ' with ' + (d.pads ? d.pads.length : (d.order && d.order.models ? d.order.models.length + ' model(s)' : 'lines'))]);
    console.log('\nThe app on the migrated data (signed in as ' + sup.email.replace(/^(.).*(@.*)$/, '$1***$2') + '):');
    let failed = 0; checks.forEach(([a, pl, f]) => { const r = run(a, pl); if (r.ok) { let t; try { t = f(r.data); } catch (e) { t = 'answered'; } console.log('  ok   ' + a.padEnd(16) + t); } else { failed++; console.log('  FAIL ' + a.padEnd(16) + r.error.code + ' ' + String(r.error.message).slice(0, 90)); } });
    if (failed) bad += failed;
  }
  console.log('Everyone must sign in again (sessions are not migrated). Passwords and invitations carry over unchanged.');
  if (!process.env.DATA_KEY) console.log('REMINDER: set DATA_KEY on the server to the OLD key, or saved bank account numbers cannot be read.');
  await engine.close(); process.exit(bad || !a.ok ? 1 : 0);
})().catch((e) => { console.error('Migration stopped:', e.message); process.exit(1); });
