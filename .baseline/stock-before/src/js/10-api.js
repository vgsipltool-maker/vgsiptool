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
async function api(action, payload, o) {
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
async function tryApi(action, payload) { try { return await api(action, payload); } catch (e) { if (e.code !== 'UNAUTHENTICATED') toast(e.message, 'err'); return null; } }
const can = (action) => !!(S.meta && S.meta.can.indexOf(action) >= 0);
const isAdmin = () => S.user && S.user.role === 'Admin';
const loadCustomers = async (force) => { if (!S.customers || force) S.customers = (await api('customers.list')).customers; return S.customers; };
