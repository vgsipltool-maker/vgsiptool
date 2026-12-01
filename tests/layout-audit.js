/* Global layout audit: opens every screen of the application with seeded TEST data (throw-away store) at four widths and measures
   heading/cell alignment, awkward heading wraps, clipped cells, page overflow, uneven card and control heights and tiny text.
   node tests/layout-audit.js [--json out.json] [--widths 1440,1100,800,400]. Exit code 1 when anything is found. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { start } = require('./devserver');
const { orderPayload } = require('./helpers');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ONLY = arg('--only', ''), WIDTHS = arg('--widths', '1440,1100,800,400').split(',').map(Number), JSON_OUT = arg('--json', ''), SHOTS = arg('--shots', '');
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const day = (off) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);

(async () => {
  const s = await start(8190), t = s.t;
  const clear = (email) => { const c = t.gctx(); c.lock.run(() => { const u = c.repo.users.byEmail(email); u.must_change_password = false; c.repo.users.save(u); }); };
  clear('admin@vgs.test');
  const stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan = t.mkUser('Planner One', 'plan@vgs.test', 'Planning'); ['store@vgs.test', 'plan@vgs.test'].forEach(clear);
  // ---- raw material
  const mk = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh', phone: '98765 43211', email: e, gstin: g, address: 'Plot 1', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: 'Standard spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, stores);
  const a = reg('Resin', 'Resin Dura-X', mk('Apex Polymers', 'a@example.com', gstin('06', 'ABCDE1234F', '1'))); const DURA = a.rm_id, GLUE = reg('Glue', 'Glue G1', a.supplier_id).rm_id;
  const ln = (rm, batch, pk, q, pt) => ({ rm_id: rm, batch_no: batch, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(-6), supplier_id: a.supplier_id, po_number: 'P-1', invoice_number: 'I-1', received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines: [ln(DURA, 'D-1', 100, 25), ln(GLUE, 'G-1', 10, 20, 'Drum')] }, stores);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(-5), department: 'Resin', issued_by: 'SK', received_by: 'FL' }, lines: [[DURA, 'D-1', 40, 25, 'Nug'], [GLUE, 'G-1', 5, 20, 'Drum']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, stores);
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2', 'Line 3'], reason: 'Initial lines' }, plan);
  // ---- sales
  const custs = ['Alpha Coolers', 'Beta Industries', 'Gamma Air', 'Delta Cooling', 'Epsilon Appliances'].map((n) => t.mkCust({ customer_name: n }));
  const SP = [[1000, 1000, 100, 500], [1000, 1000, 100, 400], [1000, 1000, 125, 280], [1000, 1000, 125, 240], [1000, 1000, 80, 500], [1000, 1000, 80, 375], [1000, 1000, 50, 500], [1000, 1000, 70, 500], [500, 1000, 100, 500], [750, 500, 100, 250]];
  const O = SP.map((sp, i) => t.ok('orders.create', { order: orderPayload(custs[i % 5].customer_id, { order_date: day(-8 + (i % 3)), priority: i === 1 ? 'Urgent' : i === 2 ? 'High' : 'Normal', models: [{ model_name: 'VGS-' + (7000 + i), resin_type: i % 2 ? 'Dura' : 'Regular', color: 'Green', pads: [{ pad_type: 'Back', length_mm: sp[0], width_mm: sp[1], thickness_mm: sp[2], distributor_mm: 7, quantity: sp[3], rate_per_cbm: 12000 }, { pad_type: 'Side', length_mm: 500, width_mm: 300, thickness_mm: sp[2], distributor_mm: 7, quantity: 60, rate_per_cbm: 12000 }] }] }), request_id: t.rid() }, t.adminTok).order.order_id);
  t.ok('drafts.save', { order: { customer_id: custs[0].customer_id, entry_type: 'Order', customer_po: 'PO-D', models: [{ model_name: 'VGS-DRAFT', pads: [{ length_mm: '700', width_mm: '500', thickness_mm: '100', quantity: '40' }] }] } }, t.adminTok);
  // ---- production: cutting (stock + order), resin, packing, dispatch, FG
  const Z = (comp, l, w, h, pcs) => ({ component: comp, length_mm: l, width_mm: w, height_mm: h, pieces: pcs });
  const cut = (hd, sizes) => t.ok('prod.cut.save', { request_id: t.rid(), header: Object.assign({ cutting_date: day(-3), purpose: 'Stock', order_id: '', flute: 'EB', remarks: '' }, hd), sizes }, stores).entry_id;
  const sendProd = (o) => { const g = t.ok('orders.get', { order_id: o }, t.adminTok).order; if (g.status === 'New') t.ok('orders.sendToProduction', { order_id: o, expected_version: g.version }, t.adminTok); };
  cut({}, [Z('Back', 1000, 1000, 100, 500)]); sendProd(O[0]); cut({ purpose: 'Sales Order', order_id: O[0] }, [Z('Back', 1000, 1000, 100, 200), Z('Side', 500, 300, 100, 60)]);
  const lot = t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: DURA }, t.adminTok).lots[0];
  sendProd(O[2]); const rid = t.ok('prod.resin.save', { request_id: t.rid(), header: { production_date: day(-2), production_line: 'Line 1', shift: 'Day', resin_rm_id: DURA, flute: 'E', block_cbm: 17.5, block_qty: 4, ready_cbm: 17.5, purpose: 'Order', internal_ref: '', remarks: '' }, materials: [{ category: 'Resin', rm_id: DURA, lot_key: lot.lot_key, kg: 10 }], allocations: [{ order_id: O[2], alloc_cbm: 17.5 }] }, stores).entry_id;
  t.ok('prod.resin.submit', { entry_id: rid }, stores); t.ok('prod.resin.verify', { entry_id: rid }, plan);
  const OB = { length_mm: 800, width_mm: 520, height_mm: 400, pads_per_outbox: 10, config_id: '' };
  const pk = (o, ci, pcs) => { const l = t.ok('pack.source', { type: 'Sales Order', id: o }, stores).lines[ci]; const r = t.call('pack.save', { request_id: t.rid(), header: { packing_date: day(-1), source_type: 'Sales Order', source_id: o, remarks: '' }, lines: [{ source_line_id: l.source_line_id, packed_pcs: pcs, outbox: OB }] }, stores); if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.entry_id; };
  const PA = pk(O[0], 0, 120), PB = pk(O[0], 1, 30);
  try { t.ok('pack.readiness', { entry_id: PA, action: 'ready' }, stores); const d0 = t.ok('pack.get', { entry_id: PA }, t.adminTok).details[0]; t.ok('disp.confirm', { request_id: t.rid(), source_type: 'Packed Orders', order_id: O[0], dispatch_date: day(0), transport: { vehicle_no: 'HR55AB1234', driver_name: 'Ramesh', transporter: 'Fast Freight' }, lines: [{ packing_detail_id: d0.packing_detail_id, full_cartons: 3, partial_cartons: 0 }] }, stores); } catch (e) { console.log('NOTE dispatch seed skipped: ' + String(e.message).slice(0, 600)); }
  try { const row = t.ok('fg.register', {}, t.adminTok).rows[0]; t.ok('fga.save', { request_id: t.rid(), txn_type: 'Stock Correction (−)', stock_id: row.stock_id, bucket: 'Non-Packed', location_id: '__none', pcs: 5, reason: 'Count correction' }, t.adminTok); } catch (e) { console.log('NOTE FG adjustment seed skipped: ' + String(e.message).slice(0, 600)); }
  // ---- planning: weekly plan, department requests
  const WK = (() => { const d = new Date(Date.now() + 330 * 60000); const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return mon.toISOString().slice(0, 10); })();
  try { t.ok('plan.alloc.save', { dept: 'Resin', order_id: O[2], production_date: WK, shift: 'Day', line_no: 1, planned_cbm: 12, resin_type: 'Dura', flute: 'E', client_rid: t.rid() }, plan); t.ok('plan.alloc.save', { dept: 'Resin', order_id: O[4], production_date: WK, shift: 'Night', line_no: 2, planned_cbm: 20, resin_type: 'Regular', flute: 'E', client_rid: t.rid() }, plan); } catch (e) { console.log('NOTE plan seed skipped: ' + String(e.message).slice(0, 600)); }
  try { const d2 = t.ok('plan.order.get', { order_id: O[2] }, plan); t.ok('plan.req.save', { order_id: O[2], dept: 'Block Production', lines: d2.lines.map((l) => ({ pad_line_id: l.pad_line_id, pcs: l.ordered_pcs })), priority: 'High', required_date: day(10), instructions: '', client_rid: t.rid() }, plan); } catch (e) { console.log('NOTE request seed skipped: ' + String(e.message).slice(0, 600)); }

  if (process.argv.includes('--seed-only')) { console.log('seeded'); process.exit(0); }
  const browser = await chromium.launch(); const findings = [], errs = [];
  const probe = () => {
    const out = [], vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
    const al = (e) => { const a = getComputedStyle(e).textAlign; return a === 'start' || a === 'left' || a === 'justify' ? 'left' : a === 'end' ? 'right' : a; };
    const numRe = /^[-+₹]?\s*[\d,]+(\.\d+)?\s*(%|pcs|CBM|kg|KG|mm)?$/;
    const lines = (e) => { const r = document.createRange(); r.selectNodeContents(e); const tops = new Set(Array.from(r.getClientRects()).filter((q) => q.width > 1).map((q) => Math.round(q.top / 4))); return Math.max(1, tops.size); };
    document.querySelectorAll('table').forEach((tb, ti) => {
      if (!vis(tb) || tb.closest('.printdoc, .pk-print, .pln-pv, .pln-pt, .pln-dpt, .pln-cal, .ap-prev, [hidden], [data-noalign]')) return;
      const id = (tb.closest('[id]') ? '#' + tb.closest('[id]').id : tb.className) + '/t' + ti;
      const hr = tb.tHead && tb.tHead.rows[tb.tHead.rows.length - 1], br = tb.tBodies[0] && Array.from(tb.tBodies[0].rows).filter((r) => r.cells.length === (hr ? hr.cells.length : -1));
      if (!hr || !br || !br.length) return;
      Array.from(hr.cells).forEach((th, ci) => {
        if (!th.textContent.trim() || !vis(th)) return; const tds = br.map((r) => r.cells[ci]).filter((c) => c && c.textContent.trim() && !c.querySelector('input, select, button, .btn'));
        const ha = al(th), cellAl = tds.map(al); const nums = tds.filter((c) => numRe.test(c.textContent.trim().replace(/\s+/g, ' ')));
        if (tds.length && cellAl.every((x) => x === cellAl[0]) && cellAl[0] !== ha && !(ha === 'left' && cellAl[0] === 'center') ) out.push({ k: 'align-mismatch', t: id, d: 'heading "' + th.textContent.trim().slice(0, 40) + '" is ' + ha + ', cells are ' + cellAl[0] });
        if (tds.length >= 2 && nums.length === tds.length && cellAl[0] === 'left' && !/^#$|id|no\.|number|code|ref|phone|gst|pin|vehicle|batch|lot|version|year|sr/i.test(th.textContent)) out.push({ k: 'numeric-left', t: id, d: 'numeric column "' + th.textContent.trim().slice(0, 40) + '" is left-aligned' });
        const n = th.querySelector(':scope > i') ? 1 : lines(th), w = th.getBoundingClientRect().width, txt = th.textContent.trim();
        if (n >= 3 || (n === 2 && !(th.classList.contains('hd2')))) out.push({ k: 'heading-wrap', t: id, d: '"' + txt.slice(0, 50) + '" wraps to ' + n + ' lines in ' + Math.round(w) + 'px' });
        if (th.scrollWidth > th.clientWidth + 1) out.push({ k: 'heading-clipped', t: id, d: '"' + txt.slice(0, 40) + '"' });
      });
      br.slice(0, 40).forEach((r) => Array.from(r.cells).forEach((c) => { if (c.scrollWidth > c.clientWidth + 1 && getComputedStyle(c).overflow !== 'visible') out.push({ k: 'cell-clipped', t: id, d: c.textContent.trim().slice(0, 40) }); }));
      const wrap = tb.closest('.tbl-wrap, .fg-wrap, [class*="wrap"]'); const box = tb.parentElement;
      const cont = wrap || box, ov = getComputedStyle(cont).overflowX;
      if (tb.getBoundingClientRect().right > cont.getBoundingClientRect().right + 1 && ov !== 'auto' && ov !== 'scroll') out.push({ k: 'table-overflows-container', t: id, d: 'table is wider than its container and the container does not scroll' });
      const hs = Array.from(hr.cells).map((th) => Math.round(th.getBoundingClientRect().height)); if (new Set(hs).size > 1 && Math.max.apply(null, hs) - Math.min.apply(null, hs) > 2) out.push({ k: 'header-height-uneven', t: id, d: hs.join('/') });
    });
    { const IN = 'input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]):not([type=hidden]):not([type=color]), select';
      const hs = {}; document.querySelectorAll(IN).forEach((e) => { if (!vis(e) || e.closest('table, .pads, .ap-prev, .printdoc, .pk-print, .swatch, .ap-sw')) return; const h = Math.round(e.getBoundingClientRect().height); (hs[h] = hs[h] || []).push((e.id ? '#' + e.id : e.getAttribute('data-f') || e.name || e.className || e.tagName).toString().slice(0, 24)); });
      if (Object.keys(hs).length > 1) out.push({ k: 'input-height-uneven', t: 'page', d: Object.keys(hs).map((h) => h + 'px:' + hs[h].slice(0, 3).join(',')).join(' | ') });
      const th = {}; document.querySelectorAll('table ' + IN.replace(/, select/, ', table select')).forEach((e) => { if (!vis(e) || e.closest('.printdoc, .pk-print')) return; const h = Math.round(e.getBoundingClientRect().height); th[h] = (th[h] || 0) + 1; });
      if (Object.keys(th).length > 1) out.push({ k: 'table-input-height-uneven', t: 'page', d: JSON.stringify(th) });
      const bs = {}, bsm = {}; document.querySelectorAll('.btn').forEach((e) => { if (!vis(e) || e.closest('.printdoc, .ap-prev, .pk-print')) return; const h = Math.round(e.getBoundingClientRect().height); const m = e.classList.contains('sm') ? bsm : bs; (m[h] = m[h] || []).push(e.textContent.trim().slice(0, 14)); });
      if (Object.keys(bs).length > 1) out.push({ k: 'btn-height-uneven', t: 'page', d: Object.keys(bs).map((h) => h + 'px:' + bs[h].slice(0, 2).join(',')).join(' | ') });
      if (Object.keys(bsm).length > 1) out.push({ k: 'btn-sm-height-uneven', t: 'page', d: Object.keys(bsm).map((h) => h + 'px:' + bsm[h].slice(0, 2).join(',')).join(' | ') });
      document.querySelectorAll('.f').forEach((f) => { const lb = f.querySelector(':scope > label, :scope > .lbl'), c = f.querySelector(IN + ', textarea'); if (!lb || !c || !vis(lb) || !vis(c) || f.closest('table, .ap-prev, .pads')) return; if (lb.querySelector('input')) return; if (lb.getBoundingClientRect().bottom > c.getBoundingClientRect().top + 3) out.push({ k: 'label-not-above', t: (f.id ? '#' + f.id : f.className), d: lb.textContent.trim().slice(0, 30) }); });
      document.querySelectorAll('.f .err, .err.small').forEach((er) => { if (!vis(er) || !er.textContent.trim()) return; const r = er.getBoundingClientRect(); Array.from((er.closest('.dialog, .drawer') || document).querySelectorAll(IN + ', .btn')).forEach((c) => { if (!vis(c)) return; const q = c.getBoundingClientRect(); if (r.left < q.right - 1 && r.right > q.left + 1 && r.top < q.bottom - 1 && r.bottom > q.top + 1) out.push({ k: 'validation-overlap', t: 'page', d: er.textContent.trim().slice(0, 30) + ' <> ' + c.tagName + (c.id ? '#' + c.id : '') + '.' + String(c.className).slice(0, 20) + ' err[' + Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.right) + ',' + Math.round(r.bottom) + '] ctl[' + Math.round(q.left) + ',' + Math.round(q.top) + ',' + Math.round(q.right) + ',' + Math.round(q.bottom) + ']' }); }); }); }
    if (document.documentElement.scrollWidth - window.innerWidth > 1) out.push({ k: 'page-overflow', t: 'page', d: (document.documentElement.scrollWidth - window.innerWidth) + 'px sideways' });
    document.querySelectorAll('.kgrid, .grid, .sd-grid, .cu-cards, .of-sumcards, .stats, .ap-kpis, .pln-mini, .pln-kv, .pow-kpis').forEach((g, gi) => { const kids = Array.from(g.children).filter((k) => vis(k) && /kcard|\bstat\b|dcard|\bkc\b|panel|card/.test(k.className)); const rows = {}; kids.forEach((k) => { const r = k.getBoundingClientRect(); (rows[Math.round(r.top / 10)] = rows[Math.round(r.top / 10)] || []).push(Math.round(r.height)); }); Object.values(rows).forEach((hs) => { if (hs.length > 1 && Math.max.apply(null, hs) - Math.min.apply(null, hs) > 2) out.push({ k: 'card-height-uneven', t: (g.id ? '#' + g.id : g.className) + '/' + gi, d: hs.join('/') }); }); });
    document.querySelectorAll('.toolbar, .page-head .actions, .pow-filters, .dialog-f').forEach((g, gi) => { const cs = Array.from(g.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, .btn')).filter(vis); const rows = {}; cs.forEach((c) => { const r = c.getBoundingClientRect(); (rows[Math.round(r.top / 24)] = rows[Math.round(r.top / 24)] || []).push(Math.round(r.height)); }); Object.values(rows).forEach((hs) => { if (hs.length > 1 && Math.max.apply(null, hs) - Math.min.apply(null, hs) > 4) out.push({ k: 'control-height-uneven', t: (g.id ? '#' + g.id : g.className) + '/' + gi, d: hs.join('/') }); }); });
    const tiny = new Set(); document.querySelectorAll('main *, .page *, #pg *').forEach((e) => { if (!e.children.length && e.textContent.trim() && vis(e) && !e.closest('svg, .printdoc, .pk-print')) { const fs = parseFloat(getComputedStyle(e).fontSize); if (fs < 10.5) tiny.add(Math.round(fs * 10) / 10 + 'px:' + e.textContent.trim().slice(0, 24)); } }); Array.from(tiny).slice(0, 3).forEach((x) => out.push({ k: 'tiny-text', t: 'page', d: x }));
    const btns = []; document.querySelectorAll('.btn').forEach((b) => { if (vis(b) && b.scrollWidth > b.clientWidth + 1) btns.push(b.textContent.trim().slice(0, 30)); }); btns.slice(0, 3).forEach((x) => out.push({ k: 'button-text-clipped', t: 'page', d: x }));
    if (document.querySelector('.sidebar') && getComputedStyle(document.querySelector('.sidebar')).display !== 'none' && document.querySelector('.sidebar').getBoundingClientRect().width > 0) {
      const ics = Array.from(document.querySelectorAll('.nav-group > button > svg:not(.chev), .su > svg')).filter(vis).map((e) => Math.round(e.getBoundingClientRect().width)); if (new Set(ics).size > 1) out.push({ k: 'nav-icon-size', t: '.sidebar', d: Array.from(new Set(ics)).join('/') + 'px' });
      const sbl = document.querySelector('.sidebar').getBoundingClientRect().left, xs = Array.from(document.querySelectorAll('.nav-group > button > svg:not(.chev)')).filter(vis).map((e) => Math.round(e.getBoundingClientRect().left - sbl)); if (new Set(xs).size > 1) out.push({ k: 'nav-icon-x', t: '.sidebar', d: xs.join('/') });
      const sx = Array.from(document.querySelectorAll('.nav-sub a')).filter(vis).map((e) => Math.round(e.getBoundingClientRect().left - sbl)); if (new Set(sx).size > 1) out.push({ k: 'nav-sub-indent', t: '.sidebar', d: Array.from(new Set(sx)).join('/') });
      document.querySelectorAll('.nav-group > button, .nav-sub a, .su').forEach((e) => { if (vis(e) && e.scrollWidth > e.clientWidth + 1) out.push({ k: 'nav-clipped', t: '.sidebar', d: e.textContent.trim().slice(0, 40) }); });
    }
    document.querySelectorAll('.modal, .drawer, .dialog').forEach((m) => { if (!vis(m)) return; const r = m.getBoundingClientRect(); if (r.right > window.innerWidth + 1 || r.left < -1 || r.bottom > window.innerHeight + 1 && getComputedStyle(m).overflowY === 'visible' && !(m.closest('.overlay') && /auto|scroll/.test(getComputedStyle(m.closest('.overlay')).overflowY))) out.push({ k: 'modal-clipped', t: m.className, d: Math.round(r.left) + ',' + Math.round(r.right) + ' of ' + window.innerWidth }); });
    return out;
  };
  const open = async (token, w) => { const cx = await browser.newContext({ viewport: { width: w, height: 900 } }); await cx.addInitScript((tk) => { try { sessionStorage.setItem('vgs.sales.token', tk); } catch (e) { /* none */ } }, token); const pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); return pg; };
  let routes = null; const seen = {};
  const rec = async (pg, label, w) => { const f = await pg.evaluate(probe); f.forEach((x) => { const key = [label, x.k, x.t, x.d].join('|'); (seen[key] = seen[key] || { route: label, kind: x.k, target: x.t, detail: x.d, widths: [] }).widths.push(w); }); };
  for (const w of WIDTHS) {
    const pg = await open(t.adminTok, w); await pg.goto(s.url + '/exec'); await pg.waitForSelector('.nav-group, #ng'); await pg.waitForTimeout(800);
    if (!routes) routes = await pg.evaluate(() => { const hs = new Set(Array.from(document.querySelectorAll('a[data-nav]')).map((a) => a.getAttribute('data-nav') || a.getAttribute('href'))); (window.NAV_MODULES || []).forEach((m) => m.items.forEach((i) => { if (String(i[0]).startsWith('#')) hs.add(i[0]); })); (window.SETTINGS_LINKS || []).forEach((l) => hs.add(l.href)); ['#settings', '#settings/appearance', '#admin/users', '#admin/settings', '#admin/audit', '#sales/dashboard', '#sales/customers', '#sales/new', '#sales/orders', '#sales/specs'].forEach((h) => hs.add(h)); return Array.from(hs).filter((h) => h && h !== '#' && !/soon/.test(h)).map((h) => (h.startsWith('#') ? h : '#' + h)); });
    if (ONLY) routes = routes.filter((r) => ONLY.split(',').includes(r));
    for (const r of routes) {
      await pg.goto(s.url + '/exec' + r); await pg.reload(); await pg.waitForTimeout(1100);
      for (const extra of (r === '#plan/orders' ? ['', 'sel'] : r === '#sales/orders' ? ['', 'open'] : [''])) {
        if (extra === 'sel') { const c = pg.locator('.pow-card').nth(2); if (await c.count()) { await c.click(); await pg.waitForTimeout(900); } else continue; }
        await rec(pg, r + (extra ? '+' + extra : ''), w);
        if (process.env.PROBE) { console.log(JSON.stringify(await pg.evaluate(() => { const r=document.querySelector('#hm-orders tbody tr'); if(!r) return null; const td=r.querySelector('td'); const cs=getComputedStyle(td); return {rowH:r.getBoundingClientRect().height,pad:cs.paddingTop+' '+cs.paddingBottom,lh:cs.lineHeight,cells:[...r.querySelectorAll('td')].map(t=>Math.round(t.getBoundingClientRect().height)),kids:[...r.querySelectorAll('td *')].map(e=>e.tagName+'.'+e.className+':'+Math.round(e.getBoundingClientRect().height)),h:getComputedStyle(r).height,sty:r.getAttribute('style')}; }))); } if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await pg.screenshot({ path: path.join(SHOTS, r.replace(/[#/]/g, '_') + (extra ? '_' + extra : '') + '_' + w + '.png'), fullPage: true }); }
      }
    }
    for (const r of routes) for (const flow of ['primary', 'row']) {
      await pg.goto(s.url + '/exec' + r); await pg.reload(); await pg.waitForTimeout(900);
      if (flow === 'primary') { const b = pg.locator('.page-head .btn.primary, .page-head .actions .btn').first(); if (!(await b.count())) continue; await b.click({ timeout: 2000 }).catch(() => {}); }
      else { const row = pg.locator('.t tbody tr').first(); if (!(await row.count())) continue; await row.click({ timeout: 2000, position: { x: 6, y: 6 } }).catch(() => {}); }
      await pg.waitForTimeout(700); if (!(await pg.locator('.dialog, .drawer').count())) continue;
      await rec(pg, r + '+' + flow, w);
      const sv = pg.locator('.dialog .btn.primary').first(); if (await sv.count()) { await sv.click({ timeout: 2000 }).catch(() => {}); await pg.waitForTimeout(500); if (await pg.locator('.dialog').count()) await rec(pg, r + '+' + flow + '+validate', w); }
      if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, r.replace(/[#/]/g, '_') + '_' + flow + '_' + w + '.png') });
    }
    await pg.context().close();
  }
  await browser.close();
  Object.values(seen).forEach((x) => findings.push(x));
  const byKind = {}; findings.forEach((f) => { byKind[f.kind] = (byKind[f.kind] || 0) + 1; });
  console.log('Routes audited (' + routes.length + ') x widths (' + WIDTHS.join(', ') + '):\n  ' + routes.join('  ')); console.log('Findings by kind:', JSON.stringify(byKind), ' uncaught page errors:', errs.length);
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ routes, findings, errs }, null, 1));
  findings.slice(0, 400).forEach((f) => console.log('FINDING ' + f.route + ' [' + f.widths.join(',') + '] ' + f.kind + ' ' + f.target + ' — ' + f.detail));
  process.exit(findings.length || errs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
