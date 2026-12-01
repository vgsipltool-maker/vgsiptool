'use strict';
/* ---------- Appearance & Theme engine ----------
   One place turns a small configuration (accent, background, mode, fonts, depth, radius, density ...) into the CSS variables every screen already reads.
   Nothing here touches business data. The company default comes from the server (meta.get -> theme); a personal override may sit on top of it in this browser.
   The same compute() feeds the live preview on the Settings screen, so what you see there is exactly what gets applied. */
const THEME = (function () {
  const T = VGS.theme;
  const ACCENTS = {
    turquoise: { label: 'VGS Turquoise', hex: '#0a818b' }, teal: { label: 'Deep Teal', hex: '#0b5d66' }, ocean: { label: 'Ocean Blue', hex: '#1b6bb3' },
    slate: { label: 'Slate', hex: '#46586b' }, emerald: { label: 'Emerald', hex: '#0f855c' }
  };
  const FONTS = {
    inter: { label: 'Inter', stack: '"Inter","Segoe UI",system-ui,sans-serif', g: '' },
    roboto: { label: 'Roboto', stack: '"Roboto","Segoe UI",system-ui,sans-serif', g: 'Roboto:wght@400;500;700' },
    opensans: { label: 'Open Sans', stack: '"Open Sans","Segoe UI",system-ui,sans-serif', g: 'Open+Sans:wght@400;500;600' },
    poppins: { label: 'Poppins', stack: '"Poppins","Segoe UI",system-ui,sans-serif', g: 'Poppins:wght@400;500;600' },
    system: { label: 'System Default', stack: 'system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif', g: '' }
  };
  const SIZE_K = { small: 0.92, medium: 1, large: 1.1 };
  const WEIGHTS = { regular: [400, 500, 600, 500, 600], medium: [500, 500, 600, 600, 600], semibold: [600, 600, 700, 600, 700] };   // body, label, heading, button, table head
  const DENS = { compact: ['12px 16px 32px', '10px', '9px 12px', '6px 10px'], comfortable: ['18px 22px 40px', '16px', '13px 16px', '10px 14px'], spacious: ['26px 32px 54px', '22px', '17px 22px', '14px 22px'] };
  const ROWS = { compact: 0.55, normal: 1, relaxed: 1.5 };
  const CTL = { compact: ['28px', '24px', '28px'], default: ['32px', '26px', '32px'], large: ['40px', '32px', '40px'] };   // button, small button, input

  /* ----- colour maths ----- */
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const toRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const hx = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  function toHsl(hex) {
    const c = toRgb(hex).map((v) => v / 255), mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]), d = mx - mn, l = (mx + mn) / 2; let h = 0, s = 0;
    if (d) { s = d / (1 - Math.abs(2 * l - 1)); if (mx === c[0]) h = ((c[1] - c[2]) / d) % 6; else if (mx === c[1]) h = (c[2] - c[0]) / d + 2; else h = (c[0] - c[1]) / d + 4; h *= 60; if (h < 0) h += 360; }
    return [h, s, l * 100];
  }
  function hsl(h, s, l) {
    s = clamp(s, 0, 1); l = clamp(l, 0, 100) / 100; h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2; let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return hx((r + m) * 255, (g + m) * 255, (b + m) * 255);
  }
  const lum = (hex) => { const c = toRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const mix = (a, b, t) => { const A = toRgb(a), B = toRgb(b); return hx(A[0] * t + B[0] * (1 - t), A[1] * t + B[1] * (1 - t), A[2] * t + B[2] * (1 - t)); };   // t = share of a (0..1) laid over b
  /** Moves a colour's lightness (darker on light pages, lighter on dark pages) until it reads at `min`:1 against every background given. */
  function readable(fg, bgs, min, dark) {
    let c = fg; const p = toHsl(fg);
    for (let i = 0; i < 90 && !bgs.every((b) => ratio(c, b) >= min); i++) { p[2] += dark ? 1 : -1; c = hsl(p[0], p[1], p[2]); if (p[2] <= 0 || p[2] >= 100) break; }
    return c;
  }
  /** A tint of `a` over `b` that `ink` can still be read on: the accent share is reduced step by step until the pair passes. */
  function tint(a, b, share, ink, min) { let t = share, c = mix(a, b, t); for (let i = 0; i < 12 && ratio(ink, c) < min; i++) { t = Math.max(0.02, t - 0.025); c = mix(a, b, t); } return c; }
  const inkOn = (bg) => (ratio('#ffffff', bg) >= ratio('#0b1d22', bg) ? '#ffffff' : '#0b1d22');
  const accentHex = (cfg) => (cfg.accent === 'custom' ? (T.hex(cfg.custom) || ACCENTS.turquoise.hex) : ACCENTS[cfg.accent].hex);
  const prefersDark = () => { try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; } };
  const isDark = (cfg) => (cfg.mode === 'dark' || (cfg.mode === 'system' && prefersDark()));

  /** The complete token set for a configuration. Returns { vars, dark, checks, notes }. */
  function compute(cfgIn) {
    const cfg = T.sanitize(cfgIn, false), dark = isDark(cfg), notes = [], A0 = accentHex(cfg), ap = toHsl(A0), h = ap[0];
    const sat = 0.12 + 0.12 * Math.min(1, ap[1]);                       // how much accent hue the greys carry
    const bgL = dark ? { light: 14, balanced: 10.5, deeper: 7 }[cfg.bg] : { light: 96.5, balanced: 93, deeper: 89 }[cfg.bg];
    const V = {};
    let bg, surface, surf2, line, lineStrong, text, muted;
    if (!dark) {
      bg = hsl(h, sat + 0.04, bgL);
      surface = cfg.surface === 'tinted' ? hsl(h, sat + 0.1, Math.min(98.5, bgL + 4.5)) : '#ffffff';
      surf2 = hsl(h, sat + 0.06, lum(surface) > 0.97 ? 97 : toHsl(surface)[2] - 2.5);
      line = hsl(h, sat + 0.04, bgL - 6.5); lineStrong = hsl(h, sat + 0.02, bgL - 14);
      text = hsl(h, 0.3, 14); muted = readable(hsl(h, 0.16, 38), [bg, surface, surf2], 5, false);
    } else {
      bg = hsl(h, sat + 0.1, bgL);
      surface = hsl(h, sat + (cfg.surface === 'tinted' ? 0.16 : 0.1), bgL + (cfg.surface === 'tinted' ? 6.5 : 5));
      surf2 = hsl(h, sat + 0.1, bgL + 9.5);
      line = hsl(h, sat + 0.06, bgL + 12); lineStrong = hsl(h, sat + 0.06, bgL + 20);
      text = hsl(h, 0.18, 92); muted = readable(hsl(h, 0.14, 66), [bg, surface, surf2], 5, true);
    }
    // accent: kept as chosen when it already reads on the card colour, otherwise nudged and the change is reported
    let accent = readable(dark ? (ap[2] < 52 ? hsl(h, ap[1], 56) : A0) : A0, [surface], 4.5, dark);
    if (cfg.accent === 'custom' && !dark && accent.toLowerCase() !== A0.toLowerCase()) notes.push('The accent was darkened slightly to ' + accent + ' so links and buttons stay readable on cards.');
    if (cfg.accent === 'custom' && dark && accent.toLowerCase() !== A0.toLowerCase()) notes.push('In dark mode the accent is lightened to ' + accent + ' so it stays readable.');
    if (dark) { for (let i = 0; i < 40 && ratio(inkOn(accent), accent) < 4.5; i++) { const q = toHsl(accent); accent = hsl(q[0], q[1], q[2] + 1); } }
    const accentInk = inkOn(accent);
    const accentSoft = mix(accent, surface, dark ? 0.2 : 0.12);
    const cyan = hsl(h, Math.min(1, ap[1] + 0.05), clamp(toHsl(accent)[2] + (dark ? 6 : 9), 30, 70));
    const sh = hsl(h, 0.4, 16), shRgb = toRgb(sh).join(',');
    Object.assign(V, { '--bg': bg, '--surface': surface, '--surface-2': surf2, '--line': line, '--line-strong': lineStrong, '--text': text, '--muted': muted,
      '--accent': accent, '--accent-ink': accentInk, '--accent-soft': accentSoft, '--cyan': cyan, '--st-new': accent, '--st-ready': cyan });
    // status colours: fixed meaning in either mode; each is nudged just enough to read on the card colour
    const sc = (c) => readable(c, [surface], 4.5, dark);
    const okC = sc(dark ? '#4cc38a' : '#1b8a52'), warnC = sc(dark ? '#f0b24a' : '#a2660a'), critC = sc(dark ? '#ff6b78' : '#c42b3a');
    Object.assign(V, { '--ok': okC, '--warn': warnC, '--crit': critC, '--st-prod': warnC, '--st-done': okC, '--st-cancel': critC, '--st-disp': sc(dark ? '#a9acec' : '#6b6fa8') }, dark
      ? { '--kic-amber-bg': '#3a2c12', '--kic-amber': '#f0b24a', '--kic-green-bg': '#12352a', '--kic-green': '#4cc38a', '--kic-red-bg': '#3b1a1f', '--kic-red': '#ff6b78', '--kic-violet-bg': '#232547', '--kic-violet': '#a9acec' }
      : { '--kic-amber-bg': '#fdf1dc', '--kic-amber': '#b0710d', '--kic-green-bg': '#e3f5ec', '--kic-green': '#1b8a52', '--kic-red-bg': '#fde8ea', '--kic-red': '#c42b3a', '--kic-violet-bg': '#ecebf7', '--kic-violet': '#5d62a6' });
    const kicBg = mix(accent, surface, dark ? 0.2 : 0.11); V['--kic-bg'] = kicBg; V['--kic-ink'] = readable(accent, [kicBg], 4.5, dark);
    // deep panels (save bars, toasts)
    Object.assign(V, { '--navy': hsl(h, 0.38, dark ? 8 : 15), '--navy-2': hsl(h, 0.34, dark ? 15 : 23), '--navy-ink': hsl(h, 0.3, 88), '--navy-mute': hsl(h, 0.2, 68), '--navy-line': hsl(h, 0.3, dark ? 20 : 27) });
    // sidebar
    let sb;
    if (cfg.sidebar === 'deep') {
      const b = hsl(h, 0.42, dark ? 9 : 15), ink = hsl(h, 0.25, 92), onInk0 = hsl(h, 0.6, 90), on = tint(dark ? accent : cyan, b, 0.28, onInk0, 4.5);
      sb = { bg: b, ink, mute: readable(hsl(h, 0.16, 72), [b], 4.5, true), line: hsl(h, 0.3, dark ? 17 : 24), hover: hsl(h, 0.38, dark ? 14 : 21), on, onInk: readable(onInk0, [on], 4.5, true) };
    } else {
      const b = cfg.sidebar === 'tinted' ? hsl(h, sat + 0.12, dark ? bgL + 4 : Math.min(96, bgL + 1.5)) : surface;
      const onInk0 = dark ? hsl(h, 0.6, 86) : hsl(h, ap[1], 22), on = tint(accent, b, dark ? 0.3 : 0.15, onInk0, 4.5);
      sb = { bg: b, ink: dark ? hsl(h, 0.2, 88) : hsl(h, 0.22, 22), mute: readable(hsl(h, 0.14, dark ? 66 : 43), [b], 4.5, dark), line: dark ? line : (cfg.sidebar === 'tinted' ? hsl(h, sat + 0.04, toHsl(b)[2] - 6) : line),
        hover: mix(accent, b, dark ? 0.16 : 0.07), on, onInk: readable(onInk0, [on], 4.5, dark) };
    }
    Object.assign(V, { '--sb-bg': sb.bg, '--sb-ink': sb.ink, '--sb-mute': sb.mute, '--sb-line': sb.line, '--sb-hover': sb.hover, '--sb-on': sb.on, '--sb-on-ink': sb.onInk });
    // card depth
    const hi = dark ? '' : 'inset 0 1px 0 rgba(255,255,255,.95), ';
    const sd = dark ? { soft: ['0 1px 2px rgba(0,0,0,.45), 0 8px 20px -10px rgba(0,0,0,.55)', '0 2px 4px rgba(0,0,0,.5), 0 14px 28px -10px rgba(0,0,0,.6)'], elevated: ['0 2px 4px rgba(0,0,0,.5), 0 14px 30px -10px rgba(0,0,0,.7)', '0 3px 6px rgba(0,0,0,.55), 0 20px 40px -12px rgba(0,0,0,.75)'] }
      : { soft: [hi + '0 1px 2px rgba(' + shRgb + ',.05), 0 8px 22px -10px rgba(' + shRgb + ',.16)', hi + '0 2px 4px rgba(' + shRgb + ',.06), 0 12px 26px -10px rgba(' + shRgb + ',.22)'], elevated: [hi + '0 2px 5px rgba(' + shRgb + ',.09), 0 16px 34px -12px rgba(' + shRgb + ',.32)', hi + '0 3px 8px rgba(' + shRgb + ',.11), 0 22px 42px -14px rgba(' + shRgb + ',.4)'] };
    V['--shadow'] = cfg.depth === 'flat' ? 'none' : sd[cfg.depth][0]; V['--shadow-hover'] = cfg.depth === 'flat' ? 'none' : sd[cfg.depth][1];
    V['--shadow-bar'] = cfg.depth === 'flat' ? '0 0 0 1px ' + lineStrong : (dark ? '0 -2px 18px -6px rgba(0,0,0,.5), 0 10px 26px -10px rgba(0,0,0,.6)' : hi + '0 -2px 18px -6px rgba(' + shRgb + ',.16), 0 10px 26px -10px rgba(' + shRgb + ',.28)');
    V['--shadow-pop'] = dark ? '0 14px 34px -8px rgba(0,0,0,.7)' : '0 12px 30px -8px rgba(' + shRgb + ',.34)';
    V['--card-bd'] = cfg.depth === 'flat' ? lineStrong : line;
    // shape, text, spacing
    const f = FONTS[cfg.font], w = WEIGHTS[cfg.weight], d = DENS[cfg.density], c = CTL[cfg.controls];
    Object.assign(V, { '--rk': String(cfg.radius / 12), '--fs-k': String(SIZE_K[cfg.size]), '--f-display': f.stack, '--f-body': f.stack, '--f-mono': f.stack,
      '--w-body': String(w[0]), '--w-label': String(w[1]), '--w-head': String(w[2]), '--w-btn': String(w[3]), '--w-th': String(w[4]),
      '--pg-pad': d[0], '--card-pad': d[1], '--ph-pad': d[2], '--gap-g': d[3], '--row-k': String(ROWS[cfg.rows]), '--btn-h': c[0], '--btn-sm-h': c[1], '--in-h': c[2] });
    const thBg = cfg.header === 'strong' ? tint(accent, surface, dark ? 0.2 : 0.17, text, 7) : surface;
    const thInk = cfg.header === 'strong' ? readable(text, [thBg], 7, dark) : muted;
    Object.assign(V, { '--th-bg': thBg, '--th-ink': thInk, '--th-bd': cfg.header === 'strong' ? accent : lineStrong });
    // contrast report (every pair here is already adjusted to pass; the report shows the actual numbers)
    const chk = (label, fg, bgc, min) => { const r = ratio(fg, bgc); return { label, fg, bg: bgc, ratio: Math.round(r * 10) / 10, min, ok: r >= min }; };
    const checks = [chk('Body text on cards', text, surface, 4.5), chk('Secondary text on the page', muted, bg, 4.5), chk('Button text on the accent', accentInk, accent, 4.5), chk('Links and accent on cards', accent, surface, 4.5),
      chk('Sidebar text', sb.ink, sb.bg, 4.5), chk('Active menu item', sb.onInk, sb.on, 4.5), chk('Table header text', thInk, thBg, 4.5),
      chk('Success status on cards', V['--ok'], surface, 4.5), chk('Warning status on cards', V['--warn'], surface, 4.5), chk('Critical status on cards', V['--crit'], surface, 4.5)];
    return { vars: V, dark, checks, notes, accent, sbDeep: cfg.sidebar === 'deep', cfg };
  }

  /* ----- applying ----- */
  const loaded = {};
  function loadFont(key) {
    const f = FONTS[key]; if (!f || !f.g || loaded[key] || typeof document === 'undefined') return;
    loaded[key] = true; const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=' + f.g + '&display=swap'; document.head.appendChild(l);
  }
  /** Puts the tokens on an element: the whole page (default) or a preview box. */
  function paint(el, res, cfg) {
    Object.keys(res.vars).forEach((k) => el.style.setProperty(k, res.vars[k]));
    el.style.colorScheme = res.dark ? 'dark' : 'light'; el.setAttribute('data-theme', res.dark ? 'dark' : 'light'); el.setAttribute('data-sbs', res.sbDeep ? 'deep' : 'std'); loadFont(cfg.font);
  }

  const KEY = 'vgs.ui.look.cache.v1';
  const st = { company: null, allow: true, preview: null };
  const rd = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const wr = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* the browser may refuse storage; the theme still applies for this visit */ } };

  /** Company default (or the built-in one) with this person's own choices on top, when the administrator allows them. */
  function effective() {
    const cfg = T.sanitize(st.company || {}, false);
    if (st.allow) {
      let u = null; try { u = UI.get(); } catch (e) { u = null; }
      if (u) {
        Object.assign(cfg, T.sanitize(u.look || {}, true));
        if (u.theme && u.theme !== 'default' && T.OPT.mode.indexOf(u.theme) >= 0) cfg.mode = u.theme;
        if (u.density === 'compact') { cfg.density = 'compact'; cfg.rows = 'compact'; }
        else if (u.density === 'comfortable' && !(u.look && u.look.density)) { cfg.density = 'comfortable'; }
      }
    }
    return cfg;
  }
  const api = {
    OPT: T.OPT, DEF: T.DEF, ACCENTS, FONTS, compute, paint, ratio, accentHex,
    setCompany(t) { st.company = (t && t.company) ? T.sanitize(t.company, false) : null; st.allow = !(t && t.allow_personal === false); },
    company() { return st.company ? Object.assign({}, st.company) : T.sanitize({}, false); },
    allowPersonal() { return st.allow; },
    effective,
    /** Applies the effective theme to the page, unless a preview is running. */
    apply() {
      if (typeof document === 'undefined') return; const cfg = st.preview || effective();
      paint(document.documentElement, compute(cfg), cfg);
      if (!st.preview) wr(KEY, JSON.stringify(cfg));
    },
    /** Shows a draft on the whole app without saving it. */
    preview(cfg) { st.preview = T.sanitize(cfg, false); api.apply(); },
    endPreview() { st.preview = null; api.apply(); },
    previewing() { return !!st.preview; },
    /** Before sign-in there is no user or company record: use what this browser last applied, so a refresh never flashes the default look. */
    early() { let c = null; try { c = JSON.parse(rd(KEY) || 'null'); } catch (e) { c = null; } if (c) { const cfg = T.sanitize(c, false); paint(document.documentElement, compute(cfg), cfg); } },
    /** The tokens depend on the OS setting only while the mode is "match my device". */
    watchSystem() { try { const mq = window.matchMedia('(prefers-color-scheme: dark)'); const f = () => { if (effective().mode === 'system' || (st.preview && st.preview.mode === 'system')) api.apply(); }; if (mq.addEventListener) mq.addEventListener('change', f); } catch (e) { /* older browsers: the theme follows the device at the next load */ } }
  };
  return api;
})();
THEME.watchSystem();
THEME.early();
