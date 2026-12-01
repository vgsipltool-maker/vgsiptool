import NAV from '../legacy/nav.json';

/* Sidebar structure and visibility rules, ported from src/js/90-shell.js. The department list (labels, links, required actions) is the one the
   existing page registers at run time, captured into src/legacy/nav.json by scripts/extract-legacy.mjs so it cannot drift from the original. */

export const NAV_SALES = [
  ['#sales/dashboard', 'Dashboard', 'orders.list'], ['#sales/customers', 'Customer List', null], ['#sales/new', 'New Sales Entry', 'orders.create'],
  ['#sales/orders', 'Order Status & Modifications', null], ['#sales/specs', 'Party-Wise Model Specifications', null]
];
/** Department order the business approved: Sales first, then these. */
export const NAV_ORDER = ['plan', 'rm', 'prod', 'pack', 'disp', 'fg'];
export const NAV_ICON = NAV.navIcon || {};
export const modules = NAV.modules.slice().sort((x, y) => { const i = NAV_ORDER.indexOf(x.key), j = NAV_ORDER.indexOf(y.key); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j); });

/** `s` = { can(action), tabOk(href), meta }. */
export const planLocked = (s, m) => m.key === 'plan' && !!s.meta && s.meta.planning_enabled === false;

export const salesItems = (s) => NAV_SALES.filter((n) => (!n[2] || s.can(n[2])) && s.tabOk(n[0]));

export const moduleItems = (s, m) => m.items.filter((n) => (!n[2] || s.can(n[2])) && (n[0] === 'soon' || s.tabOk(n[0])));

/** Departments to draw: Planning stays visible but locked while the Super Admin has it switched off. */
export function visibleModules(s) {
  return modules.filter((m) => (planLocked(s, m)
    ? m.items.some((n) => s.tabOk(n[0]))
    : s.can(m.requires) && m.items.some((n) => n[0] !== 'soon' && (!n[2] || s.can(n[2])) && s.tabOk(n[0]))));
}

export const showHome = (s) => s.can('home.get') && s.tabOk('#home');

/** First screen after sign-in. The React app opens on Home (the Command Centre) when allowed, because Home is the screen built so far;
    otherwise it falls back to the original rule (Customer List, else the first department screen). */
export function landing(s) {
  if (showHome(s)) return '#home';
  if (s.can('customers.list') && s.tabOk('#sales/customers')) return '#sales/customers';
  const first = visibleModules(s).filter((m) => !planLocked(s, m)).map((m) => moduleItems(s, m).filter((i) => i[0] !== 'soon')[0]).filter(Boolean)[0];
  return first ? first[0] : '#settings';
}

/** What a hash is: a known sidebar screen (with its breadcrumb) or unknown. Longest matching link wins. */
export function findScreen(h) {
  const key = '#' + String(h || '').replace(/^#/, '');
  let hit = null;
  const consider = (href, label, dept) => { if (href !== 'soon' && (key === href || key.indexOf(href + '/') === 0) && (!hit || href.length > hit.href.length)) hit = { href, label, dept }; };
  NAV_SALES.forEach((n) => consider(n[0], n[1], 'Sales'));
  modules.forEach((m) => m.items.forEach((n) => consider(n[0], n[1], m.label)));
  return hit;
}

export const crumbFor = (h) => {
  const k = String(h || '').replace(/^#/, '');
  if (k === 'home') return 'Home › Command Centre';
  if (k === 'account/password') return 'Account › Change password';
  const f = findScreen(k);
  return f ? f.dept + ' › ' + f.label : '';
};
