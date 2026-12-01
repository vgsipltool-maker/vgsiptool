'use strict';
/* ---------- Packing Department: Packing Dashboard + Daily Packing Entry (full page) ----------
   Packing records what was actually packed: pad pieces by size, and the outer cartons (outboxes) they went into.
   Sources: a Daily Production ID (a Daily Cutting Report entry) or a Sales Order ID. Availability always comes from the server (cut pieces minus pieces already packed).
   Reuses the shell, drawer shell, table helper and date helpers of the earlier modules. Nothing here marks anything dispatched. */
const PKD = { period: 'month', tbl: {} };
Object.assign(RM_ACT, { PAK_CREATE: 'Packing entry created', PAK_UPDATE: 'Packing entry edited', PAK_DRAFT: 'Packing draft saved', PAK_SUBMIT: 'Packing entry submitted', PAK_CONFIG_CREATE: 'Outbox configuration added', PAK_CONFIG_UPDATE: 'Outbox configuration changed' });

(window.NAV_MODULES = window.NAV_MODULES || []).push({ key: 'pack', label: 'Packing Department', icon: 'pack', requires: 'pack.report', home: '#pack/dashboard', items: [
  ['#pack/dashboard', 'Packing Dashboard'], ['#pack/entry', 'Daily Packing Entry'], ['#pack/orders', 'Order Wise Packing Status'], ['#pack/ready', 'Dispatch Readiness'], ['#pack/report', 'Packing Report']] });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  let m; const deny = () => (pg.innerHTML = pageHead('Packing Department', '') + '<div class="banner warn">Your role cannot open the Packing Department.</div>');
  if (h === 'pack/dashboard') return { nav: 'pack/dashboard', crumb: 'Packing Department › Packing Dashboard', run: () => (can('pack.report') ? pagePackDash(pg) : deny()) };
  let so = null; if (h === 'pack/entry' || (m = /^pack\/entry\/(PAK-\d{4}-\d{4,})$/.exec(h)) || (so = /^pack\/entry\/so\/(VGS-SO-\d{4}-\d{4,})$/.exec(h))) return { nav: 'pack/entry', crumb: 'Packing Department › Daily Packing Entry' + (m ? ' › Edit ' + m[1] : ''), run: () => (can('pack.save') ? pagePackEntry(pg, m ? m[1] : '', so ? so[1] : '') : (pg.innerHTML = pageHead('Daily Packing Entry', '') + '<div class="banner warn">Your role can view packing but cannot record it.</div>')) };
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
  const h = g.entry, d = g.details, editable = h.status !== 'Cancelled' && !(g.readiness && g.readiness.dispatched_boxes > 0);
  const tbl = '<div class="tbl-wrap"><table class="t cut-sizes"><thead><tr><th>#</th><th>Pad size (mm)</th><th>Resin</th><th>Flute</th><th>GSM</th><th class="num">Packed</th><th class="num">Pad CBM</th><th>Outbox (mm)</th><th class="num">Pads / box</th><th class="num">Full</th><th class="num">Partial</th><th class="num">Outboxes</th><th class="num">Outbox CBM</th></tr></thead><tbody>' +
    d.map((x) => '<tr><td class="muted">' + x.row_no + '</td><td>' + esc(x.component) + ' ' + pkQ(x.length_mm) + ' × ' + pkQ(x.width_mm) + ' × ' + pkQ(x.thickness_mm) + '</td><td>' + (x.resin ? esc(x.resin) : '—') + '</td><td>' + (x.flute ? esc(x.flute) : '—') + '</td><td>' + (x.gsm ? esc(x.gsm) : '<span class="muted" title="GSM is not recorded for pads in the ERP">—</span>') + '</td><td class="num">' + pkInt(x.packed_pcs) + '</td><td class="num">' + rcn3(x.pad_cbm) + '</td><td>' + pkQ(x.outbox_length_mm) + ' × ' + pkQ(x.outbox_width_mm) + ' × ' + pkQ(x.outbox_height_mm) + '</td><td class="num">' + pkInt(x.pads_per_outbox) + '</td><td class="num">' + x.full_outboxes + '</td><td class="num">' + x.partial_pads + '</td><td class="num">' + x.total_outboxes + '</td><td class="num">' + rcn3(x.outbox_cbm) + '</td></tr>').join('') +
    '</tbody><tfoot><tr class="cut-tot"><td colspan="5"><b>Total · ' + h.total_lines + ' pad size' + (h.total_lines === 1 ? '' : 's') + '</b></td><td class="num"><b>' + pkInt(h.total_pcs) + '</b></td><td class="num"><b>' + rcn3(h.total_pad_cbm) + '</b></td><td></td><td></td><td></td><td></td><td class="num"><b>' + pkInt(h.total_outboxes) + '</b></td><td class="num"><b>' + rcn3(h.total_outbox_cbm) + '</b></td></tr></tfoot></table></div>';
  $('#dr-b', ov).innerHTML = '<div class="kv dr-kv wide3">' + [rmKv('Packing Entry ID', '<span class="mono">' + esc(h.packing_entry_id) + '</span>'), rmKv('Packing Date', esc(fmtDate(h.packing_date))), rmKv('Status', pkoPill(g.readiness ? g.readiness.status : h.status)),
    rmKv('Source', esc(pkSrcLabel(h.source_type))), rmKv('Source ID', '<span class="mono">' + esc(h.source_id) + '</span>'), rmKv('Sales Order ID', h.order_id ? '<span class="mono">' + esc(h.order_id) + '</span>' : ''),
    rmKv('Party', esc(h.party_name)), rmKv('Total Packed Pads', pkInt(h.total_pcs)), rmKv('Total Pad CBM', rcn3(h.total_pad_cbm)), rmKv('Total Outboxes', pkInt(h.total_outboxes)), rmKv('Total Outbox CBM', rcn3(h.total_outbox_cbm)), rmKv('Remarks', esc(h.remarks)),
    rmKv('Created By', esc(h.created_by) + ' <span class="muted small">' + fmtTs(h.created_at) + '</span>'), rmKv('Updated By', esc(h.updated_by) + ' <span class="muted small">' + fmtTs(h.updated_at) + '</span>')].join('') + '</div>' +
    (g.readiness && g.readiness.hold_reason ? '<div class="banner warn">On Hold: ' + esc(g.readiness.hold_reason) + '</div>' : '') +
    '<div class="dr-act-row">' + (can('pack.save') && editable ? '<a class="btn" id="ac-edit" href="#pack/entry/' + esc(id) + '">' + icon('edit') + 'Edit entry</a>' : '') + (can('pack.cancel') && editable ? '<button class="btn danger" id="ac-cancel">Cancel entry</button>' : '') + (!editable && h.status !== 'Cancelled' ? '<span class="muted small">Cartons have been dispatched, so this entry is locked.</span>' : '') + '</div>' +
    '<h3 class="rd-sub">Pad and outbox details</h3>' + tbl + '<h3 class="rd-sub">History</h3>' + rmAuditHtml(g.history);
  if ($('#ac-edit', ov)) $('#ac-edit', ov).addEventListener('click', () => dr.close());
  if ($('#ac-cancel', ov)) $('#ac-cancel', ov).onclick = () => pkReason('Cancel ' + id, 'A cancelled entry no longer counts as packed, in the order status, dispatch readiness or reports. Its record and history are kept. This cannot be undone; pack again with a new entry if needed.', 'Cancel entry', true, async (reason) => { await api('pack.cancel', { entry_id: id, reason, expected_version: h.version }); toast(id + ' cancelled.'); dr.close(); if (typeof route === 'function') route(); });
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
/* ====================================================== Daily Packing Entry: three connected stages on one screen ======================================================
   1 Select Source  ->  2 Pack Pads & Outboxes  ->  3 Review & Submit.
   One pad size can be packed into several outbox groups (each its own carton size); every group is its own line to the server.
   A Draft is saved information only: it reserves no pieces and moves no stock. Stock moves exactly once, when the entry is submitted and the server has re-checked availability. */
