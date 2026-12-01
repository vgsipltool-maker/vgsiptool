import { useCallback, useEffect, useRef, useState } from 'react';
import LOGO from '../legacy/logo.json';
import { Icon } from '../lib/icons.jsx';
import { NAV_ICON, crumbFor, findScreen, moduleItems, planLocked, salesItems, showHome, visibleModules } from '../lib/nav.js';
import { useToast } from './Toasts.jsx';
import { useSession } from '../state/session.jsx';

/* Application shell: sidebar + top bar. Same structure and class names as the existing page (src/js/90-shell.js, 91-shell-ui.js), so the
   existing stylesheet applies unchanged. Global search and notifications are not part of this first version. */

const SB_KEY = (uid) => 'vgs.ui.sb:' + uid;   // same key as the existing page: "collapsed" | "expanded"
const readSb = (uid) => { try { return localStorage.getItem(SB_KEY(uid)) === 'collapsed' ? 'collapsed' : 'expanded'; } catch (e) { return 'expanded'; } };
const writeSb = (uid, v) => { try { localStorage.setItem(SB_KEY(uid), v); } catch (e) { /* display preference only */ } };
const isDesktop = () => typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 901px)').matches;

export function Shell({ hash, onRefresh, children }) {
  const s = useSession();
  const toast = useToast();
  const { user, meta } = s;
  const [sb, setSb] = useState(() => readSb(user.user_id));
  const [drawer, setDrawer] = useState(false);
  const [openKey, setOpenKey] = useState(null);      // at most one department open
  const [userMenu, setUserMenu] = useState(false);
  const [flyout, setFlyout] = useState(null);        // { key, top, left } while the rail is collapsed
  const flyTimer = useRef(null);
  const collapsed = sb === 'collapsed' && isDesktop();

  const screen = findScreen(hash);
  const current = '#' + hash.replace(/^#/, '');
  const onLink = (href) => current === href || current.indexOf(href + '/') === 0;

  /* Opening a page opens only the department that holds it (the original default). */
  useEffect(() => {
    if (!screen) { setOpenKey(null); return; }
    const m = visibleModules(s).find((x) => x.items.some((n) => n[0] === screen.href));
    setOpenKey(m ? m.key : screen.dept === 'Sales' ? 'sales' : null);
    setFlyout(null); setDrawer(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);

  useEffect(() => {
    const close = (e) => { if (!e.target.closest('.user')) setUserMenu(false); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  const toggleSb = useCallback(() => { const n = sb === 'collapsed' ? 'expanded' : 'collapsed'; setSb(n); writeSb(user.user_id, n); setFlyout(null); }, [sb, user.user_id]);

  const openGroup = (key, mod, ev) => {
    if (collapsed) {
      const r = ev.currentTarget.getBoundingClientRect();
      setFlyout((f) => (f && f.key === key ? null : { key, top: r.top, left: r.right + 6 }));
      return;
    }
    const opening = openKey !== key;
    setOpenKey(opening ? key : null);
    if (opening && mod && mod.home && !mod.items.some((n) => onLink(n[0]))) window.location.hash = mod.home;
  };

  const sales = salesItems(s), mods = visibleModules(s);
  const flyItems = flyout && (flyout.key === 'sales' ? { title: 'Sales', items: sales } : (() => { const m = mods.find((x) => x.key === flyout.key); return m ? { title: m.label, items: moduleItems(s, m) } : null; })());
  const initials = String(user.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const sup = s.isSuper(), adm = s.isAdmin();

  const Link = ({ n }) => (n[0] === 'soon'
    ? <span className="nav-soon" aria-disabled="true">{n[1]}<em>soon</em></span>
    : <a href={n[0]} data-nav={n[0]} className={onLink(n[0]) ? 'on' : undefined}>{n[1]}</a>);

  const groupBtn = (key, label, ic, mod) => (
    <button data-ngb={key} aria-expanded={openKey === key} aria-label={label} onClick={(e) => openGroup(key, mod, e)}>
      <Icon name={ic} /><span className="t">{label}</span><Icon name="chev" className="chev" />
    </button>
  );

  return (
    <div className={'app' + (drawer ? ' drawer-open' : '')} id="app" data-sb={sb}>
      <aside className={'sidebar' + (drawer ? ' open' : '')} id="sb" aria-label="Main navigation">
        <div className="brand">
          <div className="brand-row"><img className="logo" src={LOGO.uri} alt="VGS" /><span className="flow">FLOW</span></div>
          <small>Manufacturing ERP</small>
        </div>
        <nav className="nav" aria-label="Main">
          {showHome(s) ? <a className={'nav-home' + (hash === 'home' ? ' on' : '')} href="#home" data-nav="#home" data-tip="Home"><Icon name="home" /><span className="t">Home</span></a> : null}
          {sales.length ? (
            <div className={'nav-group' + (openKey === 'sales' && !collapsed ? ' open' : '') + (screen && screen.dept === 'Sales' ? ' has-on' : '')} id="ng">
              {groupBtn('sales', 'Sales', 'sales')}
              <div className="nav-sub">{sales.map((n) => <Link key={n[0]} n={n} />)}</div>
            </div>
          ) : null}
          {mods.map((m) => {
            if (planLocked(s, m)) {
              return (
                <div className="nav-locked" id={'ng-' + m.key + '-lock'} key={m.key}>
                  <button type="button" className="nav-lock-b" aria-disabled="true" aria-label={m.label + ', temporarily disabled'} title="Temporarily disabled by the Super Admin"
                    onClick={(e) => { e.preventDefault(); toast('Planning & Schedule is temporarily disabled.'); }}>
                    <Icon name={NAV_ICON[m.key] || m.icon} /><span className="t">{m.label}</span><span className="nav-lock-tag">Temporarily Disabled</span><Icon name="lock" />
                  </button>
                </div>
              );
            }
            const has = screen && screen.dept === m.label;
            return (
              <div className={'nav-group' + (openKey === m.key && !collapsed ? ' open' : '') + (has ? ' has-on' : '')} id={'ng-' + m.key} key={m.key}>
                {groupBtn(m.key, m.label, NAV_ICON[m.key] || m.icon, m)}
                <div className="nav-sub">{moduleItems(s, m).map((n) => <Link key={n[0] + n[1]} n={n} />)}</div>
              </div>
            );
          })}
        </nav>
        <div className="side-util">
          <button className="su" id="sb-refresh" type="button" data-tip="Refresh data" aria-label="Refresh this screen" onClick={onRefresh}><Icon name="refresh" /><span className="t">Refresh</span></button>
          <button className={'su' + (/^settings(\/|$)/.test(hash) ? ' on' : '')} id="sb-settings" type="button" data-tip="Settings" aria-label="Settings" onClick={() => { window.location.hash = '#settings'; }}><Icon name="gear" /><span className="t">Settings</span></button>
          <button className="su" id="sb-toggle" type="button" data-tip={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-label={sb === 'collapsed' ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={sb === 'collapsed'} onClick={toggleSb}>
            <Icon name="collapse" /><span className="t">{sb === 'collapsed' ? 'Expand' : 'Collapse'}</span>
          </button>
        </div>
        <div className="side-foot">{(meta.settings && meta.settings.company_name) || 'VGSIPL'}</div>
      </aside>
      <div className="scrim" id="scrim" onClick={() => setDrawer(false)} />

      {flyItems ? (
        <div className="flyout" id="flyout" role="menu" aria-label={flyItems.title} style={{ left: flyout.left, top: Math.max(8, flyout.top) }}
          onMouseEnter={() => clearTimeout(flyTimer.current)} onMouseLeave={() => { flyTimer.current = setTimeout(() => setFlyout(null), 180); }} onClick={(e) => { if (e.target.closest('a')) setFlyout(null); }}>
          <h4>{flyItems.title}</h4>
          {flyItems.items.map((n) => <Link key={n[0] + n[1]} n={n} />)}
        </div>
      ) : null}

      <div className="main">
        <header className="topbar">
          <button className="btn menu-btn" id="mb" aria-label="Open menu" aria-expanded={drawer} onClick={() => setDrawer((d) => !d)}><Icon name="menu" /></button>
          <button className="tb-btn tb-collapse" id="tb-menu" type="button" aria-label="Collapse or expand the menu" title="Collapse or expand the menu" onClick={toggleSb}><Icon name="menuleft" /></button>
          <span className="crumb" id="crumb">{crumbFor(hash)}</span>
          <span className="grow" />
          <div className="tb-right">
            <div className="user">
              <button id="ub" aria-haspopup="true" aria-expanded={userMenu} onClick={(e) => { e.stopPropagation(); setUserMenu((o) => !o); }}>
                <span className="avatar" aria-hidden="true">{initials}</span>
                <span className="uname"><span className="un">{user.name}</span><span className="role">{user.role}</span></span>
                <Icon name="chev" size={13} />
              </button>
              <div className="user-menu" id="um" hidden={!userMenu} onClick={() => setUserMenu(false)}>
                <a href="#settings">My settings</a><a href="#account/password">Change password</a>
                {sup ? <><hr /><a href="#admin/access">User &amp; Access Management</a></> : null}
                {adm && (s.tabOk('#admin/settings') || s.tabOk('#admin/audit') || sup) ? (
                  <><hr />{s.tabOk('#admin/settings') ? <a href="#admin/settings">Company settings</a> : null}{s.tabOk('#admin/audit') ? <a href="#admin/audit">Audit trail</a> : null}</>
                ) : null}
                <hr /><button id="so" onClick={s.logout}>Sign out</button>
              </div>
            </div>
          </div>
        </header>
        <main className="page" id="page">{children}</main>
      </div>
    </div>
  );
}
