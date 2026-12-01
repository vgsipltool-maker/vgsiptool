/**
 * VGSIPL Sales Management — Service.gs
 * Platform plumbing shared by every module: request dispatch, sessions, role checks, the audit trail, users, company settings, attachments.
 * Storage is reached only through `ctx.repo`, so the same code runs on Google Sheets (SheetsRepo.gs) and in the Node tests (mock Google services).
 *
 * ctx = { repo, lock:{run(fn)}, kv:{get,put,del}, now(), uuid(), crypto:{hash,salt,token,hmacBytes,dataKey}, files?, log?, session? }
 * Each module file (ServiceSales.gs today) registers its handlers through VGS.modules, so file load order does not matter.
 * To add a module later: add a Service<Module>.gs that pushes onto VGS.modules, add its action prefix to VGS.ACTION_MODULE and VGS.ACCESS (Core.gs),
 * and add its key to VGS.CONST.ENABLED_MODULES. Sales code does not change.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};

VGS.Err = function (code, message, details) {
  var e = new Error(message); e.code = code; e.details = details || null; return e;
};

/* ---------- plumbing ---------- */
VGS.handlers = {};
VGS.modules = VGS.modules || [];
function _reg(name, isPublic, fn) { VGS.handlers[name] = { public: isPublic, fn: fn }; }
VGS._initHandlers = function () {
  if (VGS._inited) return;
  VGS.modules.forEach(function (m) { m(_reg); });
  VGS._inited = true;
};

VGS.handle = function (ctx, req) {
  try {
    VGS._initHandlers();
    var h = VGS.handlers[req && req.action];
    if (!h) throw VGS.Err('NOT_FOUND', 'Unknown action.');
    if (!VGS.moduleEnabled(req.action)) throw VGS.Err('NOT_FOUND', 'This module is not enabled.');
    var user = h.public ? null : VGS.authenticate(ctx, req.token);
    if (user && !VGS.can(user.role, req.action)) throw VGS.Err('FORBIDDEN', 'Your role (' + user.role + ') is not allowed to do this.');
    var sess = (req && req.session) || {};
    ctx.session = VGS.util.str((sess.sid ? 'sid ' + String(sess.sid).slice(0, 16) : '') + (sess.ua ? ' | ' + sess.ua : ''), 220);
    return { ok: true, data: h.fn(ctx, user, (req && req.payload) || {}, req) };
  } catch (e) {
    if (e && e.code) return { ok: false, error: { code: e.code, message: e.message, details: e.details || null } };
    if (ctx.log) ctx.log(e);
    return { ok: false, error: { code: 'INTERNAL', message: 'Unexpected server error. Check the data before retrying; duplicate submissions are blocked automatically.', details: null } };
  }
};

VGS.authenticate = function (ctx, token) {
  var uid = token ? ctx.kv.get('sess:' + token) : null;
  var u = uid ? ctx.repo.users.byId(uid) : null;
  if (!u || u.status !== 'Active') throw VGS.Err('UNAUTHENTICATED', 'Please sign in again.');
  ctx.kv.put('sess:' + token, uid, 21600);   // sliding expiry (CacheService maximum is 6 hours)
  return u;
};

