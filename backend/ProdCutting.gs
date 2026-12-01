/**
 * VGSIPL Production — ProdCutting.gs
 * Daily Cutting Report: the ACTUAL cutting recorded each day (not a plan). One Cutting Entry holds any number of cutting sizes (Back / Side / Other); each size has L x W x H (mm),
 * pieces and an automatically calculated CBM. Two linked tables: Cutting_Entries (parent) and Cutting_Entry_Sizes (children, always referencing the parent's id).
 *
 * Rules: everything is validated BEFORE the first write; the parent and its sizes are written inside one lock; a parent never exists without its sizes (a new entry's parent row is written last).
 * Totals are summed from the unrounded size CBMs. An entry counts once however many sizes it has. Nothing here touches stock, Sales, Raw Material or Resin tables; reading never writes.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.RMX = VGS.RMX || {};

VGS.CUT = VGS.CUT || {};
VGS.CUT.SCHEMA = {
  Cutting_Entries: ['cutting_entry_id', 'cutting_date', 'month', 'purpose', 'order_id', 'flute', 'total_sizes', 'total_pieces', 'total_cbm', 'remarks', 'size_seq', 'request_id', 'version',
    'created_by', 'created_by_id', 'created_at', 'updated_by', 'updated_by_id', 'updated_at',
    /* appended later (additive columns): an entry saved before them has no status, and counts as Submitted exactly as it always did */
    'shift', 'production_line', 'resin_ref', 'status', 'submitted_at'],
  Cutting_Entry_Sizes: ['cutting_size_id', 'cutting_entry_id', 'size_seq', 'row_no', 'component', 'length_mm', 'width_mm', 'height_mm', 'pieces', 'cbm', 'model_name', 'distributor_mm']
};
VGS.CUT.NUMERIC = { distributor_mm: 1, total_sizes: 1, total_pieces: 1, total_cbm: 1, size_seq: 1, row_no: 1, height_mm: 1, pieces: 1 };   // length_mm, width_mm, cbm, version are already numeric
VGS.CUT.PURPOSES = ['Sales Order', 'Stock', 'Sample', 'Trial / R&D', 'Replacement / Rework', 'Other'];
VGS.CUT.COMPONENTS = ['Back', 'Side', 'Other'];
VGS.CUT.MAX_ROWS = 500;          // far above any real entry; only a guard against a runaway request
VGS.CUT.MAX_DIM = 100000;        // mm
VGS.CUT.MAX_PCS = 10000000;
VGS.CUT.SHIFTS = ['Day', 'Night'];
/** A Draft is not finished stock. Entries saved before statuses existed have none and count, exactly as before. */
VGS.CUT.counted = function (h) { return h.status !== 'Draft'; };

(function () {
  function install() {
    if (VGS._cutInstalled) return; VGS._cutInstalled = true;
    var k, A = 'Admin', ST = 'Stores', P = 'Planning', V = 'Viewer';
    VGS.ADDITIVE_TABS = VGS.ADDITIVE_TABS || {};
    for (k in VGS.CUT.SCHEMA) { VGS.SCHEMA[k] = VGS.CUT.SCHEMA[k]; VGS.ADDITIVE_TABS[k] = 1; }   // new columns are appended to deployed tabs; nothing existing is touched
    for (k in VGS.CUT.NUMERIC) VGS.NUMERIC_COLS[k] = 1;
    var acc = { 'prod.cut.meta': [A, ST, P, V], 'prod.cut.report': [A, ST, P, V], 'prod.cut.get': [A, ST, P, V], 'prod.cut.orders': [A, ST, P], 'prod.cut.resins': [A, ST, P], 'prod.cut.save': [A, ST, P] };
    for (k in acc) VGS.ACCESS[k] = acc[k];
  }
  VGS._ext = VGS._ext || [];
  if (VGS._coreReady) install(); else VGS._ext.push(install);
})();

