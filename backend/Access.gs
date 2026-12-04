/**
 * VGSIPL — Access.gs
 * Super-Admin-controlled access: invite-only accounts, per-user module / subtab / action grants (default DENY), reusable templates,
 * activation by emailed one-time code, revalidation on every request, and an audit trail of every access change and refusal.
 *
 * Model
 *   - Super Admin: one account (Users.is_super). Only an editor-run routine can create or move it (Setup.gs); no API can.
 *   - Grants: Users.perms_json = { "<subtab key>": "<letters>" }, letters = v View, c Create, e Edit, x Export, r Cancel/Reverse.
 *     A user with an empty perms_json is a LEGACY user: they keep exactly what their old role allowed until the Super Admin converts them.
 *   - Every server action is classified below to (subtab(s), level). An action that is not classified is refused for everyone but the Super Admin.
 *   - `role` stays as an internal capability tier used by rules inside screens (e.g. account numbers, FG auto-posting); it never widens a grant.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.ACC = VGS.ACC || {};
VGS.modules = VGS.modules || [];
VGS.ADDITIVE_TABS = VGS.ADDITIVE_TABS || {}; VGS.ADDITIVE_TABS.Users = 1; VGS.ADDITIVE_TABS.Access_Templates = 1;   // new columns are appended to an existing sheet; nothing is rewritten

(function () {
  var A = VGS.ACC;

  /* ---------- the permission tree: one row per sidebar subtab, in sidebar order ---------- */
  A.MODULES = [
    { key: 'home', label: 'Home / Command Centre', tabs: [['home', 'Command Centre', '#home', 'v']] },
    { key: 'sales', label: 'Sales', tabs: [['sales.dashboard', 'Dashboard', '#sales/dashboard', 'v'], ['sales.customers', 'Customer List', '#sales/customers', 'vcexd'],
      ['sales.new', 'New Sales Entry', '#sales/new', 'vc'], ['sales.orders', 'Order Status & Modifications', '#sales/orders', 'vexr'], ['sales.specs', 'Party-Wise Model Specifications', '#sales/specs', 'verd']] },
    { key: 'plan', label: 'Planning & Schedule', tabs: [['plan.orders', 'Order Planning', '#plan/orders', 'vcer'], ['plan.week', 'Weekly Production Schedule', '#plan/week', 'vcerx']] },
    { key: 'rm', label: 'Raw Material', tabs: [['rm.dashboard', 'RM Dashboard', '#rm/dashboard', 'v'], ['rm.stock', 'Material Stock', '#rm/stock', 'vex'], ['rm.stock.location', 'Material Stock › Stock by Location', '#rm/stock', 'v'], ['rm.stock.movement', 'Material Stock › Stock Movement', '#rm/stock', 'v'], ['rm.stock.low', 'Material Stock › Low Stock Alerts', '#rm/stock', 'v'], ['rm.stock.history', 'Material Stock › Historical Reports', '#rm/stock', 'v'], ['rm.stock.print', 'Material Stock › Print Stock Reports', '#rm/stock', 'x'], ['rm.master', 'RM & Supplier Master', '#rm/master', 'vcex'], ['rm.master.material', 'RM Master › Materials', '#rm/master', 'vced'], ['rm.master.supplier', 'RM Master › Suppliers', '#rm/master', 'vced'],
      ['rm.master.category', 'RM Master › Categories (Masters & Dropdowns)', '#settings/masters', 'vce'], ['rm.master.import', 'RM Master › Excel Import', '#rm/master', 'vc'],
      ['rm.inwards', 'Material Inward', '#rm/inwards', 'vcexr'], ['rm.inwards.correct', 'Material Inward › Authorized Stock Corrections', '#rm/inwards', 'e'], ['rm.issues', 'Material Issue', '#rm/issues', 'vcexr'], ['rm.issues.correct', 'Material Issue › Authorized Corrections', '#rm/issues', 'e'], ['rm.consumption', 'Material Consumption', '#rm/consumption', 'vcexr'],
      ['rm.recon', 'Material Reconciliation', '#rm/reconciliation', 'vx'], ['rm.recon.verify', 'Material Reconciliation › Physical Stock Verification (create / submit)', '#rm/reconciliation', 'ce'], ['rm.recon.investigate', 'Material Reconciliation › Investigate Variances & Propose Rectification', '#rm/reconciliation', 'e'],
      ['rm.recon.correct', 'Material Reconciliation › Correct Original Transactions', '#rm/reconciliation', 'e'], ['rm.recon.adjust', 'Material Reconciliation › Post Stock Adjustments', '#rm/reconciliation', 'e'], ['rm.recon.audit', 'Material Reconciliation › View Reconciliation Audit', '#rm/reconciliation', 'v']] },
    { key: 'prod', label: 'Production & Reports', tabs: [['prod.dashboard', 'Production Dashboard', '#prod/dash', 'vx'], ['prod.resin', 'Resin Production', '#prod/resin', 'vcexr'], ['prod.cutting', 'Cutting Production', '#prod/cutting', 'vcexr']] },
    { key: 'pack', label: 'Packing Department', tabs: [['pack.dashboard', 'Packing Dashboard', '#pack/dashboard', 'v'], ['pack.entry', 'Daily Packing Entry', '#pack/entry', 'vcer'],
      ['pack.orders', 'Order Wise Packing Status', '#pack/orders', 'vx'], ['pack.ready', 'Dispatch Readiness', '#pack/ready', 'ver'], ['pack.report', 'Packing Report', '#pack/report', 'vx']] },
    { key: 'disp', label: 'Dispatch Department', tabs: [['disp.dashboard', 'Dispatch Dashboard', '#dispatch/dashboard', 'v'], ['disp.new', 'New Dispatch Entry', '#dispatch/new', 'vc'],
      ['disp.orders', 'Order-Wise Dispatch Status', '#dispatch/orders', 'vx'], ['disp.register', 'Dispatch Register', '#dispatch/register', 'vxr'], ['disp.reports', 'Dispatch Reports', '#dispatch/reports', 'vx']] },
    { key: 'fg', label: 'Finished Goods Department', tabs: [['fg.register', 'Master Stock Register', '#fg/register', 'vex'], ['fg.report', 'Stock Report', '#fg/report', 'vx'],
      ['fg.adjust', 'Stock Adjustments & Transfers', '#fg/adjust', 'vcerx'], ['fg.verify', 'Stock Verification', '#fg/verify', 'vcex'], ['fg.ageing', 'Stock Ageing & Dead Stock', '#fg/ageing', 'vx'], ['fg.movement', 'Stock Movement', '#fg/movement', 'vx']] },
    { key: 'settings', label: 'Settings', tabs: [['settings.company', 'Company Settings', '#admin/settings', 've'], ['settings.appearance', 'Appearance & Theme', '#settings/appearance', 've'],
      ['settings.fglocations', 'Finished Goods Store Locations', '#settings/fg-locations', 've'], ['settings.audit', 'Audit Trail', '#admin/audit', 'vx']] }
  ];
  A.LEVEL_NAMES = { v: 'View', c: 'Create', e: 'Edit', x: 'Export / Download', r: 'Cancel / Reverse' };
  A.TABS = {}; A.MODULES.forEach(function (m) { m.tabs.forEach(function (t) { A.TABS[t[0]] = { key: t[0], module: m.key, label: t[1], href: t[2], levels: t[3] }; }); });
  A.TAB_KEYS = Object.keys(A.TABS);

  /* ---------- every server action -> level + subtabs ("pack.*" = any tab of that module). Format: 'levels|tab,tab' ---------- */
  var ALL_SALES = 'sales.dashboard,sales.customers,sales.new,sales.orders,sales.specs';
  A.ALWAYS = { 'auth.logout': 1, 'auth.changePassword': 1, 'meta.get': 1, 'profile.save': 1, 'access.overview': 1, 'access.me': 1 };
  A.SUPER_ONLY = { 'modules.set': 1, 'modules.check': 1, 'customers.restore': 1, 'specs.restore': 1, 'deleted.list': 1, 'users.list': 1, 'users.save': 1, 'maintenance.repair': 1, 'rm.repair': 1, 'system.status': 1, 'system.journal': 1, 'system.crosscheck': 1, 'rm.mat.restore': 1, 'rm.sup.restore': 1, 'rm.mst.deleted': 1 };   // access.* administration is registered Super-only below
  A.MAP = {
    'home.get': 'v|home', 'home.month': 'v|home',
    'customers.list': 'v|sales.customers,sales.new,sales.orders,sales.specs,plan.orders', 'customers.save': 'ce|sales.customers', 'customers.revealAccount': 'e|sales.customers',
    'customers.check': 'ce|sales.customers', 'customers.delete': 'd|sales.customers', 'customers.export': 'x|sales.customers', 'customers.import.check': 'c|sales.customers', 'customers.import.confirm': 'c|sales.customers',
    'drafts.save': 'c|sales.new,prod.resin,prod.cutting,pack.entry,rm.inwards,rm.issues,rm.consumption,disp.new', 'drafts.get': 'v|sales.new,prod.resin,prod.cutting,pack.entry,rm.inwards,rm.issues,rm.consumption,disp.new',
    'drafts.list': 'v|sales.new,prod.resin,prod.cutting,pack.entry,rm.inwards,rm.issues,rm.consumption,disp.new', 'drafts.discard': 'c|sales.new,prod.resin,prod.cutting,pack.entry,rm.inwards,rm.issues,rm.consumption,disp.new',
    'specs.list': 'v|sales.specs,sales.new,sales.orders', 'specs.forCustomer': 'v|sales.specs,sales.new,sales.orders', 'specs.lookup': 'v|sales.new,sales.specs', 'specs.get': 'v|sales.specs',
    'specs.update': 'e|sales.specs', 'specs.setStatus': 'r|sales.specs', 'specs.delete': 'd|sales.specs',
    'orders.list': 'v|sales.dashboard,sales.orders,sales.new,plan.orders', 'orders.get': 'v|sales.orders,sales.dashboard,plan.orders,sales.new', 'orders.revision': 'v|sales.orders',
    'orders.fulfilment': 'v|sales.dashboard,sales.orders', 'orders.create': 'c|sales.new', 'orders.update': 'e|sales.orders,sales.new', 'orders.sendToProduction': 'e|sales.orders',
    'orders.cancel': 'r|sales.orders', 'orders.workflowEvent': 'e|sales.orders', 'attachments.upload': 'ce|sales.new,sales.orders', 'attachments.download': 'v|sales.orders,sales.new',
    'disp.dash': 'v|disp.dashboard', 'disp.cancel': 'r|disp.register', 'disp.confirm': 'c|disp.new', 'disp.get': 'v|disp.register,disp.new', 'disp.order.get': 'v|disp.orders', 'disp.orders': 'v|disp.orders,disp.new',
    'disp.register': 'v|disp.register', 'disp.rpt': 'v|disp.reports', 'disp.source': 'v|disp.new',
    'fg.assign': 'e|fg.register,fg.adjust', 'fg.get': 'v|fg.register,fg.movement,fg.adjust', 'fg.loc.list': 'v|fg.*', 'fg.loc.save': 'e|settings.fglocations', 'fg.meta': 'v|fg.*', 'fg.move.get': 'v|fg.movement',
    'fg.moves': 'v|fg.movement', 'fg.register': 'v|fg.register,fg.adjust,fg.verify',
    'fga.decide': 'e|fg.adjust', 'fga.meta': 'v|fg.adjust', 'fga.register': 'v|fg.adjust', 'fga.reverse': 'r|fg.adjust', 'fga.save': 'c|fg.adjust',
    'fgg.ageing': 'v|fg.ageing', 'fgg.batch': 'v|fg.ageing', 'fgr.report': 'v|fg.report',
    'fgv.add_unlisted': 'c|fg.verify', 'fgv.config': 'v|fg.verify', 'fgv.history': 'v|fg.verify', 'fgv.remove_unlisted': 'e|fg.verify', 'fgv.review': 'e|fg.verify', 'fgv.save': 'c|fg.verify',
    'fgv.sheet': 'v|fg.verify', 'fgv.start': 'c|fg.verify', 'fgv.status': 'v|fg.verify', 'fgv.submit': 'c|fg.verify',
    'pack.cancel': 'r|pack.entry', 'pack.config.save': 'e|pack.entry', 'pack.dispatch.link': 'e|pack.ready', 'pack.dispatch.reverse': 'r|pack.ready', 'pack.drafts': 'v|pack.entry',
    'pack.get': 'v|pack.entry,pack.orders,pack.ready,pack.report', 'pack.meta': 'v|pack.*,disp.new', 'pack.order.get': 'v|pack.orders', 'pack.orders': 'v|pack.orders,pack.entry',
    'pack.readiness': 'e|pack.ready', 'pack.ready.get': 'v|pack.ready,disp.new', 'pack.ready.list': 'v|pack.ready,disp.new', 'pack.ready.orders': 'v|pack.ready,disp.new', 'pack.report': 'v|pack.report,pack.dashboard',
    'pack.rpt': 'v|pack.report', 'pack.save': 'ce|pack.entry', 'pack.source': 'v|pack.entry', 'pack.sources': 'v|pack.entry',
    'plan.alloc.cancel': 'r|plan.orders', 'plan.alloc.move': 'e|plan.orders', 'plan.alloc.save': 'c|plan.orders', 'plan.day.get': 'v|plan.week', 'plan.fg.allocate': 'e|plan.orders', 'plan.fg.recon': 'v|plan.orders',
    'plan.fg.reconcile': 'e|plan.orders', 'plan.fg.release': 'r|plan.orders', 'plan.ho.cancel': 'r|plan.week', 'plan.ho.list': 'v|plan.week,prod.resin,prod.cutting,pack.entry', 'plan.ho.receive': 'e|plan.week,prod.resin,prod.cutting,pack.entry',
    'plan.ho.save': 'c|plan.week', 'plan.meta': 'v|plan.*', 'plan.order.get': 'v|plan.orders', 'plan.orders': 'v|plan.orders', 'plan.req.cancel': 'r|plan.orders', 'plan.req.list': 'v|plan.orders,plan.week',
    'plan.req.save': 'c|plan.orders', 'plan.req.status': 'e|plan.orders,plan.week', 'plan.sources': 'v|plan.week', 'plan.week.get': 'v|plan.week,prod.resin,prod.cutting,pack.entry,disp.new', 'plan.week.list': 'v|plan.week',
    'plan.week.revise': 'e|plan.week', 'plan.week.revisions': 'v|plan.week', 'plan.week.submit': 'c|plan.week',
    'prod.cut.get': 'v|prod.cutting', 'prod.cut.meta': 'v|prod.cutting', 'prod.cut.orders': 'v|prod.cutting', 'prod.cut.report': 'v|prod.cutting', 'prod.cut.resins': 'v|prod.cutting', 'prod.cut.save': 'ce|prod.cutting',
    'prod.dash.get': 'v|prod.dashboard', 'prod.resin.allocate': 'e|prod.resin', 'prod.resin.cancel': 'r|prod.resin', 'prod.resin.get': 'v|prod.resin', 'prod.resin.meta': 'v|prod.resin', 'prod.resin.report': 'v|prod.resin',
    'prod.resin.return': 'e|prod.resin', 'prod.resin.reverse': 'r|prod.resin', 'prod.resin.save': 'ce|prod.resin', 'prod.resin.settings': 'e|prod.resin', 'prod.resin.submit': 'c|prod.resin', 'prod.resin.verify': 'e|prod.resin',
    'rm.audit': 'v|rm.master', 'rm.bom.list': 'v|rm.consumption,rm.master', 'rm.bom.save': 'e|rm.master', 'rm.cons.cancel': 'r|rm.consumption', 'rm.cons.get': 'v|rm.consumption', 'rm.cons.report': 'v|rm.consumption,prod.resin',
    'rm.cons.return': 'e|rm.consumption', 'rm.cons.reverse': 'r|rm.consumption', 'rm.cons.save': 'c|rm.consumption', 'rm.cons.submit': 'c|rm.consumption', 'rm.cons.verify': 'e|rm.consumption', 'rm.departments.save': 'e|rm.master',
    'rm.inwards.cancel': 'r|rm.inwards', 'rm.inwards.create': 'c|rm.inwards', 'rm.inwards.get': 'v|rm.inwards', 'rm.inwards.list': 'v|rm.inwards', 'rm.inwards.qc': 'e|rm.inwards', 'rm.inwards.update': 'e|rm.inwards',
    'rm.issues.allocate': 'e|rm.issues', 'rm.issues.approve': 'e|rm.issues', 'rm.issues.cancel': 'r|rm.issues', 'rm.issues.check': 'v|rm.issues', 'rm.issues.create': 'c|rm.issues', 'rm.issues.get': 'v|rm.issues', 'rm.issues.list': 'v|rm.issues',
    'rm.issues.returnable': 'v|rm.inwards,rm.issues', 'rm.master.list': 'v|rm.master,rm.inwards,rm.issues,rm.stock,rm.consumption', 'rm.master.save': 'c|rm.master', 'rm.meta': 'v|rm.*,prod.resin', 'rm.rules.save': 'e|rm.master',
    'rm.sales.orders': 'v|rm.issues',
    'rm.mst.list': 'v|rm.master', 'rm.st.meta': 'v|rm.stock', 'rm.st.report': 'v|rm.stock', 'rm.st.summary': 'v|rm.stock', 'rm.st.location': 'v|rm.stock.location', 'rm.st.movement': 'v|rm.stock.movement', 'rm.st.source': 'v|rm.stock.movement', 'rm.st.low': 'v|rm.stock.low', 'rm.st.history': 'v|rm.stock.history', 'rm.rc.meta': 'v|rm.recon', 'rm.rc.report': 'v|rm.recon', 'rm.rc.dept': 'v|rm.recon', 'rm.rc.variances': 'v|rm.recon', 'rm.rc.case.get': 'v|rm.recon', 'rm.rc.preview': 'v|rm.recon', 'rm.rc.ver.items': 'v|rm.recon', 'rm.rc.ver.list': 'v|rm.recon', 'rm.rc.ver.get': 'v|rm.recon', 'rm.rc.export': 'x|rm.recon',
    'rm.rc.ver.save': 'c|rm.recon.verify', 'rm.rc.ver.submit': 'e|rm.recon.verify', 'rm.rc.case.open': 'e|rm.recon.investigate', 'rm.rc.investigate': 'e|rm.recon.investigate', 'rm.rc.recount': 'e|rm.recon.investigate', 'rm.rc.link': 'e|rm.recon.investigate',
    'rm.rc.correct': 'e|rm.recon.correct', 'rm.rc.adjust': 'e|rm.recon.adjust', 'rm.rc.audit': 'v|rm.recon.audit',
    'rm.st.export': 'x|rm.stock', 'rm.st.print': 'x|rm.stock.print', 'rm.is.meta': 'v|rm.issues', 'rm.is.list': 'v|rm.issues', 'rm.is.get': 'v|rm.issues', 'rm.is.create': 'c|rm.issues', 'rm.is.reverse': 'r|rm.issues', 'rm.is.export': 'x|rm.issues', 'rm.is.correct': 'e|rm.issues.correct', 'rm.in.meta': 'v|rm.inwards', 'rm.in.list': 'v|rm.inwards', 'rm.in.get': 'v|rm.inwards', 'rm.in.create': 'c|rm.inwards', 'rm.in.reverse': 'r|rm.inwards', 'rm.in.export': 'x|rm.inwards', 'rm.in.correct': 'e|rm.inwards.correct', 'rm.mst.codePreview': 'c|rm.master.material,rm.master', 'rm.mst.suggestCode': 'ce|rm.master.category', 'rm.cat.save': 'ce|rm.master.category', 'rm.mat.save': 'ce|rm.master.material,rm.master', 'rm.mat.status': 'd|rm.master.material', 'rm.mat.delete': 'd|rm.master.material',
    'rm.mat.restore': 'd|rm.master.material', 'rm.sup.save': 'ce|rm.master.supplier,rm.master', 'rm.sup.status': 'd|rm.master.supplier', 'rm.sup.delete': 'd|rm.master.supplier', 'rm.sup.restore': 'd|rm.master.supplier', 'rm.mst.deleted': 'v|rm.master',
    'rm.mst.import.check': 'c|rm.master.import', 'rm.mst.import.commit': 'c|rm.master.import', 'rm.mst.export': 'x|rm.master', 'rm.stock.attrs.save': 'e|rm.stock', 'rm.stock.batch': 'v|rm.stock', 'rm.stock.dashboard': 'v|rm.dashboard', 'rm.dash': 'v|rm.dashboard', 'rm.stock.lots': 'v|rm.stock', 'rm.stock.register': 'v|rm.stock',
    'settings.save': 'e|settings.company', 'settings.themeReset': 'e|settings.appearance', 'settings.themeSave': 'e|settings.appearance', 'audit.list': 'v|settings.audit', 'audit.verify': 'v|settings.audit'
  };
  void ALL_SALES;

  /** Expands the tab list of an action ("pack.*" -> every pack tab). */
  A.classify = function (action) {
    var s = A.MAP[action]; if (!s) return null;
    var parts = s.split('|'), tabs = [];
    parts[1].split(',').forEach(function (t) { if (/\.\*$/.test(t)) { var m = t.slice(0, -2); A.TAB_KEYS.forEach(function (k) { if (A.TABS[k].module === m) tabs.push(k); }); } else tabs.push(t); });
    return { levels: parts[0].split(''), tabs: tabs, primary: tabs[0] };
  };
  /** The single "level" an action needs for display purposes, and "create or edit" for shared save endpoints. */
  A.parsePerms = function (json) {
    var o = {}; if (!json) return o;
    try { var raw = typeof json === 'string' ? JSON.parse(json) : json; Object.keys(raw || {}).forEach(function (k) { if (A.TABS[k]) { var lv = String(raw[k]).split('').filter(function (c, i, a) { return A.TABS[k].levels.indexOf(c) >= 0 && a.indexOf(c) === i; }); if (lv.length) o[k] = lv.join(''); } }); } catch (e) { return {}; }
    return o;
  };
  A.cleanPerms = function (raw) {
    var o = A.parsePerms(raw);
    Object.keys(o).forEach(function (k) { if (o[k].indexOf('v') < 0) o[k] = 'v' + o[k]; });   // any action needs the View level to open the screen
    return o;
  };
  A.isSuper = function (u) { return !!u && (u.is_super === true || u.is_super === 'TRUE' || u.is_super === 'true'); };
  A.denyList = function (u) { try { var o = JSON.parse(u.perms_json || '{}'); return Array.isArray(o._deny) ? o._deny : []; } catch (e) { return []; } };
  A.hasGrants = function (u) { return !!u && String(u.perms_json || '') !== ''; };

  /** The one decision. user is the CURRENT stored record (re-read on every request), so changes and deactivation apply at once. */
  A.allowed = function (user, action, payload) {
    if (!user) return false;
    if (A.isSuper(user)) return true;
    if (A.ALWAYS[action]) return true;
    if (A.SUPER_ONLY[action] || /^access\./.test(action)) return false;
    if (!A.hasGrants(user)) return VGS.can(user.role, action);        // legacy account: unchanged until converted
    if (A.denyList(user).indexOf(action) >= 0) return false;
    var c = A.classify(action); if (!c) return false;
    var g = A.parsePerms(user.perms_json), levels = c.levels;
    if (levels.length > 1 && payload) levels = A.editish(action, payload) ? ['e'] : ['c'];   // shared save endpoints: an existing record needs Edit, a new one Create
    return c.tabs.some(function (t) { return g[t] && levels.some(function (l) { return g[t].indexOf(l) >= 0; }); });
  };
  var EDIT_IF = { 'customers.save': function (p) { return p.customer && p.customer.customer_id; }, 'pack.save': function (p) { return p.entry_id; }, 'prod.resin.save': function (p) { return p.entry_id; },
    'prod.cut.save': function (p) { return p.entry_id || p.cutting_entry_id; }, 'rm.mat.save': function (p) { return p.material && p.material.rm_id; }, 'rm.sup.save': function (p) { return p.supplier && p.supplier.supplier_id; }, 'rm.cat.save': function (p) { return p.category_id; }, 'attachments.upload': function () { return false; } };
  A.editish = function (action, p) { var f = EDIT_IF[action]; try { return !!(f && f(p || {})); } catch (e) { return false; } };

  /** Actions the user may call (drives the browser's can()); module switches still apply. */
  A.allowedActions = function (user) {
    return Object.keys(VGS.ACCESS).filter(function (a) { return VGS.moduleEnabled(a) && A.allowed(user, a, null); });
  };
  /** Tab keys + levels the user holds (sidebar and route guard use this). Super Admin and legacy users are derived. */
  A.effectiveGrants = function (user) {
    var out = {};
    if (A.isSuper(user)) { A.TAB_KEYS.forEach(function (k) { out[k] = A.TABS[k].levels; }); return out; }
    if (A.hasGrants(user)) return A.parsePerms(user.perms_json);
    return A.legacyGrants(user.role);
  };
  /** What an old role could do, expressed as grants: a level is granted only if EVERY action filed under that tab+level was allowed to the role. Never broader. */
  /* Sensitive actions that sit beside ordinary ones on the same screen+level: an old role without them still gets the ordinary ones; the sensitive one stays blocked via _deny. */
  A.KEEP_ADMIN = { 'customers.revealAccount': 1 };
  A.legacyGrants = function (role) {
    var res = {};
    A.TAB_KEYS.forEach(function (k) {
      var lv = '';
      A.TABS[k].levels.split('').forEach(function (l) {
        var acts = Object.keys(A.MAP).filter(function (a) { var c = A.classify(a); return c && c.primary === k && c.tabs.length === 1 && c.levels.indexOf(l) >= 0 && !A.SUPER_ONLY[a] && !A.KEEP_ADMIN[a]; });
        if (!acts.length) { var shared = Object.keys(A.MAP).filter(function (a) { var c = A.classify(a); return c && c.tabs.indexOf(k) >= 0 && c.levels.indexOf(l) >= 0 && !A.SUPER_ONLY[a]; }); if (shared.length && shared.some(function (a) { return VGS.can(role, a); })) lv += l; }
        else if (acts.every(function (a) { return VGS.can(role, a); })) lv += l;
      });
      if (lv.indexOf('v') >= 0) res[k] = lv; else if (lv) res[k] = 'v' + lv;
    });
    // Safety net: an action shared by several tabs may become reachable although the old role could not call it. Those actions are
    // listed in a per-user "kept restrictions" list ('_deny') instead of removing real access; the Super Admin can review and clear it.
    var deny = [];
    Object.keys(A.MAP).forEach(function (a) {
      if (A.SUPER_ONLY[a] || VGS.can(role, a)) return;
      if (A.allowed({ role: role, perms_json: JSON.stringify(res) }, a, null)) deny.push(a);
    });
    if (deny.length) Object.defineProperty(res, '_deny', { value: deny, enumerable: false });
    return res;
  };

  /* ---------- helpers ---------- */
  var S = function (v, n) { return VGS.util.str(v, n); };
  function _sha(s) { return VGS.sha256(String(s)); }
  A.STATUSES = ['Invited', 'Active', 'Suspended', 'Deactivated', 'Archived'];
  A.normStatus = function (s) { return s === 'Inactive' ? 'Deactivated' : (A.STATUSES.indexOf(s) >= 0 ? s : 'Deactivated'); };
  A.summary = function (u) {
    var g = A.effectiveGrants(u), mods = {};
    Object.keys(g).forEach(function (k) { mods[A.TABS[k].module] = (mods[A.TABS[k].module] || 0) + 1; });
    return A.MODULES.filter(function (m) { return mods[m.key]; }).map(function (m) { return m.label; });
  };
  A.userRow = function (u) {
    return { user_id: u.user_id, name: u.name, email: u.email, designation: u.designation || '', role: u.role, status: A.normStatus(u.status), last_login: u.last_login || '',
      restrictions: A.denyList(u), is_super: A.isSuper(u), legacy: !A.isSuper(u) && !A.hasGrants(u), modules: A.summary(u), invited_by: u.invited_by || '', invite_pending: !!u.invite_hash, perms: A.isSuper(u) ? null : A.effectiveGrants(u) };
  };
  function permText(g) { return JSON.stringify(Object.keys(g).sort().reduce(function (o, k) { o[k] = g[k]; return o; }, {})); }
  function diffPerms(a, b) {
    var ent = [], keys = {}; Object.keys(a).concat(Object.keys(b)).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).sort().forEach(function (k) { var x = a[k] || '', y = b[k] || ''; if (x !== y) ent.push({ k: k, from: x, to: y }); });
    return ent;
  }
  A.diffPerms = diffPerms;

  /** Refusals are recorded without ever failing the request that caused them. */
  A.logDenied = function (ctx, user, action) {
    try {
      ctx.lock.run(function () { VGS.audit(ctx, user, [{ module: 'Access', action: 'UNAUTHORIZED_ATTEMPT', ref_type: 'Action', ref_id: String(action).slice(0, 60), field: 'request', to: 'refused: ' + (user ? user.email : 'unknown') }]); });
    } catch (e) { /* the refusal itself still stands */ }
  };

  /* ---------- email ---------- */
  A.INVITE_HOURS = 72;
  A.sendInvite = function (ctx, u, code) {
    var base = ''; try { base = ctx.appUrl ? ctx.appUrl() : ''; } catch (e) { }
    var link = base ? base + (base.indexOf('?') >= 0 ? '&' : '?') + 'activate=' + encodeURIComponent(code) + '&e=' + encodeURIComponent(u.email) : '';
    var body = 'Hello ' + u.name + ',\n\nYou have been invited to VGS FLOW, the VGSIPL manufacturing platform.\n\n' +
      (link ? 'Open this link to set your password and activate your account:\n' + link + '\n\n' : '') +
      'Your one-time activation code: ' + code + '\nIt works once and expires in ' + A.INVITE_HOURS + ' hours.\n\nIf you were not expecting this, ignore this email; no account is active until the code is used.';
    if (!ctx.mail || !ctx.mail.send) throw VGS.Err('EMAIL_FAILED', 'Email sending is not available on this server, so the invitation could not be delivered.');
    try { ctx.mail.send(u.email, 'Your VGS FLOW invitation', body); } catch (e) { throw VGS.Err('EMAIL_FAILED', 'The invitation email could not be sent (' + String(e && e.message || e).slice(0, 120) + '). The account stays Invited; use Resend invitation.'); }
  };
  A.newInvite = function (ctx, u) {
    var code = ctx.crypto.token().slice(0, 24), salt = ctx.crypto.salt();
    u.invite_salt = salt; u.invite_hash = _sha(salt + ':' + code); u.invite_expires = new Date(Date.parse(ctx.now()) + A.INVITE_HOURS * 3600000).toISOString();
    return code;
  };
})();

