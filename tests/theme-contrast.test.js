/* The theme engine must keep every text/background pair readable (>= 4.5:1) for every choice an administrator can make, including awkward custom colours. */
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const rd = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
function engine(dark) {
  const ctx = { window: { matchMedia: () => ({ matches: !!dark }) }, localStorage: { getItem() { return null; }, setItem() {} } }; vm.createContext(ctx);
  vm.runInContext(rd('backend/Core.gs') + ';', ctx);
  vm.runInContext(rd('src/js/02b-theme.js').replace(/THEME\.watchSystem\(\);\s*THEME\.early\(\);/, '') + ';this.THEME=THEME;this.UI={get:()=>null};', ctx);
  return ctx.THEME;
}
test('theme contrast: every preset and awkward custom colour passes in every mode, background, surface, sidebar and header choice', () => {
  const T = engine(false), customs = ['#f2e24a', '#7a3cff', '#ffffff', '#000000', '#ff0000', '#00ff88', '#123456', '#808080'], bad = [];
  let n = 0;
  ['turquoise', 'teal', 'ocean', 'slate', 'emerald'].concat(customs).forEach((acc) => ['light', 'dark'].forEach((mode) => ['light', 'balanced', 'deeper'].forEach((bg) => ['white', 'tinted'].forEach((surface) => ['surface', 'tinted', 'deep'].forEach((sidebar) => ['soft', 'strong'].forEach((header) => {
    const cfg = { accent: customs.indexOf(acc) >= 0 ? 'custom' : acc, custom: customs.indexOf(acc) >= 0 ? acc : undefined, mode, bg, surface, sidebar, header }; n++;
    T.compute(cfg).checks.filter((c) => !c.ok).forEach((c) => bad.push(JSON.stringify(cfg) + ' ' + c.label + ' ' + c.ratio));
  }))))));
  assert.ok(n > 900); assert.deepEqual(bad.slice(0, 5), []);
});
test('theme: "match my device" follows the operating system setting; sanitising drops unknown values', () => {
  assert.equal(engine(true).compute({ mode: 'system' }).dark, true); assert.equal(engine(false).compute({ mode: 'system' }).dark, false);
  const r = engine(false).compute({ accent: 'bogus', font: 'comic', radius: 400, mode: 'light' }); assert.equal(r.cfg.accent, 'turquoise'); assert.equal(r.cfg.font, 'inter'); assert.equal(r.cfg.radius, 12);
});
test('theme: built-in default keeps the original VGS turquoise identity (accent, Inter, 12 px corners, soft cards)', () => {
  const r = engine(false).compute({}); assert.match(r.vars['--accent'], /^#0a8/); assert.equal(r.vars['--rk'], '1'); assert.equal(r.vars['--fs-k'], '1'); assert.match(r.vars['--f-body'], /^"Inter"/); assert.notEqual(r.vars['--shadow'], 'none');
});
