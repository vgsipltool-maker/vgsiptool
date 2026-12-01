'use strict';
/* ---------- Sales Order PDF (A4 portrait, standard Helvetica, vector QR). Built in the browser from orders.get; no library, no network. ---------- */
const PDFW = (function () {
  const PW = 595.28, PH = 841.89, M = 36;
  let cv = null;
  const ctx = () => { if (!cv) cv = document.createElement('canvas').getContext('2d'); return cv; };
  /** Standard-font text: only Latin-1 survives, so ₹ becomes "Rs." and other symbols fall back to plain characters. */
  const clean = (s) => String(s == null ? '' : s).replace(/₹/g, 'Rs.').replace(/[–—−]/g, '-').replace(/×/g, 'x').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/→/g, '->').replace(/[\r\t]/g, ' ').replace(/[^\n\x20-\x7E\xA0-\xFF]/g, '?');
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const f2 = (n) => (Math.round(n * 100) / 100).toString();
  function width(s, size, bold) { const c = ctx(); c.font = (bold ? 'bold ' : '') + '100px Arial, "Liberation Sans", Helvetica, sans-serif'; return c.measureText(s).width * size / 100 * 1.01; }
  function wrap(s, size, bold, maxW) {
    const out = [];
    clean(s).split('\n').forEach((para) => {
      const words = para.split(' '); let cur = '';
      words.forEach((w) => {
        while (width(w, size, bold) > maxW && w.length > 1) { let k = w.length - 1; while (k > 1 && width(w.slice(0, k), size, bold) > maxW) k--; if (cur) { out.push(cur); cur = ''; } out.push(w.slice(0, k)); w = w.slice(k); }
        const t = cur ? cur + ' ' + w : w;
        if (cur && width(t, size, bold) > maxW) { out.push(cur); cur = w; } else cur = t;
      });
      out.push(cur);
    });
    return out;
  }
  function Doc() {
    const pages = []; let ops = null, y = M;
    const d = {
      PW, PH, M, W: PW - 2 * M,
      get y() { return y; }, set y(v) { y = v; },
      newPage() { ops = []; pages.push(ops); y = M; return pages.length; },
      room(h) { return y + h <= PH - M - 24; },
      /** Text with its top at (x, top). align: l | r | c, inside width w. */
      text(x, top, s, size, bold, o) {
        o = o || {}; s = clean(s); if (!s) return; const w = o.w || 0; let px = x; const tw = width(s, size, bold);
        if (o.align === 'r') px = x + w - tw; else if (o.align === 'c') px = x + (w - tw) / 2;
        const c = o.color || [0.12, 0.18, 0.22];
        ops.push(c[0] + ' ' + c[1] + ' ' + c[2] + ' rg BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + f2(px) + ' ' + f2(PH - top - size * 0.8) + ' Td (' + esc(s) + ') Tj ET');
      },
      /** Wrapped paragraph; returns its height. */
      para(x, top, s, size, bold, w, lead, o) { const ls = wrap(s, size, bold, w); ls.forEach((l, i) => d.text(x, top + i * (lead || size * 1.3), l, size, bold, o)); return ls.length * (lead || size * 1.3); },
      measure(s, size, bold, w, lead) { return wrap(s, size, bold, w).length * (lead || size * 1.3); },
      line(x1, y1, x2, y2, wd, g) { g = g == null ? 0.78 : g; ops.push(g + ' G ' + (wd || 0.5) + ' w ' + f2(x1) + ' ' + f2(PH - y1) + ' m ' + f2(x2) + ' ' + f2(PH - y2) + ' l S'); },
      rect(x, top, w, h, o) { o = o || {}; const p = f2(x) + ' ' + f2(PH - top - h) + ' ' + f2(w) + ' ' + f2(h) + ' re'; if (o.fill) ops.push(o.fill[0] + ' ' + o.fill[1] + ' ' + o.fill[2] + ' rg ' + p + ' f'); if (o.stroke != null) ops.push(o.stroke + ' G ' + (o.lw || 0.5) + ' w ' + p + ' S'); },
      qr(x, top, size, text) {
        const q = QR.encode(text), n = q.size + 2, u = size / n; ops.push('0 g'); let run = [];
        for (let r = 0; r < q.size; r++) for (let c = 0; c < q.size; c++) if (q.dark(c, r)) run.push(f2(x + (c + 1) * u) + ' ' + f2(PH - top - (r + 2) * u) + ' ' + f2(u + 0.02) + ' ' + f2(u + 0.02) + ' re');
        ops.push(run.join(' ') + ' f');
      },
      count() { return pages.length; },
      page(i) { ops = pages[i]; },
      toBytes(title) {
        const objs = []; const add = (s) => { objs.push(s); return objs.length; };
        add('<< /Type /Catalog /Pages 2 0 R >>'); add(''); const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), f2o = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
        const kids = [];
        pages.forEach((p) => { const body = p.join('\n'), cid = add('<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream'); kids.push(add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2o + ' 0 R >> >> /Contents ' + cid + ' 0 R >>')); });
        objs[1] = '<< /Type /Pages /Kids [' + kids.map((k) => k + ' 0 R').join(' ') + '] /Count ' + kids.length + ' >>';
        const info = add('<< /Title (' + esc(clean(title || '')) + ') /Producer (VGSIPL ERP) >>');
        let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const off = [];
        objs.forEach((o, i) => { off.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
        const xr = out.length; out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + xr + '\n%%EOF\n';
        const u = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) u[i] = out.charCodeAt(i) & 255; return u;
      }
    };
    d.newPage(); return d;
  }
  return { Doc, clean, width, wrap };
})();

