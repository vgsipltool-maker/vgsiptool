/* Test-time helper (not part of the product): preload for `node --test`. It wraps tests/helpers.js boot() and, when each test process exits,
   writes the richest few in-memory "spreadsheets" its tests built to $VGS_DUMP_DIR/<pid>.json. verify.cjs then loads that data into Postgres,
   which checks the schema against the data the real backend produces (every module, every scenario the 363 tests create). */
const fs = require('fs'), path = require('path');
const helpers = require(path.join(__dirname, '..', '..', 'tests', 'helpers.js'));
const dir = process.env.VGS_DUMP_DIR; if (!dir) return;
fs.mkdirSync(dir, { recursive: true });
const envs = [], orig = helpers.boot;
helpers.boot = function () { const t = orig.apply(this, arguments); envs.push(t.env); return t; };

process.on('exit', () => {
  try {
    const worlds = envs.map((env) => {
      const tabs = {}; let n = 0;
      (env.ss.getSheets ? env.ss.getSheets() : []).forEach((sh) => {
        const g = sh.grid || []; if (!g.length) return;
        const rows = g.slice(1).filter((r) => r.some((x) => x !== '' && x !== null && x !== undefined));
        tabs[sh.name] = { headers: g[0], rows }; n += rows.length;
      });
      return { n, tabs };
    }).sort((a, b) => b.n - a.n).slice(0, 4);   // the richest four worlds of this test file
    if (worlds.length) fs.writeFileSync(path.join(dir, process.pid + '.json'), JSON.stringify(worlds));
  } catch (e) { /* never break a test run */ }
});
