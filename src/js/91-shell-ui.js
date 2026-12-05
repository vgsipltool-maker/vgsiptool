'use strict';
/* ---------- shell controls: collapsible sidebar (expanded / collapsed rail with flyouts / mobile drawer), Refresh, notifications bell, Settings ---------- */
Object.assign(ICONS, {
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>', upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2M3 12A9 9 0 0 1 18.5 5.8"/><path d="M18.5 2v4h-4M5.5 22v-4h4"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>',
  collapse: '<path d="M11 17l-5-5 5-5M18 17l-5-5 5-5"/>',
  layers: '<path d="M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  truck: '<path d="M1 3h15v13H1zM16 8h4l3 3v5h-7zM5.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/>',
  store: '<path d="M3 9l1-5h16l1 5M3 9v11h18V9M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M9 20v-5h6v5"/>',
  plan: ICONS.plan || '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'
});
/** Every department gets its own icon, so the collapsed rail can be read at a glance. */
const NAV_ICON = { rm: 'layers', disp: 'truck', fg: 'store' };

const SB = { pageDirty: false, refreshing: false, flyT: null };
const sbIsDesktop = () => window.matchMedia('(min-width: 901px)').matches;
const sbCollapsed = () => { const a = $('#app'); return !!a && a.dataset.sb === 'collapsed' && sbIsDesktop(); };

/* ---------- sidebar ---------- */
function sbDrawer(open) {
  const sb = $('#sb'), a = $('#app'); if (!sb) return;
  sb.classList.toggle('open', !!open); if (a) a.classList.toggle('drawer-open', !!open);
  const mb = $('#mb'); if (mb) { mb.setAttribute('aria-expanded', String(!!open)); }
  if (open) { const f = $('a, button', sb); if (f && f.focus) f.focus(); }
}
function sbSet(state) {
  const a = $('#app'); if (!a) return; a.dataset.sb = state; UI.saveSidebar(state); sbCloseFlyout();
  const t = $('#sb-toggle'), lbl = state === 'collapsed' ? 'Expand sidebar' : 'Collapse sidebar';
  if (t) { t.setAttribute('aria-pressed', String(state === 'collapsed')); t.setAttribute('aria-label', lbl); t.dataset.tip = lbl; const tt = $('.t', t); if (tt) tt.textContent = state === 'collapsed' ? 'Expand' : 'Collapse'; }
}
function sbCloseFlyout() { clearTimeout(SB.flyT); const f = $('#flyout'); if (f) f.remove(); SB.flyBtn = null; }
function sbSchedule() { clearTimeout(SB.flyT); SB.flyT = setTimeout(sbCloseFlyout, 180); }
function sbOpenFlyout(btn) {
  if (!sbCollapsed()) return; clearTimeout(SB.flyT);
  if (SB.flyBtn === btn && $('#flyout')) return;
  sbCloseFlyout(); SB.flyBtn = btn;
  const grp = btn.closest('.nav-group'), sub = $('.nav-sub', grp); if (!sub) return;
  const f = document.createElement('div'); f.className = 'flyout'; f.id = 'flyout'; f.setAttribute('role', 'menu'); f.setAttribute('aria-label', btn.getAttribute('aria-label'));
  f.innerHTML = '<h4>' + esc(btn.getAttribute('aria-label')) + '</h4>' + sub.innerHTML; document.body.appendChild(f);
  const r = btn.getBoundingClientRect(); f.style.left = (r.right + 6) + 'px'; f.style.top = Math.max(8, Math.min(r.top, window.innerHeight - f.offsetHeight - 8)) + 'px';
  f.onmouseenter = () => clearTimeout(SB.flyT); f.onmouseleave = sbSchedule; f.addEventListener('click', (e) => { if (e.target.closest('a')) sbCloseFlyout(); });
}
/** In the collapsed rail a department button opens its flyout instead of expanding. Returns true when it handled the click. */
function sbFlyoutClick(btn) { if (!sbCollapsed()) return false; if (SB.flyBtn === btn && $('#flyout')) sbCloseFlyout(); else sbOpenFlyout(btn); return true; }

/** Marks the current page's link, the department that holds it, and (if chosen in Settings) opens that department. */
function markNav(h) {
  $$('.nav-group').forEach((g) => g.classList.toggle('has-on', !!$('a.on', g)));
  const on = $('.nav-sub a.on'); const g = on && on.closest('.nav-group');
  /* Home, Settings and any page outside a department close everything; a department page opens only its own department (if the user keeps "open the department of the page I am on" on). */
  if (!g) navSet(null); else if (UI.get().sbAuto) { if (!g.classList.contains('open') || $$('.nav-group.open').length > 1) navSet(g); }
  const st = $('#sb-settings'); if (st) st.classList.toggle('on', /^settings(\/|$)/.test(h || ''));
  SB.pageDirty = false; sbCloseFlyout();
}

