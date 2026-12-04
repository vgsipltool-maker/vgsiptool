'use strict';
/* ---------- server calls. In Apps Script the browser calls google.script.run.apiCall(json); the same JSON goes to /api in the local test harness. ---------- */
const BOOT = window.__BOOT || { base: '', order: '' };
const S = { token: null, user: null, meta: null, customers: null };
const TOKEN_KEY = 'vgs.sales.token';
const store = {
  get() { try { return sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; } },
  set(v) { try { v ? sessionStorage.setItem(TOKEN_KEY, v) : sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* storage may be blocked: the person simply signs in again after a refresh */ } }
};
class ApiError extends Error { constructor(e) { super(e.message); this.code = e.code; this.details = e.details; } }

function transport(json) {
  return new Promise((resolve, reject) => {
    if (window.__DEV_API) { fetch('/api', { method: 'POST', body: json }).then((r) => r.text()).then(resolve, reject); return; }
    if (!(window.google && google.script && google.script.run)) { reject(new Error('This page must be opened from the deployed web app address.')); return; }
    google.script.run.withSuccessHandler(resolve).withFailureHandler((e) => reject(new Error((e && e.message) || 'The server could not be reached.'))).apiCall(json);
  });
}
/** Counts calls in flight and notes a network failure, so Refresh can wait for a screen to settle and keep the last good data if it fails. */
async function api(action, payload, o) {
  S.inflight = (S.inflight || 0) + 1;
  try { return await apiRaw(action, payload, o); }
  catch (e) { if (e && e.code === 'NETWORK') S.netFail = true; throw e; }
  finally { S.inflight--; }
}
async function apiRaw(action, payload, o) {
  o = o || {};
  let text;
  try { text = await transport(JSON.stringify({ token: S.token, action, payload: payload || {} })); }
  catch (e) { throw new ApiError({ code: 'NETWORK', message: e.message || 'Could not reach the server. Check the connection and try again.' }); }
  let r; try { r = JSON.parse(text); } catch (e) { throw new ApiError({ code: 'BAD_RESPONSE', message: 'The server returned an unreadable answer.' }); }
  if (!r.ok) {
    if (r.error.code === 'UNAUTHENTICATED' && !o.quiet && S.token) { S.token = null; store.set(null); showLogin('Your session has ended. Please sign in again.'); }
    throw new ApiError(r.error);
  }
  return r.data;
}
/** Runs a call and shows its error as a toast; resolves null on failure. */
async function tryApi(action, payload) { try { return await api(action, payload); } catch (e) { if (e.code !== 'UNAUTHENTICATED') toast(action === 'attachments.download' && e.code === 'FORBIDDEN' ? 'An error occurred. Please try again later.' : e.message, 'err'); return null; } }
const can = (action) => !!(S.meta && S.meta.can.indexOf(action) >= 0);
const isAdmin = () => S.user && S.user.role === 'Admin';
const loadCustomers = async (force) => { if (!S.customers || force) S.customers = (await api('customers.list')).customers; return S.customers; };

/* ---------- access grants (the server is the authority; this only shapes what the person sees) ---------- */
const isSuper = () => !!(S.user && S.user.is_super);
const tabLv = (key) => (S.meta && S.meta.grants && S.meta.grants[key]) || '';
const tabByHash = (h) => { const t = S.meta && S.meta.tabs; if (!t) return null; h = String(h || '').replace(/^#/, ''); let hit = null; Object.keys(t).forEach((k) => { const p = String(t[k].href || '').replace(/^#/, ''); if (p && (h === p || h.indexOf(p + '/') === 0) && (!hit || p.length > hit.p.length)) hit = { key: k, p }; }); return hit && hit.key; };
/** true when the person may open this sidebar link / route: pages that are not in the permission tree are not restricted here (the server still checks every call). */
const tabOk = (href) => { if (!S.meta || S.meta.legacy) return true; const k = tabByHash(href); return !k || tabLv(k).indexOf('v') >= 0; };
const tabCan = (key, level) => tabLv(key).indexOf(level) >= 0;
/* Files built in the browser (CSV, Excel, PDF) leave only if the open screen grants Export / Download. */
(function () {
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      if (this.hasAttribute('download') && S.meta && S.meta.tabs && !S.meta.legacy) {
        const k = tabByHash(location.hash);
        if (k && S.meta.tabs[k].levels.indexOf('x') >= 0 && !tabCan(k, 'x')) {
          api('access.downloadDenied', { screen: location.hash, file: this.getAttribute('download') || location.hash }, { quiet: true }).catch(() => {});
          toast('An error occurred. Please try again later.', 'err'); return;
        }
      }
    } catch (e) { /* never block a download because of a display problem */ }
    return orig.apply(this, arguments);
  };
})();
