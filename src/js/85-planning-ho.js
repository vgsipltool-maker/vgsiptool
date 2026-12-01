'use strict';
/* ---------- Planning & Schedule, part 4: Quick Handover / Receive Material ----------
   A handover is a PROVISIONAL record of material that moved between departments on the floor before the formal report exists (Resin to Cutting, Cutting to Packing, Packing to Dispatch, or finished-goods stock to Packing or Dispatch).
   It never changes finished-goods stock. The formal Resin, Cutting, Packing and Dispatch reports are compared with it later: any difference is shown for review and nothing is overwritten.
   Physical Material Status (what the floor says) and Formal Report Status (what the department report says) are always shown separately. */
const PLN_HO_PAIRS = [['Resin', 'Cutting'], ['Cutting', 'Packing'], ['Packing', 'Dispatch'], ['Finished Goods', 'Packing'], ['Finished Goods', 'Dispatch']];
const plnHoPill = (s) => '<span class="pill ' + ({ 'Issued, not yet received': 'warn', 'Partially received': 'warn', Received: 'ok', Cancelled: 's-cancel', Reported: 'ok', Discrepancy: 'bad' }[s] || '') + '">' + esc(s) + '</span>';
const plnHoQty = (n, u) => (u === 'CBM' ? w2(n) : pkInt(n)) + ' ' + u;
let plnHoSeq = 0;
async function plnHoPanel(host, o) {
  if (!host) return; const mine = ++plnHoSeq, dp = o.dept(), S = PLW; let r;
  try { r = await api('plan.ho.list', S.hoAll ? {} : { dept: dp === 'Resin' ? 'Resin' : dp }); } catch (e) { if (mine === plnHoSeq && host.isConnected) host.innerHTML = '<div class="banner crit">' + esc(plnErr(e)) + '</div>'; return; }
  if (mine !== plnHoSeq || !host.isConnected) return; const edit = can('plan.ho.save');
  const disc = r.discrepancies.filter((x) => S.hoAll || x.from_dept === dp || x.to_dept === dp);
  host.innerHTML = '<section class="panel pln-ho"><div class="ph"><h3>Quick Handover / Receive Material</h3><span class="muted small">Provisional floor record, separate from the formal reports. It never changes finished-goods stock.</span><span class="grow"></span><label class="pln-chk"><input type="checkbox" id="ho-all"' + (S.hoAll ? ' checked' : '') + '> All departments</label>' + (edit ? '<button class="btn sm primary" id="ho-new">+ New Handover</button>' : '') + '</div><div class="pb">' +
    (disc.length ? '<div class="banner warn"><b>Handed over and reported do not agree.</b> Review with the departments; nothing has been changed. ' + disc.map((x) => esc(x.from_dept + ' → ' + x.to_dept + ' · ' + (x.order_id || x.stock_ref || 'stock') + ': handed over ' + plnHoQty(x.handed_over, x.unit) + ', reported ' + plnHoQty(x.reported, x.unit) + ' (difference ' + plnHoQty(x.difference, x.unit) + ')')).join('; ') + '.</div>' : '') +
    (r.rows.length ? '<div class="tbl-wrap"><table class="t pln-t pln-hot"><thead><tr><th>Handover</th><th>Date and time</th><th>From → To</th><th>Sales Order / stock</th><th>Material and exact specification</th><th class="num">Issued</th><th class="num">Received</th><th>Issued by</th><th>Received by</th><th>Physical Material Status</th><th>Formal Report Status</th><th></th></tr></thead><tbody>' + r.rows.map((h) => '<tr' + (h.status === 'Cancelled' ? ' class="pln-cancelled"' : '') + ' data-hid="' + esc(h.handover_id) + '"><td class="mono small">' + esc(h.handover_id) + '</td><td>' + esc(fmtTs(h.handover_at)) + '</td><td>' + esc(h.from_dept + ' → ' + h.to_dept) + '</td><td>' + (h.order_id ? '<span class="mono small">' + esc(h.order_id) + '</span><div class="small muted">' + esc(h.customer_name) + '</div>' : esc(h.stock_ref || 'Stock')) + '</td><td class="small">' + esc(h.spec_text) + (h.material_ref ? '<div class="muted">Ref: ' + esc(h.material_ref) + '</div>' : '') + (h.remarks ? '<div class="muted">' + esc(h.remarks) + '</div>' : '') + '</td><td class="num">' + plnHoQty(h.qty, h.unit) + '</td><td class="num">' + (h.status === 'Cancelled' ? '—' : plnHoQty(h.received_qty, h.unit)) + '</td><td>' + esc(h.issued_by) + '</td><td>' + esc(h.received_by || '—') + (h.receipt_note ? '<div class="small muted">' + esc(h.receipt_note) + '</div>' : '') + '</td>' +
      '<td>' + plnHoPill(h.physical_status) + '</td><td>' + plnHoPill(h.formal_status) + (h.formal_qty !== null && h.formal_status !== 'Cancelled' ? '<div class="small muted">' + (h.formal_status === 'Discrepancy' ? 'reported ' + plnHoQty(h.formal_qty, h.unit) + ' · diff ' + plnHoQty(h.discrepancy_qty, h.unit) : 'reported ' + plnHoQty(h.formal_qty, h.unit)) + '</div>' : '') + '</td>' +
      '<td class="pln-act">' + (edit && h.status !== 'Cancelled' && h.status !== 'Received' ? '<button class="btn sm" data-ho-recv="' + esc(h.handover_id) + '">Receive</button>' : '') + (edit && h.status !== 'Cancelled' && h.received_qty <= 0 ? '<button class="btn sm danger" data-ho-cancel="' + esc(h.handover_id) + '">Cancel</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' +
      '<div class="small muted pb">Confirmed quantity counts the larger of the formal report and the received handover, never both added together, so a late report cannot double-count the material.</div>' : '<div class="empty"><b>No handovers recorded' + (S.hoAll ? '' : ' for ' + esc(PLD[dp].label)) + '</b>Use New Handover when material moves before the department report is filed.</div>') + '</div></section>';
  const by = {}; r.rows.forEach((h) => { by[h.handover_id] = h; });
  $('#ho-all', host).onchange = (e) => { S.hoAll = e.target.checked; plnHoPanel(host, o); };
  const nb = $('#ho-new', host); if (nb) nb.onclick = () => plnHoForm({ dept: dp, today: S.d && S.d.today }, () => plnHoPanel(host, o));
  $$('[data-ho-recv]', host).forEach((b) => { b.onclick = () => plnHoReceive(by[b.dataset.hoRecv], () => plnHoPanel(host, o)); });
  $$('[data-ho-cancel]', host).forEach((b) => { b.onclick = async () => { const h = by[b.dataset.hoCancel], why = await askReason('Cancel handover ' + h.handover_id, '<p class="small">' + esc(h.from_dept + ' → ' + h.to_dept) + ' · ' + esc(plnHoQty(h.qty, h.unit)) + ' of ' + esc(h.spec_text) + '. Only a handover nothing has been received against can be cancelled.</p>', 'Cancel handover', true); if (!why) return; try { await api('plan.ho.cancel', { handover_id: h.handover_id, reason: why, expected_version: h.version }); toast('Handover cancelled.'); } catch (e) { toast(plnErr(e), 'err'); } plnHoPanel(host, o); }; });
}

function plnHoReceive(h, done) {
  const left = Math.round((h.qty - h.received_qty) * 1e6) / 1e6;
  const m = openModal('<div class="dialog-h"><h2>Receive material</h2><div class="small muted"><span class="mono">' + esc(h.handover_id) + '</span> · ' + esc(h.from_dept + ' → ' + h.to_dept) + '</div></div><div class="dialog-b stack"><div class="banner crit" id="hr-sum" hidden></div>' +
    '<div class="small">' + esc(h.spec_text) + (h.order_id ? ' · ' + esc(h.order_id) : '') + '<br>Issued <b>' + plnHoQty(h.qty, h.unit) + '</b> by ' + esc(h.issued_by) + ' · already received <b>' + plnHoQty(h.received_qty, h.unit) + '</b> · still to receive <b>' + plnHoQty(left, h.unit) + '</b>.</div>' +
    '<div class="pln-g2">' + fld('Quantity received now', 'received_qty', left, { type: 'number', req: true, inputmode: 'decimal', attrs: 'min="0" step="' + (h.unit === 'CBM' ? '0.001' : '1') + '" max="' + left + '"', hint: 'Receive part now and the rest later if the material arrives in parts.' }) + fld('Received by', 'received_by', '', { req: true, max: 80 }) + '</div>' + fld('Note (damage, shortage, remarks)', 'receipt_note', '', { type: 'textarea', rows: 2, max: 300 }) + '</div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="hr-ok">Confirm receipt</button></div>');
  $('#hr-ok', m.el).onclick = async () => {
    try { await api('plan.ho.receive', { handover_id: h.handover_id, received_qty: val(m.el, 'received_qty'), received_by: val(m.el, 'received_by'), receipt_note: val(m.el, 'receipt_note'), expected_version: h.version }); m.close(); toast('Receipt recorded.'); if (done) done(); }
    catch (e) { const loose = showErrors(m.el, e.details, e.message), s = $('#hr-sum', m.el); s.hidden = !(loose.length || !e.details); s.textContent = loose.join(' ') || (e.details ? '' : e.message); if (e.code === 'CONFLICT' && done) done(); }
  };
}

/** Record a new handover. pre = {dept (the screen's department, used to pre-pick the movement), today}. */
async function plnHoForm(pre, done) {
  let ords = [], srcCache = {};
  try { ords = (await api('plan.orders', {})).rows.filter((r) => r.planning_status !== 'Cancelled'); } catch (e) { toast(plnErr(e), 'err'); return; }
  const dflt = { Resin: ['Resin', 'Cutting'], Cutting: ['Cutting', 'Packing'], Packing: ['Packing', 'Dispatch'], Dispatch: ['Packing', 'Dispatch'] }[pre.dept] || PLN_HO_PAIRS[0], now = new Date(), hh = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const m = openModal('<div class="dialog-h"><h2>Quick Handover</h2><div class="small muted">Record material that has moved between departments. This is a provisional floor record; the formal report is filed separately and compared with it later.</div></div><div class="dialog-b stack"><div class="banner crit" id="ho-sum" role="alert" hidden></div>' +
    '<div class="pln-g3">' + fld('Source department', 'from_dept', dflt[0], { type: 'select', blank: false, options: Array.from(new Set(PLN_HO_PAIRS.map((p) => p[0]))) }) + fld('Receiving department', 'to_dept', dflt[1], { type: 'select', blank: false, options: [] }) + fld('Handover date and time', 'handover_at', (pre.today || new Date().toISOString().slice(0, 10)) + 'T' + hh, { type: 'datetime-local', req: true }) + '</div>' +
    '<div class="pln-g2"><div class="f" data-field="order_id"><label for="ho-so">Sales Order</label><select id="ho-so" data-f="order_id"><option value="">Stock / no Sales Order</option>' + ords.map((x) => '<option value="' + esc(x.order_id) + '">' + esc(x.order_id + ' · ' + x.customer_name) + '</option>').join('') + '</select><div class="err"></div></div>' + fld('Stock reference (when no Sales Order)', 'stock_ref', '', { max: 80, ph: 'For example: General stock, 1000×1000×100' }) + '</div>' +
    '<div class="f" data-field="source_alloc_id"><label for="ho-src">Planned allocation it belongs to (optional)</label><select id="ho-src" data-f="source_alloc_id"><option value="">None</option></select><div class="err"></div><div class="hint">Linking it lets the receiving department\'s plan show this material as physically received.</div></div>' +
    fld('Material / block reference', 'material_ref', '', { max: 120, ph: 'Block number, batch or carton reference' }) + fld('Exact specification', 'spec_text', '', { req: true, max: 200, ph: 'Type, dimensions, resin type, flute, model' }) +
    '<div class="pln-g3">' + fld('Quantity handed over', 'qty', '', { type: 'number', req: true, inputmode: 'decimal', attrs: 'min="0" step="any"' }) + fld('Unit', 'unit', 'CBM', { type: 'select', blank: false, options: ['CBM', 'pcs', 'blocks', 'cartons'] }) + fld('Issued by', 'issued_by', '', { req: true, max: 80 }) + '</div>' + fld('Remarks', 'remarks', '', { type: 'textarea', rows: 2, max: 300 }) + '</div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ho-ok">Record handover</button></div>', { wide: true, locked: true });
  const from = $('[data-f="from_dept"]', m.el), to = $('[data-f="to_dept"]', m.el), so = $('#ho-so', m.el), src = $('#ho-src', m.el), unit = $('[data-f="unit"]', m.el);
  const fillTo = (keep) => { const opts = PLN_HO_PAIRS.filter((p) => p[0] === from.value).map((p) => p[1]); to.innerHTML = opts.map((x) => '<option' + (x === keep ? ' selected' : '') + '>' + x + '</option>').join(''); };
  const loadSrc = async () => {
    const d = to.value; src.innerHTML = '<option value="">None</option>'; if (['Cutting', 'Packing', 'Dispatch'].indexOf(d) < 0) return;
    const k = d + '|' + so.value; if (!srcCache[k]) { try { srcCache[k] = (await api('plan.sources', { dept: d, order_id: so.value })).sources; } catch (e) { srcCache[k] = []; } }
    const list = srcCache[k].filter((x) => (d === 'Cutting' ? from.value === 'Resin' : d === 'Packing' ? (from.value === 'Cutting' ? x.source_type === 'Cutting output' : x.source_type === 'Unpacked FG') : (from.value === 'Packing' ? x.source_type === 'Packing output' : x.source_type === 'Packed FG')));
    src.innerHTML = '<option value="">None</option>' + list.map((x) => '<option value="' + esc(x.source_ref) + '">' + esc(x.label) + '</option>').join(''); src._list = list;
  };
  from.onchange = () => { fillTo(); unit.value = from.value === 'Resin' ? 'CBM' : 'pcs'; loadSrc(); }; to.onchange = loadSrc; so.onchange = loadSrc;
  src.onchange = () => {
    const x = (src._list || []).filter((y) => y.source_ref === src.value)[0]; if (!x) return;
    if (x.order_id) so.value = x.order_id; unit.value = x.unit === 'CBM' ? 'CBM' : 'pcs';
    const spec = x.spec ? x.spec.pad_type + ' ' + x.spec.length_mm + ' × ' + x.spec.width_mm + ' × ' + x.spec.thickness_mm : 'Block ' + [x.resin_type ? 'resin ' + x.resin_type : '', x.flute ? 'flute ' + x.flute : ''].filter(Boolean).join(', ');
    const sp = $('[data-f="spec_text"]', m.el); if (!sp.value) sp.value = spec + (x.resin_type && x.spec ? ', resin ' + x.resin_type : '') + (x.flute && x.spec ? ', flute ' + x.flute : '');
  };
  fillTo(dflt[1]); loadSrc();
  $('#ho-ok', m.el).onclick = async () => {
    const body = { client_rid: plnNewRid(), from_dept: from.value, to_dept: to.value, order_id: so.value, stock_ref: val(m.el, 'stock_ref'), source_alloc_id: src.value, material_ref: val(m.el, 'material_ref'), spec_text: val(m.el, 'spec_text'), qty: val(m.el, 'qty'), unit: unit.value, handover_at: val(m.el, 'handover_at'), issued_by: val(m.el, 'issued_by'), remarks: val(m.el, 'remarks') };
    try { await api('plan.ho.save', body); m.close(); toast('Handover recorded. It stays provisional until the formal report is filed.'); if (done) done(); }
    catch (e) { const loose = showErrors(m.el, e.details, e.message), s = $('#ho-sum', m.el); s.hidden = !(loose.length || !e.details); s.textContent = loose.join(' ') || (e.details ? '' : e.message); }
  };
}
