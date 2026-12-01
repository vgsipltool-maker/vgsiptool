'use strict';
/* ---------- Administration: users and roles, company settings, audit trail, password ---------- */
async function pageUsers(root) {
  root.innerHTML = pageHead('Users & roles', 'Who can sign in and what they can do.', '<button class="btn primary" id="us-add">' + icon('plus') + 'Add user</button>') + '<div id="us-body" class="loading">Loading…</div>';
  let r; try { r = await api('users.list'); } catch (e) { $('#us-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const body = $('#us-body', root); body.className = '';
  body.innerHTML = '<div class="tbl-wrap"><table class="t"><thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead><tbody>' +
    r.users.map((u) => '<tr><td class="mono">' + esc(u.user_id) + '</td><td>' + esc(u.name) + '</td><td>' + esc(u.email) + '</td><td>' + esc(u.role) + '</td><td><span class="pill ' + (u.status === 'Active' ? 'ok' : 'warn') + '">' + esc(u.status) + '</span></td><td>' + fmtTs(u.last_login) + '</td><td class="act"><button class="btn sm" data-u="' + esc(u.user_id) + '">' + icon('edit') + 'Edit</button></td></tr>').join('') + '</tbody></table></div>' +
    '<div class="panel" style="margin-top:14px"><div class="ph"><h3>Roles</h3></div><div class="pb">' + r.roles.map((x) => '<p><b>' + esc(x.role) + '</b> — ' + esc(x.description) + '</p>').join('') + '</div></div>';
  const open = (u) => userForm(u, r.roles, () => pageUsers(root));
  $('#us-add', root).onclick = () => open(null);
  $$('[data-u]', body).forEach((b) => b.onclick = () => open(r.users.find((u) => u.user_id === b.dataset.u)));
}
function userForm(u, roles, done) {
  const edit = !!u; u = u || {};
  const m = openModal('<div class="dialog-h"><h2>' + (edit ? 'Edit user' : 'Add user') + '</h2></div><div class="dialog-b"><div class="grid">' + fld('Name', 'name', u.name, { req: 1, max: 100 }) + fld('Email (sign-in)', 'email', u.email, { req: 1, type: 'email' }) +
    fld('Role', 'role', u.role, { type: 'select', options: roles.map((x) => x.role), blank: false, req: 1 }) + fld('Status', 'status', u.status || 'Active', { type: 'select', options: ['Active', 'Inactive'], blank: false }) +
    fld(edit ? 'New password (leave blank to keep)' : 'Temporary password', 'password', '', { type: 'password', req: !edit, hint: '8+ characters with letters and numbers. The person must change it at first sign-in.', cls: 'span2', attrs: 'autocomplete="new-password"' }) +
    '</div><div class="banner crit" id="uf-msg" hidden style="margin-top:10px"></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="uf-save">Save user</button></div>', { locked: true });
  $('#uf-save', m.el).onclick = async () => {
    clearErrors(m.el); const o = { name: val(m.el, 'name'), email: val(m.el, 'email'), role: val(m.el, 'role'), status: val(m.el, 'status'), password: val(m.el, 'password') }; if (edit) o.user_id = u.user_id;
    try { await api('users.save', { user: o }); m.close(); toast('User saved'); done(); } catch (e) { const loose = showErrors(m.el, e.details); const b = $('#uf-msg', m.el); if (!e.details || loose.length) { b.textContent = loose.join(' ') || e.message; b.hidden = false; } }
  };
}

async function pageSettings(root) {
  const st = S.meta.settings;
  root.innerHTML = pageHead('Company settings', 'Printed on the sales order, and the lists used on the order form.') + '<div class="panel"><div class="pb"><div class="grid" id="st">' +
    fld('Company name', 'company_name', st.company_name, { max: 300 }) + fld('Legal name (on the sales order)', 'company_legal_name', st.company_legal_name, { max: 300 }) + fld('Company GSTIN', 'company_gstin', st.company_gstin, { max: 15 }) +
    fld('Address (on the sales order)', 'company_address', st.company_address, { type: 'textarea', cls: 'span2' }) + fld('Phone', 'company_phone', st.company_phone, { max: 60 }) + fld('Email', 'company_email', st.company_email, { max: 200 }) +
    fld('Resin types offered', 'resin_types', st.resin_types.join('\n'), { type: 'textarea', rows: 4, hint: 'One per line. A type already used on saved orders can still be shown if removed here.' }) +
    fld('First sales order number of a year', 'order_start_number', st.order_start_number, { inputmode: 'numeric', hint: 'e.g. 1 gives VGS-SO-2026-0001. The sequence never goes backwards or repeats.' }) +
    '<div class="f full"><label><input type="checkbox" data-f="sales_update_specs"' + (st.sales_update_specs ? ' checked' : '') + '> Sales users may update saved model specifications</label></div>' +
    '<div class="f full"><label><input type="checkbox" data-f="sales_edit_others"' + (st.sales_edit_others ? ' checked' : '') + '> Sales users may revise orders created by other sales users</label></div></div>' +
    '<div class="row" style="margin-top:12px"><button class="btn primary" id="st-save">' + icon('save') + 'Save settings</button></div></div></div>';
  $('#st-save', root).onclick = async () => {
    const g = (k) => $('[data-f="' + k + '"]', root), o = {};
    ['company_name', 'company_legal_name', 'company_gstin', 'company_address', 'company_phone', 'company_email', 'resin_types', 'order_start_number'].forEach((k) => { o[k] = g(k).value; });
    o.sales_update_specs = g('sales_update_specs').checked; o.sales_edit_others = g('sales_edit_others').checked;
    try { const r = await api('settings.save', { settings: o }); S.meta = await api('meta.get'); toast(r.changed ? 'Settings saved' : 'Nothing changed'); renderChrome(); pageSettings(root); }
    catch (e) { const loose = showErrors(root, e.details); toast(loose.join(' ') || e.message, 'err'); }
  };
}

const AU = { ref: '', limit: 200 };
async function pageAudit(root) {
  root.innerHTML = pageHead('Audit trail', 'Every change, who made it, when, and why. Entries are chained so any edit made outside the app is detected.', '<button class="btn" id="au-ver">Verify the chain</button>') +
    '<div class="toolbar"><div class="f wide"><label for="au-ref">Reference (order, customer or spec ID)</label><input id="au-ref" type="search" value="' + esc(AU.ref) + '" placeholder="e.g. VGS-SO-2026-0001"></div><div class="f"><label for="au-lim">Show</label><select id="au-lim">' + [100, 200, 500, 1000].map((n) => '<option' + (n === AU.limit ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div></div><div id="au-v"></div><div id="au-body" class="loading">Loading…</div>';
  const load = async () => {
    const box = $('#au-body', root);
    try {
      const r = await api('audit.list', { ref_id: AU.ref, limit: AU.limit }); box.className = '';
      box.innerHTML = r.rows.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>#</th><th>When</th><th>User</th><th>Module</th><th>Action</th><th>Reference</th><th>Field</th><th>Before</th><th>After</th><th>Reason</th></tr></thead><tbody>' +
        r.rows.map((a) => '<tr><td class="mono">' + esc(a.seq) + '</td><td class="nowrap">' + fmtTs(a.timestamp) + '</td><td>' + esc(a.user_name) + '<div class="small muted">' + esc(a.role) + '</div></td><td>' + esc(a.module) + '</td><td class="mono small">' + esc(a.action) + '</td><td class="mono small">' + esc(a.ref_id) + '</td><td>' + esc(a.field) + '</td><td>' + esc(a.previous_value) + '</td><td>' + esc(a.new_value) + '</td><td>' + esc(a.reason) + '</td></tr>').join('') + '</tbody></table></div><div class="pager"><span>' + r.rows.length + ' of ' + r.total + ' entries (newest first)</span></div>'
        : '<div class="panel"><div class="empty"><b>No audit entries</b>Nothing matches.</div></div>';
    } catch (e) { box.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; }
  };
  load();
  $('#au-ref', root).oninput = debounce((e) => { AU.ref = e.target.value.trim(); load(); }, 300);
  $('#au-lim', root).onchange = (e) => { AU.limit = Number(e.target.value); load(); };
  $('#au-ver', root).onclick = async () => { const r = await tryApi('audit.verify'); if (r) $('#au-v', root).innerHTML = '<div class="banner ' + (r.ok ? 'ok' : 'crit') + '" style="margin-bottom:10px">' + esc(r.message) + '</div>'; };
}

function pagePassword(root, forced) {
  root.innerHTML = pageHead('Change password', forced ? 'You must set a new password before continuing.' : '') + '<div class="panel" style="max-width:460px"><div class="pb stack">' +
    fld('Current password', 'current', '', { type: 'password', attrs: 'autocomplete="current-password"' }) + fld('New password', 'next', '', { type: 'password', hint: '8+ characters with letters and numbers.', attrs: 'autocomplete="new-password"' }) + fld('Repeat new password', 'again', '', { type: 'password', attrs: 'autocomplete="new-password"' }) +
    '<div><button class="btn primary" id="pw-save">Change password</button></div></div></div>';
  $('#pw-save', root).onclick = async () => {
    clearErrors(root); const cur = val(root, 'current'), nx = val(root, 'next');
    if (nx !== val(root, 'again')) { showErrors(root, [{ path: 'again', message: 'The two passwords do not match.' }]); return; }
    try { await api('auth.changePassword', { current: cur, next: nx }); S.user.must_change_password = false; toast('Password changed'); location.hash = '#sales/customers'; route(); }
    catch (e) { showErrors(root, [{ path: e.code === 'AUTH_FAILED' ? 'current' : 'next', message: e.message }]); }
  };
}