(function () {
  var X = VGS.RMX, CU = VGS.CUT, U = function () { return VGS.util; };
  function S(v, n) { return VGS.util.str(v, n); }
  function fix(n) { return VGS.calc.fix(n); }
  function T(ctx, n) { return X.T(ctx, n); }
  function pad2(n) { return ('0' + n).slice(-2); }
  function dms(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; }
  /** CBM = L x W x H x pieces / 1,000,000,000 (dimensions in mm). Unrounded apart from removing binary floating-point noise (14 significant digits). */
  CU.cbm = function (l, w, h, pcs) { return fix((l * w * h * pcs) / 1e9); };
  function num(v) { var s = String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); }
  function audit(ctx, user, id, list) { VGS.audit(ctx, user, list.map(function (a) { a.module = 'Production'; a.ref_type = 'CutEntry'; a.ref_id = id; return a; })); }
  function sizeText(s) { return s.component + ' ' + s.length_mm + '×' + s.width_mm + '×' + s.height_mm + ' ×' + s.pieces + ' pcs'; }
  function sizesText(list) { var t = list.map(sizeText).join('; '); return t.length > 480 ? t.slice(0, 477) + '…' : t; }

  function entrySizes(ctx, id) { return T(ctx, 'Cutting_Entry_Sizes').all().filter(function (s) { return s.cutting_entry_id === id; }).sort(function (a, b) { return a.row_no - b.row_no; }); }
  function loadEntry(ctx, id) {
    var h = T(ctx, 'Cutting_Entries').all().filter(function (e) { return e.cutting_entry_id === id; })[0];
    if (!h) throw VGS.Err('NOT_FOUND', 'Cutting entry not found.');
    return { h: h, sizes: entrySizes(ctx, id) };
  }
  /** Orders a cutting entry may reference: every Sales order that exists and is not cancelled. */
  function orderRows(ctx) {
    var models = {}; T(ctx, 'Sales_Order_Models').all().forEach(function (m) { (models[m.order_id] = models[m.order_id] || []).push(m); });
    return T(ctx, 'Sales_Orders').all().filter(function (o) { return o.status !== 'Cancelled'; }).map(function (o) {
      var ms = (models[o.order_id] || []).filter(function (m) { return m.items_version === o.items_version; }).sort(function (a, b) { return a.model_seq - b.model_seq; });
      return { order_id: o.order_id, customer_name: o.customer_name, status: o.status, committed_dispatch_date: o.committed_dispatch_date, models: ms.map(function (m) { return m.model_name; }) };
    });
  }
  function orderById(ctx, id) { return T(ctx, 'Sales_Orders').all().filter(function (o) { return o.order_id === id; })[0] || null; }

  /** Validates the whole request and returns clean header + sizes, or throws every problem at once. Nothing is written here. */
  function resolve(ctx, p, cur) {
    var errs = [], h = p.header || {}, e = function (path, msg) { X.err(errs, path, msg); }, today = X.today(ctx);
    var date = S(h.cutting_date, 10), purpose = S(h.purpose, 40), order = S(h.order_id, 40), flute = S(h.flute, 40), remarks = S(h.remarks, 500), submit = !!p.submit;
    var shift = S(h.shift, 20), line = S(h.production_line, 40), resin = S(h.resin_ref, 40);
    if (shift && CU.SHIFTS.indexOf(shift) < 0) e('shift', 'Select Day or Night.');
    if (!U().isDate(date)) e('cutting_date', 'Enter the cutting date.'); else if (date > today) e('cutting_date', 'The cutting date cannot be in the future.');
    if (CU.PURPOSES.indexOf(purpose) < 0) e('purpose', 'Select the production purpose.');
    if (purpose === 'Sales Order') {
      if (!order) { if (submit) e('order_id', 'Select the Sales Order ID.'); }
      else {
        var o = orderById(ctx, order);
        if (!o) e('order_id', 'This Sales Order ID was not found in the Sales module.');
        else if (o.status === 'Cancelled' && !(cur && cur.order_id === order)) e('order_id', 'This Sales Order is cancelled. Select another order.');
      }
    } else order = '';                                   // the field is hidden for every other purpose, so nothing stale is kept
    if (!flute && submit) e('flute', 'Enter the flute.');
    var raw = Array.isArray(p.sizes) ? p.sizes : [], sizes = [];
    if (!raw.length) e('sizes', 'Add at least one cutting size.');
    if (raw.length > CU.MAX_ROWS) e('sizes', 'At most ' + CU.MAX_ROWS + ' cutting sizes in one entry.');
    var prev = {}; ((cur && cur.sizes) || []).forEach(function (s) { prev[s.cutting_size_id] = s; });
    raw.slice(0, CU.MAX_ROWS).forEach(function (r, i) {
      var pth = 'sizes[' + i + '].', comp = S(r.component, 20), L = num(r.length_mm), W = num(r.width_mm), H = num(r.height_mm), pcs = num(r.pieces), lab = 'Size ' + (i + 1) + ': ';
      var model = S(r.model_name, 80), D = num(r.distributor_mm);
      if (D === D && r.distributor_mm !== '' && r.distributor_mm !== null && r.distributor_mm !== undefined && (!(D > 0) || D > CU.MAX_DIM)) e(pth + 'distributor_mm', lab + 'the distributor must be more than 0 mm, or left blank.');
      if (CU.COMPONENTS.indexOf(comp) < 0) e(pth + 'component', lab + 'select Back, Side or Other.');
      [['length_mm', L, 'length (L)'], ['width_mm', W, 'width (W)'], ['height_mm', H, 'height (H)']].forEach(function (d) {
        if (!(d[1] > 0) || !isFinite(d[1])) e(pth + d[0], lab + 'enter the ' + d[2] + ' in mm (more than 0).'); else if (d[1] > CU.MAX_DIM) e(pth + d[0], lab + 'the ' + d[2] + ' looks too large. Enter millimetres.');
      });
      if (!(pcs >= 1) || !isFinite(pcs) || Math.floor(pcs) !== pcs) e(pth + 'pieces', lab + 'pieces must be a whole number, 1 or more.'); else if (pcs > CU.MAX_PCS) e(pth + 'pieces', lab + 'pieces looks too large.');
      sizes.push({ keep: S(r.cutting_size_id, 60), model_name: model, distributor_mm: (D > 0 && isFinite(D) ? fix(D) : ''), component: comp, length_mm: fix(L), width_mm: fix(W), height_mm: fix(H), pieces: pcs, cbm: CU.cbm(L, W, H, pcs) });
    });
    if (resin) {
      var re = T(ctx, 'Resin_Production_Entries').all().filter(function (x) { return x.entry_id === resin; })[0];
      if (!re) e('resin_ref', 'This Resin Production entry was not found.');
      else if (submit && ['Submitted', 'Verified'].indexOf(re.status) < 0 && !(cur && cur.resin_ref === resin)) e('resin_ref', 'Only a Submitted or Verified Resin Production entry can be linked. ' + resin + ' is ' + re.status + '.');
    }
    _checkErrs(errs);
    var tp = 0, tc = 0; sizes.forEach(function (s) { tp += s.pieces; tc += s.cbm; });
    return { submit: submit, header: { cutting_date: date, month: date.slice(0, 7), purpose: purpose, order_id: order, flute: flute, shift: shift, production_line: line, resin_ref: resin, remarks: remarks, total_sizes: sizes.length, total_pieces: tp, total_cbm: fix(tc) }, sizes: sizes, prev: prev };
  }

  /** Register rows: one per cutting size. */
  function allRows(ctx) {
    var by = {}; T(ctx, 'Cutting_Entry_Sizes').all().forEach(function (s) { (by[s.cutting_entry_id] = by[s.cutting_entry_id] || []).push(s); });
    var out = [], cust = {}; T(ctx, 'Sales_Orders').all().forEach(function (o) { cust[o.order_id] = o.customer_name; });
    T(ctx, 'Cutting_Entries').all().forEach(function (h) {
      (by[h.cutting_entry_id] || []).sort(function (a, b) { return a.row_no - b.row_no; }).forEach(function (s) {
        out.push({ cutting_size_id: s.cutting_size_id, entry_id: h.cutting_entry_id, version: h.version, month: h.month, date: h.cutting_date, order_id: h.order_id, purpose: h.purpose, flute: h.flute, row_no: s.row_no,
          component: s.component, length_mm: s.length_mm, width_mm: s.width_mm, height_mm: s.height_mm, pieces: s.pieces, cbm: s.cbm, model_name: s.model_name || '', distributor_mm: s.distributor_mm === '' || s.distributor_mm == null ? null : s.distributor_mm,
          status: h.status || 'Submitted', shift: h.shift || '', line: h.production_line || '', resin_ref: h.resin_ref || '', customer_name: cust[h.order_id] || '', remarks: h.remarks || '', created_by: h.created_by, updated_at: h.updated_at, entry_sizes: h.total_sizes, entry_pieces: h.total_pieces, entry_cbm: h.total_cbm });
      });
    });
    return out;
  }
  function select(rows, per, f) {
    var q = U().key(f.q || '');
    return rows.filter(function (r) {
      if (r.date < per.start || r.date > per.end) return false;
      if (f.purpose && r.purpose !== f.purpose) return false;
      if (f.order_id && r.order_id !== f.order_id) return false;
      if (f.model && r.model_name !== f.model) return false;
      if (f.component && r.component !== f.component) return false;
      if (f.resin_ref && r.resin_ref !== f.resin_ref) return false;
      if (f.line && r.line !== f.line) return false;
      if (f.shift && r.shift !== f.shift) return false;
      if (f.status && r.status !== f.status) return false;
      if (f.dims && !(f.dims[0] === r.length_mm && f.dims[1] === r.width_mm && f.dims[2] === r.height_mm)) return false;
      if (q && (U().key(r.order_id).indexOf(q) < 0 && U().key(r.flute).indexOf(q) < 0 && U().key(r.entry_id).indexOf(q) < 0)) return false;
      return true;
    });
  }
  /** Unique entries, size rows, pieces and CBM of the selected rows. An entry is counted ONCE however many of its sizes are selected. */
  function specKey(r) { return [r.component, r.model_name || '', r.length_mm, r.width_mm, r.height_mm, r.distributor_mm == null ? '' : r.distributor_mm, r.flute || ''].join('|'); }
  /** Confirmed totals only: a Draft never counts. Sizes Processed is the number of DISTINCT specifications, not the number of rows. */
  function totals(rows) {
    var seen = {}, specs = {}, t = { entries: 0, sizes: 0, size_rows: 0, pieces: 0, cbm: 0, drafts: 0 }, dseen = {};
    rows.forEach(function (r) {
      if (r.status === 'Draft') { if (!dseen[r.entry_id]) { dseen[r.entry_id] = 1; t.drafts++; } return; }
      if (!seen[r.entry_id]) { seen[r.entry_id] = 1; t.entries++; } t.size_rows++; t.pieces += r.pieces; t.cbm += r.cbm; specs[specKey(r)] = 1;
    });
    t.sizes = Object.keys(specs).length; t.cbm = fix(t.cbm); return t;
  }
  function topSizes(rows, n) {
    var by = {}, order = [];
    rows.forEach(function (r) { if (r.status === 'Draft') return; var k = specKey(r), g = by[k]; if (!g) { g = by[k] = { key: k, component: r.component, model_name: r.model_name, length_mm: r.length_mm, width_mm: r.width_mm, height_mm: r.height_mm, distributor_mm: r.distributor_mm, flute: r.flute, pieces: 0, cbm: 0 }; order.push(g); } g.pieces += r.pieces; g.cbm += r.cbm; });
    order.forEach(function (g) { g.cbm = fix(g.cbm); });
    order.sort(function (a, b) { return b.pieces - a.pieces || b.cbm - a.cbm || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0); });   // pieces, then CBM, then the spec text: always the same order
    return order.slice(0, n);
  }
  /** Real buckets only: daily up to 45 days, weekly (Monday) up to 400 days, otherwise monthly. Days with no cutting are zero, never invented. */
  function trend(rows, per) {
    var days = per.days, gran = days <= 45 ? 'day' : days <= 400 ? 'week' : 'month', by = {}, keys = [];
    function bucket(d) { if (gran === 'day') return d; if (gran === 'month') return d.slice(0, 7); var ms = dms(d), wd = (new Date(ms).getUTCDay() + 6) % 7; return new Date(ms - wd * 86400000).toISOString().slice(0, 10); }
    function add(k) { if (!by[k]) { by[k] = { key: k, pieces: 0, cbm: 0 }; keys.push(k); } return by[k]; }
    var ms0 = dms(per.start), i;
    if (gran === 'day') for (i = 0; i < days; i++) add(new Date(ms0 + i * 86400000).toISOString().slice(0, 10));
    rows.forEach(function (r) { if (r.status === 'Draft') return; var b = add(bucket(r.date)); b.pieces += r.pieces; b.cbm += r.cbm; });
    keys.sort(); return { granularity: gran, points: keys.map(function (k) { var b = by[k]; return { key: k, pieces: b.pieces, cbm: fix(b.cbm) }; }) };
  }
  function parseDims(v) { var m = /^\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*$/i.exec(String(v || '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; }
  /** Block CBM of a Resin Production entry, and how much of it counted cutting entries already used. */
  function resinUse(ctx, exceptEntry) {
    var used = {}; T(ctx, 'Cutting_Entries').all().forEach(function (h) { if (h.resin_ref && h.status !== 'Draft' && h.cutting_entry_id !== exceptEntry) used[h.resin_ref] = (used[h.resin_ref] || 0) + (Number(h.total_cbm) || 0); });
    return used;
  }

  VGS.modules = VGS.modules || [];
  VGS.modules.push(function (reg) {
    reg('prod.cut.meta', false, function (ctx) {
      var lines = []; try { lines = VGS.PROD && VGS.PROD.lines ? VGS.PROD.lines(ctx) : []; } catch (e) { lines = []; }
      return { purposes: CU.PURPOSES, components: CU.COMPONENTS, shifts: CU.SHIFTS, lines: lines, today: X.today(ctx), max_rows: CU.MAX_ROWS };
    });

    /** Specifications a Sales Order asks for, per model and pad: the form copies them into size rows (read-only on Sales). Pending = ordered less what counted cutting entries already cut. */
    function orderSpecs(ctx, id) {
      var o = orderById(ctx, id); if (!o) return [];
      var ms = T(ctx, 'Sales_Order_Models').all().filter(function (m) { return m.order_id === id && m.items_version === o.items_version; }).sort(function (a, b) { return a.model_seq - b.model_seq; }), cut = {};
      var heads = {}; T(ctx, 'Cutting_Entries').all().forEach(function (h) { if (h.order_id === id && h.status !== 'Draft') heads[h.cutting_entry_id] = 1; });
      T(ctx, 'Cutting_Entry_Sizes').all().forEach(function (z) { if (heads[z.cutting_entry_id]) { var k = [z.component, z.length_mm, z.width_mm, z.height_mm].join('|'); cut[k] = (cut[k] || 0) + z.pieces; } });
      var out = [];
      ms.forEach(function (m) {
        T(ctx, 'Sales_Order_Pads').all().filter(function (pd) { return pd.model_line_id === m.model_line_id; }).sort(function (a, b) { return a.pad_seq - b.pad_seq; }).forEach(function (pd) {
          var k = [pd.pad_type, pd.length_mm, pd.width_mm, pd.thickness_mm].join('|'), done = cut[k] || 0;
          out.push({ model_name: m.model_name, component: pd.pad_type, length_mm: pd.length_mm, width_mm: pd.width_mm, height_mm: pd.thickness_mm, distributor_mm: pd.distributor_mm, ordered: pd.quantity, cut: done, pending: Math.max(0, pd.quantity - done) });
        });
      });
      return out;
    }

    /** Resin Production entries a cutting entry may draw on (Submitted or Verified), with the block volume still unused by counted cutting. */
    reg('prod.cut.resins', false, function (ctx, user, p) {
      var q = U().key(S(p.q, 60)), want = S(p.resin_ref, 40), used = resinUse(ctx, S(p.except_entry, 40)), all = T(ctx, 'Resin_Production_Entries').all().filter(function (r) { return r.status === 'Submitted' || r.status === 'Verified' || r.entry_id === want; }).map(function (r) {
        var u = fix(used[r.entry_id] || 0); return { entry_id: r.entry_id, date: r.production_date, line: r.production_line, shift: r.shift, resin: r.resin_name, flute: r.flute, status: r.status, block_cbm: Number(r.block_cbm) || 0, used_cbm: u, remaining_cbm: fix((Number(r.block_cbm) || 0) - u) };
      });
      var list = all.filter(function (r) { return !q || U().key([r.entry_id, r.line, r.resin, r.flute, r.date].join(' ')).indexOf(q) >= 0; }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : a.entry_id < b.entry_id ? 1 : -1; });
      var out = list.slice(0, 30); if (want && !out.some(function (r) { return r.entry_id === want; })) { var w = all.filter(function (r) { return r.entry_id === want; })[0]; if (w) out.unshift(w); }
      return { resins: out, total: list.length };
    });

    /** Searchable Sales Order list for the entry form (read-only; Sales tables are only read). */
    reg('prod.cut.orders', false, function (ctx, user, p) {
      var q = U().key(S(p.q, 60)), all = orderRows(ctx), want = S(p.order_id, 40);
      var list = all.filter(function (o) { return !q || U().key(o.order_id).indexOf(q) >= 0 || U().key(o.customer_name).indexOf(q) >= 0 || o.models.some(function (m) { return U().key(m).indexOf(q) >= 0; }); });
      list.sort(function (a, b) { return a.order_id < b.order_id ? 1 : -1; });
      var out = list.slice(0, 30);
      if (want && !out.some(function (o) { return o.order_id === want; })) { var w = all.filter(function (o) { return o.order_id === want; })[0]; if (w) out.unshift(w); }
      if (p.specs) out.forEach(function (o) { o.specs = orderSpecs(ctx, o.order_id); });
      return { orders: out, total: list.length };
    });

    reg('prod.cut.report', false, function (ctx, user, p) {
      var errs = [], RMC = VGS.RMC, mode = S(p.mode, 10) || 'monthly', today = X.today(ctx), date = S(p.date, 10) || today, start = S(p.start, 10), end = S(p.end, 10);
      if (['daily', 'weekly', 'monthly', 'custom'].indexOf(mode) < 0) X.err(errs, 'mode', 'Choose Daily, Weekly, Monthly or Custom.');
      if (mode === 'custom') {
        if (!U().isDate(start)) X.err(errs, 'start', 'Enter the start date.'); if (!U().isDate(end)) X.err(errs, 'end', 'Enter the end date.');
        if (U().isDate(start) && U().isDate(end) && end < start) X.err(errs, 'end', 'The end date cannot be before the start date.');
        if (U().isDate(start) && U().isDate(end) && (dms(end) - dms(start)) / 86400000 + 1 > RMC.MAX_SPAN_DAYS) X.err(errs, 'end', 'Choose a range of at most ten years.');
      } else if (!U().isDate(date)) X.err(errs, 'date', 'Enter a valid date.');
      _checkErrs(errs);
      var F0 = p.filters || {}, f = { purpose: S(F0.purpose, 40), q: S(F0.q, 60), order_id: S(F0.order_id, 40), model: S(F0.model, 80), component: S(F0.component, 20), resin_ref: S(F0.resin_ref, 40), line: S(F0.line, 40), shift: S(F0.shift, 20), status: S(F0.status, 20), dims_text: S(F0.dims, 40) };
      if (f.purpose && CU.PURPOSES.indexOf(f.purpose) < 0) f.purpose = '';
      f.dims = f.dims_text ? parseDims(f.dims_text) : null;
      var per = RMC.period(mode, date, start, end), all = allRows(ctx), rows = select(all, per, f);
      rows.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : a.entry_id < b.entry_id ? 1 : a.entry_id > b.entry_id ? -1 : a.row_no - b.row_no; });
      var opt = { orders: [], models: [], lines: [], shifts: CU.SHIFTS.slice(), components: CU.COMPONENTS.slice(), resins: [], statuses: ['Draft', 'Submitted'] }, seenO = {}, seenM = {}, seenL = {}, seenR = {};
      all.forEach(function (r) { if (r.order_id && !seenO[r.order_id]) { seenO[r.order_id] = 1; opt.orders.push(r.order_id); } if (r.model_name && !seenM[r.model_name]) { seenM[r.model_name] = 1; opt.models.push(r.model_name); } if (r.line && !seenL[r.line]) { seenL[r.line] = 1; opt.lines.push(r.line); } if (r.resin_ref && !seenR[r.resin_ref]) { seenR[r.resin_ref] = 1; opt.resins.push(r.resin_ref); } });
      try { (VGS.PROD.lines(ctx) || []).forEach(function (l) { if (!seenL[l]) { seenL[l] = 1; opt.lines.push(l); } }); } catch (e2) { /* resin module absent */ }
      T(ctx, 'Sales_Order_Models').all().forEach(function (m) { if (m.model_name && !seenM[m.model_name]) { seenM[m.model_name] = 1; opt.models.push(m.model_name); } });
      ['orders', 'models', 'lines', 'resins'].forEach(function (k) { opt[k].sort(); });
      delete f.dims;
      return { today: today, period: { mode: mode, start: per.start, end: per.end, days: per.days, incomplete: per.end > today }, filters: f, kpi: totals(rows), rows: rows, purposes: CU.PURPOSES, options: opt, top_sizes: topSizes(rows, 8), trend: trend(rows, per) };
    });

    reg('prod.cut.get', false, function (ctx, user, p) {
      var r = loadEntry(ctx, S(p.entry_id, 40)), o = r.h.order_id ? orderById(ctx, r.h.order_id) : null;
      var hist = T(ctx, 'Audit_Log').all().filter(function (a) { return a.module === 'Production' && a.ref_id === r.h.cutting_entry_id; }).slice(-100).reverse();
      var rs = r.h.resin_ref ? (VGS.handlers['prod.cut.resins'].fn(ctx, user, { resin_ref: r.h.resin_ref, except_entry: r.h.cutting_entry_id }).resins.filter(function (x) { return x.entry_id === r.h.resin_ref; })[0] || null) : null;
      return { entry: r.h, resin: rs, specs: r.h.order_id ? orderSpecs(ctx, r.h.order_id) : [], sizes: r.sizes, order: o ? { order_id: o.order_id, customer_name: o.customer_name, status: o.status } : (r.h.order_id ? { order_id: r.h.order_id, customer_name: '', status: '' } : null), history: hist };
    });

    /** Create (no entry_id) or edit (entry_id + expected_version) a cutting entry together with ALL its sizes. A repeated request id returns the first result and writes nothing. */
    reg('prod.cut.save', false, function (ctx, user, p) {
      var rid = S(p.request_id, 80); if (!rid) throw VGS.Err('VALIDATION', 'The request is missing its request id. Reload the page and try again.');
      return ctx.lock.run(function () {
        var tE = T(ctx, 'Cutting_Entries'), tS = T(ctx, 'Cutting_Entry_Sizes'), dup = tE.all().filter(function (x) { return x.request_id === rid; })[0];
        if (dup) return { entry_id: dup.cutting_entry_id, version: dup.version, total_sizes: dup.total_sizes, total_pieces: dup.total_pieces, total_cbm: dup.total_cbm, replay: true };
        var cur = null, now = ctx.now();
        if (p.entry_id) { var L = loadEntry(ctx, S(p.entry_id, 40)); X.optimistic(L.h, p.expected_version, 'cutting entry'); cur = { order_id: L.h.order_id, sizes: L.sizes, h: L.h }; }
        if (p.submit === undefined) p.submit = true;      // callers written before drafts existed save a finished entry, exactly as they always did
        var v = resolve(ctx, p, cur);
        if (cur && !v.submit && cur.h.status !== 'Draft') { var se = []; X.err(se, 'status', 'A submitted entry cannot go back to draft. Save it as submitted, or leave it as it is.'); _checkErrs(se); }
        if (v.submit && v.header.resin_ref) {
          var rr = T(ctx, 'Resin_Production_Entries').all().filter(function (x) { return x.entry_id === v.header.resin_ref; })[0], used = resinUse(ctx, cur ? cur.h.cutting_entry_id : ''), left = fix((Number(rr.block_cbm) || 0) - (used[v.header.resin_ref] || 0));
          if (v.header.total_cbm > left + 1e-9) { var re = []; X.err(re, 'resin_ref', 'These cuts total ' + v.header.total_cbm + ' CBM, but only ' + left + ' CBM of the ' + rr.block_cbm + ' CBM block ' + v.header.resin_ref + ' is still unused by other cutting entries.'); _checkErrs(re); }
        }
        /* Packing integration (read-only): pieces that have already been packed cannot be cut away from under the packing records. */
        if (cur && VGS.PAK && VGS.PAK.packedBySize) {
          var packed = VGS.PAK.packedBySize(ctx), pe = [], any = false;
          cur.sizes.forEach(function (os, oi) {
            var pk = packed[os.cutting_size_id] || 0; if (!pk) return; any = true;
            var ns = v.sizes.filter(function (s) { return s.keep === os.cutting_size_id; })[0];
            if (!ns) X.err(pe, 'sizes', 'Size ' + (oi + 1) + ' (' + os.component + ' ' + os.length_mm + '×' + os.width_mm + '×' + os.height_mm + ') has ' + pk + ' pcs already packed and cannot be removed.');
            else if (ns.component !== os.component || ns.length_mm !== os.length_mm || ns.width_mm !== os.width_mm || ns.height_mm !== os.height_mm) X.err(pe, 'sizes', 'Size ' + (oi + 1) + ' has pieces already packed, so its component and dimensions cannot be changed.');
            else if (ns.pieces < pk) X.err(pe, 'sizes', 'Size ' + (oi + 1) + ': ' + pk + ' pcs are already packed, so the cut quantity cannot go below ' + pk + '.');
          });
          if (any && cur.order_id !== v.header.order_id) X.err(pe, 'order_id', 'Some pieces of this entry are already packed, so its Sales Order cannot be changed.');
          _checkErrs(pe);
        }
        var id = cur ? cur.h.cutting_entry_id : X.id(ctx, 'CUT', 'CUT', true), seq = cur ? Number(cur.h.size_seq) || 0 : 0;
        cur && cur.sizes.forEach(function (s) { if (s.size_seq > seq) seq = s.size_seq; });
        var used = {}, rows = v.sizes.map(function (s, i) {
          var keep = s.keep && v.prev[s.keep] && !used[s.keep] ? v.prev[s.keep] : null, sq;
          if (keep) { used[s.keep] = 1; sq = keep.size_seq; } else sq = ++seq;
          return { cutting_size_id: id + '-S' + pad2(sq), cutting_entry_id: id, size_seq: sq, row_no: i + 1, component: s.component, length_mm: s.length_mm, width_mm: s.width_mm, height_mm: s.height_mm, pieces: s.pieces, cbm: s.cbm, model_name: s.model_name, distributor_mm: s.distributor_mm };
        });
        /* all validation is done; from here only writes, inside this one lock. New entry: sizes first, parent last. */
        if (cur) tS.purge(function (s) { return s.cutting_entry_id === id; });
        tS.insert(rows);
        var rec = Object.assign({}, cur ? cur.h : { created_by: user.name, created_by_id: user.user_id, created_at: now }, v.header, { cutting_entry_id: id, size_seq: seq, request_id: rid, status: v.submit ? 'Submitted' : 'Draft', submitted_at: v.submit ? ((cur && cur.h.status !== 'Draft' && cur.h.submitted_at) || now) : '', version: cur ? cur.h.version + 1 : 1, updated_by: user.name, updated_by_id: user.user_id, updated_at: now });
        tE.save('cutting_entry_id', rec);
        if (!cur) audit(ctx, user, id, [{ action: 'CUT_CREATE', field: 'Cutting entry', from: '', to: rec.status + ' · ' + v.header.purpose + (v.header.order_id ? ' · ' + v.header.order_id : '') + ': ' + v.header.total_sizes + ' size(s), ' + v.header.total_pieces + ' pcs, ' + v.header.total_cbm + ' CBM', reason: '' }]);
        else {
          var o = cur.h, list = [];
          [['cutting_date', 'Cutting date'], ['purpose', 'Production purpose'], ['order_id', 'Sales Order ID'], ['flute', 'Flute'], ['shift', 'Shift'], ['production_line', 'Production line'], ['resin_ref', 'Resin Production reference'], ['remarks', 'Remarks']].forEach(function (f) { if (String(o[f[0]] || '') !== String(v.header[f[0]] || '')) list.push({ action: 'CUT_UPDATE', field: f[1], from: String(o[f[0]] || ''), to: String(v.header[f[0]] || ''), reason: '' }); });
          if ((o.status || 'Submitted') !== rec.status) list.push({ action: 'CUT_UPDATE', field: 'Status', from: o.status || 'Submitted', to: rec.status, reason: '' });
          var before = sizesText(cur.sizes), after = sizesText(rows);
          if (before !== after) list.push({ action: 'CUT_UPDATE', field: 'Cutting sizes (' + cur.sizes.length + ' → ' + rows.length + ')', from: before, to: after, reason: 'Total ' + o.total_pieces + ' → ' + v.header.total_pieces + ' pcs; ' + o.total_cbm + ' → ' + v.header.total_cbm + ' CBM' });
          if (!list.length) list.push({ action: 'CUT_UPDATE', field: 'entry', from: '', to: 'saved without changes', reason: '' });
          audit(ctx, user, id, list);
        }
        return { entry_id: id, status: rec.status, version: rec.version, total_sizes: rec.total_sizes, total_pieces: rec.total_pieces, total_cbm: rec.total_cbm };
      });
    });
  });
})();
