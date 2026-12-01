'use strict';
/* ---------- Customer List ---------- */
const CUS = { q: '', status: 'Active', tbl: {} };

async function pageCustomers(root) {
  root.innerHTML = pageHead('Customer List', 'Party master. The fixed rate per CBM is applied automatically when an order is punched.',
    can('customers.save') ? '<button class="btn primary" id="cu-add">' + icon('plus') + 'Add customer</button>' : '') +
    '<div class="toolbar"><div class="f wide"><label for="cu-q">Search</label><input id="cu-q" type="search" placeholder="Name, brand, city, GSTIN, phone, ID" value="' + esc(CUS.q) + '"></div>' +
    '<div class="f"><label for="cu-st">Status</label><select id="cu-st">' + ['Active', 'Inactive', 'All'].map((x) => '<option' + (x === CUS.status ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div></div>' +
    '<div id="cu-body" class="loading">Loading…</div>';
  let rows;
  try { rows = await loadCustomers(true); } catch (e) { $('#cu-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const draw = () => {
    const q = norm(CUS.q), all = S.customers;
    const list = all.filter((c) => (CUS.status === 'All' || c.status === CUS.status) && (!q || norm([c.customer_id, c.customer_name, c.brand_name, c.city, c.contact_person, c.phone, c.gstin, c.email].join(' ')).includes(q)));
    const body = $('#cu-body', root);
    if (!all.length) { body.className = ''; body.innerHTML = '<div class="panel"><div class="empty"><b>No customers added yet</b>' + (can('customers.save') ? 'Add the first customer to start punching orders.<br><br><button class="btn primary" id="cu-add2">' + icon('plus') + 'Add customer</button>' : 'Ask an administrator or sales user to add customers.') + '</div></div>'; const b = $('#cu-add2', body); if (b) b.onclick = () => customerForm(); return; }
    const cols = [
      { key: 'customer_id', label: 'ID', cls: 'mono nowrap' }, { key: 'customer_name', label: 'Customer' }, { key: 'brand_name', label: 'Brand' }, { key: 'city', label: 'City' },
      { key: 'contact_person', label: 'Contact' }, { key: 'phone', label: 'Phone', cls: 'nowrap' }, { key: 'gstin', label: 'GST number', cls: 'mono nowrap' },
      { key: 'account_masked', label: 'Account no.', cls: 'mono nowrap', html: (c) => c.has_account ? esc(c.account_masked) : '<span class="muted">—</span>' },
      { key: 'rate_per_cbm', label: 'Rate ₹/CBM', num: true, html: (c) => inr(c.rate_per_cbm, 2) }, { key: 'email', label: 'Email' },
      { key: 'status', label: 'Status', html: (c) => '<span class="pill ' + (c.status === 'Active' ? 'ok' : 'warn') + '">' + esc(c.status) + '</span>' },
      { key: 'act', label: '', nosort: true, cls: 'act', html: (c) => can('customers.save') ? '<button class="btn sm" data-edit="' + esc(c.customer_id) + '">' + icon('edit') + 'Edit</button>' : '' }
    ];
    const t = tableHtml(cols, list, { state: CUS.tbl });
    body.className = '';
    body.innerHTML = t.total ? t.html : '<div class="panel"><div class="empty"><b>No customers match</b>Change the search or the status filter.</div></div>';
    bindTable(body, CUS.tbl, draw);
    $$('[data-edit]', body).forEach((b) => b.addEventListener('click', () => customerForm(S.customers.find((c) => c.customer_id === b.dataset.edit))));
  };
  draw();
  $('#cu-q', root).addEventListener('input', debounce((e) => { CUS.q = e.target.value; CUS.tbl.page = 1; draw(); }, 150));
  $('#cu-st', root).addEventListener('change', (e) => { CUS.status = e.target.value; CUS.tbl.page = 1; draw(); });
  const add = $('#cu-add', root); if (add) add.onclick = () => customerForm();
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
    (edit && admin ? fld('Status', 'status', c.status, { type: 'select', options: ['Active', 'Inactive'], blank: false }) : '') +
    '</div><div class="banner crit" id="cf-msg" hidden style="margin-top:10px"></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cf-save">' + icon('save') + (edit ? 'Save changes' : 'Add customer') + '</button></div>', { wide: true, locked: true });
  const root = m.el; let removeAcct = false;
  const sh = $('#cf-show', root);
  if (sh) sh.onclick = async () => { const r = await tryApi('customers.revealAccount', { customer_id: c.customer_id }); if (r) { $('#cf-acct', root).innerHTML = 'Account number: <b class="mono">' + esc(r.account_number) + '</b> <span class="muted">(this view was recorded in the audit trail)</span>'; } };
  const cl = $('#cf-clear', root);
  if (cl) cl.onclick = async () => { if (await confirmDialog('Remove account number', 'The saved account number for this customer will be deleted. This is recorded in the audit trail.', 'Remove', true)) { removeAcct = true; $('#cf-acct', root).textContent = 'The saved number will be removed when you save.'; } };
  $('#cf-save', root).onclick = async (ev) => {
    const btn = ev.currentTarget; clearErrors(root); $('#cf-msg', root).hidden = true;
    const o = { customer_name: val(root, 'customer_name'), brand_name: val(root, 'brand_name'), city: val(root, 'city'), contact_person: val(root, 'contact_person'), phone: val(root, 'phone'),
      gstin: val(root, 'gstin').toUpperCase(), email: val(root, 'email'), rate_per_cbm: val(root, 'rate_per_cbm') };
    if (edit) { o.customer_id = c.customer_id; o.expected_version = c.version; if (admin) o.status = val(root, 'status'); }
    if (admin) { const a = val(root, 'account_number').trim(); if (a) o.account_number = a; else if (removeAcct) o.account_number = ''; }
    const errs = VGS.validateCustomer(o, admin).filter((e) => e.path !== 'rate_per_cbm' || true);
    if (errs.length) { showErrors(root, errs); return; }
    btn.disabled = true;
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
