'use strict';
/* ---------- application shell: sign-in, sidebar (one Sales group), router ---------- */
const rootEl = () => $('#root');
const NAV_SALES = [
  ['#sales/customers', 'Customer List', null], ['#sales/new', 'New Sales Entry', 'orders.create'],
  ['#sales/orders', 'Order Status & Modifications', null], ['#sales/specs', 'Party-Wise Model Specifications', null]
];
let salesOpen = true;
const modOpen = {}; /* open/closed state of module groups registered through window.NAV_MODULES */
const landing = () => (can('customers.list') ? '#sales/customers' : ((window.NAV_MODULES || []).map((m) => m.items.filter((i) => i[0] !== 'soon')[0]).filter((i, k) => i && can(window.NAV_MODULES[k].requires))[0] || ['#sales/customers'])[0]);

function showLogin(msg) {
  document.body.classList.remove('print-mode'); F = null;
  rootEl().innerHTML = '<div class="login"><form class="card stack" id="lg" autocomplete="on"><div><div class="wm">VGS<b>IPL</b></div><div class="muted">Sales Management</div></div>' +
    (BOOT.order ? '<div class="banner">Sign in to open order <b class="mono">' + esc(BOOT.order) + '</b>.</div>' : '') + (msg ? '<div class="banner warn">' + esc(msg) + '</div>' : '') +
    fld('Email', 'email', '', { type: 'email', attrs: 'autocomplete="username"' }) + fld('Password', 'password', '', { type: 'password', attrs: 'autocomplete="current-password"' }) +
    '<div class="banner crit" id="lg-e" hidden></div><button class="btn primary" id="lg-go" style="height:34px;justify-content:center">Sign in</button><div class="small muted">Accounts are created by an administrator.</div></form></div>';
  const form = $('#lg');
  form.onsubmit = async (ev) => {
    ev.preventDefault(); const b = $('#lg-go'), e = $('#lg-e'); e.hidden = true; b.disabled = true;
    try { const r = await api('auth.login', { email: val(form, 'email'), password: val(form, 'password') }); S.token = r.token; S.user = r.user; store.set(r.token); await start(); }
    catch (err) { e.textContent = err.message; e.hidden = false; b.disabled = false; }
  };
  const em = $('[data-f="email"]', form); if (em) em.focus();
}

function renderChrome() {
  const u = S.user, adm = u.role === 'Admin', forced = u.must_change_password;
  rootEl().innerHTML = '<div class="app"><aside class="sidebar" id="sb"><div class="brand"><span class="wm">VGS<b>IPL</b></span><small>Manufacturing ERP</small></div><nav class="nav" aria-label="Main">' +
    (can('customers.list') ? '<div class="nav-group' + (salesOpen ? ' open' : '') + '" id="ng"><button id="ng-b" aria-expanded="' + salesOpen + '">' + icon('sales') + 'Sales' + icon('chev').replace('<svg', '<svg class="chev"') + '</button><div class="nav-sub">' +
    NAV_SALES.filter((n) => !n[2] || can(n[2])).map((n) => '<a href="' + n[0] + '" data-nav="' + n[0] + '">' + esc(n[1]) + '</a>').join('') + '</div></div>' : '') +
    (window.NAV_MODULES || []).filter((m) => can(m.requires)).map((m) => { const o = modOpen[m.key] !== false; return '<div class="nav-group' + (o ? ' open' : '') + '" id="ng-' + m.key + '"><button data-ngb="' + m.key + '" aria-expanded="' + o + '">' + icon(m.icon) + esc(m.label) + icon('chev').replace('<svg', '<svg class="chev"') + '</button><div class="nav-sub">' +
      m.items.map((n) => (n[0] === 'soon' ? '<span class="nav-soon" aria-disabled="true">' + esc(n[1]) + '<em>soon</em></span>' : '<a href="' + n[0] + '" data-nav="' + n[0] + '">' + esc(n[1]) + '</a>')).join('') + '</div></div>'; }).join('') + '</nav>' +
    '<div class="side-foot">' + esc(S.meta.settings.company_name || 'VGSIPL') + '</div></aside>' +
    '<div class="main"><header class="topbar"><button class="btn menu-btn" id="mb" aria-label="Menu">' + icon('menu') + '</button><span class="crumb" id="crumb"></span>' +
    '<div class="user"><button id="ub" aria-haspopup="true" aria-expanded="false"><span>' + esc(u.name) + '</span><span class="role">' + esc(u.role) + '</span>' + icon('chev').replace('<svg', '<svg width="13" height="13"') + '</button><div class="user-menu" id="um" hidden>' +
    '<a href="#account/password">Change password</a>' + (adm ? '<hr><a href="#admin/users">Users & roles</a><a href="#admin/settings">Company settings</a><a href="#admin/audit">Audit trail</a>' : '') + '<hr><button id="so">Sign out</button></div></div></header><main class="page" id="page"></main></div></div>';
  if ($('#ng-b')) $('#ng-b').onclick = () => { salesOpen = !salesOpen; $('#ng').classList.toggle('open', salesOpen); $('#ng-b').setAttribute('aria-expanded', salesOpen); };
  $$('[data-ngb]').forEach((b) => { b.onclick = () => { const k = b.dataset.ngb; modOpen[k] = modOpen[k] === false; $('#ng-' + k).classList.toggle('open', modOpen[k] !== false); b.setAttribute('aria-expanded', String(modOpen[k] !== false)); const mod = (window.NAV_MODULES || []).filter((m) => m.key === k)[0]; if (modOpen[k] !== false && mod && mod.home && !mod.items.some((n) => n[0] === location.hash)) location.hash = mod.home; }; });
  $('#mb').onclick = () => $('#sb').classList.toggle('open');
  const ub = $('#ub'), um = $('#um');
  ub.onclick = (e) => { e.stopPropagation(); um.hidden = !um.hidden; ub.setAttribute('aria-expanded', String(!um.hidden)); };
  um.onclick = () => { um.hidden = true; };
  document.addEventListener('click', (e) => { if (!e.target.closest('.user')) { const m = $('#um'); if (m) m.hidden = true; } });
  $('#so').onclick = async () => { try { await api('auth.logout', {}, { quiet: true }); } catch (e) { /* signing out locally is enough */ } S.token = null; S.user = null; S.meta = null; S.customers = null; store.set(null); showLogin('You have been signed out.'); };
  $('#sb').addEventListener('click', (e) => { if (e.target.closest('a')) $('#sb').classList.remove('open'); });
}

