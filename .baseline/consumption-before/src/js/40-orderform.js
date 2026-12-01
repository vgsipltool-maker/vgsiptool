'use strict';
/* ---------- New Sales Entry / revise an order (one form, two modes) ---------- */
let F = null;   // the form being edited

const blankPad = (rate) => ({ line_id: '', pad_type: 'Back', length_mm: '', width_mm: '', thickness_mm: '', distributor_mm: '', quantity: '', rate_per_cbm: rate == null ? '' : String(rate) });
const blankModel = () => ({ key: uid(), line_id: '', model_name: '', resin_type: '', color: '', spec_id: '', spec_version: 0, spec: null, specNote: '', pads: [blankPad(F && F.customer ? F.customer.rate_per_cbm : '')] });

function padCalc(p) {
  const L = num(p.length_mm), W = num(p.width_mm), T = num(p.thickness_mm), Q = num(p.quantity), R = num(p.rate_per_cbm);
  if (!(L > 0 && W > 0 && T > 0 && Q >= 1)) return null;
  const cbm = VGS.calc.cbm(L, W, T, Q);
  return { cbm, amount: R >= 0 ? VGS.calc.amount(cbm, R) : null };
}
const modelContent = (m) => ({ resin_type: m.resin_type, color: (m.color || '').trim(), pads: m.pads.map((p) => ({ pad_type: p.pad_type, length_mm: num(p.length_mm), width_mm: num(p.width_mm), thickness_mm: num(p.thickness_mm), distributor_mm: num(p.distributor_mm) })) });
const modelPristine = (m) => !m.color.trim() && m.pads.every((p) => !p.length_mm && !p.width_mm && !p.thickness_mm && !p.distributor_mm && !p.quantity);

