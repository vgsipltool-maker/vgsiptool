'use strict';
/* ---------- Finished Goods Department: Stock Register, Stock Movement, and Settings › Finished Goods Store Locations ----------
   There is no stock total typed in anywhere. The backend works every quantity out from Cutting (inward), Packing (Non-Packed → Packed) and Dispatch (outward),
   so this screen can only ever show what those departments have recorded. The one thing entered here is WHERE stock is stored (a Location Transfer). */
Object.assign(RM_ACT, { FG_LOC_CREATE: 'Store location added', FG_LOC_EDIT: 'Store location edited', FG_LOC_ACTIVATE: 'Store location activated', FG_LOC_DEACTIVATE: 'Store location deactivated', FG_LOC_TRANSFER: 'Stock moved between locations' });
const FG = { reg: { party: '', model: '', type: '', location: '', status: 'All Stock', q: '', data: null, scope: 'filtered' }, mv: { q: '', type: '', party: '', location: '', start: '', end: '', category: '', hidden: {}, tbl: { sort: 'ts', dir: 'desc' }, data: null },
  loc: { q: '', status: '', tbl: {} } };

(window.NAV_MODULES = window.NAV_MODULES || []).push({ key: 'fg', label: 'Finished Goods Department', icon: 'pack', requires: 'fg.register', home: '#fg/register', items: [['#fg/register', 'Master Stock Register'], ['#fg/report', 'Stock Report', 'fgr.report'], ['#fg/adjust', 'Stock Adjustments & Transfers', 'fga.register'], ['#fg/verify', 'Stock Verification', 'fgv.status'], ['#fg/ageing', 'Stock Ageing & Dead Stock', 'fgg.ageing'], ['#fg/movement', 'Stock Movement']] });
(window.SETTINGS_LINKS = window.SETTINGS_LINKS || []).push({ href: '#settings/fg-locations', label: 'Finished Goods Store Locations', requires: 'fg.loc.save' });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  const deny = () => (pg.innerHTML = pageHead('Finished Goods Department', '') + '<div class="banner warn">Your role cannot open the Finished Goods Department.</div>');
  if (h === 'fg/register') return { nav: 'fg/register', crumb: 'Finished Goods Department › Master Stock Register', run: () => (can('fg.register') ? pageFgRegister(pg) : deny()) };
  if (h === 'fg/movement') return { nav: 'fg/movement', crumb: 'Finished Goods Department › Stock Movement', run: () => (can('fg.moves') ? pageFgMoves(pg) : deny()) };
  if (h === 'settings/fg-locations') return { nav: '', crumb: 'Settings › Finished Goods Store Locations', run: () => (can('fg.loc.list') ? pageFgLocations(pg) : deny()) };
  return null;
});

/* ---------------------------------------------------------------- shared pieces ---------------------------------------------------------------- */
const fgN = (v) => (v === null || v === undefined || v === '' ? '<span class="muted">—</span>' : pkInt(v));
const fgDist = (v) => (v === '' || v === null || v === undefined ? '<span class="muted">—</span>' : esc(v));
const fgSpec = (r) => esc(r.component) + ' ' + pkQ(r.length_mm) + ' × ' + pkQ(r.width_mm) + ' × ' + pkQ(r.thickness_mm);
const fgLoc = (r) => (r.location_id ? '<span title="' + esc(r.location_code) + '">' + esc(r.location_name) + '</span>' + (r.location_code ? ' <span class="small muted mono">' + esc(r.location_code) + '</span>' : '') + (r.location_active === false ? ' <span class="small muted">(inactive)</span>' : '') : '<span class="muted">Unassigned</span>');
const fgPpb = (r) => (r.pads_per_outbox === null ? '<span class="muted">—</span>' : r.pads_per_outbox === 'Mixed' ? '<span class="fg-mixed" title="Several packing configurations. Open View for the breakdown.">Mixed</span>' : pkInt(r.pads_per_outbox));
const fgPill = { 'Production Inward': 'ok', 'Packing Transfer': 's-prod', 'Dispatch Outward': 's-disp', 'Stock Return': 'warn', 'Location Transfer': '', 'Stock Correction (+)': 'ok', 'Stock Correction (−)': 'warn', 'Damaged Stock / Write-Off': 'bad', 'Adjustment Reversal': 'warn' };
function fgSigned(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + pkInt(Math.abs(n)); }
function fgCbmSigned(n) { return (n < 0 ? '−' : '') + rcn3(Math.abs(n)); }

/** A dropdown you can type into. Options are [key, label]; the value is the key. */
function fgCombo(host, o) {
  host.classList.add('fg-combo'); let opts = o.options || [], val = o.value || '', open = false, hi = -1;
  host.innerHTML = '<input type="text" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-label="' + esc(o.label || '') + '" placeholder="' + esc(o.all || 'All') + '"><button type="button" class="fg-cb-x" aria-label="Clear" tabindex="-1" hidden>×</button><ul class="fg-cb-list" role="listbox" hidden></ul>';
  const inp = $('input', host), x = $('.fg-cb-x', host), ul = $('ul', host);
  const label = () => { const m = opts.filter((p) => p[0] === val)[0]; return m ? m[1] : ''; };
  const sync = () => { inp.value = label(); x.hidden = !val; };
  const draw = (filter) => {
    const f = (filter || '').toLowerCase(), list = opts.filter((p) => !f || p[1].toLowerCase().indexOf(f) >= 0);
    ul.innerHTML = '<li data-k="" class="' + (val === '' ? 'on' : '') + '">' + esc(o.all || 'All') + '</li>' + list.map((p) => '<li data-k="' + esc(p[0]) + '" class="' + (p[0] === val ? 'on' : '') + '">' + esc(p[1]) + '</li>').join('') + (list.length ? '' : '<li class="none">No match</li>'); hi = -1;
  };
  const show = (b) => { open = b; ul.hidden = !b; inp.setAttribute('aria-expanded', String(b)); };
  const pick = (k) => { val = k; sync(); show(false); inp.blur(); o.onChange(k); };
  inp.addEventListener('focus', () => { inp.select(); draw(''); show(true); });
  inp.addEventListener('click', () => { if (!open) { inp.select(); draw(''); show(true); } });
  inp.addEventListener('input', () => { draw(inp.value); show(true); });
  inp.addEventListener('blur', () => setTimeout(() => { show(false); sync(); }, 120));
  inp.addEventListener('keydown', (e) => {
    const items = $$('li[data-k]', ul);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) { draw(''); show(true); } hi = Math.max(0, Math.min(items.length - 1, hi + (e.key === 'ArrowDown' ? 1 : -1))); items.forEach((li, i) => li.classList.toggle('hi', i === hi)); if (items[hi]) items[hi].scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[hi]) pick(items[hi].dataset.k); else if (items.length === 2) pick(items[1].dataset.k); }
    else if (e.key === 'Escape') { show(false); sync(); inp.blur(); }
  });
  ul.addEventListener('mousedown', (e) => { const li = e.target.closest('li[data-k]'); if (li) { e.preventDefault(); pick(li.dataset.k); } });
  x.addEventListener('click', () => pick(''));
  host.fgSet = (v, newOpts) => { if (newOpts) opts = newOpts; val = v || ''; if (!opts.some((p) => p[0] === val)) val = ''; sync(); return val; };
  sync(); return host;
}

/* ====================================================== A. Finished Goods Stock Register ====================================================== */
const fgM2 = (v) => (v === '' || v === null || v === undefined ? '<span class="muted">—</span>' : /^-?\d+(\.\d+)?$/.test(String(v)) ? dcN2(v) : esc(v));
const fgStatus = (r) => (r.total_pcs <= 0 ? '—' : r.packed_pcs > 0 && r.nonpacked_pcs > 0 ? 'Packed + Non-Packed' : r.packed_pcs > 0 ? 'Packed' : 'Non-Packed');
const fgStPill = (s) => '<span class="pill ' + ({ Packed: 'ok', 'Non-Packed': 's-part', 'Packed + Non-Packed': 's-prod' }[s] || '') + '">' + esc(s) + '</span>';
const FGM_COLS = [['type', 'Pad Type', 1], ['l', 'Length (mm)', 1], ['w', 'Width (mm)', 1], ['t', 'Thickness (mm)', 1], ['dist', 'Distributor (mm)', 1], ['flute', 'Flute', 1], ['np', 'Non-Packed Qty (pcs)', 1], ['pk', 'Packed Qty (pcs)', 1], ['tot', 'Total Qty (pcs)', 1], ['box', 'Outboxes (cartons)', 1], ['cbm', 'Pad CBM', 1], ['loc', 'Stock Location', 1], ['st', 'Stock Status', 1],
  ['ppb', 'Pcs / Outbox', 0], ['resin', 'Resin', 0], ['orders', 'Linked Sales Orders', 0]];