async function pagePackEntry(root, editId, presetOrder) {
  let meta, edit = null;
  try { meta = await pkMeta(); if (editId) edit = await api('pack.get', { entry_id: editId }); } catch (e) { root.innerHTML = pageHead('Daily Packing Entry', '') + '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const today = meta.today, E = edit ? edit.entry : null, isDraftE = !!E && E.status === 'Draft', fixed = !!E && !isDraftE;   // a submitted entry can only be saved as submitted
  const st = { type: E ? E.source_type : 'Daily Production', date: E ? E.packing_date : today, remarks: E ? E.remarks : '', source: null, lines: [], rid: uid(), saving: false, id: E ? E.packing_entry_id : '', version: E ? E.version : undefined, results: [], ol: 0, loading: false, base: '', done: false };
  root.innerHTML = pageHead(E ? (isDraftE ? 'Packing Draft ' : 'Edit Packing Entry ') + E.packing_entry_id : 'Daily Packing Entry', E ? (isDraftE ? 'A saved draft. It holds no stock until you submit it.' : 'Change the pieces or cartons of this entry. Its own pieces are available to it again while you edit, and nothing is deducted twice.') : 'Record what was actually packed: choose the source, pack pads into outboxes, then review and submit.',
    '<div class="prr-menu"><button class="btn" id="pe-drafts" aria-haspopup="true">Drafts ▾</button><div class="prr-menu-l prk-drafts" id="pe-drafts-m" hidden></div></div><a class="btn" href="#pack/dashboard" id="pe-back">Back to dashboard</a>') +
    '<div class="pkx-steps" id="pk-steps" aria-label="Progress"></div><div id="pe-sum" class="banner crit" hidden></div>' +
    '<div class="panel pkx-p" id="pe-s1"></div><div class="panel pkx-p" id="pe-s2"></div><div class="pkx-review" id="pe-s3"></div><div class="pkx-bar" id="pe-bar"></div>';
  const q = (s) => $(s, root);

  /* ---- outbox configurations that suit a pad size ---- */
  const cfgFor = (l) => meta.configs.filter((c) => c.active === 'Yes' && c.pad_length_mm === l.length_mm && c.pad_width_mm === l.width_mm && c.pad_thickness_mm === l.thickness_mm);
  const blankG = (l) => { const g = { pack: '', cfg: '', ol: '', ow: '', oh: '', per: '' }; const c = l ? cfgFor(l)[0] : null; if (c) fillCfg(g, c); return g; };
  const fillCfg = (g, c) => { g.cfg = c.config_id; g.ol = c.outbox_length_mm; g.ow = c.outbox_width_mm; g.oh = c.outbox_height_mm; g.per = c.pads_per_outbox; };
  const dimsOf = (l) => pkQ(l.length_mm) + ' × ' + pkQ(l.width_mm) + ' × ' + pkQ(l.thickness_mm);
  const packOf = (g) => pkWhole(g.pack);
  const usedBy = (l, skip) => l.groups.reduce((n, g) => (g === skip || isNaN(packOf(g)) ? n : n + packOf(g)), 0);
  const hasData = () => st.lines.some((l) => l.groups.some((g) => String(g.pack).trim() !== ''));
  const uniqL = (f) => { const o = {}; st.lines.forEach((l) => { String(f(l) || '').split(' / ').forEach((x) => { if (x) o[x] = 1; }); }); return Object.keys(o); };

  /* ---- Stage 1: source ---- */
  function drawS1() {
    const s = st.source, lock = !!E, ro = (id, v) => '<div class="f"><label>' + id + ' <span class="small muted">(read-only)</span></label><div class="prr-auto">' + (v ? v : '—') + '</div></div>';
    const avail = st.lines.reduce((n, l) => n + (l.available_pcs || 0), 0);
    q('#pe-s1').innerHTML = '<div class="ph"><h3><span class="pkx-n">1</span> Select Source</h3><span class="muted small">Only cut pieces that are confirmed and not yet packed are offered. Plans and draft cutting are not stock.</span></div><div class="pb"><div class="seg pk-seg" id="pe-tabs" role="tablist">' +
      PK_TABS.map((t) => '<button role="tab" data-t="' + t[0] + '" class="' + (st.type === t[0] ? 'on' : '') + '"' + (lock ? ' disabled' : '') + '>' + t[1] + '</button>').join('') + '</div>' +
      '<div class="grid prr-grid pkx-g1">' + fld('Packing Date', 'packing_date', st.date, { type: 'date', req: 1, attrs: 'max="' + today + '"' }) +
      '<div class="f pkx-src" data-field="source_id"><label for="pe-sq">' + (st.type === 'Sales Order' ? 'Sales Order ID' : 'Daily Production ID') + ' <span class="req">*</span></label><div id="pe-sbox"></div><div class="err"></div></div>' +
      ro('Customer / Party', s && s.party_name ? esc(s.party_name) : (s ? '<span class="muted">Stock, no party</span>' : '')) + ro('Model', esc(uniqL((l) => l.model_name).join(', '))) + ro('Flute', esc((s && s.flute) || uniqL((l) => l.flute).join(' / '))) + ro('Pad Types', esc(uniqL((l) => l.component).join(', '))) +
      ro('Source Status', s ? esc(s.status) : '') + ro('Available Quantity', s ? '<b>' + pkInt(avail) + '</b>&nbsp;pcs' : '') + '</div>' +
      (s && st.type === 'Daily Production' ? '<div class="small muted pk-note">Cut on ' + esc(fmtDate(s.date)) + (s.purpose ? ' · ' + esc(s.purpose) : '') + (s.order_id ? ' · Sales Order ' + esc(s.order_id) : ' · stock, no Sales Order') + '</div>' : '') + '</div>';
    $$('#pe-tabs button', root).forEach((b) => b.onclick = () => switchType(b.dataset.t));
    $('[data-f="packing_date"]', root).addEventListener('change', (e) => { st.date = e.target.value; progress(); });
    drawSBox(); progress();
  }
  const PK_TABS = [['Daily Production', 'Daily Production ID'], ['Sales Order', 'Sales Order ID']];
  /** Switching the source type or source asks first when pieces have been typed, so nothing entered is ever lost silently. */
  async function switchType(t) {
    if (t === st.type || E) return;
    if (hasData() && !(await confirmDialog('Switch source type?', 'You have entered packed pieces for <b>' + esc(st.source ? st.source.id : 'this source') + '</b>. Switching to ' + esc(t) + ' clears them. Save a draft first if you want to keep them.', 'Switch and clear', true))) return;
    st.type = t; st.source = null; st.lines = []; st.results = []; st.ol++; $('#pe-sum', root).hidden = true; drawS1(); drawLines(); calc();
  }
  function drawSBox() {
    const box = q('#pe-sbox'), s = st.source;
    if (s) {
      box.innerHTML = '<div class="cut-chip"><div><b class="mono">' + esc(s.id) + '</b></div>' + (E ? '' : '<button class="btn sm" id="pe-change" type="button">Change</button>') + '</div>';
      if (q('#pe-change')) q('#pe-change').onclick = async () => {
        if (hasData() && !(await confirmDialog('Change the source?', 'Packed pieces you entered for <b>' + esc(s.id) + '</b> will be cleared. Save a draft first to keep them.', 'Change source', true))) return;
        st.source = null; st.lines = []; st.ol++; drawS1(); drawLines(); calc(); const i = q('#pe-sq'); if (i) i.focus(); };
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
        (total > st.results.length ? '<div class="small muted cut-oempty">Showing ' + st.results.length + ' of ' + total + '. Type to narrow the list.</div>' : '') : '<div class="small muted cut-oempty">' + (st.type === 'Daily Production' ? 'Nothing is waiting to be packed. Cut pieces appear here once a cutting entry is submitted.' : 'No matching Sales Order.') + '</div>';
      $$('[data-si]', l).forEach((b) => b.onclick = () => pick(st.results[+b.dataset.si].id));
    }
  }
  /** Fetches the chosen source fresh: its specification, pieces cut, pieces already packed, and what is left to pack. `keep` = saved groups per source line (editing a draft or an entry). */
  async function pick(id, keep) {
    const type = st.type; st.loading = true;
    q('#pe-s2').innerHTML = '<div class="ph"><h3><span class="pkx-n">2</span> Pack Pads &amp; Outboxes</h3></div><div class="pb loading">Loading…</div>';
    let r; try { r = await api('pack.source', { type, id, entry_id: E ? E.packing_entry_id : undefined }); } catch (e) { st.loading = false; showErr(e); drawLines(); return; }
    if (type !== st.type) return;
    st.loading = false; st.source = r.source; st.results = [];
    st.lines = r.lines.map((l) => { const o = Object.assign({}, l); const saved = keep && keep[l.source_line_id];
      o.groups = saved && saved.length ? saved.map((d) => { const g = blankG(null); g.pack = d.packed_pcs; if (d.outbox_config_id && meta.configs.some((c) => c.config_id === d.outbox_config_id)) g.cfg = d.outbox_config_id; ['ol:outbox_length_mm', 'ow:outbox_width_mm', 'oh:outbox_height_mm', 'per:pads_per_outbox'].forEach((m) => { const k = m.split(':'); g[k[0]] = d[k[1]] === 0 || d[k[1]] == null ? '' : d[k[1]]; }); return g; }) : [blankG(l)];
      return o; });
    $('#pe-sum', root).hidden = true; drawS1(); drawLines(); calc();
  }

  /* ---- Stage 2: the packing table (one row per outbox group; a pad size with a single carton type has one row) ---- */
  const HEAD = ['#', 'Pad Type', 'Pad Dimensions (L × W × T mm)', 'Flute', 'Available (pcs)', 'Pack Quantity (pcs)', 'Outbox Configuration', 'Pads per Outbox', 'Outbox Quantity', 'Outbox Length (mm)', 'Outbox Width (mm)', 'Outbox Height (mm)', 'Pad CBM', 'Outbox CBM', 'Actions'];
  const NUMC = { 4: 1, 5: 1, 7: 1, 8: 1, 9: 1, 10: 1, 11: 1, 12: 1, 13: 1 };
  function drawLines() {
    const so = st.type === 'Sales Order';
    if (!st.source) { q('#pe-s2').innerHTML = '<div class="ph"><h3><span class="pkx-n">2</span> Pack Pads &amp; Outboxes</h3></div><div class="pb">' + rmNone('Choose a ' + (so ? 'Sales Order ID' : 'Daily Production ID') + ' in stage 1. Its pad sizes and the quantities available to pack appear here.') + '</div>'; progress(); return; }
    if (!st.lines.length) { q('#pe-s2').innerHTML = '<div class="ph"><h3><span class="pkx-n">2</span> Pack Pads &amp; Outboxes</h3></div><div class="pb">' + rmNone(so ? 'This order has no pad lines that can be packed yet.' : 'Every piece of this entry has already been packed.') + '</div>'; progress(); return; }
    let fi = 0, n = 0;
    const rows = st.lines.map((l, i) => l.groups.map((g, j) => {
      const k = fi++, first = j === 0, lab = (c, t) => ' data-label="' + esc(c) + '"' + (t || '');
      const lp = (f) => 'data-lp="lines[' + k + '].' + f + '" data-i="' + i + '" data-j="' + j + '"';
      const inp = (key, f, v, cls) => '<input class="num ' + (cls || '') + '" inputmode="decimal" ' + lp(f) + ' data-k="' + key + '" value="' + esc(v) + '" aria-label="' + esc(HEAD[{ pack: 5, per: 7, ol: 9, ow: 10, oh: 11 }[key]]) + ' row ' + (k + 1) + '" autocomplete="off">';
      const cs = cfgFor(l);
      if (first) n++;
      return '<tr class="' + (first ? 'pkx-first' : 'pkx-sub') + '"><td' + lab('#') + ' class="muted">' + (first ? n : '') + '</td>' +
        '<td' + lab('Pad Type') + '>' + (first ? '<b>' + esc(l.component) + '</b>' : '<span class="muted">↳ group ' + (j + 1) + '</span>') + '</td>' +
        '<td' + lab('Pad Dimensions') + ' class="nowrap">' + (first ? dimsOf(l) + '<div class="small muted">' + [l.model_name, l.resin, l.gsm ? 'GSM ' + l.gsm : ''].filter(Boolean).map(esc).join(' · ') + '</div>' : '') + '</td>' +
        '<td' + lab('Flute') + '>' + (first ? (l.flute ? esc(l.flute) : '<span class="muted">—</span>') : '') + '</td>' +
        '<td' + lab('Available') + ' class="num">' + (first ? '<b>' + pkInt(l.available_pcs) + '</b>' + (so ? '<div class="small muted">ordered ' + pkInt(l.ordered_pcs) + ' · packed ' + pkInt(l.packed_before) + '</div>' : '') : '') + '<div class="small ' + (first ? 'muted' : '') + '" id="pk-left' + i + '-' + j + '"></div></td>' +
        '<td' + lab('Pack Quantity') + ' class="num"><span class="pk-pack">' + inp('pack', 'packed_pcs', g.pack) + '</span><div class="pkx-e" id="pk-o' + i + '-' + j + '"></div></td>' +
        '<td' + lab('Outbox Configuration') + '><select ' + 'data-ck="' + i + '" data-j="' + j + '" aria-label="Outbox configuration"><option value="">Custom (type)</option>' + cs.map((c) => '<option value="' + esc(c.config_id) + '"' + (g.cfg === c.config_id ? ' selected' : '') + '>' + esc(c.config_id + ' · ' + c.pads_per_outbox + ' per ' + pkQ(c.outbox_length_mm) + '×' + pkQ(c.outbox_width_mm) + '×' + pkQ(c.outbox_height_mm)) + '</option>').join('') + '</select></td>' +
        '<td' + lab('Pads per Outbox') + ' class="num">' + inp('per', 'outbox.pads_per_outbox', g.per) + '</td>' +
        '<td' + lab('Outbox Quantity') + ' class="num"><b id="pk-t' + i + '-' + j + '">—</b><div class="small muted" id="pk-fp' + i + '-' + j + '"></div></td>' +
        '<td' + lab('Outbox Length') + ' class="num">' + inp('ol', 'outbox.length_mm', g.ol) + '</td><td' + lab('Outbox Width') + ' class="num">' + inp('ow', 'outbox.width_mm', g.ow) + '</td><td' + lab('Outbox Height') + ' class="num">' + inp('oh', 'outbox.height_mm', g.oh) + '</td>' +
        '<td' + lab('Pad CBM') + ' class="num pk-cbm" id="pk-pc' + i + '-' + j + '">—</td><td' + lab('Outbox CBM') + ' class="num pk-cbm" id="pk-oc' + i + '-' + j + '">—</td>' +
        '<td' + lab('Actions') + ' class="act"><div class="prr-acts"><button type="button" class="btn sm" data-max="' + i + '" data-j="' + j + '"' + (l.available_pcs <= 0 ? ' disabled' : '') + ' title="Pack everything that is still left of this size">Max</button>' +
        (first ? '<button type="button" class="btn sm" data-addg="' + i + '"' + (l.available_pcs <= 0 ? ' disabled' : '') + ' title="Add another outbox size for this pad size">+ Group</button>' : '<button type="button" class="btn sm" data-rmg="' + i + '" data-j="' + j + '" aria-label="Remove outbox group">' + icon('trash') + '</button>') + '</div></td></tr>';
    }).join('')).join('');
    q('#pe-s2').innerHTML = '<div class="ph"><h3><span class="pkx-n">2</span> Pack Pads &amp; Outboxes</h3>' + (can('pack.config.save') ? '<button class="btn sm" id="pe-cfg" type="button">Manage outbox sizes</button>' : '<button class="btn sm" id="pe-cfg" type="button">View outbox sizes</button>') + '</div><div class="pb">' +
      '<div class="small muted pkx-note">Type only the pieces packed. Partial packing is fine; use <b>+ Group</b> when one pad size goes into cartons of different sizes. Outbox quantity = pieces ÷ pads per outbox, rounded up (a partial carton is one carton).</div>' +
      '<div class="tbl-wrap pkx-wrap"><table class="t pkx-t"><thead><tr>' + HEAD.map((h, c) => '<th class="' + (NUMC[c] ? 'num' : '') + '">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="pkx-strip" id="pk-strip"></div></div>';
    $$('[data-k]', root).forEach((x) => x.addEventListener('input', () => { const g = st.lines[+x.dataset.i].groups[+x.dataset.j]; g[x.dataset.k] = x.value;
      if (x.dataset.k !== 'pack') { const c = meta.configs.filter((m) => m.config_id === g.cfg)[0]; if (c && !(pkNum(g.ol) === c.outbox_length_mm && pkNum(g.ow) === c.outbox_width_mm && pkNum(g.oh) === c.outbox_height_mm && pkNum(g.per) === c.pads_per_outbox)) { g.cfg = ''; const sel = $('[data-ck="' + x.dataset.i + '"][data-j="' + x.dataset.j + '"]', root); if (sel) sel.value = ''; } }
      calc(); }));
    $$('[data-ck]', root).forEach((s) => s.onchange = () => { const g = st.lines[+s.dataset.ck].groups[+s.dataset.j], c = meta.configs.filter((x) => x.config_id === s.value)[0]; if (c) fillCfg(g, c); else g.cfg = ''; drawLines(); calc(); });
    $$('[data-max]', root).forEach((b) => b.onclick = () => { const l = st.lines[+b.dataset.max], g = l.groups[+b.dataset.j]; g.pack = String(Math.max(0, l.available_pcs - usedBy(l, g))); drawLines(); calc(); });
    $$('[data-addg]', root).forEach((b) => b.onclick = () => { const l = st.lines[+b.dataset.addg]; l.groups.push(blankG(l)); drawLines(); calc(); });
    $$('[data-rmg]', root).forEach((b) => b.onclick = () => { st.lines[+b.dataset.rmg].groups.splice(+b.dataset.j, 1); drawLines(); calc(); });
    q('#pe-cfg').onclick = () => pkConfigDrawer(async () => { try { meta = await pkMeta(); } catch (e) { /* keep the old list */ } st.lines.forEach((l) => l.groups.forEach((g) => { if (g.cfg && !meta.configs.some((c) => c.config_id === g.cfg && c.active === 'Yes')) g.cfg = ''; })); drawLines(); calc(); });
  }

  /* ---- live arithmetic: totals strip, summary cards, stock impact, step progress ---- */
  let tot = { avail: 0, pcs: 0, pcbm: 0, box: 0, obm: 0, bad: 0, rows: 0 };
  function calc() {
    const t = { avail: 0, pcs: 0, pcbm: 0, box: 0, obm: 0, bad: 0, rows: 0 };
    st.lines.forEach((l, i) => {
      t.avail += l.available_pcs || 0;                                              // each pad size is counted once, however many outbox groups it has
      l.groups.forEach((g, j) => {
        const raw = String(g.pack || '').trim(), p = packOf(g), has = !isNaN(p), room = l.available_pcs - usedBy(l, g);
        const badQty = raw !== '' && (isNaN(pkNum(raw)) || pkNum(raw) < 0 || Math.floor(pkNum(raw)) !== pkNum(raw)), tooMany = has && p > room;
        const per = pkWhole(g.per), ol = pkPosNum(g.ol), ow = pkPosNum(g.ow), oh = pkPosNum(g.oh), o = has ? pkOutbox(p, per, ol, ow, oh) : { full: 0, partial: 0, total: 0, cbm: 0 };
        const c = has ? pkPadCbm(l.length_mm, l.width_mm, l.thickness_mm, p) : 0, el = (id) => $('#' + id + i + '-' + j, root);
        if (el('pk-pc')) el('pk-pc').textContent = has ? prr2(c) : '—';
        if (el('pk-t')) el('pk-t').textContent = has && !isNaN(per) ? pkInt(o.total) : '—';
        if (el('pk-fp')) el('pk-fp').textContent = has && !isNaN(per) ? pkInt(o.full) + ' full' + (o.partial ? ' + 1 partial (' + o.partial + ' pads)' : '') : '';
        if (el('pk-oc')) el('pk-oc').textContent = has && !isNaN(per) && !isNaN(ol * ow * oh) ? prr2(o.cbm) : '—';
        if (el('pk-left')) el('pk-left').textContent = j === 0 ? '' : 'left ' + pkInt(Math.max(0, room));
        const msg = el('pk-o'); if (msg) msg.textContent = badQty ? 'Whole number only' : tooMany ? 'Only ' + pkInt(Math.max(0, room)) + ' left' : '';
        const inp = $('[data-k="pack"][data-i="' + i + '"][data-j="' + j + '"]', root); if (inp) inp.classList.toggle('bad', badQty || tooMany);
        if (badQty || tooMany) t.bad++;
        if (has) { t.rows++; t.pcs += p; t.pcbm += c; if (!isNaN(per)) { t.box += o.total; t.obm += o.cbm; } }
      });
    });
    tot = t;
    const strip = q('#pk-strip'); if (strip) strip.innerHTML = '<span>Total Available Pieces <b>' + pkInt(t.avail) + '</b></span><span>Total Packed Pieces <b>' + pkInt(t.pcs) + '</b></span><span>Total Outboxes <b>' + pkInt(t.box) + '</b></span>';
    const card = (label, v, unit, cls) => '<div class="kcard prr-k pkx-c ' + (cls || '') + '"><span class="dl">' + label + '</span><div class="dq"><b>' + v + '</b> <span>' + unit + '</span></div></div>';
    q('#pe-s3').innerHTML = '<div class="pkx-two"><div class="panel pkx-p"><div class="ph"><h3><span class="pkx-n">3</span> Review &amp; Submit</h3><span class="muted small">Totals of this entry</span></div><div class="pb"><div class="kgrid pkx-k4">' + card('Total Packed Pads', pkInt(t.pcs), 'pcs') + card('Total Pad CBM', prr2(t.pcbm), 'CBM') + card('Total Outboxes', pkInt(t.box), 'cartons') + card('Total Outbox CBM', prr2(t.obm), 'CBM') + '</div>' +
      '<div class="f pkx-rem"><label for="f-remarks">Remarks</label><textarea id="f-remarks" data-f="remarks" rows="2" maxlength="500" placeholder="Optional">' + esc(st.remarks) + '</textarea></div></div></div>' +
      '<div class="panel pkx-p pkx-imp"><div class="ph"><h3>Stock Impact Preview</h3></div><div class="pb"><table class="t pkx-impt"><tbody><tr><td>Eligible unpacked stock before</td><td class="num"><b>' + pkInt(t.avail) + '</b> pcs</td></tr><tr><td>Quantity being packed</td><td class="num"><b>− ' + pkInt(t.pcs) + '</b> pcs</td></tr><tr class="pkx-after"><td>Expected unpacked stock after</td><td class="num"><b>' + pkInt(t.avail - t.pcs) + '</b> pcs</td></tr><tr><td>Expected increase in packed stock</td><td class="num"><b>+ ' + pkInt(t.pcs) + '</b> pcs · ' + pkInt(t.box) + ' cartons</td></tr></tbody></table>' +
      '<div class="small muted pkx-note">Preview only. ' + (fixed ? 'Saved changes replace this entry; nothing is deducted twice.' : 'A draft does not change stock. Stock moves from unpacked to packed once, when you submit and the quantities are re-checked.') + '</div></div></div></div>';
    q('#f-remarks').addEventListener('input', (e) => { st.remarks = e.target.value; });
    drawBar(); progress();
  }
  function stage() { return !st.source ? 1 : tot.rows > 0 && !tot.bad && tot.box > 0 ? 3 : 2; }
  function progress() {
    const cur = stage(), name = ['Select Source', 'Pack Pads & Outboxes', 'Review & Submit'];
    q('#pk-steps').innerHTML = name.map((n, i) => '<div class="pkx-step ' + (i + 1 < cur ? 'done' : i + 1 === cur ? 'on' : '') + '" ' + (i + 1 === cur ? 'aria-current="step"' : '') + '><span class="pkx-dot">' + (i + 1 < cur ? '✓' : i + 1) + '</span><span class="pkx-lb">' + n + '</span></div>').join('<span class="pkx-line"></span>');
  }
  function drawBar() {
    const b = q('#pe-bar'); if (!b) return;
    b.innerHTML = '<span class="muted small pkx-bs">' + (st.id ? (isDraftE || st.id && !fixed ? 'Draft ' : 'Entry ') + '<b class="mono">' + esc(st.id) + '</b> · ' : '') + pkInt(tot.pcs) + ' pcs · ' + pkInt(tot.box) + ' outboxes</span><span class="grow"></span><button class="btn" id="pe-cancel" type="button">Cancel</button>' +
      (fixed ? '' : '<button class="btn" id="pe-draft" type="button">Save Draft</button>') + '<button class="btn primary" id="pe-save" type="button">' + (fixed ? 'Save Changes' : 'Save &amp; Submit Packing') + '</button>';
    q('#pe-cancel').onclick = cancel; q('#pe-save').onclick = () => submit(true); if (q('#pe-draft')) q('#pe-draft').onclick = () => submit(false);
    if (st.saving) $$('#pe-bar button', root).forEach((x) => { x.disabled = true; });
  }

  /* ---- unsaved-change protection ---- */
  const sig = () => JSON.stringify([st.type, st.date, st.remarks, st.source ? st.source.id : '', st.lines.map((l) => l.groups.map((g) => [g.pack, g.cfg, g.ol, g.ow, g.oh, g.per]))]);
  const dirty = () => !st.done && !st.saving && st.base !== sig() && document.body.contains(root);
  window.LEAVE_GUARD = { dirty, ask: () => confirmDialog('Leave without saving?', 'This packing entry has changes that are not saved. Leaving now loses them. Use <b>Save Draft</b> to keep them.', 'Leave and discard', true) };
  if (window.__pkUnload) window.removeEventListener('beforeunload', window.__pkUnload);
  window.__pkUnload = (e) => { if (window.LEAVE_GUARD && window.LEAVE_GUARD.dirty()) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', window.__pkUnload);
  async function cancel() { if (dirty() && !(await window.LEAVE_GUARD.ask())) return; st.done = true; window.LEAVE_GUARD = null; location.hash = '#pack/dashboard'; }
  q('#pe-back').addEventListener('click', (e) => { e.preventDefault(); cancel(); });

  /* ---- drafts menu: resume a saved draft ---- */
  const dm = q('#pe-drafts-m');
  q('#pe-drafts').onclick = async (e) => { e.stopPropagation(); dm.hidden = !dm.hidden; if (dm.hidden) return; dm.innerHTML = '<div class="small muted pkx-dm">Loading…</div>';
    try { const r = await api('pack.drafts'); dm.innerHTML = r.drafts.length ? r.drafts.map((d) => '<a href="#pack/entry/' + esc(d.packing_entry_id) + '"><b class="mono">' + esc(d.packing_entry_id) + '</b> <span class="small muted">' + esc(d.source_id) + ' · ' + pkInt(d.total_pcs) + ' pcs · ' + esc(fmtDate(d.packing_date)) + '</span></a>').join('') : '<div class="small muted pkx-dm">No saved drafts.</div>'; }
    catch (err) { dm.innerHTML = '<div class="small pkx-dm">' + esc(err.message) + '</div>'; } };
  const away = () => { if (!document.body.contains(root)) { document.removeEventListener('click', away); return; } dm.hidden = true; }; document.addEventListener('click', away);
  dm.addEventListener('click', (e) => { const a = e.target.closest('a'); if (a && dirty()) { e.preventDefault(); window.LEAVE_GUARD.ask().then((ok) => { if (ok) { st.done = true; location.hash = a.getAttribute('href'); } }); } });

  /* ---- validation + save ---- */
  function showErr(err) {
    const s = $('#pe-sum', root);
    if (err.code === 'VALIDATION') { const loose = rmShowErrors(root, '#pe-sum', err.details, 'Please fix'); if (loose.length) { s.hidden = false; s.innerHTML += '<div>' + esc(loose.join(' ')) + '</div>'; } }
    else { s.hidden = false; s.innerHTML = esc(err.message || 'Could not save.') + (err.code === 'CONFLICT' ? ' <b>Reload this page to see the latest version.</b>' : ''); }
    s.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const first = $('.bad', root); if (first && first.scrollIntoView) first.scrollIntoView({ block: 'center' });
  }
  /** Field-specific checks, the same rules the server applies, so every problem is shown at once beside its field. */
  function check(final) {
    const errs = [], add = (path, message) => errs.push({ path, message });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val(root, 'packing_date'))) add('packing_date', 'Enter the packing date.'); else if (val(root, 'packing_date') > today) add('packing_date', 'The packing date cannot be in the future.');
    if (!st.source) add('source_id', st.type === 'Sales Order' ? 'Select the Sales Order ID.' : 'Select the Daily Production ID.');
    else if (st.type === 'Sales Order' && st.source.eligible_order === false && !E) add('source_id', 'This Sales Order is ' + String(st.source.status).toLowerCase() + ' and cannot be packed.');
    let fi = 0, any = 0;
    st.lines.forEach((l) => l.groups.forEach((g) => {
      const k = fi++, P = (f) => 'lines[' + k + '].' + f, lab = l.component + ' ' + dimsOf(l) + ': ', raw = String(g.pack || '').trim(), p = pkNum(raw);
      if (raw === '' || p === 0) return;
      if (isNaN(p) || p < 0 || Math.floor(p) !== p) { add(P('packed_pcs'), lab + 'packed pieces must be a whole number, 1 or more.'); return; }
      any++; const room = l.available_pcs - usedBy(l, g); if (p > room) add(P('packed_pcs'), lab + 'only ' + pkInt(Math.max(0, room)) + ' pcs are left to pack (you entered ' + pkInt(p) + ').');
      const blank = ['ol', 'ow', 'oh', 'per'].every((x) => String(g[x]).trim() === '');
      if (!final && blank) return;
      [['ol', 'length_mm', 'length'], ['ow', 'width_mm', 'width'], ['oh', 'height_mm', 'height']].forEach((d) => { if (isNaN(pkPosNum(g[d[0]]))) add(P('outbox.' + d[1]), lab + 'enter the outbox ' + d[2] + ' in mm (more than 0).'); });
      if (isNaN(pkWhole(g.per))) add(P('outbox.pads_per_outbox'), lab + 'pads per outbox must be a whole number, 1 or more.');
    }));
    if (st.source && !any && st.lines.length) add('lines', 'Enter the packed pieces for at least one pad size.');
    return errs;
  }
  const payload = (submit) => ({ request_id: st.rid, entry_id: st.id || undefined, expected_version: st.id ? st.version : undefined, submit, header: { packing_date: val(root, 'packing_date'), source_type: st.type, source_id: st.source ? st.source.id : '', remarks: st.remarks },
    lines: [].concat.apply([], st.lines.map((l) => l.groups.map((g) => ({ source_line_id: l.source_line_id, packed_pcs: g.pack, outbox: { config_id: g.cfg, length_mm: g.ol, width_mm: g.ow, height_mm: g.oh, pads_per_outbox: g.per } })))) });
  async function submit(final) {
    if (st.saving) return;
    const errs = check(final); if (errs.length) { showErr({ code: 'VALIDATION', details: errs }); return; }
    $('#pe-sum', root).hidden = true;
    if (final) {
      const rows = [].concat.apply([], st.lines.map((l) => l.groups.filter((g) => !isNaN(packOf(g))).map((g) => '<tr><td>' + esc(l.component) + ' ' + dimsOf(l) + '</td><td class="num">' + pkInt(packOf(g)) + '</td><td class="num">' + pkInt(pkOutbox(packOf(g), pkWhole(g.per), pkPosNum(g.ol), pkPosNum(g.ow), pkPosNum(g.oh)).total) + '</td></tr>')));
      const ok = await confirmDialog(fixed ? 'Save changes to ' + st.id + '?' : 'Submit this packing entry?', '<p>Source <b>' + esc(st.source.id) + '</b>' + (st.source.party_name ? ' · ' + esc(st.source.party_name) : '') + ' · packing date ' + esc(fmtDate(val(root, 'packing_date'))) + '</p><table class="t"><thead><tr><th>Pad size</th><th class="num">Pieces</th><th class="num">Outboxes</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>' +
        '<p><b>' + pkInt(tot.pcs) + '</b> pads (' + prr2(tot.pcbm) + ' CBM) in <b>' + pkInt(tot.box) + '</b> outboxes (' + prr2(tot.obm) + ' CBM).</p><p class="small muted">' + (fixed ? 'Quantities are re-checked now; this entry\'s own pieces are not counted twice.' : 'Unpacked stock falls by ' + pkInt(tot.pcs) + ' pcs and packed stock rises by the same, once. Quantities are re-checked now.') + '</p>', fixed ? 'Save changes' : 'Submit packing');
      if (!ok) return;
    }
    st.saving = true; drawBar(); const btn = q(final ? '#pe-save' : '#pe-draft'); if (btn) btn.textContent = 'Saving…';
    try {
      const r = await api('pack.save', payload(final));
      st.saving = false; st.id = r.entry_id; st.version = r.version; st.rid = uid(); st.base = sig();
      if (final) { st.done = true; window.LEAVE_GUARD = null; success(r); }
      else { toast('Draft saved: ' + r.entry_id + ' · ' + pkInt(r.total_pcs) + ' pads. No stock was moved.'); drawBar(); }
    } catch (err) { st.saving = false; drawBar(); showErr(err); }
  }
  function success(r) {
    root.innerHTML = pageHead('Packing entry submitted', 'Stock was converted from unpacked to packed once.') +
      '<div class="panel pkx-ok"><div class="pb"><div class="pkx-tick" aria-hidden="true">✓</div><h2 class="mono" id="pe-newid">' + esc(r.entry_id) + '</h2><p>' + pkInt(r.total_pcs) + ' pads · ' + prr2(r.total_pad_cbm) + ' CBM · ' + pkInt(r.total_outboxes) + ' outboxes · ' + prr2(r.total_outbox_cbm) + ' CBM</p>' +
      '<div class="pkx-okb"><button class="btn primary" id="ok-view">View entry</button><a class="btn" id="ok-dash" href="#pack/dashboard">Back to Packing Dashboard</a><a class="btn" id="ok-new" href="#pack/entry">New packing entry</a></div></div></div>';
    $('#ok-view', root).onclick = () => pkView(r.entry_id);
  }

  async function loadEdit() {
    const keep = {}; edit.details.forEach((d) => { (keep[d.source_line_id] = keep[d.source_line_id] || []).push(d); });
    st.type = E.source_type; await pick(E.source_id, keep); st.base = sig();
  }
  drawS1(); drawLines(); calc(); st.base = sig();
  if (E) await loadEdit();
  else if (presetOrder) { st.type = 'Sales Order'; drawS1(); await pick(presetOrder); st.base = sig(); }   // arrived from Order Wise Packing Status: the usual source rules and stock checks still apply
}
