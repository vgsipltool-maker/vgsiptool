import { describe, expect, it } from 'vitest';
import { ccInr, ccInrFull, ccMonthLabel, ccN, fmtDate, fmtTs } from './format.js';
import { can, tabOk, tabByHash } from './access.js';
import { crumbFor, findScreen, landing, planLocked, salesItems, visibleModules, moduleItems } from './nav.js';
import admin from '../test/fixtures/meta-admin.json';
import stores from '../test/fixtures/meta-stores.json';
import sales from '../test/fixtures/meta-sales.json';

const sess = (meta) => ({ meta, can: (a) => can(meta, a), tabOk: (h) => tabOk(meta, h) });

describe('format', () => {
  it('shows blank as an em dash, never zero', () => { expect(ccN(null)).toBe('—'); expect(ccN(undefined)).toBe('—'); expect(ccN(0)).toBe('0'); expect(ccInr(null)).toBe('—'); expect(ccInrFull(undefined)).toBe('—'); });
  it('uses Indian grouping', () => { expect(ccN(1234567)).toBe('12,34,567'); expect(ccN(12.3456, 2)).toBe('12.35'); });
  it('rupees: plain below a lakh, L from a lakh, Cr from a crore', () => {
    expect(ccInr(54600)).toBe('₹54,600'); expect(ccInr(100000)).toBe('₹1.00 L'); expect(ccInr(420000)).toBe('₹4.20 L'); expect(ccInr(12600000)).toBe('₹1.26 Cr');
    expect(ccInrFull(54600)).toBe('₹54,600.00');
  });
  it('month and date labels', () => { expect(ccMonthLabel('2026-11')).toBe('November 2026'); expect(fmtDate('2026-11-17')).toBe('17 Nov 2026'); expect(fmtTs('2026-11-17T09:05:00+05:30')).toBe('17 Nov 2026, 09:05'); expect(fmtDate('')).toBe('—'); });
});

describe('access (same rules as the original page)', () => {
  it('can() only trusts what the server listed', () => { expect(can(admin, 'home.get')).toBe(true); expect(can(admin, 'nope.nothing')).toBe(false); expect(can(null, 'home.get')).toBe(false); });
  it('tabOk: pages outside the permission tree are not restricted here; a legacy account sees everything', () => {
    expect(tabOk({ legacy: true, tabs: {} }, '#anything')).toBe(true); expect(tabOk(null, '#anything')).toBe(true);
    expect(tabOk({ tabs: { a: { href: '#sales/orders' } }, grants: { a: '' } }, '#sales/orders/x')).toBe(false);
    expect(tabOk({ tabs: { a: { href: '#sales/orders' } }, grants: { a: 'v' } }, '#sales/orders')).toBe(true);
    expect(tabOk({ tabs: { a: { href: '#sales/orders' } }, grants: {} }, '#elsewhere')).toBe(true);
  });
  it('tabByHash picks the longest matching link', () => {
    const m = { tabs: { a: { href: '#rm' }, b: { href: '#rm/inwards' } } }; expect(tabByHash(m, '#rm/inwards/new')).toBe('b'); expect(tabByHash(m, 'rm/stock')).toBe('a');
  });
});

describe('navigation', () => {
  const a = sess(admin);
  it('lists the departments in the approved order: Planning, Raw Material, Production, Packing, Dispatch, Finished Goods', () => {
    expect(visibleModules(a).map((m) => m.key)).toEqual(['plan', 'rm', 'prod', 'pack', 'disp', 'fg']);
  });
  it('Planning & Schedule stays visible but locked while the module is off', () => {
    const plan = visibleModules(a).find((m) => m.key === 'plan'); expect(admin.planning_enabled).toBe(false); expect(planLocked(a, plan)).toBe(true);
    expect(planLocked({ ...a, meta: { ...admin, planning_enabled: true } }, plan)).toBe(false);
  });
  it('the sidebar follows permissions: a Sales user sees no Production, Packing or Dispatch; entries that need an action are hidden without it', () => {
    const keys = visibleModules(sess(sales)).map((m) => m.key); ['prod', 'pack', 'disp'].forEach((k) => expect(keys).not.toContain(k));
    expect(salesItems(sess(sales)).length).toBeGreaterThan(0);
    // Same rule as the original page: Sales items with no required action are listed for every role (the server still refuses the data).
    expect(salesItems(sess(stores)).map((n) => n[1])).not.toContain('New Sales Entry');
    expect(salesItems(sess(sales)).map((n) => n[1])).toContain('New Sales Entry');
  });
  it('lands on Home (Command Centre) when allowed', () => { expect(landing(a)).toBe('#home'); });
  it('finds screens by longest link and builds breadcrumbs', () => {
    expect(findScreen('rm/inwards/new').href).toBe('#rm/inwards'); expect(findScreen('sales/orders').dept).toBe('Sales'); expect(findScreen('unknown/thing')).toBeNull();
    expect(crumbFor('home')).toBe('Home › Command Centre'); expect(crumbFor('sales/orders')).toBe('Sales › Order Status & Modifications');
  });
  it('every sidebar entry has an icon-less-safe label and a hash', () => { visibleModules(a).forEach((m) => moduleItems(a, m).forEach((n) => { expect(n[0].startsWith('#') || n[0] === 'soon').toBe(true); expect(n[1].length).toBeGreaterThan(0); })); });
});