async function pageOrderForm(root, editId) {
  root.innerHTML = '<div class="loading">Loading…</div>';
  let existing = null, history = null;
  try {
    await loadCustomers(true);
    if (editId) {
      const r = await api('orders.get', { order_id: editId }); existing = r.order;
      if (!existing.can.revise) { root.innerHTML = pageHead('Order ' + existing.order_id, '') + '<div class="banner warn">This order can no longer be revised by you (' + esc(existing.status) + ').</div><p><a href="#order/' + esc(existing.order_id) + '">Back to the order</a></p>'; return; }
    }
  } catch (e) { root.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }

  const st = S.meta.settings;
  F = { mode: editId ? 'edit' : 'new', existing, request_id: uid(), customer: null, saved: [], lookups: {}, saving: false, attachments: [],
    head: { order_id: editId || '', order_date: S.meta.today, customer_id: '', customer_po: '', entry_type: 'Order', order_source: '', priority: 'Normal', committed_dispatch_date: '', expected_delivery_date: '', payment_terms: '', delivery_address: '', packing_instructions: '', remarks: '' }, models: [] };
  if (existing) {
    Object.keys(F.head).forEach((k) => { if (existing[k] != null) F.head[k] = existing[k]; });
    F.customer = S.customers.find((c) => c.customer_id === existing.customer_id) || Object.assign({}, existing.customer, { status: 'Active' });
    F.attachments = existing.attachments.map((a) => Object.assign({}, a));
    F.models = existing.models.map((m) => ({ key: uid(), line_id: m.line_id, model_name: m.model_name, resin_type: m.resin_type, color: m.color || '', spec_id: m.spec_id, spec_version: m.spec_version, spec: null, specNote: '',
      pads: m.pads.map((p) => ({ line_id: p.line_id, pad_type: p.pad_type, length_mm: String(p.length_mm), width_mm: String(p.width_mm), thickness_mm: String(p.thickness_mm), distributor_mm: String(p.distributor_mm), quantity: String(p.quantity), rate_per_cbm: String(p.rate_per_cbm) })) }));
    await loadSaved();
    await Promise.all(F.models.map((m) => lookupModel(m, { keep: true })));
  } else F.models = [blankModel()];

  root.innerHTML = pageHead(editId ? 'Revise order ' + editId : 'New Sales Entry', editId ? 'Saving creates revision ' + (existing.revision + 1) + ' with your reason, the time and every changed value.' : 'Punch a sales order. Saved specifications and the customer rate are filled in automatically.',
    '<button class="btn" id="of-cancel">' + icon('back') + 'Cancel</button>') +
    (editId && existing.status !== 'New' ? '<div class="banner warn" style="margin-bottom:12px">This order was already sent to production. A revision is flagged for the production team to acknowledge.</div>' : '') +
    '<div class="banner crit" id="of-sum" hidden style="margin-bottom:12px"></div>' +
    '<div class="panel"><div class="ph"><h3>Order details</h3></div><div class="pb"><div class="grid" id="of-head">' +
      fld('Sales Order ID', 'order_id', editId || '', { ro: 1, ph: 'Assigned automatically on save' }) +
      fld('Order date', 'order_date', F.head.order_date, { type: 'date', req: 1 }) +
      '<div class="f span2" data-field="customer_id"><label for="of-cq">Customer <span class="req">*</span></label><div class="combo"><input id="of-cq" autocomplete="off" placeholder="Search by name, brand, city or ID" ' + (editId && existing.status !== 'New' ? 'disabled' : '') + '><div class="combo-list" id="of-cl" hidden></div></div><div class="err"></div></div>' +
      fld('Customer PO number', 'customer_po', F.head.customer_po, { max: 200 }) +
      fld('Sales entry type', 'entry_type', F.head.entry_type, { type: 'select', options: S.meta.enums.entryTypes, blank: false, req: 1 }) +
      fld('Order source', 'order_source', F.head.order_source, { type: 'select', options: S.meta.enums.sources, req: 1 }) +
      fld('Priority', 'priority', F.head.priority, { type: 'select', options: S.meta.enums.priorities, blank: false, req: 1 }) +
      fld('Committed dispatch date', 'committed_dispatch_date', F.head.committed_dispatch_date, { type: 'date', req: 1 }) +
      fld('Expected delivery date', 'expected_delivery_date', F.head.expected_delivery_date, { type: 'date' }) +
      fld('Payment terms', 'payment_terms', F.head.payment_terms, { max: 200 }) +
      fld('Delivery address', 'delivery_address', F.head.delivery_address, { type: 'textarea', cls: 'span2' }) +
      fld('Packing instructions', 'packing_instructions', F.head.packing_instructions, { type: 'textarea', cls: 'span2' }) +
      fld('General remarks', 'remarks', F.head.remarks, { type: 'textarea', cls: 'span2' }) +
      '<div class="f span2"><div class="lbl">WhatsApp / PO attachment (PDF, JPG or PNG, up to 5 MB each)</div><input type="file" id="of-file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" multiple' + (S.meta.attachments_enabled ? '' : ' disabled') + '><div class="files" id="of-files"></div>' + (S.meta.attachments_enabled ? '' : '<div class="hint">Attachments are not set up yet (an administrator must run Set up).</div>') + '</div>' +
    '</div><div id="of-cust" style="margin-top:10px"></div></div></div>' +
    '<div id="of-models"></div><div class="row" style="margin-bottom:14px"><button class="btn" id="of-addm">' + icon('plus') + 'Add cooler model</button></div>' +
    '<datalist id="dl-models"></datalist>' +
    '<div class="savebar" id="of-bar"><div class="tot"><b id="t-m">0</b><span>Models</span></div><div class="tot"><b id="t-q">0</b><span>Pieces</span></div><div class="tot"><b id="t-c">0.0000</b><span>CBM</span></div><div class="tot"><b id="t-a">₹0.00</b><span>Value</span></div><div class="grow"></div>' +
      '<button class="btn primary" id="of-save">' + icon('save') + (editId ? 'Save revision' : 'Save sales order') + '</button></div>';
  bindHeader(root); renderCustomerCard(root); renderModels(root); renderFiles(root); recalc(root);
  $('#of-cancel', root).onclick = () => { location.hash = editId ? '#order/' + editId : '#sales/orders'; };
  $('#of-addm', root).onclick = () => { F.models.push(blankModel()); renderModels(root); const ins = $$('.model [data-m="model_name"]', root); if (ins.length) ins[ins.length - 1].focus(); recalc(root); };
  $('#of-save', root).onclick = () => saveOrder(root);
  $('#of-file', root).addEventListener('change', (e) => uploadFiles(root, e.target));
  if (existing) $('#of-cq', root).value = custLabel(F.customer);
}

