import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { client } from '../api/client.js';
import * as acc from '../lib/access.js';

/* Who is signed in, and what the server says they may do (meta.get). Nothing here is trusted by the server: every request is re-checked there. */
const SessionCtx = createContext(null);
export const useSession = () => useContext(SessionCtx);

export function SessionProvider({ children, api = client }) {
  const [state, setState] = useState({ status: 'booting', meta: null, user: null, notice: '' });
  const started = useRef(false);

  const load = useCallback(async () => {
    try {
      const meta = await api.api('meta.get');
      setState({ status: 'in', meta, user: meta.user, notice: '' });
    } catch (e) {
      api.setToken(null);
      setState({ status: 'out', meta: null, user: null, notice: e.code === 'UNAUTHENTICATED' ? '' : e.message });
    }
  }, [api]);

  useEffect(() => {
    api.onSessionEnd((msg) => setState({ status: 'out', meta: null, user: null, notice: msg }));
    if (started.current) return; started.current = true;
    if (api.getToken()) load(); else setState({ status: 'out', meta: null, user: null, notice: '' });
  }, [api, load]);

  const login = useCallback(async (email, password) => {
    const r = await api.api('auth.login', { email, password });   // throws ApiError with the server's message
    api.setToken(r.token);
    await load();
  }, [api, load]);

  const logout = useCallback(async () => {
    try { await api.api('auth.logout', {}, { quiet: true }); } catch (e) { /* signing out here is enough */ }
    api.setToken(null);
    setState({ status: 'out', meta: null, user: null, notice: 'You have been signed out.' });
  }, [api]);

  const passwordChanged = useCallback(() => setState((s) => (s.user ? { ...s, user: { ...s.user, must_change_password: false } } : s)), []);

  const value = useMemo(() => ({
    ...state, api: api.api, login, logout, reload: load, passwordChanged,
    can: (a) => acc.can(state.meta, a), tabOk: (h) => acc.tabOk(state.meta, h), isSuper: () => acc.isSuper(state.user), isAdmin: () => acc.isAdmin(state.user)
  }), [state, api, login, logout, load, passwordChanged]);

  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}
