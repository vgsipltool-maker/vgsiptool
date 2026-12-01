'use strict';
/* ---------- display preferences kept in this browser (per signed-in user): appearance overrides, theme, density, date and number style, sidebar, notifications ---------- */
const UI = (function () {
  const DEF = { theme: 'default', density: 'default', look: {}, dateFmt: 'dmy-mon', numFmt: 'indian', sidebar: 'expanded', sbRemember: true, sbAuto: true, notif: { revisions: true, rm: true, fg: true } };
  const KEY = 'vgs.ui.prefs.v1', THEME_KEY = 'vgs.ui.theme';
  const read = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } };
  let uid = '', p = JSON.parse(JSON.stringify(DEF));
  const merge = (o) => { const r = JSON.parse(JSON.stringify(DEF)); if (o && typeof o === 'object') { Object.keys(DEF).forEach((k) => { if (k === 'notif') { if (o.notif && typeof o.notif === 'object') Object.keys(DEF.notif).forEach((n) => { if (typeof o.notif[n] === 'boolean') r.notif[n] = o.notif[n]; }); } else if (o[k] !== undefined && typeof o[k] === typeof DEF[k]) r[k] = o[k]; }); } return r; };
  const api0 = {
    get: () => p,
    /** Called once a user is known (and again after sign-out with ''): loads that user's saved choices. */
    load(userId) { uid = userId || ''; let o = null; try { o = JSON.parse(read(KEY + ':' + uid) || 'null'); } catch (e) { o = null; } p = merge(o); api0.apply(); },
    set(patch) { Object.keys(patch).forEach((k) => { if (k === 'notif') Object.assign(p.notif, patch.notif); else p[k] = patch[k]; }); write(KEY + ':' + uid, JSON.stringify(p)); api0.apply(); },
    reset() { p = merge(null); write(KEY + ':' + uid, JSON.stringify(p)); api0.apply(); },
    /** Applies the appearance (company default + this person's own choices, see THEME in 02b-theme.js) and the compact-rows marker to the page. */
    apply() {
      THEME.apply();
      document.body.classList.toggle('dense', THEME.effective().density === 'compact');
    },
    /** Sidebar state: remembered last state, or the chosen default when remembering is off. */
    sidebarState() { return p.sbRemember ? (read('vgs.ui.sb:' + uid) === 'collapsed' ? 'collapsed' : (read('vgs.ui.sb:' + uid) === 'expanded' ? 'expanded' : p.sidebar)) : p.sidebar; },
    saveSidebar(s) { write('vgs.ui.sb:' + uid, s); },
    DEF
  };
  return api0;
})();

/* display formats used by every screen that calls fmtDate / fmtTs / inr */
function uiDate(y, m, d) {
  const f = UI.get().dateFmt;
  if (f === 'dmy-slash') return d + '/' + m + '/' + y;
  if (f === 'iso') return y + '-' + m + '-' + d;
  return d + ' ' + MON[+m - 1] + ' ' + y;
}
function uiNumber(n, dp) {
  if (UI.get().numFmt !== 'intl') return VGS.calc.inr(n, dp);
  const neg = n < 0, s = Math.abs(n).toFixed(dp), parts = s.split('.');
  return (neg ? '-' : '') + parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (parts[1] ? '.' + parts[1] : '');
}