const custLabel = (c) => c ? c.customer_id + ' · ' + c.customer_name + (c.brand_name ? ' (' + c.brand_name + ')' : '') + ' · ' + c.city : '';
async function loadSaved() {
  F.saved = []; if (!F.customer) { fillModelList(); return; }
  try { F.saved = (await api('specs.forCustomer', { customer_id: F.customer.customer_id })).specs; } catch (e) { toast(e.message, 'err'); }
  fillModelList();
}
function fillModelList() { const dl = $('#dl-models'); if (dl) dl.innerHTML = F.saved.map((s) => '<option value="' + esc(s.model_name) + '">' + esc(s.resin_type + (s.color ? ' · ' + s.color : '') + ' · v' + s.version) + '</option>').join(''); }

/* ----- header: customer picker and plain fields ----- */
function bindHeader(root) {
  $$('#of-head [data-f]', root).forEach((el) => {
    const k = el.dataset.f; if (k === 'order_id') return;
    const h = () => { F.head[k] = el.value; };
    el.addEventListener('input', h); el.addEventListener('change', h);
  });
  const q = $('#of-cq', root), list = $('#of-cl', root); let hl = -1, shown = [];
  const draw = () => {
    const t = norm(q.value);
    shown = S.customers.filter((c) => c.status === 'Active' && (!t || norm([c.customer_id, c.customer_name, c.brand_name, c.city, c.gstin].join(' ')).includes(t))).slice(0, 40); hl = -1;
    list.innerHTML = shown.map((c, i) => '<div data-i="' + i + '"><b>' + esc(c.customer_name) + '</b> <span class="muted">' + esc((c.brand_name ? c.brand_name + ' · ' : '') + c.city + ' · ' + c.customer_id + ' · ₹' + inr(c.rate_per_cbm, 2) + '/CBM') + '</span></div>').join('') +
      (can('customers.save') ? '<div data-new="1" class="none" style="color:var(--accent);cursor:pointer">+ Add a new customer…</div>' : '') + (!shown.length && !can('customers.save') ? '<div class="none">No customers found</div>' : '');
    list.hidden = false;
  };
  const pick = async (c) => {
    list.hidden = true; const prev = F.customer; F.customer = c; F.head.customer_id = c.customer_id; q.value = custLabel(c); showErrors(root, []);
    const old = prev ? String(prev.rate_per_cbm) : null;
    F.models.forEach((m) => m.pads.forEach((p) => { if (p.rate_per_cbm === '' || p.rate_per_cbm === old) p.rate_per_cbm = String(c.rate_per_cbm); }));
    F.models.forEach((m) => { m.spec = null; m.specNote = ''; });
    renderCustomerCard(root); await loadSaved(); renderModels(root); recalc(root);
    await Promise.all(F.models.filter((m) => m.model_name.trim()).map((m) => lookupModel(m, {}))); renderModels(root); recalc(root);
  };
  q.addEventListener('focus', draw); q.addEventListener('input', () => { if (F.customer && q.value !== custLabel(F.customer)) { F.customer = null; F.head.customer_id = ''; renderCustomerCard(root); } draw(); });
  q.addEventListener('keydown', (e) => {
    const items = $$('[data-i]', list);
    if (e.key === 'ArrowDown') { e.preventDefault(); hl = Math.min(hl + 1, items.length - 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); hl = Math.max(hl - 1, 0); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[hl >= 0 ? hl : 0]) pick(shown[hl >= 0 ? hl : 0]); return; } else if (e.key === 'Escape') { list.hidden = true; return; } else return;
    items.forEach((it, i) => it.classList.toggle('hl', i === hl)); if (items[hl]) items[hl].scrollIntoView({ block: 'nearest' });
  });
  list.addEventListener('mousedown', (e) => {
    e.preventDefault(); const it = e.target.closest('[data-i],[data-new]'); if (!it) return;
    if (it.dataset.new) { list.hidden = true; customerForm(null, async (c) => { await loadCustomers(true); pick(S.customers.find((x) => x.customer_id === c.customer_id) || c); }); } else pick(shown[Number(it.dataset.i)]);
  });
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('.combo')) list.hidden = true; });
}
function renderCustomerCard(root) {
  const c = F.customer, box = $('#of-cust', root);
  box.innerHTML = c ? '<div class="cust-card"><span><b>Customer</b>' + esc(c.customer_name) + '</span>' + (c.brand_name ? '<span><b>Brand</b>' + esc(c.brand_name) + '</span>' : '') + '<span><b>City</b>' + esc(c.city) + '</span>' + (c.contact_person ? '<span><b>Contact</b>' + esc(c.contact_person) + '</span>' : '') + '<span><b>Phone</b>' + esc(c.phone) + '</span>' + (c.gstin ? '<span><b>GSTIN</b><span class="mono">' + esc(c.gstin) + '</span></span>' : '') + '<span><b>Fixed rate</b><b style="color:var(--text)" class="mono">₹' + inr(c.rate_per_cbm, 2) + ' / CBM</b></span></div>'
    : '<div class="hint">Select a customer to load the fixed rate and any saved model specifications.</div>';
}

