import { useEffect, useState } from 'react';
import { Login } from './components/Login.jsx';
import { Shell } from './components/Shell.jsx';
import { useSession } from './state/session.jsx';
import { findScreen, landing } from './lib/nav.js';
import { useHash } from './lib/useHash.js';
import { CommandCentre } from './pages/CommandCentre.jsx';
import { NoAccessPage, NotFoundPage, PendingPage } from './pages/PendingPage.jsx';
import { PasswordPage } from './pages/PasswordPage.jsx';

/* Route guard + page choice. Same rules as route() in src/js/90-shell.js: forced password change first, no access when the permission tree
   says no, unknown addresses show "Not found". Screens not yet moved to this app show an honest placeholder. */

export function App() {
  const s = useSession();
  const hash = useHash();
  const [refreshKey, setRefreshKey] = useState(0);

  const signedIn = s.status === 'in';
  const mustChange = signedIn && s.user.must_change_password;

  useEffect(() => {
    if (!signedIn) return;
    if (mustChange && hash !== 'account/password') { window.location.hash = '#account/password'; return; }
    if (!hash) window.location.hash = landing(s);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, mustChange, hash]);

  if (s.status === 'booting') return <div className="loading" role="status">Loading…</div>;
  if (!signedIn) return <Login notice={s.notice} />;

  let page;
  if (!hash) page = null;
  else if (hash === 'account/password') page = <PasswordPage forced={mustChange} />;
  else if (!s.tabOk(hash)) page = <NoAccessPage />;
  else if (hash === 'home') page = s.can('home.get') ? <CommandCentre key={refreshKey} /> : <NoAccessPage />;
  else {
    const f = findScreen(hash);
    page = f ? <PendingPage title={f.label} trail={f.dept} /> : <NotFoundPage />;
  }
  return <Shell hash={hash} onRefresh={() => setRefreshKey((k) => k + 1)}>{page}</Shell>;
}