/* ---------- Network access (Super Admin only) ----------
   The Super Admin can restrict WHERE people sign in from: a list of allowed networks (single addresses or CIDR ranges such as 203.0.113.0/24, IPv4 or IPv6).
   When "enforce" is on, every request of every member (sign-in AND every later call, so a session cannot be carried to another network) must come from one of
   them. The Super Admin is never restricted, so a wrong entry can never lock the owner out. The address is supplied by the HTTP server in req.net.ip (the
   browser cannot set it); a request without req.net (the internal Google Sheets sync, tests, the old Apps Script path) is not checked. */
VGS.NET = (function () {
  var N = {}, KEY = 'network_policy', MAX_RULES = 50;
  function v4(s) {
    var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s); if (!m) return null;
    var b = []; for (var i = 1; i <= 4; i++) { var n = Number(m[i]); if (n > 255) return null; b.push(n); } return b;
  }
  /** "1.2.3.4", "::1", "2001:db8::1", "::ffff:1.2.3.4" (counts as IPv4) -> { v: 4|6, b: [bytes] } or null. */
  N.parseIp = function (raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase(); if (!s) return null;
    s = s.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
    var a = v4(s); if (a) return { v: 4, b: a };
    if (!/^[0-9a-f:.]+$/.test(s) || s.indexOf(':') < 0) return null;
    var tail = null, m = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s);
    if (m) { tail = v4(m[2]); if (!tail) return null; s = m[1] + ((tail[0] * 256 + tail[1]).toString(16)) + ':' + ((tail[2] * 256 + tail[3]).toString(16)); }
    var halves = s.split('::'); if (halves.length > 2) return null;
    var head = halves[0] ? halves[0].split(':') : [], rest = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : null;
    var groups; if (rest === null) { groups = head; if (groups.length !== 8) return null; }
    else { var fill = 8 - head.length - rest.length; if (fill < 1) return null; groups = head.slice(); for (var i = 0; i < fill; i++) groups.push('0'); groups = groups.concat(rest); }
    var out = []; for (var j = 0; j < 8; j++) { if (!/^[0-9a-f]{1,4}$/.test(groups[j])) return null; var n = parseInt(groups[j], 16); out.push(n >> 8, n & 255); }
    var mapped = true; for (var k = 0; k < 10; k++) if (out[k] !== 0) mapped = false;
    if (mapped && out[10] === 255 && out[11] === 255) return { v: 4, b: out.slice(12) };
    return { v: 6, b: out };
  };
  /** "203.0.113.0/24", "203.0.113.7" (= /32), "2001:db8::/32" -> { v, b, bits, text } or null. */
  N.parseRule = function (raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).trim(), i = s.indexOf('/'), addr = i < 0 ? s : s.slice(0, i), bitsTxt = i < 0 ? '' : s.slice(i + 1);
    var ip = N.parseIp(addr); if (!ip) return null;
    var max = ip.v === 4 ? 32 : 128, bits = max; if (i >= 0) { if (!/^\d{1,3}$/.test(bitsTxt)) return null; bits = Number(bitsTxt); if (bits > max) return null; }
    var b = ip.b.slice(); for (var k = 0; k < b.length; k++) { var keep = Math.max(0, Math.min(8, bits - k * 8)); b[k] = keep === 0 ? 0 : (b[k] & (255 << (8 - keep)) & 255); }   // host bits are cleared
    return { v: ip.v, b: b, bits: bits, text: (ip.v === 4 ? b.join('.') : N.text6(b)) + (bits === max ? '' : '/' + bits) };
  };
  N.text6 = function (b) { var g = []; for (var i = 0; i < 16; i += 2) g.push(((b[i] << 8) | b[i + 1]).toString(16)); return g.join(':').replace(/(^|:)0(:0)+(:|$)/, '::').replace(/:{3,}/, '::'); };
  N.matches = function (ip, rule) {
    if (!ip || !rule || ip.v !== rule.v) return false;
    for (var k = 0; k < ip.b.length; k++) { var keep = Math.max(0, Math.min(8, rule.bits - k * 8)); if (keep === 0) break; var mask = (255 << (8 - keep)) & 255; if ((ip.b[k] & mask) !== (rule.b[k] & mask)) return false; }
    return true;
  };
  N.policy = function (ctx) {
    var raw = _rawSetting(ctx, KEY), p = null; if (raw) { try { p = JSON.parse(raw); } catch (e) { p = null; } }
    p = p && typeof p === 'object' ? p : {}; var rules = Array.isArray(p.allowed) ? p.allowed : [];
    return { enforce: p.enforce === true, allowed: rules.map(function (r) { return { cidr: String(r.cidr || ''), label: String(r.label || ''), added_by: String(r.added_by || ''), added_at: String(r.added_at || '') }; }).filter(function (r) { return N.parseRule(r.cidr); }) };
  };
  N.allows = function (policy, ipText) {
    var ip = N.parseIp(ipText); if (!ip) return false;
    return policy.allowed.some(function (r) { return N.matches(ip, N.parseRule(r.cidr)); });
  };
  N.recent = function (ctx) { var raw = ctx.kv.get('net:blocked'), l = []; try { l = raw ? JSON.parse(raw) : []; } catch (e) { l = []; } return Array.isArray(l) ? l : []; };
  N.noteBlocked = function (ctx, ip, who, action) {
    try {
      var l = N.recent(ctx), now = ctx.now(), who2 = VGS.util.str(who || '', 120), hit = l.filter(function (x) { return x.ip === ip && x.who === who2; })[0];
      if (hit) { hit.count = (hit.count || 1) + 1; hit.at = now; hit.action = action; } else l.unshift({ ip: VGS.util.str(ip, 60), who: who2, action: String(action), at: now, count: 1 });
      l.sort(function (a, b) { return a.at < b.at ? 1 : -1; }); ctx.kv.put('net:blocked', JSON.stringify(l.slice(0, 30)), 21600);
    } catch (e) { /* never let bookkeeping break a request */ }
  };
  /** Called by VGS.handle for every request that carries req.net. `user` is null for sign-in (the member is found from the typed email). */
  N.guard = function (ctx, req, user) {
    var pol = N.policy(ctx); if (!pol.enforce) return;
    var who = user; if (!who) { var em = VGS.util.str(((req && req.payload) || {}).email || '', 200).toLowerCase(); who = em ? ctx.repo.users.byEmail(em) : null; }
    if (who && VGS.ACC.isSuper(who)) return;                                  // the owner is never restricted
    if (N.allows(pol, req.net && req.net.ip)) return;
    N.noteBlocked(ctx, req.net && req.net.ip, who ? who.email : (((req && req.payload) || {}).email || ''), req.action);
    throw VGS.Err('NETWORK_BLOCKED', 'Signing in is not allowed from this network. Ask the Super Admin to add it.');
  };
  N.KEY = KEY; N.MAX_RULES = MAX_RULES;
  return N;
})();