/* ----- saved-specification lookup and autofill ----- */
async function lookupModel(m, o) {
  o = o || {}; const name = m.model_name.trim();
  if (!F.customer || !name) { m.spec = null; m.specNote = ''; return; }
  let r; try { r = await api('specs.lookup', { customer_id: F.customer.customer_id, model_name: name }); } catch (e) { toast(e.message, 'err'); return; }
  if (m.model_name.trim() !== name) return;   // changed again while waiting
  if (!r.spec) { m.spec = null; m.specNote = r.archived ? 'archived' : 'new'; return; }
  m.spec = r.spec; m.specNote = '';
  if (!o.keep && modelPristine(m)) applySpec(m, r.spec, r.rate_per_cbm);
}
function applySpec(m, spec, rate) {
  m.resin_type = spec.resin_type; m.color = spec.color || ''; m.model_name = spec.model_name; m.spec_id = spec.spec_id; m.spec_version = spec.version;
  m.pads = spec.pads.map((p, i) => ({ line_id: (m.pads[i] && m.pads[i].line_id) || '', pad_type: p.pad_type, length_mm: String(p.length_mm), width_mm: String(p.width_mm), thickness_mm: String(p.thickness_mm), distributor_mm: String(p.distributor_mm), quantity: '', rate_per_cbm: String(rate) }));
}
function specStatus(m) {
  if (!F.customer || !m.model_name.trim()) return '';
  if (m.specNote === 'archived') return '<span class="pill warn">Saved specification is archived</span> <span class="muted">An administrator can restore it. This order keeps its own specification.</span>';
  if (!m.spec) return m.specNote === 'new' ? '<span class="pill s-new">New model</span> <span class="muted">Its specification will be saved automatically for ' + esc(F.customer.customer_name) + ' when this order is saved.</span>' : '';
  const diffs = VGS.spec.diff({ resin_type: m.spec.resin_type, color: m.spec.color || '', pads: m.spec.pads }, modelContent(m));
  if (!diffs.length) return '<span class="pill ok">Saved specification v' + m.spec.version + '</span> <span class="muted">Pads, dimensions, resin and colour match the saved specification.</span>';
  const allowed = can('specs.update') && (isAdmin() || S.meta.settings.sales_update_specs);
  return '<span class="pill warn">Differs from saved v' + m.spec.version + '</span> <span class="muted">' + esc(diffs.slice(0, 3).map((d) => d.field + ': ' + d.from + ' → ' + d.to).join('; ') + (diffs.length > 3 ? ' … +' + (diffs.length - 3) + ' more' : '')) + '. Saving this order does not change the saved specification.</span>' +
    '<button class="btn sm" data-m-act="reload">Reload saved</button>' + (allowed ? '<button class="btn sm" data-m-act="update">Update Saved Model Specifications</button>' : '');
}

