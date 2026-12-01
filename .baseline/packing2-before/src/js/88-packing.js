'use strict';
/* ---------- Packing Department: Packing Dashboard + Daily Packing Entry (full page) ----------
   Packing records what was actually packed: pad pieces by size, and the outer cartons (outboxes) they went into.
   Sources: a Daily Production ID (a Daily Cutting Report entry) or a Sales Order ID. Availability always comes from the server (cut pieces minus pieces already packed).
   Reuses the shell, drawer shell, table helper and date helpers of the earlier modules. Nothing here marks anything dispatched. */
const PKD = { period: 'month', tbl: {} };
Object.assign(RM_ACT, { PAK_CREATE: 'Packing entry created', PAK_UPDATE: 'Packing entry edited', PAK_CONFIG_CREATE: 'Outbox configuration added', PAK_CONFIG_UPDATE: 'Outbox configuration changed' });

(window.NAV_MODULES = window.NAV_MODULES || []).push({ key: 'pack', label: 'Packing Department', icon: 'pack', requires: 'pack.report', home: '#pack/dashboard', items: [
  ['#pack/dashboard', 'Packing Dashboard'], ['#pack/entry', 'Daily Packing Entry'], ['soon', 'Order Wise Packing Status'], ['soon', 'Dispatch Readiness'], ['soon', 'Packing Report']] });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  let m; const deny = () => (pg.innerHTML = pageHead('Packing Department', '') + '<div class="banner warn">Your role cannot open the Packing Department.</div>');
  if (h === 'pack/dashboard') return { nav: 'pack/dashboard', crumb: 'Packing Department › Packing Dashboard', run: () => (can('pack.report') ? pagePackDash(pg) : deny()) };
  if (h === 'pack/entry' || (m = /^pack\/entry\/(PAK-\d{4}-\d{4,})$/.exec(h))) return { nav: 'pack/entry', crumb: 'Packing Department › Daily Packing Entry' + (m ? ' › Edit ' + m[1] : ''), run: () => (can('pack.save') ? pagePackEntry(pg, m ? m[1] : '') : (pg.innerHTML = pageHead('Daily Packing Entry', '') + '<div class="banner warn">Your role can view packing but cannot record it.</div>')) };
  return null;
});

const pkInt = (n) => Number(n || 0).toLocaleString('en-IN');
const pkQ = (n) => (n == null || n === '' || isNaN(n) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 3 }));
const pkNum = (v) => { v = String(v == null ? '' : v).replace(/,/g, '').trim(); return v === '' ? NaN : Number(v); };
const pkWhole = (v) => { const n = pkNum(v); return isFinite(n) && n >= 1 && Math.floor(n) === n ? n : NaN; };
const pkPosNum = (v) => { const n = pkNum(v); return isFinite(n) && n > 0 ? n : NaN; };
const pkSrcLabel = (t) => (t === 'Sales Order' ? 'Sales Order' : 'Daily Production');
/** Pad CBM and the outbox arithmetic for ONE pad size; mirrors the server. Zero pieces = zero outboxes; a partial carton is one physical carton. */
const pkPadCbm = (l, w, t, pcs) => (isNaN(pcs) ? 0 : (l * w * t * pcs) / 1e9);
const pkOutbox = (pcs, per, ol, ow, oh) => {
  if (isNaN(pcs) || pcs <= 0 || isNaN(per)) return { full: 0, partial: 0, total: 0, cbm: 0 };
  const total = Math.ceil(pcs / per); return { full: Math.floor(pcs / per), partial: pcs % per, total, cbm: isNaN(ol * ow * oh) ? 0 : (ol * ow * oh * total) / 1e9 };
};
const pkMeta = async () => api('pack.meta');