const CRUMBS = { 'sales/customers': 'Sales › Customer List', 'sales/new': 'Sales › New Sales Entry', 'sales/orders': 'Sales › Order Status & Modifications', 'sales/specs': 'Sales › Party-Wise Model Specifications' };
function route() {
  if (!S.user) return;
  let h = (location.hash || '').replace(/^#/, ''); const page = $('#page');
  document.body.classList.remove('print-mode'); const pr = $('#printroot'); if (pr) pr.innerHTML = '';
  if (S.user.must_change_password && h !== 'account/password') { location.hash = '#account/password'; return; }
  if (!h) { location.hash = landing(); return; }
  if (!$('#page')) renderChrome();
  const pg = $('#page'); let m;
  $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === '#' + h || (h === 'sales/orders' && false)));
  const nav = (key) => $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === '#' + key));
  if (F && !/^sales\/new$|^edit\//.test(h)) F = null;
  $('#crumb').textContent = CRUMBS[h] || '';
  window.scrollTo(0, 0);
  if (h === 'sales/customers') pageCustomers(pg);
  else if (h === 'sales/new') { if (can('orders.create')) pageOrderForm(pg); else pg.innerHTML = pageHead('New Sales Entry', '') + '<div class="banner warn">Your role cannot create sales orders.</div>'; }
  else if (h === 'sales/orders') pageOrders(pg);
  else if (h === 'sales/specs') pageSpecs(pg);
  else if ((m = /^order\/(VGS-SO-\d{4}-\d{4,})$/.exec(h))) { nav('sales/orders'); $('#crumb').textContent = 'Sales › Order Status & Modifications › ' + m[1]; pageOrderDetail(pg, m[1]); }
  else if ((m = /^edit\/(VGS-SO-\d{4}-\d{4,})$/.exec(h))) { nav('sales/orders'); $('#crumb').textContent = 'Sales › Order Status & Modifications › Revise ' + m[1]; if (can('orders.update')) pageOrderForm(pg, m[1]); else pg.innerHTML = '<div class="banner warn">Your role cannot revise orders.</div>'; }
  else if ((m = /^print\/(VGS-SO-\d{4}-\d{4,})$/.exec(h))) { document.body.classList.add('print-mode'); pagePrint($('#printroot'), m[1]); }
  else if (h === 'account/password') pagePassword(pg, S.user.must_change_password);
  else if (h === 'admin/users' && isAdmin()) pageUsers(pg);
  else if (h === 'admin/settings' && isAdmin()) pageSettings(pg);
  else if (h === 'admin/audit' && isAdmin()) pageAudit(pg);
  else {
    let hook = null; (window.ROUTE_HOOKS || []).some((f) => (hook = f(h, pg)));
    if (hook) { nav(hook.nav); $('#crumb').textContent = hook.crumb || ''; hook.run(); }
    else pg.innerHTML = pageHead('Not found', '') + '<div class="banner warn">There is no such page. Use the menu on the left.</div>';
  }
}

async function start() {
  try { S.meta = await api('meta.get'); } catch (e) { S.token = null; store.set(null); showLogin(e.code === 'UNAUTHENTICATED' ? '' : e.message); return; }
  S.user = S.meta.user; S.customers = null; renderChrome();
  if (BOOT.order && S.meta.can.indexOf('orders.get') >= 0) { location.hash = '#order/' + BOOT.order; BOOT.order = ''; }
  else if (!location.hash || location.hash === '#') location.hash = landing();
  route();
}
window.addEventListener('hashchange', route);
const boot = async () => {
  S.token = store.get();
  if (S.token) await start(); else showLogin('');
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