/* ----- models and pads ----- */
function renderModels(root) {
  const box = $('#of-models', root), resins = S.meta.enums.resins.slice();
  F.models.forEach((m) => { if (m.resin_type && resins.indexOf(m.resin_type) < 0) resins.push(m.resin_type); });
  box.innerHTML = F.models.map((m, mi) => '<div class="model" data-mi="' + mi + '"><div class="mh"><div class="mno">' + (mi + 1) + '</div>' +
    '<div class="f" data-field="models[' + mi + '].model_name"><label>Cooler model name <span class="req">*</span></label><input data-m="model_name" list="dl-models" value="' + esc(m.model_name) + '" maxlength="120" autocomplete="off" placeholder="e.g. VGS-6500"><div class="err"></div></div>' +
    '<div class="f" data-field="models[' + mi + '].resin_type"><label>Resin type <span class="req">*</span></label><select data-m="resin_type"><option value="">Select…</option>' + resins.map((r) => '<option' + (r === m.resin_type ? ' selected' : '') + '>' + esc(r) + '</option>').join('') + '</select><div class="err"></div></div>' +
    '<div class="f"><label>Colour</label><input data-m="color" value="' + esc(m.color) + '" maxlength="60" autocomplete="off"></div>' +
    '<div class="row"><button class="btn sm" data-m-act="dup" title="Duplicate this model (name and quantities cleared)">' + icon('dup') + 'Duplicate</button>' + (F.models.length > 1 ? '<button class="btn sm danger" data-m-act="rm">' + icon('trash') + 'Remove</button>' : '') + '</div></div>' +
    '<div class="mnote" data-note>' + specStatus(m) + '</div>' +
    '<div class="pads-scroll"><table class="pads"><thead><tr><th>#</th><th>Pad type</th><th class="num">Length (mm)</th><th class="num">Width (mm)</th><th class="num">Thickness (mm)</th><th class="num">Distributor (mm)</th><th class="num">Qty</th><th class="num">Rate ₹/CBM</th><th class="num">CBM</th><th class="num">Amount ₹</th><th></th></tr></thead><tbody>' +
    m.pads.map((p, pi) => padRow(m, mi, p, pi)).join('') + '</tbody></table></div>' +
    '<div class="mfoot"><button class="btn sm" data-m-act="addpad">' + icon('plus') + 'Add pad</button><span class="sub" data-sub></span></div></div>').join('');
  bindModels(root);
}
function padRow(m, mi, p, pi) {
  const P = (k) => 'models[' + mi + '].pads[' + pi + '].' + k, ni = (k, ph) => '<td><input class="n" data-p="' + k + '" data-path="' + P(k) + '" inputmode="decimal" value="' + esc(p[k]) + '" autocomplete="off"' + (ph ? ' placeholder="' + ph + '"' : '') + '></td>';
  const custom = F.customer && p.rate_per_cbm !== '' && String(p.rate_per_cbm) !== String(F.customer.rate_per_cbm);
  return '<tr data-pi="' + pi + '"><td class="muted">' + (pi + 1) + '</td><td><select data-p="pad_type" data-path="' + P('pad_type') + '">' + S.meta.enums.padTypes.map((t) => '<option' + (t === p.pad_type ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></td>' +
    ni('length_mm') + ni('width_mm') + ni('thickness_mm') + ni('distributor_mm') + ni('quantity') +
    '<td><input class="n' + (custom ? ' customrate' : '') + '" data-p="rate_per_cbm" data-path="' + P('rate_per_cbm') + '" inputmode="decimal" value="' + esc(p.rate_per_cbm) + '" autocomplete="off"' + (custom ? ' title="Differs from the customer\'s fixed rate"' : '') + '></td>' +
    '<td class="calc" data-cbm>—</td><td class="calc" data-amt>—</td><td class="rm">' + (m.pads.length > 1 ? '<button class="btn sm ghost" data-p-act="rm" title="Remove pad" aria-label="Remove pad">' + icon('x') + '</button>' : '') + '</td></tr>';
}
function bindModels(root) {
  const box = $('#of-models', root);
  box.oninput = (e) => {
    const t = e.target, mEl = t.closest('.model'); if (!mEl) return; const m = F.models[+mEl.dataset.mi];
    if (t.dataset.m) { m[t.dataset.m] = t.value; if (t.dataset.m !== 'model_name') refreshNote(mEl, m); }
    else if (t.dataset.p) { const row = t.closest('tr'); m.pads[+row.dataset.pi][t.dataset.p] = t.value; if (t.dataset.p === 'rate_per_cbm') t.classList.toggle('customrate', !!F.customer && t.value !== '' && t.value !== String(F.customer.rate_per_cbm)); refreshNote(mEl, m); }
    t.closest('.f') && t.closest('.f').classList.remove('bad'); t.classList.remove('bad'); recalc(root);
  };
  box.onchange = async (e) => {
    const t = e.target, mEl = t.closest('.model'); if (!mEl) return; const m = F.models[+mEl.dataset.mi];
    if (t.dataset.m === 'model_name') {
      m.spec_id = ''; m.spec_version = 0; await lookupModel(m, {}); renderModels(root); recalc(root);
      const again = $$('.model', root)[+mEl.dataset.mi]; if (again) { const q = $('[data-p="quantity"]', again); if (q && m.spec && !q.value) q.focus(); }
    } else { if (t.dataset.p === 'pad_type' || t.dataset.m === 'resin_type') { const row = t.closest('tr'); if (t.dataset.p) m.pads[+row.dataset.pi].pad_type = t.value; } refreshNote(mEl, m); }
  };
  box.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return; const mEl = b.closest('.model'); const mi = +mEl.dataset.mi, m = F.models[mi];
    const ma = b.dataset.mAct, pa = b.dataset.pAct;
    if (ma === 'addpad') { m.pads.push(blankPad(F.customer ? F.customer.rate_per_cbm : '')); renderModels(root); const rows = $$('.model', root)[mi].querySelectorAll('tbody tr'); const f = rows[rows.length - 1].querySelector('[data-p="length_mm"]'); if (f) f.focus(); recalc(root); }
    else if (ma === 'rm') { if (!(modelPristine(m) && !m.model_name.trim()) && !(await confirmDialog('Remove model', 'Remove model ' + (mi + 1) + (m.model_name ? ' (' + esc(m.model_name) + ')' : '') + ' from this order?', 'Remove', true))) return; F.models.splice(mi, 1); renderModels(root); recalc(root); }
    else if (ma === 'dup') { const c = JSON.parse(JSON.stringify(m)); c.key = uid(); c.line_id = ''; c.model_name = ''; c.spec = null; c.specNote = ''; c.spec_id = ''; c.spec_version = 0; c.pads.forEach((p) => { p.line_id = ''; p.quantity = ''; }); F.models.splice(mi + 1, 0, c); renderModels(root); const f = $$('.model', root)[mi + 1].querySelector('[data-m="model_name"]'); if (f) f.focus(); recalc(root); }
    else if (pa === 'rm') { const pi = +b.closest('tr').dataset.pi; m.pads.splice(pi, 1); renderModels(root); recalc(root); }
    else if (ma === 'reload' && m.spec) { if (await confirmDialog('Reload saved specification', 'Replace the pads, dimensions, resin and colour of this model with the saved version ' + m.spec.version + '? Quantities will be cleared.', 'Reload')) { applySpec(m, m.spec, F.customer.rate_per_cbm); renderModels(root); recalc(root); } }
    else if (ma === 'update' && m.spec) updateSavedSpec(root, m);
  };
}
function refreshNote(mEl, m) { const n = $('[data-note]', mEl); if (n) n.innerHTML = specStatus(m); }

/** Explicit, confirmed change of a customer's saved model specification (never happens by saving an order). */
async function updateSavedSpec(root, m) {
  const content = modelContent(m);
  const errs = VGS.spec.validate({ resin_type: content.resin_type, color: content.color, pads: m.pads.map((p) => ({ pad_type: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor_mm: p.distributor_mm })) }, S.meta.enums.resins);
  if (errs.length) { toast('Complete the pad dimensions and resin before updating the saved specification: ' + errs[0].message, 'err'); return; }
  const diffs = VGS.spec.diff({ resin_type: m.spec.resin_type, color: m.spec.color || '', pads: m.spec.pads }, content);
  const reason = await askReason('Update Saved Model Specifications', '<p>This changes the saved specification of <b>' + esc(m.model_name) + '</b> for <b>' + esc(F.customer.customer_name) + '</b> to a new version <b>' + (m.spec.version + 1) + '</b>. It will be used for this customer\'s <b>future</b> orders. Existing orders keep the specification they were punched with, and the previous version stays in the history.</p><ul class="small">' + diffs.map((d) => '<li>' + esc(d.field) + ': ' + esc(d.from) + ' → ' + esc(d.to) + '</li>').join('') + '</ul>', 'Update saved specification');
  if (!reason) return;
  const r = await tryApi('specs.update', { spec_id: m.spec.spec_id, expected_version: m.spec.version, content, reason, confirm: true }); if (!r) return;
  toast('Saved specification updated to version ' + r.spec.version); await loadSaved(); await lookupModel(m, { keep: true }); renderModels(root); recalc(root);
}

/* ----- calculations (display only; the server recomputes everything) ----- */
function recalc(root) {
  let tq = 0, tc = 0, ta = 0;
  $$('.model', root).forEach((mEl, mi) => {
    const m = F.models[mi]; let mq = 0, mc = 0, ma = 0;
    $$('tbody tr', mEl).forEach((tr, pi) => {
      const c = padCalc(m.pads[pi]); $('[data-cbm]', tr).textContent = c ? cbm4(c.cbm) : '—'; $('[data-amt]', tr).textContent = c && c.amount != null ? inr(c.amount, 2) : '—';
      if (c) { mq += num(m.pads[pi].quantity); mc += c.cbm; if (c.amount != null) ma += c.amount; }
    });
    $('[data-sub]', mEl).textContent = 'Pieces ' + mq + '  ·  CBM ' + cbm4(VGS.calc.fix(mc)) + '  ·  ₹' + inr(VGS.calc.fix(ma), 2);
    tq += mq; tc += mc; ta += ma;
  });
  $('#t-m', root).textContent = F.models.length; $('#t-q', root).textContent = inr(tq, 0); $('#t-c', root).textContent = cbm4(VGS.calc.fix(tc)); $('#t-a', root).textContent = '₹' + inr(VGS.calc.fix(ta), 2);
}

/* ----- attachments ----- */
function renderFiles(root) {
  $('#of-files', root).innerHTML = F.attachments.map((a, i) => '<span class="chip">' + icon('clip').replace('<svg', '<svg width="13" height="13"') + esc(a.name) + ' <span class="muted">' + kb(a.size) + '</span><button type="button" data-rmf="' + i + '" title="Remove" aria-label="Remove ' + esc(a.name) + '">×</button></span>').join('');
  $$('[data-rmf]', root).forEach((b) => b.onclick = () => { F.attachments.splice(+b.dataset.rmf, 1); renderFiles(root); });
}
async function uploadFiles(root, input) {
  const files = Array.from(input.files || []); input.value = '';
  for (const f of files) {
    const ext = (f.name.split('.').pop() || '').toLowerCase(), mime = f.type || ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' })[ext] || '';
    if (!S.meta.limits.attachmentTypes.includes(mime)) { toast(f.name + ': only PDF, JPG and PNG files are accepted.', 'err'); continue; }
    if (f.size > S.meta.limits.maxAttachmentBytes) { toast(f.name + ' is larger than 5 MB.', 'err'); continue; }
    if (F.attachments.length >= S.meta.limits.maxAttachments) { toast('At most ' + S.meta.limits.maxAttachments + ' files per order.', 'err'); break; }
    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(f); });
    const r = await tryApi('attachments.upload', { name: f.name, mime, base64: b64 }); if (r) { F.attachments.push(r); renderFiles(root); }
  }
}

