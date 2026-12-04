'use strict';
/* ---------- application shell: sign-in, sidebar (one Sales group), router ---------- */
const rootEl = () => $('#root');
const NAV_SALES = [
  ['#sales/dashboard', 'Dashboard', 'orders.list'], ['#sales/customers', 'Customer List', null], ['#sales/new', 'New Sales Entry', 'orders.create'],
  ['#sales/orders', 'Order Status & Modifications', null], ['#sales/specs', 'Party-Wise Model Specifications', null]
];
let salesOpen = false;   /* every department starts collapsed; only one is open at a time (navSet) */
/** The single place that opens or closes a department: at most one group is open; null closes them all. */
function navSet(g) {
  $$('.nav-group').forEach((x) => { const o = x === g; x.classList.toggle('open', o); const b = $('button', x); if (b) b.setAttribute('aria-expanded', String(o)); });
  salesOpen = !!g && g.id === 'ng'; Object.keys(modOpen).forEach((k) => { modOpen[k] = false; }); if (g && g.id !== 'ng') modOpen[g.id.replace(/^ng-/, '')] = true;
}
const modOpen = {}; /* open/closed state of module groups registered through window.NAV_MODULES */
const navLinks = () => { const out = []; if (can('home.get') && tabOk('#home')) out.push('#home'); NAV_SALES.forEach((n) => { if ((!n[2] || can(n[2])) && tabOk(n[0])) out.push(n[0]); }); navModules().forEach((m) => { if (can(m.requires)) m.items.forEach((n) => { if (n[0] !== 'soon' && (!n[2] || can(n[2])) && tabOk(n[0])) out.push(n[0]); }); }); return out; };
const landing = () => {
  if (can('customers.list') && tabOk('#sales/customers')) return '#sales/customers';
  const first = navModules().filter((m) => can(m.requires)).map((m) => m.items.filter((i) => i[0] !== 'soon')[0]).filter((i) => i && tabOk(i[0]))[0];
  if (first) return first[0];
  const l = navLinks(); return l.filter((x) => x !== '#home')[0] || l[0] || '#settings/profile';
};

function showLogin(msg) {
  document.body.classList.remove('print-mode'); F = null;
  rootEl().innerHTML = '<div class="login"><form class="card stack" id="lg" autocomplete="on"><div><img class="logo" src="' + LOGO_URI + '" alt="VGSIPL"><div class="muted">Manufacturing ERP</div></div>' +
    (BOOT.order ? '<div class="banner">Sign in to open order <b class="mono">' + esc(BOOT.order) + '</b>.</div>' : '') + (msg ? '<div class="banner warn">' + esc(msg) + '</div>' : '') +
    fld('Email', 'email', '', { type: 'email', attrs: 'autocomplete="username"' }) + fld('Password', 'password', '', { type: 'password', attrs: 'autocomplete="current-password"' }) +
    '<div class="banner crit" id="lg-e" hidden></div><button class="btn primary" id="lg-go" style="height:34px;justify-content:center">Sign in</button><div class="small muted">Access is by invitation only. Your Super Admin sends the invitation to your email.</div></form></div>';
  const form = $('#lg');
  form.onsubmit = async (ev) => {
    ev.preventDefault(); const b = $('#lg-go'), e = $('#lg-e'); e.hidden = true; b.disabled = true;
    try { const r = await api('auth.login', { email: val(form, 'email'), password: val(form, 'password') }); S.token = r.token; S.user = r.user; store.set(r.token); await start(); }
    catch (err) { e.textContent = err.message; e.hidden = false; b.disabled = false; }
  };
  const em = $('[data-f="email"]', form); if (em) em.focus();
}

/** Department order the business approved: Sales first, then these. */
const NAV_ORDER = ['plan', 'rm', 'prod', 'pack', 'disp', 'fg'];
const navModules = () => (window.NAV_MODULES || []).slice().sort((x, y) => { const i = NAV_ORDER.indexOf(x.key), j = NAV_ORDER.indexOf(y.key); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j); });