/* ---------- templates + handlers ---------- */
VGS.modules.push(function (reg) {
  var A = VGS.ACC;
  ['access.users.list', 'access.users.create', 'access.users.setPassword', 'access.users.invite', 'access.users.resend', 'access.users.update', 'access.users.setStatus', 'access.users.setPerms', 'access.users.activity', 'access.templates.save', 'access.templates.delete', 'access.migrate', 'access.tree', 'access.network.get', 'access.network.save'].forEach(function (n) { VGS.ACCESS[n] = ['Admin']; });
  ['Admin', 'Sales', 'Viewer', 'Stores', 'Planning'].forEach(function (role) { VGS.ACCESS['access.downloadDenied'] = (VGS.ACCESS['access.downloadDenied'] || []).concat([role]); });
  VGS.ACCESS['access.securityAlerts'] = ['Admin'];
  VGS.ACCESS['access.me'] = ['Admin', 'Sales', 'Viewer', 'Stores', 'Planning'];
  function superOnly(user) { if (!A.isSuper(user)) throw VGS.Err('FORBIDDEN', 'Only the Super Admin can manage access.'); }
  function clean(v, n) { return VGS.util.str(v, n); }
  function tpl(ctx) { return ctx.repo.t('Access_Templates'); }
  function isDefaultName(n) { return A.DEFAULT_TEMPLATES.some(function (d) { return d.name === n; }); }

  reg('access.downloadDenied', false, function (ctx, user, p) {
    var file = clean(p.file || p.screen || 'requested file', 180);
    VGS.audit(ctx, user, [{ module: 'Access', action: 'DOWNLOAD_DENIED', ref_type: 'File', ref_id: file, field: 'download', to: 'blocked for ' + user.email }]);
    return { recorded: true };
  });

  reg('access.securityAlerts', false, function (ctx, user) {
    superOnly(user);
    var rows = ctx.repo.t('Audit_Log').all().filter(function (r) { return r.action === 'DOWNLOAD_DENIED' || r.action === 'UNAUTHORIZED_ATTEMPT'; }).slice(-30).reverse();
    return { rows: rows.map(function (r) { return { timestamp: r.timestamp, user: r.user_name, email: r.new_value || '', file: r.ref_id, action: r.action }; }) };
  });
  A.DEFAULT_TEMPLATES = [
    { name: 'Sales Operator', perms: { 'sales.dashboard': 'v', 'sales.customers': 'vce', 'sales.new': 'vc', 'sales.orders': 'vex', 'sales.specs': 've' } },
    { name: 'Production Operator', perms: { 'prod.dashboard': 'v', 'prod.resin': 'vce', 'prod.cutting': 'vce' } },
    { name: 'Storekeeper', perms: { 'rm.dashboard': 'v', 'rm.stock': 'v', 'rm.stock.location': 'v', 'rm.stock.movement': 'v', 'rm.stock.low': 'v', 'rm.stock.history': 'v', 'rm.master': 'v', 'rm.inwards': 'vce', 'rm.issues': 'vce', 'rm.consumption': 'v', 'rm.recon': 'vx', 'rm.recon.verify': 'ce', 'rm.recon.investigate': 'e' } },
    { name: 'Packing Operator', perms: { 'pack.dashboard': 'v', 'pack.entry': 'vce', 'pack.orders': 'v', 'pack.ready': 'v', 'pack.report': 'v' } },
    { name: 'Dispatch Operator', perms: { 'disp.dashboard': 'v', 'disp.new': 'vc', 'disp.orders': 'v', 'disp.register': 'v', 'disp.reports': 'v' } }
  ];

  reg('access.me', false, function (ctx, user) { return { grants: A.effectiveGrants(user), is_super: A.isSuper(user), actions: A.allowedActions(user) }; });
  reg('access.tree', false, function (ctx, user) {
    superOnly(user);
    return { modules: A.MODULES.map(function (m) { return { key: m.key, label: m.label, tabs: m.tabs.map(function (t) { return { key: t[0], label: t[1], levels: t[3].split('') }; }) }; }), levels: A.LEVEL_NAMES,
      roles: VGS.CONST.ROLES.slice(), statuses: A.STATUSES };
  });
  reg('access.users.list', false, function (ctx, user) {
    superOnly(user);
    return { users: ctx.repo.users.all().map(A.userRow), templates: A.templates(ctx) };
  });
  A.templates = function (ctx) {
    var rows = tpl(ctx).all().filter(function (r) { return r.status !== 'Deleted'; }).map(function (r) { return { template_id: r.template_id, name: r.name, perms: A.parsePerms(r.perms_json), updated_at: r.updated_at }; });
    var have = {}; rows.forEach(function (r) { have[r.name] = 1; });
    A.DEFAULT_TEMPLATES.forEach(function (d) { if (!have[d.name]) rows.push({ template_id: 'builtin:' + d.name, name: d.name, perms: A.cleanPerms(d.perms), builtin: true }); });
    return rows;
  };

  /* Network access: who may sign in from where. Only the Super Admin sees or changes it. */
  reg('access.network.get', false, function (ctx, user, p, req) {
    superOnly(user);
    var pol = VGS.NET.policy(ctx);
    return { enforce: pol.enforce, allowed: pol.allowed, your_ip: (req && req.net && req.net.ip) || '', recent_blocked: VGS.NET.recent(ctx), max_rules: VGS.NET.MAX_RULES };
  });
  reg('access.network.save', false, function (ctx, user, p, req) {
    superOnly(user);
    var enforce = p.enforce === true, list = Array.isArray(p.allowed) ? p.allowed : [], errs = [], seen = {}, rules = [], now = ctx.now();
    var before = VGS.NET.policy(ctx), had = {}; before.allowed.forEach(function (r) { had[r.cidr] = r; });
    if (list.length > VGS.NET.MAX_RULES) throw VGS.Err('VALIDATION', 'At most ' + VGS.NET.MAX_RULES + ' networks.', [{ path: 'allowed', message: 'At most ' + VGS.NET.MAX_RULES + ' networks.' }]);
    list.forEach(function (r, i) {
      var rule = VGS.NET.parseRule(r && r.cidr);
      if (!rule) { errs.push({ path: 'allowed.' + i + '.cidr', message: 'Not a valid address or range: ' + VGS.util.str(r && r.cidr, 60) + '. Use e.g. 203.0.113.7 or 203.0.113.0/24.' }); return; }
      if (seen[rule.text]) return; seen[rule.text] = 1;
      var old = had[rule.text];
      rules.push({ cidr: rule.text, label: VGS.util.str(r.label || '', 60), added_by: old ? old.added_by : user.name, added_at: old ? old.added_at : now });
    });
    if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted entries.', errs);
    if (enforce && !rules.length && p.confirm_empty !== true) throw VGS.Err('CONFIRM_REQUIRED', 'No network is allowed, so every member except you would be blocked. Confirm to continue.');
    var value = JSON.stringify({ enforce: enforce, allowed: rules });
    ctx.lock.run(function () {
      ctx.repo.t('System_Settings').save('setting_key', { setting_key: VGS.NET.KEY, setting_value: value, updated_at: now, updated_by: user.name });
      var from = before.enforce ? 'ON: ' + before.allowed.map(function (r) { return r.cidr; }).join(', ') : 'OFF', to = enforce ? 'ON: ' + rules.map(function (r) { return r.cidr; }).join(', ') : 'OFF';
      VGS.audit(ctx, user, [{ module: 'Users', action: 'NETWORK_POLICY', ref_type: 'Setting', ref_id: VGS.NET.KEY, field: 'allowed networks', from: from, to: to }]);
    });
    return { enforce: enforce, allowed: rules, your_ip: (req && req.net && req.net.ip) || '' };
  });

  /* Add a member directly: the Super Admin sets the role, the per-screen permissions and a password; the person can sign in at once. No email, no activation code. */
  reg('access.users.create', false, function (ctx, user, p) {
    superOnly(user);
    var u = p.user || {}, errs = [], email = clean(u.email, 200).toLowerCase(), pw = typeof u.password === 'string' ? u.password : '';
    if (clean(u.name, 100).length < 2) errs.push({ path: 'name', message: 'Enter the employee name.' });
    if (!VGS.validate.email(email)) errs.push({ path: 'email', message: 'Enter a valid email address.' });
    if (!_pwOk(pw)) errs.push({ path: 'password', message: 'At least 8 characters, with letters and numbers.' });
    var role = VGS.CONST.ROLES.indexOf(u.role) >= 0 ? u.role : 'Viewer';
    if (role === 'Admin') errs.push({ path: 'role', message: 'Admin accounts are not created from here. Choose a normal operating role.' });
    if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs);
    var perms = A.cleanPerms(p.perms || {});
    return ctx.lock.run(function () {
      var all = ctx.repo.users.all(), now = ctx.now();
      if (all.some(function (x) { return x.email.toLowerCase() === email; })) throw VGS.Err('VALIDATION', 'This email is already registered.', [{ path: 'email', message: 'This email is already registered.' }]);
      var taken = all.map(function (x) { return x.user_id; }), id; do { id = 'USR-' + VGS.util.pad4(ctx.repo.counters.next('USER', 0)); } while (taken.indexOf(id) >= 0);
      var salt = ctx.crypto.salt();
      var makeSuper = u.is_super === true || u.is_super === 'true' || u.is_super === 'TRUE';
      var rec = { user_id: id, name: clean(u.name, 100), email: email, role: makeSuper ? 'Admin' : role, status: 'Active', designation: clean(u.designation, 100), password_hash: ctx.crypto.hash(pw, salt), salt: salt, created_at: now, last_login: '',
        must_change_password: u.must_change_password === false ? false : true, is_super: makeSuper ? 'TRUE' : '', perms_json: JSON.stringify(perms), invited_by: user.name };
      ctx.repo.users.save(rec);
      VGS.audit(ctx, user, [{ module: 'Access', action: 'USER_CREATE', ref_type: 'User', ref_id: id, field: 'user', to: rec.name + ' · ' + email + ' · ' + (makeSuper ? 'Super Admin' : role) + ' (password set by the Super Admin; value not recorded)' },
        { module: 'Access', action: 'PERMS_SET', ref_type: 'User', ref_id: id, field: 'permissions', from: '{}', to: JSON.stringify(perms) }]);
      return { user: A.userRow(rec) };
    });
  });
  /* The Super Admin sets a new password for a member (forgotten password, first set-up). The password is never recorded anywhere readable. */
  reg('access.users.setPassword', false, function (ctx, user, p) {
    superOnly(user);
    var pw = typeof p.password === 'string' ? p.password : '';
    if (!_pwOk(pw)) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', [{ path: 'password', message: 'At least 8 characters, with letters and numbers.' }]);
    return ctx.lock.run(function () {
      var u = ctx.repo.users.byId(p.user_id); if (!u) throw VGS.Err('NOT_FOUND', 'User not found.');
      if (A.isSuper(u)) throw VGS.Err('FORBIDDEN', 'The Super Admin changes their own password from the user menu.');
      var salt = ctx.crypto.salt();
      u.salt = salt; u.password_hash = ctx.crypto.hash(pw, salt); u.must_change_password = p.must_change_password === false ? false : true; u.invite_hash = ''; u.invite_salt = ''; u.invite_expires = '';
      if (u.status === 'Invited') u.status = 'Active';
      ctx.repo.users.save(u); try { ctx.kv.del('fail:' + String(u.email).toLowerCase()); } catch (e) { /* a lock-out counter that is not there is fine */ }
      VGS.audit(ctx, user, [{ module: 'Access', action: 'USER_PASSWORD_SET', ref_type: 'User', ref_id: u.user_id, field: 'password', to: 'set by the Super Admin (value not recorded)' }]);
      return { user: A.userRow(u) };
    });
  });

  reg('access.users.invite', false, function (ctx, user, p) {
    superOnly(user);
    var u = p.user || {}, errs = [], email = clean(u.email, 200).toLowerCase();
    if (clean(u.name, 100).length < 2) errs.push({ path: 'name', message: 'Enter the employee name.' });
    if (!VGS.validate.email(email)) errs.push({ path: 'email', message: 'Enter a valid email address.' });
    var role = VGS.CONST.ROLES.indexOf(u.role) >= 0 ? u.role : 'Viewer';
    if (role === 'Admin') errs.push({ path: 'role', message: 'Admin accounts are not created from here. Choose a normal operating role.' });
    if (errs.length) throw VGS.Err('VALIDATION', 'Please correct the highlighted fields.', errs);
    var perms = A.cleanPerms(p.perms || {});
    return ctx.lock.run(function () {
      var all = ctx.repo.users.all(), now = ctx.now();
      if (all.some(function (x) { return x.email.toLowerCase() === email; })) throw VGS.Err('VALIDATION', 'This email is already registered.', [{ path: 'email', message: 'This email is already registered.' }]);
      var taken = all.map(function (x) { return x.user_id; }), id; do { id = 'USR-' + VGS.util.pad4(ctx.repo.counters.next('USER', 0)); } while (taken.indexOf(id) >= 0);
      var rec = { user_id: id, name: clean(u.name, 100), email: email, role: role, status: 'Invited', designation: clean(u.designation, 100), password_hash: '', salt: '', created_at: now, last_login: '', must_change_password: false,
        is_super: '', perms_json: JSON.stringify(perms) === '{}' ? '{}' : JSON.stringify(perms), invited_by: user.name };
      var code = A.newInvite(ctx, rec);
      ctx.repo.users.save(rec);
      VGS.audit(ctx, user, [{ module: 'Access', action: 'USER_INVITE', ref_type: 'User', ref_id: id, field: 'user', to: rec.name + ' · ' + email + ' · ' + role },
        { module: 'Access', action: 'PERMS_SET', ref_type: 'User', ref_id: id, field: 'permissions', from: '{}', to: JSON.stringify(perms) }]);
      var warn = '';
      try { A.sendInvite(ctx, rec, code); } catch (e) { warn = e.message; }
      return { user: A.userRow(rec), email_sent: !warn, warning: warn };
    });
  });

  reg('access.users.resend', false, function (ctx, user, p) {
    superOnly(user);
    return ctx.lock.run(function () {
      var u = ctx.repo.users.byId(p.user_id); if (!u) throw VGS.Err('NOT_FOUND', 'User not found.');
      if (A.isSuper(u)) throw VGS.Err('FORBIDDEN', 'The Super Admin account is not changed from the app.');
      if (u.status === 'Deactivated' || u.status === 'Inactive') throw VGS.Err('CONFLICT', 'Reactivate the account first.');
      var code = A.newInvite(ctx, u); u.password_hash = ''; u.salt = ''; if (u.status === 'Active') u.status = 'Invited';
      ctx.repo.users.save(u);
      ctx.kv.del('fail:' + u.email.toLowerCase());
      VGS.audit(ctx, user, [{ module: 'Access', action: 'USER_REINVITE', ref_type: 'User', ref_id: u.user_id, field: 'invitation', to: 'new one-time code issued; password cleared' }]);
      var warn = ''; try { A.sendInvite(ctx, u, code); } catch (e) { warn = e.message; }
      return { user: A.userRow(u), email_sent: !warn, warning: warn };
    });
  });

  reg('access.users.update', false, function (ctx, user, p) {
    superOnly(user);
    return ctx.lock.run(function () {
      var u = ctx.repo.users.byId(p.user_id); if (!u) throw VGS.Err('NOT_FOUND', 'User not found.');
      var d = p.user || {}, ent = [];
      if (A.isSuper(u) && (d.role !== undefined && d.role !== u.role)) throw VGS.Err('FORBIDDEN', 'The Super Admin account cannot be changed from the app.');
      if (d.name !== undefined) { if (clean(d.name, 100).length < 2) throw VGS.Err('VALIDATION', 'Enter the name.', [{ path: 'name', message: 'Enter the name.' }]); if (u.name !== clean(d.name, 100)) { ent.push({ f: 'name', from: u.name, to: clean(d.name, 100) }); u.name = clean(d.name, 100); } }
      if (d.designation !== undefined && (u.designation || '') !== clean(d.designation, 100)) { ent.push({ f: 'designation', from: u.designation || '', to: clean(d.designation, 100) }); u.designation = clean(d.designation, 100); }
      if (d.role !== undefined && !A.isSuper(u)) {
        if (VGS.CONST.ROLES.indexOf(d.role) < 0 || d.role === 'Admin') throw VGS.Err('VALIDATION', 'Choose a normal operating role.', [{ path: 'role', message: 'Choose a normal operating role.' }]);
        if (u.role !== d.role) { ent.push({ f: 'operating role', from: u.role, to: d.role }); u.role = d.role; }
      }
      if (!ent.length) return { user: A.userRow(u) };
      ctx.repo.users.save(u);
      VGS.audit(ctx, user, ent.map(function (e) { return { module: 'Access', action: 'USER_UPDATE', ref_type: 'User', ref_id: u.user_id, field: e.f, from: e.from, to: e.to }; }));
      return { user: A.userRow(u) };
    });
  });

  reg('access.users.setStatus', false, function (ctx, user, p) {
    superOnly(user);
    var st = p.status; if (['Active', 'Suspended', 'Deactivated', 'Archived'].indexOf(st) < 0) throw VGS.Err('VALIDATION', 'Choose Active, Suspended, Deactivated or Archived.');
    return ctx.lock.run(function () {
      var u = ctx.repo.users.byId(p.user_id); if (!u) throw VGS.Err('NOT_FOUND', 'User not found.');
      if (A.isSuper(u)) throw VGS.Err('FORBIDDEN', 'The Super Admin account cannot be suspended or deactivated from the app.');
      var prev = A.normStatus(u.status);
      if (prev === 'Invited' && st === 'Active') throw VGS.Err('CONFLICT', 'An invited person becomes Active only by using their activation code.');
      if (st === 'Active' && !u.password_hash) throw VGS.Err('CONFLICT', 'This account has not been activated yet. Resend the invitation instead.');
      if (prev === st) return { user: A.userRow(u) };
      u.status = st; if (st !== 'Active') { u.invite_hash = u.invite_hash && st === 'Deactivated' ? '' : u.invite_hash; }
      ctx.repo.users.save(u);
      VGS.audit(ctx, user, [{ module: 'Access', action: st === 'Active' ? 'USER_ACTIVATE' : st === 'Suspended' ? 'USER_SUSPEND' : st === 'Archived' ? 'USER_ARCHIVE' : 'USER_DEACTIVATE', ref_type: 'User', ref_id: u.user_id, field: 'status', from: prev, to: st, reason: clean(p.reason, 200) }]);
      return { user: A.userRow(u) };
    });
  });

  reg('access.users.setPerms', false, function (ctx, user, p) {
    superOnly(user);
    var next = A.cleanPerms(p.perms || {});
    return ctx.lock.run(function () {
      var u = ctx.repo.users.byId(p.user_id); if (!u) throw VGS.Err('NOT_FOUND', 'User not found.');
      if (A.isSuper(u)) throw VGS.Err('FORBIDDEN', 'The Super Admin always has full access; it is not edited here.');
      var prev = A.effectiveGrants(u), changes = A.diffPerms(prev, next);
      var keepDeny = p.clear_restrictions ? [] : A.denyList(u), store = Object.assign({}, next); if (keepDeny.length) store._deny = keepDeny;
      u.perms_json = JSON.stringify(store);
      ctx.repo.users.save(u);
      var ent = changes.map(function (c) { return { module: 'Access', action: c.to ? (c.from ? 'PERM_CHANGE' : 'PERM_ADD') : 'PERM_REMOVE', ref_type: 'User', ref_id: u.user_id, field: c.k, from: c.from, to: c.to, reason: u.email }; });
      if (!ent.length) ent.push({ module: 'Access', action: 'PERMS_SAVED', ref_type: 'User', ref_id: u.user_id, field: 'permissions', from: permText(prev), to: permText(next), reason: 'no change' });
      VGS.audit(ctx, user, ent);
      return { user: A.userRow(u), changes: changes.length, restrictions: A.denyList(u).length };
    });
    function permText(g) { return JSON.stringify(g); }
  });

  reg('access.migrate', false, function (ctx, user) {
    superOnly(user);
    return ctx.lock.run(function () {
      var n = 0, ent = [];
      ctx.repo.users.all().forEach(function (u) {
        if (A.isSuper(u) || A.hasGrants(u)) return;
        var g = A.legacyGrants(u.role), pj = Object.assign({}, g); if (g._deny) pj._deny = g._deny; u.perms_json = JSON.stringify(pj); ctx.repo.users.save(u); n++;
        ent.push({ module: 'Access', action: 'PERMS_MIGRATED', ref_type: 'User', ref_id: u.user_id, field: 'permissions', from: 'legacy role ' + u.role, to: JSON.stringify(g), reason: u.email + (g._deny ? ' · ' + g._deny.length + ' shared actions kept restricted as before' : '') });
      });
      VGS.audit(ctx, user, ent);
      return { converted: n };
    });
  });

  reg('access.users.activity', false, function (ctx, user, p) {
    superOnly(user);
    var u = ctx.repo.users.byId(p.user_id); if (!u) throw VGS.Err('NOT_FOUND', 'User not found.');
    var rows = ctx.repo.t('Audit_Log').all().filter(function (r) { return r.user_id === u.user_id || (r.ref_type === 'User' && r.ref_id === u.user_id); }).slice(-200).reverse();
    return { user: A.userRow(u), rows: rows.map(function (r) { return { timestamp: r.timestamp, by: r.user_name, module: r.module, action: r.action, field: r.field, from: r.previous_value, to: r.new_value, ref: r.ref_id }; }) };
  });

  reg('access.templates.save', false, function (ctx, user, p) {
    superOnly(user);
    var name = clean(p.name, 60); if (name.length < 2) throw VGS.Err('VALIDATION', 'Enter a template name.', [{ path: 'name', message: 'Enter a template name.' }]);
    var perms = A.cleanPerms(p.perms || {});
    return ctx.lock.run(function () {
      var rows = tpl(ctx).all(), now = ctx.now(), hit = rows.filter(function (r) { return r.name.toLowerCase() === name.toLowerCase() && r.status !== 'Deleted'; })[0];
      var prev = hit ? A.parsePerms(hit.perms_json) : (A.DEFAULT_TEMPLATES.filter(function (d) { return d.name.toLowerCase() === name.toLowerCase(); })[0] ? A.cleanPerms(A.DEFAULT_TEMPLATES.filter(function (d) { return d.name.toLowerCase() === name.toLowerCase(); })[0].perms) : {});
      var rec = hit || { template_id: 'TPL-' + VGS.util.pad4(ctx.repo.counters.next('TPL', 0)), created_at: now };
      rec.name = name; rec.perms_json = JSON.stringify(perms); rec.status = 'Active'; rec.updated_at = now; rec.updated_by = user.name;
      tpl(ctx).save('template_id', rec);
      VGS.audit(ctx, user, [{ module: 'Access', action: 'TEMPLATE_SAVE', ref_type: 'Template', ref_id: rec.template_id, field: name, from: JSON.stringify(prev), to: JSON.stringify(perms) }]);
      return { templates: A.templates(ctx) };
    });
  });
  reg('access.templates.delete', false, function (ctx, user, p) {
    superOnly(user);
    return ctx.lock.run(function () {
      var hit = tpl(ctx).all().filter(function (r) { return r.template_id === p.template_id && r.status !== 'Deleted'; })[0];
      if (!hit) throw VGS.Err('NOT_FOUND', 'Template not found (built-in starters cannot be removed).');
      hit.status = 'Deleted'; hit.updated_at = ctx.now(); hit.updated_by = user.name; tpl(ctx).save('template_id', hit);
      VGS.audit(ctx, user, [{ module: 'Access', action: 'TEMPLATE_DELETE', ref_type: 'Template', ref_id: hit.template_id, field: hit.name, from: hit.perms_json, to: '' }]);
      return { templates: A.templates(ctx) };
    });
  });

  /* ---------- public: activation with the emailed one-time code ---------- */
  reg('auth.activate', true, function (ctx, _u, p) {
    var email = clean(p.email, 200).toLowerCase(), key = 'actfail:' + email, fails = Number(ctx.kv.get(key) || 0);
    if (fails >= 5) throw VGS.Err('RATE_LIMIT', 'Too many wrong codes. Ask your administrator to resend the invitation.');
    var u = ctx.repo.users.byEmail(email), code = String(p.code || '').trim();
    var ok = !!(u && u.status === 'Invited' && u.invite_hash && code && Date.parse(u.invite_expires) > Date.parse(ctx.now()) && _safeEq(VGS.sha256(u.invite_salt + ':' + code), u.invite_hash));
    if (!ok) { ctx.kv.put(key, fails + 1, 900); throw VGS.Err('AUTH_FAILED', 'This activation code is not valid, has expired, or was already used.'); }
    if (!_pwOk(p.password)) throw VGS.Err('VALIDATION', 'Password must be at least 8 characters with letters and numbers.', [{ path: 'password', message: 'At least 8 characters, with letters and numbers.' }]);
    ctx.kv.del(key);
    var token = ctx.crypto.token();
    ctx.lock.run(function () {
      var fresh = ctx.repo.users.byId(u.user_id);
      fresh.salt = ctx.crypto.salt(); fresh.password_hash = ctx.crypto.hash(p.password, fresh.salt); fresh.must_change_password = false; fresh.status = 'Active';
      fresh.invite_hash = ''; fresh.invite_salt = ''; fresh.invite_expires = ''; fresh.last_login = ctx.now();
      ctx.repo.users.save(fresh);
      VGS.audit(ctx, fresh, [{ module: 'Access', action: 'USER_ACTIVATED', ref_type: 'User', ref_id: fresh.user_id, field: 'status', from: 'Invited', to: 'Active', reason: 'one-time code used' }]);
      u = fresh;
    });
    ctx.kv.put('sess:' + token, u.user_id, 21600);
    return { token: token, user: VGS.publicUser(u) };
  });
});
