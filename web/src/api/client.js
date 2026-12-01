/* Server calls. Same wire format as the existing page (src/js/10-api.js): one JSON request { token, action, payload } in,
   one JSON answer { ok, data | error } out. The server is the only authority: this client never decides permissions or totals.
   Production: POST text/plain to the Apps Script web app (a "simple" request, so the browser sends no CORS preflight).
   Development: POST to /api, which Vite forwards to the local harness. */

export class ApiError extends Error {
  constructor(e) { super(e.message); this.code = e.code; this.details = e.details; }
}

export const TOKEN_KEY = 'vgs.sales.token';   // same key as the existing page, so both can share a sign-in in one tab

const memoryStore = () => { let v = null; return { getItem: () => v, setItem: (_k, x) => { v = x; }, removeItem: () => { v = null; } }; };
const safeStorage = () => { try { const s = window.sessionStorage; s.setItem('__t', '1'); s.removeItem('__t'); return s; } catch (e) { return memoryStore(); } };

/** Creates a client. `fetchImpl`, `url` and `storage` can be replaced (tests); defaults suit the browser. */
export function createClient(opts = {}) {
  const url = opts.url || (import.meta.env && import.meta.env.VITE_API_URL) || '/api';
  const fetchImpl = opts.fetchImpl || ((...a) => fetch(...a));
  const storage = opts.storage || safeStorage();
  let token = null; try { token = storage.getItem(TOKEN_KEY); } catch (e) { token = null; }
  let sessionEnded = null;
  let inflight = 0;

  const setToken = (t) => { token = t || null; try { t ? storage.setItem(TOKEN_KEY, t) : storage.removeItem(TOKEN_KEY); } catch (e) { /* storage blocked: the person signs in again after a refresh */ } };

  async function api(action, payload, o) {
    o = o || {}; inflight++;
    try {
      let text;
      try {
        const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, action, payload: payload || {} }) });
        text = await res.text();
      } catch (e) { throw new ApiError({ code: 'NETWORK', message: 'Could not reach the server. Check the connection and try again.' }); }
      let r; try { r = JSON.parse(text); } catch (e) { throw new ApiError({ code: 'BAD_RESPONSE', message: 'The server returned an unreadable answer.' }); }
      if (!r.ok) {
        if (r.error && r.error.code === 'UNAUTHENTICATED' && !o.quiet && token) { setToken(null); if (sessionEnded) sessionEnded('Your session has ended. Please sign in again.'); }
        throw new ApiError(r.error || { code: 'INTERNAL', message: 'The server reported an error.' });
      }
      return r.data;
    } finally { inflight--; }
  }

  return { api, getToken: () => token, setToken, onSessionEnd: (f) => { sessionEnded = f; }, inflight: () => inflight };
}

export const client = createClient();
export const api = (...a) => client.api(...a);
