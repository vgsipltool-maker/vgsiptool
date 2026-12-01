'use strict';
/* Shows what the Supabase -> Google Sheets mirror will write on its FIRST delivery: rows per tab and which spreadsheet they go to. Sends nothing.
     node tools/sheet-mirror-plan.cjs                                                                                                                  */
require('../src/load-env');
const { createEngine } = require('../src/engine');
const { plan, MAP } = require('../src/sheet-mirror');
const e = createEngine({ db: process.env.PGLITE === '1' ? { kind: 'pglite', schemaSql: require('../src/schema').schemaSql() } : { kind: 'pg', url: process.env.DATABASE_URL }, dataKey: process.env.DATA_KEY || '' });
const p = plan(e), by = {}; p.forEach((x) => { (by[x.spreadsheet] = by[x.spreadsheet] || []).push(x); });
console.log('FIRST DELIVERY PLAN (nothing is sent):\n');
Object.keys(by).forEach((k) => {
  const t = by[k], withData = t.filter((x) => x.rows > 0);
  console.log(k.padEnd(16) + MAP.sheets[k] + '   ' + t.length + ' tabs, ' + withData.length + ' with data, ' + t.reduce((a, x) => a + x.rows, 0) + ' rows');
  withData.forEach((x) => console.log('    ' + x.tab.padEnd(30) + String(x.rows).padStart(6) + ' rows' + (x.append_only ? '  (append-only)' : '') + (x.redacted.length ? '  (blank: ' + x.redacted.join(', ') + ')' : '')));
});
console.log('\nTotal rows: ' + p.reduce((a, x) => a + x.rows, 0) + '. Existing sheet rows are matched by ID and updated; extra columns of the sheets are left alone.');
e.close().then(() => process.exit(0));