/* ----- save ----- */
function buildPayload() {
  const h = F.head, o = { order_date: h.order_date, customer_id: h.customer_id, customer_po: h.customer_po, entry_type: h.entry_type, order_source: h.order_source, priority: h.priority,
    committed_dispatch_date: h.committed_dispatch_date, expected_delivery_date: h.expected_delivery_date, payment_terms: h.payment_terms, delivery_address: h.delivery_address,
    packing_instructions: h.packing_instructions, remarks: h.remarks, attachment_ids: F.attachments.map((a) => a.attachment_id) };
  o.models = F.models.map((m) => ({ line_id: m.line_id, model_name: m.model_name.trim(), resin_type: m.resin_type, color: m.color.trim(), spec_id: m.spec_id, spec_version: m.spec_version,
    pads: m.pads.map((p) => ({ line_id: p.line_id, pad_type: p.pad_type, length_mm: p.length_mm.trim(), width_mm: p.width_mm.trim(), thickness_mm: p.thickness_mm.trim(), distributor_mm: p.distributor_mm.trim(), quantity: p.quantity.trim(), rate_per_cbm: p.rate_per_cbm.trim() })) }));
  return o;
}
function showOrderErrors(root, errs) {
  clearErrors(root); $$('.bad', root).forEach((e) => e.classList.remove('bad'));
  const sum = $('#of-sum', root), msgs = [];
  errs.forEach((e) => {
    msgs.push(e.message);
    const wrap = $('[data-field="' + e.path + '"]', root), inp = $('[data-path="' + e.path + '"]', root);
    if (wrap) { wrap.classList.add('bad'); const er = $('.err', wrap); if (er) er.textContent = e.message; } else if (inp) { inp.classList.add('bad'); inp.title = e.message; }
  });
  sum.innerHTML = '<div><b>Please fix ' + errs.length + ' problem' + (errs.length === 1 ? '' : 's') + ' before saving:</b><ul style="margin:4px 0 0 18px;padding:0">' + msgs.slice(0, 8).map((m) => '<li>' + esc(m) + '</li>').join('') + (msgs.length > 8 ? '<li>…and ' + (msgs.length - 8) + ' more</li>' : '') + '</ul></div>'; sum.hidden = false;
  const first = $('.f.bad, input.bad', root); if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' }); else sum.scrollIntoView({ block: 'center' });
}
async function saveOrder(root) {
  if (F.saving) return;
  const o = buildPayload(), errs = VGS.validateOrder(o, { resins: S.meta.enums.resins.concat(F.models.map((m) => m.resin_type).filter(Boolean)) });
  if (!F.head.customer_id) errs.unshift({ path: 'customer_id', message: 'Select a customer.' });
  const seen = {}; errs.forEach((e) => { const k = e.path + e.message; if (seen[k]) e.skip = 1; seen[k] = 1; });
  const clean = errs.filter((e) => !e.skip);
  if (clean.length) { showOrderErrors(root, clean); return; }
  $('#of-sum', root).hidden = true;
  let reason = '';
  if (F.mode === 'edit') { reason = await askReason('Reason for this revision', '<p>Revision <b>' + (F.existing.revision + 1) + '</b> of ' + esc(F.existing.order_id) + '. The reason is stored with the change.</p>' + (F.existing.status !== 'New' ? '<div class="banner warn">The order is already with production, so this revision will be flagged for them to acknowledge.</div>' : ''), 'Save revision'); if (!reason) return; }
  const btn = $('#of-save', root); F.saving = true; btn.disabled = true;
  try {
    const r = F.mode === 'edit' ? await api('orders.update', { order_id: F.existing.order_id, expected_version: F.existing.version, order: o, reason })
      : await api('orders.create', { order: o, request_id: F.request_id });
    F.saving = false;
    if (r.unchanged) { toast('Nothing was changed.'); btn.disabled = false; return; }
    S.customers = null;
    toast(F.mode === 'edit' ? 'Revision ' + r.order.revision + ' saved' : 'Sales order ' + r.order.order_id + ' saved' + (r.specs_created ? ' · ' + r.specs_created + ' model specification' + (r.specs_created > 1 ? 's' : '') + ' saved for next time' : ''));
    F = null; location.hash = '#order/' + r.order.order_id;
  } catch (e) {
    F.saving = false; btn.disabled = false;
    if (e.code === 'VALIDATION' && e.details) showOrderErrors(root, e.details);
    else if (e.code === 'CONFLICT') { toast(e.message, 'err'); }
    else toast(e.message + (e.code === 'NETWORK' || e.code === 'BUSY' || e.code === 'INTERNAL' ? ' Your entry is still on screen. It is safe to press Save again: duplicate submissions are detected.' : ''), 'err');
  }
}
window.addEventListener('beforeunload', (e) => { if (F && F.mode === 'new' && !F.saving && F.models.some((m) => m.model_name.trim() || m.pads.some((p) => p.quantity))) { e.preventDefault(); e.returnValue = ''; } });