function wireShellUi() {
  const rf = $('#sb-refresh'), st = $('#sb-settings'), tg = $('#sb-toggle'), sc = $('#scrim');
  rf.onclick = () => refreshActive();
  st.onclick = () => { sbDrawer(false); location.hash = '#settings'; };
  tg.onclick = () => sbSet(sbCollapsed() || $('#app').dataset.sb === 'collapsed' ? 'expanded' : 'collapsed');
  sc.onclick = () => sbDrawer(false);
  $$('.nav-group > button').forEach((b) => { b.addEventListener('mouseenter', () => sbOpenFlyout(b)); b.addEventListener('mouseleave', sbSchedule); b.addEventListener('focus', () => { if (sbCollapsed()) sbOpenFlyout(b); }); });
  const nb = $('#nt-b'), nm = $('#nt-m');
  nb.onclick = (e) => { e.stopPropagation(); nm.hidden = !nm.hidden; nb.setAttribute('aria-expanded', String(!nm.hidden)); if (!nm.hidden) notifRefresh(); };
  nm.onclick = (e) => { if (e.target.closest('a')) nm.hidden = true; };
  notifRefresh();
}
if (!window.__shellUiBound) {
  window.__shellUiBound = true;
  document.addEventListener('click', (e) => {
    const nm = $('#nt-m'); if (nm && !e.target.closest('.tb-nt')) { nm.hidden = true; const b = $('#nt-b'); if (b) b.setAttribute('aria-expanded', 'false'); }
    if (!e.target.closest('.flyout') && !e.target.closest('.nav-group > button')) sbCloseFlyout();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { sbCloseFlyout(); const sb = $('#sb'); if (sb && sb.classList.contains('open')) sbDrawer(false); const nm = $('#nt-m'); if (nm) nm.hidden = true; } });
  window.addEventListener('resize', () => { sbCloseFlyout(); if (sbIsDesktop()) sbDrawer(false); });
  /* a screen counts as "being edited" when someone types in a form field (search boxes and filters do not count) */
  const mark = (e) => { const t = e.target; if (!t || !t.closest || !t.closest('#page')) return; if (t.closest('.toolbar, .fg-filters, .filters, thead, .seg, [type=search], .no-dirty')) return; SB.pageDirty = true; };
  document.addEventListener('input', mark, true); document.addEventListener('change', mark, true);
}