/* ====================================================== Packing Dashboard ====================================================== */
async function pagePackDash(root) {
  root.innerHTML = pageHead('Packing Dashboard', 'What has been packed, and how, from saved packing entries.', (can('pack.save') ? '<a class="btn primary" href="#pack/entry">' + icon('plus') + 'New Packing Entry</a>' : '')) + '<div id="pk-body" class="loading">Loading…</div>';
  const body = $('#pk-body', root); let seq = 0;
  const tabs = [['today', 'Today'], ['last7', 'Last 7 Days'], ['month', 'This Month'], ['all', 'All Time']];
  async function load() {
    const mine = ++seq; let d;
    try { d = await api('pack.report', { mode: PKD.period }); } catch (e) { if (mine === seq && root.contains(body)) body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    if (mine !== seq || !root.contains(body)) return;
    body.className = ''; draw(d);
  }
  function draw(d) {
    const K = d.kpi, card = (label, v, unit, note) => '<div class="kcard"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b>' + (unit ? ' <span>' + unit + '</span>' : '') + '</div><small class="muted">' + (note || '&nbsp;') + '</small></div>';
    const P = d.distribution.production, SO = d.distribution.sales, tot = P.pcs + SO.pcs, pct = (n) => (tot ? Math.round((n / tot) * 1000) / 10 : 0);
    const bar = (label, hint, o, cls) => '<div class="pk-dist"><div class="pk-dist-h"><b>' + label + '</b><span class="muted small">' + hint + '</span><span class="pk-dist-n"><b>' + pkInt(o.pcs) + '</b> pcs <span class="muted small">' + o.entries + ' entr' + (o.entries === 1 ? 'y' : 'ies') + '</span></span></div><div class="pk-bar" role="img" aria-label="' + label + ': ' + pct(o.pcs) + ' percent"><i class="' + cls + '" style="width:' + pct(o.pcs) + '%"></i></div></div>';
    body.innerHTML = '<div class="seg pk-seg" id="pk-tabs">' + tabs.map((t) => '<button data-t="' + t[0] + '" class="' + (PKD.period === t[0] ? 'on' : '') + '">' + t[1] + '</button>').join('') + '</div>' +
      '<div class="kgrid cut-kpis">' + card('Total Packed Pads', pkInt(K.pads), 'pcs', K.entries + ' packing entr' + (K.entries === 1 ? 'y' : 'ies')) + card('Pad CBM', rcn3(K.pad_cbm), 'CBM', 'Volume of packed pads') + card('Total Outboxes', pkInt(K.outboxes), 'cartons', 'Partial cartons count as one') + card('Outbox CBM', rcn3(K.outbox_cbm), 'CBM', 'Shipping volume') + '</div>' +
      '<div class="panel"><div class="ph"><h3>Packing Distribution</h3><span class="muted small">Packed pieces by source</span></div><div class="pb">' + bar('Daily Production ID', 'Stock and production-linked packing', P, 'a') + bar('Sales Order ID', 'Packing against a customer order', SO, 'b') + '</div></div>' +
      '<div class="panel"><div class="ph"><h3>Recent Packing Entries</h3><span class="muted small" id="pk-count"></span></div><div class="pb" id="pk-reg"></div></div>';
    $$('#pk-tabs button', root).forEach((b) => b.onclick = () => { PKD.period = b.dataset.t; PKD.tbl = {}; load(); });
    drawReg(d);
  }
  function drawReg(d) {
    const box = $('#pk-reg', root), rows = d.rows; $('#pk-count', root).textContent = rows.length + ' in this period';
    if (!rows.length) { box.innerHTML = rmNone('No packing recorded in this period.' + (can('pack.save') ? ' Use New Packing Entry to record the day’s packing.' : '')); return; }
    const cols = [
      { key: 'packing_date', label: 'Date', html: (r) => fmtDate(r.packing_date) },
      { key: 'packing_entry_id', label: 'Entry ID', html: (r) => '<a href="#" class="lnk mono" data-a="view" data-id="' + esc(r.packing_entry_id) + '">' + esc(r.packing_entry_id) + '</a>' },
      { key: 'source_type', label: 'Source', html: (r) => '<span class="pill ' + (r.source_type === 'Sales Order' ? 's-prod' : '') + '">' + esc(pkSrcLabel(r.source_type)) + '</span>' },
      { key: 'source_id', label: 'Source ID', html: (r) => '<span class="mono">' + esc(r.source_id) + '</span>' },
      { key: 'party_name', label: 'Party', html: (r) => (r.party_name ? esc(r.party_name) : '<span class="muted">—</span>') },
      { key: 'total_pcs', label: 'Pad Pcs', num: 1, html: (r) => pkInt(r.total_pcs) },
      { key: 'total_outboxes', label: 'Outboxes', num: 1, html: (r) => pkInt(r.total_outboxes) },
      { key: 'total_outbox_cbm', label: 'Outbox CBM', num: 1, html: (r) => rcn3(r.total_outbox_cbm) }];
    cols.forEach((c) => { c.sortVal = (r) => r[c.key]; });
    const t = tableHtml(cols, rows, { state: PKD.tbl, pageSize: 10 }); box.innerHTML = t.html;
    bindTable(box, PKD.tbl, () => drawReg(d));
    $$('[data-a="view"]', box).forEach((b) => b.onclick = (e) => { e.preventDefault(); pkView(b.dataset.id); });
  }
  load();
}

/* ====================================================== entry details (read-only drawer) ====================================================== */
async function pkView(id) {
  const dr = prrDrawerShell(id, 'Packing entry', true), ov = dr.el; let g;
  try { g = await api('pack.get', { entry_id: id }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const h = g.entry, d = g.details;
  const tbl = '<div class="tbl-wrap"><table class="t cut-sizes"><thead><tr><th>#</th><th>Pad size (mm)</th><th>Resin</th><th>Flute</th><th>GSM</th><th class="num">Packed</th><th class="num">Pad CBM</th><th>Outbox (mm)</th><th class="num">Pads / box</th><th class="num">Full</th><th class="num">Partial</th><th class="num">Outboxes</th><th class="num">Outbox CBM</th></tr></thead><tbody>' +
    d.map((x) => '<tr><td class="muted">' + x.row_no + '</td><td>' + esc(x.component) + ' ' + pkQ(x.length_mm) + ' × ' + pkQ(x.width_mm) + ' × ' + pkQ(x.thickness_mm) + '</td><td>' + (x.resin ? esc(x.resin) : '—') + '</td><td>' + (x.flute ? esc(x.flute) : '—') + '</td><td>' + (x.gsm ? esc(x.gsm) : '<span class="muted" title="GSM is not recorded for pads in the ERP">—</span>') + '</td><td class="num">' + pkInt(x.packed_pcs) + '</td><td class="num">' + rcn3(x.pad_cbm) + '</td><td>' + pkQ(x.outbox_length_mm) + ' × ' + pkQ(x.outbox_width_mm) + ' × ' + pkQ(x.outbox_height_mm) + '</td><td class="num">' + pkInt(x.pads_per_outbox) + '</td><td class="num">' + x.full_outboxes + '</td><td class="num">' + x.partial_pads + '</td><td class="num">' + x.total_outboxes + '</td><td class="num">' + rcn3(x.outbox_cbm) + '</td></tr>').join('') +
    '</tbody><tfoot><tr class="cut-tot"><td colspan="5"><b>Total · ' + h.total_lines + ' pad size' + (h.total_lines === 1 ? '' : 's') + '</b></td><td class="num"><b>' + pkInt(h.total_pcs) + '</b></td><td class="num"><b>' + rcn3(h.total_pad_cbm) + '</b></td><td></td><td></td><td></td><td></td><td class="num"><b>' + pkInt(h.total_outboxes) + '</b></td><td class="num"><b>' + rcn3(h.total_outbox_cbm) + '</b></td></tr></tfoot></table></div>';
  $('#dr-b', ov).innerHTML = '<div class="kv dr-kv wide3">' + [rmKv('Packing Entry ID', '<span class="mono">' + esc(h.packing_entry_id) + '</span>'), rmKv('Packing Date', esc(fmtDate(h.packing_date))), rmKv('Status', '<span class="pill ok">' + esc(h.status) + '</span> <span class="muted small">not dispatched</span>'),
    rmKv('Source', esc(pkSrcLabel(h.source_type))), rmKv('Source ID', '<span class="mono">' + esc(h.source_id) + '</span>'), rmKv('Sales Order ID', h.order_id ? '<span class="mono">' + esc(h.order_id) + '</span>' : ''),
    rmKv('Party', esc(h.party_name)), rmKv('Total Packed Pads', pkInt(h.total_pcs)), rmKv('Total Pad CBM', rcn3(h.total_pad_cbm)), rmKv('Total Outboxes', pkInt(h.total_outboxes)), rmKv('Total Outbox CBM', rcn3(h.total_outbox_cbm)), rmKv('Remarks', esc(h.remarks)),
    rmKv('Created By', esc(h.created_by) + ' <span class="muted small">' + fmtTs(h.created_at) + '</span>'), rmKv('Updated By', esc(h.updated_by) + ' <span class="muted small">' + fmtTs(h.updated_at) + '</span>')].join('') + '</div>' +
    '<div class="dr-act-row">' + (can('pack.save') ? '<a class="btn" id="ac-edit" href="#pack/entry/' + esc(id) + '">' + icon('edit') + 'Edit entry</a>' : '') + '</div>' +
    '<h3 class="rd-sub">Pad and outbox details</h3>' + tbl + '<h3 class="rd-sub">History</h3>' + rmAuditHtml(g.history);
  if ($('#ac-edit', ov)) $('#ac-edit', ov).addEventListener('click', () => dr.close());
}

/* ====================================================== outbox configuration master (drawer) ====================================================== */
async function pkConfigDrawer(onClose) {
  const dr = prrDrawerShell('Outbox configurations', 'A pad size and the carton it ships in. These are suggested on the packing entry; the operator can still change them.', true), ov = dr.el; let cfgs = [], editing = null;
  dr.onClose = onClose;
  const canEdit = can('pack.config.save');
  async function load() { cfgs = (await pkMeta()).configs; draw(); }
  function draw() {
    const c = editing || {};
    $('#dr-b', ov).innerHTML = (canEdit ? '<div class="banner crit" id="oc-sum" hidden></div><div class="prr-sec"><h3>' + (editing && editing.config_id ? 'Change ' + esc(editing.config_id) : 'Add a configuration') + '</h3><div class="grid prr-grid">' +
      fld('Name (optional)', 'config_name', c.config_name || '', { max: 80, ph: 'e.g. 1200 back, 8 per carton' }) + fld('Active', 'active', c.active || 'Yes', { type: 'select', options: ['Yes', 'No'] }) +
      fld('Pad length (mm)', 'pad_length_mm', c.pad_length_mm || '', { req: 1, inputmode: 'decimal' }) + fld('Pad width (mm)', 'pad_width_mm', c.pad_width_mm || '', { req: 1, inputmode: 'decimal' }) + fld('Pad thickness (mm)', 'pad_thickness_mm', c.pad_thickness_mm || '', { req: 1, inputmode: 'decimal' }) +
      fld('Pads per outbox', 'pads_per_outbox', c.pads_per_outbox || '', { req: 1, inputmode: 'numeric' }) +
      fld('Outbox length (mm)', 'outbox_length_mm', c.outbox_length_mm || '', { req: 1, inputmode: 'decimal' }) + fld('Outbox width (mm)', 'outbox_width_mm', c.outbox_width_mm || '', { req: 1, inputmode: 'decimal' }) + fld('Outbox height (mm)', 'outbox_height_mm', c.outbox_height_mm || '', { req: 1, inputmode: 'decimal' }) +
      '</div><div class="prr-addrow"><button class="btn primary" id="oc-save">' + (editing && editing.config_id ? 'Save changes' : 'Add configuration') + '</button>' + (editing ? ' <button class="btn" id="oc-new">Cancel</button>' : '') + '</div></div>' : '<div class="banner">Only Admin and Planning can change outbox configurations.</div>') +
      '<div class="prr-sec"><h3>Configurations</h3>' + (cfgs.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>ID</th><th>Name</th><th>Pad size (mm)</th><th>Outbox (mm)</th><th class="num">Pads / box</th><th>Active</th><th></th></tr></thead><tbody>' +
        cfgs.map((x) => '<tr><td class="mono">' + esc(x.config_id) + '</td><td>' + esc(x.config_name) + '</td><td>' + pkQ(x.pad_length_mm) + ' × ' + pkQ(x.pad_width_mm) + ' × ' + pkQ(x.pad_thickness_mm) + '</td><td>' + pkQ(x.outbox_length_mm) + ' × ' + pkQ(x.outbox_width_mm) + ' × ' + pkQ(x.outbox_height_mm) + '</td><td class="num">' + x.pads_per_outbox + '</td><td>' + (x.active === 'Yes' ? '<span class="pill ok">Active</span>' : '<span class="pill">Inactive</span>') + '</td><td class="act">' + (canEdit ? '<button class="btn sm" data-edit="' + esc(x.config_id) + '">Change</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>'
        : rmNone('No outbox configurations yet. Until one is added, the carton size and pads per outbox are typed on each packing entry.')) + '</div>';
    $$('[data-edit]', ov).forEach((b) => b.onclick = () => { editing = cfgs.filter((x) => x.config_id === b.dataset.edit)[0]; draw(); });
    if ($('#oc-new', ov)) $('#oc-new', ov).onclick = () => { editing = null; draw(); };
    if ($('#oc-save', ov)) $('#oc-save', ov).onclick = async () => {
      const btn = $('#oc-save', ov); btn.disabled = true; const p = { config_id: editing ? editing.config_id : undefined };
      ['config_name', 'active', 'pad_length_mm', 'pad_width_mm', 'pad_thickness_mm', 'pads_per_outbox', 'outbox_length_mm', 'outbox_width_mm', 'outbox_height_mm'].forEach((k) => { p[k] = val(ov, k); });
      try { await api('pack.config.save', p); toast('Outbox configuration saved.'); editing = null; await load(); }
      catch (e) { btn.disabled = false; const s = $('#oc-sum', ov); if (e.code === 'VALIDATION') { const loose = rmShowErrors(ov, '#oc-sum', e.details, 'Please fix'); if (loose.length) { s.hidden = false; s.innerHTML += esc(loose.join(' ')); } } else { s.hidden = false; s.textContent = e.message; } }
    };
  }
  await load();
}

/* ====================================================== Daily Packing Entry (full page) ====================================================== */
async function pagePackEntry(root, editId) {
  let meta, edit = null;
  try { meta = await pkMeta(); if (editId) edit = await api('pack.get', { entry_id: editId }); } catch (e) { root.innerHTML = pageHead('Daily Packing Entry', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const today = meta.today, E = edit ? edit.entry : null;
  const st = { type: E ? E.source_type : 'Daily Production', date: E ? E.packing_date : today, remarks: E ? E.remarks : '', source: null, lines: [], rid: uid(), saving: false, version: E ? E.version : undefined, results: [], ol: 0, loading: false };
  root.innerHTML = pageHead(E ? 'Edit Packing Entry ' + E.packing_entry_id : 'Daily Packing Entry', E ? 'Change the pieces or cartons of this entry. Its own pieces are available to it again while you edit, and nothing is deducted twice.' : 'Record what was actually packed today: pad pieces by size, then the outboxes they went into.',
    '<a class="btn" href="#pack/dashboard">Back to dashboard</a>') + '<div id="pe-sum" class="banner crit" hidden></div>' +
    '<div class="panel" id="pe-s1"></div><div class="panel" id="pe-s2"></div><div class="panel" id="pe-s3"></div><div class="panel" id="pe-s4"></div>';
  const q = (s) => $(s, root);

  /* ---- cfg helpers: configurations that suit a pad size, from the master (fresh from the server) ---- */
  const cfgFor = (l) => meta.configs.filter((c) => c.active === 'Yes' && c.pad_length_mm === l.length_mm && c.pad_width_mm === l.width_mm && c.pad_thickness_mm === l.thickness_mm);
  const fillCfg = (l, c) => { l.cfg = c.config_id; l.ol = c.outbox_length_mm; l.ow = c.outbox_width_mm; l.oh = c.outbox_height_mm; l.per = c.pads_per_outbox; };
  const blankOutbox = (l) => { l.cfg = ''; l.ol = ''; l.ow = ''; l.oh = ''; l.per = ''; };
  const sizeLabel = (l) => esc(l.component) + ' ' + pkQ(l.length_mm) + ' × ' + pkQ(l.width_mm) + ' × ' + pkQ(l.thickness_mm);

  /* ---- Section 01: packing source ---- */
  function drawS1() {
    const s = st.source, lock = !!E;
    q('#pe-s1').innerHTML = '<div class="ph"><h3>01 · Packing Source</h3></div><div class="pb"><div class="seg pk-seg" id="pe-tabs" role="tablist">' + PK_TABS.map((t) => '<button role="tab" data-t="' + t[0] + '" class="' + (st.type === t[0] ? 'on' : '') + '"' + (lock ? ' disabled' : '') + '>' + t[1] + '</button>').join('') + '</div>' +
      '<div class="grid prr-grid pk-s1">' + fld('Packing Date', 'packing_date', st.date, { type: 'date', req: 1, attrs: 'max="' + today + '"' }) +
      '<div class="f" data-field="source_id"><label for="pe-sq">' + (st.type === 'Sales Order' ? 'Sales Order ID' : 'Daily Production ID') + ' <span class="req">*</span></label><div id="pe-sbox"></div><div class="hint">' + (st.type === 'Sales Order' ? 'Orders from the Sales module.' : 'Cutting entries that still have pieces to pack.') + '</div><div class="err"></div></div>' +
      '<div class="f"><label>Source Status <span class="small muted">(read-only)</span></label><div class="prr-auto" id="pe-status">' + (s ? esc(s.status) : '—') + '</div></div>' +
      '<div class="f"><label>Party Name <span class="small muted">(read-only)</span></label><div class="prr-auto" id="pe-party">' + (s && s.party_name ? esc(s.party_name) : '—') + '</div></div>' +
      fld('Remarks', 'remarks', st.remarks, { type: 'textarea', max: 500, cls: 'span2', rows: 2 }) + '</div>' +
      (s && st.type === 'Daily Production' ? '<div class="small muted pk-note">Cut on ' + esc(fmtDate(s.date)) + (s.purpose ? ' · ' + esc(s.purpose) : '') + (s.order_id ? ' · Sales Order ' + esc(s.order_id) : ' · stock, no Sales Order') + (s.flute ? ' · flute ' + esc(s.flute) : '') + '</div>' : '') + '</div>';
    $$('#pe-tabs button', root).forEach((b) => b.onclick = () => switchType(b.dataset.t));
    $('[data-f="packing_date"]', root).addEventListener('change', (e) => { st.date = e.target.value; });
    $('[data-f="remarks"]', root).addEventListener('input', (e) => { st.remarks = e.target.value; });
    drawSBox();
  }
  const PK_TABS = [['Daily Production', 'Daily Production ID'], ['Sales Order', 'Sales Order ID']];
  /** Switching the source throws away EVERYTHING that came from the previous one: the selected record, its lines, quantities and outbox entries. */
  function switchType(t) {
    if (t === st.type || E) return; st.type = t; st.source = null; st.lines = []; st.results = []; st.ol++; $('#pe-sum', root).hidden = true;
    drawS1(); drawLines(); calc();
  }
  function drawSBox() {
    const box = q('#pe-sbox'), s = st.source;
    if (s) {
      box.innerHTML = '<div class="cut-chip"><div><b class="mono">' + esc(s.id) + '</b> <span class="muted">' + esc(s.party_name || (st.type === 'Daily Production' ? 'Stock / no party' : '')) + '</span></div>' + (E ? '' : '<button class="btn sm" id="pe-change" type="button">Change</button>') + '</div>';
      if (q('#pe-change')) q('#pe-change').onclick = () => { st.source = null; st.lines = []; st.ol++; drawS1(); drawLines(); calc(); const i = q('#pe-sq'); if (i) i.focus(); };
      return;
    }
    box.innerHTML = '<input id="pe-sq" type="search" placeholder="' + (st.type === 'Sales Order' ? 'Search Sales Order ID, customer or model…' : 'Search Production ID, order, party or flute…') + '" autocomplete="off" aria-label="Search source"><div class="cut-olist" id="pe-slist" role="listbox"></div>';
    const find = debounce(async () => {
      const text = q('#pe-sq') ? q('#pe-sq').value : '', mine = ++st.ol, type = st.type;
      try { const r = await api('pack.sources', { type, q: text }); if (mine !== st.ol || type !== st.type || !q('#pe-slist')) return; st.results = r.items; paint(r.total); }
      catch (e) { if (q('#pe-slist')) q('#pe-slist').innerHTML = '<div class="small cut-oempty">' + esc(e.message) + '</div>'; }
    }, 200);
    q('#pe-sq').oninput = find; q('#pe-sq').onfocus = () => { if (!st.results.length) find(); else paint(); };
    function paint(total) {
      const l = q('#pe-slist'); if (!l) return;
      l.innerHTML = st.results.length ? st.results.map((o, i) => '<button type="button" class="cut-opt" role="option" data-si="' + i + '"><b class="mono">' + esc(o.id) + '</b> <span>' + esc(o.party_name || (st.type === 'Daily Production' ? (o.purpose || 'Stock') : '')) + '</span><span class="small muted">' +
        (st.type === 'Daily Production' ? esc(fmtDate(o.date)) + ' · ' + esc(o.purpose) + (o.order_id ? ' · ' + esc(o.order_id) : '') + ' · flute ' + esc(o.flute) + ' · <b>' + pkInt(o.available_pcs) + '</b> pcs left to pack' : esc(o.models || '') + ' · ' + esc(o.status) + ' · ' + pkInt(o.total_qty) + ' pcs ordered') + '</span></button>').join('') +
        (total > st.results.length ? '<div class="small muted cut-oempty">Showing ' + st.results.length + ' of ' + total + '. Type to narrow the list.</div>' : '') : '<div class="small muted cut-oempty">' + (st.type === 'Daily Production' ? 'Nothing is waiting to be packed. Cut pieces appear here once recorded in the Daily Cutting Report.' : 'No matching Sales Order.') + '</div>';
      $$('[data-si]', l).forEach((b) => b.onclick = () => pick(st.results[+b.dataset.si].id));
    }
  }
  /** Fetches the chosen source fresh from the server: its specification, pieces cut, pieces already packed, and what is left to pack. */
  async function pick(id, keepVals) {
    const type = st.type; st.loading = true;
    q('#pe-s2').innerHTML = '<div class="ph"><h3>02 · Pad Packing Details</h3></div><div class="pb loading">Loading…</div>';
    let r; try { r = await api('pack.source', { type, id, entry_id: E ? E.packing_entry_id : undefined }); } catch (e) { st.loading = false; showErr(e); drawLines(); return; }
    if (type !== st.type) return;                                   // the operator switched tabs while this was loading
    st.loading = false; st.source = r.source; st.results = [];
    st.lines = r.lines.map((l) => { const o = Object.assign({}, l, { pack: '', cfg: '', ol: '', ow: '', oh: '', per: '' }), mine = keepVals && keepVals[l.source_line_id];
      if (mine) { o.pack = mine.packed_pcs; if (mine.outbox_config_id && meta.configs.some((c) => c.config_id === mine.outbox_config_id)) o.cfg = mine.outbox_config_id; o.ol = mine.outbox_length_mm; o.ow = mine.outbox_width_mm; o.oh = mine.outbox_height_mm; o.per = mine.pads_per_outbox; }
      else { const c = cfgFor(o)[0]; if (c) fillCfg(o, c); }
      return o; });
    $('#pe-sum', root).hidden = true; drawS1(); drawLines(); calc();
  }

  /* ---- Sections 02 + 03 ---- */
  let activeKey = '';
  const isActive = (l) => !isNaN(pkWhole(l.pack));
  function drawLines() {
    const so = st.type === 'Sales Order';
    if (!st.source) { q('#pe-s2').innerHTML = '<div class="ph"><h3>02 · Pad Packing Details</h3></div><div class="pb">' + rmNone('Choose a ' + (so ? 'Sales Order ID' : 'Daily Production ID') + ' in section 01. Its pad sizes and the quantities available to pack appear here.') + '</div>'; q('#pe-s3').innerHTML = '<div class="ph"><h3>03 · Outbox Packing Details</h3></div><div class="pb">' + rmNone('Outbox details appear once pad pieces are entered.') + '</div>'; activeKey = ''; return; }
    if (!st.lines.length) { q('#pe-s2').innerHTML = '<div class="ph"><h3>02 · Pad Packing Details</h3></div><div class="pb">' + rmNone(so ? 'This order has no pad lines.' : 'Every piece of this entry has already been packed.') + '</div>'; q('#pe-s3').innerHTML = ''; activeKey = ''; return; }
    q('#pe-s2').innerHTML = '<div class="ph"><h3>02 · Pad Packing Details</h3><span class="muted small">Only the packed quantity is typed; everything else comes from the ' + (so ? 'order and the cutting records' : 'cutting record') + '.</span></div><div class="pb">' +
      '<div class="tbl-wrap"><table class="t lines pk-lines"><thead><tr><th>#</th><th>Component</th><th class="num">Length (mm)</th><th class="num">Width (mm)</th><th class="num">Thickness (mm)</th><th>Resin</th><th>Flute</th><th>GSM</th>' + (so ? '<th class="num">Ordered</th><th class="num">Packed so far</th>' : '') + '<th class="num">Available Pcs</th><th class="num">Pack Pcs</th><th class="num">Pad CBM</th></tr></thead><tbody>' +
      st.lines.map((l, i) => '<tr><td class="muted">' + (i + 1) + '</td><td>' + esc(l.component) + '</td><td class="num">' + pkQ(l.length_mm) + '</td><td class="num">' + pkQ(l.width_mm) + '</td><td class="num">' + pkQ(l.thickness_mm) + '</td><td>' + (l.resin ? esc(l.resin) : '<span class="muted">—</span>') + '</td><td>' + (l.flute ? esc(l.flute) : '<span class="muted">—</span>') + '</td><td><span class="muted" title="GSM is not recorded for pads anywhere in the ERP">—</span></td>' +
        (so ? '<td class="num">' + pkInt(l.ordered_pcs) + '</td><td class="num">' + pkInt(l.packed_before) + '</td>' : '') + '<td class="num"><b>' + pkInt(l.available_pcs) + '</b></td>' +
        '<td class="num"><span class="pk-pack"><input class="num" inputmode="numeric" data-lp="lines[' + i + '].packed_pcs" data-i="' + i + '" data-k="pack" value="' + esc(l.pack) + '" aria-label="Pack pieces ' + (i + 1) + '"' + (l.available_pcs <= 0 ? ' disabled' : '') + ' autocomplete="off"><button type="button" class="btn sm" data-max="' + i + '"' + (l.available_pcs <= 0 ? ' disabled' : '') + ' title="Pack everything available">Max</button></span><div class="small pk-over" id="pk-o' + i + '"></div></td><td class="num pk-cbm" id="pk-pc' + i + '"></td></tr>').join('') + '</tbody></table></div></div>';
    $$('[data-k="pack"]', root).forEach((x) => x.addEventListener('input', () => { st.lines[+x.dataset.i].pack = x.value; const k = st.lines.map((l) => (isActive(l) ? 1 : 0)).join(''); if (k !== activeKey) drawOutbox(); calc(); }));
    $$('[data-max]', root).forEach((b) => b.onclick = () => { const i = +b.dataset.max; st.lines[i].pack = String(st.lines[i].available_pcs); $('[data-k="pack"][data-i="' + i + '"]', root).value = st.lines[i].pack; drawOutbox(); calc(); });
    drawOutbox();
  }
  function drawOutbox() {
    activeKey = st.lines.map((l) => (isActive(l) ? 1 : 0)).join('');
    const act = st.lines.map((l, i) => [l, i]).filter((x) => isActive(x[0]));
    q('#pe-s3').innerHTML = '<div class="ph"><h3>03 · Outbox Packing Details</h3><span class="muted small">Each pad size has its own cartons. Sizes are never mixed in one outbox.</span>' + (can('pack.config.save') ? '<button class="btn sm" id="pe-cfg" type="button">Manage outbox sizes</button>' : '<button class="btn sm" id="pe-cfg" type="button">View outbox sizes</button>') + '</div><div class="pb">' +
      (act.length ? '<div class="tbl-wrap"><table class="t lines pk-lines"><thead><tr><th>Pad size</th><th class="num">Packed</th><th>Outbox configuration</th><th class="num">Outbox L (mm)</th><th class="num">Outbox W (mm)</th><th class="num">Outbox H (mm)</th><th class="num">Pads / outbox</th><th class="num">Full</th><th class="num">Partial pads</th><th class="num">Total outboxes</th><th class="num">Outbox CBM</th></tr></thead><tbody>' +
        act.map((x) => { const l = x[0], i = x[1], cs = cfgFor(l); return '<tr><td>' + sizeLabel(l) + '</td><td class="num"><b>' + pkInt(pkWhole(l.pack)) + '</b></td><td>' + '<select data-ck="' + i + '" aria-label="Outbox configuration"><option value="">Custom (type below)</option>' + cs.map((c) => '<option value="' + esc(c.config_id) + '"' + (l.cfg === c.config_id ? ' selected' : '') + '>' + esc(c.config_id + ' · ' + c.outbox_length_mm + '×' + c.outbox_width_mm + '×' + c.outbox_height_mm + ' · ' + c.pads_per_outbox + '/box') + '</option>').join('') + '</select>' + (cs.length ? '' : '<div class="small muted">None set for this size</div>') + '</td>' +
          [['ol', 'length_mm'], ['ow', 'width_mm'], ['oh', 'height_mm'], ['per', 'pads_per_outbox']].map((k) => '<td class="num"><input class="num" inputmode="decimal" data-lp="lines[' + i + '].outbox.' + k[1] + '" data-i="' + i + '" data-k="' + k[0] + '" value="' + esc(l[k[0]]) + '" aria-label="' + k[1] + '" autocomplete="off"></td>').join('') +
          '<td class="num" id="pk-f' + i + '"></td><td class="num" id="pk-p' + i + '"></td><td class="num" id="pk-t' + i + '"></td><td class="num pk-cbm" id="pk-oc' + i + '"></td></tr>'; }).join('') + '</tbody></table></div>'
        : rmNone('Enter the packed pieces in section 02. The outbox details for each size appear here.')) + '</div>';
    $$('[data-ck]', root).forEach((s) => s.onchange = () => { const l = st.lines[+s.dataset.ck], c = meta.configs.filter((x) => x.config_id === s.value)[0]; if (c) fillCfg(l, c); else l.cfg = ''; drawOutbox(); calc(); });
    $$('#pe-s3 [data-k]', root).forEach((x) => x.addEventListener('input', () => { const l = st.lines[+x.dataset.i]; l[x.dataset.k] = x.value; const c = meta.configs.filter((m) => m.config_id === l.cfg)[0]; if (c && !(pkNum(l.ol) === c.outbox_length_mm && pkNum(l.ow) === c.outbox_width_mm && pkNum(l.oh) === c.outbox_height_mm && pkNum(l.per) === c.pads_per_outbox)) { l.cfg = ''; const sel = $('[data-ck="' + x.dataset.i + '"]', root); if (sel) sel.value = ''; } calc(); }));
    q('#pe-cfg').onclick = () => pkConfigDrawer(async () => { try { meta = await pkMeta(); } catch (e) { /* keep the old list */ } st.lines.forEach((l) => { if (l.cfg && !meta.configs.some((c) => c.config_id === l.cfg && c.active === 'Yes')) l.cfg = ''; }); drawOutbox(); calc(); });
  }

  /* ---- live arithmetic + Section 04 ---- */
  function calc() {
    let pcs = 0, pcbm = 0, box = 0, obm = 0;
    st.lines.forEach((l, i) => {
      const p = pkWhole(l.pack), has = !isNaN(p), c = has ? pkPadCbm(l.length_mm, l.width_mm, l.thickness_mm, p) : 0, cell = $('#pk-pc' + i, root), over = $('#pk-o' + i, root), inp = $('[data-k="pack"][data-i="' + i + '"]', root);
      if (cell) cell.textContent = has ? rcn3(c) : '—';
      const raw = String(l.pack || '').trim(), badQty = raw !== '' && (isNaN(pkNum(raw)) || pkNum(raw) < 0 || Math.floor(pkNum(raw)) !== pkNum(raw)), tooMany = has && p > l.available_pcs;
      if (over) over.textContent = badQty ? 'Whole number only' : tooMany ? 'Only ' + pkInt(l.available_pcs) + ' available' : '';
      if (inp) inp.classList.toggle('bad', badQty || tooMany);
      if (has) {
        pcs += p; pcbm += c; const per = pkWhole(l.per), o = pkOutbox(p, per, pkPosNum(l.ol), pkPosNum(l.ow), pkPosNum(l.oh));
        [['f', o.full], ['p', o.partial], ['t', o.total]].forEach((k) => { const e = $('#pk-' + k[0] + i, root); if (e) e.textContent = isNaN(per) ? '—' : k[1]; }); const oc = $('#pk-oc' + i, root); if (oc) oc.textContent = isNaN(per) || isNaN(pkPosNum(l.ol) * pkPosNum(l.ow) * pkPosNum(l.oh)) ? '—' : rcn3(o.cbm);
        if (!isNaN(per)) { box += o.total; obm += o.cbm; }
      }
    });
    const card = (label, v, unit) => '<div class="kcard"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b>' + (unit ? ' <span>' + unit + '</span>' : '') + '</div></div>';
    q('#pe-s4').innerHTML = '<div class="ph"><h3>04 · Packing Summary</h3></div><div class="pb"><div class="kgrid cut-kpis">' + card('Total Packed Pads', pkInt(pcs), 'pcs') + card('Total Pad CBM', rcn3(pcbm), 'CBM') + card('Total Outboxes', pkInt(box), 'cartons') + card('Total Outbox CBM', rcn3(obm), 'CBM') + '</div>' +
      '<div class="pk-actions"><span class="muted small">' + (E ? 'Saved changes replace this entry. Nothing is dispatched.' : 'Saving makes the entry Ready for Dispatch. It is not marked dispatched.') + '</span><span class="grow"></span><button class="btn" id="pe-reset" type="button">Reset</button><button class="btn primary" id="pe-save" type="button">Save Packing Entry</button></div></div>';
    q('#pe-reset').onclick = reset; q('#pe-save').onclick = save;
  }
  async function reset() {
    st.rid = uid(); st.results = []; $('#pe-sum', root).hidden = true;
    if (E) { st.date = E.packing_date; st.remarks = E.remarks; st.source = null; st.lines = []; drawS1(); await loadEdit(); return; }
    st.date = today; st.remarks = ''; st.source = null; st.lines = []; st.ol++; drawS1(); drawLines(); calc();
  }

  /* ---- save ---- */
  function showErr(err) {
    const s = $('#pe-sum', root);
    if (err.code === 'VALIDATION') { const loose = rmShowErrors(root, '#pe-sum', err.details, 'Please fix'); if (loose.length) { s.hidden = false; s.innerHTML += '<div>' + esc(loose.join(' ')) + '</div>'; } }
    else { s.hidden = false; s.innerHTML = esc(err.message || 'Could not save.') + (err.code === 'CONFLICT' ? ' <b>Reload this page to see the latest version.</b>' : ''); }
    s.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  async function save() {
    if (st.saving) return; if (!st.source) { showErr({ code: 'VALIDATION', details: [{ path: 'source_id', message: st.type === 'Sales Order' ? 'Select the Sales Order ID.' : 'Select the Daily Production ID.' }] }); return; }
    st.saving = true; const btn = q('#pe-save'); btn.disabled = true; btn.textContent = 'Saving…';
    const payload = { request_id: st.rid, entry_id: E ? E.packing_entry_id : undefined, expected_version: E ? st.version : undefined,
      header: { packing_date: val(root, 'packing_date'), source_type: st.type, source_id: st.source.id, remarks: val(root, 'remarks') },
      lines: st.lines.map((l) => ({ source_line_id: l.source_line_id, packed_pcs: l.pack, outbox: { config_id: l.cfg, length_mm: l.ol, width_mm: l.ow, height_mm: l.oh, pads_per_outbox: l.per } })) };
    try {
      const r = await api('pack.save', payload);
      toast((E ? 'Packing entry updated: ' : 'Packing entry saved: ') + r.entry_id + ' · ' + pkInt(r.total_pcs) + ' pads · ' + r.total_outboxes + ' outbox' + (r.total_outboxes === 1 ? '' : 'es') + ' · ' + rcn3(r.total_outbox_cbm) + ' CBM');
      location.hash = '#pack/dashboard';
    } catch (err) { st.saving = false; const b = q('#pe-save'); if (b) { b.disabled = false; b.textContent = 'Save Packing Entry'; } showErr(err); }
  }

  async function loadEdit() {
    const keep = {}; edit.details.forEach((d) => { keep[d.source_line_id] = d; });
    st.type = E.source_type; await pick(E.source_id, keep);
  }
  drawS1(); drawLines(); calc();
  if (E) await loadEdit();
}
