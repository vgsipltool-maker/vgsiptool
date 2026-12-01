/**
 * VGSIPL Raw Material — RMMaster.gs   (Phase 2: RM & Supplier Master)
 * Categories (RM_Categories), material codes RM-<CAT>-<NNNN>, materials / stock-keeping variants (RM_Master), suppliers (Supplier_Master),
 * material–supplier links (RM_Supplier_Mapping), code sequences (RM_Code_Sequences), soft delete + restore, bulk actions, Excel import / export.
 *
 * ADDITIVE. The existing RM_Master rows keep their rm_id (the permanent Material ID that stock, inwards, issues and production use). Each
 * RM_Master row IS one stock-keeping variant: its own rm_id, its own permanent Material Code, its own stock. Two specifications of one product
 * (YY Wet Curtain Paper 90 GSM / 93 GSM) are two rows, so they can never share a balance. A separate RM_Variants sheet would only duplicate it.
 *
 * Soft delete sets status = 'Deleted'. Every existing screen already treats status !== 'Active' as "not selectable for new transactions",
 * so deleted and inactive records are excluded from new entries everywhere while history stays readable.
 * ES5 only (Apps Script and the Node tests load the same file). Master creation never touches RM_Stock_Ledger.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMM = VGS.RMM || {};

VGS.RMM.DEFAULT_CATEGORIES = [['Resin', 'RES'], ['Hardener', 'HAR'], ['Paper', 'PAP'], ['Glue', 'GLU'], ['Colour', 'COL'], ['Packing Material', 'PAC'], ['Chemicals & Additives', 'CHE'], ['Consumables', 'CON'], ['Other', 'OTH']];
VGS.RMM.PAYMENT_TERMS = ['Advance', 'Cash on delivery', 'Against delivery', '7 days', '15 days', '30 days', '45 days', '60 days'];
VGS.RMM.MAX_IMPORT = 500;

VGS.modules = VGS.modules || [];
VGS.modules.push(function (reg) {
  var M = VGS.RMM, X = VGS.RMX, R = VGS.RM, V = VGS.validate, MOD = 'RM Master';
  var U = function () { return VGS.util; };
  var T = function (ctx, n) { return ctx.repo.t(n); };
  var nk = function (s) { return U().key(s); };
  var S = function (v, n) { return U().str(v, n); };
  var fix = function (n) { return VGS.calc.fix(n); };
  function ev(action, type, id, field, from, to, reason) { return X.audit(action, type, id, field, from, to, reason); }
  function ensureTabs(ctx) { if (VGS.sales && VGS.sales.ensureCols) VGS.sales.ensureCols(ctx); }

  /* ---------- category helpers ---------- */
  function suggestCode(name, taken) {
    var words = String(name || '').replace(/&/g, ' ').split(/[^A-Za-z0-9]+/).filter(Boolean), flat = words.join('').toUpperCase().replace(/[^A-Z0-9]/g, ''), c = [];
    if (flat.length >= 3) c.push(flat.slice(0, 3));
    if (words.length > 1) c.push(words.map(function (w) { return w[0]; }).join('').toUpperCase().slice(0, 5));
    if (words.length > 1 && words[0].length >= 2) c.push((words[0].slice(0, 2) + words[1][0]).toUpperCase());
    if (flat.length >= 4) c.push(flat.slice(0, 4));
    if (flat.length >= 2 && flat.length < 3) c.push((flat + 'X').slice(0, 3));
    var i, k, base = (c[0] || (flat + 'XXX').slice(0, 3));
    for (i = 0; i < c.length; i++) if (/^[A-Z][A-Z0-9]{1,4}$/.test(c[i]) && !taken[c[i]]) return c[i];
    for (k = 2; k < 100; k++) { var t = base.slice(0, 2) + k; if (!taken[t]) return t; }
    return base;
  }
  /** Short codes that may not be given to a category: those of other categories, and every prefix already printed in a material code. */
  function takenCodes(cats, mats, exceptCat) {
    var t = {};
    cats.forEach(function (c) { if (c.category_id !== exceptCat) t[c.short_code] = 1; });
    mats.forEach(function (m) { var g = /^RM-([A-Z0-9]+)-\d+$/.exec(m.material_code || ''); if (g && m.category_id !== exceptCat) t[g[1]] = 1; });
    return t;
  }
  function rmTypeOf(cat) { return cat.core_type || cat.category_name; }
  function labelOf(name, spec, gsm) {
    var l = name; if (spec) l += ' — ' + spec;
    if (gsm !== '' && gsm !== undefined && gsm !== null && !new RegExp('\\b' + String(gsm).replace('.', '\\.') + '\\s*gsm', 'i').test(l)) l += ' · ' + gsm + ' GSM';
    return l;
  }
  function identityOf(catId, name, spec, gsm, brand) { return [catId, nk(name), nk(spec), gsm === '' || gsm === null || gsm === undefined ? '' : String(Number(gsm)), nk(brand)].join('|'); }
  function isPaper(cat) { return cat && (cat.core_type === 'Paper' || nk(cat.category_name) === 'paper'); }

  function insertCategory(ctx, user, name, short, status, reqId, ent, coreType) {
    var now = ctx.now(), id = X.id(ctx, 'CAT', 'CAT', false);
    var rec = { category_id: id, category_name: name, name_key: nk(name), short_code: short, code_key: short, core_type: coreType || '', status: status, version: 1, request_id: reqId || '',
      created_by: user ? user.name : 'System', created_at: now, updated_by: user ? user.name : 'System', updated_at: now };
    T(ctx, 'RM_Categories').insert([rec]);
    ent.push(ev('CATEGORY_CREATE', 'Category', id, 'category', '', name + ' · ' + short + ' · ' + status));
    return rec;
  }

  /* ---------- one-time seeding / migration of what is already in the sheets (idempotent, never overwrites) ---------- */
  function ensure(ctx) {
    var cats = T(ctx, 'RM_Categories').all(), mats = T(ctx, 'RM_Master').all(), sups = T(ctx, 'Supplier_Master').all();
    if (cats.length && !mats.some(function (m) { return !m.material_code || !m.category_id; }) && !sups.some(function (s) { return !s.supplier_code; })) return;
    ctx.lock.run(function () {
      var ent = [], mt = T(ctx, 'RM_Master'), st = T(ctx, 'Supplier_Master'), now = ctx.now(), seeded = 0, moved = 0, smoved = 0, i;
      cats = T(ctx, 'RM_Categories').all(); mats = mt.all(); sups = st.all();
      if (!cats.length) {
        M.DEFAULT_CATEGORIES.forEach(function (d) { insertCategory(ctx, null, d[0], d[1], 'Active', '', ent, R.TYPES.indexOf(d[0]) >= 0 ? d[0] : ''); seeded++; });
        cats = T(ctx, 'RM_Categories').all();
      }
      var byKey = {}; cats.forEach(function (c) { byKey[c.name_key] = c; });
      mats.slice().sort(function (a, b) { return a.rm_id < b.rm_id ? -1 : 1; }).forEach(function (m) {
        if (m.material_code && m.category_id) return;
        var cat = byKey[nk(m.rm_type)];
        if (!cat) { cat = insertCategory(ctx, null, m.rm_type, suggestCode(m.rm_type, takenCodes(cats, mats, '')), 'Active', '', ent, R.TYPES.indexOf(m.rm_type) >= 0 ? m.rm_type : ''); cats = T(ctx, 'RM_Categories').all(); byKey[cat.name_key] = cat; seeded++; }
        var code = m.material_code, n;
        if (!code) { n = nextNo(ctx, cat.category_id, mats); code = 'RM-' + cat.short_code + '-' + U().pad4(n); }
        var spec = m.specification || (m.variant ? m.grade + ' · ' + m.variant : m.grade), name = m.material_name || m.rm_type;
        var next = Object.assign({}, m, { material_code: code, material_name: name, category_id: cat.category_id, specification: spec, identity_key: identityOf(cat.category_id, name, spec, m.gsm, m.brand) });
        mt.save('rm_id', next); mats = mt.all(); moved++;
      });
      sups.forEach(function (s) { if (!s.supplier_code) { st.save('supplier_id', Object.assign({}, s, { supplier_code: s.supplier_id })); smoved++; } });
      var sq = T(ctx, 'RM_Code_Sequences'), have = {}; sq.all().forEach(function (r) { have[r.seq_key] = r; });
      var supMax = 0; st.all().forEach(function (s) { var g = /(\d+)$/.exec(s.supplier_id || ''); if (g) supMax = Math.max(supMax, Number(g[1])); });
      if (!have.SUPPLIER) sq.insert([{ seq_key: 'SUPPLIER', seq_type: 'SUPPLIER', category_id: '', last_number: supMax, updated_at: now, updated_by: 'System' }]);
      if (seeded || moved || smoved) { ent.push(ev('MASTER_MIGRATED', 'Master', 'RM-MASTER', 'categories / material codes / supplier codes', '', seeded + ' categories seeded; ' + moved + ' existing materials given a category and permanent code; ' + smoved + ' suppliers given a code', 'Existing records and IDs were kept')); }
      VGS.audit(ctx, null, ent);
    });
  }
  VGS.RMM.ensure = ensure;
  function nextNo(ctx, catId, mats) {
    var t = T(ctx, 'RM_Code_Sequences'), key = 'MAT:' + catId, row = t.all().filter(function (r) { return r.seq_key === key; })[0], used = {}, mx = row ? Number(row.last_number) || 0 : 0;
    (mats || T(ctx, 'RM_Master').all()).forEach(function (x) { if (x.category_id === catId) { var g = /-(\d+)$/.exec(x.material_code || ''); if (g) mx = Math.max(mx, Number(g[1])); } });
    var n = mx + 1, rec = Object.assign({ seq_key: key, seq_type: 'MATERIAL', category_id: catId, last_number: 0, updated_at: '', updated_by: '' }, row || {}, { last_number: n, updated_at: ctx.now() });
    if (row) t.save('seq_key', rec); else t.insert([rec]);
    return n;
  }
  function previewNo(ctx, catId) {
    var row = T(ctx, 'RM_Code_Sequences').all().filter(function (r) { return r.seq_key === 'MAT:' + catId; })[0], mx = row ? Number(row.last_number) || 0 : 0;
    T(ctx, 'RM_Master').all().forEach(function (x) { if (x.category_id === catId) { var g = /-(\d+)$/.exec(x.material_code || ''); if (g) mx = Math.max(mx, Number(g[1])); } });
    return mx + 1;
  }
  function noteSupplierSeq(ctx, supplierId) {
    var g = /(\d+)$/.exec(supplierId), t = T(ctx, 'RM_Code_Sequences'), row = t.all().filter(function (r) { return r.seq_key === 'SUPPLIER'; })[0];
    if (!g) return; var n = Number(g[1]);
    if (!row) t.insert([{ seq_key: 'SUPPLIER', seq_type: 'SUPPLIER', category_id: '', last_number: n, updated_at: ctx.now(), updated_by: 'System' }]);
    else if (n > Number(row.last_number)) t.save('seq_key', Object.assign({}, row, { last_number: n, updated_at: ctx.now() }));
  }

  /* ---------- state snapshot used by validation (also by the import preview, which never writes) ---------- */
  function build(ctx) {
    var st = { cats: T(ctx, 'RM_Categories').all(), mats: T(ctx, 'RM_Master').all(), sups: T(ctx, 'Supplier_Master').all(), maps: T(ctx, 'RM_Supplier_Mapping').all() };
    st.catById = {}; st.cats.forEach(function (c) { st.catById[c.category_id] = c; });
    st.catByName = {}; st.cats.forEach(function (c) { st.catByName[c.name_key] = c; });
    st.ident = {}; st.mats.forEach(function (m) { if (m.identity_key) st.ident[m.identity_key] = m; });
    st.supName = {}; st.supGst = {}; st.supCode = {}; st.sups.forEach(function (s) { st.supName[s.name_key] = s; if (s.gstin) (st.supGst[s.gstin] = st.supGst[s.gstin] || []).push(s); st.supCode[s.supplier_code || s.supplier_id] = s; st.supCode[s.supplier_id] = s; });
    st.matCode = {}; st.mats.forEach(function (m) { if (m.material_code) st.matCode[m.material_code] = m; });
    return st;
  }
  var nz = function (v) { var n = Number(v); return v === '' || v === undefined || v === null || !(n > 0) ? '' : n; };   // an unset numeric cell reads back as 0
  var live = function (r) { return r.status === 'Active' || r.status === 'Inactive'; };

  /* ---------- validation ---------- */
  function checkMaterial(src, st, cur, ctx) {
    var errs = [], e = function (p, m) { errs.push({ path: p, message: m }); }, o = {};
    o.name = S(src.material_name, 120); o.category_id = S(src.category_id, 20); o.specification = S(src.specification, 120); o.brand = S(src.brand, 80);
    o.unit = S(src.base_unit, 20); o.status = src.status === 'Inactive' ? 'Inactive' : 'Active';
    var gs = src.gsm === undefined || src.gsm === null ? '' : String(src.gsm).trim(), ms = src.min_stock === undefined || src.min_stock === null ? '' : String(src.min_stock).trim();
    if (o.name.length < 2) e('material_name', 'Enter the material name.');
    var cat = st.catById[o.category_id];
    if (!o.category_id) e('category_id', 'Select the material category.');
    else if (!cat) e('category_id', 'This category does not exist.');
    else if (cat.status !== 'Active' && (!cur || cur.category_id !== o.category_id)) e('category_id', 'This category is inactive. Select an active category.');
    if (!o.unit) e('base_unit', 'Select the unit.'); else if (R.UNITS.indexOf(o.unit) < 0) e('base_unit', 'Select a unit from the list.');
    if (ms === '') o.min_stock = ''; else { var n = VGS.RM.num(ms); if (!(n >= 0 && n <= R.MAX_QTY)) e('min_stock', 'Enter the minimum stock as a number (0 or more).'); else o.min_stock = n; }
    if (gs === '') o.gsm = ''; else { var g = VGS.RM.num(gs); if (!(g > 0 && g <= 5000)) e('gsm', 'Enter the GSM as a number above 0.'); else o.gsm = g; }
    if (cat && isPaper(cat) && o.gsm === '' && !o.specification) e('gsm', 'Enter the GSM or the grade so this paper can be told apart from the others.');
    if (!errs.length) {
      o.identity = identityOf(o.category_id, o.name, o.specification, o.gsm, o.brand);
      var dup = st.ident[o.identity];
      if (dup && (!cur || dup.rm_id !== cur.rm_id)) e('material_name', 'This material already exists as ' + dup.material_code + (dup.status === 'Deleted' ? ' (deleted — ask the Super Admin to restore it)' : dup.status === 'Inactive' ? ' (inactive — reactivate it)' : '') + '. Use a different specification, GSM or brand if this is a separate stock-keeping variant.');
      o.cat = cat; o.label = labelOf(o.name, o.specification, o.gsm);
    }
    return { errs: errs, data: o };
  }
  function checkSupplier(src, st, cur, allowSameGst) {
    var errs = [], e = function (p, m) { errs.push({ path: p, message: m }); }, o = {};
    o.name = S(src.supplier_name, 200); o.contact = S(src.contact_person, 120); o.phone = S(src.phone, 40); o.email = S(src.email, 200); o.gstin = S(src.gstin, 20).toUpperCase();
    o.address = S(src.address, 500); o.city = S(src.city, 100); o.terms = S(src.payment_terms, 120); o.remarks = S(src.remarks, 1000); o.status = src.status === 'Inactive' ? 'Inactive' : 'Active';
    if (o.name.length < 2) e('supplier_name', 'Enter the supplier name.');
    if (o.phone) { var ph = V.phone(o.phone); if (!ph) e('phone', 'Enter a valid 10-digit mobile number or a landline with STD code.'); else o.phone = ph; }
    if (o.email && !V.email(o.email)) e('email', 'Enter a valid email address.');
    if (o.gstin && !V.gstin(o.gstin)) e('gstin', 'This is not a valid GSTIN format (15 characters). Format is checked only; the registration is not verified.');
    if (!errs.length) {
      var d = st.supName[nk(o.name)];
      if (d && (!cur || d.supplier_id !== cur.supplier_id)) e('supplier_name', 'A supplier with this name already exists as ' + (d.supplier_code || d.supplier_id) + (d.status === 'Deleted' ? ' (deleted — ask the Super Admin to restore it)' : '') + '.');
      var sg = o.gstin ? (st.supGst[o.gstin] || []).filter(function (s) { return !cur || s.supplier_id !== cur.supplier_id; }) : [];
      if (sg.length && !allowSameGst) { errs.push({ path: 'gstin', message: 'GSTIN already belongs to ' + sg[0].supplier_name + ' (' + (sg[0].supplier_code || sg[0].supplier_id) + '). Confirm only if this is a different branch of the same business.', dup_gstin: true }); }
      o.sameGst = sg.length ? sg[0].supplier_id : '';
    }
    return { errs: errs, data: o };
  }

  /* ---------- writers (call inside ctx.lock.run) ---------- */
  function insertMaterial(ctx, user, o, st, ent, batch, reqId) {
    var now = ctx.now(), n = nextNo(ctx, o.category_id, st.mats), code = 'RM-' + o.cat.short_code + '-' + U().pad4(n);
    while (st.matCode[code]) { n = nextNo(ctx, o.category_id, st.mats); code = 'RM-' + o.cat.short_code + '-' + U().pad4(n); }
    var rec = { rm_id: X.id(ctx, 'RM', 'RM', false), rm_type: rmTypeOf(o.cat), grade: o.label, grade_key: nk(o.label), status: o.status, version: 1, created_at: now, created_by: user.name, updated_at: now, updated_by: user.name,
      category: o.cat.category_name, variant: '', base_unit: o.unit, department: '', store_location: '', packaging: '', pack_size: '', min_stock: o.min_stock, remarks: '',
      material_code: code, material_name: o.name, category_id: o.category_id, specification: o.specification, gsm: o.gsm, brand: o.brand, identity_key: o.identity, request_id: reqId || '', deleted_at: '', deleted_by: '', delete_reason: '', delete_batch: '' };
    T(ctx, 'RM_Master').insert([rec]); st.mats.push(rec); st.ident[rec.identity_key] = rec; st.matCode[code] = rec;
    ent.push(ev('MATERIAL_CREATE', 'RM', rec.rm_id, 'material', '', code + ' · ' + o.label + ' · ' + o.cat.category_name + ' · ' + o.unit + (batch ? ' · ' + batch : '')));
    return rec;
  }
  function insertSupplier(ctx, user, o, st, ent, batch, reqId) {
    var now = ctx.now(), idn = X.idn(ctx, 'SUP', 'SUP', false), id = idn.id;
    var rec = { supplier_id: id, supplier_name: o.name, name_key: nk(o.name), contact_person: o.contact, phone: o.phone, email: o.email, gstin: o.gstin, address: o.address, city: o.city, payment_terms: o.terms,
      status: o.status, version: 1, created_at: now, created_by: user.name, updated_at: now, updated_by: user.name, supplier_code: id, remarks: o.remarks, request_id: reqId || '', deleted_at: '', deleted_by: '', delete_reason: '', delete_batch: '' };
    T(ctx, 'Supplier_Master').insert([rec]); noteSupplierSeq(ctx, id);
    st.sups.push(rec); st.supName[rec.name_key] = rec; st.supCode[id] = rec; if (rec.gstin) (st.supGst[rec.gstin] = st.supGst[rec.gstin] || []).push(rec);
    ent.push(ev('SUPPLIER_CREATE', 'Supplier', id, 'supplier', '', rec.supplier_name + ' · ' + (rec.city || '—') + ' · ' + (rec.gstin || 'no GSTIN') + (o.sameGst ? ' · same GSTIN as ' + o.sameGst + ' (confirmed different branch)' : '') + (batch ? ' · ' + batch : '')));
    return rec;
  }
  /** Makes the active links of one material (or one supplier) exactly the given list. Old links are set Inactive, never deleted. */
  function syncLinks(ctx, user, side, id, otherIds, ent, st, reason) {
    var tbl = T(ctx, 'RM_Supplier_Mapping'), maps = tbl.all(), now = ctx.now(), want = {};
    otherIds.forEach(function (x) { want[x] = 1; });
    var mat = side === 'material' ? st.mats.filter(function (m) { return m.rm_id === id; })[0] : null;
    maps.forEach(function (m) {
      var mine = side === 'material' ? m.rm_id === id : m.supplier_id === id, other = side === 'material' ? m.supplier_id : m.rm_id;
      if (!mine) return;
      if (want[other] && m.status !== 'Active') { tbl.save('map_id', Object.assign({}, m, { status: 'Active', version: m.version + 1, updated_at: now, updated_by: user.name })); ent.push(ev('MAPPING_STATUS', 'Mapping', m.map_id, 'status', m.status, 'Active', reason)); }
      if (!want[other] && m.status === 'Active') { tbl.save('map_id', Object.assign({}, m, { status: 'Inactive', version: m.version + 1, updated_at: now, updated_by: user.name })); ent.push(ev('MAPPING_STATUS', 'Mapping', m.map_id, 'status', 'Active', 'Inactive', reason || 'Link removed')); }
      delete want[other];
    });
    Object.keys(want).forEach(function (other) {
      var rid = side === 'material' ? id : other, sid = side === 'material' ? other : id, mm = side === 'material' ? mat : st.mats.filter(function (x) { return x.rm_id === rid; })[0];
      var rec = { map_id: X.id(ctx, 'MAP', 'MAP', false), rm_id: rid, supplier_id: sid, pair_key: rid + '|' + sid, specification: mm ? (mm.specification || '') : '', status: 'Active', version: 1, created_at: now, created_by: user.name, updated_at: now, updated_by: user.name };
      tbl.insert([rec]); st.maps.push(rec);
      ent.push(ev('MAPPING_CREATE', 'Mapping', rec.map_id, 'material-supplier', '', rid + ' ← ' + sid));
    });
  }
  function activeIds(list, idKey, ids, errs, path, what) {
    var out = [], seen = {};
    (Array.isArray(ids) ? ids : []).forEach(function (x) {
      x = S(x, 30); if (!x || seen[x]) return; seen[x] = 1;
      var r = list.filter(function (y) { return y[idKey] === x; })[0];
      if (!r) errs.push({ path: path, message: 'Unknown ' + what + ' ' + x + '.' }); else if (r.status !== 'Active') errs.push({ path: path, message: (r.supplier_name || r.material_code || x) + ' is ' + r.status.toLowerCase() + ' and cannot be linked.' }); else out.push(x);
    });
    return out;
  }
  function hasMovements(ctx, rmId) { return T(ctx, 'RM_Stock_Ledger').all().some(function (r) { return r.rm_id === rmId; }); }
  function onHand(ctx, rmId) {
    var bal = R.balances(T(ctx, 'RM_Stock_Ledger').all().filter(function (r) { return r.rm_id === rmId; })), q = 0;
    Object.keys(bal).forEach(function (k) { if (R.isCompanyLoc(bal[k].loc)) q = fix(q + bal[k].qty); });
    return q;
  }
  function batchRef(ctx) { return X.id(ctx, 'MBATCH', 'MB', true); }

  /* ---------- views ---------- */
  function views(ctx, st) {
    var supBy = {}, matBy = {};
    st.sups.forEach(function (s) { supBy[s.supplier_id] = s; }); st.mats.forEach(function (m) { matBy[m.rm_id] = m; });
    var moved = {}; T(ctx, 'RM_Stock_Ledger').all().forEach(function (r) { moved[r.rm_id] = 1; });
    var mats = st.mats.filter(live).map(function (m) {
      var c = st.catById[m.category_id] || {}, links = st.maps.filter(function (p) { return p.rm_id === m.rm_id && p.status === 'Active' && supBy[p.supplier_id] && live(supBy[p.supplier_id]); })
        .map(function (p) { var s = supBy[p.supplier_id]; return { supplier_id: s.supplier_id, supplier_code: s.supplier_code || s.supplier_id, supplier_name: s.supplier_name, status: s.status }; });
      return { rm_id: m.rm_id, material_code: m.material_code, material_name: m.material_name, category_id: m.category_id, category_name: c.category_name || m.rm_type, specification: m.specification || '', gsm: nz(m.gsm), brand: m.brand || '',
        label: m.grade, base_unit: m.base_unit || '', min_stock: nz(m.min_stock), status: m.status, version: m.version, suppliers: links, has_movements: !!moved[m.rm_id], updated_at: m.updated_at, updated_by: m.updated_by, created_at: m.created_at, created_by: m.created_by };
    });
    var sups = st.sups.filter(live).map(function (s) {
      var links = st.maps.filter(function (p) { return p.supplier_id === s.supplier_id && p.status === 'Active' && matBy[p.rm_id] && live(matBy[p.rm_id]); })
        .map(function (p) { var m = matBy[p.rm_id], c = st.catById[m.category_id] || {}; return { rm_id: m.rm_id, material_code: m.material_code, label: m.grade, category_name: c.category_name || m.rm_type, status: m.status }; });
      return { supplier_id: s.supplier_id, supplier_code: s.supplier_code || s.supplier_id, supplier_name: s.supplier_name, contact_person: s.contact_person || '', phone: s.phone || '', email: s.email || '', gstin: s.gstin || '', address: s.address || '', city: s.city || '',
        payment_terms: s.payment_terms || '', remarks: s.remarks || '', status: s.status, version: s.version, materials: links, updated_at: s.updated_at, updated_by: s.updated_by, created_at: s.created_at, created_by: s.created_by };
    });
    var cats = st.cats.map(function (c) { return { category_id: c.category_id, category_name: c.category_name, short_code: c.short_code, status: c.status, version: c.version, core_type: c.core_type || '', materials: st.mats.filter(function (m) { return m.category_id === c.category_id && m.status !== 'Deleted'; }).length,
      next_code: 'RM-' + c.short_code + '-' + U().pad4(previewNo(ctx, c.category_id)), updated_at: c.updated_at, updated_by: c.updated_by }; });
    return { materials: mats, suppliers: sups, categories: cats };
  }
  function bump(rec, user, ctx, extra) { return Object.assign({}, rec, extra || {}, { version: Number(rec.version) + 1, updated_at: ctx.now(), updated_by: user.name }); }
  function delLog(ctx, user, batch, entity, rec, label, action, prev, next, reason, original) { VGS.sales.delLog(ctx, user, batch, entity, rec, label, action, prev, next, reason, 0, original); }

  /* ================= handlers ================= */
  reg('rm.mst.list', false, function (ctx) {
    ensure(ctx); var st = build(ctx), v = views(ctx, st), a = v.materials.filter(function (m) { return m.status === 'Active'; }).length, sa = v.suppliers.filter(function (s) { return s.status === 'Active'; }).length;
    return { categories: v.categories, materials: v.materials, suppliers: v.suppliers, units: R.UNITS, payment_terms: M.PAYMENT_TERMS,
      stats: { total_materials: v.materials.length, active_materials: a, inactive_materials: v.materials.length - a, total_suppliers: v.suppliers.length, active_suppliers: sa, inactive_suppliers: v.suppliers.length - sa } };
  });
  reg('rm.mst.codePreview', false, function (ctx, user, p) {
    ensure(ctx); var cat = T(ctx, 'RM_Categories').all().filter(function (c) { return c.category_id === S(p.category_id, 20); })[0];
    if (!cat) throw VGS.Err('NOT_FOUND', 'Category not found.');
    return { code: 'RM-' + cat.short_code + '-' + U().pad4(previewNo(ctx, cat.category_id)), provisional: true };
  });
  reg('rm.mst.suggestCode', false, function (ctx, user, p) {
    ensure(ctx); var cats = T(ctx, 'RM_Categories').all(), mats = T(ctx, 'RM_Master').all();
    return { short_code: suggestCode(S(p.category_name, 60), takenCodes(cats, mats, S(p.category_id, 20))) };
  });

  /* ----- categories ----- */
  reg('rm.cat.save', false, function (ctx, user, p) {
    ensure(ctx); var errs = [], e = function (path, m) { errs.push({ path: path, message: m }); }, id = S(p.category_id, 20), name = S(p.category_name, 60), short = S(p.short_code, 6).toUpperCase().replace(/\s+/g, ''), status = p.status === 'Inactive' ? 'Inactive' : 'Active', reqId = S(p.request_id, 60);
    if (name.length < 2) e('category_name', 'Enter the category name.');
    if (short && !/^[A-Z][A-Z0-9]{1,4}$/.test(short)) e('short_code', 'Use 2 to 5 letters or digits, starting with a letter (e.g. RES).');
    _checkErrs(errs);
    return ctx.lock.run(function () {
      var cats = T(ctx, 'RM_Categories').all(), mats = T(ctx, 'RM_Master').all(), cur = id ? cats.filter(function (c) { return c.category_id === id; })[0] : null, ent = [];
      if (id && !cur) throw VGS.Err('NOT_FOUND', 'Category not found.');
      if (!cur && reqId) { var again = cats.filter(function (c) { return c.request_id === reqId; })[0]; if (again) return { category_id: again.category_id, short_code: again.short_code, repeated: true }; }
      var dupName = cats.filter(function (c) { return c.name_key === nk(name) && (!cur || c.category_id !== cur.category_id); })[0];
      if (dupName) _fieldErr('category_name', 'A category named "' + dupName.category_name + '" already exists.');
      var taken = takenCodes(cats, mats, cur ? cur.category_id : '');
      if (!short) short = suggestCode(name, taken);
      if (taken[short]) _fieldErr('short_code', 'The short code ' + short + ' is already used by another category or by existing material codes. Choose a different one.');
      if (!cur) {
        var rec = insertCategory(ctx, user, name, short, status, reqId, ent, '');
        VGS.audit(ctx, user, ent); return { category_id: rec.category_id, short_code: rec.short_code, category_name: rec.category_name };
      }
      X.optimistic(cur, p.expected_version, 'category');
      var reason = S(p.reason, 500), next = bump(cur, user, ctx, { category_name: name, name_key: nk(name), short_code: short, code_key: short, status: status });
      if (cur.category_name !== name) ent.push(ev('CATEGORY_RENAME', 'Category', cur.category_id, 'name', cur.category_name, name, reason));
      if (cur.short_code !== short) ent.push(ev('CATEGORY_CODE_CHANGE', 'Category', cur.category_id, 'short code', cur.short_code, short, reason || 'Existing Material Codes are not changed; the new prefix applies to materials created from now on.'));
      if (cur.status !== status) ent.push(ev(status === 'Active' ? 'CATEGORY_ACTIVATE' : 'CATEGORY_DEACTIVATE', 'Category', cur.category_id, 'status', cur.status, status, reason));
      if (!ent.length) return { category_id: cur.category_id, changed: 0 };
      T(ctx, 'RM_Categories').save('category_id', next);
      if (cur.category_name !== name && !cur.core_type) {   // rm_type is the label other screens show; core types (Resin, Hardener, Paper, Glue …) keep theirs so Production is unaffected
        var mt = T(ctx, 'RM_Master'); mats.forEach(function (m) { if (m.category_id === cur.category_id) mt.save('rm_id', Object.assign({}, m, { rm_type: name, category: name })); });
      }
      VGS.audit(ctx, user, ent); return { category_id: cur.category_id, short_code: short, category_name: name, changed: ent.length };
    });
  });

  /* ----- materials ----- */
  reg('rm.mat.save', false, function (ctx, user, p) {
    ensure(ctx); var src = p.material || {}, id = S(src.rm_id, 20), reqId = S(p.request_id, 60), errs;
    return ctx.lock.run(function () {
      var st = build(ctx), cur = id ? st.mats.filter(function (m) { return m.rm_id === id; })[0] : null, ent = [], reason = S(p.reason, 500);
      if (id && (!cur || cur.status === 'Deleted')) throw VGS.Err('NOT_FOUND', 'Material not found.');
      if (!cur && reqId) { var again = st.mats.filter(function (m) { return m.request_id === reqId; })[0]; if (again) return { rm_id: again.rm_id, material_code: again.material_code, repeated: true }; }
      if (cur) X.optimistic(cur, src.expected_version, 'material');
      var chk = checkMaterial(src, st, cur, ctx); errs = chk.errs;
      var sids = []; if (Array.isArray(p.supplier_ids)) sids = activeIds(st.sups.filter(live), 'supplier_id', p.supplier_ids, errs, 'supplier_ids', 'supplier');
      if (cur && !errs.length && cur.base_unit && chk.data.unit !== cur.base_unit && hasMovements(ctx, cur.rm_id)) errs.push({ path: 'base_unit', message: 'The unit cannot be changed because stock movements already exist for this material.' });
      _checkErrs(errs);
      var o = chk.data;
      if (!cur) {
        var rec = insertMaterial(ctx, user, o, st, ent, '', reqId);
        if (Array.isArray(p.supplier_ids)) syncLinks(ctx, user, 'material', rec.rm_id, sids, ent, st, '');
        VGS.audit(ctx, user, ent); return { rm_id: rec.rm_id, material_code: rec.material_code };
      }
      var next = bump(cur, user, ctx, { material_name: o.name, category_id: o.category_id, rm_type: rmTypeOf(o.cat), category: o.cat.category_name, specification: o.specification, gsm: o.gsm, brand: o.brand, base_unit: o.unit, min_stock: o.min_stock,
        status: o.status, grade: o.label, grade_key: nk(o.label), identity_key: o.identity });
      var F = [['material_name', 'name'], ['specification', 'specification'], ['gsm', 'GSM'], ['brand', 'brand'], ['base_unit', 'unit'], ['min_stock', 'minimum stock']];
      F.forEach(function (f) { if (String(f[0] === 'gsm' || f[0] === 'min_stock' ? nz(cur[f[0]]) : (cur[f[0]] === undefined ? '' : cur[f[0]])) !== String(f[0] === 'gsm' || f[0] === 'min_stock' ? nz(next[f[0]]) : next[f[0]])) ent.push(ev('MATERIAL_UPDATE', 'RM', cur.rm_id, f[1], cur[f[0]], next[f[0]], reason)); });
      if (cur.category_id !== o.category_id) { var oc = st.catById[cur.category_id]; ent.push(ev('MATERIAL_CATEGORY_CHANGE', 'RM', cur.rm_id, 'category', oc ? oc.category_name : cur.category_id, o.cat.category_name, (reason ? reason + ' · ' : '') + 'Material Code ' + cur.material_code + ' is unchanged')); }
      if (cur.status !== o.status) ent.push(ev(o.status === 'Active' ? 'MATERIAL_ACTIVATE' : 'MATERIAL_DEACTIVATE', 'RM', cur.rm_id, 'status', cur.status, o.status, reason));
      var before = ent.length;
      if (Array.isArray(p.supplier_ids)) syncLinks(ctx, user, 'material', cur.rm_id, sids, ent, st, reason);
      if (before === 0 && ent.length === 0) return { rm_id: cur.rm_id, material_code: cur.material_code, changed: 0 };
      if (ent.some(function (x) { return x.action !== 'MAPPING_STATUS' && x.action !== 'MAPPING_CREATE'; })) T(ctx, 'RM_Master').save('rm_id', next);
      VGS.audit(ctx, user, ent); return { rm_id: cur.rm_id, material_code: cur.material_code, changed: ent.length };
    });
  });

  function bulk(ctx, user, p, kind, action) {   // kind 'material' | 'supplier'; action 'Active' | 'Inactive' | 'delete' | 'restore'
    ensureTabs(ctx);
    var inp = VGS.sales.delInput(p, kind === 'material' ? 'material' : 'supplier'), isMat = kind === 'material';
    return ctx.lock.run(function () {
      var tbl = T(ctx, isMat ? 'RM_Master' : 'Supplier_Master'), key = isMat ? 'rm_id' : 'supplier_id', all = tbl.all(), st = build(ctx), batch = batchRef(ctx), now = ctx.now(), done = [], skipped = [], ent = [];
      inp.ids.forEach(function (id) {
        var r = all.filter(function (x) { return x[key] === id; })[0], lbl = r ? (isMat ? r.material_code + ' · ' + r.grade : (r.supplier_code || r.supplier_id) + ' · ' + r.supplier_name) : id;
        if (!r) { skipped.push({ id: id, reason: 'Not found.' }); return; }
        if (action === 'restore') {
          if (r.status !== 'Deleted') { skipped.push({ id: id, label: lbl, reason: 'Not a deleted record.' }); return; }
          if (isMat) { var d1 = st.mats.filter(function (x) { return x.rm_id !== id && x.identity_key === r.identity_key && x.status !== 'Deleted'; })[0]; if (d1) { skipped.push({ id: id, label: lbl, reason: 'Not eligible: ' + d1.material_code + ' now has the same identity.' }); return; } }
          else { var d2 = st.sups.filter(function (x) { return x.supplier_id !== id && x.name_key === r.name_key && x.status !== 'Deleted'; })[0]; if (d2) { skipped.push({ id: id, label: lbl, reason: 'Not eligible: ' + (d2.supplier_code || d2.supplier_id) + ' now has the same name.' }); return; } }
          tbl.save(key, bump(r, user, ctx, { status: 'Inactive' }));
          delLog(ctx, user, batch, isMat ? 'RM Material' : 'Supplier', id, lbl, 'RESTORED', 'Deleted', 'Inactive', inp.reason, { deleted_by: r.deleted_by, deleted_at: r.deleted_at, delete_reason: r.delete_reason, delete_batch: r.delete_batch });
          ent.push(ev(isMat ? 'MATERIAL_RESTORE' : 'SUPPLIER_RESTORE', isMat ? 'RM' : 'Supplier', id, 'status', 'Deleted', 'Inactive', batch + ' (deleted in ' + r.delete_batch + ') · ' + inp.reason + ' · restored as Inactive; review and activate'));
          done.push(id); return;
        }
        if (r.status === 'Deleted') { skipped.push({ id: id, label: lbl, reason: 'Already deleted.' }); return; }
        if (action === 'delete') {
          if (isMat && onHand(ctx, id) > 1e-9) { skipped.push({ id: id, label: lbl, reason: 'Stock is on hand (' + onHand(ctx, id) + ' ' + (r.base_unit || '') + '). Move or consume it first; the record is kept until then.' }); return; }
          tbl.save(key, bump(r, user, ctx, { status: 'Deleted', deleted_at: now, deleted_by: user.email || user.name, delete_reason: inp.reason, delete_batch: batch }));
          delLog(ctx, user, batch, isMat ? 'RM Material' : 'Supplier', id, lbl, 'DELETED', r.status, 'Deleted', inp.reason, isMat ? views(ctx, st).materials.filter(function (m) { return m.rm_id === id; })[0] : views(ctx, st).suppliers.filter(function (s) { return s.supplier_id === id; })[0]);
          ent.push(ev(isMat ? 'MATERIAL_DELETE' : 'SUPPLIER_DELETE', isMat ? 'RM' : 'Supplier', id, 'status', r.status, 'Deleted', batch + ' · ' + (user.email || user.name) + ' · ' + inp.reason + ' (history kept)'));
          done.push(id); return;
        }
        if (r.status === action) { skipped.push({ id: id, label: lbl, reason: 'Already ' + action.toLowerCase() + '.' }); return; }
        tbl.save(key, bump(r, user, ctx, { status: action }));
        ent.push(ev((isMat ? 'MATERIAL_' : 'SUPPLIER_') + (action === 'Active' ? 'ACTIVATE' : 'DEACTIVATE'), isMat ? 'RM' : 'Supplier', id, 'status', r.status, action, batch + ' · ' + inp.reason));
        done.push(id);
      });
      if (inp.ids.length > 1) ent.push(ev('MASTER_BULK', 'Batch', batch, kind + ' ' + action, '', done.length + ' done, ' + skipped.length + ' skipped', inp.reason));
      VGS.audit(ctx, user, ent);
      return { batch_ref: batch, done: done, skipped: skipped };
    });
  }
  function statusInput(p) { var s = p.status === 'Inactive' ? 'Inactive' : 'Active'; return s; }
  reg('rm.mat.status', false, function (ctx, user, p) { ensure(ctx); return bulk(ctx, user, p, 'material', statusInput(p)); });
  reg('rm.mat.delete', false, function (ctx, user, p) { ensure(ctx); return bulk(ctx, user, p, 'material', 'delete'); });
  reg('rm.mat.restore', false, function (ctx, user, p) { ensure(ctx); return bulk(ctx, user, p, 'material', 'restore'); });

  /* ----- suppliers ----- */
  reg('rm.sup.save', false, function (ctx, user, p) {
    ensure(ctx); var src = p.supplier || {}, id = S(src.supplier_id, 20), reqId = S(p.request_id, 60);
    return ctx.lock.run(function () {
      var st = build(ctx), cur = id ? st.sups.filter(function (s) { return s.supplier_id === id; })[0] : null, ent = [], reason = S(p.reason, 500);
      if (id && (!cur || cur.status === 'Deleted')) throw VGS.Err('NOT_FOUND', 'Supplier not found.');
      if (!cur && reqId) { var again = st.sups.filter(function (s) { return s.request_id === reqId; })[0]; if (again) return { supplier_id: again.supplier_id, supplier_code: again.supplier_code, repeated: true }; }
      if (cur) X.optimistic(cur, src.expected_version, 'supplier');
      var chk = checkSupplier(src, st, cur, p.allow_same_gstin === true), errs = chk.errs, mids = [];
      if (Array.isArray(p.material_ids)) mids = activeIds(st.mats.filter(live), 'rm_id', p.material_ids, errs, 'material_ids', 'material');
      _checkErrs(errs);
      var o = chk.data;
      if (!cur) {
        var rec = insertSupplier(ctx, user, o, st, ent, '', reqId);
        if (Array.isArray(p.material_ids)) syncLinks(ctx, user, 'supplier', rec.supplier_id, mids, ent, st, '');
        VGS.audit(ctx, user, ent); return { supplier_id: rec.supplier_id, supplier_code: rec.supplier_code };
      }
      var next = bump(cur, user, ctx, { supplier_name: o.name, name_key: nk(o.name), contact_person: o.contact, phone: o.phone, email: o.email, gstin: o.gstin, address: o.address, city: o.city, payment_terms: o.terms, remarks: o.remarks, status: o.status });
      [['supplier_name', 'name'], ['contact_person', 'contact person'], ['phone', 'phone'], ['email', 'email'], ['gstin', 'GSTIN'], ['address', 'address'], ['city', 'city'], ['payment_terms', 'payment terms'], ['remarks', 'remarks']].forEach(function (f) {
        if (String(cur[f[0]] === undefined ? '' : cur[f[0]]) !== String(next[f[0]])) ent.push(ev('SUPPLIER_UPDATE', 'Supplier', cur.supplier_id, f[1], cur[f[0]], next[f[0]], reason)); });
      if (cur.status !== o.status) ent.push(ev(o.status === 'Active' ? 'SUPPLIER_ACTIVATE' : 'SUPPLIER_DEACTIVATE', 'Supplier', cur.supplier_id, 'status', cur.status, o.status, reason));
      var had = ent.length;
      if (Array.isArray(p.material_ids)) syncLinks(ctx, user, 'supplier', cur.supplier_id, mids, ent, st, reason);
      if (!ent.length) return { supplier_id: cur.supplier_id, supplier_code: cur.supplier_code, changed: 0 };
      if (had) T(ctx, 'Supplier_Master').save('supplier_id', next);
      VGS.audit(ctx, user, ent); return { supplier_id: cur.supplier_id, supplier_code: cur.supplier_code, changed: ent.length };
    });
  });
  reg('rm.sup.status', false, function (ctx, user, p) { ensure(ctx); return bulk(ctx, user, p, 'supplier', statusInput(p)); });
  reg('rm.sup.delete', false, function (ctx, user, p) { ensure(ctx); return bulk(ctx, user, p, 'supplier', 'delete'); });
  reg('rm.sup.restore', false, function (ctx, user, p) { ensure(ctx); return bulk(ctx, user, p, 'supplier', 'restore'); });

  /** Super Admin only: deleted materials and suppliers with who / when / why / batch. */
  reg('rm.mst.deleted', false, function (ctx) {
    ensure(ctx); var st = build(ctx);
    return { materials: st.mats.filter(function (m) { return m.status === 'Deleted'; }).map(function (m) { return { id: m.rm_id, label: m.material_code + ' · ' + m.grade, deleted_by: m.deleted_by, deleted_at: m.deleted_at, reason: m.delete_reason, batch: m.delete_batch }; }),
      suppliers: st.sups.filter(function (s) { return s.status === 'Deleted'; }).map(function (s) { return { id: s.supplier_id, label: (s.supplier_code || s.supplier_id) + ' · ' + s.supplier_name, deleted_by: s.deleted_by, deleted_at: s.deleted_at, reason: s.delete_reason, batch: s.delete_batch }; }) };
  });

  /* ----- Excel import (client reads the file; the server validates every row itself and issues every ID and code) ----- */
  function splitList(v) { return String(v || '').split(/[;,\n]/).map(function (x) { return x.trim(); }).filter(Boolean); }
  function planRow(ctx, user, kind, raw, st, commit, ent, batch) {
    var res = { row: raw.row, status: 'valid', errors: [], notes: [], label: '' }, links = [];
    if (kind === 'materials') {
      var cat = st.catByName[nk(raw.category)];
      var src = { material_name: raw.material_name, category_id: cat ? cat.category_id : '', specification: raw.specification, gsm: raw.gsm, brand: raw.brand, base_unit: unitFix(raw.unit), min_stock: raw.min_stock, status: /^inactive$/i.test(raw.status || '') ? 'Inactive' : 'Active' };
      res.label = [raw.material_name, raw.specification].filter(Boolean).join(' — ');
      if (raw.category && !cat) res.errors.push('Category "' + raw.category + '" does not exist. Add it under Settings → Masters & Dropdowns first.');
      else if (!raw.category) res.errors.push('Category is required.');
      var chk = cat ? checkMaterial(src, st, null, ctx) : { errs: [], data: null };
      chk.errs.forEach(function (x) { res.errors.push(x.message); });
      if (chk.errs.length && chk.errs.some(function (x) { return /already exists as/.test(x.message); })) res.status = 'duplicate';
      splitList(raw.suppliers).forEach(function (k) { var s = st.supCode[k] || st.supName[nk(k)]; if (!s || s.status !== 'Active') res.errors.push('Supplier "' + k + '" is not an active registered supplier.'); else links.push(s.supplier_id); });
      if (raw.material_code) res.notes.push('Material Code in the file is ignored; the system issues the code.');
      if (!res.errors.length && chk.data) {
        if (commit) { var rec = insertMaterial(ctx, user, chk.data, st, ent, batch, ''); if (links.length) syncLinks(ctx, user, 'material', rec.rm_id, links, ent, st, ''); res.code = rec.material_code; }
        else { var fake = { rm_id: 'NEW', identity_key: chk.data.identity, material_code: '(new)', status: 'Active' }; st.ident[chk.data.identity] = fake; res.code = 'RM-' + chk.data.cat.short_code + '-…'; }
      }
    } else {
      var s2 = { supplier_name: raw.supplier_name, contact_person: raw.contact_person, phone: raw.phone, email: raw.email, gstin: raw.gstin, address: raw.address, city: raw.city, payment_terms: raw.payment_terms, remarks: raw.remarks, status: /^inactive$/i.test(raw.status || '') ? 'Inactive' : 'Active' };
      res.label = raw.supplier_name || '';
      var c2 = checkSupplier(s2, st, null, false); c2.errs.forEach(function (x) { res.errors.push(x.message); });
      if (c2.errs.some(function (x) { return /already exists as|already belongs to/.test(x.message); })) res.status = 'duplicate';
      splitList(raw.materials).forEach(function (k) { var m = st.matCode[k]; if (!m || m.status !== 'Active') res.errors.push('Material "' + k + '" is not an active material code.'); else links.push(m.rm_id); });
      if (raw.supplier_code) res.notes.push('Supplier Code in the file is ignored; the system issues the code.');
      if (!res.errors.length) {
        if (commit) { var rs = insertSupplier(ctx, user, c2.data, st, ent, batch, ''); if (links.length) syncLinks(ctx, user, 'supplier', rs.supplier_id, links, ent, st, ''); res.code = rs.supplier_code; }
        else { var fk = { supplier_id: 'NEW', supplier_name: raw.supplier_name, name_key: nk(raw.supplier_name), gstin: c2.data.gstin, status: 'Active' }; st.supName[fk.name_key] = fk; if (fk.gstin) (st.supGst[fk.gstin] = st.supGst[fk.gstin] || []).push(fk); res.code = 'SUP-…'; }
      }
    }
    if (res.errors.length && res.status === 'valid') res.status = 'invalid';
    return res;
  }
  function unitFix(u) { u = S(u, 20); var map = { kg: 'KG', kgs: 'KG', litre: 'Litre', liter: 'Litre', l: 'Litre', metre: 'Metre', meter: 'Metre', piece: 'Piece', pieces: 'Piece', pcs: 'Piece', sheet: 'Sheet', sheets: 'Sheet', roll: 'Rolls', rolls: 'Rolls', box: 'Boxes', boxes: 'Boxes', bag: 'Bags', bags: 'Bags', tank: 'Tanks', tanks: 'Tanks' }; return map[u.toLowerCase()] || u; }
  function importInput(p) {
    var kind = p.kind === 'suppliers' ? 'suppliers' : 'materials', rows = Array.isArray(p.rows) ? p.rows : [];
    if (!rows.length) throw VGS.Err('VALIDATION', 'The file has no rows to import.');
    if (rows.length > M.MAX_IMPORT) throw VGS.Err('VALIDATION', 'Import at most ' + M.MAX_IMPORT + ' rows at a time.');
    var cols = kind === 'materials' ? ['row', 'material_code', 'material_name', 'category', 'specification', 'gsm', 'brand', 'unit', 'min_stock', 'status', 'suppliers'] : ['row', 'supplier_code', 'supplier_name', 'contact_person', 'phone', 'email', 'gstin', 'address', 'city', 'payment_terms', 'remarks', 'status', 'materials'];
    return { kind: kind, rows: rows.map(function (r, i) { var o = {}; cols.forEach(function (c) { o[c] = c === 'row' ? (Number(r.row) || i + 2) : S(r[c], 1000); }); return o; }) };
  }
  reg('rm.mst.import.check', false, function (ctx, user, p) {
    ensure(ctx); var inp = importInput(p), st = build(ctx), out = inp.rows.map(function (r) { return planRow(ctx, user, inp.kind, r, st, false, [], ''); });
    var c = { valid: 0, duplicate: 0, invalid: 0 }; out.forEach(function (r) { c[r.status]++; });
    return { kind: inp.kind, rows: out, counts: c };
  });
  reg('rm.mst.import.commit', false, function (ctx, user, p) {
    ensure(ctx); ensureTabs(ctx); var inp = importInput(p);
    return ctx.lock.run(function () {
      var st = build(ctx), ent = [], batch = batchRef(ctx), out = inp.rows.map(function (r) { return planRow(ctx, user, inp.kind, r, st, true, ent, batch); });
      var c = { valid: 0, duplicate: 0, invalid: 0 }; out.forEach(function (r) { c[r.status]++; });
      ent.push(ev('MASTER_IMPORT', 'Batch', batch, inp.kind, '', c.valid + ' imported, ' + c.duplicate + ' duplicates skipped, ' + c.invalid + ' invalid skipped', inp.rows.length + ' row(s) in file'));
      VGS.audit(ctx, user, ent);
      return { batch_ref: batch, kind: inp.kind, rows: out, counts: c, imported: c.valid };
    });
  });

  reg('rm.mst.export', false, function (ctx, user, p) {
    ensure(ctx); var kind = p.kind === 'suppliers' ? 'suppliers' : 'materials', st = build(ctx), v = views(ctx, st), want = Array.isArray(p.ids) && p.ids.length ? {} : null, batch = '';
    if (want) p.ids.forEach(function (x) { want[S(x, 30)] = 1; });
    var rows = kind === 'materials' ? v.materials.filter(function (m) { return !want || want[m.rm_id]; }).map(function (m) { return { material_code: m.material_code, material_name: m.material_name, category: m.category_name, specification: m.specification, gsm: m.gsm, brand: m.brand, unit: m.base_unit, min_stock: m.min_stock, status: m.status, suppliers: m.suppliers.map(function (s) { return s.supplier_code; }).join('; ') } ; })
      : v.suppliers.filter(function (s) { return !want || want[s.supplier_id]; }).map(function (s) { return { supplier_code: s.supplier_code, supplier_name: s.supplier_name, contact_person: s.contact_person, phone: s.phone, email: s.email, gstin: s.gstin, address: s.address, city: s.city, payment_terms: s.payment_terms, remarks: s.remarks, status: s.status, materials: s.materials.map(function (m) { return m.material_code; }).join('; ') }; });
    ctx.lock.run(function () { batch = batchRef(ctx); VGS.audit(ctx, user, [ev('MASTER_EXPORT', 'Batch', batch, kind, '', rows.length + ' row(s)', want ? 'selected records' : 'filtered register')]); });
    return { kind: kind, rows: rows, batch_ref: batch };
  });
});
