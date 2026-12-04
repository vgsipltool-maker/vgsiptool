'use strict';
/* ---------- Settings > User & Access Management (Super Admin only) and the invitation activation screen ---------- */
const ACC_LV = { v: 'View', c: 'Create', e: 'Edit', x: 'Export / Download', r: 'Cancel / Reverse', d: 'Delete' };
const ACC_ACT = ['c', 'e', 'x', 'r', 'd'];
const ACC_STATUS_CLS = { Active: 'ok', Invited: '', Suspended: 'warn', Deactivated: 'bad', Archived: 'bad' };
const accSort = (lv) => 'vcexr'.split('').filter((l) => String(lv || '').indexOf(l) >= 0).join('');
const accClean = (p) => { const o = {}; Object.keys(p || {}).forEach((k) => { const v = accSort(p[k]); if (v) o[k] = v.indexOf('v') >= 0 ? v : 'v' + v; }); return o; };

async function pageAccess(root) {
  root.innerHTML = pageHead('User & Access Management', 'Only you decide who can sign in, which screens each person sees and what they can do there.', '<button class="btn" id="ac-net">Network access</button><button class="btn" id="ac-tpl">Permission templates</button><button class="btn primary" id="ac-add">' + icon('plus') + 'Add user</button>') + '<div id="ac-body" class="loading">Loading…</div>';
  let d, tree; try { [d, tree] = await Promise.all([api('access.users.list'), api('access.tree')]); } catch (e) { $('#ac-body', root).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
  const body = $('#ac-body', root); body.className = '';
  const legacy = d.users.filter((u) => u.legacy);
  const again = () => pageAccess(root);
  body.innerHTML = (legacy.length ? '<div class="banner warn" id="ac-leg"><b>' + legacy.length + ' account' + (legacy.length > 1 ? 's use' : ' uses') + ' the old role-based access.</b> They keep exactly what their role allowed until you convert them. Converting never gives anyone more than before, and you can then adjust each person individually. <button class="btn" id="ac-conv" style="margin-left:8px">Convert to individual access</button></div>' : '') +
    '<div class="tbl-wrap"><table class="t acc-t"><thead><tr><th>Employee</th><th>Email</th><th>Department / Designation</th><th>Status</th><th>Last login</th><th>Assigned modules</th><th></th></tr></thead><tbody>' +
    d.users.map((u) => '<tr data-u="' + esc(u.user_id) + '"><td><b>' + esc(u.name) + '</b>' + (u.is_super ? ' <span class="pill ok">Super Admin</span>' : '') + (u.legacy ? ' <span class="pill warn" title="Uses the old role-based access">old role</span>' : '') + '</td><td>' + esc(u.email) + '</td><td>' + esc(u.designation || '—') + '</td>' +
      '<td><span class="pill ' + (ACC_STATUS_CLS[u.status] || '') + '">' + esc(u.status) + '</span></td><td class="nowrap">' + (u.last_login ? fmtTs(u.last_login) : '—') + '</td><td class="acc-mods">' + esc(u.is_super ? 'Everything' : (u.modules || '') || 'None') + '</td>' +
      '<td class="act nowrap">' + (u.is_super ? '' : '<button class="btn sm" data-a="edit">Edit access</button>') + '<button class="btn sm" data-a="act">View activity</button>' + (u.is_super ? '' : '<button class="btn sm" data-a="pw">Set password</button>') +
      (u.is_super ? '' : (u.status === 'Invited' ? '<button class="btn sm" data-a="resend">Resend invite</button>' : '') + (u.status === 'Active' ? '<button class="btn sm" data-a="susp">Suspend</button>' : '') + (u.status === 'Suspended' || u.status === 'Deactivated' || u.status === 'Archived' ? '<button class="btn sm" data-a="react">Reactivate</button>' : '') + (u.status !== 'Deactivated' && u.status !== 'Archived' ? '<button class="btn sm danger" data-a="deact">Deactivate</button>' : '') + (u.status === 'Deactivated' ? '<button class="btn sm danger" data-a="archive">Archive</button>' : '')) + '</td></tr>').join('') +
    '</tbody></table></div><p class="muted small">Only you can add people. Nobody can register themselves, and a typed-in email never grants access. Every change on this page is recorded in the audit trail.</p>';
  $('#ac-add', root).onclick = () => accEditor(tree, d.templates, null, again);
  $('#ac-tpl', root).onclick = () => accTemplates(tree, d.templates, again);
  $('#ac-net', root).onclick = () => accNetwork(again);
  if ($('#ac-conv', root)) $('#ac-conv', root).onclick = () => accConfirm('Convert ' + legacy.length + ' account(s)?', '<p>Each person keeps the access their old role gave them, now written as individual permissions: <b>' + legacy.map((u) => esc(u.name)).join(', ') + '</b>.</p><p class="muted small">A few shared helper functions that the old role could not call stay blocked for them, so no one ends up with more than before. Some read-only screens that the old role could only partly use may need to be granted again by you.</p>', 'Convert', async () => { const r = await api('access.migrate', {}); toast(r.converted + ' account(s) converted'); again(); });
  $$('[data-a]', body).forEach((b) => b.onclick = async () => {
    const id = b.closest('tr').dataset.u, u = d.users.find((x) => x.user_id === id), a = b.dataset.a;
    if (a === 'edit') return accEditor(tree, d.templates, u, again);
    if (a === 'act') return accActivity(u);
    if (a === 'pw') return accSetPassword(u, again);
    const call = async (fn, msg) => { try { await fn(); toast(msg); again(); } catch (e) { toast(e.message, 'err'); } };
    if (a === 'resend') return call(async () => { const r = await api('access.users.resend', { user_id: id }); accInviteNote(r, u.email); }, 'Invitation sent again');
    if (a === 'react') return call(() => api('access.users.setStatus', { user_id: id, status: 'Active' }), u.name + ' reactivated');
    if (a === 'susp') return accConfirm('Suspend ' + esc(u.name) + '?', '<p>They are signed out at once and cannot sign in until you reactivate them. Their permissions are kept.</p>', 'Suspend', () => call(() => api('access.users.setStatus', { user_id: id, status: 'Suspended' }), u.name + ' suspended'));
    if (a === 'deact') return accConfirm('Deactivate ' + esc(u.name) + '?', '<p>They lose access immediately, including any open session. You can reactivate the account later.</p>', 'Deactivate', () => call(() => api('access.users.setStatus', { user_id: id, status: 'Deactivated' }), u.name + ' deactivated'), true);
    if (a === 'archive') return accConfirm('Archive ' + esc(u.name) + '?', '<p>They will remain in the records and audit trail, but will be hidden as an archived account and cannot sign in until reactivated.</p>', 'Archive', () => call(() => api('access.users.setStatus', { user_id: id, status: 'Archived' }), u.name + ' archived'), true);
  });
}

/** Network access (Super Admin only): which networks members may sign in from. The owner is never restricted. */
async function accNetwork(done) {
  let d; try { d = await api('access.network.get'); } catch (e) { return toast(e.message, 'err'); }
  const rows = d.allowed.map((r) => ({ cidr: r.cidr, label: r.label || '' })), mine = d.your_ip ? String(d.your_ip).replace(/^::ffff:/i, '') : '';
  const blocked = d.recent_blocked && d.recent_blocked.length
    ? '<details style="margin-top:12px"><summary><b>Refused recently (' + d.recent_blocked.length + ')</b></summary><div class="tbl-wrap"><table class="t"><thead><tr><th>When</th><th>Address</th><th>Who</th><th>Tries</th></tr></thead><tbody>' +
      d.recent_blocked.map((x) => '<tr><td class="nowrap">' + fmtTs(x.at) + '</td><td>' + esc(x.ip || 'unknown') + '</td><td>' + esc(x.who || '—') + '</td><td>' + esc(x.count || 1) + '</td></tr>').join('') + '</tbody></table></div><p class="muted small">The last six hours. If a person is refused by mistake, ask them for the address they are on and add it above.</p></details>'
    : '<p class="muted small" style="margin-top:12px">Nobody has been refused in the last six hours.</p>';
  const m = openModal('<div class="dialog-h"><h2>Network access</h2></div><div class="dialog-b">' +
    '<p class="muted small">Choose the networks people may sign in from (an office, the factory, a VPN). Anyone on another network is refused, both at sign-in and on every click, so a session cannot be carried elsewhere. <b>You are never restricted</b>, so a wrong entry cannot lock you out.</p>' +
    '<div class="banner" id="nw-me">' + (mine ? 'The address you are on right now: <b>' + esc(mine) + '</b>' : 'The server could not see your address.') + '</div>' +
    '<label style="display:flex;gap:8px;align-items:center;margin:12px 0"><input type="checkbox" id="nw-on"' + (d.enforce ? ' checked' : '') + '> <b>Only allow members to sign in from the networks below</b></label>' +
    '<div id="nw-rows"></div><div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0"><button class="btn sm" id="nw-add" type="button">+ Add a network</button>' + (mine ? '<button class="btn sm" id="nw-mine" type="button">Add my current address</button>' : '') + '</div>' +
    '<p class="muted small">One address (<code>203.0.113.7</code>) or a range (<code>203.0.113.0/24</code>); IPv4 and IPv6 both work. A home connection may change its address now and then; a fixed office address is best.</p>' + blocked +
    '<div class="banner crit" id="nw-e" hidden style="margin-top:10px"></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="nw-go">Save</button></div>', { wide: true });
  const draw = () => {
    $('#nw-rows', m.el).innerHTML = rows.length ? rows.map((r, i) => '<div data-i="' + i + '" style="display:grid;grid-template-columns:1.2fr 1fr auto;gap:8px;margin-bottom:6px;align-items:start"><div class="f"><input type="text" data-k="cidr" value="' + esc(r.cidr) + '" placeholder="203.0.113.0/24" maxlength="60" autocomplete="off"><div class="err"></div></div><div class="f"><input type="text" data-k="label" value="' + esc(r.label) + '" placeholder="Label, e.g. Factory" maxlength="60" autocomplete="off"></div><button class="btn sm" data-del type="button">Remove</button></div>').join('') : '<p class="muted">No network added yet.</p>';
    $$('[data-i]', m.el).forEach((row) => { const i = Number(row.dataset.i); $$('input', row).forEach((inp) => { inp.oninput = () => { rows[i][inp.dataset.k] = inp.value; }; }); $('[data-del]', row).onclick = () => { rows.splice(i, 1); draw(); }; });
  };
  draw();
  $('#nw-add', m.el).onclick = () => { rows.push({ cidr: '', label: '' }); draw(); const l = $$('[data-k="cidr"]', m.el); if (l.length) l[l.length - 1].focus(); };
  if ($('#nw-mine', m.el)) $('#nw-mine', m.el).onclick = () => { if (!rows.some((r) => r.cidr === mine)) rows.push({ cidr: mine, label: 'My current address' }); draw(); };
  const save = async () => {
    const err = $('#nw-e', m.el); err.hidden = true; $$('.f.bad', m.el).forEach((f) => { f.classList.remove('bad'); const x = $('.err', f); if (x) x.textContent = ''; });
    const b = $('#nw-go', m.el); b.disabled = true; const list = rows.filter((r) => r.cidr.trim()), on = !!$('#nw-on', m.el).checked;
    try { await api('access.network.save', { enforce: on, allowed: list }); m.close(); toast(on ? 'Network access saved: only the listed networks can sign in.' : 'Network access saved: members can sign in from anywhere.'); done(); }
    catch (e) {
      b.disabled = false;
      if (e.code === 'CONFIRM_REQUIRED') return accConfirm('Block everyone else?', '<p>No network is on the list, so <b>every member except you</b> would be refused until you add one. Do you want to continue?</p>', 'Yes, block them', async () => { await api('access.network.save', { enforce: true, allowed: [], confirm_empty: true }); m.close(); toast('Saved: only you can sign in until you add a network.'); done(); }, true);
      const loose = [];
      (e.details || []).forEach((x) => { const mt = /^allowed\.(\d+)\.cidr$/.exec(x.path || ''), at = mt ? rows.indexOf(list[Number(mt[1])]) : -1, row = at >= 0 ? $('[data-i="' + at + '"]', m.el) : null; if (row) { const f = $('.f', row); f.classList.add('bad'); $('.err', f).textContent = x.message; } else loose.push(x.message); });
      err.textContent = loose.join(' ') || (e.details && e.details.length ? 'Please correct the highlighted entries.' : e.message); err.hidden = false;
    }
  };
  $('#nw-go', m.el).onclick = save;
}

/** Confirmation dialog; `go` may throw, the message is shown in the dialog. */
function accConfirm(title, html, label, go, danger) {
  const m = openModal('<div class="dialog-h"><h2>' + title + '</h2></div><div class="dialog-b">' + html + '<div class="banner crit" id="cf-e" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" id="cf-go">' + esc(label) + '</button></div>', { locked: true });
  $('#cf-go', m.el).onclick = async () => { const b = $('#cf-go', m.el); b.disabled = true; try { await go(); m.close(); } catch (e) { const x = $('#cf-e', m.el); x.textContent = e.message; x.hidden = false; b.disabled = false; } };
  return m;
}
/** A random password with letters and digits (never ambiguous characters), for the owner to hand to the person. */
function accGeneratePassword() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz', D = '23456789', pick = (set, n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => set[x % set.length]);
  const chars = pick(L, 9).concat(pick(D, 3)); for (let i = chars.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}
/** The owner sets a new password for a member (forgotten password, first set-up). */
function accSetPassword(u, done) {
  const m = openModal('<div class="dialog-h"><h2>Set password — ' + esc(u.name) + '</h2></div><div class="dialog-b"><div class="grid">' +
    fld('New password', 'newpw', '', { req: 1, max: 100, attrs: 'autocomplete="new-password"', hint: '8 or more characters with letters and numbers. The old password stops working at once.' }) +
    '<div class="f"><label>&nbsp;</label><button class="btn" id="pw-gen" type="button">Generate a password</button></div>' +
    '<div class="f span2"><label style="display:flex;gap:8px;align-items:center;font-weight:400"><input type="checkbox" id="pw-chg" checked> Ask them to choose their own password the next time they sign in</label></div></div>' +
    '<div class="banner crit" id="pw-e" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pw-go">Set password</button></div>', {});
  $('#pw-gen', m.el).onclick = () => { const f = $('[data-f="newpw"]', m.el); f.value = accGeneratePassword(); f.focus(); f.select(); };
  $('#pw-go', m.el).onclick = async () => {
    clearErrors(m.el); const err = $('#pw-e', m.el); err.hidden = true; const b = $('#pw-go', m.el); b.disabled = true;
    try { await api('access.users.setPassword', { user_id: u.user_id, password: val(m.el, 'newpw'), must_change_password: !!$('#pw-chg', m.el).checked }); m.close(); toast('Password set for ' + u.name + '. Tell them the new password.'); done(); }
    catch (e) { const loose = showErrors(m.el, (e.details || []).map((d) => (d.path === 'password' ? { path: 'newpw', message: d.message } : d))); if (!e.details || loose.length) { err.textContent = loose.join(' ') || e.message; err.hidden = false; } b.disabled = false; }
  };
}
function accInviteNote(r, email) {
  if (r.email_sent) { toast('Invitation emailed to ' + email); return; }
  toast(r.warning || 'The invitation email could not be sent.', 'err');
}

async function accActivity(u) {
  const m = openModal('<div class="dialog-h"><h2>Activity — ' + esc(u.name) + '</h2></div><div class="dialog-b" id="av-b"><div class="loading">Loading…</div></div><div class="dialog-f"><button class="btn" data-close>Close</button></div>', { wide: true });
  try {
    const r = await api('access.users.activity', { user_id: u.user_id }), b = $('#av-b', m.el);
    b.innerHTML = r.rows.length ? '<div class="tbl-wrap"><table class="t"><thead><tr><th>When</th><th>By</th><th>Action</th><th>Item</th><th>Before</th><th>After</th></tr></thead><tbody>' + r.rows.map((x) => '<tr><td class="nowrap">' + fmtTs(x.timestamp) + '</td><td>' + esc(x.by) + '</td><td class="mono small">' + esc(x.action) + '</td><td>' + esc(x.field) + '</td><td class="small">' + esc(x.from) + '</td><td class="small">' + esc(x.to) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="empty"><b>No activity yet</b></div>';
  } catch (e) { $('#av-b', m.el).innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; }
}

/** The permission tree: expandable module cards, a View checkbox per screen, then only the actions that make sense for that screen. */
function accTreeHtml(tree, perms) {
  return tree.modules.map((mod) => {
    const on = mod.tabs.filter((t) => (perms[t.key] || '').indexOf('v') >= 0).length;
    return '<details class="acc-mod" data-mod="' + esc(mod.key) + '"' + (on ? ' open' : '') + '><summary><label class="chk acc-modchk" onclick="event.stopPropagation()"><input type="checkbox" data-modall="' + esc(mod.key) + '" aria-label="All screens of ' + esc(mod.label) + '"><b>' + esc(mod.label) + '</b></label><span class="muted small acc-cnt" data-cnt="' + esc(mod.key) + '"></span></summary><div class="acc-tabs">' +
      mod.tabs.map((t) => '<div class="acc-tab" data-tab="' + esc(t.key) + '"><label class="chk acc-view"><input type="checkbox" data-lv="v" data-k="' + esc(t.key) + '"' + ((perms[t.key] || '').indexOf('v') >= 0 ? ' checked' : '') + '><span>' + esc(t.label) + '</span></label><div class="acc-acts">' +
        (t.levels.filter((l) => l !== 'v').length ? t.levels.filter((l) => l !== 'v').map((l) => '<label class="chk"><input type="checkbox" data-lv="' + l + '" data-k="' + esc(t.key) + '"' + ((perms[t.key] || '').indexOf(l) >= 0 ? ' checked' : '') + '><span>' + esc(ACC_LV[l]) + '</span></label>').join('') : '<span class="muted small">View only</span>') + '</div></div>').join('') + '</div></details>';
  }).join('');
}
/** Wires the tree to the `perms` object (mutated in place). */
function accTreeWire(box, tree, perms) {
  const sync = () => {
    tree.modules.forEach((mod) => {
      const n = mod.tabs.filter((t) => (perms[t.key] || '').indexOf('v') >= 0).length, all = $('[data-modall="' + mod.key + '"]', box);
      all.checked = n === mod.tabs.length; all.indeterminate = n > 0 && n < mod.tabs.length;
      $('[data-cnt="' + mod.key + '"]', box).textContent = n ? n + ' of ' + mod.tabs.length + ' screens' : 'No access';
    });
    $$('[data-lv]', box).forEach((c) => { const has = (perms[c.dataset.k] || '').indexOf('v') >= 0; c.checked = (perms[c.dataset.k] || '').indexOf(c.dataset.lv) >= 0; if (c.dataset.lv !== 'v') c.disabled = !has; });
  };
  box.onchange = (e) => {
    const c = e.target;
    if (c.dataset.modall) { const mod = tree.modules.find((x) => x.key === c.dataset.modall); mod.tabs.forEach((t) => { if (c.checked) perms[t.key] = perms[t.key] || 'v'; else delete perms[t.key]; }); }
    else if (c.dataset.lv) {
      const k = c.dataset.k, l = c.dataset.lv, cur = (perms[k] || '').split('').filter(Boolean);
      if (l === 'v') { if (c.checked) { if (cur.indexOf('v') < 0) cur.push('v'); } else cur.length = 0; }
      else { const i = cur.indexOf(l); if (c.checked && i < 0) { cur.push(l); if (cur.indexOf('v') < 0) cur.push('v'); } else if (!c.checked && i >= 0) cur.splice(i, 1); }
      if (cur.length) perms[k] = accSort(cur.join('')); else delete perms[k];
    }
    sync();
  };
  sync();
  return sync;
}
const accDiffText = (from, to, tree) => {
  const lab = {}; tree.modules.forEach((m) => m.tabs.forEach((t) => { lab[t.key] = m.label + ' › ' + t.label; }));
  const gone = [], added = [];
  Object.keys(Object.assign({}, from, to)).forEach((k) => {
    const a = from[k] || '', b = to[k] || '';
    a.split('').filter((l) => b.indexOf(l) < 0).forEach((l) => gone.push(lab[k] + ': ' + ACC_LV[l]));
    b.split('').filter((l) => a.indexOf(l) < 0).forEach((l) => added.push(lab[k] + ': ' + ACC_LV[l]));
  });
  return { gone, added };
};

function accEditor(tree, templates, u, done) {
  const edit = !!u; u = u || {};
  const orig = accClean(u.perms || {}), perms = Object.assign({}, orig);
  const m = openModal('<div class="dialog-h"><h2>' + (edit ? 'Edit access — ' + esc(u.name) : 'Add user') + '</h2></div><div class="dialog-b acc-ed"><div class="grid">' +
    fld('Employee name', 'name', u.name, { req: 1, max: 100 }) + fld('Email address (sign-in)', 'email', u.email, { req: 1, type: 'email', ro: edit, hint: edit ? 'The sign-in email cannot be changed. Add a new account if it is wrong.' : 'The person signs in with this email.' }) +
    fld('Department / Designation', 'designation', u.designation, { max: 100, cls: 'span2', hint: 'For your records only. It never grants any access.' }) +
    (edit ? '' : fld('Password', 'password', '', { req: 1, max: 100, attrs: 'autocomplete="new-password"', hint: '8 or more characters with letters and numbers. Tell the person; they sign in with the email and this password straight away.' }) +
      '<div class="f"><label>&nbsp;</label><button class="btn" id="ed-gen" type="button">Generate a password</button></div>' +
      '<div class="f span2"><label style="display:flex;gap:8px;align-items:center;font-weight:400"><input type="checkbox" id="ed-chg" checked> Ask them to choose their own password the first time they sign in</label></div>' +
      '<div class="f span2"><label style="display:flex;gap:8px;align-items:center;font-weight:400"><input type="checkbox" id="ed-super"> Make this user a Super Admin <span class="muted small">(only existing Super Admins can use this)</span></label></div>') + '</div>' +
    '<div class="acc-bar"><div class="f"><label for="ed-tpl">Role (start from a template)</label><select id="ed-tpl"><option value="">Choose…</option>' + templates.map((t, i) => '<option value="' + i + '">' + esc(t.name) + '</option>').join('') + '</select></div><button class="btn" id="ed-apply" type="button">Apply (replaces the choices below)</button><button class="btn" id="ed-save-tpl" type="button">Save as template</button><button class="btn" id="ed-none" type="button">Clear all</button></div>' +
    '<p class="muted small" style="margin:6px 0 8px">Nothing is allowed unless ticked. Ticking a screen only lets the person open it (View). Create, Edit, Export and Cancel are separate ticks.</p><div id="ed-tree" class="acc-tree"></div>' +
    '<div class="banner crit" id="ed-e" hidden style="margin-top:10px"></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ed-go">' + (edit ? 'Save Changes' : 'Add user') + '</button></div>', { locked: true, wide: true });
  const box = $('#ed-tree', m.el); box.innerHTML = accTreeHtml(tree, perms); const sync = accTreeWire(box, tree, perms);
  const redraw = () => { box.innerHTML = accTreeHtml(tree, perms); accTreeWire(box, tree, perms); };
  $('#ed-apply', m.el).onclick = () => { const t = templates[Number($('#ed-tpl', m.el).value)]; if (!t) return; Object.keys(perms).forEach((k) => delete perms[k]); Object.assign(perms, accClean(t.perms)); redraw(); toast('Template "' + t.name + '" applied. Adjust anything below for this person.'); };
  $('#ed-none', m.el).onclick = () => { Object.keys(perms).forEach((k) => delete perms[k]); redraw(); };
  $('#ed-save-tpl', m.el).onclick = () => {
    const n = openModal('<div class="dialog-h"><h2>Save as template</h2></div><div class="dialog-b">' + fld('Template name', 'tname', '', { req: 1, max: 60, hint: 'A template is only a starting point. It never changes anyone who already has access.' }) + '<div class="banner crit" id="tn-e" hidden></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="tn-go">Save template</button></div>', { locked: true });
    $('#tn-go', n.el).onclick = async () => { try { const r = await api('access.templates.save', { name: val(n.el, 'tname'), perms: accClean(perms) }); templates.splice(0, templates.length, ...r.templates); n.close(); toast('Template saved'); const s = $('#ed-tpl', m.el); s.innerHTML = '<option value="">Choose…</option>' + templates.map((t, i) => '<option value="' + i + '">' + esc(t.name) + '</option>').join(''); } catch (e) { const x = $('#tn-e', n.el); x.textContent = e.message; x.hidden = false; } };
  };
  if ($('#ed-gen', m.el)) $('#ed-gen', m.el).onclick = () => { const f = $('[data-f="password"]', m.el); f.value = accGeneratePassword(); f.focus(); f.select(); };
  $('#ed-go', m.el).onclick = async () => {
    clearErrors(m.el); const err = $('#ed-e', m.el); err.hidden = true;
    const next = accClean(perms), name = val(m.el, 'name'), designation = val(m.el, 'designation'), email = val(m.el, 'email');
    const run = async () => {
      try {
        if (!edit) {
          await api('access.users.create', { user: { name, email, designation, role: 'Viewer', password: val(m.el, 'password'), must_change_password: !!$('#ed-chg', m.el).checked, is_super: !!$('#ed-super', m.el).checked }, perms: next });
          m.close(); toast(name + ' was added. They can sign in now with the email and password you set.'); done(); return;
        }
        if (name !== u.name || designation !== (u.designation || '')) await api('access.users.update', { user_id: u.user_id, user: { name, designation } });
        const r = await api('access.users.setPerms', { user_id: u.user_id, perms: next, clear_restrictions: false });
        S.meta = await api('meta.get'); m.close(); toast(r.changes ? 'Access saved. It applies to ' + u.name + ' straight away.' : 'Saved. No access changed.'); done();
      } catch (e) { const loose = showErrors(m.el, e.details); if (!e.details || loose.length) { err.textContent = loose.join(' ') || e.message; err.hidden = false; } throw e; }
    };
    if (edit) {
      const df = accDiffText(orig, next, tree);
      if (df.gone.length) { accConfirm('Remove access?', '<p>These will be removed from <b>' + esc(u.name) + '</b>, including from any open session:</p><ul class="acc-gone">' + df.gone.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>', 'Remove and save', () => run().catch((e) => { throw e; }), true); return; }
    }
    $('#ed-go', m.el).disabled = true; try { await run(); } catch (e) { $('#ed-go', m.el).disabled = false; }
  };
}
/** Preview build only: there is no real mailbox, so the invitation text is shown. Never present in the deployed application. */
function accPreviewMail() {
  const mm = window.__PREVIEW_MAILS.slice(-1)[0]; if (!mm) return;
  openModal('<div class="dialog-h"><h2>Demo only — invitation email</h2></div><div class="dialog-b"><div class="banner warn">This preview has no mail server. In the real application this text is emailed to ' + esc(mm.to || mm.recipient || '') + ' and is never shown here.</div><pre class="small" style="white-space:pre-wrap">' + esc(mm.body || mm.htmlBody || '') + '</pre></div><div class="dialog-f"><button class="btn primary" data-close>Close</button></div>');
}

function accTemplates(tree, templates, done) {
  const m = openModal('<div class="dialog-h"><h2>Permission templates</h2></div><div class="dialog-b"><p class="muted small">Templates are starting points only. Applying one fills in the tick boxes for a person; you can then change anything for that email. Editing a template never changes people who already have access.</p>' +
    '<div class="tbl-wrap"><table class="t"><thead><tr><th>Template</th><th>Screens</th><th></th></tr></thead><tbody>' + templates.map((t, i) => '<tr><td><b>' + esc(t.name) + '</b>' + (t.builtin ? ' <span class="pill">starter</span>' : '') + '</td><td class="small">' + Object.keys(t.perms || {}).length + ' screens</td><td class="act">' + (t.builtin ? '' : '<button class="btn sm danger" data-del="' + i + '">Delete</button>') + '</td></tr>').join('') + '</tbody></table></div>' +
    '<p class="muted small">To change a template, open any person (or Add user), apply it, adjust the ticks and use <b>Save as template</b> with the same name.</p><div class="banner crit" id="tp-e" hidden></div></div><div class="dialog-f"><button class="btn primary" data-close>Close</button></div>', { wide: true, onClose: done });
  $$('[data-del]', m.el).forEach((b) => b.onclick = () => { const t = templates[Number(b.dataset.del)]; accConfirm('Delete template "' + esc(t.name) + '"?', '<p>People who were set up from it keep their access.</p>', 'Delete', async () => { await api('access.templates.delete', { template_id: t.template_id }); toast('Template deleted'); m.close(); }, true); });
}

/* ---------- invitation activation ---------- */
function showActivate(msg) {
  document.body.classList.remove('print-mode');
  rootEl().innerHTML = '<div class="login"><form class="card stack" id="ac" autocomplete="on"><div><img class="logo" src="' + LOGO_URI + '" alt="VGSIPL"><div class="muted">Activate your VGS FLOW account</div></div>' +
    '<div class="banner">Use the one-time code from your invitation email. It works once.</div>' + (msg ? '<div class="banner warn">' + esc(msg) + '</div>' : '') +
    fld('Email address', 'email', BOOT.activate_email || '', { type: 'email', attrs: 'autocomplete="username"' }) + fld('Activation code', 'code', BOOT.activate || '', { attrs: 'autocomplete="one-time-code"' }) +
    fld('Choose a password', 'password', '', { type: 'password', attrs: 'autocomplete="new-password"', hint: 'At least 8 characters, with letters and numbers.' }) + fld('Repeat the password', 'password2', '', { type: 'password', attrs: 'autocomplete="new-password"' }) +
    '<div class="banner crit" id="ac-e" hidden></div><button class="btn primary" id="ac-go" style="height:34px;justify-content:center">Activate and sign in</button><div class="small muted"><a href="#" id="ac-back">Back to sign in</a></div></form></div>';
  const form = $('#ac');
  $('#ac-back').onclick = (e) => { e.preventDefault(); BOOT.activate = ''; BOOT.activate_email = ''; boot(); };
  form.onsubmit = async (ev) => {
    ev.preventDefault(); const e = $('#ac-e'), b = $('#ac-go'); e.hidden = true;
    if (val(form, 'password') !== val(form, 'password2')) { e.textContent = 'The two passwords are not the same.'; e.hidden = false; return; }
    b.disabled = true;
    try {
      const r = await api('auth.activate', { email: val(form, 'email'), code: val(form, 'code'), password: val(form, 'password') });
      BOOT.activate = ''; BOOT.activate_email = ''; try { history.replaceState(null, '', location.pathname); } catch (x) { /* address bar left as is */ }
      S.token = r.token; S.user = r.user; store.set(r.token); await start();
    } catch (err) { const loose = showErrors(form, err.details); e.textContent = loose.join(' ') || err.message; e.hidden = !(loose.length || !err.details); b.disabled = false; }
  };
  const t = $('[data-f="' + (BOOT.activate_email ? 'password' : 'email') + '"]', form); if (t) t.focus();
}
