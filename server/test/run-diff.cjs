/* Runs the ORIGINAL backend test suite (tests/*.test.js, on the Google-Sheets mock) with every API call also executed on the Postgres engine, then prints
   what differs.   node test/run-diff.cjs      (about 2 minutes)   See diff-preload.cjs for how it works. */
const { spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '..', '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgs-diff-'));
const r = spawnSync(process.execPath, ['--test', ...fs.readdirSync(path.join(root, 'tests')).filter((f) => /\.test\.js$/.test(f)).map((f) => path.join('tests', f))], { cwd: root, encoding: 'utf8',
  env: Object.assign({}, process.env, { VGS_DIFF_DIR: dir, NODE_OPTIONS: '--require ' + path.join(__dirname, 'diff-preload.cjs') }) });
const line = (re) => (r.stdout.match(re) || [])[0] || '';
console.log('Backend suite on the sheets mock:', line(/ℹ pass \d+/), line(/ℹ fail \d+/));
let calls = 0, mirrored = 0, resyncs = 0; const mm = {}, re = {};
fs.readdirSync(dir).forEach((f) => { const x = JSON.parse(fs.readFileSync(path.join(dir, f))); calls += x.calls; mirrored += x.mirrored; resyncs += x.resyncs;
  Object.entries(x.mismatches).forEach(([k, v]) => { const m = mm[k] = mm[k] || { n: 0, sample: v.sample, test: v.test }; m.n += v.n; }); Object.entries(x.resync_errors).forEach(([k, v]) => { re[k] = (re[k] || 0) + v; }); });
console.log(`API calls made by the tests: ${calls}; also run on Postgres: ${mirrored}; copies of test-edited data into Postgres: ${resyncs}`);
const keys = Object.keys(mm).sort((a, b) => mm[b].n - mm[a].n);
console.log('Differences between the sheets engine and the Postgres engine:', keys.length ? keys.reduce((a, k) => a + mm[k].n, 0) + ' in ' + keys.length + ' kinds' : 'none');
keys.forEach((k) => console.log('  ' + String(mm[k].n).padStart(3) + 'x ' + k + '\n        ' + String(mm[k].sample).slice(0, 200) + '\n        in ' + mm[k].test));
if (Object.keys(re).length) { console.log('Worlds that could not be copied (tests that simulate an OLD sheet layout):'); Object.entries(re).forEach(([k, v]) => console.log('  ' + v + 'x ' + k.slice(0, 150))); }
fs.rmSync(dir, { recursive: true, force: true });
