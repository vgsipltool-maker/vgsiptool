import { ccInrFull, ccMonthLabel, ccN, esc, fmtTs } from '../../lib/format.js';
import { downloadXlsx } from '../../lib/xlsx.js';

/* Command Centre exports. Ported from src/js/47-home.js: built from the SAME loaded data object as the screen, so they cannot disagree with it.
   Excel keeps exact rupee values; the PDF is the browser's print dialog ("Save as PDF") over a print-only layout. */

export function ccSheets(d) {
  const mo = ccMonthLabel(d.month), gen = 'Generated: ' + new Date().toLocaleString('en-GB') + ' · data as at ' + fmtTs(d.generated_at);
  const H = (a) => a.map((v) => ({ v, s: 1 })), T = (t) => [[{ v: t, s: 4 }], [gen], []], k = d.kpi, p = d.production, N = (v) => (v === null || v === undefined ? '' : Number(v));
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

export const ccExcel = (d) => downloadXlsx('command-centre-' + d.month, ccSheets(d));

/** Builds the print-only layout (#sk5-print, styled by the existing stylesheet) and opens the print dialog. Every cell is escaped. */
export function ccPdf(d, onUnavailable) {
  const old = document.getElementById('sk5-print'); if (old) old.remove();
  const el = document.createElement('div'), k = d.kpi, p = d.production, mo = ccMonthLabel(d.month); el.id = 'sk5-print';
  const tb = (head, rows) => '<table class="t sk5-pt"><thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  el.innerHTML = '<h1>VGS FLOW – Monthly Management Summary</h1><div class="sk5-pm">' + esc(mo) + ' · Generated ' + esc(new Date().toLocaleString('en-GB')) + ' · Data as at ' + esc(fmtTs(d.generated_at)) + '</div>' +
    '<h3>Business overview</h3>' + (k ? tb(['Measure', 'Value', 'Basis'], [['Total Orders', k.total_orders, 'Created in the month'], ['Pending Orders', k.pending_orders, 'As of now'], ['Orders Dispatched', k.orders_dispatched === null ? '—' : k.orders_dispatched, 'Distinct orders dispatched in the month'], ['Order Amount', ccInrFull(k.order_amount), 'Excl. GST'], ['Dispatch Amount', ccInrFull(k.dispatch_amount), 'At order-line rates'], ['Pending Amount', ccInrFull(k.pending_amount), 'As of now']]) : '<p>Not available to this account.</p>') +
    '<h3>Production summary</h3>' + tb(['Department', 'CBM', 'Pieces'], [['Resin Production (block)', p.resin ? ccN(p.resin.cbm, 2) : '—', ''], ['Cutting', p.cutting ? ccN(p.cutting.cbm, 2) : '—', p.cutting ? ccN(p.cutting.pcs) : ''], ['Packing', p.packing ? ccN(p.packing.cbm, 2) : '—', p.packing ? ccN(p.packing.pcs) : ''], ['Dispatch', p.dispatch ? ccN(p.dispatch.cbm, 2) : '—', p.dispatch ? ccN(p.dispatch.pcs) : ''], ['Scrap', p.scrap.available ? ccN(p.scrap.pct, 1) + ' %' : 'Data Unavailable', '']]) +
    ['order', 'dispatch'].map((x) => '<h3>Top 3 parties – ' + x + ' wise (by amount)</h3>' + (d.top[x] ? tb(['#', 'Party', 'CBM', 'Amount'], d.top[x].by_amount.map((r) => [r.rank, r.name, ccN(r.cbm, 2), r.amount === null ? '—' : ccInrFull(r.amount)])) : '<p>Not available to this account.</p>')).join('') +
    (k ? '<h3>Orders created in ' + esc(mo) + ' by dispatch status</h3>' + tb(['Group', 'Orders'], [['Not Dispatched', k.cohort.none], ['Partially Dispatched', k.cohort.part], ['Fully Dispatched', k.cohort.full]]) : '') +
    '<h3>Attention required (as of now)</h3>' + tb(['Alert', 'Records'], d.alerts.map((a) => [a.title, a.available ? a.n : 'n/a']));
  document.body.appendChild(el); document.documentElement.classList.add('sk5-printing');
  const done = () => { document.documentElement.classList.remove('sk5-printing'); el.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  try { window.print(); } catch (e) { done(); if (onUnavailable) onUnavailable(); }
}
