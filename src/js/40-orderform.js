'use strict';
/* ---------- New Sales Entry / revise an order (one form, two modes) ---------- */
let F = null;   // the form being edited
if (!ICONS.bars) ICONS.bars = '<path d="M5 21V12M12 21V5M19 21v-7"/>';
const ofHead = (ic, title, note) => '<div class="ph"><span class="ph-ic">' + icon(ic) + '</span><h3>' + esc(title) + '</h3>' + (note ? '<span class="muted small ph-note">' + note + '</span>' : '') + '</div>';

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

async function pageOrderForm(root, editId, draftId) {
  root.innerHTML = '<div class="loading">Loading…</div>';
  let existing = null, history = null, draft = null;
  try {
    await loadCustomers(true);
    if (editId) {
      const r = await api('orders.get', { order_id: editId }); existing = r.order;
      if (!existing.can.revise) { root.innerHTML = pageHead('Order ' + existing.order_id, '') + '<div class="banner warn">This order can no longer be revised by you (' + esc(existing.status) + ').</div><p><a href="#order/' + esc(existing.order_id) + '">Back to the order</a></p>'; return; }
    }
    if (draftId) draft = (await api('drafts.get', { draft_id: draftId })).draft;
  } catch (e) { root.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }

  const st = S.meta.settings;
  F = { mode: editId ? 'edit' : 'new', existing, draft: draft ? { draft_id: draft.draft_id, version: draft.version, updated_at: draft.updated_at } : null, request_id: uid(), customer: null, saved: [], lookups: {}, saving: false, attachments: [],
    head: { order_id: editId || '', order_date: S.meta.today, customer_id: '', customer_po: '', entry_type: 'Order', order_source: '', priority: 'Normal', committed_dispatch_date: '', expected_delivery_date: '', payment_terms: '', delivery_address: '', packing_instructions: '', remarks: '' }, models: [] };
  if (existing) {
    Object.keys(F.head).forEach((k) => { if (existing[k] != null) F.head[k] = existing[k]; });
    F.customer = S.customers.find((c) => c.customer_id === existing.customer_id) || Object.assign({}, existing.customer, { status: 'Active' });
    F.attachments = existing.attachments.map((a) => Object.assign({}, a));
    F.models = existing.models.map((m) => ({ key: uid(), line_id: m.line_id, model_name: m.model_name, resin_type: m.resin_type, color: m.color || '', spec_id: m.spec_id, spec_version: m.spec_version, spec: null, specNote: '',
      pads: m.pads.map((p) => ({ line_id: p.line_id, pad_type: p.pad_type, length_mm: String(p.length_mm), width_mm: String(p.width_mm), thickness_mm: String(p.thickness_mm), distributor_mm: String(p.distributor_mm), quantity: String(p.quantity), rate_per_cbm: String(p.rate_per_cbm) })) }));
    await loadSaved();
    await Promise.all(F.models.map((m) => lookupModel(m, { keep: true })));
  } else if (draft) {                                  // resume a saved draft: exactly what was typed, nothing validated yet
    const d = draft.order || {}; Object.keys(F.head).forEach((k) => { if (d[k] != null && k !== 'order_id') F.head[k] = d[k]; });
    F.customer = S.customers.find((c) => c.customer_id === d.customer_id) || null; F.head.customer_id = F.customer ? F.customer.customer_id : '';
    F.attachments = (draft.attachments || []).filter((a) => a.attachment_id).map((a) => Object.assign({}, a));
    F.models = (d.models || []).map((m) => ({ key: uid(), line_id: '', model_name: m.model_name || '', resin_type: m.resin_type || '', color: m.color || '', spec_id: m.spec_id || '', spec_version: m.spec_version || 0, spec: null, specNote: '',
      pads: (m.pads && m.pads.length ? m.pads : [{}]).map((p) => Object.assign(blankPad(F.customer ? F.customer.rate_per_cbm : ''), { pad_type: p.pad_type || 'Back', length_mm: p.length_mm || '', width_mm: p.width_mm || '', thickness_mm: p.thickness_mm || '', distributor_mm: p.distributor_mm || '', quantity: p.quantity || '', rate_per_cbm: p.rate_per_cbm == null ? '' : String(p.rate_per_cbm) })) }));
    if (!F.models.length) F.models = [blankModel()];
    await loadSaved(); await Promise.all(F.models.filter((m) => m.model_name.trim()).map((m) => lookupModel(m, { keep: true })));
  } else F.models = [blankModel()];

  root.innerHTML = pageHead(editId ? 'Revise order ' + editId : draft ? 'New Sales Entry · draft ' + draft.draft_id : 'New Sales Entry', editId ? 'Saving creates revision ' + (existing.revision + 1) + ' with your reason, the time and every changed value.' : 'Punch a sales order. Saved specifications and the customer rate are filled in automatically.',
    '<button class="btn" id="of-cancel">' + icon('back') + 'Cancel</button>') +
    (editId && existing.status !== 'New' ? '<div class="banner warn" style="margin-bottom:12px">This order was already sent to production. A revision is flagged for the production team to acknowledge.</div>' : '') +
    (draft ? '<div class="banner" id="of-draftnote" style="margin-bottom:12px">Draft ' + esc(draft.draft_id) + ' · last saved ' + fmtTs(draft.updated_at) + '. A draft is not an order: it is not planned, reserves no stock and is not visible to other departments until you save the sales order.</div>' : '<div id="of-draftnote"></div>') +
    '<div class="banner crit" id="of-sum" hidden style="margin-bottom:12px"></div>' +
    '<ol class="stepper" id="of-steps" aria-label="Sales entry steps">' + [['Order Details', 'Order, customer and instructions', 'file'], ['Materials & Models', 'Cooler models, sizes and quantities', 'pack'], ['Review & Save', 'Check the summary and confirm', 'checkc']].map((x, i) => '<li><button type="button" data-go="' + (i + 1) + '"><span class="sn">' + (i + 1) + '</span><i class="sic">' + icon(x[2]) + '<em class="sdone">' + icon('check') + '</em></i><span class="stx"><b>' + x[0] + '</b><small>' + x[1] + '</small></span></button></li>').join('') + '</ol>' +
    '<div id="of-head" data-step="1">' +
      '<div class="panel of-sec">' + ofHead('list', 'Order Information') + '<div class="pb"><div class="grid of5">' +
        fld('Sales Order ID', 'order_id', editId || '', { ro: 1, ph: 'Assigned automatically' }) +
        fld('Order Type', 'entry_type', F.head.entry_type, { type: 'select', options: S.meta.enums.entryTypes, blank: false, req: 1 }) +
        fld('Order Source', 'order_source', F.head.order_source, { type: 'select', options: S.meta.enums.sources, req: 1, blank: 'Select Source' }) +
        fld('Priority', 'priority', F.head.priority, { type: 'select', options: S.meta.enums.priorities, blank: false, req: 1 }) +
        fld('Order Date', 'order_date', F.head.order_date, { type: 'date', req: 1 }) +
        fld('Customer PO / Reference', 'customer_po', F.head.customer_po, { max: 200, ph: 'Enter PO number' }) +
        fld('Committed Dispatch Date', 'committed_dispatch_date', F.head.committed_dispatch_date, { type: 'date', req: 1 }) +
        fld('Expected Delivery Date', 'expected_delivery_date', F.head.expected_delivery_date, { type: 'date' }) +
      '</div></div></div>' +
      '<div class="panel of-sec">' + ofHead('users', 'Customer Details', 'Rate, payment terms and addresses are fetched from the customer record. Changing them here affects this order only.') + '<div class="pb"><div class="of-cust2"><div class="of-custl">' +
        '<div class="grid one"><div class="f" data-field="customer_id"><label for="of-cq">Customer <span class="req">*</span></label><div class="combo has-ic">' + icon('search') + '<input id="of-cq" autocomplete="off" placeholder="Search by name, brand, city or ID" ' + (editId && existing.status !== 'New' ? 'disabled' : '') + '><span class="combo-chev" aria-hidden="true">' + icon('chev') + '</span><div class="combo-list" id="of-cl" hidden></div></div><div class="err"></div></div></div>' +
        '<div id="of-cust" style="margin:10px 0"></div>' +
        '<div class="grid of2">' + fld('Payment Terms', 'payment_terms', F.head.payment_terms, { max: 200, ph: 'e.g. 30 days from invoice' }) + fld('Delivery Address', 'delivery_address', F.head.delivery_address, { type: 'textarea', ph: 'Enter delivery address' }) + '</div></div>' +
        '<aside class="of-info" id="of-info" aria-live="polite"></aside></div></div></div>' +
      '<div class="panel of-sec">' + ofHead('clip', 'Instructions & Attachments') + '<div class="pb"><div class="grid of3">' +
        fld('Packing Instructions', 'packing_instructions', F.head.packing_instructions, { type: 'textarea', ph: 'Enter packing instructions' }) +
        fld('General Remarks', 'remarks', F.head.remarks, { type: 'textarea', ph: 'Enter remarks (if any)' }) +
        '<div class="f of-att"><label for="of-file">WhatsApp / PO Attachment</label><input type="file" id="of-file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" multiple' + (S.meta.attachments_enabled ? '' : ' disabled') + '><div class="hint">PDF, JPG or PNG (up to 5 MB each)</div><div class="files" id="of-files"></div>' + (S.meta.attachments_enabled ? '' : '<div class="hint">Attachments are not set up yet (an administrator must run Set up).</div>') + '</div>' +
      '</div></div></div></div>' +
    '<div id="of-step2" data-step="2" hidden><div id="of-models"></div><div class="row" style="margin-bottom:14px"><button class="btn" id="of-addm">' + icon('plus') + 'Add cooler model</button></div><datalist id="dl-models"></datalist></div>' +
    '<div id="of-review" data-step="3" hidden></div>' +
    '<div class="savebar" id="of-bar"><div class="tot"><i>' + icon('pack') + '</i><span class="tv"><b id="t-m">0</b><span>Models</span></span></div><div class="tot"><i>' + icon('layers') + '</i><span class="tv"><b id="t-q">0</b><span>Pieces</span></span></div><div class="tot"><i>' + icon('bars') + '</i><span class="tv"><b id="t-c">0.0000</b><span>CBM</span></span></div><div class="tot"><i>' + icon('rupee') + '</i><span class="tv"><b id="t-a">₹0.00</b><span>Order Value</span></span></div><div class="grow"></div>' +
      (editId ? '' : '<button class="btn" id="of-draft" title="Keep what you have entered so far, without checking it. Nothing is planned or reserved.">' + icon('save') + 'Save Draft</button>') +
      '<button class="btn" id="of-prev" hidden>' + icon('back') + 'Back</button><button class="btn primary" id="of-next">Next: <span id="of-nextl">Materials & Models</span> ' + icon('arrow') + '</button>' +
      '<button class="btn" id="of-save">' + icon('check') + (editId ? 'Save Revision' : 'Confirm Order') + '</button></div>';
  bindHeader(root); renderCustomerCard(root); renderModels(root); renderFiles(root); recalc(root);
  $('#of-cancel', root).onclick = () => { location.hash = editId ? '#order/' + editId : '#sales/orders'; };   // the unsaved-changes guard asks first if needed
  $('#of-addm', root).onclick = () => { F.models.push(blankModel()); renderModels(root); const ins = $$('.model [data-m="model_name"]', root); if (ins.length) ins[ins.length - 1].focus(); recalc(root); };
  $('#of-save', root).onclick = () => saveOrder(root);
  $$('#of-steps [data-go]', root).forEach((b) => b.onclick = () => ofStep(root, +b.dataset.go));
  $('#of-next', root).onclick = () => ofStep(root, Math.min(3, (F.step || 1) + 1)); $('#of-prev', root).onclick = () => ofStep(root, Math.max(1, (F.step || 1) - 1));
  ofStep(root, 1, true);
  const dr = $('#of-draft', root); if (dr) dr.onclick = () => saveDraft(root);
  $('#of-file', root).addEventListener('change', (e) => uploadFiles(root, e.target));
  if (existing || (draft && F.customer)) $('#of-cq', root).value = custLabel(F.customer);
  F.base = formSnapshot();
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
    [['payment_terms', 'payment_terms'], ['delivery_address', 'delivery_address']].forEach((x) => { const cur = F.head[x[0]]; if (!cur || (prev && cur === (prev[x[1]] || ''))) { F.head[x[0]] = c[x[1]] || ''; const el = $('[data-f="' + x[0] + '"]', root); if (el) el.value = F.head[x[0]]; } });   // never overwrite what was typed for this order
    renderCustomerCard(root); await loadSaved(); renderCustInfo(root); renderModels(root); recalc(root);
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
/** The small auto-fill panel beside the customer selector: explains what is loaded and, once chosen, shows what was. */
function renderCustInfo(root) {
  const box = $('#of-info', root); if (!box) return; const c = F.customer, h = F.head;
  box.innerHTML = '<span class="oi-ic">' + icon('users') + '</span><div class="oi-tx">' + (c ? '<b>Auto-filled from ' + esc(c.customer_name) + '</b><ul><li>Fixed rate: ₹ ' + inr(c.rate_per_cbm, 2) + ' per CBM</li><li>Payment terms: ' + (h.payment_terms ? esc(h.payment_terms) : '<span class="muted">none saved</span>') + '</li><li>Delivery address: ' + (h.delivery_address ? 'loaded' : '<span class="muted">none saved</span>') + '</li><li>Saved model specifications: ' + ((F.saved || []).length) + '</li></ul><small>Changes made on this order do not modify the customer record.</small>'
    : '<b>Select a customer to auto-fill</b><p>Customer rate, payment terms, address and saved model specifications will be loaded automatically.</p>') + '</div>';
}
function renderCustomerCard(root) {
  const c = F.customer, box = $('#of-cust', root);
  renderCustInfo(root);
  box.innerHTML = c ? '<div class="cust-card"><span><b>Customer</b>' + esc(c.customer_name) + '</span>' + (c.brand_name ? '<span><b>Brand</b>' + esc(c.brand_name) + '</span>' : '') + '<span><b>City</b>' + esc(c.city) + '</span>' + (c.contact_person ? '<span><b>Contact</b>' + esc(c.contact_person) + '</span>' : '') + '<span><b>Phone</b>' + esc(c.phone) + '</span>' + (c.gstin ? '<span><b>GSTIN</b><span class="mono">' + esc(c.gstin) + '</span></span>' : '') + (c.billing_address ? '<span><b>Billing address</b>' + esc(c.billing_address) + '</span>' : '') + (c.payment_terms ? '<span><b>Customer payment terms</b>' + esc(c.payment_terms) + '</span>' : '') + '<span><b>Fixed rate</b><b style="color:var(--text)" class="mono">₹' + inr(c.rate_per_cbm, 2) + ' / CBM</b></span></div>'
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
  ofStep(root, errs.some((e) => !/^models\[/.test(e.path)) ? 1 : 2, true);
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
      : await api('orders.create', { order: o, request_id: F.request_id, draft_id: F.draft ? F.draft.draft_id : '' });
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

/* ----- drafts (SAL-011) ----- */
async function saveDraft(root) {
  if (!F || F.saving) return false; const btn = $('#of-draft', root); if (btn) btn.disabled = true;
  try {
    const r = await api('drafts.save', { draft_id: F.draft ? F.draft.draft_id : '', expected_version: F.draft ? F.draft.version : 0, order: buildPayload(), attachments: F.attachments });
    F.draft = { draft_id: r.draft.draft_id, version: r.draft.version, updated_at: r.draft.updated_at }; F.base = formSnapshot();
    const n = $('#of-draftnote', root); if (n) { n.className = 'banner'; n.style.marginBottom = '12px'; n.innerHTML = 'Draft ' + esc(r.draft.draft_id) + ' · last saved ' + fmtTs(r.draft.updated_at) + '. A draft is not an order: it is not planned, reserves no stock and is not visible to other departments until you save the sales order.'; }
    toast('Draft ' + r.draft.draft_id + ' saved'); return true;
  } catch (e) { toast(e.code === 'VALIDATION' && e.details && e.details[0] ? e.details[0].message : e.message, 'err'); return false; }
  finally { if (btn) btn.disabled = false; }
}

/* ----- unsaved-changes protection (SAL-016) ----- */
function formSnapshot() { try { return JSON.stringify(buildPayload()); } catch (e) { return ''; } }
function formDirty() { return !!(F && !F.saving && F.base !== undefined && F.base !== formSnapshot()); }
let FG_LAST = location.hash || '', FG_SKIP = false;
/** Three choices, never a silent discard. Resolves 'save' | 'discard' | 'continue'. */
function leaveDialog() {
  return new Promise((resolve) => {
    let done = false; const edit = F && F.mode === 'edit';
    const m = openModal('<div class="dialog-h"><h2>You have unsaved changes</h2></div><div class="dialog-b"><p>' + (edit ? 'This revision has not been saved.' : 'This sales entry has not been saved.') + ' If you leave now, what you entered will be lost' + (edit ? '' : ' unless you keep it as a draft') + '.</p></div>' +
      '<div class="dialog-f"><button class="btn" id="lv-cont">Continue editing</button><span class="grow"></span><button class="btn danger" id="lv-disc">Discard changes</button><button class="btn primary" id="lv-save">' + (edit ? 'Save revision' : 'Save draft') + '</button></div>', { locked: true, onClose: () => { if (!done) resolve('continue'); } });
    const pick = (v) => () => { done = true; m.close(); resolve(v); };
    $('#lv-cont', m.el).onclick = pick('continue'); $('#lv-disc', m.el).onclick = pick('discard'); $('#lv-save', m.el).onclick = pick('save'); $('#lv-cont', m.el).focus();
  });
}
async function hashGuarded() {
  const target = location.hash;
  if (FG_SKIP) { FG_SKIP = false; return; }                               // our own move back to the form
  if (window.LEAVE_GUARD && window.LEAVE_GUARD.dirty()) {                 // another screen with its own unsaved work (Daily Packing Entry)
    FG_SKIP = true; location.hash = FG_LAST;
    if (!(await window.LEAVE_GUARD.ask())) return;
    window.LEAVE_GUARD = null; FG_LAST = target; location.hash = target; return;
  }
  if (formDirty()) {
    FG_SKIP = true; location.hash = FG_LAST;                              // the form never left the screen; put the address back first
    const c = await leaveDialog(); if (c === 'continue') return;
    const root = $('#page');
    if (c === 'save') {
      if (F.mode === 'edit') { await saveOrder(root); if (F === null || !formDirty()) return; return; }   // saving a revision navigates to the order itself; a refused save keeps the form open
      if (!(await saveDraft(root))) return;
    }
    F = null; FG_LAST = target; location.hash = target; return;
  }
  FG_LAST = target; route();
}
window.addEventListener('beforeunload', (e) => { if (formDirty()) { e.preventDefault(); e.returnValue = ''; } });


/* ----- three steps: Order Details → Materials & Models → Review & Save (SAL-006) ----- */
function ofStep(root, n, quiet) {
  F.step = n;
  $$('[data-step]', root).forEach((el) => { el.hidden = Number(el.dataset.step) !== n; });
  $$('#of-steps li', root).forEach((li, i) => { const b = $('button', li); b.classList.toggle('on', i + 1 === n); b.classList.toggle('done', i + 1 < n); if (i + 1 === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
  const prev = $('#of-prev', root), next = $('#of-next', root), sv = $('#of-save', root);
  prev.hidden = n === 1; next.hidden = n === 3; $('#of-nextl', root).textContent = n === 1 ? 'Materials & Models' : 'Review & Save';
  sv.classList.toggle('primary', n === 3);
  if (n === 3) renderReview(root);
  if (!quiet) window.scrollTo({ top: 0, behavior: 'smooth' });
}
function renderReview(root) {
  const o = buildPayload(), errs = VGS.validateOrder(o, { resins: S.meta.enums.resins.concat(F.models.map((m) => m.resin_type).filter(Boolean)) });
  if (!F.head.customer_id) errs.unshift({ path: 'customer_id', message: 'Select a customer.' });
  let tq = 0, tc = 0, ta = 0;
  const rows = F.models.map((m, i) => { let q = 0, c = 0, a = 0; m.pads.forEach((p) => { const k = padCalc(p); if (k) { q += num(p.quantity); c += k.cbm; if (k.amount != null) a += k.amount; } }); tq += q; tc += c; ta += a;
    return '<tr><td>' + (i + 1) + '</td><td><b>' + esc(m.model_name || '—') + '</b></td><td>' + esc(m.resin_type || '—') + '</td><td>' + esc(m.color || '—') + '</td><td class="num">' + m.pads.length + '</td><td class="num">' + inr(q, 0) + '</td><td class="num">' + cbm4(VGS.calc.fix(c)) + '</td><td class="num">' + inr(VGS.calc.fix(a), 2) + '</td></tr>'; }).join('');
  const h = F.head, kv = (l, v) => '<div><span>' + esc(l) + '</span>' + (v ? esc(v) : '<em class="muted">—</em>') + '</div>';
  const issues = errs.filter((e, i, a) => a.findIndex((x) => x.path + x.message === e.path + e.message) === i);
  $('#of-review', root).innerHTML =
    (issues.length ? '<div class="banner warn" style="margin-bottom:12px"><b>' + issues.length + ' thing' + (issues.length === 1 ? '' : 's') + ' to complete before this can be confirmed:</b><ul style="margin:4px 0 0 18px;padding:0">' + issues.slice(0, 6).map((e) => '<li>' + esc(e.message) + '</li>').join('') + (issues.length > 6 ? '<li>…and ' + (issues.length - 6) + ' more</li>' : '') + '</ul></div>' : '<div class="banner ok" style="margin-bottom:12px">Everything required is filled in. Check the summary, then confirm the order.</div>') +
    '<div class="of-sumcards">' + kpiCard({ icon: 'layers', label: 'Models', value: F.models.length }) + kpiCard({ icon: 'pack', label: 'Total pieces', value: inr(tq, 0) }) + kpiCard({ icon: 'factory', label: 'Total CBM', value: cbm4(VGS.calc.fix(tc)) }) + kpiCard({ icon: 'rupee', label: 'Total amount', value: '₹ ' + inr(VGS.calc.fix(ta), 2) }) + '</div>' +
    '<div class="panel of-sec"><div class="ph"><span class="ph-ic">' + icon('list') + '</span><h3>Order Information</h3><span class="grow"></span><button class="btn sm" data-go="1">' + icon('edit') + 'Edit</button></div><div class="pb"><div class="kv of-kv">' + kv('Customer', F.customer ? F.customer.customer_name + (F.customer.brand_name ? ' (' + F.customer.brand_name + ')' : '') : '') + kv('Order type', h.entry_type) + kv('Priority', h.priority) + kv('Order source', h.order_source) + kv('Order date', fmtDate(h.order_date)) + kv('Customer PO', h.customer_po) + kv('Committed dispatch', h.committed_dispatch_date ? fmtDate(h.committed_dispatch_date) : '') + kv('Expected delivery', h.expected_delivery_date ? fmtDate(h.expected_delivery_date) : '') + kv('Payment terms', h.payment_terms) + kv('Delivery address', h.delivery_address) + kv('Packing instructions', h.packing_instructions) + kv('Remarks', h.remarks) + kv('Attachments', F.attachments.length ? F.attachments.map((a) => a.name).join(', ') : '') + '</div></div></div>' +
    '<div class="panel of-sec"><div class="ph"><span class="ph-ic">' + icon('layers') + '</span><h3>Model-wise Breakdown</h3><span class="grow"></span><button class="btn sm" data-go="2">' + icon('edit') + 'Edit</button></div><div class="pb tight"><table class="t"><thead><tr><th>#</th><th>Model</th><th>Resin</th><th>Colour</th><th class="num">Pads</th><th class="num">Pieces</th><th class="num">CBM</th><th class="num">Amount ₹</th></tr></thead><tbody>' + rows + '</tbody><tfoot><tr><td colspan="5"><b>Total</b></td><td class="num"><b>' + inr(tq, 0) + '</b></td><td class="num"><b>' + cbm4(VGS.calc.fix(tc)) + '</b></td><td class="num"><b>' + inr(VGS.calc.fix(ta), 2) + '</b></td></tr></tfoot></table></div></div>';
  $$('#of-review [data-go]', root).forEach((b) => b.onclick = () => ofStep(root, +b.dataset.go));
}
