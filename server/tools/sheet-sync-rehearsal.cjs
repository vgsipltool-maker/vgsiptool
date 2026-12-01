'use strict';
/* Shows what the Google Sheets sync WOULD do with your real sheets right now, against your real database. Read-only: it downloads the sheets (they must
   be shared "anyone with the link", or pass --dir with downloaded .xlsx files), builds the same snapshots the agent builds, and asks the sync engine for a DRY RUN.
     node tools/sheet-sync-rehearsal.cjs [--dir <folder>]                                                                                            */
require('../src/load-env');
const fs = require('fs'), path = require('path');
const { readXlsx } = require('./xlsx-read.cjs');
const { createEngine } = require('../src/engine');
const ss = require('../src/sheet-sync');
const root = path.join(__dirname, '..', '..');
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const SHEETS = { SALES: '1hYey6jkQqCeRxjOqXjiR052nteUMLJVaQk5F3vKgBbM', RAW_MATERIAL: '1n8cq9kl8LwknrSdMgkHWw-_zg58pTlsUwo1SSkhLer0', PACKING: '1SfkKQjURasna2mbLSDT-So4ya60vP146jgSvEAGJSec', FINISHED_GOODS: '1-LilG9PKX1yVLoo2IhHzZ56XRRsHgSi28yQ0qxxyTUs' };
const WHERE = { Customers: 'SALES', Supplier_Master: 'RAW_MATERIAL', RM_Categories: 'RAW_MATERIAL', FG_Store_Locations: 'FINISHED_GOODS', Outbox_Configuration_Master: 'PACKING' };
(async () => {
  const e = createEngine({ db: process.env.PGLITE === '1' ? { kind: 'pglite', schemaSql: require('../src/schema').schemaSql() } : { kind: 'pg', url: process.env.DATABASE_URL }, dataKey: process.env.DATA_KEY || '' });
  const books = {};
  for (const k of Object.keys(SHEETS)) {
    const buf = arg('--dir') ? fs.readFileSync(path.join(arg('--dir'), k + '.xlsx')) : Buffer.from(await (await fetch('https://docs.google.com/spreadsheets/d/' + SHEETS[k] + '/export?format=xlsx')).arrayBuffer());
    books[k] = readXlsx(buf);
  }
  console.log('DRY RUN (nothing is written) of what the sync would do with your real sheets:\n');
  Object.keys(ss.TABS).forEach((tab) => {
    const cfg = ss.TABS[tab], rows = books[WHERE[tab]][tab] || [], head = (rows[0] || []).map(String), want = [cfg.key].concat(cfg.editable), pos = want.map((c) => head.indexOf(c));
    if (pos.some((p) => p < 0)) return console.log(tab.padEnd(30) + 'MISSING COLUMNS: ' + want.filter((c, i) => pos[i] < 0).join(', '));
    const data = rows.slice(1).map((r) => pos.map((i) => (r[i] === undefined ? '' : r[i]))).filter((r) => r.some((x) => x !== ''));
    const out = ss.processSnapshot(e, { spreadsheet_id: SHEETS[WHERE[tab]], tab, headers: want, rows: data, edited_by: 'rehearsal', mode: 'dry' }), S = out.summary;
    console.log(tab.padEnd(30) + 'mode ' + out.mode + ' | rows ' + S.received + ' | would create ' + S.created + ' | would update ' + S.updated + ' | rejected ' + S.rejected + ' | differs from database at first contact ' + S.baseline_differences);
    out.rejected.slice(0, 5).forEach((r) => console.log('    row ' + r.row + ' ' + r.kind + ': ' + r.message));
  });
  await e.close(); process.exit(0);
})().catch((x) => { console.error('Rehearsal stopped:', x.message); process.exit(1); });
