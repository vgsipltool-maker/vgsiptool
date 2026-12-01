'use strict';
/* ---------- Home / Command Centre (monthly). One read-only management overview. Every figure comes from the backend action home.month
   (backend/HomeMonth.gs); nothing is calculated, estimated or stored here. The Excel and print exports are built from the same loaded data
   object as the screen, so they cannot disagree with it. ---------- */
if (!ICONS.home) ICONS.home = '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>';
const CC = { month: '', data: null, trend: 'resin_cbm', rankO: 'by_amount', rankD: 'by_amount', busy: false, at: '' };
const CC_SERIES = [['resin_cbm', 'Resin Production', 'CBM', 'resin', 'Block CBM'], ['cut_cbm', 'Cutting', 'CBM', 'cutting', 'Pad CBM'], ['cut_pcs', 'Cutting', 'PCS', 'cutting', 'Pieces'], ['pack_cbm', 'Packing', 'CBM', 'packing', 'Pad CBM'], ['pack_pcs', 'Packing', 'PCS', 'packing', 'Pieces'], ['disp_cbm', 'Dispatch', 'CBM', 'dispatch', 'Pad CBM'], ['disp_pcs', 'Dispatch', 'PCS', 'dispatch', 'Pieces']];
const ccN = (v, d) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d || 0, maximumFractionDigits: d === undefined ? 2 : d }));
/** Rupees in Indian style: Crore and Lakh with two decimals, plain grouping below a lakh. Excel keeps the exact rupee value. */
const ccInr = (v) => { if (v === null || v === undefined) return '—'; const n = Number(v); return n >= 1e7 ? '₹' + (n / 1e7).toFixed(2) + ' Cr' : n >= 1e5 ? '₹' + (n / 1e5).toFixed(2) + ' L' : '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 }); };
const ccInrFull = (v) => (v === null || v === undefined ? '—' : '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const ccMonthLabel = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const ccGo = (hash, after) => { if (location.hash === hash) { window.dispatchEvent(new HashChangeEvent('hashchange')); } else location.hash = hash; if (after) { let n = 0; const t = setInterval(() => { const el = after(); if (el || ++n > 40) { clearInterval(t); if (el) el.click(); } }, 150); } };

function ccKpi(o) {
  const body = '<span class="cc-ic ' + o.tone + '">' + icon(o.icon) + '</span><div><span class="cc-kl">' + esc(o.label) + '</span><b>' + o.value + (o.unit ? ' <small>' + esc(o.unit) + '</small>' : '') + '</b>' + (o.note ? '<em>' + o.note + '</em>' : '') + '</div>';
  return o.href ? '<a class="cc-k" href="' + o.href + '" title="Open ' + esc(o.where) + '">' + body + '</a>' : '<div class="cc-k">' + body + '</div>';
}
const ccNA = (txt) => '<span class="cc-na" title="Your account cannot view this figure">' + esc(txt || 'Not available') + '</span>';

function ccKpis(d) {
  const k = d.kpi, s = d.sections, mo = ccMonthLabel(d.month);
  if (!k) return '<div class="cc-kpis"><div class="cc-k cc-wide">' + ccNA('Sales figures are not available to your account.') + '</div></div>';
  const na = (v, f) => (v === null ? ccNA('—') : f(v));
  return '<div class="cc-kpis">' +
    ccKpi({ icon: 'list', tone: 't-teal', label: 'Total Orders', value: ccN(k.total_orders), unit: 'Orders', note: 'Created in ' + esc(mo), href: '#sales/orders', where: 'Sales Orders' }) +
    ccKpi({ icon: 'hourglass', tone: 't-amber', label: 'Pending Orders', value: ccN(k.pending_orders), unit: 'Orders', note: '<span class="cc-asof">As of Now</span> · balance still to dispatch', href: '#sales/orders', where: 'Sales Orders' }) +
    ccKpi({ icon: 'truck', tone: 't-teal', label: 'Orders Dispatched', value: na(k.orders_dispatched, ccN), unit: k.orders_dispatched === null ? '' : 'Orders', note: 'Distinct orders with a dispatch in ' + esc(mo), href: s.dispatch ? '#dispatch/register' : '', where: 'Dispatch Register' }) +
    ccKpi({ icon: 'rupee', tone: 't-green', label: 'Order Amount', value: ccInr(k.order_amount), note: 'Orders created in ' + esc(mo) + ' · excl. GST', href: '#sales/orders', where: 'Sales Orders' }) +
    ccKpi({ icon: 'send', tone: 't-blue', label: 'Dispatch Amount', value: na(k.dispatch_amount, ccInr), note: 'Dispatched in ' + esc(mo) + ' · at order-line rates', href: s.dispatch ? '#dispatch/register' : '', where: 'Dispatch Register' }) +
    ccKpi({ icon: 'layers', tone: 't-teal', label: 'Pending Amount', value: ccInr(k.pending_amount), note: '<span class="cc-asof">As of Now</span> · undelivered value', href: '#sales/orders', where: 'Sales Orders' }) + '</div>';
}

function ccFlow(d) {
  const p = d.production, s = d.sections, mo = ccMonthLabel(d.month), cards = [];
  const stage = (ic, tone, name, big, unit, sub, href, ok) => '<' + (ok ? 'a href="' + href + '"' : 'div') + ' class="cc-st ' + tone + (ok ? '' : ' off') + '"><span class="cc-sti">' + icon(ic) + '</span><span class="cc-stn">' + esc(name) + '</span>' + (ok ? '<b>' + big + ' <small>' + unit + '</small></b>' + (sub ? '<em>' + sub + '</em>' : '') : ccNA('Not available')) + '</' + (ok ? 'a' : 'div') + '>';
  cards.push(stage('factory', 'g', 'Resin Production', p.resin ? ccN(p.resin.cbm, 2) : '', 'CBM', 'Block CBM · Verified', '#prod/resin', !!p.resin));
  cards.push(stage('layers', 'b', 'Cutting', p.cutting ? ccN(p.cutting.cbm, 2) : '', 'CBM', p.cutting ? '(' + ccN(p.cutting.pcs) + ' pcs)' : '', '#prod/cutting', !!p.cutting));
  cards.push(stage('pack', 'v', 'Packing', p.packing ? ccN(p.packing.cbm, 2) : '', 'CBM', p.packing ? '(' + ccN(p.packing.pcs) + ' pcs)' : '', '#pack/report', !!p.packing));
  cards.push(stage('truck', 'o', 'Dispatch', p.dispatch ? ccN(p.dispatch.cbm, 2) : '', 'CBM', p.dispatch ? '(' + ccN(p.dispatch.pcs) + ' pcs)' : '', '#dispatch/register', !!p.dispatch));
  const sc = p.scrap, scTxt = sc.available ? ccN(sc.pct, 1) + '<small>%</small>' : '<span class="cc-du">Data Unavailable</span>';
  cards.push('<a class="cc-st m" href="#prod/resin" title="' + esc(sc.note) + '"><span class="cc-sti">' + icon('flask') + '</span><span class="cc-stn">Scrap</span>' + (p.resin ? '<b>' + scTxt + '</b><em>' + (sc.available ? 'Weighted, Verified resin' : esc(sc.note)) + '</em>' : ccNA('Not available')) + '</a>');
  return '<section class="cc-card cc-flow"><h2>' + icon('factory') + 'Production Summary – ' + esc(mo) + '</h2><div class="cc-stages">' + cards.join('<span class="cc-arr" aria-hidden="true">›</span>') + '</div>' +
    '<div class="cc-foot">Independent monthly outputs of each department, not the same batches. Resin is block CBM; Cutting, Packing and Dispatch are finished-pad CBM.</div></section>';
}

function ccChart(d) {
  const avail = CC_SERIES.filter((x) => d.production[x[3]]), cur = avail.find((x) => x[0] === CC.trend) || avail[0];
  if (!cur) return '<section class="cc-card cc-trend"><h2>Production Trend</h2><div class="empty"><b>Not available.</b>Your account cannot view production figures.</div></section>';
  CC.trend = cur[0];
  const vals = d.trend.map((x) => x[cur[0]]), max = Math.max.apply(null, vals.concat([0])), nice = (m) => { if (m <= 0) return 1; const e = Math.pow(10, Math.floor(Math.log10(m))), f = m / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; }, top = nice(max), W = 560, H = 190, L = 40, B = 24, T = 8, bw = (W - L - 6) / vals.length;
  const y = (v) => T + (H - T - B) * (1 - v / top), grid = [0, 0.25, 0.5, 0.75, 1].map((f) => '<line x1="' + L + '" x2="' + W + '" y1="' + y(top * f) + '" y2="' + y(top * f) + '" class="cc-gl"/><text x="' + (L - 6) + '" y="' + (y(top * f) + 3) + '" text-anchor="end">' + ccN(top * f, top < 10 ? 1 : 0) + '</text>').join('');
  const bars = vals.map((v, i) => { const x = L + 3 + i * bw, h = Math.max(v > 0 ? 1.5 : 0, (H - T - B) * v / top), dt = d.trend[i].date; return '<rect class="cc-bar" x="' + x.toFixed(1) + '" y="' + (H - B - h).toFixed(1) + '" width="' + Math.max(2, bw - 3).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" data-tip="' + esc(fmtDate(dt) + ': ' + ccN(v, cur[2] === 'PCS' ? 0 : 2) + ' ' + cur[2]) + '"/><rect class="cc-hit" x="' + (L + i * bw).toFixed(1) + '" y="' + T + '" width="' + bw.toFixed(1) + '" height="' + (H - T - B) + '" data-tip="' + esc(fmtDate(dt) + ': ' + ccN(v, cur[2] === 'PCS' ? 0 : 2) + ' ' + cur[2]) + '"/>'; }).join('');
  const ticks = d.trend.map((x, i) => (i === 0 || (i + 1) % 5 === 0 || i === vals.length - 1 ? '<text x="' + (L + 3 + i * bw + bw / 2).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + (i + 1) + ' ' + new Date(x.date + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) + '</text>' : '')).join('');
  return '<section class="cc-card cc-trend"><div class="cc-th"><h2>Production Trend (' + cur[2] + ')</h2><select id="cc-ts" aria-label="Production trend series">' + avail.map((x) => '<option value="' + x[0] + '"' + (x[0] === cur[0] ? ' selected' : '') + '>' + esc(x[1]) + (CC_SERIES.filter((y2) => y2[1] === x[1]).length > 1 ? ' — ' + x[2] : '') + '</option>').join('') + '</select></div>' +
    '<svg class="cc-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(cur[1] + ' ' + cur[2] + ' per day, ' + ccMonthLabel(d.month)) + '">' + grid + bars + ticks + '</svg><div class="cc-foot">' + esc(cur[4]) + ' per day · zero-output days are shown as empty · Verified / confirmed records only.</div></section>';
}

function ccParties(d, kind) {
  const t = d.top[kind], title = kind === 'order' ? 'Top 3 Parties – Order Wise' : 'Top 3 Parties – Dispatch Wise', ic = kind === 'order' ? 'users' : 'truck', rk = kind === 'order' ? CC.rankO : CC.rankD;
  if (!t) return '<section class="cc-card cc-par"><h2>' + icon(ic) + title + '</h2>' + ccNA('Not available to your account') + '</section>';
  const rows = t[rk], max = rows.reduce((m, r) => Math.max(m, r.cbm), 0), qh = kind === 'order' ? 'Order Qty (CBM)' : 'Dispatch Qty (CBM)', ah = kind === 'order' ? 'Order Amount' : 'Dispatch Amount';
  return '<section class="cc-card cc-par"><div class="cc-th"><h2>' + icon(ic) + title + '</h2><select data-rank="' + kind + '" aria-label="Rank by"><option value="by_amount"' + (rk === 'by_amount' ? ' selected' : '') + '>By amount</option><option value="by_cbm"' + (rk === 'by_cbm' ? ' selected' : '') + '>By CBM</option></select></div>' +
    (rows.length ? '<table class="cc-t"><thead><tr><th>#</th><th>Party / Customer</th><th class="num">' + qh + '</th><th class="num">' + ah + '</th></tr></thead><tbody>' + rows.map((r) => '<tr><td>' + r.rank + '</td><td><a href="#sales/orders" title="Open the Sales Orders register">' + esc(r.name) + '</a></td><td class="num"><span class="cc-pb"><i style="width:' + (max > 0 ? Math.max(4, r.cbm / max * 100) : 0) + '%"></i></span><b>' + ccN(r.cbm, 2) + '</b></td><td class="num">' + (r.amount === null ? '<span class="cc-na" title="Stock dispatch: no order rate to value it at">—</span>' : ccInr(r.amount)) + '</td></tr>').join('') + '</tbody></table>' : '<div class="empty cc-em"><b>No ' + (kind === 'order' ? 'orders' : 'dispatches') + ' in ' + esc(ccMonthLabel(d.month)) + '.</b></div>') + '</section>';
}

function ccAttention(d) {
  const ic = { overdue: ['clock', 'crit'], rm_short: ['layers', 'warn'], pend_dispatch: ['pack', 'warn'], rm_rec: ['bars', 'warn'], verify: ['checkc', 'warn'] };
  return '<section class="cc-card cc-att"><div class="cc-th"><h2>' + icon('alert') + 'Attention Required</h2><span class="cc-cnt ' + (d.attention_items ? 'on' : '') + '">' + d.attention_items + ' Item' + (d.attention_items === 1 ? '' : 's') + '</span></div><div class="cc-asof-l">As of Now · independent of the selected month</div>' +
    d.alerts.map((a) => { const lv = a.level === 'none' ? 'none' : a.level; return '<' + (a.available ? 'a href="' + a.href + '"' : 'div') + ' class="cc-al ' + lv + (a.available ? '' : ' off') + '"><span class="cc-ali">' + icon(ic[a.key][0]) + '</span><span class="cc-alt"><b>' + esc(a.title) + '</b><small>' + (a.available ? esc(a.n === 0 ? 'All clear' : a.text) : 'Not available to your account') + '</small></span>' + (a.available ? '<span class="cc-n">' + a.n + '</span><span class="cc-ch">›</span>' : '') + '</' + (a.available ? 'a' : 'div') + '>'; }).join('') + '</section>';
}

function ccDonut(d) {
  const k = d.kpi; if (!k) return '<section class="cc-card cc-don"><h2>Order &amp; Dispatch Overview</h2>' + ccNA('Not available to your account') + '</section>';
  const c = k.cohort, tot = c.none + c.part + c.full, seg = [['Not Dispatched', c.none, 'var(--cc-n)'], ['Partially Dispatched', c.part, 'var(--cc-m)'], ['Fully Dispatched', c.full, 'var(--cc-t)']], R = 54, C = 2 * Math.PI * R;
  let off = 0; const arcs = tot ? seg.map((s) => { const len = s[1] / tot * C, o = '<circle r="' + R + '" cx="70" cy="70" fill="none" stroke="' + s[2] + '" stroke-width="20" stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 70 70)" data-tip="' + esc(s[0] + ': ' + s[1] + ' (' + (s[1] / tot * 100).toFixed(0) + '%)') + '"/>'; off += len; return o; }).join('') : '<circle r="' + R + '" cx="70" cy="70" fill="none" stroke="var(--cc-n)" stroke-width="20" opacity=".4"/>';
  return '<section class="cc-card cc-don"><h2>Order &amp; Dispatch Overview</h2><div class="cc-dwrap"><a class="cc-dsvg" href="#sales/orders" title="Open Sales Orders"><svg viewBox="0 0 140 140" role="img" aria-label="Orders of ' + esc(ccMonthLabel(d.month)) + ' by dispatch status">' + arcs + '<text x="70" y="68" text-anchor="middle" class="cc-dn">' + tot + '</text><text x="70" y="84" text-anchor="middle" class="cc-dl">Total Orders</text></svg></a><ul class="cc-leg">' +
    seg.map((s) => '<li><i style="background:' + s[2] + '"></i><span>' + s[0] + '</span><b>' + s[1] + ' (' + (tot ? Math.round(s[1] / tot * 100) : 0) + '%)</b></li>').join('') + '</ul></div><div class="cc-foot">Orders created in ' + esc(ccMonthLabel(d.month)) + '. Each order is in exactly one group; they add up to the total.</div></section>';
}

const CC_QA = [['New Order', 'plus', 'orders.create', '#sales/new'], ['Material Inward', 'inbox', 'rm.inwards.create', '#rm/inwards/new'], ['Material Issue', 'arrow', 'rm.issues.create', '#rm/issues/new'], ['Resin Entry', 'factory', 'prod.resin.save', '#prod/resin/new'],
  ['Cutting Entry', 'layers', 'prod.cut.save', '#prod/cutting', () => document.getElementById('cu-new')], ['Packing Entry', 'pack', 'pack.save', '#pack/entry'], ['Dispatch Entry', 'truck', 'disp.confirm', '#dispatch/new']];
function ccQuick() {
  const list = CC_QA.filter((q) => can(q[2]));
  return '<section class="cc-card cc-qa"><h2>' + icon('send') + 'Quick Actions</h2>' + (list.length ? '<div class="cc-qs">' + list.map((q, i) => '<a class="cc-q" href="' + q[3] + '" data-qa="' + CC_QA.indexOf(q) + '"><span>' + icon(q[1]) + '</span>' + esc(q[0]) + '</a>').join('') + '</div>' : '<div class="cc-foot">No entry forms are available to your account.</div>') + '</section>';
}

/* ---- exports (same data object as the screen) ---- */
function ccSheets(d) {
  const mo = ccMonthLabel(d.month), gen = 'Generated: ' + new Date().toLocaleString('en-GB') + ' · data as at ' + fmtTs(d.generated_at), H = (a) => a.map((v) => ({ v, s: 1 })), T = (t) => [[{ v: t, s: 4 }], [gen], []], k = d.kpi, p = d.production, N = (v) => (v === null || v === undefined ? '' : Number(v));
  const sh = [];
  sh.push({ name: 'Business KPIs', rows: T('Command Centre – Business KPIs – ' + mo).concat([H(['Measure', 'Value', 'Unit', 'Basis'])]).concat(k ? [['Total Orders', N(k.total_orders), 'Orders', 'Live orders created in the month, unique ids, cancelled excluded'], ['Pending Orders', N(k.pending_orders), 'Orders', 'AS OF NOW: orders with quantity still to dispatch'], ['Orders Dispatched', N(k.orders_dispatched), 'Orders', 'Distinct orders with a confirmed dispatch in the month'], ['Order Amount', N(k.order_amount), 'INR', 'Stored order amounts, excl. GST (no GST stored)'], ['Dispatch Amount', N(k.dispatch_amount), 'INR', 'Dispatched pieces at their order-line rates'], ['Pending Amount', N(k.pending_amount), 'INR', 'AS OF NOW: undelivered quantity at order-line rates']] : [['Not available to this account']]), widths: [22, 16, 10, 70] });
  sh.push({ name: 'Production Summary', rows: T('Production Summary – ' + mo).concat([H(['Department', 'CBM', 'Pieces', 'Note'])]).concat([['Resin Production', p.resin ? N(p.resin.cbm) : '', '', 'Verified block CBM'], ['Cutting', p.cutting ? N(p.cutting.cbm) : '', p.cutting ? N(p.cutting.pcs) : '', 'Non-draft entries'], ['Packing', p.packing ? N(p.packing.cbm) : '', p.packing ? N(p.packing.pcs) : '', 'Not Draft / Cancelled'], ['Dispatch', p.dispatch ? N(p.dispatch.cbm) : '', p.dispatch ? N(p.dispatch.pcs) : '', 'Confirmed'], ['Scrap %', p.scrap.available ? N(p.scrap.pct) : 'Data Unavailable', '', p.scrap.note]]), widths: [20, 14, 12, 70] });
  sh.push({ name: 'Daily Production Trend', rows: T('Daily Production Trend – ' + mo).concat([H(['Date', 'Resin CBM', 'Cutting CBM', 'Cutting PCS', 'Packing CBM', 'Packing PCS', 'Dispatch CBM', 'Dispatch PCS'])]).concat(d.trend.map((x) => [x.date, x.resin_cbm, x.cut_cbm, x.cut_pcs, x.pack_cbm, x.pack_pcs, x.disp_cbm, x.disp_pcs])), widths: [12, 12, 12, 12, 12, 12, 12, 12] });
  const par = (t, title, un) => T(title + ' – ' + mo).concat([H(['Rank', 'Party', un + ' CBM', un + ' Amount (INR)', 'Ranked by'])]).concat(t ? t.by_amount.map((r) => [r.rank, r.name, r.cbm, N(r.amount), 'Amount']).concat(t.by_cbm.map((r) => [r.rank, r.name, r.cbm, N(r.amount), 'CBM'])) : [['Not available to this account']]);
  sh.push({ name: 'Top Parties - Order Wise', rows: par(d.top.order, 'Top 3 Parties – Order Wise', 'Order'), widths: [8, 32, 14, 20, 12] });
  sh.push({ name: 'Top Parties - Dispatch Wise', rows: par(d.top.dispatch, 'Top 3 Parties – Dispatch Wise', 'Dispatch'), widths: [8, 32, 14, 20, 12] });
  sh.push({ name: 'Order & Dispatch Status', rows: T('Order & Dispatch Status – orders created in ' + mo).concat([H(['Group', 'Orders'])]).concat(k ? [['Not Dispatched', k.cohort.none], ['Partially Dispatched', k.cohort.part], ['Fully Dispatched', k.cohort.full], ['Total', k.cohort.none + k.cohort.part + k.cohort.full]] : [['Not available to this account']]), widths: [26, 12] });
  sh.push({ name: 'Attention Required (as of now)', rows: T('Attention Required – AS OF NOW, not month-specific').concat([H(['Alert', 'Affected records', 'Explanation'])]).concat(d.alerts.map((a) => [a.title, a.available ? a.n : 'Not available', a.available ? a.text : ''])), widths: [26, 18, 50] });
  return sh;
}
function ccExcel(d) { fgsXlsx('command-centre-' + d.month, ccSheets(d)); }
function ccPdf(d) {
  const old = $('#sk5-print'); if (old) old.remove();
  const el = document.createElement('div'), k = d.kpi, p = d.production, mo = ccMonthLabel(d.month); el.id = 'sk5-print';
  const tb = (head, rows) => '<table class="t sk5-pt"><thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  el.innerHTML = '<h1>VGS FLOW – Monthly Management Summary</h1><div class="sk5-pm">' + esc(mo) + ' · Generated ' + esc(new Date().toLocaleString('en-GB')) + ' · Data as at ' + esc(fmtTs(d.generated_at)) + (window.__PREVIEW ? ' · PREVIEW — demo data, not connected to Google Sheets' : '') + '</div>' +
    '<h3>Business overview</h3>' + (k ? tb(['Measure', 'Value', 'Basis'], [['Total Orders', k.total_orders, 'Created in the month'], ['Pending Orders', k.pending_orders, 'As of now'], ['Orders Dispatched', k.orders_dispatched === null ? '—' : k.orders_dispatched, 'Distinct orders dispatched in the month'], ['Order Amount', ccInrFull(k.order_amount), 'Excl. GST'], ['Dispatch Amount', ccInrFull(k.dispatch_amount), 'At order-line rates'], ['Pending Amount', ccInrFull(k.pending_amount), 'As of now']]) : '<p>Not available to this account.</p>') +
    '<h3>Production summary</h3>' + tb(['Department', 'CBM', 'Pieces'], [['Resin Production (block)', p.resin ? ccN(p.resin.cbm, 2) : '—', ''], ['Cutting', p.cutting ? ccN(p.cutting.cbm, 2) : '—', p.cutting ? ccN(p.cutting.pcs) : ''], ['Packing', p.packing ? ccN(p.packing.cbm, 2) : '—', p.packing ? ccN(p.packing.pcs) : ''], ['Dispatch', p.dispatch ? ccN(p.dispatch.cbm, 2) : '—', p.dispatch ? ccN(p.dispatch.pcs) : ''], ['Scrap', p.scrap.available ? ccN(p.scrap.pct, 1) + ' %' : 'Data Unavailable', '']]) +
    ['order', 'dispatch'].map((x) => '<h3>Top 3 parties – ' + x + ' wise (by amount)</h3>' + (d.top[x] ? tb(['#', 'Party', 'CBM', 'Amount'], d.top[x].by_amount.map((r) => [r.rank, r.name, ccN(r.cbm, 2), r.amount === null ? '—' : ccInrFull(r.amount)])) : '<p>Not available to this account.</p>')).join('') +
    (k ? '<h3>Orders created in ' + esc(mo) + ' by dispatch status</h3>' + tb(['Group', 'Orders'], [['Not Dispatched', k.cohort.none], ['Partially Dispatched', k.cohort.part], ['Fully Dispatched', k.cohort.full]]) : '') +
    '<h3>Attention required (as of now)</h3>' + tb(['Alert', 'Records'], d.alerts.map((a) => [a.title, a.available ? a.n : 'n/a']));
  document.body.appendChild(el); document.documentElement.classList.add('sk5-printing');
  const done = () => { document.documentElement.classList.remove('sk5-printing'); el.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  try { window.print(); } catch (e) { done(); toast('Printing is not available in this window.', 'err'); return; }
  if (window.__PREVIEW) { toast('The print dialog is switched off in the preview. In the deployed app this opens “Save as PDF”.', 'err'); setTimeout(done, 1500); }
}

/* ---- page ---- */
function ccRender(root) {
  const d = CC.data, errKeys = Object.keys(d.errors || {});
  root.innerHTML = '<div class="cc"><div class="cc-tip" id="cc-tip" hidden></div><div class="cc-head"><div><h1>Command Centre</h1><div class="sub">Monthly factory performance, key metrics and action items at a glance.</div></div><div class="cc-tools"><label class="cc-m"><span class="sr-only">Month and year</span>' + icon('cal') + '<input type="month" id="cc-mo" max="' + esc(d.today.slice(0, 7)) + '" value="' + esc(d.month) + '" aria-label="Month and year"></label><button class="btn" id="cc-rf">' + icon('undo') + 'Refresh</button><button class="btn" id="cc-xl">' + icon('inbox') + 'Export Excel</button><button class="btn" id="cc-pd">' + icon('list') + 'Download PDF</button></div></div>' +
    (window.__PREVIEW ? '<div class="banner warn cc-pv"><b>PREVIEW — Demo data, not connected to Google Sheets.</b> Figures come from sample records kept in this browser.</div>' : '') +
    '<div class="cc-meta">Showing ' + esc(ccMonthLabel(d.month)) + (d.is_current ? ' (month in progress)' : '') + ' · Last refreshed ' + esc(fmtTs(d.generated_at)) + ' · <b>As of Now</b>: Pending Orders, Pending Amount and Attention Required use today\'s balances, not the month.' + (errKeys.length ? ' <span class="cc-err">Some sections could not load: ' + esc(errKeys.join(', ')) + '.</span>' : '') + '</div>' +
    ccKpis(d) + '<div class="cc-g2">' + ccFlow(d) + ccChart(d) + '</div><div class="cc-g3"><div class="cc-pp">' + ccParties(d, 'order') + ccParties(d, 'dispatch') + '</div>' + ccAttention(d) + '<div class="cc-bb">' + ccDonut(d) + ccQuick() + '</div></div></div>';
  $('#cc-mo', root).onchange = (e) => { if (e.target.value) { CC.month = e.target.value; ccLoad(root); } };
  $('#cc-rf', root).onclick = () => ccLoad(root, true);
  $('#cc-xl', root).onclick = () => ccExcel(CC.data); $('#cc-pd', root).onclick = () => ccPdf(CC.data);
  const ts = $('#cc-ts', root); if (ts) ts.onchange = (e) => { CC.trend = e.target.value; ccRender(root); };
  $$('[data-rank]', root).forEach((s) => { s.onchange = (e) => { if (s.dataset.rank === 'order') CC.rankO = e.target.value; else CC.rankD = e.target.value; ccRender(root); }; });
  $$('[data-qa]', root).forEach((a) => { const q = CC_QA[+a.dataset.qa]; if (q[4]) a.onclick = (e) => { e.preventDefault(); ccGo(q[3], q[4]); }; });
  const tip = $('#cc-tip', root); if (tip) $$('[data-tip]', root).forEach((el) => { const at = (x, y) => { tip.style.left = Math.max(4, Math.min(window.innerWidth - 190, x + 12)) + 'px'; tip.style.top = Math.max(4, y - 36) + 'px'; }; el.onmouseenter = (e) => { tip.textContent = el.dataset.tip; at(e.clientX, e.clientY); tip.hidden = false; }; el.onfocus = () => { const r = el.getBoundingClientRect(); tip.textContent = el.dataset.tip; at(r.left, r.top); tip.hidden = false; }; el.onmousemove = (e) => at(e.clientX, e.clientY); el.onmouseleave = el.onblur = () => { tip.hidden = true; }; });
}
async function ccLoad(root, force) {
  if (CC.busy && !force) return; CC.busy = true;
  if (!CC.data) root.innerHTML = '<div class="cc"><div class="cc-head"><div><h1>Command Centre</h1><div class="sub">Monthly factory performance, key metrics and action items at a glance.</div></div></div><div class="loading">Loading…</div></div>';
  else root.querySelector('.cc').classList.add('cc-busy');
  try { CC.data = await api('home.month', CC.month ? { month: CC.month } : {}); CC.month = CC.data.month; if (!$('.cc', root) && !root.isConnected) return; ccRender(root); }
  catch (e) { root.innerHTML = '<div class="cc"><div class="cc-head"><div><h1>Command Centre</h1></div></div><div class="banner crit" role="alert">' + esc(e.message || 'The Command Centre could not be loaded.') + ' <button class="btn sm" id="cc-retry">Try again</button></div></div>'; const b = $('#cc-retry', root); if (b) b.onclick = () => ccLoad(root, true); }
  finally { CC.busy = false; }
}
function pageHome(root) { if (!can('home.month') && !can('home.get')) { root.innerHTML = pageHead('Command Centre', '') + '<div class="banner warn">Your account cannot open the Command Centre.</div>'; return; } CC.data = null; ccLoad(root, true); }
