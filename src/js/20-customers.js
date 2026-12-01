'use strict';
/* ---------- Customer List ---------- */
const CUS = { q: '', status: 'Active', city: '', tbl: {}, sel: {} };

if (!ICONS.pause) ICONS.pause = '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>';
async function pageCustomers(root) {
  const canSave = can('customers.save'), canDel = can('customers.delete'), sup = isSuper();
  root.innerHTML = pageHead('Customer List', 'Customer master. The fixed rate per CBM is applied automatically when an order is punched.',
    (sup ? '<button class="btn" id="cu-deleted">' + icon('trash') + 'Deleted Customers</button>' : '') + '<button class="btn" id="cu-tpl">' + icon('download') + 'Download Import Template</button><button class="btn" id="cu-exp">' + icon('download') + 'Export Excel</button>' + (canSave ? '<button class="btn" id="cu-imp">' + icon('upload') + 'Import Excel</button><button class="btn primary" id="cu-add">' + icon('plus') + 'Add Customer</button>' : '')) +
    '<div id="cu-kpi"></div><div class="panel cu-filters"><div class="toolbar"><div class="f wide"><label for="cu-q">Search</label><div class="cu-search">' + icon('search') + '<input id="cu-q" type="search" placeholder="Customer, brand, city, contact, phone, GSTIN, account no." autocomplete="off" value="' + esc(CUS.q) + '"></div></div>' +
    '<div class="f"><label for="cu-city">City</label><select id="cu-city"><option value="">All Cities</option></select></div>' +
    '<div class="f"><label for="cu-st">Status</label><select id="cu-st">' + ['Active', 'Inactive', 'All'].map((x) => '<option' + (x === CUS.status ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div></div></div>' +
    (canDel ? BD.bar() : '') + '<div id="cu-body" class="loading">Loading…</div>';
  const ph0 = $('.page-head', root); if (ph0) ph0.classList.add('cu-head');
  let rows;
  try { rows = await loadCustomers(true); } catch (e) { $('#cu-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const cities = Array.from(new Set(S.customers.map((c) => c.city).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  $('#cu-city', root).innerHTML = '<option value="">All Cities</option>' + cities.map((c) => '<option' + (c === CUS.city ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
  const kpi = () => { const all = S.customers, act = all.filter((c) => c.status === 'Active').length;
    $('#cu-kpi', root).innerHTML = '<div class="cu-cards">' + kpiCard({ icon: 'users', label: 'Total Customers', value: all.length, cls: 'sd-t-teal' }) + kpiCard({ icon: 'checkc', label: 'Active Customers', value: act, tone: 'green', cls: 'sd-t-green' }) + kpiCard({ icon: 'pause', label: 'Inactive Customers', value: all.length - act, tone: 'red', cls: 'sd-t-red' }) + '</div>'; };
  kpi();
  let list = [];
  const draw = () => {
    const q = norm(CUS.q), all = S.customers;
    list = all.filter((c) => (CUS.status === 'All' || c.status === CUS.status) && (!CUS.city || c.city === CUS.city) && (!q || norm([c.customer_id, c.customer_name, c.brand_name, c.city, c.contact_person, c.phone, c.gstin, c.email, c.has_account ? c.account_masked : ''].join(' ')).includes(q)));
    const body = $('#cu-body', root);
    if (canDel) { const ids = {}; list.forEach((c) => { ids[c.customer_id] = 1; }); Object.keys(CUS.sel).forEach((k) => { if (!ids[k]) delete CUS.sel[k]; }); }
    if (!all.length) { body.className = ''; body.innerHTML = '<div class="panel"><div class="empty"><b>No customers added yet</b>' + (canSave ? 'Add the first customer, or import a list from Excel.<br><br><button class="btn primary" id="cu-add2">' + icon('plus') + 'Add Customer</button>' : 'Ask an administrator or sales user to add customers.') + '</div></div>'; const b = $('#cu-add2', body); if (b) b.onclick = () => customerForm(); return; }
    const wrap = (k) => (c) => c[k] ? '<span class="cu-wrap" title="' + esc(c[k]) + '">' + esc(c[k]) + '</span>' : '<span class="muted">—</span>';
    const cols = [
      { key: 'customer_id', label: 'Customer ID', cls: 'mono nowrap cu-id' }, { key: 'customer_name', label: 'Customer Name', html: wrap('customer_name') }, { key: 'brand_name', label: 'Brand Name', html: wrap('brand_name') }, { key: 'city', label: 'City', html: wrap('city') },
      { key: 'contact_person', label: 'Contact Person', html: wrap('contact_person') }, { key: 'phone', label: 'Phone', cls: 'nowrap' }, { key: 'gstin', label: 'GST Number', cls: 'mono nowrap', html: (c) => c.gstin ? esc(c.gstin) : '<span class="muted">—</span>' },
      { key: 'account_masked', label: 'Account Number', cls: 'mono nowrap', html: (c) => c.has_account ? esc(c.account_masked) : '<span class="muted">—</span>' },
      { key: 'rate_per_cbm', label: 'Rate per CBM', num: true, html: (c) => '₹ ' + inr(c.rate_per_cbm, 2) }, { key: 'email', label: 'Email', html: wrap('email') },
      { key: 'status', label: 'Status', html: (c) => '<span class="pill ' + (c.status === 'Active' ? 'ok' : 'off') + '">' + esc(c.status) + '</span>' },
      { key: 'act', label: 'Actions', nosort: true, cls: 'act nowrap', html: (c) => '<button class="btn sm" data-view="' + esc(c.customer_id) + '" title="View all details" aria-label="View ' + esc(c.customer_name) + '">' + icon('eye') + 'View</button>' + (canSave ? ' <button class="btn sm cu-edit" data-edit="' + esc(c.customer_id) + '" title="Edit customer" aria-label="Edit ' + esc(c.customer_name) + '">' + icon('edit') + '<span class="cu-edl">Edit</span></button>' : '') }
    ];
    if (canDel) cols.unshift(BD.col(CUS.sel, (c) => c.customer_id, (c) => c.customer_name));
    const t = tableHtml(cols, list, { state: CUS.tbl, pageSize: 10, compact: true, noun: 'customer', labels: true });
    body.className = '';
    body.innerHTML = t.total ? '<div class="panel cu-card">' + t.html + '</div>' : '<div class="panel"><div class="empty"><b>No customers match</b>Change the search or the filters.</div></div>';
    bindTable(body, CUS.tbl, draw);
    if (canDel) { BD.head(body); BD.bind(body, { sel: CUS.sel, one: 'Customer', many: 'Customers' }); }
    $$('[data-edit]', body).forEach((b) => b.addEventListener('click', () => customerForm(S.customers.find((c) => c.customer_id === b.dataset.edit))));
    $$('[data-view]', body).forEach((b) => b.addEventListener('click', () => customerDetail(S.customers.find((c) => c.customer_id === b.dataset.view))));
  };
  draw();
  if (canDel) {
    $('#bd-clear', root).onclick = () => { CUS.sel = {}; draw(); };
    $('#bd-del', root).onclick = async () => {
      const ids = Object.keys(CUS.sel); if (!ids.length) return;
      const items = ids.map((id) => S.customers.find((c) => c.customer_id === id)).filter(Boolean).map((c) => ({ label: c.customer_name + (c.city ? ' · ' + c.city : ''), sub: c.order_count ? esc(c.order_count + ' sales order' + (c.order_count === 1 ? '' : 's')) + ' (kept)' : '' }));
      const r = await BD.confirmDelete({ title: 'Delete Selected Customers', one: 'customer', many: 'customers', items, ids, action: 'customers.delete', note: 'They are hidden from the list, not erased: their Sales Orders stay untouched and the Super Admin can restore them.' });
      if (!r) return;
      CUS.sel = {}; toast(r.deleted.length + ' customer' + (r.deleted.length === 1 ? '' : 's') + ' deleted (' + r.batch_ref + ')' + (r.skipped.length ? '; ' + r.skipped.length + ' skipped: ' + r.skipped.map((x) => x.reason).join(' ') : ''));
      try { await loadCustomers(true); } catch (e) { toast(e.message, 'err'); } kpi(); draw();
    };
  }
  const dv = $('#cu-deleted', root); if (dv) dv.onclick = () => BD.deletedView('customers', async () => { try { await loadCustomers(true); } catch (e) { /* shown on next load */ } kpi(); draw(); });
  $('#cu-q', root).addEventListener('input', debounce((e) => { CUS.q = e.target.value; CUS.tbl.page = 1; draw(); }, 150));
  $('#cu-st', root).addEventListener('change', (e) => { CUS.status = e.target.value; CUS.tbl.page = 1; draw(); });
  $('#cu-city', root).addEventListener('change', (e) => { CUS.city = e.target.value; CUS.tbl.page = 1; draw(); });
  const add = $('#cu-add', root); if (add) add.onclick = () => customerForm();
  const imp = $('#cu-imp', root); if (imp) imp.onclick = () => customerImport(() => route());
  $('#cu-tpl', root).onclick = cuxTemplate; $('#cu-exp', root).onclick = () => cuxExport(null);
}

/** Read-only view of every field of one customer. */
function customerDetail(c) {
  if (!c) return; const row = (l, v) => '<div class="f"><div class="lbl">' + esc(l) + '</div><div>' + (v === '' || v == null ? '<span class="muted">—</span>' : esc(v)) + '</div></div>';
  const m = openModal('<div class="dialog-h"><h2>' + esc(c.customer_name) + ' <span class="muted mono small">' + esc(c.customer_id) + '</span></h2></div><div class="dialog-b"><div class="grid" id="cv">' +
    row('Brand', c.brand_name) + row('City', c.city) + row('Contact person', c.contact_person) + row('Phone', c.phone) + row('Email', c.email) + row('GST number', c.gstin) + row('Rate per CBM (₹)', inr(c.rate_per_cbm, 2)) + row('Account number', c.has_account ? c.account_masked : '') +
    row('Billing address', c.billing_address) + row('Delivery address', c.delivery_address) + row('Payment terms', c.payment_terms) + row('Status', c.status) + row('Created', c.created_by + ', ' + fmtTs(c.created_at)) + row('Last updated', c.updated_by + ', ' + fmtTs(c.updated_at)) +
    '</div></div><div class="dialog-f"><button class="btn" data-close>Close</button>' + (can('customers.save') ? '<button class="btn primary" id="cv-edit">' + icon('edit') + 'Edit</button>' : '') + '</div>', { wide: true });
  const e = $('#cv-edit', m.el); if (e) e.onclick = () => { m.close(); customerForm(c); };
}

/** Add / edit dialog. After saving, `onSaved(customer)` runs (used by the order form's quick-add too). */
function customerForm(c, onSaved) {
  const edit = !!c; c = c || {};
  const admin = isAdmin();
  const m = openModal('<div class="dialog-h"><h2>' + (edit ? 'Edit customer ' + esc(c.customer_id) : 'Add customer') + '</h2></div><div class="dialog-b"><div class="grid" id="cf">' +
    fld('Customer name', 'customer_name', c.customer_name, { req: 1, max: 200, cls: 'span2' }) + fld('Brand name', 'brand_name', c.brand_name, { max: 120 }) + fld('City', 'city', c.city, { req: 1, max: 100 }) +
    fld('Contact person', 'contact_person', c.contact_person, { max: 120 }) + fld('Phone number', 'phone', c.phone, { req: 1, max: 40, inputmode: 'tel' }) +
    fld('GST number', 'gstin', c.gstin, { max: 15, hint: '15 characters, e.g. 06ABCDE1234F1Z5', attrs: 'style="text-transform:uppercase"' }) +
    fld('Email ID', 'email', c.email, { max: 200, type: 'email' }) + fld('Rate fixed per CBM (₹)', 'rate_per_cbm', c.rate_per_cbm == null ? '' : c.rate_per_cbm, { req: 1, inputmode: 'decimal', hint: 'Applied automatically on every new order for this customer.' }) +
    (admin ? '<div class="f span2" data-field="account_number"><label for="f-account_number">Account number</label><div class="row" style="flex-wrap:nowrap"><input id="f-account_number" data-f="account_number" inputmode="numeric" autocomplete="off" maxlength="20" placeholder="' + (c.has_account ? 'Saved ' + esc(c.account_masked) + ' — leave blank to keep' : 'Bank account number (optional)') + '">' +
      (c.has_account ? '<button class="btn sm" type="button" id="cf-show">' + icon('eye') + 'Show</button><button class="btn sm danger" type="button" id="cf-clear">Remove</button>' : '') + '</div><div class="hint" id="cf-acct">Stored encrypted. Only administrators can see or change it.</div><div class="err"></div></div>'
      : '<div class="f span2"><div class="lbl">Account number</div><div class="hint">' + (c.has_account ? 'Saved (' + esc(c.account_masked) + '). ' : '') + 'Only an administrator can view or change bank account numbers.</div></div>') +
    fld('Billing address', 'billing_address', c.billing_address, { type: 'textarea', max: 500, cls: 'span2' }) + fld('Delivery address', 'delivery_address', c.delivery_address, { type: 'textarea', max: 500, cls: 'span2' }) + fld('Payment terms', 'payment_terms', c.payment_terms, { max: 500, ph: 'e.g. 30 days from invoice' }) +
    (edit && admin ? fld('Status', 'status', c.status, { type: 'select', options: ['Active', 'Inactive'], blank: false }) : '') +
    '</div><div class="banner crit" id="cf-msg" hidden style="margin-top:10px"></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cf-save">' + icon('save') + (edit ? 'Save changes' : 'Add customer') + '</button></div>', { wide: true, locked: true });
  const root = m.el; let removeAcct = false, warned = false;
  root.addEventListener('input', (e) => { if (warned && e.target.matches && e.target.matches('[data-f]')) { warned = false; const sb = $('#cf-save', root); if (sb) sb.innerHTML = icon('save') + (edit ? 'Save changes' : 'Add customer'); const b = $('#cf-msg', root); b.hidden = true; b.className = 'banner crit'; } });
  const sh = $('#cf-show', root);
  if (sh) sh.onclick = async () => { const r = await tryApi('customers.revealAccount', { customer_id: c.customer_id }); if (r) { $('#cf-acct', root).innerHTML = 'Account number: <b class="mono">' + esc(r.account_number) + '</b> <span class="muted">(this view was recorded in the audit trail)</span>'; } };
  const cl = $('#cf-clear', root);
  if (cl) cl.onclick = async () => { if (await confirmDialog('Remove account number', 'The saved account number for this customer will be deleted. This is recorded in the audit trail.', 'Remove', true)) { removeAcct = true; $('#cf-acct', root).textContent = 'The saved number will be removed when you save.'; } };
  $('#cf-save', root).onclick = async (ev) => {
    const btn = ev.currentTarget; clearErrors(root); $('#cf-msg', root).hidden = true;
    const o = { customer_name: val(root, 'customer_name'), brand_name: val(root, 'brand_name'), city: val(root, 'city'), contact_person: val(root, 'contact_person'), phone: val(root, 'phone'),
      gstin: val(root, 'gstin').toUpperCase(), email: val(root, 'email'), rate_per_cbm: val(root, 'rate_per_cbm'), billing_address: val(root, 'billing_address'), delivery_address: val(root, 'delivery_address'), payment_terms: val(root, 'payment_terms') };
    if (edit) { o.customer_id = c.customer_id; o.expected_version = c.version; if (admin) o.status = val(root, 'status'); }
    if (admin) { const a = val(root, 'account_number').trim(); if (a) o.account_number = a; else if (removeAcct) o.account_number = ''; }
    const errs = VGS.validateCustomer(o, admin).filter((e) => e.path !== 'rate_per_cbm' || true);
    if (errs.length) { showErrors(root, errs); return; }
    btn.disabled = true;
    if (!warned) {                                   // SAL-002: look for blocks and look-alikes before saving
      let ck = null; try { ck = await api('customers.check', { customer: { customer_id: edit ? c.customer_id : '', customer_name: o.customer_name, city: o.city, phone: o.phone, gstin: o.gstin } }); } catch (e) { ck = null; }
      if (ck && ck.blocks.length) { btn.disabled = false; const b = $('#cf-msg', root); b.innerHTML = '<div><b>Cannot save: this looks like a customer that already exists.</b>' + ck.blocks.map((x) => '<div>' + esc(x.message) + '</div>').join('') + '</div>'; b.hidden = false; return; }
      if (ck && ck.warns.length) { btn.disabled = false; warned = true; btn.innerHTML = icon('save') + 'Save anyway'; const b = $('#cf-msg', root); b.className = 'banner warn'; b.innerHTML = '<div><b>Possible duplicate. Please check before saving.</b>' + ck.warns.map((x) => '<div>' + esc(x.message) + '</div>').join('') + '<div class="small" style="margin-top:6px">If this is a different customer, press Save anyway. Customers are never merged automatically.</div></div>'; b.hidden = false; return; }
    }
    try {
      const r = await api('customers.save', { customer: o });
      S.customers = null; m.close(); toast(edit ? 'Customer updated' : 'Customer ' + r.customer.customer_id + ' added');
      if (onSaved) onSaved(r.customer); else if (location.hash === '#sales/customers') route();
    } catch (e) {
      btn.disabled = false;
      if (e.code === 'VALIDATION') { const loose = showErrors(root, e.details); if (loose.length || !e.details) { const b = $('#cf-msg', root); b.textContent = loose.join(' ') || e.message; b.hidden = false; } }
      else { const b = $('#cf-msg', root); b.textContent = e.message; b.hidden = false; }
    }
  };
}
