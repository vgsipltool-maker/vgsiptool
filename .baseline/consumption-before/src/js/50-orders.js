'use strict';
/* ---------- Order Status & Modifications: register, order detail, print ---------- */
const OR = { f: { customer: '', id: '', model: '', type: '', status: '', from: '', to: '' }, tbl: { sort: 'order_id', dir: 'desc' } };
const orderUrl = (id) => window.__PREVIEW ? id : (BOOT.base ? BOOT.base : location.origin + location.pathname) + '?order=' + encodeURIComponent(id);

async function pageOrders(root) {
  root.innerHTML = pageHead('Order Status & Modifications', 'Every sales order, its production status and revision trail.', can('orders.create') ? '<a class="btn primary" href="#sales/new">' + icon('plus') + 'New Sales Entry</a>' : '') +
    '<div class="toolbar">' +
      '<div class="f wide"><label for="or-c">Customer</label><input id="or-c" type="search" placeholder="Customer or brand" value="' + esc(OR.f.customer) + '"></div>' +
      '<div class="f"><label for="or-i">Order ID</label><input id="or-i" type="search" placeholder="VGS-SO-…" value="' + esc(OR.f.id) + '"></div>' +
      '<div class="f"><label for="or-m">Model</label><input id="or-m" type="search" value="' + esc(OR.f.model) + '"></div>' +
      '<div class="f"><label for="or-t">Entry type</label><select id="or-t"><option value="">All</option>' + S.meta.enums.entryTypes.map((x) => '<option' + (x === OR.f.type ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
      '<div class="f"><label for="or-s">Status</label><select id="or-s"><option value="">All</option>' + S.meta.enums.statuses.map((x) => '<option' + (x === OR.f.status ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
      '<div class="f"><label for="or-f">Date from</label><input id="or-f" type="date" value="' + esc(OR.f.from) + '"></div><div class="f"><label for="or-to">Date to</label><input id="or-to" type="date" value="' + esc(OR.f.to) + '"></div>' +
      '<button class="btn" id="or-x">Clear</button></div><div id="or-body" class="loading">Loading…</div>';
  let all;
  try { all = (await api('orders.list')).orders; } catch (e) { $('#or-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const draw = () => {
    const f = OR.f, body = $('#or-body', root);
    if (!all.length) { body.className = ''; body.innerHTML = '<div class="panel"><div class="empty"><b>No sales orders found</b>' + (can('orders.create') ? 'Orders appear here after they are saved from New Sales Entry.<br><br><a class="btn primary" href="#sales/new">' + icon('plus') + 'New Sales Entry</a>' : 'Orders appear here after sales saves them.') + '</div></div>'; return; }
    const list = all.filter((o) => (!f.customer || norm(o.customer_name).includes(norm(f.customer))) && (!f.id || norm(o.order_id).includes(norm(f.id))) && (!f.model || norm(o.model_names).includes(norm(f.model))) &&
      (!f.type || o.entry_type === f.type) && (!f.status || o.status === f.status) && (!f.from || o.order_date >= f.from) && (!f.to || o.order_date <= f.to));
    const cols = [
      { key: 'order_id', label: 'Order ID', cls: 'mono nowrap', html: (o) => '<a href="#order/' + esc(o.order_id) + '">' + esc(o.order_id) + '</a>' + (o.revision ? ' <span class="muted small">R' + o.revision + '</span>' : '') },
      { key: 'order_date', label: 'Date', cls: 'nowrap', get: (o) => o.order_date, html: (o) => fmtDate(o.order_date) }, { key: 'customer_name', label: 'Customer' }, { key: 'entry_type', label: 'Entry type' },
      { key: 'model_names', label: 'Models' }, { key: 'total_qty', label: 'Pieces', num: true, html: (o) => inr(o.total_qty, 0) }, { key: 'total_cbm', label: 'CBM', num: true, html: (o) => cbm4(o.total_cbm) },
      { key: 'total_amount', label: 'Value ₹', num: true, html: (o) => inr(o.total_amount, 2) }, { key: 'priority', label: 'Priority', html: (o) => prioPill(o.priority) },
      { key: 'status', label: 'Status', html: (o) => pill(o.status) + (o.revision_pending ? ' <span class="pill warn" title="A revision after handover is waiting for production to acknowledge it">Rev. pending</span>' : '') },
      { key: 'act', label: '', nosort: true, cls: 'act', html: (o) => '<a class="btn sm" href="#order/' + esc(o.order_id) + '">' + icon('eye') + 'View</a> ' + (can('orders.update') && VGS.perm.canRevise(S.user, o) ? '<a class="btn sm" href="#edit/' + esc(o.order_id) + '">' + icon('edit') + 'Edit</a>' : '') }
    ];
    const t = tableHtml(cols, list, { state: OR.tbl }); body.className = '';
    body.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>No sales orders found</b>No order matches these filters.</div></div>';
    bindTable(body, OR.tbl, draw);
  };
  draw();
  const wire = (id, k, ev) => { const el = $('#' + id, root); el.addEventListener(ev || 'input', debounce((e) => { OR.f[k] = e.target.value; OR.tbl.page = 1; draw(); }, 150)); };
  wire('or-c', 'customer'); wire('or-i', 'id'); wire('or-m', 'model'); wire('or-t', 'type', 'change'); wire('or-s', 'status', 'change'); wire('or-f', 'from', 'change'); wire('or-to', 'to', 'change');
  $('#or-x', root).onclick = () => { OR.f = { customer: '', id: '', model: '', type: '', status: '', from: '', to: '' }; OR.tbl.page = 1; pageOrders(root); };
}

/* ----- order detail ----- */
const kvi = (label, v) => '<div><span>' + esc(label) + '</span>' + (v === '' || v == null ? '<span style="text-transform:none;letter-spacing:0;font-size:13.5px;color:var(--muted)">—</span>' : '<div>' + v + '</div>') + '</div>';
function modelTable(m, o, custRate) {
  return '<div class="tbl-wrap"><table class="t"><thead><tr><th>#</th><th>Pad</th><th class="num">Length</th><th class="num">Width</th><th class="num">Thickness</th><th class="num">Distributor</th><th class="num">Qty</th><th class="num">Rate ₹/CBM</th><th class="num">CBM</th><th class="num">Amount ₹</th></tr></thead><tbody>' +
    m.pads.map((p, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(p.pad_type) + '</td><td class="num">' + p.length_mm + '</td><td class="num">' + p.width_mm + '</td><td class="num">' + p.thickness_mm + '</td><td class="num">' + p.distributor_mm + '</td><td class="num">' + inr(p.quantity, 0) + '</td>' +
      '<td class="num">' + inr(p.rate_per_cbm, 2) + (custRate != null && Number(p.rate_per_cbm) !== Number(custRate) ? ' <span class="pill warn" title="Differs from the customer\'s fixed rate at the time of the order (₹' + inr(custRate, 2) + ')">≠ fixed</span>' : '') + '</td><td class="num">' + cbm4(p.cbm) + '</td><td class="num">' + inr(p.amount, 2) + '</td></tr>').join('') +
    '</tbody><tfoot><tr><td colspan="6">Model total</td><td class="num">' + inr(m.total_qty, 0) + '</td><td></td><td class="num">' + cbm4(m.total_cbm) + '</td><td class="num">' + inr(m.total_amount, 2) + '</td></tr></tfoot></table></div>';
}
const changeLine = (c) => '<div class="chg">' + esc(c.key || '') + (c.field && c.field !== '*' ? ' · ' + esc(String(c.field).replace(/_/g, ' ')) : '') + ': ' + (c.field === '*' ? '<b>' + esc(c.to) + '</b>' : '<del>' + esc(c.from === '' ? '(empty)' : c.from) + '</del> → <ins>' + esc(c.to === '' ? '(empty)' : c.to) + '</ins>') + '</div>';

async function pageOrderDetail(root, id) {
  root.innerHTML = '<div class="loading">Loading…</div>';
  let r; try { r = await api('orders.get', { order_id: id }); } catch (e) { root.innerHTML = pageHead('Sales order', '') + '<div class="banner crit">' + esc(e.message) + '</div><p><a href="#sales/orders">Back to orders</a></p>'; return; }
  const o = r.order, c = o.customer || {}, rate = c.rate_per_cbm;
  const acts = '<a class="btn" href="#sales/orders">' + icon('back') + 'All orders</a><a class="btn" href="#print/' + esc(o.order_id) + '">' + icon('print') + 'Print</a>' +
    (o.can.revise && can('orders.update') ? '<a class="btn" href="#edit/' + esc(o.order_id) + '">' + icon('edit') + 'Revise</a>' : '') +
    (o.can.send && can('orders.sendToProduction') ? '<button class="btn primary" id="od-send">' + icon('send') + 'Send to Production</button>' : '') +
    (o.can.cancel && can('orders.cancel') ? '<button class="btn danger" id="od-cancel">Cancel order</button>' : '');
  root.innerHTML = pageHead(o.order_id, pill(o.status) + ' ' + prioPill(o.priority) + ' <span class="muted">Revision ' + o.revision + '</span> · ' + esc(o.entry_type) + ' · ' + esc(o.customer_name), acts) +
    (o.revision_pending ? '<div class="banner warn" style="margin-bottom:12px"><b>Revision ' + o.revision + ' is waiting for production to acknowledge it.</b> The production team has not yet confirmed the changes made after handover.</div>' : '') +
    (o.status === 'Sent to Production' ? '<div class="banner" style="margin-bottom:12px">Handed over to production by ' + esc(o.handed_over_by) + ' on ' + fmtTs(o.handed_over_at) + '. Production planning has not started; this status changes only when the production side records it.</div>' : '') +
    (o.status === 'Cancelled' ? '<div class="banner crit" style="margin-bottom:12px"><b>Cancelled.</b> ' + esc(o.cancel_reason) + '</div>' : '') +
    '<div class="panel"><div class="ph"><h3>Order details</h3></div><div class="pb"><div class="kv">' +
      kvi('Order date', fmtDate(o.order_date)) + kvi('Customer PO', esc(o.customer_po)) + kvi('Order source', esc(o.order_source)) + kvi('Committed dispatch', fmtDate(o.committed_dispatch_date)) + kvi('Expected delivery', o.expected_delivery_date ? fmtDate(o.expected_delivery_date) : '') +
      kvi('Payment terms', esc(o.payment_terms)) + kvi('Delivery address', esc(o.delivery_address)) + kvi('Packing instructions', esc(o.packing_instructions)) + kvi('Remarks', esc(o.remarks)) +
      kvi('Created', esc(o.created_by) + ', ' + fmtTs(o.created_at)) + kvi('Last updated', esc(o.updated_by) + ', ' + fmtTs(o.updated_at)) + '</div></div></div>' +
    '<div class="panel"><div class="ph"><h3>Customer (as at the order)</h3></div><div class="pb"><div class="kv">' + kvi('Customer', esc(c.customer_name) + ' <span class="muted mono">' + esc(c.customer_id) + '</span>') + kvi('Brand', esc(c.brand_name)) + kvi('City', esc(c.city)) + kvi('Contact', esc(c.contact_person)) +
      kvi('Phone', esc(c.phone)) + kvi('GSTIN', c.gstin ? '<span class="mono">' + esc(c.gstin) + '</span>' : '') + kvi('Email', esc(c.email)) + kvi('Fixed rate', rate != null ? '₹' + inr(rate, 2) + ' / CBM' : '') + '</div></div></div>' +
    o.models.map((m, i) => '<div class="panel"><div class="ph"><h3>Model ' + (i + 1) + ' · ' + esc(m.model_name) + '</h3><span class="muted">' + esc(m.resin_type) + (m.color ? ' · ' + esc(m.color) : '') + '</span><span class="grow"></span>' + specBadge(m) +
      (m.spec_state === 'differs' && o.can.updateSpecs && m.spec_status === 'Active' && can('specs.update') ? '<button class="btn sm" data-upd="' + i + '">Update saved specification from this order</button>' : '') + '</div><div class="pb">' + modelTable(m, o, rate) + '</div></div>').join('') +
    '<div class="panel"><div class="ph"><h3>Totals</h3></div><div class="pb"><div class="kv">' + kvi('Models', o.model_count) + kvi('Pieces', inr(o.total_qty, 0)) + kvi('Total CBM', cbm4(o.total_cbm)) + kvi('Total value', '<b>' + rupee(o.total_amount) + '</b>') + '</div></div></div>' +
    '<div class="panel"><div class="ph"><h3>Attachments</h3></div><div class="pb">' + (o.attachments.length ? '<div class="files">' + o.attachments.map((a) => '<button class="chip" data-att="' + esc(a.attachment_id) + '">' + icon('clip').replace('<svg', '<svg width="13" height="13"') + esc(a.name) + ' <span class="muted">' + kb(a.size) + '</span></button>').join('') + '</div>' : '<span class="muted">No attachments.</span>') + '</div></div>' +
    '<div class="panel"><div class="ph"><h3>Order QR code</h3></div><div class="pb"><div class="qrbox"><div id="od-qr"></div><div class="small muted">Scanning opens this order on the web app address, after sign-in.<br><span class="mono">' + esc(orderUrl(o.order_id)) + '</span></div></div></div></div>' +
    '<div class="panel"><div class="ph"><h3>Status history</h3></div><div class="pb"><ul class="timeline">' + r.status_history.map((e) => '<li><span class="ts">' + fmtTs(e.timestamp) + '</span><span><b>' + esc(e.event.replace(/_/g, ' ').toLowerCase()) + '</b>' + (e.from_status || e.to_status ? ' · ' + esc(e.from_status ? e.from_status + ' → ' : '') + esc(e.to_status) : '') + ' <span class="muted">by ' + esc(e.user_name) + (e.role ? ' (' + esc(e.role) + ')' : '') + ', rev ' + e.revision + '</span>' + (e.note ? '<div class="small">' + esc(e.note) + '</div>' : '') + '</span></li>').join('') + '</ul></div></div>' +
    '<div class="panel"><div class="ph"><h3>Revision history</h3></div><div class="pb">' + (r.revisions.length ? r.revisions.slice().reverse().map((v) => '<details class="rev"><summary>Revision ' + v.revision_no + ' · ' + fmtTs(v.timestamp) + ' · ' + esc(v.user_name) + (v.post_handover ? ' <span class="pill warn">after handover</span>' : '') + ' — ' + esc(v.reason) + '</summary>' + v.changes.map(changeLine).join('') + '<div class="row" style="margin:6px 0 0 16px"><button class="btn sm" data-rv="' + (v.revision_no - 1) + '">View order before this revision</button></div></details>').join('') : '<span class="muted">Not revised since it was saved (revision 0).</span>') + '</div></div>';
  try { $('#od-qr', root).innerHTML = QR.svg(orderUrl(o.order_id), { scale: 4, margin: 1 }); } catch (e) { $('#od-qr', root).textContent = 'QR unavailable'; }
  const send = $('#od-send', root);
  if (send) send.onclick = async () => { if (!(await confirmDialog('Send to Production', '<p>Hand <b>' + esc(o.order_id) + '</b> over to the production team? This records the handover. It does not mean production has accepted or started it.</p><p class="small muted">After handover, changes need a reason and are flagged for production.</p>', 'Send to Production'))) return; const x = await tryApi('orders.sendToProduction', { order_id: o.order_id, expected_version: o.version }); if (x) { toast('Handed over to production'); pageOrderDetail(root, id); } };
  const cx = $('#od-cancel', root);
  if (cx) cx.onclick = async () => { const why = await askReason('Cancel order', '<p>Cancel <b>' + esc(o.order_id) + '</b>? A cancelled order cannot be reopened or revised.</p>', 'Cancel order', true); if (!why) return; const x = await tryApi('orders.cancel', { order_id: o.order_id, expected_version: o.version, reason: why }); if (x) { toast('Order cancelled'); pageOrderDetail(root, id); } };
  $$('[data-att]', root).forEach((b) => b.onclick = () => downloadAttachment(b.dataset.att));
  $$('[data-rv]', root).forEach((b) => b.onclick = async () => { const v = await tryApi('orders.revision', { order_id: o.order_id, revision: Number(b.dataset.rv) }); if (v) showRevision(v, rate); });
  $$('[data-upd]', root).forEach((b) => b.onclick = () => updateSpecFromOrder(root, o, o.models[+b.dataset.upd], id));
}
const specBadge = (m) => m.spec_state === 'matches' ? '<span class="pill ok" title="Same as the saved specification">Saved spec v' + m.spec_version + (m.spec_current_version > m.spec_version ? ' (now v' + m.spec_current_version + ')' : '') + '</span>'
  : m.spec_state === 'differs' ? '<span class="pill warn" title="' + esc((m.spec_diffs || []).map((d) => d.field + ': ' + d.from + ' → ' + d.to).join('; ')) + '">Differs from saved spec v' + m.spec_current_version + '</span>' : '';
async function updateSpecFromOrder(root, o, m, id) {
  const content = { resin_type: m.resin_type, color: m.color || '', pads: m.pads.map((p) => ({ pad_type: p.pad_type, length_mm: p.length_mm, width_mm: p.width_mm, thickness_mm: p.thickness_mm, distributor_mm: p.distributor_mm })) };
  const reason = await askReason('Update Saved Model Specifications', '<p>Make this order\'s specification of <b>' + esc(m.model_name) + '</b> the new saved version <b>' + (m.spec_current_version + 1) + '</b> for <b>' + esc(o.customer_name) + '</b>? It applies to future orders only; earlier orders and earlier versions are kept.</p><ul class="small">' + (m.spec_diffs || []).map((d) => '<li>' + esc(d.field) + ': ' + esc(d.from) + ' → ' + esc(d.to) + '</li>').join('') + '</ul>', 'Update saved specification');
  if (!reason) return;
  const r = await tryApi('specs.update', { spec_id: m.spec_id, expected_version: m.spec_current_version, content, reason, confirm: true, source_order_id: o.order_id });
  if (r) { toast('Saved specification is now version ' + r.spec.version); pageOrderDetail(root, id); }
}
function showRevision(v, rate) {
  openModal('<div class="dialog-h"><h2>Order as it was at revision ' + v.revision + '</h2></div><div class="dialog-b stack"><div class="small muted">Read-only snapshot. Priority ' + esc(v.header.priority) + ' · dispatch ' + fmtDate(v.header.committed_dispatch_date) + ' · pieces ' + inr(v.header.total_qty, 0) + ' · CBM ' + cbm4(v.header.total_cbm) + ' · ₹' + inr(v.header.total_amount, 2) + '</div>' +
    v.models.map((m, i) => '<div><b>Model ' + (i + 1) + ' · ' + esc(m.model_name) + '</b> <span class="muted">' + esc(m.resin_type) + (m.color ? ' · ' + esc(m.color) : '') + '</span>' + modelTable(m, null, rate) + '</div>').join('') + '</div><div class="dialog-f"><button class="btn" data-close>Close</button></div>', { wide: true });
}
async function downloadAttachment(id) {
  if (window.__PREVIEW) { toast('File download is switched off in the preview. It works in the deployed app.', 'err'); return; }
  const r = await tryApi('attachments.download', { attachment_id: id }); if (!r) return;
  const bin = atob(r.base64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([u8], { type: r.mime })), a = document.createElement('a'); a.href = url; a.download = r.name; a.target = '_blank'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* ----- printable sales order ----- */
async function pagePrint(root, id) {
  root.innerHTML = '<div class="loading">Preparing the sales order…</div>';
  let r; try { r = await api('orders.get', { order_id: id }); } catch (e) { root.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const o = r.order, c = o.customer || {}, st = S.meta.settings, co = st.company_legal_name || st.company_name || 'VGSIPL';
  let qr = ''; try { qr = QR.svg(orderUrl(o.order_id), { scale: 4, margin: 1 }); } catch (e) { qr = ''; }
  const doc = '<div class="ph-top"><div class="co"><b>VGS<i>IPL</i></b><div>' + esc(co) + '</div><div>' + esc(st.company_address) + '</div><div>' + (st.company_gstin ? 'GSTIN ' + esc(st.company_gstin) + ' · ' : '') + esc(st.company_phone) + (st.company_email ? ' · ' + esc(st.company_email) : '') + '</div></div>' +
    '<div class="so"><div style="font-size:10px;text-transform:uppercase;letter-spacing:.1em">Sales Order</div><div class="id">' + esc(o.order_id) + '</div><div>Revision ' + o.revision + ' · ' + esc(o.status) + '</div><div>Date ' + fmtDate(o.order_date) + '</div></div><div class="qr">' + qr + '</div></div>' +
    '<div class="two"><div class="box"><h4>Customer</h4><b>' + esc(c.customer_name) + '</b>' + (c.brand_name ? ' (' + esc(c.brand_name) + ')' : '') + '<br>' + esc(c.city) + (c.contact_person ? '<br>Contact: ' + esc(c.contact_person) : '') + '<br>Phone: ' + esc(c.phone) + (c.gstin ? '<br>GSTIN: ' + esc(c.gstin) : '') + '</div>' +
    '<div class="box"><h4>Order</h4>Entry type: <b>' + esc(o.entry_type) + '</b> · Priority: <b>' + esc(o.priority) + '</b><br>Customer PO: ' + esc(o.customer_po || '—') + ' · Source: ' + esc(o.order_source) + '<br>Committed dispatch: <b>' + fmtDate(o.committed_dispatch_date) + '</b>' + (o.expected_delivery_date ? '<br>Expected delivery: ' + fmtDate(o.expected_delivery_date) : '') + '<br>Payment terms: ' + esc(o.payment_terms || '—') + '</div></div>' +
    '<div class="two"><div class="box"><h4>Delivery address</h4>' + (esc(o.delivery_address) || '—').replace(/\n/g, '<br>') + '</div><div class="box"><h4>Packing instructions</h4>' + (esc(o.packing_instructions) || '—').replace(/\n/g, '<br>') + '</div></div>' +
    o.models.map((m, i) => '<table><thead><tr><th colspan="9">Model ' + (i + 1) + ': ' + esc(m.model_name) + ' — ' + esc(m.resin_type) + (m.color ? ', ' + esc(m.color) : '') + '</th></tr><tr><th>Pad</th><th class="num">L</th><th class="num">W</th><th class="num">T</th><th class="num">Dist.</th><th class="num">Qty</th><th class="num">Rate ₹/CBM</th><th class="num">CBM</th><th class="num">Amount ₹</th></tr></thead><tbody>' +
      m.pads.map((p) => '<tr><td>' + esc(p.pad_type) + '</td><td class="num">' + p.length_mm + '</td><td class="num">' + p.width_mm + '</td><td class="num">' + p.thickness_mm + '</td><td class="num">' + p.distributor_mm + '</td><td class="num">' + inr(p.quantity, 0) + '</td><td class="num">' + inr(p.rate_per_cbm, 2) + '</td><td class="num">' + cbm4(p.cbm) + '</td><td class="num">' + inr(p.amount, 2) + '</td></tr>').join('') +
      '<tr><th colspan="5">Model total</th><th class="num">' + inr(m.total_qty, 0) + '</th><th></th><th class="num">' + cbm4(m.total_cbm) + '</th><th class="num">' + inr(m.total_amount, 2) + '</th></tr></tbody></table>').join('') +
    '<table><tr><th>Models ' + o.model_count + '</th><th class="num">Total pieces ' + inr(o.total_qty, 0) + '</th><th class="num">Total CBM ' + cbm4(o.total_cbm) + '</th><th class="num">Total value ₹' + inr(o.total_amount, 2) + '</th></tr></table>' +
    (o.remarks ? '<div class="box"><h4>Remarks</h4>' + esc(o.remarks).replace(/\n/g, '<br>') + '</div>' : '') +
    '<div class="sign"><div>Prepared by ' + esc(o.created_by) + '</div><div>Checked by</div><div>Approved by</div></div>' +
    '<div class="foot"><span>Printed ' + new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' by ' + esc(S.user.name) + ' · Scan the QR code to open this order online</span><span>' + esc(o.order_id) + ' · Rev ' + o.revision + '</span></div>';
  root.innerHTML = '<div class="printbar"><a class="btn" href="#order/' + esc(o.order_id) + '">' + icon('back') + 'Back to order</a><button class="btn primary" id="pr-go">' + icon('print') + 'Print</button><span class="small" style="opacity:.8">A4 portrait · the QR code works only for signed-in staff</span></div><div class="printdoc" id="pr-doc">' + doc + '</div>';
  $('#pr-go', root).onclick = () => { if (window.__PREVIEW) toast('Printing is switched off in the preview. This is the A4 layout the deployed app prints.', 'err'); else window.print(); };
}