function _need(cond, msg) { if (!cond) throw VGS.Err('FORBIDDEN', msg || 'You do not have permission to do this.'); }
function _newId(ctx) { return function (prefix) { return VGS.util.shortId(prefix, ctx.uuid()); }; }
function _lower(s) { return VGS.util.str(s, 200).toLowerCase(); }
function _pwOk(pw) { return typeof pw === 'string' && pw.length >= 8 && pw.length <= 100 && /[A-Za-z]/.test(pw) && /\d/.test(pw); }
function _safeEq(a, b) {
  a = String(a); b = String(b); if (a.length !== b.length) return false;
  var d = 0; for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
function _checkErrs(errs) { if (errs.length) throw VGS.Err('VALIDATION', 'Please fix the highlighted fields.', errs); }
function _fieldErr(path, message) { throw VGS.Err('VALIDATION', 'Please fix the highlighted fields.', [{ path: path, message: message }]); }
function _settings(ctx) { return VGS.settings.parse(ctx.repo.t('System_Settings').all()); }
/** Next CUST-0001 / USR-0001 style id; skips any id that already exists, so a damaged counter can never overwrite a record. */
function _seqId(ctx, key, prefix, exists) {
  var id;
  do { id = prefix + '-' + VGS.util.pad4(ctx.repo.counters.next(key, 0)); } while (exists(id));
  return id;
}
VGS.publicUser = function (u) {
  return { user_id: u.user_id, name: u.name, email: u.email, role: u.role, status: u.status,
    last_login: u.last_login || '', must_change_password: u.must_change_password === true || u.must_change_password === 'TRUE' };
};

/**
 * Append-only audit trail with a hash chain (each row includes the hash of the one before it).
 * entries: [{module, action, ref_type, ref_id, field?, from?, to?, reason?}]. Must run inside the lock.
 */
VGS.audit = function (ctx, user, entries) {
  if (!entries || !entries.length) return;
  var tbl = ctx.repo.t('Audit_Log'), last = tbl.last(), seq = last ? last.seq : 0, prev = last ? last.row_hash : '', rows = [];
  var cut = function (v) { v = v === undefined || v === null ? '' : String(v); return v.length > 1000 ? v.slice(0, 1000) + '…' : v; };
  entries.forEach(function (e) {
    seq++;
    var r = { audit_id: 'AUD-' + (seq < 1000000 ? ('000000' + seq).slice(-6) : String(seq)), seq: seq, timestamp: ctx.now(),
      user_id: user ? user.user_id : 'system', user_name: user ? user.name : 'System', role: user ? user.role : '',
      module: e.module, action: e.action, ref_type: e.ref_type || '', ref_id: e.ref_id || '', field: cut(e.field),
      previous_value: cut(e.from), new_value: cut(e.to), reason: cut(e.reason), session_info: ctx.session || '' };
    r.prev_hash = prev; r.row_hash = VGS.auditHash(prev, r); prev = r.row_hash; rows.push(r);
  });
  tbl.insert(rows);
};

/* ---------- auth ---------- */
VGS.modules.push(function (reg) {
  reg('auth.login', true, function (ctx, _u, p) {
    var email = _lower(p.email), key = 'fail:' + email, fails = Number(ctx.kv.get(key) || 0);
    if (fails >= 5) throw VGS.Err('RATE_LIMIT', 'Too many failed sign-in attempts. Try again in 15 minutes.');
    var u = ctx.repo.users.byEmail(email);
    var computed = ctx.crypto.hash(String(p.password || ''), u ? u.salt : 'no-such-user');   // same work either way
    var ok = u && u.status === 'Active' && u.password_hash && _safeEq(computed, u.password_hash);
    if (!ok) { ctx.kv.put(key, fails + 1, 900); throw VGS.Err('AUTH_FAILED', 'Incorrect email or password.'); }
    ctx.kv.del(key);
    var token = ctx.crypto.token();
    ctx.kv.put('sess:' + token, u.user_id, 21600);
    ctx.lock.run(function () { var fresh = ctx.repo.users.byId(u.user_id); fresh.last_login = ctx.now(); ctx.repo.users.save(fresh); });
    return { token: token, user: VGS.publicUser(u) };
  });
  reg('auth.logout', false, function (ctx, u, p, req) { ctx.kv.del('sess:' + req.token); return {}; });
  reg('auth.changePassword', false, function (ctx, user, p) {
    if (!_safeEq(ctx.crypto.hash(String(p.current || ''), user.salt), user.password_hash)) throw VGS.Err('AUTH_FAILED', 'Current password is incorrect.');
    if (!_pwOk(p.next)) throw VGS.Err('VALIDATION', 'Password must be at least 8 characters with letters and numbers.', [{ path: 'next', message: 'At least 8 characters, with letters and numbers.' }]);
    ctx.lock.run(function () {
      var u = ctx.repo.users.byId(user.user_id);
      u.salt = ctx.crypto.salt(); u.password_hash = ctx.crypto.hash(p.next, u.salt); u.must_change_password = false;
      ctx.repo.users.save(u);
      VGS.audit(ctx, user, [{ module: 'Users', action: 'PASSWORD_CHANGE', ref_type: 'User', ref_id: user.user_id, field: 'password', to: 'changed by the user (value not recorded)' }]);
    });
    return {};
  });

  reg('meta.get', false, function (ctx, user) {
    var C = VGS.CONST, st = _settings(ctx);
    return {
      user: VGS.publicUser(user), today: ctx.now().slice(0, 10), modules: C.ENABLED_MODULES.slice(),
      settings: { company_name: st.company_name, company_legal_name: st.company_legal_name, company_address: st.company_address, company_gstin: st.company_gstin,
        company_phone: st.company_phone, company_email: st.company_email, resin_types: st.resin_types, order_start_number: st.order_start_number,
        sales_update_specs: st.sales_update_specs, sales_edit_others: st.sales_edit_others },
      can: Object.keys(VGS.ACCESS).filter(function (a) { return VGS.can(user.role, a) && VGS.moduleEnabled(a); }),
      enums: { statuses: C.STATUSES, entryTypes: C.ENTRY_TYPES, priorities: C.PRIORITIES, sources: C.SOURCES, padTypes: C.PAD_TYPES, roles: C.ROLES, resins: st.resin_types },
      limits: { maxAttachmentBytes: C.MAX_ATTACHMENT_BYTES, maxAttachments: C.MAX_ATTACHMENTS, attachmentTypes: Object.keys(C.ATTACHMENT_TYPES) },
      workflow: Object.keys(VGS.workflow.EVENTS).reduce(function (o, k) { o[k] = VGS.workflow.EVENTS[k].roles; return o; }, {}),
      attachments_enabled: !!ctx.files
    };
  });

  /* ---------- users (administrator only) ---------- */
  reg('users.list', false, function (ctx, user) {
    _need(VGS.perm.canManageUsers(user));
    return { users: ctx.repo.users.all().map(VGS.publicUser),
      roles: VGS.CONST.ROLES.map(function (r) { return { role: r, description: VGS.ROLE_DESCRIPTIONS[r] || '' }; }) };
  });
  reg('users.save', false, function (ctx, user, p) {
    _need(VGS.perm.canManageUsers(user), 'Only an administrator can manage users.');
    var u = p.user || {}, U = VGS.util, errs = [], email = _lower(u.email);
    if (U.str(u.name, 100).length < 2) errs.push({ path: 'name', message: 'Enter the name.' });
    if (!VGS.validate.email(email)) errs.push({ path: 'email', message: 'Enter a valid email.' });
    if (VGS.CONST.ROLES.indexOf(u.role) < 0) errs.push({ path: 'role', message: 'Select a role.' });
    if (!u.user_id && !_pwOk(u.password)) errs.push({ path: 'password', message: 'Set a password: 8+ characters with letters and numbers.' });
    if (u.user_id && u.password && !_pwOk(u.password)) errs.push({ path: 'password', message: 'Password must be 8+ characters with letters and numbers.' });
    _checkErrs(errs);
    return ctx.lock.run(function () {
      var prev = u.user_id ? ctx.repo.users.byId(u.user_id) : null, all = ctx.repo.users.all(), now = ctx.now();
      if (u.user_id && !prev) throw VGS.Err('NOT_FOUND', 'User not found.');
      if (all.some(function (x) { return x.email.toLowerCase() === email && x.user_id !== (prev && prev.user_id); })) _fieldErr('email', 'This email is already registered.');
      var status = u.status === 'Inactive' ? 'Inactive' : 'Active';
      var admins = all.filter(function (x) { return x.role === 'Admin' && x.status === 'Active' && x.user_id !== (prev && prev.user_id); }).length;
      if (admins + ((u.role === 'Admin' && status === 'Active') ? 1 : 0) < 1) throw VGS.Err('VALIDATION', 'At least one active administrator is required.');
      var rec = Object.assign({}, prev || {}, { name: U.str(u.name, 100), email: email, role: u.role, status: status });
      if (!prev) { rec.user_id = _seqId(ctx, 'USER', 'USR', function (id) { return all.some(function (x) { return x.user_id === id; }); }); rec.created_at = now; rec.last_login = ''; }
      if (u.password) { rec.salt = ctx.crypto.salt(); rec.password_hash = ctx.crypto.hash(u.password, rec.salt); rec.must_change_password = true; }
      ctx.repo.users.save(rec);
      var ent = [];
      if (!prev) ent.push({ module: 'Users', action: 'USER_CREATE', ref_type: 'User', ref_id: rec.user_id, field: 'user', to: rec.name + ' · ' + rec.email + ' · ' + rec.role });
      else {
        ['name', 'email', 'role', 'status'].forEach(function (f) { if (String(prev[f]) !== String(rec[f])) ent.push({ module: 'Users', action: 'USER_UPDATE', ref_type: 'User', ref_id: rec.user_id, field: f, from: prev[f], to: rec[f] }); });
        if (u.password) ent.push({ module: 'Users', action: 'PASSWORD_RESET', ref_type: 'User', ref_id: rec.user_id, field: 'password', to: 'reset by an administrator (value not recorded)' });
      }
      VGS.audit(ctx, user, ent);
      return { user: VGS.publicUser(rec) };
    });
  });

  /* ---------- company settings (administrator only) ---------- */
  reg('settings.save', false, function (ctx, user, p) {
    _need(VGS.perm.isAdmin(user), 'Only an administrator can change company settings.');
    var inp = p.settings || {}, errs = [], next = {};
    VGS.SETTING_DEFS.forEach(function (d) {
      if (inp[d.key] === undefined) return;
      var v = inp[d.key];
      if (d.type === 'bool') next[d.key] = v === true || v === 'true';
      else if (d.type === 'int') { var n = Number(v); if (!(n >= 1 && n <= 999999 && Math.floor(n) === n)) errs.push({ path: d.key, message: 'Enter a whole number from 1 to 999999.' }); else next[d.key] = n; }
      else if (d.type === 'list') {
        var l = (Array.isArray(v) ? v : String(v).split('\n')).map(function (x) { return VGS.util.str(x, 30); }).filter(Boolean);
        if (!l.length) errs.push({ path: d.key, message: 'Enter at least one value.' }); else if (l.length > 20) errs.push({ path: d.key, message: 'At most 20 values.' }); else if (l.some(function (x) { return x.indexOf('|') >= 0; })) errs.push({ path: d.key, message: 'The "|" character is not allowed.' }); else next[d.key] = l;
      } else { var s = VGS.util.str(v, 300); if (d.key === 'company_email' && s && !VGS.validate.email(s)) errs.push({ path: d.key, message: 'Enter a valid email.' }); else if (d.key === 'company_gstin' && s && !VGS.validate.gstin(s.toUpperCase())) errs.push({ path: d.key, message: 'This is not a valid GSTIN.' }); else next[d.key] = d.key === 'company_gstin' ? s.toUpperCase() : s; }
    });
    _checkErrs(errs);
    return ctx.lock.run(function () {
      var cur = _settings(ctx), ent = [], now = ctx.now();
      VGS.SETTING_DEFS.forEach(function (d) {
        if (next[d.key] === undefined || JSON.stringify(next[d.key]) === JSON.stringify(cur[d.key])) return;
        ctx.repo.t('System_Settings').save('setting_key', { setting_key: d.key, setting_value: VGS.settings.serialize(d, next[d.key]), updated_at: now, updated_by: user.name });
        ent.push({ module: 'System', action: 'SETTING_CHANGE', ref_type: 'Setting', ref_id: d.key, field: d.key, from: Array.isArray(cur[d.key]) ? cur[d.key].join(', ') : cur[d.key], to: Array.isArray(next[d.key]) ? next[d.key].join(', ') : next[d.key] });
      });
      VGS.audit(ctx, user, ent);
      return { changed: ent.length, settings: _settings(ctx) };
    });
  });

  /* ---------- attachments: private Drive folder; files are served only through this API after the login check ---------- */
  reg('attachments.upload', false, function (ctx, user, p) {
    if (!ctx.files) throw VGS.Err('UNAVAILABLE', 'Attachments are not set up yet. An administrator must run VGSIPL Sales > 1. Set up.');
    var C = VGS.CONST, b64 = String(p.base64 || '').replace(/\s/g, ''), mime = VGS.util.str(p.mime, 100);
    if (!b64 || !/^[A-Za-z0-9+\/]+={0,2}$/.test(b64)) throw VGS.Err('VALIDATION', 'The file is empty or damaged.');
    var size = Math.floor(b64.length * 3 / 4) - (b64.slice(-2) === '==' ? 2 : b64.slice(-1) === '=' ? 1 : 0);
    if (size > C.MAX_ATTACHMENT_BYTES) throw VGS.Err('VALIDATION', 'The file is larger than ' + (C.MAX_ATTACHMENT_BYTES / 1048576) + ' MB.');
    if (!C.ATTACHMENT_TYPES[mime]) throw VGS.Err('VALIDATION', 'Only PDF, JPG and PNG files are accepted.');
    // the first bytes must really be what the type says, so a renamed file of another kind is refused
    var magic = { 'application/pdf': 'JVBERi', 'image/jpeg': '/9j/', 'image/png': 'iVBORw0KGgo' }[mime];
    if (b64.indexOf(magic) !== 0) throw VGS.Err('VALIDATION', 'The file content does not match its type (' + C.ATTACHMENT_TYPES[mime].toUpperCase() + ').');
    var name = VGS.util.str(p.name, 120).replace(/[^\w.\- ()]/g, '_') || ('attachment.' + C.ATTACHMENT_TYPES[mime]);
    return ctx.lock.run(function () {
      var staged = ctx.repo.t('Order_Attachments').all().filter(function (a) { return a.status === 'Staged' && a.uploaded_by_id === user.user_id; });
      if (staged.length >= 30) throw VGS.Err('VALIDATION', 'Too many files are waiting to be attached. Save the order first.');
      var f = ctx.files.save(name, mime, b64), rec = { attachment_id: VGS.util.shortId('ATT', ctx.uuid()), order_id: '', file_id: f.file_id, name: name, mime: mime,
        size: size, status: 'Staged', uploaded_by_id: user.user_id, uploaded_by: user.name, uploaded_at: ctx.now() };
      ctx.repo.t('Order_Attachments').insert([rec]);
      return { attachment_id: rec.attachment_id, name: name, mime: mime, size: size, uploaded_by: user.name, uploaded_at: rec.uploaded_at };
    });
  });
  reg('attachments.download', false, function (ctx, user, p) {
    if (!ctx.files) throw VGS.Err('UNAVAILABLE', 'Attachments are not set up.');
    var a = ctx.repo.t('Order_Attachments').all().filter(function (x) { return x.attachment_id === p.attachment_id && (x.status === 'Active' || (x.status === 'Staged' && x.uploaded_by_id === user.user_id)); })[0];
    if (!a) throw VGS.Err('NOT_FOUND', 'File not found.');
    var f = ctx.files.load(a.file_id);
    return { name: a.name, mime: a.mime, base64: f.base64 };
  });

  /* ---------- audit trail ---------- */
  reg('audit.list', false, function (ctx, user, p) {
    var rows = ctx.repo.t('Audit_Log').all(), ref = VGS.util.str(p.ref_id, 60);
    if (ref) rows = rows.filter(function (r) { return r.ref_id === ref; });
    var lim = Math.min(Math.max(Number(p.limit) || 200, 1), 1000);
    return { rows: rows.slice(-lim).reverse(), total: rows.length };
  });
  reg('audit.verify', false, function (ctx) { return VGS.auditVerify(ctx.repo.t('Audit_Log').all()); });
});
