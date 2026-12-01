/* Planning & Schedule temporary lock: default OFF, central backend gate, Super Admin-only switch, no planning writes while off. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');
const PLAN_TABS = ['Planning_Requests', 'Planning_FG_Alloc', 'Weekly_Plans', 'Weekly_Plan_Allocations', 'Planning_Revisions', 'Planning_Plan_Versions', 'Material_Handovers'];
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => { const s = t.env.ss.getSheetByName(n); return s ? s.grid : null; }));
const PLAN_ACTIONS = ['plan.meta', 'plan.orders', 'plan.week.get', 'plan.week.list', 'plan.week.submit', 'plan.week.revise', 'plan.req.list', 'plan.req.save', 'plan.req.cancel', 'plan.alloc.save', 'plan.alloc.move', 'plan.fg.allocate', 'plan.fg.release', 'plan.day.get', 'plan.order.get', 'plan.sources', 'plan.ho.list', 'plan.ho.save', 'plan.ho.receive', 'plan.ho.cancel'];

function world() { const t = boot({ planning: false }); t.S = t.mkUser('Sales One', 'sales@vgs.test', 'Sales'); t.P = t.mkUser('Planner', 'planner@vgs.test', 'Planning'); return t; }

test('L1 default is OFF: meta says so and no plan.* action is offered to anyone', () => {
  const t = world();
  for (const tok of [t.adminTok, t.S, t.P]) { const m = t.ok('meta.get', {}, tok); assert.equal(m.planning_enabled, false); assert.ok(!m.can.some((a) => /^plan\./.test(a))); }
});

test('L2 every plan.* call is blocked for every role including the Super Admin (no bypass)', () => {
  const t = world(); const before = snap(t, PLAN_TABS);
  for (const a of PLAN_ACTIONS) for (const tok of [t.adminTok, t.P, t.S]) { const r = t.call(a, { request_id: t.rid() }, tok); assert.equal(r.ok, false, a); assert.ok(['MODULE_DISABLED', 'NOT_FOUND'].includes(r.error.code), a); if (['plan.meta', 'plan.orders', 'plan.week.get', 'plan.req.save', 'plan.alloc.save', 'plan.day.get'].includes(a)) assert.equal(r.error.code, 'MODULE_DISABLED', a); }
  assert.equal(snap(t, PLAN_TABS), before);
});

test('L3 Sales Orders are created and revised with no planning; nothing is written to Planning tabs', () => {
  const t = world(); const c = t.mkCust(); const before = snap(t, PLAN_TABS);
  const o = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.S);
  assert.ok(o);
  assert.ok(t.rows('Sales_Orders').length >= 1);
  const f = t.ok('orders.fulfilment', {}, t.adminTok); assert.ok(f);
  assert.equal(snap(t, PLAN_TABS), before);
});

test('L4 only a Super Admin can read the check or switch the module; reason and confirm are required', () => {
  const t = world();
  for (const a of ['modules.check', 'modules.set']) for (const tok of [t.S, t.P]) { const r = t.call(a, { module: 'planning', enabled: true, reason: 'because', confirm: true }, tok); assert.equal(r.ok, false); }
  assert.equal(t.call('modules.set', { module: 'planning', enabled: true }, t.adminTok).ok, false);
  assert.equal(t.call('modules.set', { module: 'planning', enabled: true, reason: 'ok now' }, t.adminTok).ok, false);
  assert.equal(t.call('modules.set', { module: 'sales', enabled: true, reason: 'ok now', confirm: true }, t.adminTok).ok, false);
  assert.equal(t.ok('meta.get', {}, t.adminTok).planning_enabled, false);
});

test('L5 Super Admin enables safely (audited, history intact, no plans generated for past orders), then disables again', () => {
  const t = world(); const c = t.mkCust();
  t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.S);
  const before = snap(t, PLAN_TABS);
  const chk = t.ok('modules.check', { module: 'planning' }, t.adminTok); assert.ok(chk);
  assert.equal(snap(t, PLAN_TABS), before, 'the check is read-only');
  const on = t.ok('modules.set', { module: 'planning', enabled: true, reason: 'planner back', confirm: true }, t.adminTok); assert.ok(on);
  assert.equal(t.ok('meta.get', {}, t.adminTok).planning_enabled, true);
  assert.ok(t.ok('meta.get', {}, t.P).can.some((a) => /^plan\./.test(a)));
  assert.equal(t.call('plan.meta', {}, t.P).ok, true);
  assert.equal(t.rows('Planning_Requests').length, 0, 'no retroactive plans');
  const off = t.ok('modules.set', { module: 'planning', enabled: false, reason: 'lock again', confirm: true }, t.adminTok); assert.ok(off);
  assert.equal(t.call('plan.meta', {}, t.P).error.code, 'MODULE_DISABLED');
  const audit = JSON.stringify(t.env.ss.getSheetByName('Audit_Log').grid);
  assert.ok(/MODULE_ENABLED/.test(audit) && /MODULE_DISABLED/.test(audit));
});

test('L6 existing planning records survive a disable / enable cycle untouched', () => {
  const t = world(); const c = t.mkCust();
  t.ok('modules.set', { module: 'planning', enabled: true, reason: 'planner back', confirm: true }, t.adminTok);
  const o = t.ok('orders.create', { order: orderPayload(c.customer_id), request_id: t.rid() }, t.S);
  t.call('plan.meta', {}, t.P);
  const before = snap(t, PLAN_TABS);
  t.ok('modules.set', { module: 'planning', enabled: false, reason: 'lock again', confirm: true }, t.adminTok);
  t.ok('orders.fulfilment', {}, t.adminTok); t.ok('home.get', {}, t.adminTok);
  assert.equal(snap(t, PLAN_TABS), before);
  t.ok('modules.set', { module: 'planning', enabled: true, reason: 'back again', confirm: true }, t.adminTok);
  assert.equal(snap(t, PLAN_TABS), before);
});
