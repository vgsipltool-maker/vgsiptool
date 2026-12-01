'use strict';
/* ---------- Planning & Schedule, part 3: allocation forms (Resin, Cutting, Packing, Dispatch), move, remove, print ---------- */
/* ---------------------------------------------------------------- allocation forms (shared with Order Planning) ---------------------------------------------------------------- */
/** Add (pre = {date, shift, line, order_id}) or edit (alloc) a block production allocation. Always reads the week fresh so the order list, the submitted state and the edit token are current. */
async function plnAllocForm(o) {
  const a = o.alloc, pre = o.pre || {}, date0 = a ? a.production_date : (pre.date || ''); let wk;
  try { wk = await api('plan.week.get', date0 ? { week_start: plnWs(date0) } : {}); } catch (e) { toast(plnErr(e), 'err'); return; }
  const orders = wk.orders, submitted = wk.submitted, byO = {}; orders.forEach((x) => { byO[x.order_id] = x; });
  const m = openModal('<div class="dialog-h"><h2>' + (a ? 'Edit production allocation' : 'Add production') + '</h2><div class="small muted">' + (a ? '<span class="mono">' + esc(a.alloc_id) + '</span> · ' + esc(a.is_stock ? 'Stock production' : a.customer_name) : (submitted ? 'This week is submitted. The change is saved as a new version with your reason.' : 'Planned block production in CBM. No capacity limit applies.')) + '</div></div><div class="dialog-b stack"><div class="banner crit" id="af-sum" hidden></div>' +
    '<div class="pln-g3">' + fld('Production date', 'production_date', date0, { type: 'date', req: true, attrs: 'min="' + esc(wk.today) + '"' }) + fld('Shift', 'shift', a ? a.shift : (pre.shift || 'Day'), { type: 'select', blank: false, options: wk.shifts }) + fld('Line', 'line_no', '', { type: 'select', blank: false, options: [] }) + '</div>' +
    (a ? '<div class="pln-g2">' + fld('Sales order', 'order_ro', a.is_stock ? 'Stock production' : a.order_id, { ro: true }) + fld('Customer name', 'customer_ro', a.is_stock ? 'Stock' : a.customer_name, { ro: true }) + '</div>' :
      '<div class="pln-g2"><div class="f" data-field="order_id"><label for="af-o">Sales order <span class="req">*</span></label><select id="af-o" data-f="order_id"><option value="">Select Sales Order…</option><option value="__stock">Stock production (no Sales Order)</option>' + orders.map((x) => '<option value="' + esc(x.order_id) + '"' + (x.order_id === pre.order_id ? ' selected' : '') + '>' + esc(x.order_id + ' · ' + x.customer_name) + '</option>').join('') + '</select><div class="err"></div></div>' + fld('Customer name', 'customer_ro', '', { ro: true }) + '</div>') +
    '<div class="small muted" id="af-info"></div><div class="pln-g2">' + fld('Planned CBM', 'planned_cbm', a ? a.planned_cbm : '', { type: 'number', req: true, inputmode: 'decimal', attrs: 'min="0" step="0.001"' }) + fld('Extra production for stock (CBM)', 'stock_cbm', a ? (a.is_stock ? '' : a.stock_cbm || '') : '', { type: 'number', inputmode: 'decimal', attrs: 'min="0" step="0.001"', hint: 'Optional. Anything planned above what the order still needs is treated as extra for stock automatically.' }) + '</div>' +
    '<div class="small" id="af-split"></div>' +
    '<div class="pln-g3">' + fld('Resin type', 'resin_type', a ? a.resin_type : '', { max: 40, ph: 'From the order if left blank' }) + fld('Flute', 'flute', a ? a.flute : '', { max: 20 }) + fld('Priority', 'priority', a ? a.priority : '', { type: 'select', blank: 'From the order', options: ['Normal', 'High', 'Urgent'] }) + '</div>' +
    fld('Instructions / remarks', 'remarks', a ? a.remarks : '', { type: 'textarea', rows: 2, max: 300 }) +
    fld(a || submitted ? 'Reason for the change' : 'Reason (optional until the plan is submitted)', 'reason', '', { type: 'textarea', rows: 2, max: 500, req: !!submitted, ph: submitted ? 'Required for a submitted plan' : '' }) + '</div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="af-ok">' + (a ? 'Save changes' : 'Add to plan') + '</button></div>', { wide: true });
  const lineSel = $('[data-f="line_no"]', m.el); lineSel.innerHTML = wk.lines.map((l) => '<option value="' + l + '"' + (String(l) === String(a ? a.line_no : pre.line || 1) ? ' selected' : '') + '>Line ' + l + '</option>').join('');
  const oSel = $('[data-f="order_id"]', m.el), cust = $('[data-f="customer_ro"]', m.el), info = $('#af-info', m.el), split = $('#af-split', m.el);
  const upd = () => {
    const id = a ? a.order_id : oSel.value, x = byO[id], pc = Number(val(m.el, 'planned_cbm')) || 0, sc = Number(val(m.el, 'stock_cbm')) || 0;
    if (!a) cust.value = id === '__stock' ? 'Stock' : x ? x.customer_name : '';
    if ((a && a.is_stock) || id === '__stock') { info.textContent = 'Stock production is not tied to a Sales Order. It does not add to finished goods until the Daily Resin Report and the FG inward are recorded.'; split.textContent = pc ? w2(pc) + ' CBM planned for stock.' : ''; return; }
    if (!x) { info.textContent = ''; split.textContent = ''; return; }
    info.textContent = 'Requirement after reserved FG: ' + w2(x.requirement_cbm) + ' CBM · planned ' + w2(x.planned_cbm) + ' · produced ' + w2(x.produced_cbm) + ' · still to plan ' + w2(x.unplanned_cbm) + ' CBM.';
    const room = a ? x.unplanned_cbm + a.against_order_cbm : x.unplanned_cbm, against = Math.max(0, Math.min(pc - sc, room)), extra = Math.max(0, pc - against);
    split.innerHTML = pc ? '<b>' + w2(against) + '</b> CBM against the order' + (extra > 0 ? ' · <b>' + w2(extra) + '</b> CBM extra production for stock' : '') : '';
  };
  ['planned_cbm', 'stock_cbm'].forEach((n) => { $('[data-f="' + n + '"]', m.el).oninput = upd; }); if (oSel) oSel.onchange = upd; upd();
  $('#af-ok', m.el).onclick = async () => {
    const stockOnly = a ? a.is_stock : oSel.value === '__stock';
    const body = { production_date: val(m.el, 'production_date'), shift: val(m.el, 'shift'), line_no: Number(val(m.el, 'line_no')), planned_cbm: val(m.el, 'planned_cbm'), stock_cbm: val(m.el, 'stock_cbm'), remarks: val(m.el, 'remarks'), resin_type: val(m.el, 'resin_type'), flute: val(m.el, 'flute'), reason: val(m.el, 'reason'), week_start: wk.week_start, expected_edit_seq: wk.edit_seq };
    if (val(m.el, 'priority')) body.priority = val(m.el, 'priority'); if (!a) { if (!body.resin_type) delete body.resin_type; if (!body.flute) delete body.flute; }
    if (a) Object.assign(body, { alloc_id: a.alloc_id, expected_version: a.version, week_start: plnWs(a.production_date) }); else Object.assign(body, stockOnly ? { is_stock: true } : { order_id: oSel.value }, { client_rid: plnNewRid() });
    try { await api('plan.alloc.save', body); m.close(); toast(a ? 'Allocation updated.' : 'Added to the plan.'); if (o.done) o.done(); }
    catch (e) { const loose = showErrors(m.el, e.details, e.message), s = $('#af-sum', m.el); s.hidden = !(loose.length || !e.details); s.textContent = loose.join(' ') || (e.details ? '' : e.message); if (e.code === 'CONFLICT' && o.done) o.done(); }
  };
}
/** Opens the right editor for an allocation of any department. */
function plnAllocEdit(a, done) { return (a.dept || 'Resin') === 'Resin' ? plnAllocForm({ alloc: a, done }) : plnDeptForm({ dept: a.dept, alloc: a, done }); }
const PLN_SRC_BADGE = { 'Packed FG': 'Packed stock', 'Unpacked FG': 'Unpacked stock, needs packing', 'Cutting output': 'New manufacture: planned cutting output', 'Packing output': 'Planned packing output', 'Resin allocation': 'Planned block production' };
const plnSizeLine = (z) => esc(z.pad_type) + ' ' + pkQ(z.length_mm) + ' × ' + pkQ(z.width_mm) + ' × ' + pkQ(z.thickness_mm);
const plnCbm = (l, w, t, n) => Math.round((Number(l) * Number(w) * Number(t) * Number(n)) / 1e9 * 1e6) / 1e6;
/** Add (pre = {date, shift}) or edit (alloc) a Cutting, Packing or Dispatch allocation. Sources, quantities available to plan and the Sales Order come from the server. */
async function plnDeptForm(o) {
  const dp = o.dept, a = o.alloc, pre = o.pre || {}, cf = PLD[dp], cut = dp === 'Cutting', date0 = a ? a.production_date : (pre.date || ''); let wk, srcs, ords = [];
  try {
    wk = await api('plan.week.get', { dept: dp, week_start: date0 ? plnWs(date0) : undefined });
    srcs = (await api('plan.sources', { dept: dp, except: a ? a.alloc_id : '' })).sources;
    if (!cut) ords = (await api('plan.orders', {})).rows.filter((r) => r.planning_status !== 'Cancelled');
  } catch (e) { toast(plnErr(e), 'err'); return; }
  const submitted = wk.submitted, title = (a ? 'Edit ' : 'Add ') + cf.label.toLowerCase() + ' allocation';
  const optSrc = (list, cur) => '<option value="">Select source…</option>' + list.map((x) => '<option value="' + esc(x.source_ref) + '"' + (x.source_ref === cur ? ' selected' : '') + (x.available <= 0 && x.source_ref !== cur ? ' disabled' : '') + '>' + esc(x.label) + ' — available ' + (x.unit === 'CBM' ? w2(x.available) + ' CBM' : pkInt(x.available) + ' pcs') + '</option>').join('');
  const head = '<div class="dialog-h"><h2>' + esc(title) + '</h2><div class="small muted">' + (a ? '<span class="mono">' + esc(a.alloc_id) + '</span> · ' + esc(a.is_stock ? 'Stock' : a.customer_name) : (submitted ? 'This week is submitted. The change is saved as a new version with your reason.' : 'Planning only. Nothing here changes stock; physical movement is recorded in the department reports.')) + '</div></div><div class="dialog-b stack"><div class="banner crit" id="df-sum" role="alert" hidden></div>';
  const foot = '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="df-ok">' + (a ? 'Save changes' : 'Add to plan') + '</button></div>';
  const common = '<div class="pln-g3">' + fld('Date', 'production_date', date0, { type: 'date', req: true, attrs: 'min="' + esc(wk.today) + '"' }) + (cf.shifts.length > 1 ? fld('Shift', 'shift', a ? a.shift : (pre.shift || 'Day'), { type: 'select', blank: false, options: cf.shifts }) : '<div class="f"><label>Shift</label><input value="Single shift" readonly></div>') +
    fld('Priority', 'priority', a ? a.priority : '', { type: 'select', blank: 'From the order', options: ['Normal', 'High', 'Urgent'] }) + '</div>';
  const tail = fld('Instructions / remarks', 'remarks', a ? a.remarks : '', { type: 'textarea', rows: 2, max: 300 }) + fld(a || submitted ? 'Reason for the change' : 'Reason (optional until the plan is submitted)', 'reason', '', { type: 'textarea', rows: 2, max: 500, req: !!submitted, ph: submitted ? 'Required for a submitted plan' : '' }) + '</div>';
  let m, seq = 0, cur = { srcs };
  const srcBy = () => { const r = {}; cur.srcs.forEach((x) => { r[x.source_ref] = x; }); return r; };
  const fail = (e) => {
    const map = (d) => ({ path: d.path.replace(/^sizes\[\d+\]\..*/, 'sizes'), message: d.message }), loose = showErrors(m.el, (e.details || []).filter((d) => !/^sizes\[/.test(d.path)), e.message), s = $('#df-sum', m.el), rows = [];
    (e.details || []).filter((d) => /^sizes/.test(d.path)).forEach((d) => { const mm = /^sizes\[(\d+)\]\.(\w+)/.exec(d.path); if (mm) { const tr = $$('tr.sz', m.el)[+mm[1]]; const inp = tr && $('.sz-' + mm[2], tr); if (inp) inp.classList.add('bad'); rows.push((+mm[1] + 1 ? 'Size ' + (+mm[1] + 1) + ': ' : '') + d.message); } else rows.push(map(d).message); });
    const all = loose.concat(rows); s.hidden = !(all.length || !e.details); s.textContent = all.join(' ') || (e.details ? '' : e.message); if (e.code === 'CONFLICT' && o.done) o.done();
  };
  const srcPanel = (x, pcsNow) => {
    if (!x) return '<div class="small muted">Choose where the material comes from.</div>';
    const u = x.unit === 'CBM' ? ' CBM' : ' pcs', f = (n) => (x.unit === 'CBM' ? w2(n) : pkInt(n));
    return '<div class="pln-src"><div class="pln-src-h"><span class="pill ' + (x.source_type === 'Packed FG' ? 'ok' : x.source_type === 'Unpacked FG' ? 'warn' : '') + '">' + esc(PLN_SRC_BADGE[x.source_type] || x.source_type) + '</span><b>' + esc(x.customer_name) + '</b>' + (x.order_id ? ' <span class="mono small">' + esc(x.order_id) + '</span>' : '') + '</div><div class="pln-mini">' +
      [['Expected', f(x.expected) + u], ['Physically confirmed', f(x.confirmed) + u], ['Already planned elsewhere', f(x.committed) + u]].concat(x.reserved_other ? [['Reserved for other orders', f(x.reserved_other) + u]] : []).concat([['Available to plan', '<b>' + f(x.available) + u + '</b>']]).map((p) => '<div><span>' + p[0] + '</span><b>' + p[1] + '</b></div>').join('') + '</div>' +
      '<div class="small muted">Confirmed basis: ' + esc(x.confirmed_basis || '—') + (x.resin_type ? ' · resin ' + esc(x.resin_type) : '') + (x.flute ? ' · flute ' + esc(x.flute) : '') + (x.spec ? ' · ' + plnSizeLine(x.spec) : '') + (pcsNow ? '' : '') + '</div></div>';
  };

  if (cut) {
    m = openModal(head + common + '<div class="f" data-field="source_ref"><label for="df-src">Resin allocation to cut from <span class="req">*</span></label><select id="df-src" data-f="source_ref"></select><div class="err"></div></div><div id="df-srcp"></div>' +
      '<div class="pln-ph2"><b>Pad sizes cut from this block</b><span><select id="df-ol" aria-label="Add a size from an order line"><option value="">+ Add size from an order line…</option></select> <button type="button" class="btn sm" id="df-addsz">+ Add size</button></span></div>' +
      '<div class="tbl-wrap"><table class="t pln-t" id="df-sz"><thead><tr><th>Pad type</th><th class="num">Length (mm)</th><th class="num">Width (mm)</th><th class="num">Thickness (mm)</th><th class="num">Pieces</th><th class="num">CBM</th><th>Allocated to</th><th></th></tr></thead><tbody></tbody></table></div><div class="banner small" id="df-rec"></div>' +
      '<div class="pln-g2">' + fld('Expected cutting waste (CBM)', 'waste_cbm', a ? a.waste_cbm : 0, { type: 'number', inputmode: 'decimal', attrs: 'min="0" step="0.001"', hint: 'Edges, kerf and trimming. Output plus waste must fit in the block volume.' }) + '<div class="f"><label>Total output</label><input id="df-tot" readonly></div></div>' + tail + foot, { wide: true, locked: true });
    const selS = $('#df-src', m.el), tb = $('#df-sz tbody', m.el);
    const curSrc = () => srcBy()[selS.value] || null;
    const forOpts = (x, selVal) => { const ids = []; if (x && x.order_id) ids.push(x.order_id); if (selVal && ids.indexOf(selVal) < 0) ids.push(selVal); return '<option value=""' + (!selVal ? ' selected' : '') + '>General stock</option>' + ids.map((id) => '<option value="' + esc(id) + '"' + (id === selVal ? ' selected' : '') + '>' + esc(id) + '</option>').join(''); };
    const addRow = (z) => {
      z = z || {}; const x = curSrc(), tr = document.createElement('tr'); tr.className = 'sz'; tr.dataset.sid = z.size_id || ''; if (z.target_order_id === undefined) tr.dataset.auto = '1';
      const tv = z.target_order_id !== undefined ? z.target_order_id : (x ? x.order_id : '');
      tr.innerHTML = '<td><select class="sz-pad_type">' + ['Back', 'Side', 'Other'].map((t) => '<option' + (t === (z.pad_type || 'Back') ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></td>' + ['length_mm', 'width_mm', 'thickness_mm'].map((k) => '<td class="num"><input type="number" class="sz-' + k + '" min="0" step="any" value="' + esc(z[k] === undefined ? '' : z[k]) + '"></td>').join('') + '<td class="num"><input type="number" class="sz-pieces" min="1" step="1" value="' + esc(z.pieces === undefined ? '' : z.pieces) + '"></td><td class="num sz-c mono">0.000</td>' +
        '<td><select class="sz-target_order_id">' + forOpts(x, tv) + '</select><label class="small sz-ackw" hidden><input type="checkbox" class="sz-ack_diff"' + (z.ack_diff ? ' checked' : '') + '> Confirm: not on this order</label></td><td><button type="button" class="btn sm" aria-label="Remove this size">×</button></td>';
      $('button', tr).onclick = () => { tr.remove(); recalc(); }; $$('input,select', tr).forEach((i) => { i.oninput = recalc; i.onchange = recalc; }); $('.sz-target_order_id', tr).addEventListener('change', () => { delete tr.dataset.auto; }); tb.appendChild(tr);
    };
    const rowVals = (tr) => ({ size_id: tr.dataset.sid, pad_type: $('.sz-pad_type', tr).value, length_mm: $('.sz-length_mm', tr).value, width_mm: $('.sz-width_mm', tr).value, thickness_mm: $('.sz-thickness_mm', tr).value, pieces: $('.sz-pieces', tr).value, target_order_id: $('.sz-target_order_id', tr).value, ack_diff: $('.sz-ack_diff', tr).checked });
    function recalc() {
      const x = curSrc(); let pads = 0, pcs = 0;
      $$('tr.sz', tb).forEach((tr) => {
        const v = rowVals(tr), c = plnCbm(v.length_mm, v.width_mm, v.thickness_mm, v.pieces) || 0; pads += c; pcs += Number(v.pieces) || 0; $('.sz-c', tr).textContent = w2(c);
        const on = v.target_order_id && x && x.order_id === v.target_order_id && v.length_mm && v.width_mm && v.thickness_mm && !(x.order_lines || []).some((l) => l.pad_type === v.pad_type && Number(l.length_mm) === Number(v.length_mm) && Number(l.width_mm) === Number(v.width_mm) && Number(l.thickness_mm) === Number(v.thickness_mm));
        $('.sz-ackw', tr).hidden = !on;
      });
      const waste = Number(val(m.el, 'waste_cbm')) || 0, need = pads + waste, avail = x ? x.available : 0;
      $('#df-tot', m.el).value = pkInt(pcs) + ' pcs · ' + w2(pads) + ' CBM';
      $('#df-rec', m.el).className = 'banner small' + (x && need > avail + 1e-9 ? ' crit' : '');
      $('#df-rec', m.el).innerHTML = x ? '<div>Pads <b>' + w2(pads) + '</b> CBM + waste <b>' + w2(waste) + '</b> = <b>' + w2(need) + '</b> CBM of the <b>' + w2(avail) + '</b> CBM still available to plan on this block (' + w2(x.expected) + ' CBM planned in Resin, ' + w2(x.committed) + ' CBM taken by other cutting plans). ' + (need > avail + 1e-9 ? '<b>Over by ' + w2(need - avail) + ' CBM.</b>' : 'Left over: <b>' + w2(avail - need) + '</b> CBM.') + '</div>' : 'Choose the Resin allocation to cut from.';
    }
    const pickSrc = () => {
      const x = curSrc(); $('#df-srcp', m.el).innerHTML = srcPanel(x);
      const ol = $('#df-ol', m.el); ol.innerHTML = '<option value="">+ Add size from an order line…</option>' + ((x && x.order_lines) || []).map((l, i) => '<option value="' + i + '">' + esc(l.pad_type + ' ' + l.length_mm + ' × ' + l.width_mm + ' × ' + l.thickness_mm + ' · ordered ' + l.ordered_pcs + ' pcs') + '</option>').join('');
      $$('tr.sz', tb).forEach((tr) => { const sel = $('.sz-target_order_id', tr), v = tr.dataset.auto ? (x ? x.order_id : '') : sel.value; sel.innerHTML = forOpts(x, v); sel.value = v; }); recalc();
    };
    selS.innerHTML = optSrc(cur.srcs, a ? a.source_ref : (pre.source_ref || '')); selS.onchange = () => { const x = curSrc(); if (x && !tb.children.length) { /* first source: nothing to prefill */ } pickSrc(); };
    $('#df-ol', m.el).onchange = (e) => { const x = curSrc(), l = x && x.order_lines[Number(e.target.value)]; if (e.target.value !== '' && l) addRow({ pad_type: l.pad_type, length_mm: l.length_mm, width_mm: l.width_mm, thickness_mm: l.thickness_mm, pieces: '', target_order_id: x.order_id }); e.target.value = ''; recalc(); };
    $('#df-addsz', m.el).onclick = () => addRow({}); $('[data-f="waste_cbm"]', m.el).oninput = recalc;
    if (a && a.spec && a.spec.sizes) a.spec.sizes.forEach((z) => addRow(z)); else addRow({});
    pickSrc();
    $('#df-ok', m.el).onclick = async () => {
      const body = { dept: dp, source_ref: selS.value, production_date: val(m.el, 'production_date'), shift: val(m.el, 'shift'), line_no: 1, sizes: $$('tr.sz', tb).map(rowVals), waste_cbm: val(m.el, 'waste_cbm'), remarks: val(m.el, 'remarks'), reason: val(m.el, 'reason'), week_start: wk.week_start, expected_edit_seq: wk.edit_seq };
      if (val(m.el, 'priority')) body.priority = val(m.el, 'priority');
      if (a) Object.assign(body, { alloc_id: a.alloc_id, expected_version: a.version, week_start: plnWs(a.production_date) }); else body.client_rid = plnNewRid();
      clearErrors(m.el); $$('.bad', m.el).forEach((i) => i.classList.remove('bad'));
      try { await api('plan.alloc.save', body); m.close(); toast(a ? 'Allocation updated.' : 'Added to the plan.'); if (o.done) o.done(); } catch (e) { fail(e); }
    };
    return;
  }

  // Packing and Dispatch
  const pack = dp === 'Packing', oid0 = a ? a.order_id : (pre.order_id || '');
  const soSel = a ? '<div class="pln-g2">' + fld('Sales order', 'order_ro', a.order_id || 'Stock', { ro: true }) + fld('Customer', 'customer_ro', a.customer_name, { ro: true }) + '</div>' :
    '<div class="pln-g2"><div class="f" data-field="order_id"><label for="df-so">Sales order <span class="req">*</span></label><select id="df-so" data-f="order_id"><option value="">Select Sales Order…</option>' + (pack ? '<option value="__stock">Stock (no Sales Order)</option>' : '') + ords.map((x) => '<option value="' + esc(x.order_id) + '"' + (x.order_id === oid0 ? ' selected' : '') + '>' + esc(x.order_id + ' · ' + x.customer_name) + '</option>').join('') + '</select><div class="err"></div></div>' + fld('Customer', 'customer_ro', '', { ro: true }) + '</div>';
  m = openModal(head + common + soSel + '<div class="f" data-field="source_ref"><label for="df-src">' + (pack ? 'Material source (unpacked stock or Cutting plan)' : 'Material source (packed stock or Packing plan)') + ' <span class="req">*</span></label><select id="df-src" data-f="source_ref"></select><div class="err"></div></div><div id="df-srcp"></div>' +
    '<div class="pln-g3">' + fld(pack ? 'Planned pieces to pack' : 'Planned pieces to dispatch', 'pcs', a ? a.pcs : '', { type: 'number', req: true, inputmode: 'numeric', attrs: 'min="1" step="1"' }) + fld('Planned CBM', 'cbm_ro', a ? w2(a.planned_cbm) : '', { ro: true }) + (pack ? '<div class="f"><label>Pad specification</label><input id="df-model" readonly></div>' : fld('Vehicle / transport (optional)', 'vehicle', a ? a.vehicle : '', { max: 120 })) + '</div>' +
    '<div class="small muted" id="df-note"></div>' + tail + foot, { wide: true, locked: true });
  const selS = $('#df-src', m.el), soEl = $('#df-so', m.el), cust = $('[data-f="customer_ro"]', m.el), ordBy = {}; ords.forEach((x) => { ordBy[x.order_id] = x; });
  const curSrc = () => srcBy()[selS.value] || null;
  const upd = () => {
    const x = curSrc(), n = Number(val(m.el, 'pcs')) || 0; $('#df-srcp', m.el).innerHTML = srcPanel(x);
    $('[data-f="cbm_ro"]', m.el).value = x && x.spec && n ? w2(plnCbm(x.spec.length_mm, x.spec.width_mm, x.spec.thickness_mm, n)) : '';
    const md = $('#df-model', m.el); if (md) { const so = a ? null : ordBy[soEl.value]; md.value = x && x.spec ? plnSizeLine(x.spec).replace(/<[^>]+>/g, '') : ''; void so; }
    $('#df-note', m.el).textContent = x ? (x.available - n < 0 ? 'More than is available to plan from this source.' : n ? 'After this, ' + (x.unit === 'CBM' ? w2(x.available - n) : pkInt(x.available - n)) + ' ' + x.unit + ' will still be available to plan from this source.' : '') : '';
  };
  const loadSrc = async () => {
    const mine = ++seq, oid = a ? a.order_id : (soEl.value === '__stock' ? '' : soEl.value);
    if (!a) cust.value = soEl.value === '__stock' ? 'Stock' : (ordBy[soEl.value] ? ordBy[soEl.value].customer_name : '');
    if (!a && !soEl.value) { cur.srcs = []; selS.innerHTML = '<option value="">Choose the Sales Order first…</option>'; upd(); return; }
    try { const r = await api('plan.sources', { dept: dp, order_id: oid, except: a ? a.alloc_id : '' }); if (mine !== seq) return; cur.srcs = r.sources; } catch (e) { toast(plnErr(e), 'err'); return; }
    const keep = selS.value || (a ? a.source_ref : ''); selS.innerHTML = optSrc(cur.srcs, keep); if (!cur.srcs.length) selS.innerHTML = '<option value="">No source available' + (oid ? ' for this order' : '') + '</option>'; upd();
  };
  selS.onchange = upd; $('[data-f="pcs"]', m.el).oninput = upd; if (soEl) soEl.onchange = () => { selS.value = ''; loadSrc(); };
  if (a) { cur.srcs = srcs; selS.innerHTML = optSrc(srcs.filter((x) => !a.order_id || x.order_id === a.order_id || x.source_type.indexOf('FG') >= 0), a.source_ref); upd(); } else if (oid0) { soEl.value = oid0; loadSrc(); } else loadSrc();
  $('#df-ok', m.el).onclick = async () => {
    const body = { dept: dp, source_ref: selS.value, pcs: val(m.el, 'pcs'), production_date: val(m.el, 'production_date'), shift: 'Single', line_no: 1, remarks: val(m.el, 'remarks'), reason: val(m.el, 'reason'), week_start: wk.week_start, expected_edit_seq: wk.edit_seq };
    if (!pack) body.vehicle = val(m.el, 'vehicle'); if (val(m.el, 'priority')) body.priority = val(m.el, 'priority');
    if (a) Object.assign(body, { alloc_id: a.alloc_id, expected_version: a.version, week_start: plnWs(a.production_date) }); else Object.assign(body, { order_id: soEl.value === '__stock' ? '' : soEl.value, client_rid: plnNewRid() });
    try { await api('plan.alloc.save', body); m.close(); toast(a ? 'Allocation updated.' : 'Added to the plan.'); if (o.done) o.done(); } catch (e) { fail(e); }
  };
}
/** Move (part of) the unexecuted remainder of an allocation to another date, shift or line. Works for all four departments. */
function plnAllocMove(a, done) {
  const dp = a.dept || 'Resin', cf = PLD[dp], resin = dp === 'Resin', cut = dp === 'Cutting', unit = resin ? 'CBM' : 'pcs', left = resin ? a.remaining_cbm : Math.max(0, (a.pcs || 0) - (a.executed_pcs || 0));
  const place = (cf.lines.length > 1 ? ' ' + a.shift + ' Line ' + a.line_no : cf.shifts.length > 1 ? ' ' + a.shift + ' shift' : '');
  const m = openModal('<div class="dialog-h"><h2>Move / reschedule</h2><div class="small muted">' + esc(a.is_stock ? 'Stock production' : a.customer_name) + ' · ' + esc(plnDow(a.production_date) + ' ' + plnDM(a.production_date)) + place + ' · planned ' + esc(plnQty(a)) + '</div></div><div class="dialog-b stack"><div class="banner crit" id="mv-sum" hidden></div>' +
    '<div class="banner small">' + (cut ? 'A cutting allocation with several sizes moves as a whole. To spread it over two days, reduce its sizes with Edit and add the other sizes on the new day.' : 'Only the part not yet ' + (resin ? 'produced' : dp === 'Packing' ? 'packed' : 'dispatched') + ' can move' + ((resin ? a.executed_cbm : a.executed_pcs) > 0 ? ': <b>' + (resin ? w2(left) + ' CBM' : pkInt(left) + ' pcs') + '</b> (the rest is already done and stays where it is)' : '') + '. Moving less than the whole amount leaves the rest where it is.') + '</div>' +
    '<div class="pln-g3">' + fld('Move to date', 'to_date', a.production_date, { type: 'date', req: true }) + (cf.shifts.length > 1 ? fld('Shift', 'to_shift', a.shift, { type: 'select', blank: false, options: cf.shifts }) : '') + (cf.lines.length > 1 ? fld('Line', 'to_line_no', '', { type: 'select', blank: false, options: [] }) : '') + '</div>' +
    (cut ? '' : fld(unit === 'CBM' ? 'CBM to move' : 'Pieces to move', 'qty', left, { type: 'number', inputmode: resin ? 'decimal' : 'numeric', attrs: 'min="' + (resin ? '0.001' : '1') + '" step="' + (resin ? '0.001' : '1') + '" max="' + left + '"', hint: 'The whole remaining amount by default. Enter less to split.' })) + fld('Reason for the change', 'reason', '', { type: 'textarea', rows: 2, max: 500, req: true }) + '</div>' +
    '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="mv-ok">Move</button></div>', { wide: true });
  const ln = $('[data-f="to_line_no"]', m.el); if (ln) ln.innerHTML = cf.lines.map((l) => '<option value="' + l + '"' + (l === a.line_no ? ' selected' : '') + '>Line ' + l + '</option>').join('');
  $('#mv-ok', m.el).onclick = async () => {
    const body = { dept: dp, alloc_id: a.alloc_id, to_date: val(m.el, 'to_date'), to_shift: cf.shifts.length > 1 ? val(m.el, 'to_shift') : cf.shifts[0], to_line_no: cf.lines.length > 1 ? Number(val(m.el, 'to_line_no')) : cf.lines[0], reason: val(m.el, 'reason'), expected_version: a.version, week_start: plnWs(a.production_date) };
    if (!cut) body[resin ? 'cbm' : 'pcs'] = val(m.el, 'qty');
    try { await api('plan.alloc.move', body); m.close(); toast('Moved.'); if (done) done(); }
    catch (e) { const loose = showErrors(m.el, e.details && e.details.map((d) => ({ path: { production_date: 'to_date', shift: 'to_shift', line_no: 'to_line_no', cbm: 'qty', pcs: 'qty' }[d.path] || d.path, message: d.message })), e.message), s = $('#mv-sum', m.el); s.hidden = !(loose.length || !e.details); s.textContent = loose.join(' ') || (e.details ? '' : e.message); if (e.code === 'CONFLICT' && done) done(); }
  };
}
/** Remove an allocation that has not been done, or cancel only the remainder of one that has been started. */
async function plnAllocCancel(a, done) {
  const dp = a.dept || 'Resin', resin = dp === 'Resin', cf = PLD[dp], doneQty = resin ? a.executed_cbm : a.executed_pcs, partial = doneQty > 0, left = resin ? a.remaining_cbm : (a.pcs || 0) - (a.executed_pcs || 0);
  const place = cf.lines.length > 1 ? ' ' + a.shift + ' Line ' + a.line_no : cf.shifts.length > 1 ? ' ' + a.shift + ' shift' : '';
  if (partial && dp === 'Cutting') { toast('Cutting has already been recorded for this day. Reduce the sizes with Edit instead.', 'err'); return; }
  const why = await askReason(partial ? 'Cancel the remaining quantity' : 'Remove this allocation', '<p class="small">' + esc(a.is_stock ? 'Stock production' : a.customer_name) + ' · ' + esc(plnDow(a.production_date) + ' ' + plnDM(a.production_date)) + place + '.<br>' + (partial ? '<b>' + (resin ? w2(left) + ' CBM' : pkInt(left) + ' pcs') + '</b> not yet done will be cancelled. What is already done stays as recorded.' : '<b>' + esc(plnQty(a)) + '</b> will be removed from the plan. The previous version is kept in the history.') + '</p>', partial ? 'Cancel remaining' : 'Remove', true); if (!why) return;
  try { if (partial) await api('plan.alloc.save', Object.assign({ dept: dp, alloc_id: a.alloc_id, reason: why, expected_version: a.version, week_start: plnWs(a.production_date) }, resin ? { planned_cbm: a.executed_cbm } : { pcs: a.executed_pcs })); else await api('plan.alloc.cancel', { dept: dp, alloc_id: a.alloc_id, reason: why, expected_version: a.version, week_start: plnWs(a.production_date) }); toast(partial ? 'Remaining quantity cancelled.' : 'Removed from the plan.'); } catch (e) { toast(plnErr(e), 'err'); }
  if (done) done();
}

/** Opens the print preview, and prints with the page size the document needs (A4 landscape for the weekly plan, A4 portrait for the daily schedule). */
function plnPrint(html, orient) {
  if (window.__PREVIEW) { toast('Printing is switched off in the preview. The deployed app prints exactly this page (A4 ' + orient + ') or saves it as a PDF.', 'err'); return; }
  const root = $('#printroot'); if (!root) return; root.innerHTML = html;
  const st = document.createElement('style'); st.id = 'pln-page'; st.textContent = '@page { size: A4 ' + orient + '; margin: 8mm; }'; document.head.appendChild(st);
  const done = () => { root.innerHTML = ''; const s = $('#pln-page'); if (s) s.remove(); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); window.print(); setTimeout(done, 1500);
}

/** Finished-goods reservations made before the Packed / Unpacked state was recorded. Shows what the ledger proves, lets Planning confirm it, or record the verified state for the rest. Nothing is assumed. */
async function plnFgRecon(done) {
  let d; try { d = await api('plan.fg.recon', {}); } catch (e) { toast(plnErr(e), 'err'); return; }
  const edit = d.can_edit, sp = (r) => r.spec ? esc(r.spec.pad_type) + ' ' + pkQ(r.spec.length_mm) + ' × ' + pkQ(r.spec.width_mm) + ' × ' + pkQ(r.spec.thickness_mm) : '—';
  const rows = d.rows.map((r) => '<tr data-id="' + esc(r.fga_id) + '"><td><b>' + esc(r.customer_name) + '</b><div class="small mono muted">' + esc(r.order_id) + ' · ' + esc(r.fga_id) + '</div></td><td>' + sp(r) + '</td><td class="num"><b>' + pkInt(r.pcs) + '</b></td>' +
    '<td class="num small">packed ' + pkInt(r.packed_in_pool) + '<br>unpacked ' + pkInt(r.unpacked_in_pool) + '</td><td class="small"><span class="pill ' + (r.suggested_state ? 'ok' : 'warn') + '">' + esc(r.suggested_state ? 'Ledger shows ' + r.suggested_state : 'Needs reconciliation') + '</span><div class="muted">' + esc(r.basis) + '</div></td>' +
    '<td>' + (edit ? '<select class="rc-state" aria-label="Verified stock state"><option value="">Choose…</option><option' + (r.suggested_state === 'Packed' ? ' selected' : '') + '>Packed</option><option' + (r.suggested_state === 'Unpacked' ? ' selected' : '') + '>Unpacked</option></select><input class="rc-why" maxlength="300" placeholder="How was it verified?" aria-label="How it was verified"><div class="err small rc-err"></div>' : '') + '</td>' +
    '<td>' + (edit ? '<button class="btn sm primary rc-save">Record</button>' : '') + '</td></tr>').join('');
  const m = openModal('<div class="dialog-h"><h2>Finished goods reservations to reconcile</h2><div class="small muted">These reservations were made before each one recorded whether it holds <b>packed</b> or <b>unpacked</b> stock. No state is assumed. Until one is confirmed it is held back from both packed and unpacked availability. Confirming only records the state; physical stock never changes.</div></div>' +
    '<div class="dialog-b stack">' + (d.rows.length ? '<div class="tbl-wrap"><table class="t pln-t"><thead><tr><th>Order</th><th>Specification</th><th class="num">Pieces</th><th>Ledger (pool)</th><th>Status</th><th>Verified state</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<div class="banner">Nothing to reconcile. Every reservation has a recorded state.</div>') + '</div>' +
    '<div class="dialog-f"><button class="btn" data-close>Close</button>' + (edit && d.derived ? '<button class="btn primary" id="rc-all">Confirm the ' + pkInt(d.derived) + ' that the ledger proves</button>' : '') + '</div>', { wide: true });
  const reload = () => { m.close(); if (done) done(); };
  $$('tr[data-id]', m.el).forEach((tr) => { const b = $('.rc-save', tr); if (!b) return; b.onclick = async () => {
    const err = $('.rc-err', tr); err.textContent = '';
    try { await api('plan.fg.reconcile', { fga_id: tr.dataset.id, state: $('.rc-state', tr).value, reason: $('.rc-why', tr).value }); toast('State recorded.'); reload(); plnFgRecon(done); }
    catch (e) { err.textContent = (e.details && e.details[0] && e.details[0].message) || e.message; } }; });
  const all = $('#rc-all', m.el); if (all) all.onclick = async () => { try { const r = await api('plan.fg.reconcile', { confirm_derived: true }); toast(r.reconciled + ' confirmed from the ledger.'); reload(); plnFgRecon(done); } catch (e) { toast(plnErr(e), 'err'); } };
}