const orderPdfName = (o) => o.order_id + '-Rev-' + String(Number(o.revision) || 0).padStart(2, '0') + '.pdf';

/** Builds the A4 sales order PDF from an orders.get result. Returns { name, bytes, pages }. */
function orderPdfBuild(r) {
  const o = r.order, c = o.customer || {}, st = S.meta.settings || {}, co = st.company_legal_name || st.company_name || 'VGSIPL';
  return buildPdf(r, o, c, st, co);
}
function buildPdf(r, o, c, st, co) {
  const d = PDFW.Doc(), L = d.M, W = d.W, MUT = [0.38, 0.45, 0.5], ACC = [0.04, 0.52, 0.56];
  const hdrRow = (top) => { d.rect(L, top, W, 16, { fill: [0.9, 0.95, 0.96] }); };
  /* ---- header ---- */
  d.text(L, d.y, 'VGSIPL', 18, true, { color: ACC }); d.text(L, d.y + 24, co, 9.5, true);
  let hh = d.para(L, d.y + 36, [st.company_address, (st.company_gstin ? 'GSTIN ' + st.company_gstin : ''), [st.company_phone, st.company_email].filter(Boolean).join('  |  ')].filter(Boolean).join('\n'), 8.5, false, W - 220, 11, { color: MUT });
  const rx = L + W - 200;
  d.text(rx, d.y, 'SALES ORDER', 8.5, true, { w: 150, align: 'r', color: MUT }); d.text(rx, d.y + 12, o.order_id, 15, true, { w: 150, align: 'r' });
  d.text(rx, d.y + 33, 'Revision ' + o.revision + '  |  ' + o.status, 9, false, { w: 150, align: 'r' }); d.text(rx, d.y + 45, 'Date ' + fmtDate(o.order_date), 9, false, { w: 150, align: 'r' });
  try { d.qr(L + W - 46, d.y, 46, orderUrl(o.order_id)); } catch (e) { /* QR is optional */ }
  d.y += Math.max(70, 36 + hh) + 6; d.line(L, d.y, L + W, d.y, 1, 0.5); d.y += 10;
  /* ---- two boxes ---- */
  const bw = (W - 12) / 2, box = (x, title, lines) => { d.text(x + 8, d.y + 7, title.toUpperCase(), 7.5, true, { color: MUT }); let h = 0; lines.forEach((l, i) => { h += d.para(x + 8, d.y + 20 + h, l[0], 9, !!l[1], bw - 16, 11.5); }); return 20 + h + 8; };
  const custLines = [[c.customer_name + (c.brand_name ? ' (' + c.brand_name + ')' : ''), true], [[c.city, c.contact_person ? 'Contact: ' + c.contact_person : '', c.phone ? 'Phone: ' + c.phone : '', c.gstin ? 'GSTIN: ' + c.gstin : ''].filter(Boolean).join('\n'), false]];
  const ordLines = [['Entry type: ' + o.entry_type + '   Priority: ' + o.priority, false], ['Customer PO: ' + (o.customer_po || '-') + '   Source: ' + (o.order_source || '-'), false], ['Committed dispatch: ' + (o.committed_dispatch_date ? fmtDate(o.committed_dispatch_date) : '-') + (o.expected_delivery_date ? '\nExpected delivery: ' + fmtDate(o.expected_delivery_date) : ''), false], ['Payment terms: ' + (o.payment_terms || '-'), false]];
  const h1 = Math.max(box(L, 'Customer', custLines), box(L + bw + 12, 'Order', ordLines));
  d.rect(L, d.y, bw, h1, { stroke: 0.8 }); d.rect(L + bw + 12, d.y, bw, h1, { stroke: 0.8 }); d.y += h1 + 8;
  const addr = 'Delivery address', pk = 'Packing instructions';
  const ha = Math.max(d.measure(o.delivery_address || '-', 9, false, bw - 16, 11.5), d.measure(o.packing_instructions || '-', 9, false, bw - 16, 11.5)) + 28;
  d.text(L + 8, d.y + 7, addr.toUpperCase(), 7.5, true, { color: MUT }); d.para(L + 8, d.y + 20, o.delivery_address || '-', 9, false, bw - 16, 11.5);
  d.text(L + bw + 20, d.y + 7, pk.toUpperCase(), 7.5, true, { color: MUT }); d.para(L + bw + 20, d.y + 20, o.packing_instructions || '-', 9, false, bw - 16, 11.5);
  d.rect(L, d.y, bw, ha, { stroke: 0.8 }); d.rect(L + bw + 12, d.y, bw, ha, { stroke: 0.8 }); d.y += ha + 10;
  /* ---- model tables ---- */
  const cols = [{ h: 'Pad', w: 70, a: 'l' }, { h: 'L', w: 38, a: 'r' }, { h: 'W', w: 38, a: 'r' }, { h: 'T', w: 38, a: 'r' }, { h: 'Dist.', w: 36, a: 'r' }, { h: 'Qty', w: 52, a: 'r' }, { h: 'Rate Rs/CBM', w: 72, a: 'r' }, { h: 'CBM', w: 56, a: 'r' }, { h: 'Amount Rs', w: 0, a: 'r' }];
  cols[8].w = W - cols.slice(0, 8).reduce((s, x) => s + x.w, 0);
  const rowAt = (cells, top, bold, fill) => { if (fill) d.rect(L, top, W, 15, { fill }); let x = L; cells.forEach((v, i) => { d.text(x + 3, top + 3.5, v, 8.5, bold, { w: cols[i].w - 6, align: cols[i].a }); x += cols[i].w; }); };
  const modelHead = (title, sub) => { d.rect(L, d.y, W, 17, { fill: [0.04, 0.52, 0.56] }); d.text(L + 6, d.y + 4, title, 9.5, true, { color: [1, 1, 1] }); if (sub) d.text(L + 6, d.y + 4, sub, 8.5, false, { w: W - 12, align: 'r', color: [1, 1, 1] }); d.y += 17; rowAt(cols.map((x) => x.h), d.y, true, [0.9, 0.95, 0.96]); d.y += 15; };
  o.models.forEach((m, i) => {
    if (!d.room(17 + 15 + 15 * 2 + 16)) { d.newPage(); }
    const title = 'Model ' + (i + 1) + ': ' + m.model_name, sub = m.resin_type + (m.color ? ', ' + m.color : ''); modelHead(title, sub);
    m.pads.forEach((p) => {
      if (!d.room(15 + 16)) { d.newPage(); modelHead(title + ' (continued)', sub); }
      rowAt([p.pad_type, String(p.length_mm), String(p.width_mm), String(p.thickness_mm), String(p.distributor_mm), inr(p.quantity, 0), inr(p.rate_per_cbm, 2), cbm4(p.cbm), inr(p.amount, 2)], d.y, false); d.line(L, d.y + 15, L + W, d.y + 15, 0.4, 0.88); d.y += 15;
    });
    rowAt(['Model total', '', '', '', '', inr(m.total_qty, 0), '', cbm4(m.total_cbm), inr(m.total_amount, 2)], d.y, true, [0.95, 0.97, 0.97]); d.y += 15 + 8;
  });
  /* ---- totals ---- */
  if (!d.room(60)) d.newPage();
  d.rect(L, d.y, W, 24, { stroke: 0.8 });
  d.text(L + 8, d.y + 7, 'Models ' + o.model_count, 9.5, true); d.text(L + 120, d.y + 7, 'Total pieces ' + inr(o.total_qty, 0), 9.5, true); d.text(L + 260, d.y + 7, 'Total CBM ' + cbm4(o.total_cbm), 9.5, true); d.text(L, d.y + 7, 'Total value Rs. ' + inr(o.total_amount, 2), 10, true, { w: W - 8, align: 'r' }); d.y += 32;
  if (o.remarks) { const h = d.measure(o.remarks, 9, false, W - 16, 11.5) + 24; if (!d.room(h)) d.newPage(); d.text(L + 8, d.y + 7, 'REMARKS', 7.5, true, { color: MUT }); d.para(L + 8, d.y + 20, o.remarks, 9, false, W - 16, 11.5); d.rect(L, d.y, W, h, { stroke: 0.8 }); d.y += h + 10; }
  if (!d.room(60)) d.newPage();
  d.y += 28; const sw = (W - 40) / 3; ['Prepared by ' + (o.created_by || ''), 'Checked by', 'Approved by'].forEach((t, i) => { const x = L + i * (sw + 20); d.line(x, d.y, x + sw, d.y, 0.6, 0.4); d.text(x, d.y + 4, t, 8, false, { color: MUT }); });
  /* ---- footer on every page ---- */
  const n = d.count(), when = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  for (let p = 0; p < n; p++) {
    d.page(p); d.line(L, d.PH - d.M - 10, L + W, d.PH - d.M - 10, 0.5, 0.8);
    d.text(L, d.PH - d.M - 5, 'Generated ' + when + ' by ' + S.user.name + '  |  Scan the QR code to open this order (signed-in staff only)', 7.5, false, { color: MUT });
    d.text(L, d.PH - d.M - 5, o.order_id + '  Rev ' + o.revision + '  |  Page ' + (p + 1) + ' of ' + n, 7.5, false, { w: W, align: 'r', color: MUT });
  }
  return { name: orderPdfName(o), bytes: d.toBytes(o.order_id + ' Rev ' + o.revision), pages: n };
}

/** Download button handler: fetches the order, builds the PDF and saves it as VGS-SO-YYYY-NNNN-Rev-NN.pdf. */
async function orderPdf(id) {
  if (window.__PREVIEW) { toast('PDF download is switched off in the preview. The deployed app saves the A4 sales order as a PDF.', 'err'); return; }
  const r = await tryApi('orders.get', { order_id: id }); if (!r) return;
  let pdf; try { pdf = orderPdfBuild(r); } catch (e) { toast('The PDF could not be created: ' + e.message, 'err'); return; }
  const url = URL.createObjectURL(new Blob([pdf.bytes], { type: 'application/pdf' })), a = document.createElement('a');
  a.href = url; a.download = pdf.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 8000);
  toast('Saved ' + pdf.name);
}