const FGM_NUM = { l: 1, w: 1, t: 1, dist: 1, np: 1, pk: 1, tot: 1, box: 1, cbm: 1, ppb: 1 };
/** Party → Model → Pad specification. Every subtotal is the sum of the stock lines under it; the grand total is taken once from the register, never from the subtotals. */
function fgTree(rows) {
  const parties = [], pm = {};
  rows.forEach((r, i) => {
    const pk = r.party_key === '' ? '__general' : r.party_key; let p = pm[pk]; if (!p) { p = pm[pk] = { key: pk, name: r.party_name, general: r.party_key === '', models: [], mm: {}, np: 0, pk: 0, tot: 0, box: 0, cbm: 0, specs: 0 }; parties.push(p); }
    const mk = r.model_name || '(no model)'; let m = p.mm[mk]; if (!m) { m = p.mm[mk] = { key: pk + '|' + mk, name: mk, rows: [], np: 0, pk: 0, tot: 0, box: 0, cbm: 0 }; p.models.push(m); }
    m.rows.push(i); [m, p].forEach((g) => { g.np += r.nonpacked_pcs; g.pk += r.packed_pcs; g.tot += r.total_pcs; g.box += r.outboxes || 0; g.cbm += r.pad_cbm; }); p.specs++;
  });
  parties.sort((a, b) => (a.general ? 1 : b.general ? -1 : a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)); parties.forEach((p) => p.models.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)));
  return parties;
}
async function pageFgRegister(root) {
  const F = FG.reg; Object.assign(F, { open: F.open || {}, mode: F.mode || 'auto', per: F.per || 10, page: F.page || 1, hidden: F.hidden || FGM_COLS.reduce((h, c) => { if (!c[2]) h[c[0]] = 1; return h; }, {}) }); let seq = 0, d = null, combos = {};
  root.innerHTML = pageHead('Master Stock Register', 'Live finished goods stock calculated from Cutting, Packing, Dispatch and approved Stock Adjustments.',
    '<select id="fr-scope" class="fg-scope" aria-label="Export scope"><option value="filtered">Filtered records</option><option value="full">All records</option></select><button class="btn" id="fr-xlsx" type="button">' + icon('save') + 'Export Excel</button><button class="btn" id="fr-csv" type="button">' + icon('save') + 'Export CSV</button>') +
    '<div id="fr-kpis" class="loading">Loading…</div><div id="fr-note"></div><div class="panel"><div class="pb"><div class="toolbar cn-filters fg-filters fg-frow" id="fr-f"></div></div></div>' +
    '<div class="panel fg-reg dd-pp"><div class="ph"><h3>Stock by party, model and pad specification</h3><span class="dd-ph2"><span class="muted small" id="fr-count"></span><button class="btn sm" id="fr-expand" type="button">Expand All</button><button class="btn sm" id="fr-collapse" type="button">Collapse All</button><span id="fr-cols"></span></span></div><div class="pb" id="fr-body"></div></div>';
  $('#fr-f', root).innerHTML = '<div class="f"><label>Party Name</label><div id="fc-party"></div></div><div class="f"><label>Model Name</label><div id="fc-model"></div></div>' +
    '<div class="f"><label for="ff-type">Pad Type</label>' + rmSel('id="ff-type"', [['Back', 'Back'], ['Side', 'Side']], F.type, 'All') + '</div><div class="f"><label>Stock Location</label><div id="fc-loc"></div></div>' +
    '<div class="f"><label for="ff-status">Stock Status</label>' + rmSel('id="ff-status"', [['All Stock', 'All Stock'], ['Packed Only', 'Packed Only'], ['Non-Packed Only', 'Non-Packed Only']], F.status, false) + '</div>' +
    '<div class="f wide"><label for="ff-q">Search</label><input id="ff-q" type="search" placeholder="Model, dimensions (e.g. 750 x 500), distributor, party or location" value="' + esc(F.q) + '" autocomplete="off"></div><div class="f"><label>&nbsp;</label><button class="btn" id="ff-reset" type="button">Reset Filters</button></div>';
  combos.party = fgCombo($('#fc-party', root), { label: 'Party Name', all: 'All parties', options: [], value: F.party, onChange: (k) => { F.party = k; F.model = ''; reload(); } });
  combos.model = fgCombo($('#fc-model', root), { label: 'Model Name', all: 'All models', options: [], value: F.model, onChange: (k) => { F.model = k; reload(); } });
  combos.loc = fgCombo($('#fc-loc', root), { label: 'Stock Location', all: 'All locations', options: [], value: F.location, onChange: (k) => { F.location = k; reload(); } });
  const reload = () => { F.page = 1; load(); };
  $('#ff-type', root).onchange = (e) => { F.type = e.target.value; reload(); }; $('#ff-status', root).onchange = (e) => { F.status = e.target.value; reload(); };
  $('#ff-q', root).oninput = debounce((e) => { F.q = e.target.value.trim(); reload(); }, 250);
  $('#ff-reset', root).onclick = () => { Object.assign(F, { party: '', model: '', type: '', location: '', status: 'All Stock', q: '' }); $('#ff-type', root).value = ''; $('#ff-status', root).value = 'All Stock'; $('#ff-q', root).value = ''; reload(); };
  $('#fr-scope', root).value = F.scope; $('#fr-scope', root).onchange = (e) => { F.scope = e.target.value; };
  colsCtl($('#fr-cols', root), FGM_COLS.map((c) => ({ key: c[0], label: c[1] })), F.hidden, () => { if (d) draw(); });
  $('#fr-expand', root).onclick = () => { F.mode = 'all'; F.open = {}; if (d) draw(); }; $('#fr-collapse', root).onclick = () => { F.mode = 'none'; F.open = {}; if (d) draw(); };
  const params = () => ({ party: F.party, model: F.model, type: F.type, location: F.location, status: F.status, q: F.q });
  const filtered = () => F.party || F.model || F.type || F.location || F.status !== 'All Stock' || F.q;
  async function load() {
    const mine = ++seq; let r; try { r = await api('fg.register', params()); } catch (e) { if (mine === seq && root.isConnected) { $('#fr-kpis', root).className = ''; $('#fr-kpis', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; } return; }
    if (mine !== seq || !root.isConnected) return; d = r; F.data = r; draw();
  }
  const isOpen = (key, n) => (F.open[key] !== undefined ? F.open[key] : F.mode === 'all' ? true : F.mode === 'none' ? false : n <= 60);
  function draw() {
    const o = d.options, k = d.kpi, t = d.totals, note = filtered() ? 'Filtered view' : 'All finished goods';
    $('#fr-kpis', root).className = '';
    $('#fr-kpis', root).innerHTML = '<div class="kgrid cut-kpis fg-kpis">' + pkoCard('Non-Packed Stock', pkInt(k.nonpacked_pcs), 'pcs', 'Pads not yet packed') + pkoCard('Packed Stock', pkInt(k.packed_pcs), 'pcs', 'Pads in outboxes') + pkoCard('Total Finished Stock', pkInt(k.total_pcs), 'pcs', 'Packed + Non-Packed') + pkoCard('Total Pad CBM', dcN2(k.pad_cbm), 'CBM', note + ' · pads only, outboxes not added') + '</div>';
    combos.party.fgSet(F.party, o.parties.map((p) => [p.key, p.name])); if (combos.model.fgSet(F.model, o.models.map((m) => [m, m])) !== F.model) F.model = '';
    combos.loc.fgSet(F.location, (o.has_unassigned ? [['__none', 'Unassigned']] : []).concat(o.locations.map((l) => [l.location_id, l.location_name + (l.location_code ? ' (' + l.location_code + ')' : '')])));
    $('#fr-note', root).innerHTML = !o.locations.length && d.total_rows ? '<div class="banner">No finished goods store locations are set up yet, so all stock shows <b>Unassigned</b>. ' + (can('fg.loc.save') ? '<a class="lnk" href="#settings/fg-locations">Add locations in Settings</a>' : 'An Admin can add them in Settings.') + '</div>' : '';
    const body = $('#fr-body', root), tree = fgTree(d.rows), nSpec = d.rows.length;
    $('#fr-count', root).textContent = tree.length + ' part' + (tree.length === 1 ? 'y' : 'ies') + ' · ' + nSpec + ' pad specification' + (nSpec === 1 ? '' : 's') + (filtered() ? ' of ' + d.total_rows : '');
    if (!d.rows.length) { body.innerHTML = '<div class="dd-empty"><b>No finished goods stock is available for the selected filters.</b>' + (filtered() ? '' : '<div class="muted">Stock will appear here after confirmed eligible Cutting entries or approved stock additions.</div>') + (filtered() ? '<div><button class="btn" id="fr-clear2" type="button">Reset Filters</button></div>' : '') + '</div>'; const c2 = $('#fr-clear2', root); if (c2) c2.onclick = () => $('#ff-reset', root).click(); return; }
    const per = F.per, pages = Math.max(1, Math.ceil(tree.length / per)); F.page = Math.min(Math.max(1, F.page), pages); const view = tree.slice((F.page - 1) * per, F.page * per);
    const cols = FGM_COLS.filter((c) => !F.hidden[c[0]]), span = cols.length + 2;
    const nums = (g) => cols.map((c) => (c[0] === 'np' ? '<td class="num">' + pkInt(g.np) + '</td>' : c[0] === 'pk' ? '<td class="num">' + pkInt(g.pk) + '</td>' : c[0] === 'tot' ? '<td class="num"><b>' + pkInt(g.tot) + '</b></td>' : c[0] === 'box' ? '<td class="num">' + pkInt(g.box) + '</td>' : c[0] === 'cbm' ? '<td class="num">' + dcN2(g.cbm) + '</td>' : '<td></td>')).join('');
    const cell = (c, r) => ({ type: '<td class="ctr">' + esc(r.component) + '</td>', l: '<td class="num">' + fgM2(r.length_mm) + '</td>', w: '<td class="num">' + fgM2(r.width_mm) + '</td>', t: '<td class="num">' + fgM2(r.thickness_mm) + '</td>', dist: '<td class="num">' + fgM2(r.distributor) + '</td>', flute: '<td class="ctr">' + (r.flute ? esc(r.flute) : '<span class="muted">—</span>') + '</td>',
      np: '<td class="num">' + pkInt(r.nonpacked_pcs) + '</td>', pk: '<td class="num">' + pkInt(r.packed_pcs) + '</td>', tot: '<td class="num"><b>' + pkInt(r.total_pcs) + '</b></td>', box: '<td class="num">' + (r.outboxes ? pkInt(r.outboxes) : '<span class="muted">—</span>') + '</td>', cbm: '<td class="num">' + dcN2(r.pad_cbm) + '</td>', loc: '<td>' + fgLoc(r) + '</td>', st: '<td class="ctr">' + fgStPill(fgStatus(r)) + '</td>',
      ppb: '<td class="num">' + fgPpb(r) + '</td>', resin: '<td>' + (r.resin ? esc(r.resin) : '<span class="muted">—</span>') + '</td>', orders: '<td>' + (r.orders && r.orders.length ? r.orders.map((x) => '<span class="mono small">' + esc(x) + '</span>').join(', ') : '<span class="muted">—</span>') + '</td>' }[c[0]]);
    let html = '';
    view.forEach((p) => {
      const po = isOpen('p:' + p.key, nSpec);
      html += '<tr class="fg-p" data-pk="' + esc(p.key) + '"><td class="fg-h"><button class="fg-tg" type="button" data-t="p:' + esc(p.key) + '" aria-expanded="' + po + '" aria-label="' + (po ? 'Collapse' : 'Expand') + ' ' + esc(p.name) + '">' + (po ? '▾' : '▸') + '</button><b>' + (p.general ? '<span class="fg-gen">' + esc(p.name) + '</span>' : esc(p.name)) + '</b><span class="small muted"> · ' + p.models.length + ' model' + (p.models.length === 1 ? '' : 's') + ' · ' + p.specs + ' pad specification' + (p.specs === 1 ? '' : 's') + '</span></td>' + nums(p) + '<td></td></tr>';
      if (!po) return;
      p.models.forEach((m) => {
        const mo = isOpen('m:' + m.key, nSpec);
        html += '<tr class="fg-m" data-mk="' + esc(m.key) + '"><td class="fg-h fg-h2"><button class="fg-tg" type="button" data-t="m:' + esc(m.key) + '" aria-expanded="' + mo + '" aria-label="' + (mo ? 'Collapse' : 'Expand') + ' ' + esc(m.name) + '">' + (mo ? '▾' : '▸') + '</button><b>' + esc(m.name) + '</b><span class="small muted"> · ' + m.rows.length + ' pad specification' + (m.rows.length === 1 ? '' : 's') + '</span></td>' + nums(m) + '<td></td></tr>';
        if (!mo) return;
        m.rows.forEach((i) => { const r = d.rows[i]; html += '<tr class="fg-l" data-i="' + i + '" data-party="' + esc(r.party_name) + '" data-model="' + esc(r.model_name || '') + '"><td class="fg-h fg-h3">' + esc(r.component) + ' ' + dcN2(r.length_mm) + ' × ' + dcN2(r.width_mm) + ' × ' + dcN2(r.thickness_mm) + (r.resin || r.flute ? '<div class="small muted">' + esc([r.resin, r.flute && 'Flute ' + r.flute].filter(Boolean).join(' · ')) + '</div>' : '') + '</td>' + cols.map((c) => cell(c, r)).join('') + '<td class="act"><button class="btn sm" data-v="' + i + '">View Details</button></td></tr>'; });
      });
    });
    const foot = '<tfoot><tr class="fg-tot"><td>Grand total · ' + tree.length + ' part' + (tree.length === 1 ? 'y' : 'ies') + ' · ' + nSpec + ' pad specification' + (nSpec === 1 ? '' : 's') + '</td>' + cols.map((c) => (c[0] === 'np' ? '<td class="num">' + pkInt(t.nonpacked_pcs) + '</td>' : c[0] === 'pk' ? '<td class="num">' + pkInt(t.packed_pcs) + '</td>' : c[0] === 'tot' ? '<td class="num">' + pkInt(t.total_pcs) + '</td>' : c[0] === 'box' ? '<td class="num">' + pkInt(t.outboxes) + '</td>' : c[0] === 'cbm' ? '<td class="num">' + dcN2(t.pad_cbm) + '</td>' : '<td></td>')).join('') + '<td></td></tr></tfoot>';
    const head = '<thead><tr><th>Party / Model / Pad Specification</th>' + cols.map((c) => '<th class="' + (FGM_NUM[c[0]] ? 'num' : c[0] === 'type' || c[0] === 'flute' || c[0] === 'st' ? 'ctr' : '') + '">' + esc(c[1]) + '</th>').join('') + '<th class="act">Action</th></tr></thead>';
    const pager = '<div class="pager fg-pager"><span class="pg-info">Showing ' + ((F.page - 1) * per + 1) + '–' + Math.min(F.page * per, tree.length) + ' of ' + tree.length + ' part' + (tree.length === 1 ? 'y' : 'ies') + ' (the grand total covers all of them)</span><span class="grow"></span><label class="small" for="fr-per">Parties per page</label> <select id="fr-per">' + [5, 10, 25, 50].map((n) => '<option value="' + n + '"' + (n === per ? ' selected' : '') + '>' + n + '</option>').join('') + '</select> <button class="btn sm" id="fr-pp" type="button"' + (F.page <= 1 ? ' disabled' : '') + '>‹ Previous</button><span class="small">Page ' + F.page + ' of ' + pages + '</span><button class="btn sm" id="fr-pn" type="button"' + (F.page >= pages ? ' disabled' : '') + '>Next ›</button></div>';
    body.innerHTML = '<div class="tbl-wrap fg-wrap"><table class="t fg-t fg-tree">' + head + '<tbody>' + html + '</tbody>' + foot + '</table></div>' + pager +
      '<div class="small muted fg-foot">Quantities are in pieces and cartons; dimensions in millimetres. Pad CBM = L × W × H × pcs ÷ 10⁹. Outbox CBM is separate and shown in the stock detail. Each pad specification is a separate stock line: stock is never merged across party, model, flute, resin, distributor or location.</div>';
    $$('.fg-tg', body).forEach((b) => b.onclick = () => { const k2 = b.dataset.t, cur = isOpen(k2, nSpec); F.open[k2] = !cur; draw(); });
    $$('[data-v]', body).forEach((b) => b.onclick = (e) => { e.stopPropagation(); fgView(d.rows[+b.dataset.v], load); });
    $$('tbody tr.fg-l', body).forEach((tr) => tr.ondblclick = () => fgView(d.rows[+tr.dataset.i], load));
    $('#fr-per', body).onchange = (e) => { F.per = +e.target.value; F.page = 1; draw(); }; $('#fr-pp', body).onclick = () => { F.page--; draw(); }; $('#fr-pn', body).onclick = () => { F.page++; draw(); };
  }
  const doExport = async (kind) => {
    let data = d; if (F.scope === 'full') { try { data = await api('fg.register', {}); } catch (e) { toast(e.message, 'err'); return; } }
    if (!data) return; const info = { scope: F.scope === 'full' ? 'All records' : 'Filtered records', filters: F.scope === 'full' ? {} : data.filters };
    if (kind === 'csv') fgCsv(data, info); else fgXlsx(data, info);
  };
  $('#fr-xlsx', root).onclick = () => doExport('xlsx'); $('#fr-csv', root).onclick = () => doExport('csv');
  load();
}

/* ---- export: the same rows and totals as the screen, plus the outbox and location fields ---- */
const FG_COLS = [['Party Name', (r) => r.party_name], ['Model Name', (r) => r.model_name || ''], ['Type', (r) => r.component], ['Length (mm)', (r) => r.length_mm, 'dec'], ['Width (mm)', (r) => r.width_mm, 'dec'], ['H (mm)', (r) => r.thickness_mm, 'dec'],
  ['Distributor (mm)', (r) => (/^\d+(\.\d+)?$/.test(String(r.distributor)) ? Number(r.distributor) : r.distributor), 'dec'], ['Non-Packed Pcs', (r) => r.nonpacked_pcs, 'int'], ['Packed Pcs', (r) => r.packed_pcs, 'int'], ['Total Pcs', (r) => r.total_pcs, 'int'],
  ['No. of Outboxes', (r) => r.outboxes, 'int'], ['Pcs / Outbox', (r) => (r.pads_per_outbox === null ? '' : r.pads_per_outbox)], ['Outbox Size L × W × H (mm)', (r) => r.outbox_size], ['Stock Location', (r) => r.location_name], ['Stock Status', (r) => fgStatus(r)], ['Location Code', (r) => r.location_code],
  ['Total Pad CBM', (r) => r.pad_cbm, 'cbm'], ['Total Outbox CBM', (r) => r.outbox_cbm, 'cbm'], ['Resin', (r) => r.resin], ['Flute', (r) => r.flute], ['Linked Sales Orders', (r) => r.orders.join(', ')]];
function fgInfo(d, info) {
  const f = info.filters || {}, o = d.options, nm = (arr, k, key) => { const m = arr.filter((x) => x[key] === k)[0]; return m ? m.name || m.location_name : k; };
  return [['Report', 'Finished Goods Stock Register'], ['Scope', info.scope], ['Party', f.party ? (f.party === '__general' ? 'General Stock / Unallocated' : nm(o.parties, f.party, 'key')) : 'All'], ['Model', f.model || 'All'], ['Pad type', f.type || 'All'],
    ['Stock location', f.location ? (f.location === '__none' ? 'Unassigned' : nm(o.locations, f.location, 'location_id')) : 'All'], ['Stock status', f.status || 'All Stock'], ['Search', f.q || '—'], ['Generated', (d.generated_at || '').replace('T', ' ').slice(0, 16) + ' IST']];
}
const fgKpi = (d) => [['Non-Packed Stock (pcs)', d.kpi.nonpacked_pcs], ['Packed Stock (pcs)', d.kpi.packed_pcs], ['Total Finished Stock (pcs)', d.kpi.total_pcs], ['Total Pad CBM', d.kpi.pad_cbm], ['Total Outbox CBM (separate)', d.totals.outbox_cbm], ['Total Outboxes', d.totals.outboxes]];
function fgCsv(d, info) {
  const f3 = (v) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }), cell = (c, r) => { const v = c[1](r); return c[2] === 'cbm' || (c[2] === 'dec' && typeof v === 'number') ? f3(v) : v; };
  const tot = FG_COLS.map((c, i) => (i === 0 ? 'TOTAL' : c[0] === 'Non-Packed Pcs' ? d.totals.nonpacked_pcs : c[0] === 'Packed Pcs' ? d.totals.packed_pcs : c[0] === 'Total Pcs' ? d.totals.total_pcs : c[0] === 'No. of Outboxes' ? d.totals.outboxes : c[0] === 'Total Pad CBM' ? f3(d.totals.pad_cbm) : c[0] === 'Total Outbox CBM' ? f3(d.totals.outbox_cbm) : ''));
  prrCsv('finished-goods-stock-' + (info.scope === 'All records' ? 'full' : 'filtered'), [['FINISHED GOODS STOCK REGISTER'], ...fgInfo(d, info), [], ['SUMMARY'], ...fgKpi(d).map((r) => [r[0], /CBM/.test(r[0]) ? f3(r[1]) : r[1]]), [], ['STOCK'], FG_COLS.map((c) => c[0]), ...d.rows.map((r) => FG_COLS.map((c) => cell(c, r))), tot]);
}
function fgXlsx(d, info) {
  if (window.__PREVIEW) { toast('Excel download is switched off in the preview. It works in the deployed app; Export CSV copies the register to the clipboard here.', 'err'); return; }
  const H = (a) => a.map((v) => ({ v, s: 1 })), B = (v) => ({ v, s: 4 });
  const sum = [[B('FINISHED GOODS STOCK REGISTER')], ...fgInfo(d, info).map((r) => [B(r[0]), r[1]]), [], [B('SUMMARY')], ...fgKpi(d).map((r) => [r[0], { v: r[1], s: /CBM/.test(r[0]) ? 5 : 3 }])];
  const reg = [H(FG_COLS.map((c) => c[0])), ...d.rows.map((r) => FG_COLS.map((c) => { const v = c[1](r); return c[2] === 'cbm' || (c[2] === 'dec' && typeof v === 'number') ? { v, s: 5 } : c[2] === 'int' && typeof v === 'number' ? { v, s: 3 } : v; })),
    FG_COLS.map((c, i) => (i === 0 ? B('TOTAL') : c[0] === 'Non-Packed Pcs' ? { v: d.totals.nonpacked_pcs, s: 3 } : c[0] === 'Packed Pcs' ? { v: d.totals.packed_pcs, s: 3 } : c[0] === 'Total Pcs' ? { v: d.totals.total_pcs, s: 3 } : c[0] === 'No. of Outboxes' ? { v: d.totals.outboxes, s: 3 } : c[0] === 'Total Pad CBM' ? { v: d.totals.pad_cbm, s: 5 } : c[0] === 'Total Outbox CBM' ? { v: d.totals.outbox_cbm, s: 5 } : ''))];
  const blob = pkxWorkbook([{ name: 'Summary', rows: sum, widths: [30, 44] }, { name: 'Stock Register', rows: reg, widths: FG_COLS.map((c) => Math.max(11, c[0].length + 2)) }]), a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = 'finished-goods-stock-' + (info.scope === 'All records' ? 'full-register' : 'filtered') + '-' + (d.today || '') + '.xlsx'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ====================================================== B. Stock detail drawer (with outbox / packing detail and assigning a location) ====================================================== */
async function fgView(row, onChanged) {
  const dr = prrDrawerShell(row.model_name ? row.model_name + ' · ' + row.component : row.party_name + ' · ' + row.component, 'Finished goods stock detail', true), ov = dr.el; let busy = false, moved = '';
  async function render() {   // when everything has moved out, the panel follows the stock to its new location
    let g; try { g = await api('fg.get', { stock_id: row.stock_id, location_id: row.location_id }); } catch (e) { if (e.code === 'NOT_FOUND' && busy) { dr.close(); if (moved) fgView(Object.assign({}, row, { location_id: moved }), onChanged); return; } $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    const r = g.row, kvs = (a) => '<div class="kv dr-kv wide3">' + a.join('') + '</div>', mixed = r.pads_per_outbox === 'Mixed', canMove = can('fg.assign');
    const dest = g.active_locations.filter((l) => l.location_id !== r.location_id);
    const movable = [];
    if (canMove && r.nonpacked_pcs > 0) movable.push('<tr data-b="np"><td>Non-Packed pads</td><td class="num">' + pkInt(r.nonpacked_pcs) + ' pcs</td><td class="num"><input class="num" data-q="pcs" inputmode="numeric" value="' + r.nonpacked_pcs + '" aria-label="Pieces to move"></td><td></td><td class="act"><button class="btn sm" data-mv="np">Move</button></td></tr>');
    if (canMove) g.packed.forEach((p, i) => movable.push('<tr data-b="pk" data-i="' + i + '"><td><span class="mono">' + esc(p.packing_entry_id) + '</span><div class="small muted">' + p.full_cartons + ' full × ' + p.pads_per_outbox + (p.partial_cartons ? ' + 1 partial of ' + p.partial_pads : '') + '</div></td><td class="num">' + pkInt(p.pcs) + ' pcs · ' + p.outboxes + ' outbox' + (p.outboxes === 1 ? '' : 'es') + '</td>' +
      '<td class="num"><input class="num" data-q="full" inputmode="numeric" value="' + p.full_cartons + '" aria-label="Full cartons to move"> <span class="small muted">full</span></td><td>' + (p.partial_cartons ? '<label class="small"><input type="checkbox" data-q="part" checked> partial carton (' + p.partial_pads + ' pcs)</label>' : '') + '</td><td class="act"><button class="btn sm" data-mv="pk">Move</button></td></tr>'));
    $('#dr-b', ov).innerHTML = '<div class="fg-drw">' + kvs([rmKv('Party Name', esc(r.party_name)), rmKv('Model Name', esc(r.model_name)), rmKv('Back / Side', esc(r.component)), rmKv('Pad dimensions (mm)', pkQ(r.length_mm) + ' × ' + pkQ(r.width_mm) + ' × ' + pkQ(r.thickness_mm)), rmKv('Distributor specification (mm)', esc(r.distributor)), rmKv('Resin / Flute', esc([r.resin, r.flute].filter(Boolean).join(' · '))),
      rmKv('Stock Location', fgLoc(r)), rmKv('Linked Sales Order ID', g.orders.length ? g.orders.map((o) => '<span class="mono">' + esc(o) + '</span>').join(', ') : '<span class="muted">none (General Stock)</span>')]) + (g.note ? '<div class="banner">' + esc(g.note) + '</div>' : '') +
      '<h3 class="rd-sub">Stock at this location</h3><div class="kgrid cut-kpis fg-kpis">' + pkoCard('Non-Packed Pcs', pkInt(r.nonpacked_pcs), 'pcs') + pkoCard('Packed Pcs', pkInt(r.packed_pcs), 'pcs') + pkoCard('Total Pcs', pkInt(r.total_pcs), 'pcs') + pkoCard('Total Outboxes', pkInt(r.outboxes), 'outboxes', mixed ? 'Mixed configurations' : r.pads_per_outbox ? r.pads_per_outbox + ' pcs per outbox' : 'Nothing packed here') + '</div>' +
      '<div class="kgrid cut-kpis fg-kpis">' + pkoCard('Total Pad CBM', rcn3(r.pad_cbm), 'CBM', 'L × W × H × pcs') + pkoCard('Total Outbox CBM', rcn3(r.outbox_cbm), 'CBM', 'Separate from pad CBM') + pkoCard('Pcs / Outbox', mixed ? 'Mixed' : r.pads_per_outbox === null ? '—' : pkInt(r.pads_per_outbox), '', mixed ? 'See the breakdown below' : '&nbsp;') + pkoCard('Outbox Size (mm)', r.outbox_size === 'Mixed' ? 'Mixed' : r.outbox_size || '—', '', 'L × W × H') + '</div>' +
      '<h3 class="rd-sub">Packed stock: packing configurations</h3>' + (g.packed.length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Packing Entry</th><th>Linked SO</th><th>Packed on</th><th class="num">Outboxes</th><th class="num">Pcs / Outbox</th><th class="num">Pcs</th><th>Outbox (mm)</th><th class="num">Outbox CBM</th><th class="num">Pad CBM</th></tr></thead><tbody>' +
        g.packed.map((p) => '<tr><td>' + pkoEntryLinks([p.packing_entry_id]) + '<div class="small muted mono">' + esc(p.packing_detail_id) + '</div></td><td>' + (p.order_id ? '<span class="mono">' + esc(p.order_id) + '</span>' : '<span class="muted">—</span>') + '</td><td>' + fmtDate(p.packing_date) + '</td><td class="num">' + p.outboxes + '<div class="small muted">' + p.full_cartons + ' full' + (p.partial_cartons ? ' + 1 partial' : '') + '</div></td><td class="num">' + p.pads_per_outbox + (p.partial_cartons ? '<div class="small muted">last: ' + p.partial_pads + '</div>' : '') + '</td><td class="num">' + pkInt(p.pcs) + '</td><td>' + p.outbox_length_mm + ' × ' + p.outbox_width_mm + ' × ' + p.outbox_height_mm + '</td><td class="num">' + rcn3(p.outbox_cbm) + '</td><td class="num">' + rcn3(p.pad_cbm) + '</td></tr>').join('') +
        '<tr class="cut-tot"><td colspan="3"><b>Total packed</b></td><td class="num"><b>' + pkInt(r.outboxes) + '</b></td><td></td><td class="num"><b>' + pkInt(r.packed_pcs) + '</b></td><td></td><td class="num"><b>' + rcn3(r.outbox_cbm) + '</b></td><td></td></tr></tbody></table></div>' : rmNone('Nothing is packed at this location.')) +
      '<h3 class="rd-sub">Non-packed stock: where it came from</h3>' + (g.nonpacked_sources.length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Cutting Entry</th><th>Date</th><th>Linked SO</th><th>Purpose</th><th>Flute</th><th class="num">Cut</th><th class="num">Still unpacked</th></tr></thead><tbody>' + g.nonpacked_sources.map((c) => '<tr><td><a href="#" class="lnk mono" data-cut="' + esc(c.cutting_entry_id) + '">' + esc(c.cutting_entry_id) + '</a></td><td>' + fmtDate(c.cutting_date) + '</td><td>' + (c.order_id ? '<span class="mono">' + esc(c.order_id) + '</span>' : '<span class="muted">—</span>') + '</td><td>' + esc(c.purpose) + '</td><td>' + esc(c.flute) + '</td><td class="num">' + pkInt(c.pieces) + '</td><td class="num">' + pkInt(c.remaining) + '</td></tr>').join('') + '</tbody></table></div><div class="small muted">Shows the cutting entries behind this product line. Its non-packed pieces are spread across them and the locations below.</div>' : rmNone('There are no non-packed pieces of this product.')) +
      '<h3 class="rd-sub">This product by location</h3><div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Location</th><th class="num">Non-Packed</th><th class="num">Packed</th><th class="num">Total Pcs</th><th class="num">Outboxes</th></tr></thead><tbody>' + g.locations.map((l) => '<tr class="' + (l.location_id === r.location_id ? 'fg-cur' : '') + '"><td>' + (l.location_id ? esc(l.location_name) + ' <span class="small muted mono">' + esc(l.location_code) + '</span>' : '<span class="muted">Unassigned</span>') + '</td><td class="num">' + pkInt(l.nonpacked_pcs) + '</td><td class="num">' + pkInt(l.packed_pcs) + '</td><td class="num">' + pkInt(l.total_pcs) + '</td><td class="num">' + pkInt(l.outboxes) + '</td></tr>').join('') + '</tbody></table></div>' +
      (canMove && movable.length ? '<h3 class="rd-sub">Assign / move stock to a location</h3><div class="small muted">Moves existing stock only; the total never changes. Packed stock moves by whole cartons.</div><div class="banner crit" id="fa-err" hidden></div>' +
        (dest.length ? '<div class="grid prr-grid fg-mvbar"><div class="f"><label for="fa-to">Move to</label>' + rmSel('id="fa-to"', dest.map((l) => [l.location_id, l.location_name + ' (' + l.location_code + ')']), '', 'Choose a location…') + '</div><div class="f"><label for="fa-rem">Remarks (optional)</label><input id="fa-rem" maxlength="300" autocomplete="off"></div></div><div class="tbl-wrap"><table class="t pk-t fg-mv"><thead><tr><th>Stock</th><th class="num">Here now</th><th class="num">Quantity to move</th><th></th><th></th></tr></thead><tbody>' + movable.join('') + '</tbody></table></div>'
          : '<div class="banner">' + (can('fg.loc.save') ? 'No other active location to move to. <a class="lnk" href="#settings/fg-locations" id="fa-go">Add one in Settings</a>.' : 'No other active location to move to. An Admin can add locations in Settings.') + '</div>') : '') +
      '<h3 class="rd-sub">Recent movements of this product</h3>' + (g.movements.length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Date & Time</th><th>Transaction</th><th>Type</th><th class="num">Pcs</th><th>From</th><th>To</th><th>Reference</th></tr></thead><tbody>' + g.movements.map((m) => '<tr><td>' + esc(fmtTs(m.ts)) + '</td><td class="mono small">' + esc(m.txn_id) + '</td><td><span class="pill ' + (fgPill[m.movement_type] || '') + '">' + esc(m.movement_type) + '</span></td><td class="num">' + fgSigned(m.pcs) + '</td><td>' + esc(m.from_location) + '</td><td>' + esc(m.to_location) + '</td><td class="mono small">' + esc(m.reference_id) + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('No movements yet.')) + '</div>';
    pkoBindView(ov); $$('[data-cut]', ov).forEach((a) => a.onclick = (e) => { e.preventDefault(); cutView(a.dataset.cut); }); if ($('#fa-go', ov)) $('#fa-go', ov).onclick = () => dr.close();
    $$('[data-mv]', ov).forEach((b) => b.onclick = async () => {
      const tr = b.closest('tr'), to = $('#fa-to', ov).value, er = $('#fa-err', ov); er.hidden = true;
      if (!to) { er.hidden = false; er.textContent = 'Choose the location to move the stock to.'; return; }
      const p = { request_id: uid(), stock_id: r.stock_id, from_location_id: r.location_id, to_location_id: to, remarks: $('#fa-rem', ov).value };
      if (b.dataset.mv === 'np') { p.bucket = 'Non-Packed'; p.pcs = $('[data-q="pcs"]', tr).value.trim(); } else { const pk = g.packed[+tr.dataset.i]; p.bucket = 'Packed'; p.detail_id = pk.packing_detail_id; p.full_cartons = $('[data-q="full"]', tr).value.trim(); p.partial_cartons = $('[data-q="part"]', tr) && $('[data-q="part"]', tr).checked ? 1 : 0; }
      b.disabled = true; busy = true;
      try { const x = await api('fg.assign', p); moved = to; toast('Moved ' + pkInt(x.pcs) + ' pcs to ' + (dest.filter((l) => l.location_id === to)[0] || {}).location_name + '.'); onChanged(); await render(); }
      catch (e) { b.disabled = false; er.hidden = false; er.textContent = e.details && e.details[0] ? e.details[0].message : e.message; }
    });
  }
  await render();
}

/* ====================================================== C. Stock Movement ====================================================== */
const FGM_CATS = [['', 'All Movements', 'all'], ['production', 'Production In', 'production'], ['packing', 'Packing', 'packing'], ['dispatch', 'Dispatch', 'dispatch'], ['transfers', 'Transfers', 'transfers'], ['returns', 'Returns', 'returns']];
const fgm2 = (n) => (n < 0 ? '−' : '') + dcN2(Math.abs(n));
const FGMV_COLS = [['txn_id', 'Transaction ID'], ['ts', 'Date & Time'], ['movement_type', 'Movement Type'], ['party_name', 'Party / Customer'], ['model_name', 'Model'], ['component', 'Pad Type'], ['dims', 'Pad Dimensions (mm)'], ['distributor', 'Distributor (mm)'], ['flute', 'Flute'], ['from_location', 'From Location'], ['to_location', 'To Location'], ['state', 'Stock State'], ['pcs', 'Quantity (Pcs)'], ['pad_cbm', 'CBM'], ['reference_id', 'Source Reference'], ['remarks', 'Remarks'], ['act', 'View Details']];
async function pageFgMoves(root) {
  const F = FG.mv; let seq = 0, combos = {};
  root.innerHTML = pageHead('Stock Movement', 'Track every finished goods movement from production to packing, dispatch, returns and internal transfers.', '<button class="btn" id="mv-csv" type="button">Export CSV</button><button class="btn primary" id="mv-xls" type="button">Export Excel</button>') + fgsNote() +
    '<div id="mv-kpi"></div><div class="panel"><div class="pb"><div class="toolbar cn-filters fg-filters" id="mv-f"></div></div></div><div class="seg fgmv-tabs" id="mv-tabs" role="tablist"></div><div class="panel fg-reg"><div class="ph"><h3>Transaction history</h3><span class="toolbar"><span class="muted small" id="mv-count"></span><span id="mv-cols"></span></span></div><div class="pb" id="mv-body"><div class="loading">Loading…</div></div></div>';
  $('#mv-f', root).innerHTML = '<div class="f wide"><label for="mf-q">Search</label><input id="mf-q" type="search" placeholder="Transaction ID, party, model, pad dimensions, reference" value="' + esc(F.q) + '" autocomplete="off"></div><div class="f"><label for="mf-t">Movement Type</label>' + rmSel('id="mf-t"', FG_TYPES.map((x) => [x, x]), F.type, 'All types') + '</div>' +
    '<div class="f"><label>Party</label><div id="mc-party"></div></div><div class="f"><label>Stock Location</label><div id="mc-loc"></div></div><div class="f"><label for="mf-a">From Date</label><input id="mf-a" type="date" value="' + esc(F.start) + '"></div><div class="f"><label for="mf-b">To Date</label><input id="mf-b" type="date" value="' + esc(F.end) + '"></div><div class="f"><label>&nbsp;</label><button class="btn" id="mf-reset" type="button">Reset Filters</button></div><div class="small pk-over cn-note" id="mf-err"></div>';
  combos.party = fgCombo($('#mc-party', root), { label: 'Party', all: 'All parties', options: [], value: F.party, onChange: (k) => { F.party = k; F.tbl.page = 1; load(); } });
  combos.loc = fgCombo($('#mc-loc', root), { label: 'Location', all: 'All locations', options: [], value: F.location, onChange: (k) => { F.location = k; F.tbl.page = 1; load(); } });
  $('#mf-q', root).oninput = debounce((e) => { F.q = e.target.value.trim(); F.tbl.page = 1; load(); }, 250); $('#mf-t', root).onchange = (e) => { F.type = e.target.value; F.tbl.page = 1; load(); };
  $('#mf-a', root).onchange = (e) => { F.start = e.target.value; F.tbl.page = 1; load(); }; $('#mf-b', root).onchange = (e) => { F.end = e.target.value; F.tbl.page = 1; load(); };
  const clear = () => { Object.assign(F, { q: '', type: '', party: '', location: '', start: '', end: '', category: '' }); ['mf-q', 'mf-t', 'mf-a', 'mf-b'].forEach((i) => { $('#' + i, root).value = ''; }); combos.party.fgSet(''); combos.loc.fgSet(''); F.tbl.page = 1; load(); };
  $('#mf-reset', root).onclick = clear;
  colsCtl($('#mv-cols', root), FGMV_COLS.map((c) => ({ key: c[0], label: c[1] })), F.hidden, () => { if (F.data) draw(); });
  const args = (all) => ({ q: F.q, type: F.type, party: F.party, location: F.location, start: F.start, end: F.end, category: F.category, all: all ? 1 : 0 });
  async function load() {
    const mine = ++seq, er = $('#mf-err', root); er.textContent = ''; if (F.start && F.end && F.start > F.end) { er.textContent = 'The From date cannot be later than the To date.'; return; } let d;
    try { d = await api('fg.moves', args(false)); } catch (e) { if (mine === seq && root.isConnected) $('#mv-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    if (mine !== seq || !root.isConnected) return; F.data = d; combos.party.fgSet(F.party, d.parties.map((p) => [p.key, p.name])); combos.loc.fgSet(F.location, [['__none', 'Unassigned']].concat(d.locations.map((l) => [l.location_id, l.location_name]))); draw();
  }
  const COLS = [{ key: 'txn_id', label: 'Transaction ID', html: (r) => '<span class="mono small">' + esc(r.txn_id) + '</span>' }, { key: 'ts', label: 'Date & Time', html: (r) => esc(fmtTs(r.ts)) },
    { key: 'movement_type', label: 'Movement Type', html: (r) => '<span class="pill ' + (fgPill[r.movement_type] || '') + '">' + esc(r.movement_type) + '</span>' }, { key: 'party_name', label: 'Party / Customer', html: (r) => esc(r.party_name) },
    { key: 'model_name', label: 'Model', html: (r) => (r.model_name ? esc(r.model_name) : '<span class="muted">—</span>') }, { key: 'component', label: 'Pad Type' },
    { key: 'dims', label: 'Pad Dimensions (mm)', sortVal: (r) => r.length_mm * 1e8 + r.width_mm * 1e4 + r.thickness_mm, html: (r) => fgsDims(r) }, { key: 'distributor', label: 'Distributor (mm)', html: (r) => fgDist(r.distributor) },
    { key: 'flute', label: 'Flute', html: (r) => (r.flute ? esc(r.flute) : '<span class="muted">—</span>') }, { key: 'from_location', label: 'From Location', html: (r) => esc(r.from_location) }, { key: 'to_location', label: 'To Location', html: (r) => esc(r.to_location) },
    { key: 'state', label: 'Stock State', html: (r) => esc(r.state) }, { key: 'pcs', label: 'Quantity (Pcs)', num: 1, html: (r) => '<b class="' + (r.pcs < 0 ? 'fg-neg' : '') + '">' + fgSigned(r.pcs) + '</b>' }, { key: 'pad_cbm', label: 'CBM', num: 1, html: (r) => fgm2(r.pad_cbm) },
    { key: 'reference_id', label: 'Source Reference', html: (r) => '<span class="mono small">' + esc(r.reference_id) + '</span>' + (r.order_id ? '<div class="small muted mono">' + esc(r.order_id) + '</div>' : '') }, { key: 'remarks', label: 'Remarks', nosort: 1, html: (r) => esc(r.remarks) },
    { key: 'act', label: 'Action', nosort: 1, html: (r) => '<button class="btn sm" type="button" data-view="' + esc(r.txn_id) + '">View Details</button>' }];
  COLS.forEach((c) => { if (!c.sortVal && !c.nosort) c.sortVal = (r) => r[c.key]; });
  function draw() {
    const d = F.data, k = d.kpi, n = d.counts, filt = !!(F.q || F.type || F.party || F.location || F.start || F.end);
    $('#mv-kpi', root).innerHTML = '<div class="kgrid cut-kpis fg-kpis fgmv-kpis">' + pkoCard('FG Inward', pkInt(k.inward_pcs), 'pcs', 'Received from Cutting') + pkoCard('Packed', pkInt(k.packed_pcs), 'pcs', 'Non-packed → packed') + pkoCard('Dispatched', pkInt(k.dispatched_pcs), 'pcs', 'Confirmed dispatches') + pkoCard('Transfers', pkInt(k.transfer_pcs), 'pcs', 'Between locations') + pkoCard('Returns', pkInt(k.returns_pcs), 'pcs', 'Back into inventory') + '</div><div class="small muted fgmv-note">Movement volumes for the filters below, not stock balances. Packing and transfers move stock without adding to it.</div>';
    $('#mv-tabs', root).innerHTML = FGM_CATS.map((c) => '<button type="button" role="tab" data-c="' + c[0] + '" class="' + (F.category === c[0] ? 'on' : '') + '" aria-selected="' + (F.category === c[0]) + '">' + c[1] + ' <span class="fgmv-n">' + pkInt(n[c[2]]) + '</span></button>').join('');
    $$('#mv-tabs [data-c]', root).forEach((b) => b.onclick = () => { F.category = b.dataset.c; F.tbl.page = 1; load(); });
    $('#mv-count', root).textContent = d.kpi.transactions + ' transaction' + (d.kpi.transactions === 1 ? '' : 's') + (d.truncated ? ' (newest 3,000 shown; exports include all)' : ''); const box = $('#mv-body', root);
    if (!d.rows.length) { box.innerHTML = '<div class="dd-empty"><b>No stock movements recorded for the selected period.</b><div class="muted">' + (filt || F.category ? 'Nothing matches the current filters.' : 'They appear automatically as production, packing and dispatch happen.') + '</div><div class="toolbar">' + (filt || F.category ? '<button class="btn" type="button" id="mv-clear">Clear filters</button>' : '') + '<a class="btn" href="#prod/cutting">Production</a><a class="btn" href="#pack/entry">Packing</a><a class="btn" href="#fg/adjust">Adjustments &amp; Transfers</a></div></div>'; const c = $('#mv-clear', box); if (c) c.onclick = clear; return; }
    const cols = COLS.filter((c) => !F.hidden[c.key]), t = tableHtml(cols, d.rows, { state: F.tbl, pageSize: 50, perOptions: [25, 50, 100] }); box.innerHTML = t.html.replace('class="tbl-wrap"', 'class="tbl-wrap fg-wrap"').replace('<table class="t"', '<table class="t fg-t fg-mt fgmv-t"'); bindTable(box, F.tbl, draw);
    const open = (id) => fgmDetail(id); $$('[data-view]', box).forEach((b) => b.onclick = (e) => { e.stopPropagation(); open(b.dataset.view); });
    $$('tbody tr', box).forEach((tr) => { const v = $('[data-view]', tr); if (v) { tr.classList.add('fgs-click'); tr.tabIndex = 0; tr.onclick = () => open(v.dataset.view); tr.onkeydown = (e) => { if (e.key === 'Enter') open(v.dataset.view); }; } });
  }
  const head = ['Transaction ID', 'Date & Time', 'Movement Type', 'Party / Customer', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Height (mm)', 'Distributor (mm)', 'Flute', 'From Location', 'To Location', 'Stock State', 'Quantity (Pcs)', 'CBM', 'Source Reference', 'Sales Order', 'User', 'Remarks'];
  const line = (r) => [r.txn_id, r.ts.replace('T', ' ').slice(0, 19), r.movement_type, r.party_name, r.model_name, r.component, r.length_mm, r.width_mm, r.thickness_mm, r.distributor, r.flute, r.from_location, r.to_location, r.state, r.pcs, dcN2(r.pad_cbm), r.reference_id, r.order_id, r.user, r.remarks];
  const scope = () => [['Category', (FGM_CATS.filter((c) => c[0] === F.category)[0] || FGM_CATS[0])[1]], ['Movement type', F.type || 'All'], ['Party', F.party ? (F.data.parties.filter((p) => p.key === F.party)[0] || {}).name || F.party : 'All'], ['Location', F.location ? (F.location === '__none' ? 'Unassigned' : (F.data.locations.filter((l) => l.location_id === F.location)[0] || {}).location_name || F.location) : 'All'], ['From', F.start || '—'], ['To', F.end || '—'], ['Search', F.q || '—']];
  const fetchAll = async (btn) => { btn.disabled = true; try { return await api('fg.moves', args(true)); } finally { btn.disabled = false; } };
  $('#mv-csv', root).onclick = async (e) => { if (!F.data || !F.data.rows.length) return; const d = await fetchAll(e.currentTarget); prrCsv('stock-movements', [['STOCK MOVEMENT'], ['Generated', fmtTs(d.generated_at || new Date().toISOString())], ...scope(), ['Transactions', d.rows.length], [], head, ...d.rows.map(line)]); };
  $('#mv-xls', root).onclick = async (e) => { if (!F.data || !F.data.rows.length) return; const d = await fetchAll(e.currentTarget);
    fgsXlsx('stock-movements', [{ name: 'Summary', rows: [[fgsB('STOCK MOVEMENT')], ...scope(), ['Transactions', { v: d.rows.length, s: 3 }], [], ['FG Inward (Pcs)', { v: d.kpi.inward_pcs, s: 3 }], ['Packed (Pcs)', { v: d.kpi.packed_pcs, s: 3 }], ['Dispatched (Pcs)', { v: d.kpi.dispatched_pcs, s: 3 }], ['Transfers (Pcs)', { v: d.kpi.transfer_pcs, s: 3 }], ['Returns (Pcs)', { v: d.kpi.returns_pcs, s: 3 }]], widths: [24, 34] },
      { name: 'Transactions', rows: [fgsH(head), ...d.rows.map((r) => line(r).map((v, i) => (i === 14 ? { v, s: 3 } : i === 15 ? { v: Number(r.pad_cbm), s: 5 } : v)))], widths: head.map((h) => Math.max(11, h.length + 2)) }]); };
  load();
}
async function fgmDetail(id) {
  const dr = prrDrawerShell('Transaction ' + id, 'Saved stock ledger record', true), ov = dr.el; let g;
  try { g = await api('fg.move.get', { txn_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const r = g.row, kv = (a) => '<div class="kv dr-kv wide3">' + a.map((p) => rmKv(p[0], p[1])).join('') + '</div>', bal = (b) => (b ? pkInt(b.total) + ' pcs <span class="small muted">(non-packed ' + pkInt(b.nonpacked) + ' · packed ' + pkInt(b.packed) + ')</span>' : '—'), a = g.adjustment;
  const links = [r.order_id ? ['Sales Order', '<span class="mono">' + esc(r.order_id) + '</span>'] : null, ['Source reference', '<span class="mono">' + esc(r.reference_id || '—') + '</span>']].filter(Boolean);
  $('#dr-b', ov).innerHTML = '<div class="fg-drw">' + kv([['Transaction reference', '<span class="mono">' + esc(r.txn_id) + '</span>'], ['Movement type', '<span class="pill ' + (fgPill[r.movement_type] || '') + '">' + esc(r.movement_type) + '</span>'], ['Source department', esc(r.dept || '—')], ...links, ['Created', esc(fmtTs(g.created_at))], ['Created by', esc(g.created_by || '—')]]) +
    '<h3 class="rd-sub">Item</h3>' + kv([['Party / Customer', esc(r.party_name)], ['Model', r.model_name ? esc(r.model_name) : '—'], ['Pad', esc(r.component) + ' ' + fgsDims(r)], ['Distributor (mm)', fgDist(r.distributor)], ['Flute', r.flute ? esc(r.flute) : '—'], ['Stock state', esc(r.state || '—')]]) +
    '<div class="kgrid cut-kpis fg-kpis">' + pkoCard('Quantity', fgSigned(r.pcs), 'pcs', esc(r.flow || '')) + pkoCard('CBM', fgm2(r.pad_cbm), 'CBM', '') + pkoCard('From', esc(r.from_location), '', '') + pkoCard('To', esc(r.to_location), '', '') + '</div>' +
    '<h3 class="rd-sub">Balance of this item</h3>' + kv([['Before this transaction', bal(g.before)], ['After this transaction', bal(g.after)]]) + '<div class="small muted">From the item\'s saved ledger events in time order. Packing and transfers leave the total unchanged.</div>' +
    (a ? '<h3 class="rd-sub">Adjustment and reversal trail</h3>' + kv([['Adjustment', '<span class="mono">' + esc(a.adj_id) + '</span> · ' + esc(a.txn_type)], ['Status', esc(a.status)], ['Reason', esc(a.reason || '—')], ['Reverses', a.reverses ? '<span class="mono">' + esc(a.reverses) + '</span>' : '—'], ['Reversed by', a.reversed_by ? '<span class="mono">' + esc(a.reversed_by) + '</span>' : '—'], ['Verification line', a.verification_line_id ? '<span class="mono">' + esc(a.verification_line_id) + '</span>' : '—']]) : (/^REV /.test(r.reference_id || '') ? '<h3 class="rd-sub">Reversal</h3><div class="small">This transfer reverses <span class="mono">' + esc(r.reference_id.slice(4)) + '</span>.</div>' : '')) +
    (r.remarks ? '<h3 class="rd-sub">Remarks</h3><div>' + esc(r.remarks) + '</div>' : '') + '<div class="small muted">Posted ledger records cannot be edited or deleted. Mistakes are fixed by a reversal.</div></div>';
}
const FG_TYPES = ['Production Inward', 'Packing Transfer', 'Dispatch Outward', 'Stock Return', 'Location Transfer', 'Stock Correction (+)', 'Stock Correction (−)', 'Damaged Stock / Write-Off', 'Adjustment Reversal'];

/* ====================================================== D. Settings › Finished Goods Store Locations ====================================================== */
async function pageFgLocations(root) {
  const F = FG.loc, adm = can('fg.loc.save'); let seq = 0, d = null;
  root.innerHTML = pageHead('Finished Goods Store Locations', 'Where finished goods are kept. Locations are entirely yours to define; none is built in. Stock shows Unassigned until it is assigned from the Finished Goods Stock Register.',
    (adm ? '<button class="btn primary" id="lc-new" type="button">' + icon('plus') + 'Add New Location</button>' : '') + '<a class="btn" href="#fg/register">Open Stock Register</a>') + '<div id="lc-kpis" class="loading">Loading…</div>' +
    '<div class="panel"><div class="pb"><div class="toolbar cn-filters"><div class="f wide"><label for="lf-q">Search location</label><input id="lf-q" type="search" placeholder="Name, code, warehouse, zone, rack" value="' + esc(F.q) + '" autocomplete="off"></div><div class="f"><label for="lf-s">Status</label>' + rmSel('id="lf-s"', [['Active', 'Active'], ['Inactive', 'Inactive']], F.status, 'All') + '</div><div class="f"><label>&nbsp;</label><button class="btn" id="lf-reset" type="button">Reset Filters</button></div></div></div></div>' +
    '<div class="panel"><div class="ph"><h3>Locations</h3><span class="muted small" id="lc-count"></span></div><div class="pb" id="lc-body"></div></div>';
  $('#lf-q', root).oninput = debounce((e) => { F.q = e.target.value.trim(); load(); }, 250); $('#lf-s', root).onchange = (e) => { F.status = e.target.value; load(); };
  $('#lf-reset', root).onclick = () => { F.q = ''; F.status = ''; $('#lf-q', root).value = ''; $('#lf-s', root).value = ''; load(); };
  if (adm) $('#lc-new', root).onclick = () => fgLocForm(null, load);
  async function load() {
    const mine = ++seq; try { d = await api('fg.loc.list', { q: F.q, status: F.status }); } catch (e) { if (mine === seq && root.isConnected) $('#lc-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; } if (mine !== seq || !root.isConnected) return; draw();
  }
  function draw() {
    $('#lc-kpis', root).className = ''; $('#lc-kpis', root).innerHTML = '<div class="kgrid cut-kpis fg-kpis">' + pkoCard('Locations', pkInt(d.kpi.total), '', 'Active and inactive') + pkoCard('Active', pkInt(d.kpi.active), '', 'Offered in stock selectors') + pkoCard('Unassigned Stock', pkInt(d.unassigned.stock_pcs), 'pcs', pkInt(d.unassigned.stock_outboxes) + ' outboxes without a location') + '<div></div></div>';
    $('#lc-count', root).textContent = d.rows.length + ' location' + (d.rows.length === 1 ? '' : 's'); const box = $('#lc-body', root);
    if (!d.rows.length) { box.innerHTML = rmNone(F.q || F.status ? 'No location matches these filters.' : 'No locations yet. Everything works without them; stock simply shows Unassigned. ' + (adm ? 'Use Add New Location when the stores are decided.' : 'An Admin can add locations.')); return; }
    const cols = [{ key: 'location_id', label: 'Location ID', html: (r) => '<span class="mono">' + esc(r.location_id) + '</span>' }, { key: 'location_name', label: 'Location Name', html: (r) => '<b>' + esc(r.location_name) + '</b>' }, { key: 'location_code', label: 'Code', html: (r) => '<span class="mono">' + esc(r.location_code) + '</span>' },
      { key: 'warehouse', label: 'Warehouse / Store', html: (r) => dspNone(r.warehouse) }, { key: 'zone', label: 'Zone / Section', html: (r) => dspNone(r.zone) }, { key: 'rack', label: 'Rack / Shelf', html: (r) => dspNone(r.rack) }, { key: 'description', label: 'Description', nosort: 1, html: (r) => dspNone(r.description) },
      { key: 'stock_pcs', label: 'Stock Held', num: 1, html: (r) => (r.stock_pcs ? pkInt(r.stock_pcs) + ' pcs<div class="small muted">' + pkInt(r.stock_outboxes) + ' outboxes</div>' : '<span class="muted">none</span>') }, { key: 'status', label: 'Status', html: (r) => '<span class="pill ' + (r.status === 'Active' ? 'ok' : 's-cancel') + '">' + esc(r.status) + '</span>' },
      { key: 'act', label: 'Action', nosort: 1, cls: 'act', html: (r) => (adm ? '<button class="btn sm" data-e="' + esc(r.location_id) + '">Edit</button> <button class="btn sm" data-t="' + esc(r.location_id) + '">' + (r.status === 'Active' ? 'Deactivate' : 'Activate') + '</button>' : '') }];
    cols.forEach((c) => { if (!c.sortVal && !c.nosort) c.sortVal = (r) => r[c.key]; }); const t = tableHtml(cols, d.rows, { state: F.tbl, pageSize: 25 }); box.innerHTML = t.html; bindTable(box, F.tbl, draw);
    const by = (id) => d.rows.filter((r) => r.location_id === id)[0]; $$('[data-e]', box).forEach((b) => b.onclick = () => fgLocForm(by(b.dataset.e), load)); $$('[data-t]', box).forEach((b) => b.onclick = () => fgLocToggle(by(b.dataset.t), load));
  }
  load();
}
function fgLocForm(cur, done) {
  const v = cur || {}, m = openModal('<div class="dialog-h"><h2>' + (cur ? 'Edit location ' + esc(cur.location_id) : 'Add New Location') + '</h2><div class="small muted">Only the name and a unique code are required. Stock already at a location keeps its link when you rename it.</div></div><div class="dialog-b"><div class="banner crit" id="lf-sum" hidden></div><div class="grid prr-grid">' +
    fld('Location Name', 'location_name', v.location_name || '', { req: 1, max: 80 }) + fld('Location Code', 'location_code', v.location_code || '', { req: 1, max: 20, hint: 'Unique, e.g. a rack label. Upper case is applied.' }) + fld('Warehouse / Store', 'warehouse', v.warehouse || '', { max: 80 }) + fld('Zone / Section', 'zone', v.zone || '', { max: 80 }) +
    fld('Rack / Shelf', 'rack', v.rack || '', { max: 80 }) + fld('Status', 'status', v.status || 'Active', { type: 'select', options: ['Active', 'Inactive'], blank: false }) + fld('Description', 'description', v.description || '', { type: 'textarea', max: 300, cls: 'span2', rows: 2 }) + '</div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lf-save">' + (cur ? 'Save changes' : 'Add Location') + '</button></div>', { locked: true });
  $$('[data-close]', m.el).forEach((b) => b.onclick = m.close); setTimeout(() => { const i = $('[data-f="location_name"]', m.el); if (i) i.focus(); }, 30);
  $('#lf-save', m.el).onclick = async () => {
    const btn = $('#lf-save', m.el); btn.disabled = true; const p = { location_id: cur ? cur.location_id : '', expected_version: cur ? cur.version : undefined }; ['location_name', 'location_code', 'warehouse', 'zone', 'rack', 'status', 'description'].forEach((k) => { p[k] = val(m.el, k); });
    try { const r = await api('fg.loc.save', p); m.close(); toast(cur ? (r.changed ? 'Location saved.' : 'Nothing changed.') : 'Location ' + r.location_id + ' added. It now appears in the stock location lists.'); done(); }
    catch (e) { btn.disabled = false; const loose = rmShowErrors(m.el, '#lf-sum', e.details, 'Please fix'); if (e.code !== 'VALIDATION' || loose.length) { const s = $('#lf-sum', m.el); s.hidden = false; s.innerHTML = esc(e.code === 'VALIDATION' ? loose.join(' ') : e.message); } }
  };
}
function fgLocToggle(r, done) {
  const to = r.status === 'Active' ? 'Inactive' : 'Active', hold = r.stock_pcs > 0;
  const m = openModal('<div class="dialog-h"><h2>' + (to === 'Inactive' ? 'Deactivate' : 'Activate') + ' ' + esc(r.location_name) + '?</h2></div><div class="dialog-b"><div class="small">' + (to === 'Inactive' ? (hold ? '<b>' + pkInt(r.stock_pcs) + ' pcs (' + pkInt(r.stock_outboxes) + ' outboxes)</b> are stored here. They stay here and keep showing under this location, and every past record keeps its reference. ' : 'No stock is stored here. Past records keep their reference. ') + 'No new stock can be assigned to an inactive location, and it leaves the location lists. Locations are never deleted.' : 'It will appear again in the location lists and new stock can be assigned to it.') + '</div><div class="banner crit" id="lt-err" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn ' + (to === 'Inactive' ? 'danger solid' : 'primary') + '" id="lt-ok">' + (to === 'Inactive' ? 'Deactivate' : 'Activate') + '</button></div>', { locked: true });
  $$('[data-close]', m.el).forEach((b) => b.onclick = m.close);
  $('#lt-ok', m.el).onclick = async () => { const b = $('#lt-ok', m.el); b.disabled = true; try { await api('fg.loc.save', { location_id: r.location_id, location_name: r.location_name, location_code: r.location_code, warehouse: r.warehouse, zone: r.zone, rack: r.rack, description: r.description, status: to, expected_version: r.version }); m.close(); toast(r.location_name + (to === 'Inactive' ? ' deactivated.' : ' activated.')); done(); } catch (e) { b.disabled = false; const s = $('#lt-err', m.el); s.hidden = false; s.textContent = e.message; } };
}