/* ---------- Refresh ---------- */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle(max) { const t0 = Date.now(); let calm = 0; while (Date.now() - t0 < (max || 10000)) { await wait(120); if (!S.inflight && !$('#page .loading')) { if (++calm >= 2) return; } else calm = 0; } }
const hhmm = () => { const d = new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); };
async function refreshActive() {
  if (SB.refreshing || !S.user) return; SB.refreshing = true;
  const btn = $('#sb-refresh'), note = $('#rf-note'); if (btn) { btn.classList.add('busy'); btn.disabled = true; btn.setAttribute('aria-busy', 'true'); } if (note) note.textContent = 'Refreshing…';
  const demo = window.__PREVIEW ? ' (demo data kept in this browser)' : '';
  try {
    /* 1. ask the server first: if it cannot be reached, nothing on screen is touched */
    const meta = await api('meta.get', {}, { quiet: false });
    S.meta = meta; S.user = meta.user; S.customers = null;
    const h = (location.hash || '').replace(/^#/, ''), pg = $('#page');
    const editing = SB.pageDirty || !!$('.overlay') || (F && /^sales\/new$|^edit\/|^draft\//.test(h));
    if (editing) {
      toast('Latest reference data loaded. This screen was not redrawn, so what you have typed is safe.' + demo);
    } else if (pg) {
      /* 2. redraw the active screen; keep the old nodes aside so they can be put back if the new data fails to load */
      const y = window.scrollY, old = document.createDocumentFragment(); while (pg.firstChild) old.appendChild(pg.firstChild);
      S.netFail = false; route(); await settle();
      if (S.netFail) { pg.innerHTML = ''; pg.appendChild(old); toast('The server stopped answering while the screen reloaded. Showing the data from before.' + demo, 'err'); if (note) note.textContent = 'Failed'; SB.pageDirty = false; return; }
      window.scrollTo(0, y); toast('Screen refreshed' + demo);
    }
    if (note) note.textContent = hhmm(); if (btn) btn.title = 'Last refreshed at ' + hhmm();
    notifRefresh();
  } catch (e) {
    if (e && e.code === 'UNAUTHENTICATED') return;
    if (note) note.textContent = 'Failed';
    toast('Could not refresh: ' + (e && e.message ? e.message : 'the server did not answer') + ' The screen still shows the data loaded before.', 'err');
  } finally { SB.refreshing = false; const b = $('#sb-refresh'); if (b) { b.classList.remove('busy'); b.disabled = false; b.removeAttribute('aria-busy'); } }
}

/* ---------- notifications: counts that need someone's attention, from records the person is allowed to see ---------- */
async function notifRefresh() {
  const pref = UI.get().notif, items = [];
  const add = (n, text, href) => { if (n > 0) items.push({ n, text, href }); };
  try {
    if (isSuper()) {
      const a = await api('access.securityAlerts', {}, { quiet: true });
      a.rows.forEach((r) => add(1, 'Download blocked: ' + (r.user || 'Unknown user') + (r.email ? ' (' + r.email + ')' : '') + ' attempted “' + (r.file || 'requested file') + '” at ' + fmtTs(r.timestamp), '#settings/access'));
    }
    if (pref.revisions && can('orders.list')) { const r = await api('orders.list', {}, { quiet: true }); add(r.orders.filter((o) => o.revision_pending).length, 'order(s) revised after handover, waiting for production to acknowledge', '#sales/orders'); }
    if (pref.rm && can('rm.stock.dashboard')) { const d = await api('rm.stock.dashboard', {}, { quiet: true }); add(d.cards.shortages, 'material shortage(s) against open orders', '#rm/dashboard'); add(d.cards.pending_qc, 'batch(es) waiting for a quality check', '#rm/dashboard'); }
    if (pref.fg && can('plan.fg.recon')) { const d = await api('plan.fg.recon', {}, { quiet: true }); add(d.open + d.derived, 'finished-goods reservation(s) need a stock state confirmed', '#plan/orders'); }
  } catch (e) { return; }
  const total = items.reduce((a, i) => a + i.n, 0), badge = $('#nt-n'), nm = $('#nt-m'); if (!badge || !nm) return;
  badge.hidden = !total; badge.textContent = total > 99 ? '99+' : String(total);
  nm.innerHTML = items.length ? items.map((i) => '<a href="' + i.href + '">' + (i.n > 1 ? '<b>' + i.n + '</b> ' : '') + esc(i.text) + '</a>').join('') : '<div class="empty-n">Nothing needs attention right now.</div>';
}

/* ---------- Settings ---------- */
const PERM_ROWS = [
  ['Sales', 'customers.save', 'Add and edit customers'], ['Sales', 'customers.revealAccount', 'See customer bank account numbers'], ['Sales', 'orders.create', 'Create sales orders'], ['Sales', 'orders.update', 'Revise sales orders'], ['Sales', 'orders.cancel', 'Cancel sales orders'],
  ['Sales', 'orders.sendToProduction', 'Send orders to production'], ['Sales', 'specs.update', 'Update saved model specifications'],
  ['Planning', 'plan.orders', 'View order planning'], ['Planning', 'plan.fg.allocate', 'Reserve finished goods for orders'], ['Planning', 'plan.fg.reconcile', 'Confirm finished-goods stock states'],
  ['Raw Material', 'rm.stock.register', 'View material stock'], ['Raw Material', 'rm.inwards.create', 'Record material received'], ['Raw Material', 'rm.issues.create', 'Issue material to a department'],
  ['Production & Packing', 'prod.resin.report', 'View production reports'], ['Production & Packing', 'pack.save', 'Record packing'], ['Production & Packing', 'disp.confirm', 'Confirm dispatch'],
  ['Finished Goods', 'fg.register', 'View the Master Stock Register'], ['Finished Goods', 'fga.register', 'View stock adjustments'], ['Finished Goods', 'fgv.status', 'Stock verification'],
  ['Administration', 'users.save', 'Manage users and roles'], ['Administration', 'settings.save', 'Change company settings'], ['Administration', 'audit.list', 'View the audit trail']
];
const setRadio = (name, cur, opts) => '<div class="set-opts" role="radiogroup">' + opts.map((o) => '<label><input type="radio" name="' + name + '" value="' + esc(o[0]) + '"' + (String(cur) === String(o[0]) ? ' checked' : '') + '> ' + esc(o[1]) + '</label>').join('') + '</div>';
const setPanel = (title, sub, body) => '<div class="panel"><div class="ph"><h3>' + esc(title) + '</h3>' + (sub ? '<span class="muted small">' + sub + '</span>' : '') + '</div><div class="pb">' + body + '</div></div>';

const SET_CARDS = [
  ['profile', 'User Profile', 'View and update your profile information, email and personal details.', 'users'],
  ['access', 'My Access', 'See the modules, screens and actions your account is allowed to use.', 'check'],
  ['display', 'Display Preferences', 'Set your default view, table density and list behavior.', 'eye'],
  ['appearance', 'Appearance & Theme', 'Choose the system theme and visual preferences.', 'palette'],
  ['formats', 'Date & Number Format', 'Configure how dates, numbers and CBM are displayed.', 'calendar'],
  ['sidebar', 'Sidebar Preferences', 'Customize the navigation behavior and collapsed state.', 'menuleft'],
  ['notifications', 'Notifications', 'Choose which updates and alerts you want to receive.', 'bell'],
  ['account', 'Account & Session', 'Manage account security, active sessions and sign-out options.', 'clip'],
  ['modules', 'Modules', 'Enable or disable optional modules such as Planning & Schedule. Super Admin only.', 'plan', 'super'],
  ['useraccess', 'User & Access Management', 'Invite employees by email and control which modules, screens and actions each person can use. Super Admin only.', 'users', 'super', '#admin/access'],
  ['opening-stock', 'Opening Stock Import', 'Upload and preview 1 December opening stock for Raw Material and Finished Goods. Super Admin only.', 'upload', 'super'],
  ['masters', 'Masters & Dropdowns', 'Manage material categories and the dropdown lists used by Raw Material. Needs the Categories permission.', 'list', 'cat'],
  ['master', 'Master Data', 'Maintain core reference data used across Sales, Production, Packing, Dispatch and Finished Goods.', 'list', 'admin'],
  ['connection', 'Backend Connection', 'View and manage the backend connection and synchronization status.', 'send', 'admin']
];
const setCard = (c) => '<a class="set-card" href="' + (c[5] || '#settings/' + c[0]) + '" data-sec="' + c[0] + '"><span class="set-ic">' + icon(c[3]) + '</span><span class="set-tx"><b>' + esc(c[1]) + '</b><span>' + esc(c[2]) + '</span></span><span class="set-go">' + icon('arrow') + '</span></a>';
async function pageSettingsHub(root, sec) {
  const adm = isAdmin();
  if (!sec) {
    $('#crumb').textContent = 'Settings';
    root.innerHTML = pageHead('Settings', 'Manage your account, access, preferences and system configuration.') +
      '<div class="set-home"><section aria-labelledby="sh-u"><h2 class="set-h" id="sh-u">User Settings</h2><div class="set-grid g3">' + SET_CARDS.filter((c) => !c[4] && (c[0] !== 'access' || true)).map(setCard).join('') + '</div></section>' +
      (adm || isSuper() || can('rm.cat.save') ? '<section aria-labelledby="sh-a"><h2 class="set-h" id="sh-a">Administration</h2><div class="set-grid g2">' + SET_CARDS.filter((c) => (c[4] === 'admin' && adm) || (c[4] === 'super' && isSuper()) || (c[4] === 'cat' && (adm || isSuper() || can('rm.cat.save')))).map(setCard).join('') + '</div></section>' : '') + '</div>';
    return;
  }
  const card = SET_CARDS.filter((c) => c[0] === sec && !c[5] && (!c[4] || (c[4] === 'super' ? isSuper() : c[4] === 'cat' ? can('rm.cat.save') : adm)))[0] || SET_CARDS[0]; sec = card[0];
  $('#crumb').textContent = 'Settings › ' + card[1];
  root.innerHTML = '<nav class="set-crumb" aria-label="Breadcrumb"><a href="#settings">Settings</a><span aria-hidden="true">/</span><span aria-current="page">' + esc(card[1]) + '</span></nav>' +
    pageHead(card[1], card[2], '<a class="btn" href="#settings" id="set-back">' + icon('back') + 'Back to Settings</a>') +
    '<div id="set-body" class="set-body loading">Loading…</div>';
  const body = $('#set-body', root); body.className = 'set-body';
  const draw = { profile: setProfile, access: setAccess, 'opening-stock': setOpeningStock, display: setDisplay, appearance: setAppearance, formats: setFormats, sidebar: setSidebar, modules: setModules, masters: setMasters, notifications: setNotifications, account: setAccount, master: setMaster, connection: setConnection }[sec];
  await draw(body);
}
async function setOpeningStock(body) {
  body.innerHTML = setPanel('Opening Stock Import', 'Super Admin only · opening date 1 December', '<div class="grid"><div class="f"><label>Stock type</label><select id="os-type"><option>Raw Material</option><option>Finished Goods</option></select></div><div class="f"><label>Opening date</label><input id="os-date" type="date" value="2026-12-01"></div><div class="f span2"><label>CSV file</label><input id="os-file" type="file" accept=".csv,text/csv"><div class="muted small">Upload the prepared CSV to preview its rows before posting.</div></div></div><div class="row" style="margin-top:12px"><button class="btn" id="os-template">Download CSV template</button><span class="muted small">No stock is changed during preview.</span></div><div id="os-preview" class="panel" style="margin-top:14px"><div class="pb muted">Choose a CSV file to preview it.</div></div>');
  const preview = $('#os-preview', body), file = $('#os-file', body);
  $('#os-template', body).onclick = () => { const type = $('#os-type', body).value, headers = type === 'Finished Goods' ? ['party_name','model_name','component','length_mm','width_mm','thickness_mm','distributor','flute','bucket','location','pcs'] : ['Material Code','Material Name','Category','Specification / Grade','GSM','Brand / Company','Location','Store Location','Batch / Lot No.','Opening Stock Date','Packaging Type','No. of Packages','Approx. Qty per Package','Opening Stock Qty','Unit','Rate per Unit (₹)','Total Stock Value (₹)']; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([headers.join(',') + '\n'], { type: 'text/csv;charset=utf-8' })); a.download = type.toLowerCase().replace(/ /g, '-') + '-opening-stock-template.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  file.onchange = () => { const f = file.files && file.files[0]; if (!f) return; const reader = new FileReader(); reader.onload = () => { const raw = String(reader.result || ''), sep = raw.indexOf('\t') >= 0 ? '\t' : ',', lines = raw.split(/\r?\n/).filter(Boolean), cells = lines.slice(0, 101).map((r) => r.split(sep)), type = $('#os-type', body).value; const heads = cells[0].map((x) => x.trim().toLowerCase().replace(/[.\/₹]/g, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '')), rows = lines.slice(1).map((line) => { const v = line.split(sep), o = {}; heads.forEach((h, i) => o[h] = (v[i] || '').trim()); return type === 'Raw Material' ? { material_code: o.material_code, material_name: o.material_name, specification: o.specification_grade, gsm: o.gsm, brand: o.brand_company, unit: o.unit || o.unit_1, quantity: (o.opening_stock_qty || '').replace(/,/g, ''), packages: (o.no_of_packages || '').replace(/,/g, ''), qty_per_package: (o.approx_qty_per_package || '').replace(/,/g, ''), batch_no: o.batch_lot_no, location: o.location || o.store_location || 'Stores', effective_date: o.opening_stock_date, remarks: 'Opening stock import; rate ' + (o.rate_per_unit || '') + '; value ' + (o.total_stock_value || '') } : o; }); const post = type === 'Raw Material' ? '<button class="btn primary" id="os-post">Post opening stock</button>' : '<span class="muted small">Finished Goods posting will be enabled with its ledger importer.</span>'; preview.innerHTML = '<div class="ph"><h3>Preview</h3><span class="muted small">' + Math.max(0, lines.length - 1) + ' row(s) shown</span></div><div class="pb tbl-wrap"><table class="t"><tbody>' + cells.map((r) => '<tr>' + r.map((x) => '<td>' + esc(x.trim()) + '</td>').join('') + '</tr>').join('') + '</tbody></table>' + post + '</div>'; if (type === 'Raw Material') $('#os-post', preview).onclick = async () => { try { const a = await api('rm.opening.import', { opening_date: $('#os-date', body).value, request_id: 'OPEN-' + Date.now(), rows }); toast('Opening stock posted: ' + (a.posted || 0) + ' row(s)', 'ok'); } catch (e) { toast(e.message, 'err'); } }; }; reader.readAsText(f); };
}
async function setProfile(body) {
  const u = S.user;
  body.innerHTML = setPanel('User profile', '', '<dl class="set-kv"><dt>Name</dt><dd><div class="row"><input id="pf-name" value="' + esc(u.name) + '" maxlength="100" style="max-width:300px" aria-label="Your name"><button class="btn primary" id="pf-save">Save name</button></div><div class="err small" id="pf-err" style="color:var(--crit)"></div></dd>' +
    '<dt>Email (sign-in)</dt><dd>' + esc(u.email) + '</dd><dt>Role</dt><dd>' + esc(u.role) + '</dd><dt>User ID</dt><dd class="mono">' + esc(u.user_id) + '</dd></dl><p class="muted small" style="margin-bottom:0">Your email and role are changed by an administrator.</p>');
  $('#pf-save', body).onclick = async () => {
    $('#pf-err', body).textContent = ''; try { const r = await api('profile.save', { name: $('#pf-name', body).value }); S.user = r.user; S.meta.user = r.user; toast(r.changed ? 'Name saved' : 'Nothing changed'); const ub = $('#ub span'); if (ub) ub.textContent = r.user.name; }
    catch (e) { $('#pf-err', body).textContent = (e.details && e.details[0] && e.details[0].message) || e.message; }
  };
}
async function setAccess(body) {
  const g = S.meta.grants || {}, t = S.meta.tabs || {}, LV = { v: 'View', c: 'Create', e: 'Edit', x: 'Export / Download', r: 'Cancel / Reverse' }, groups = {};
  Object.keys(t).forEach((k) => { if (tabLv(k)) (groups[t[k].module] = groups[t[k].module] || []).push(k); });
  const names = { home: 'Home / Command Centre', sales: 'Sales', plan: 'Planning & Schedule', rm: 'Raw Material', prod: 'Production & Reports', pack: 'Packing Department', disp: 'Dispatch Department', fg: 'Finished Goods Department', settings: 'Settings' };
  const rows = Object.keys(groups).map((m) => '<tr><td colspan="2" class="muted small" style="background:var(--surface-2);font-weight:600">' + esc(names[m] || m) + '</td></tr>' + groups[m].map((k) => '<tr><td>' + esc(t[k].label) + '</td><td>' + tabLv(k).split('').map((l) => '<span class="pill ' + (l === 'v' ? '' : 'ok') + '" style="margin-right:4px">' + esc(LV[l] || l) + '</span>').join('') + '</td></tr>').join('')).join('');
  body.innerHTML = setPanel(isSuper() ? 'Your access (Super Admin)' : 'What your account can use', isSuper() ? 'Full access to everything' : 'Set by the Super Admin', (isSuper() ? '<p>You hold every permission. People are invited and their access is set in <a href="#admin/access">User &amp; Access Management</a>.</p>' : (rows ? '<div class="tbl-wrap"><table class="t perm-t"><thead><tr><th>Screen</th><th>What you can do</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<p class="muted">No screens have been assigned to your account yet. My Profile and password settings are always available.</p>')) + '<p class="muted small" style="margin-bottom:0">Only the Super Admin can change this. Ask them if you need more access.</p>');
}
async function setDisplay(body) {
  const p = UI.get();
  body.innerHTML = setPanel('Display preferences', 'Saved in this browser for your sign-in', '<div class="stack"><div><div class="lbl">Theme</div>' + setRadio('theme', p.theme, [['default', 'Company default'], ['system', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']]) + '</div>' +
    '<div><div class="lbl">Row spacing in tables and forms</div>' + setRadio('density', p.density, [['default', 'Company default'], ['comfortable', 'Comfortable'], ['compact', 'Compact']]) + '</div>' +
    (THEME.allowPersonal() ? '<p class="muted small" style="margin:0">Colours, fonts, card style and more are in <a href="#settings/appearance">Appearance &amp; Theme</a>.</p>' : '<p class="muted small" style="margin:0">Your administrator has set one company look for everyone, so these choices are switched off.</p>') +
    '<div><button class="btn" id="ds-reset">Restore all display settings</button></div></div>');
  if (!THEME.allowPersonal()) $$('input[name=theme], input[name=density]', body).forEach((i) => { i.disabled = true; });
  $$('input[name=theme]', body).forEach((i) => i.onchange = () => UI.set({ theme: i.value })); $$('input[name=density]', body).forEach((i) => i.onchange = () => UI.set({ density: i.value }));
  $('#ds-reset', body).onclick = () => { UI.reset(); sbSet(UI.sidebarState()); toast('Display settings restored'); setDisplay(body); };
}
async function setFormats(body) {
  const p = UI.get();
  const dEx = { 'dmy-mon': '07 Nov 2026', 'dmy-slash': '07/11/2026', iso: '2026-11-07' };
  body.innerHTML = setPanel('Date and number format', 'Applies to dates and money / quantity figures on every screen', '<div class="stack"><div><div class="lbl">Dates</div>' + setRadio('dateFmt', p.dateFmt, Object.keys(dEx).map((k) => [k, dEx[k]])) + '</div>' +
    '<div><div class="lbl">Numbers</div>' + setRadio('numFmt', p.numFmt, [['indian', '12,34,567.50 (lakh / crore)'], ['intl', '1,234,567.50 (thousand / million)']]) + '</div>' +
    '<p class="muted small" style="margin:0">Only the way figures are shown changes. Saved records and downloaded Excel files keep their exact values.</p></div>');
  $$('input[name=dateFmt]', body).forEach((i) => i.onchange = () => { UI.set({ dateFmt: i.value }); toast('Date format changed'); });
  $$('input[name=numFmt]', body).forEach((i) => i.onchange = () => { UI.set({ numFmt: i.value }); toast('Number format changed'); });
}
/** Settings → Modules (Super Admin only): the Planning & Schedule switch. Default is Disabled; enabling validates the existing sheets first and never generates plans for past orders. */
async function setModules(body) {
  const on = !!(S.meta && S.meta.planning_enabled);
  body.innerHTML = setPanel('Planning & Schedule', 'Order Planning and Weekly Production Schedule', '<div class="stack"><div class="row"><span class="pill ' + (on ? 'ok' : 'warn') + '" id="mod-st">' + (on ? 'Enabled' : 'Disabled') + '</span><span class="grow"></span><button type="button" class="btn ' + (on ? 'danger' : 'primary') + '" id="mod-tg">' + (on ? 'Disable' : 'Enable') + ' Planning &amp; Schedule</button></div>' +
    '<p class="muted small" style="margin:0">' + (on ? 'Planning is live: Order Planning and the Weekly Production Schedule are open to people who hold access to them.' : 'Planning is switched off. Its department is locked in the sidebar, its screens and server actions are blocked, no planning data is read or written, and no other department depends on it. Existing planning records are kept unchanged.') + '</p>' +
    '<p class="muted small" style="margin:0">Enabling checks the existing Planning sheets first and does not create plans for past orders.</p></div>');
  $('#mod-tg', body).onclick = async () => {
    try {
      let note = '';
      if (!on) { const c = await api('modules.check', {}); note = '<p>' + (c.check.ok ? '<b>Schema check passed.</b> ' : '<b>Schema check:</b> ') + esc(c.check.note) + '</p>' + (c.check.missing_tabs.length ? '<p class="small">Missing tabs: ' + esc(c.check.missing_tabs.join(', ')) + '</p>' : '') + (c.check.missing_columns.length ? '<p class="small">Missing columns: ' + esc(c.check.missing_columns.join('; ')) + '</p>' : ''); }
      const reason = await askReason(on ? 'Disable Planning & Schedule' : 'Enable Planning & Schedule', (on ? '<p>The department will be locked and disconnected. Records are kept.</p>' : note + '<p>Planning will reconnect to Sales, Production and Finished Goods data. No plans are created for existing orders.</p>'), on ? 'Disable' : 'Enable', on);
      if (reason == null) return;
      const r = await api('modules.set', { module: 'planning', enabled: !on, reason, confirm: true });
      S.meta = await api('meta.get'); toast(r.note || 'Saved'); renderChrome(); pageSettingsHub($('#page'), 'modules');
    } catch (e) { toast(e.message, 'err'); }
  };
}
async function setSidebar(body) {
  const p = UI.get();
  body.innerHTML = setPanel('Sidebar preferences', 'Saved in this browser for your sign-in', '<div class="stack"><div><div class="lbl">Sidebar when you open the app</div>' + setRadio('sidebar', p.sidebar, [['expanded', 'Expanded (names and icons)'], ['collapsed', 'Collapsed (icons only)']]) + '</div>' +
    '<label class="chk"><input type="checkbox" id="sb-rem"' + (p.sbRemember ? ' checked' : '') + '> Remember the last state I left it in</label>' +
    '<label class="chk"><input type="checkbox" id="sb-auto"' + (p.sbAuto ? ' checked' : '') + '> Open the department of the page I am on</label>' +
    '<p class="muted small" style="margin:0">On a phone the sidebar is always a slide-out menu.</p></div>');
  $$('input[name=sidebar]', body).forEach((i) => i.onchange = () => { UI.set({ sidebar: i.value }); if (!UI.get().sbRemember) sbSet(i.value); });
  $('#sb-rem', body).onchange = (e) => { UI.set({ sbRemember: e.target.checked }); }; $('#sb-auto', body).onchange = (e) => UI.set({ sbAuto: e.target.checked });
}
async function setNotifications(body) {
  const n = UI.get().notif, rows = [['revisions', 'orders.list', 'Sales orders revised after handover and waiting for production to acknowledge'], ['rm', 'rm.stock.dashboard', 'Raw material shortages and batches waiting for a quality check'], ['fg', 'plan.fg.recon', 'Finished-goods reservations that need a stock state confirmed']].filter((r) => can(r[1]));
  body.innerHTML = setPanel('Notifications', 'The bell at the top of every screen', rows.length ? '<div class="stack">' + rows.map((r) => '<label class="chk"><input type="checkbox" data-n="' + r[0] + '"' + (n[r[0]] ? ' checked' : '') + '> ' + esc(r[2]) + '</label>').join('') + '<p class="muted small" style="margin:0">Counts are read from live records when you sign in, press Refresh, or open the bell. Only items your role can see are counted.</p></div>' : '<div class="muted">Your role has no alerts to show.</div>');
  $$('[data-n]', body).forEach((c) => c.onchange = () => { UI.set({ notif: { [c.dataset.n]: c.checked } }); notifRefresh(); });
}
async function setAccount(body) {
  const u = S.user;
  body.innerHTML = setPanel('Account and session', '', '<dl class="set-kv"><dt>Signed in as</dt><dd>' + esc(u.name) + ' · ' + esc(u.role) + '</dd><dt>Previous sign-in</dt><dd>' + (u.last_login ? esc(fmtTs(u.last_login)) : '—') + '</dd><dt>Session</dt><dd>Ends when you sign out, close this tab, or after 6 hours without activity.</dd></dl>' +
    '<div class="row" style="margin-top:12px"><a class="btn" href="#account/password">' + icon('edit') + 'Change password</a><button class="btn danger" id="ac-out">Sign out</button></div>');
  $('#ac-out', body).onclick = () => { const b = $('#so'); if (b) b.click(); };
}
async function setMaster(body) {
  const links = [['#admin/settings', 'Company settings', 'Company name and address printed on orders, resin types offered, order numbering.'], ['#admin/users', 'Users & roles', 'Who can sign in and what they can do.'], ['#sales/specs', 'Party-wise model specifications', 'Saved model and pad specifications for each customer.'], ['#rm/master', 'RM & Supplier Master', 'Materials, variants, suppliers and the Departments list used on issue and return forms.']]
    .concat((window.SETTINGS_LINKS || []).filter((l) => can(l.requires)).map((l) => [l.href, l.label, 'Store locations used by the Finished Goods Department.'])).filter((l) => !/^#rm\//.test(l[0]) || can('rm.meta'));
  body.innerHTML = setPanel('Master data', 'Where each reusable list is maintained', '<div class="stack">' + links.map((l) => '<div class="row"><a class="btn" href="' + l[0] + '" style="min-width:230px">' + esc(l[1]) + '</a><span class="muted">' + esc(l[2]) + '</span></div>').join('') + '</div>') +
    setPanel('Audit history', '', '<div class="row"><a class="btn" href="#admin/audit">Open the audit trail</a><span class="muted">Every change to orders, stock, masters and settings, with who and when.</span></div>');
}
async function setConnection(body) {
  body.innerHTML = '<div class="loading">Checking…</div>'; const t0 = Date.now(); let d;
  try { d = await api('system.status'); } catch (e) { body.innerHTML = setPanel('Backend connection', '', '<div class="banner crit">The server did not answer: ' + esc(e.message) + '</div><button class="btn" id="cn-re">Check again</button>'); $('#cn-re', body).onclick = () => setConnection(body); return; }
  const ms = Date.now() - t0, gaps = d.schema_gaps;
  body.innerHTML = setPanel('Backend connection', '', (window.__PREVIEW ? '<div class="banner warn"><b>Preview mode.</b> This page is running against demo data kept in this browser. It is not connected to Google Sheets, so nothing here proves the deployed connection.</div>' : '<div class="banner ok">The server answered.</div>') +
    '<dl class="set-kv" style="margin-top:12px"><dt>Mode</dt><dd>' + (window.__PREVIEW ? 'Preview (demo data)' : 'Deployed (Google Sheets and Apps Script)') + '</dd><dt>Round trip</dt><dd>' + ms + ' ms</dd><dt>Server time</dt><dd>' + esc(fmtTs(d.server_time)) + '</dd>' +
    '<dt>Tables defined</dt><dd>' + d.tables + '</dd><dt>Missing columns or tabs</dt><dd>' + (gaps.length ? '<span class="pill warn">' + gaps.length + ' tab(s)</span> ' + gaps.map((g) => esc(g.tab) + ' (' + g.columns.map(esc).join(', ') + ')').join('; ') + '<div class="muted small">Run "Set up" from the spreadsheet menu, or open the Planning screens once: missing columns are added, nothing is changed or deleted.</div>' : '<span class="pill ok">None</span>') + '</dd>' +
    '<dt>Audit trail</dt><dd>' + (d.audit.ok ? '<span class="pill ok">Intact</span> ' : '<span class="pill crit">Problem</span> ') + esc(d.audit.message) + '</dd><dt>Modules on</dt><dd>' + esc(d.modules.join(', ')) + '</dd><dt>File attachments</dt><dd>' + (d.attachments ? 'Available' : 'Not set up') + '</dd><dt>Users</dt><dd>' + d.users + '</dd></dl>' +
    '<div class="row" style="margin-top:12px"><button class="btn" id="cn-re">Check again</button></div><p class="muted small" style="margin-bottom:0">No keys, passwords or spreadsheet addresses are shown here.</p>');
  $('#cn-re', body).onclick = () => setConnection(body);
}
