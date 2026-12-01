/* Access helpers. Ported unchanged from src/js/10-api.js. The SERVER is the authority and re-checks every call; these only shape what a
   person sees (sidebar, route guard). `meta` is the answer of the meta.get action. */

export const can = (meta, action) => !!(meta && meta.can && meta.can.indexOf(action) >= 0);
export const isSuper = (user) => !!(user && user.is_super);
export const isAdmin = (user) => !!(user && user.role === 'Admin');
export const tabLv = (meta, key) => (meta && meta.grants && meta.grants[key]) || '';

/** The permission-tree entry whose href is the longest prefix of the hash, or null. */
export function tabByHash(meta, h) {
  const t = meta && meta.tabs; if (!t) return null;
  h = String(h || '').replace(/^#/, ''); let hit = null;
  Object.keys(t).forEach((k) => {
    const p = String(t[k].href || '').replace(/^#/, '');
    if (p && (h === p || h.indexOf(p + '/') === 0) && (!hit || p.length > hit.p.length)) hit = { key: k, p };
  });
  return hit && hit.key;
}

/** true when the person may open this sidebar link / route; pages not in the permission tree are not restricted here (the server still checks every call). */
export function tabOk(meta, href) {
  if (!meta || meta.legacy) return true;
  const k = tabByHash(meta, href);
  return !k || tabLv(meta, k).indexOf('v') >= 0;
}
export const tabCan = (meta, key, level) => tabLv(meta, key).indexOf(level) >= 0;
