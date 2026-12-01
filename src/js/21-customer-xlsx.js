'use strict';
/* ---------- Customer Excel: reader (.xlsx and .csv), template, export, import preview / confirm, error report (SAL-001, SAL-002) ---------- */

/** Minimal zip reader: central directory + stored or deflated entries. Excel files are deflated, files made by this app are stored. */
async function zipRead(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf), dec = new TextDecoder();
  let e = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('This is not an Excel (.xlsx) file. Save it as .xlsx (or .csv) and try again.');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const ent = {};
  for (let k = 0; k < n; k++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), usz = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    ent[dec.decode(u8.subarray(p + 46, p + 46 + nl))] = { method, csz, usz, lo }; p += 46 + nl + el + cl;
  }
  return {
    has: (name) => !!ent[name],
    async text(name) {
      const f = ent[name]; if (!f) return null; if (f.usz > 30e6) throw new Error('The file is too large to read.');
      const st = f.lo + 30 + dv.getUint16(f.lo + 26, true) + dv.getUint16(f.lo + 28, true), raw = u8.subarray(st, st + f.csz);
      if (f.method === 0) return dec.decode(raw);
      if (f.method !== 8) throw new Error('This Excel file uses a compression this app cannot read. Save it as .csv and try again.');
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot read compressed Excel files. Save the sheet as .csv and upload that.');
      return dec.decode(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
  };
}
const XL_NS = (d, tag) => Array.from(d.getElementsByTagNameNS('*', tag));
const xlColIdx = (ref) => { const m = /^([A-Z]+)/.exec(ref || ''); if (!m) return -1; let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
/** Reads one sheet of an .xlsx into { name, rows } where rows[i] = array of strings for spreadsheet row i+1 (empty rows are empty arrays). */
async function xlsxRead(buf, prefer) {
  const z = await zipRead(buf), parse = (t) => new DOMParser().parseFromString(t, 'application/xml');
  const wbT = await z.text('xl/workbook.xml'); if (!wbT) throw new Error('This is not an Excel workbook.');
  const wb = parse(wbT), relT = await z.text('xl/_rels/workbook.xml.rels'), rel = {}; if (relT) XL_NS(parse(relT), 'Relationship').forEach((r) => { rel[r.getAttribute('Id')] = r.getAttribute('Target'); });
  const sheets = XL_NS(wb, 'sheet').map((s, i) => { const id = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttribute('r:id'); let t = rel[id] || 'worksheets/sheet' + (i + 1) + '.xml'; t = t.replace(/^\//, ''); if (!/^xl\//.test(t)) t = 'xl/' + t; return { name: s.getAttribute('name'), path: t }; });
  if (!sheets.length) throw new Error('The workbook has no sheets.');
  const pick = (prefer && sheets.filter((s) => prefer.test(s.name))[0]) || sheets[0];
  const ssT = await z.text('xl/sharedStrings.xml'), shared = ssT ? XL_NS(parse(ssT), 'si').map((si) => XL_NS(si, 't').map((t) => t.textContent).join('')) : [];
  const shT = await z.text(pick.path); if (!shT) throw new Error('The sheet "' + pick.name + '" could not be read.');
  const rows = [];
  XL_NS(parse(shT), 'row').forEach((r) => {
    const ri = Number(r.getAttribute('r')) || (rows.length + 1), cells = [];
    Array.from(r.children).filter((c) => c.localName === 'c').forEach((c, ci) => {
      const idx = xlColIdx(c.getAttribute('r')), at = idx >= 0 ? idx : ci, t = c.getAttribute('t'), v = Array.from(c.children).filter((x) => x.localName === 'v')[0];
      let s = '';
      if (t === 'inlineStr') s = XL_NS(c, 't').map((x) => x.textContent).join(''); else if (!v) s = ''; else if (t === 's') s = shared[Number(v.textContent)] || ''; else if (t === 'b') s = v.textContent === '1' ? 'TRUE' : 'FALSE'; else s = v.textContent;
      cells[at] = s;
    });
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
    rows[ri - 1] = cells;
  });
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return { name: pick.name, rows };
}
function csvRead(text) {
  text = text.replace(/^﻿/, ''); const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); } return { name: 'CSV', rows };
}

/* ---- columns: the same list is used for the template, the export and the reader ---- */
const CUX_COLS = [
  { k: 'customer_id', h: 'Customer ID', w: 14, alias: ['customerid', 'id', 'custid'] },
  { k: 'customer_name', h: 'Customer Name', w: 30, req: 1, alias: ['customername', 'customer', 'party', 'partyname', 'name'] },
  { k: 'brand_name', h: 'Brand Name', w: 20, alias: ['brandname', 'brand'] },
  { k: 'city', h: 'City', w: 16, req: 1, alias: ['city', 'town'] },
  { k: 'contact_person', h: 'Contact Person', w: 20, alias: ['contactperson', 'contact', 'contactname'] },
  { k: 'phone', h: 'Phone', w: 16, req: 1, alias: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'contactnumber'] },
  { k: 'email', h: 'Email', w: 26, alias: ['email', 'emailid', 'emailaddress'] },
  { k: 'gstin', h: 'GSTIN', w: 18, alias: ['gstin', 'gst', 'gstnumber', 'gstno'] },
  { k: 'account_number', h: 'Account Number', w: 20, alias: ['accountnumber', 'accountno', 'bankaccount', 'account'] },
  { k: 'rate_per_cbm', h: 'Rate per CBM', w: 14, req: 1, alias: ['ratepercbm', 'rate', 'ratefixedpercbm', 'ratecbm', 'ratepercbminr', 'rateinrcbm'] },
  { k: 'billing_address', h: 'Billing Address', w: 34, alias: ['billingaddress', 'billto'] },
  { k: 'delivery_address', h: 'Delivery Address', w: 34, alias: ['deliveryaddress', 'shippingaddress', 'shipto'] },
  { k: 'payment_terms', h: 'Payment Terms', w: 18, alias: ['paymentterms', 'payment', 'terms'] },
  { k: 'status', h: 'Status', w: 10, alias: ['status'] }
];
const cuxKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** table (array of row arrays) → { rows: [{row, ...fields}], ignored: [header], missing: [header], headerRow } */
function cuxParse(table) {
  let hi = -1; for (let i = 0; i < Math.min(table.length, 20); i++) { const ks = (table[i] || []).map(cuxKey); if (ks.some((k) => CUX_COLS[1].alias.indexOf(k) >= 0)) { hi = i; break; } }
  if (hi < 0) return { rows: [], ignored: [], missing: CUX_COLS.filter((c) => c.req).map((c) => c.h), headerRow: 0, noHeader: true };
  const map = {}, ignored = []; (table[hi] || []).forEach((h, ci) => { const k = cuxKey(h); if (!k) return; const c = CUX_COLS.filter((x) => x.alias.indexOf(k) >= 0)[0]; if (c && map[c.k] === undefined) map[c.k] = ci; else if (!c) ignored.push(String(h)); });
  const missing = CUX_COLS.filter((c) => c.req && map[c.k] === undefined).map((c) => c.h), rows = [];
  for (let i = hi + 1; i < table.length; i++) {
    const r = table[i] || []; if (!r.some((v) => String(v == null ? '' : v).trim() !== '')) continue;
    const o = { row: i + 1 }; CUX_COLS.forEach((c) => { o[c.k] = map[c.k] === undefined ? '' : String(r[map[c.k]] == null ? '' : r[map[c.k]]).trim(); }); rows.push(o);
  }
  return { rows, ignored, missing, headerRow: hi + 1 };
}
const cuxStamp = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

/* ---- downloads ---- */
function cuxTemplate() {
  const H = (a) => a.map((v) => ({ v, s: 1 })), B = (v) => ({ v, s: 4 });
  const help = [[B('How to fill the Customers sheet')], ['1', 'One customer per row, under the header row. Do not rename or delete the headers; columns may be in any order.'], ['2', 'Required: Customer Name, City, Phone, Rate per CBM (rupees, 0 or more).'], ['3', 'Customer ID: leave blank. A new ID is issued by the system. A customer that already exists is never overwritten; change it from the Customer List.'],
    ['4', 'GSTIN: 15 characters, e.g. 06ABCDE1234F1Z5. A GSTIN that already belongs to another customer is refused.'], ['5', 'Status: Active (default) or Inactive. Only an administrator can import Inactive customers.'], ['6', 'Account Number: 8 to 20 digits; only an administrator can import it. It is stored encrypted.'],
    ['7', 'Customers with a similar name or a shared phone number are shown for review before anything is imported. Up to 500 customers per file.']];
  fgsXlsx('VGS-Customer-Import-Template', [{ name: 'Customers', rows: [H(CUX_COLS.map((c) => c.h))], widths: CUX_COLS.map((c) => c.w) }, { name: 'Instructions', rows: help, widths: [5, 120] }]);
}
async function cuxExport(rows) {
  const r = await tryApi('customers.export'); if (!r) return;
  const H = (a) => a.map((v) => ({ v, s: 1 })), B = (v) => ({ v, s: 4 }), want = rows ? new Set(rows.map((x) => x.customer_id)) : null, list = r.customers.filter((c) => !want || want.has(c.customer_id));
  const data = list.map((c) => CUX_COLS.map((x) => { const v = c[x.k]; return x.k === 'rate_per_cbm' ? Number(v) || 0 : v == null ? '' : String(v); }));
  fgsXlsx('VGS-Customers-' + cuxStamp(), [{ name: 'Customers', rows: [H(CUX_COLS.map((c) => c.h))].concat(data), widths: CUX_COLS.map((c) => c.w) },
    { name: 'Export details', rows: [[B('VGS customer export')], ['Customers', list.length], ['Exported by', S.user.name], ['Exported on', cuxStamp()], ['Account numbers', r.account_numbers === 'full' ? 'Full (administrator export; recorded in the audit trail)' : 'Masked (only an administrator can export full account numbers)']], widths: [20, 70] }]);
}
function cuxErrorReport(items, file) {
  const H = (a) => a.map((v) => ({ v, s: 1 }));
  fgsXlsx('VGS-Customer-Import-Errors-' + cuxStamp(), [{ name: 'Rows not imported', rows: [H(['Row', 'Customer Name', 'City', 'Phone', 'GSTIN', 'Result', 'Reason'])].concat(items.map((i) => [{ v: i.row, s: 3 }, i.name, i.city, i.phone, i.gstin, i.result, i.reason])), widths: [8, 30, 16, 16, 18, 16, 90] },
    { name: 'Details', rows: [[{ v: 'File', s: 4 }, file || ''], [{ v: 'Prepared by', s: 4 }, S.user.name], [{ v: 'Date', s: 4 }, cuxStamp()]], widths: [14, 60] }]);
}

/* ---- import dialog ---- */
function customerImport(onDone) {
  const m = openModal('<div class="dialog-h"><h2>Import customers from Excel</h2></div><div class="dialog-b" id="ci-body"></div><div class="dialog-f" id="ci-foot"></div>', { wide: true, locked: true });
  const body = $('#ci-body', m.el), foot = $('#ci-foot', m.el); let file = '';
  const step1 = (msg) => {
    body.innerHTML = '<p>Choose an Excel (.xlsx) or CSV file. Nothing is saved until you have seen the preview and confirmed.</p><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><input type="file" id="ci-file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"><button class="btn sm" id="ci-tpl">' + icon('download') + 'Download import template</button></div>' + (msg ? '<div class="banner crit" style="margin-top:10px">' + esc(msg) + '</div>' : '') +
      '<div class="small muted" style="margin-top:10px">Existing customers are never overwritten. Customer IDs are always issued by the system. Up to 500 customers per file.</div>';
    foot.innerHTML = '<button class="btn" data-close>Cancel</button>'; $$('[data-close]', foot).forEach((b) => b.onclick = m.close);
    $('#ci-tpl', body).onclick = cuxTemplate; $('#ci-file', body).onchange = (e) => { const f = e.target.files[0]; if (f) load(f); };
  };
  const load = async (f) => {
    file = f.name; body.innerHTML = '<div class="loading">Reading ' + esc(f.name) + '…</div>'; foot.innerHTML = '';
    let table; try { table = /\.csv$/i.test(f.name) ? csvRead(await f.text()).rows : (await xlsxRead(await f.arrayBuffer(), /customer/i)).rows; } catch (e) { step1(e.message); return; }
    const parsed = cuxParse(table);
    if (parsed.noHeader || parsed.missing.length) { step1(parsed.noHeader ? 'No header row was found. The first rows must contain "Customer Name", "City", "Phone" and "Rate per CBM". Download the template to see the layout.' : 'These required columns are missing: ' + parsed.missing.join(', ') + '.'); return; }
    if (!parsed.rows.length) { step1('The file has a header but no customer rows.'); return; }
    if (parsed.rows.length > 500) { step1('This file has ' + parsed.rows.length + ' customers. Upload at most 500 at a time.'); return; }
    let r; try { r = await api('customers.import.check', { rows: parsed.rows }); } catch (e) { step1(e.message); return; }
    preview(parsed, r);
  };
  const preview = (parsed, r) => {
    const rows = r.rows, approve = {}, sm = r.summary, canGo = () => sm.ok + Object.keys(approve).length;
    const issueHtml = (x) => x.errors.map((e) => '<div class="ci-err">' + esc(e.message) + '</div>').join('') + x.warnings.map((w) => '<div class="ci-warn">' + esc(w.message) + '</div>').join('') + x.notes.map((n) => '<div class="small muted">' + esc(n) + '</div>').join('');
    body.innerHTML = '<div class="kgrid ci-kpis"><div class="kcard"><span class="dl">Rows in file</span><div class="dq"><b>' + sm.total + '</b></div></div><div class="kcard"><span class="dl">Ready</span><div class="dq"><b style="color:var(--ok)">' + sm.ok + '</b></div></div><div class="kcard"><span class="dl">Need review</span><div class="dq"><b style="color:var(--warn)">' + sm.review + '</b></div><small class="muted">Similar name or shared phone</small></div><div class="kcard"><span class="dl">Errors</span><div class="dq"><b style="color:var(--crit)">' + sm.error + '</b></div><small class="muted">Will not be imported</small></div></div>' +
      (parsed.ignored.length ? '<div class="small muted" style="margin:8px 0">Columns not used: ' + esc(parsed.ignored.join(', ')) + '</div>' : '') +
      '<div class="tbl-wrap" style="max-height:46vh;overflow:auto;margin-top:8px"><table class="t ci-t"><thead><tr><th>Row</th><th>Customer</th><th>City</th><th>Phone</th><th>GSTIN</th><th>Result</th><th>Details</th></tr></thead><tbody>' +
      rows.map((x) => '<tr data-r="' + x.row + '"><td>' + x.row + '</td><td>' + esc(x.customer.customer_name) + '</td><td>' + esc(x.customer.city) + '</td><td class="nowrap">' + esc(x.customer.phone) + '</td><td class="mono">' + esc(x.customer.gstin) + '</td><td>' +
        (x.status === 'ok' ? '<span class="pill ok">Ready</span>' : x.status === 'review' ? '<span class="pill warn">Review</span><label class="small ci-allow"><input type="checkbox" class="ci-ck" data-row="' + x.row + '"> Import anyway</label>' : '<span class="pill bad">Error</span>') + '</td><td>' + issueHtml(x) + '</td></tr>').join('') + '</tbody></table></div>' +
      '<div class="f" id="ci-why" hidden style="margin-top:10px"><label for="ci-reason">Reason for importing the customers marked "Import anyway" <span class="req">*</span></label><input id="ci-reason" maxlength="300" placeholder="e.g. Different legal entity of the same group"><div class="err"></div></div>';
    const bad = rows.filter((x) => x.status !== 'ok');
    foot.innerHTML = '<button class="btn" data-close>Cancel</button><span class="grow"></span>' + (bad.length ? '<button class="btn" id="ci-err">' + icon('download') + 'Download error report</button>' : '') + '<button class="btn primary" id="ci-go">Import</button>';
    $$('[data-close]', foot).forEach((b) => b.onclick = m.close);
    const upd = () => { const n = canGo(), b = $('#ci-go', foot); b.textContent = n ? 'Import ' + n + ' customer' + (n === 1 ? '' : 's') : 'Nothing to import'; b.disabled = !n; $('#ci-why', body).hidden = !Object.keys(approve).length; };
    $$('.ci-ck', body).forEach((c) => c.onchange = () => { if (c.checked) approve[c.dataset.row] = 1; else delete approve[c.dataset.row]; upd(); });
    const eb = $('#ci-err', foot); if (eb) eb.onclick = () => cuxErrorReport(bad.map((x) => ({ row: x.row, name: x.customer.customer_name, city: x.customer.city, phone: x.customer.phone, gstin: x.customer.gstin, result: x.status === 'error' ? 'Error' : 'Needs review', reason: x.errors.concat(x.warnings).map((e) => e.message).join(' ') })), file);
    upd();
    $('#ci-go', foot).onclick = async (ev) => {
      const reason = ($('#ci-reason', body).value || '').trim(), allow = Object.keys(approve).map(Number);
      if (allow.length && reason.length < 5) { const f = $('#ci-why', body); f.classList.add('bad'); $('.err', f).textContent = 'Enter a reason (at least 5 characters).'; return; }
      ev.currentTarget.disabled = true; ev.currentTarget.textContent = 'Importing…';
      let res; try { res = await api('customers.import.confirm', { rows: parsed.rows, allow, allow_reason: reason, file_name: file }); } catch (e) { toast(e.message, 'err'); upd(); return; }
      S.customers = null; done(res, rows);
    };
  };
  const done = (res, checked) => {
    const by = {}; checked.forEach((x) => { by[x.row] = x; });
    body.innerHTML = '<div class="banner ' + (res.summary.created ? 'ok' : 'warn') + '"><div><b>' + res.summary.created + ' customer' + (res.summary.created === 1 ? '' : 's') + ' imported.</b>' + (res.summary.skipped ? ' ' + res.summary.skipped + ' row' + (res.summary.skipped === 1 ? '' : 's') + ' not imported.' : '') + (res.summary.exceptions ? ' ' + res.summary.exceptions + ' approved despite a warning (recorded in the audit trail).' : '') + '</div></div>' +
      (res.created.length ? '<h4 style="margin:12px 0 4px">Created</h4><div class="small">' + res.created.slice(0, 50).map((c) => '<span class="mono">' + esc(c.customer_id) + '</span> ' + esc(c.customer_name)).join('<br>') + (res.created.length > 50 ? '<br>…and ' + (res.created.length - 50) + ' more' : '') + '</div>' : '') +
      (res.skipped.length ? '<h4 style="margin:12px 0 4px">Not imported</h4><div class="small">' + res.skipped.slice(0, 50).map((s) => 'Row ' + s.row + ': ' + esc(s.reason)).join('<br>') + '</div>' : '');
    foot.innerHTML = (res.skipped.length ? '<button class="btn" id="ci-err2">' + icon('download') + 'Download error report</button>' : '') + '<span class="grow"></span><button class="btn primary" id="ci-close">Close</button>';
    const e2 = $('#ci-err2', foot); if (e2) e2.onclick = () => cuxErrorReport(res.skipped.map((s) => { const x = by[s.row] || { customer: {} }; return { row: s.row, name: x.customer.customer_name || '', city: x.customer.city || '', phone: x.customer.phone || '', gstin: x.customer.gstin || '', result: 'Not imported', reason: s.reason }; }), file);
    $('#ci-close', foot).onclick = () => { m.close(); if (onDone) onDone(); };
  };
  step1();
}