if (!ICONS.lock) ICONS.lock = '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>';
/** Planning & Schedule is switched off by the Super Admin (Settings → Modules): the department stays visible but locked, and never expands. */
const planLocked = (m) => m.key === 'plan' && !!S.meta && S.meta.planning_enabled === false;
const lockedGroup = (m) => '<div class="nav-locked" id="ng-' + m.key + '-lock"><button type="button" class="nav-lock-b" data-locked="' + m.key + '" aria-disabled="true" aria-label="' + esc(m.label) + ', temporarily disabled" title="Temporarily disabled by the Super Admin">' + icon(NAV_ICON[m.key] || m.icon) + '<span class="t">' + esc(m.label) + '</span><span class="nav-lock-tag">Temporarily Disabled</span>' + icon('lock') + '</button></div>';
function renderChrome() {
  const u = S.user, adm = u.role === 'Admin', sup = !!u.is_super, forced = u.must_change_password;
  THEME.setCompany(S.meta && S.meta.theme); UI.load(u.user_id);
  const sbState = UI.sidebarState();
  const groupBtn = (id, key, label, ic, o) => '<button ' + (key ? 'data-ngb="' + key + '"' : 'id="ng-b"') + ' aria-expanded="' + o + '" aria-label="' + esc(label) + '">' + icon(ic) + '<span class="t">' + esc(label) + '</span>' + icon('chev').replace('<svg', '<svg class="chev"') + '</button>';
  rootEl().innerHTML = '<div class="app" id="app" data-sb="' + sbState + '"><aside class="sidebar" id="sb" aria-label="Main navigation"><div class="brand"><div class="brand-row"><img class="logo" src="' + LOGO_URI + '" alt="VGS"><span class="flow">FLOW</span></div><small>Manufacturing ERP</small></div><nav class="nav" aria-label="Main">' +
    (can('home.get') && tabOk('#home') ? '<a class="nav-home" href="#home" data-nav="#home" data-tip="Home">' + icon('home') + '<span class="t">Home</span></a>' : '') +
    (NAV_SALES.some((n) => (!n[2] || can(n[2])) && tabOk(n[0])) ? '<div class="nav-group' + (salesOpen ? ' open' : '') + '" id="ng">' + groupBtn('ng-b', '', 'Sales', 'sales', salesOpen) + '<div class="nav-sub">' +
    NAV_SALES.filter((n) => (!n[2] || can(n[2])) && tabOk(n[0])).map((n) => '<a href="' + n[0] + '" data-nav="' + n[0] + '">' + esc(n[1]) + '</a>').join('') + '</div></div>' : '') +
    navModules().filter((m) => (planLocked(m) ? m.items.some((n) => tabOk(n[0])) : can(m.requires) && m.items.some((n) => n[0] !== 'soon' && (!n[2] || can(n[2])) && tabOk(n[0])))).map((m) => { if (planLocked(m)) return lockedGroup(m); const o = modOpen[m.key] === true; return '<div class="nav-group' + (o ? ' open' : '') + '" id="ng-' + m.key + '">' + groupBtn('', m.key, m.label, NAV_ICON[m.key] || m.icon, o) + '<div class="nav-sub">' +
      m.items.filter((n) => (!n[2] || can(n[2])) && (n[0] === 'soon' || tabOk(n[0]))).map((n) => (n[0] === 'soon' ? '<span class="nav-soon" aria-disabled="true">' + esc(n[1]) + '<em>soon</em></span>' : '<a href="' + n[0] + '" data-nav="' + n[0] + '">' + esc(n[1]) + '</a>')).join('') + '</div></div>'; }).join('') + '</nav>' +
    '<div class="side-util">' +
    '<button class="su" id="sb-refresh" type="button" data-tip="Refresh data" aria-label="Refresh this screen">' + icon('refresh') + '<span class="t">Refresh</span><span class="su-note" id="rf-note"></span></button>' +
    '<button class="su" id="sb-settings" type="button" data-tip="Settings" aria-label="Settings">' + icon('gear') + '<span class="t">Settings</span></button>' +
    '<button class="su" id="sb-toggle" type="button" data-tip="' + (sbState === 'collapsed' ? 'Expand sidebar' : 'Collapse sidebar') + '" aria-label="' + (sbState === 'collapsed' ? 'Expand sidebar' : 'Collapse sidebar') + '" aria-pressed="' + (sbState === 'collapsed') + '">' + icon('collapse') + '<span class="t">Collapse</span></button></div>' +
    '<div class="side-foot">' + esc(S.meta.settings.company_name || 'VGSIPL') + (window.__PREVIEW ? ' · demo data' : '') + '</div></aside><div class="scrim" id="scrim"></div>' +
    '<div class="main"><header class="topbar"><button class="btn menu-btn" id="mb" aria-label="Open menu">' + icon('menu') + '</button><button class="tb-btn tb-collapse" id="tb-menu" type="button" aria-label="Collapse or expand the menu" title="Collapse or expand the menu">' + icon('menuleft') + '</button><span class="crumb" id="crumb"></span>' +
    (can('orders.list') || can('customers.list') ? '<div class="tb-search" id="tbs">' + icon('search') + '<input id="tbs-q" type="search" placeholder="Search orders, customers…" aria-label="Search orders and customers" autocomplete="off"><div class="tb-res" id="tbs-r" hidden></div></div>' : '<span class="grow"></span>') + '<div class="tb-right">' +
    '<div class="tb-nt"><button class="tb-btn" id="nt-b" aria-haspopup="true" aria-expanded="false" aria-label="Notifications">' + icon('bell') + '<span class="badge" id="nt-n" hidden></span></button><div class="notif" id="nt-m" hidden role="menu"></div></div>' +
    '<div class="user"><button id="ub" aria-haspopup="true" aria-expanded="false"><span class="avatar" aria-hidden="true">' + esc(String(u.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()) + '</span><span class="uname"><span class="un">' + esc(u.name) + '</span><span class="role">' + esc(u.role) + '</span></span>' + icon('chev').replace('<svg', '<svg width="13" height="13"') + '</button><div class="user-menu" id="um" hidden>' +
    '<a href="#settings">My settings</a><a href="#account/password">Change password</a>' + (sup ? '<hr><a href="#admin/access">User & Access Management</a>' : '') + (adm && (tabOk('#admin/settings') || tabOk('#admin/audit') || sup) ? '<hr>' + (tabOk('#admin/settings') ? '<a href="#admin/settings">Company settings</a>' : '') + (window.SETTINGS_LINKS || []).filter((l) => can(l.requires) && tabOk(l.href)).map((l) => '<a href="' + l.href + '">' + esc(l.label) + '</a>').join('') + (tabOk('#admin/audit') ? '<a href="#admin/audit">Audit trail</a>' : '') : '') + '<hr><button id="so">Sign out</button></div></div></div></header><main class="page" id="page"></main></div></div>';
  if ($('#ng-b')) $('#ng-b').onclick = () => { if (sbFlyoutClick($('#ng-b'))) return; navSet($('#ng').classList.contains('open') ? null : $('#ng')); };
  $$('[data-ngb]').forEach((b) => { b.onclick = () => { if (sbFlyoutClick(b)) return; const k = b.dataset.ngb, g = $('#ng-' + k), opening = !g.classList.contains('open'); navSet(opening ? g : null); const mod = (window.NAV_MODULES || []).filter((m) => m.key === k)[0]; if (opening && mod && mod.home && !mod.items.some((n) => n[0] === location.hash)) location.hash = mod.home; }; });
  $$('[data-locked]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); toast('Planning & Schedule is temporarily disabled.'); }; });
  $('#mb').onclick = () => sbDrawer(!$('#sb').classList.contains('open'));
  $('#tb-menu').onclick = () => { const t = $('#sb-toggle'); if (t) t.click(); };
  topSearchInit();
  const ub = $('#ub'), um = $('#um');
  ub.onclick = (e) => { e.stopPropagation(); um.hidden = !um.hidden; ub.setAttribute('aria-expanded', String(!um.hidden)); };
  um.onclick = () => { um.hidden = true; };
  document.addEventListener('click', (e) => { if (!e.target.closest('.user')) { const m = $('#um'); if (m) m.hidden = true; } });
  $('#so').onclick = async () => { try { await api('auth.logout', {}, { quiet: true }); } catch (e) { /* signing out locally is enough */ } S.token = null; S.user = null; S.meta = null; S.customers = null; store.set(null); UI.load(''); showLogin('You have been signed out.'); };
  $('#sb').addEventListener('click', (e) => { if (e.target.closest('a')) sbDrawer(false); });
  wireShellUi();
}

const CRUMBS = { 'home': 'Home › Command Centre', 'sales/dashboard': 'Sales › Dashboard', 'sales/customers': 'Sales › Customer List', 'sales/new': 'Sales › New Sales Entry', 'sales/orders': 'Sales › Order Status & Modifications', 'sales/specs': 'Sales › Party-Wise Model Specifications' };
function route() {
  if (!S.user) return;
  let h = (location.hash || '').replace(/^#/, ''); const page = $('#page');
  document.body.classList.remove('print-mode'); const pr = $('#printroot'); if (pr) pr.innerHTML = '';
  if (S.user.must_change_password && h !== 'account/password') { location.hash = '#account/password'; return; }
  if (!h) { location.hash = landing(); return; }
  if (!tabOk(h)) { if (!$('#page')) renderChrome(); $('#crumb').textContent = ''; $('#page').innerHTML = pageHead('No access', '') + '<div class="banner warn">You do not have access to this page. Ask the Super Admin if you need it.</div>'; markNav(h); return; }
  if (!$('#page')) renderChrome();
  const pg = $('#page'); let m;
  $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === '#' + h || (h === 'sales/orders' && false)));
  const nav = (key) => $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === '#' + key));
  if (F && !/^sales\/new$|^edit\/|^draft\//.test(h)) F = null;
  $('#crumb').textContent = CRUMBS[h] || '';
  window.scrollTo(0, 0);
  if (h === 'home') { if (can('home.get')) pageHome(pg); else location.hash = landing(); }
  else if (h === 'sales/dashboard') { if (can('orders.list')) pageSalesDashboard(pg); else location.hash = '#sales/customers'; }
  else if (h === 'sales/customers') pageCustomers(pg);
  else if (h === 'sales/new') { if (can('orders.create')) pageOrderForm(pg); else pg.innerHTML = pageHead('New Sales Entry', '') + '<div class="banner warn">Your role cannot create sales orders.</div>'; }
  else if ((m = /^draft\/(DRF-\d{4,})$/.exec(h))) { nav('sales/new'); $('#crumb').textContent = 'Sales › New Sales Entry › Draft ' + m[1]; if (can('orders.create')) pageOrderForm(pg, null, m[1]); else pg.innerHTML = pageHead('New Sales Entry', '') + '<div class="banner warn">Your role cannot create sales orders.</div>'; }
  else if (h === 'sales/orders') pageOrders(pg);
  else if (h === 'sales/specs') pageSpecs(pg);
  else if ((m = /^order\/(VGS-SO-\d{4}-\d{4,})$/.exec(h))) { nav('sales/orders'); $('#crumb').textContent = 'Sales › Order Status & Modifications › ' + m[1]; pageOrderDetail(pg, m[1]); }
  else if ((m = /^edit\/(VGS-SO-\d{4}-\d{4,})$/.exec(h))) { nav('sales/orders'); $('#crumb').textContent = 'Sales › Order Status & Modifications › Revise ' + m[1]; if (can('orders.update')) pageOrderForm(pg, m[1]); else pg.innerHTML = '<div class="banner warn">Your role cannot revise orders.</div>'; }
  else if ((m = /^print\/(VGS-SO-\d{4}-\d{4,})$/.exec(h))) { document.body.classList.add('print-mode'); pagePrint($('#printroot'), m[1]); }
  else if (/^settings(\/(profile|access|departments|display|appearance|formats|sidebar|modules|masters|notifications|account|master|connection|opening-stock))?$/.test(h)) { $('#crumb').textContent = 'Settings'; pageSettingsHub(pg, h.split('/')[1] || ''); }
  else if (h === 'account/password') pagePassword(pg, S.user.must_change_password);
  else if ((h === 'admin/access' || h === 'admin/users') && isSuper()) { $('#crumb').textContent = 'Settings › User & Access Management'; pageAccess(pg); }
  else if (h === 'admin/settings' && isAdmin()) pageSettings(pg);
  else if (h === 'admin/audit' && isAdmin()) pageAudit(pg);
  else {
    let hook = null; (window.ROUTE_HOOKS || []).some((f) => (hook = f(h, pg)));
    if (hook) { nav(hook.nav); $('#crumb').textContent = hook.crumb || ''; hook.run(); }
    else pg.innerHTML = pageHead('Not found', '') + '<div class="banner warn">There is no such page. Use the menu on the left.</div>';
  }
  markNav(h);
}

async function start() {
  try { S.meta = await api('meta.get'); } catch (e) { S.token = null; store.set(null); showLogin(e.code === 'UNAUTHENTICATED' ? '' : e.message); return; }
  S.user = S.meta.user; S.customers = null; renderChrome();
  if (BOOT.order && S.meta.can.indexOf('orders.get') >= 0) { location.hash = '#order/' + BOOT.order; BOOT.order = ''; }
  else if (!location.hash || location.hash === '#') location.hash = landing();
  route();
}
window.addEventListener('hashchange', hashGuarded);
const boot = async () => {
  if (BOOT.activate) { showActivate(); return; }
  S.token = store.get();
  if (S.token) await start(); else showLogin('');
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
