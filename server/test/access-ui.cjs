process.env.VGS_NO_ENV_FILE = '1';
/* The owner adds and manages members in the real interface, on PostgreSQL: add with role + password (no email, no code), the member signs in directly and sees
   only what was ticked, the server refuses the rest, the owner resets a password.   node server/test/access-ui.cjs   (needs Playwright + Chromium) */
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require('playwright');
const { createEngine } = require('../src/engine');
const { createServer, loadConfig } = require('../src/index');
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  — ' + d : '')); };
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'vgs-access-shots'); fs.mkdirSync(SHOTS, { recursive: true });

(async () => {
  const engine = createEngine({ db: { kind: 'pglite', schemaSql: require('../src/schema').schemaSql(), mail: { sink: true } }, dataKey: 'k'.repeat(64), appUrl: 'http://127.0.0.1:8798' });
  const api = createServer(engine, loadConfig({})); await new Promise((r) => api.listen(8798, '127.0.0.1', r));
  engine.VGS.bootstrapAdmin(engine.ctx(), 'Owner One', 'owner@vgs.test', 'Adm1nPass!');
  const tok = engine.handle({ action: 'auth.login', payload: { email: 'owner@vgs.test', password: 'Adm1nPass!' } }).data.token; engine.handle({ token: tok, action: 'auth.changePassword', payload: { current: 'Adm1nPass!', next: 'Owner5678pw' } });
  const URL = 'http://127.0.0.1:8798/classic', browser = await chromium.launch();
  const errors = []; const ctxOf = async () => { const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }), p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p; };
  const signIn = async (p, email, pw) => { await p.goto(URL); await p.waitForSelector('#lg'); await p.fill('[data-f="email"]', email); await p.fill('[data-f="password"]', pw); await p.click('#lg-go'); };
  let generated = '';
  try {
    const owner = await ctxOf(); await signIn(owner, 'owner@vgs.test', 'Owner5678pw'); await owner.waitForSelector('.sidebar'); await owner.evaluate(() => { location.hash = '#admin/access'; }); await owner.waitForSelector('#ac-add');
    check('01 the owner opens User & Access Management; the text no longer talks about invitations', !/invitation only/i.test(await owner.textContent('#page')) && /Only you can add people/.test(await owner.textContent('#page')));
    await owner.click('#ac-add'); await owner.waitForSelector('#ed-go');
    check('02 the Add user form asks for name, email, password, a role template and the screens', (await owner.locator('[data-f="password"]').count()) === 1 && (await owner.textContent('.dialog')).includes('Role (start from a template)') && /Add user/.test(await owner.textContent('#ed-go')));
    await owner.fill('[data-f="name"]', 'Priya Sales'); await owner.fill('[data-f="email"]', 'priya@vgs.test'); await owner.click('#ed-gen'); generated = await owner.inputValue('[data-f="password"]');
    check('03 Generate makes a password with letters and digits that the server accepts', /^[A-Za-z0-9]{12}$/.test(generated) && /[A-Za-z]/.test(generated) && /\d/.test(generated), generated.length + ' chars');
    const opts = await owner.locator('#ed-tpl option').allTextContents(); const i = opts.findIndex((t) => /Sales Operator/.test(t)); await owner.selectOption('#ed-tpl', String(i - 1)); await owner.click('#ed-apply');
    await owner.screenshot({ path: path.join(SHOTS, 'add-user.png') }); await owner.click('#ed-go'); await owner.waitForSelector('.toast');
    check('04 the member is added with a confirmation, and no email was sent', /was added.*sign in now/.test(await owner.textContent('#toasts')) && engine.db.call('mailSent').length === 0);
    await owner.waitForSelector('tr[data-u]'); check('05 the list shows the new member as Active with the template\'s screens', /Priya Sales/.test(await owner.textContent('#page')) && (await owner.locator('tr', { hasText: 'Priya Sales' }).textContent()).includes('Active'));

    const member = await ctxOf(); await signIn(member, 'priya@vgs.test', generated);
    await member.waitForSelector('#pw-save'); check('06 the member signs in DIRECTLY with the password the owner set (no code), and is asked to choose their own', /choose|new password|must set/i.test(await member.textContent('#page')));
    await member.fill('[data-f="current"]', generated); await member.fill('[data-f="next"]', 'Priya5678pw'); await member.fill('[data-f="again"]', 'Priya5678pw'); await member.click('#pw-save'); await member.waitForSelector('.sidebar');
    const side = await member.textContent('.sidebar'); check('07 the member sees Sales in the menu and not Raw Material, Dispatch or Finished Goods', /Sales/.test(side) && !/Raw Material/.test(side) && !/Dispatch Department/.test(side) && !/Finished Goods/.test(side), side.replace(/\s+/g, ' ').slice(0, 90));
    await member.evaluate(() => { location.hash = '#rm/dashboard'; }); await member.waitForTimeout(700); const pageTxt = (await member.textContent('#page')).replace(/\s+/g, ' ').trim(), hashNow = await member.evaluate(() => location.hash); check('08 opening a screen they were not given shows none of its data ("No access", or they are sent back to their own screen)', !/RM Dashboard|Material Inward|Raw Material/i.test(pageTxt) && (/do not have access|no access/i.test(pageTxt) || !/^#rm\//.test(hashNow)), hashNow + ' | ' + pageTxt.slice(0, 60));
    const refused = await member.evaluate(async () => { const t = sessionStorage.getItem('vgs.sales.token'); const r = await (await fetch('/api', { method: 'POST', body: JSON.stringify({ token: t, action: 'rm.master.list', payload: {} }) })).json(); const a = await (await fetch('/api', { method: 'POST', body: JSON.stringify({ token: t, action: 'access.users.list', payload: {} }) })).json(); return [r.ok, a.ok, a.error && a.error.code]; });
    check('09 the SERVER refuses the same screen\'s data and refuses member management (not just the menu)', refused[0] === false && refused[1] === false && refused[2] === 'FORBIDDEN', JSON.stringify(refused));
    await member.evaluate(() => { location.hash = '#admin/access'; }); await member.waitForTimeout(500); check('10 a member cannot open User & Access Management', !(await member.locator('#ac-add').count()));

    await owner.waitForSelector('tr[data-u]'); await owner.locator('tr', { hasText: 'Priya Sales' }).locator('[data-a="pw"]').click(); await owner.waitForSelector('#pw-go');
    await owner.fill('[data-f="newpw"]', 'weak'); await owner.click('#pw-go'); await owner.waitForSelector('.f.bad .err'); check('11 a weak password is refused with the reason, in the form', /8 characters/.test(await owner.textContent('.f.bad .err')));
    await owner.fill('[data-f="newpw"]', 'Reset9999pw'); await owner.uncheck('#pw-chg'); await owner.click('#pw-go'); await owner.waitForSelector('.toast'); await owner.waitForTimeout(300);
    const old = await engine.handle({ action: 'auth.login', payload: { email: 'priya@vgs.test', password: 'Priya5678pw' } }), fresh = await engine.handle({ action: 'auth.login', payload: { email: 'priya@vgs.test', password: 'Reset9999pw' } });
    check('12 the owner resets the password: the old one stops working, the new one works', !old.ok && fresh.ok);
    const sup = engine.ctx().repo.users.all().filter((u) => u.is_super === 'TRUE')[0]; check('13 the owner row has no Set password button (they change their own from the user menu)', (await owner.locator('tr', { hasText: sup.name }).locator('[data-a="pw"]').count()) === 0);
    const log = engine.ctx().repo.t('Audit_Log').all(); check('14 the audit trail records USER_CREATE and USER_PASSWORD_SET and never a password', log.some((a) => a.action === 'USER_CREATE') && log.some((a) => a.action === 'USER_PASSWORD_SET') && !JSON.stringify(log).includes(generated) && !JSON.stringify(log).includes('Reset9999pw'));
    check('15 no browser errors', errors.length === 0, errors[0] || '');
  } catch (e) { check('run', false, String(e.message).split('\n')[0]); }
  await browser.close(); api.close(); await engine.close();
  const pass = results.filter(Boolean).length; console.log('\n' + pass + '/' + results.length + ' passed'); process.exit(pass === results.length ? 0 : 1);
})();
