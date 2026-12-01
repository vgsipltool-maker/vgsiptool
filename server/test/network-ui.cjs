process.env.VGS_NO_ENV_FILE = '1';
/* The owner manages network access in the real interface, on PostgreSQL: opens the dialog, sees the address the server sees, adds it, switches enforcement on,
   gets inline errors for bad entries and a confirmation before blocking everyone, and a member on another network is refused at sign-in while the owner is not.
   node server/test/network-ui.cjs   (needs Playwright + Chromium; run with NODE_PATH pointing at a folder that has playwright) */
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require('playwright');
const { createEngine } = require('../src/engine');
const { createServer, loadConfig } = require('../src/index');
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'vgs-network-shots'); fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8797;

(async () => {
  const engine = createEngine({ db: { kind: 'pglite', schemaSql: require('../src/schema').schemaSql(), mail: { sink: true } }, dataKey: 'k'.repeat(64) });
  const api = createServer(engine, loadConfig({})); await new Promise((r) => api.listen(PORT, '127.0.0.1', r));
  const u = engine.VGS.bootstrapAdmin(engine.ctx(), 'Owner One', 'owner@vgs.test', 'Adm1nPass!'); const c = engine.ctx(); c.lock.run(() => { const r = c.repo.users.byId(u.user_id); r.must_change_password = false; c.repo.users.save(r); });
  const tok = engine.handle({ action: 'auth.login', payload: { email: 'owner@vgs.test', password: 'Adm1nPass!' } }).data.token;
  engine.handle({ token: tok, action: 'users.save', payload: { user: { name: 'Asha Member', email: 'asha@vgs.test', role: 'Sales', status: 'Active', password: 'Sales1234' } } });
  const URL = 'http://127.0.0.1:' + PORT + '/classic', browser = await chromium.launch(), errors = [];
  const page = async () => { const cx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), p = await cx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p; };
  const signIn = async (p, email, pw) => { await p.goto(URL); await p.waitForSelector('#lg'); await p.fill('[data-f="email"]', email); await p.fill('[data-f="password"]', pw); await p.click('#lg-go'); };
  const policy = () => { const r = engine.ctx().repo.t('System_Settings').all().filter((x) => x.setting_key === 'network_policy')[0]; return r ? JSON.parse(r.setting_value) : null; };
  try {
    const owner = await page(); await signIn(owner, 'owner@vgs.test', 'Adm1nPass!'); await owner.waitForSelector('.sidebar');
    await owner.evaluate(() => { location.hash = '#admin/access'; }); await owner.waitForSelector('#ac-net');
    check('01 the owner sees a Network access button on User & Access Management', await owner.locator('#ac-net').count() === 1);
    await owner.click('#ac-net'); await owner.waitForSelector('#nw-go');
    const mine = (await owner.textContent('#nw-me')) || '';
    check('02 the dialog shows the address the server sees for the owner, and says the owner is never restricted', /127\.0\.0\.1/.test(mine) && /never restricted/.test(await owner.textContent('.dialog')), mine.trim());
    check('03 it starts with enforcement off and no networks', !(await owner.isChecked('#nw-on')) && /No network added yet/.test(await owner.textContent('#nw-rows')));
    await owner.screenshot({ path: path.join(SHOTS, 'network-empty.png') });

    await owner.click('#nw-add'); await owner.fill('[data-k="cidr"]', 'not-an-address'); await owner.check('#nw-on'); await owner.click('#nw-go');
    await owner.waitForSelector('.f.bad');
    check('04 a bad entry is refused with the message next to that row, and nothing is saved', /Not a valid address/.test(await owner.textContent('.f.bad .err')) && policy() === null);
    await owner.screenshot({ path: path.join(SHOTS, 'network-error.png') });

    await owner.fill('[data-k="cidr"]', '203.0.113.9/24'); await owner.fill('[data-k="label"]', 'Factory'); await owner.click('#nw-mine'); await owner.click('#nw-go'); await owner.waitForSelector('.toast');
    const p1 = policy();
    check('05 saving stores the cleaned range (host bits dropped) and the owner\'s own address, with enforcement on', p1 && p1.enforce === true && p1.allowed.map((x) => x.cidr).join() === '203.0.113.0/24,127.0.0.1' && p1.allowed[0].label === 'Factory', JSON.stringify(p1 && p1.allowed.map((x) => x.cidr)));

    await owner.click('#ac-net'); await owner.waitForSelector('#nw-go');
    check('06 reopening shows what was saved', (await owner.isChecked('#nw-on')) && (await owner.locator('[data-i]').count()) === 2 && (await owner.inputValue('[data-k="cidr"]')) === '203.0.113.0/24');
    await owner.screenshot({ path: path.join(SHOTS, 'network-saved.png') });

    const asha = await page(); await signIn(asha, 'asha@vgs.test', 'Sales1234'); await asha.waitForSelector('.sidebar');
    check('07 a member on an allowed network (127.0.0.1 is listed) signs in normally', await asha.locator('.sidebar').count() === 1);

    await owner.fill('[data-i="1"] [data-k="cidr"]', '198.51.100.7'); await owner.click('#nw-go'); await owner.waitForSelector('.toast');   // the owner's own address is no longer listed
    const asha2 = await page(); await signIn(asha2, 'asha@vgs.test', 'Sales1234'); await asha2.waitForSelector('#lg-e:not([hidden])');
    check('08 once this network is not on the list, the member is refused at sign-in with a clear message', /not allowed from this network/.test(await asha2.textContent('#lg-e')), (await asha2.textContent('#lg-e')).trim());
    await asha2.screenshot({ path: path.join(SHOTS, 'member-refused.png') });
    check('09 the member who was already signed in is refused on the next click too', await asha.evaluate(async () => { try { await api('meta.get'); return 'allowed'; } catch (e) { return e.code; } }) === 'NETWORK_BLOCKED');
    const owner2 = await page(); await signIn(owner2, 'owner@vgs.test', 'Adm1nPass!'); await owner2.waitForSelector('.sidebar');
    check('10 the owner still signs in from the same network (never restricted)', await owner2.locator('.sidebar').count() === 1);

    await owner.click('#ac-net'); await owner.waitForSelector('#nw-go');
    check('11 the owner sees the refused attempts, once per address and person', /Refused recently/.test(await owner.textContent('.dialog')) && /asha@vgs\.test/.test(await owner.textContent('.dialog')));
    await owner.screenshot({ path: path.join(SHOTS, 'network-refused-list.png') });
    for (let i = await owner.locator('[data-del]').count(); i > 0; i--) await owner.click('[data-del]');
    await owner.click('#nw-go'); await owner.waitForSelector('#cf-go');
    check('12 enforcing with an empty list asks for confirmation first', /Block everyone else/.test(await owner.textContent('.dialog:has(#cf-go)')) && policy().allowed.length === 2, 'nothing saved yet');
    await owner.click('.dialog:has(#cf-go) [data-close]');
    await owner.uncheck('#nw-on'); await owner.click('#nw-go'); await owner.waitForSelector('.toast');
    check('13 switching enforcement off lets members in again at once', policy().enforce === false && await asha.evaluate(async () => { try { await api('meta.get'); return 'allowed'; } catch (e) { return e.code; } }) === 'allowed');
    check('14 the changes are in the audit trail', engine.ctx().repo.t('Audit_Log').all().filter((r) => r.action === 'NETWORK_POLICY').length >= 3);
    check('15 no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) { check('run failed', false, e.message.split('\n')[0]); }
  await browser.close(); api.close(); await engine.close();
  const bad = results.filter((x) => !x).length; console.log('\n' + (results.length - bad) + ' / ' + results.length + ' passed. Screenshots: ' + SHOTS); process.exit(bad ? 1 : 0);
})();
