'use strict';
/* ---------- Settings > Appearance & Theme ----------
   Administrators edit the company-wide default (saved on the server with the other company settings).
   Everyone else may keep personal display choices in this browser, if the administrator allows it.
   The preview on this screen uses the real components and the same token engine as the app, so it cannot drift from the result. */
if (!ICONS.palette) ICONS.palette = '<circle cx="13.5" cy="6.5" r="1.2"/><circle cx="17.5" cy="10.5" r="1.2"/><circle cx="8.5" cy="7.5" r="1.2"/><circle cx="6.5" cy="12.5" r="1.2"/><path d="M12 2a10 10 0 0 0 0 20c1.1 0 1.8-.9 1.8-1.8 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a5 5 0 0 0 5-5C22 6 17.5 2 12 2z"/>';
if (!ICONS.text) ICONS.text = '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>';
if (!ICONS.layers) ICONS.layers = '<path d="M12 2l10 5-10 5L2 7z"/><path d="M2 12l10 5 10-5M2 17l10 5 10-5"/>';
if (!ICONS.undo) ICONS.undo = '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>';
const AP_LBL = {
  mode: [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match my device']], bg: [['light', 'Light'], ['balanced', 'Balanced'], ['deeper', 'Deeper']],
  surface: [['white', 'White'], ['tinted', 'Soft tint']], sidebar: [['surface', 'Same as cards'], ['tinted', 'Tinted'], ['deep', 'Deep accent']],
  size: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], weight: [['regular', 'Regular'], ['medium', 'Medium'], ['semibold', 'Semi-bold']],
  depth: [['flat', 'Flat'], ['soft', 'Soft 3D'], ['elevated', 'Elevated']], density: [['compact', 'Compact'], ['comfortable', 'Comfortable'], ['spacious', 'Spacious']],
  rows: [['compact', 'Compact'], ['normal', 'Normal'], ['relaxed', 'Relaxed']], header: [['soft', 'Soft'], ['strong', 'Strong']], controls: [['compact', 'Compact'], ['default', 'Default'], ['large', 'Large']]
};
const apSame = (a, b) => JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]])) === JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]]));

async function setAppearance(body) {
  const adm = isAdmin(), allowP = THEME.allowPersonal();
  let scope = adm ? 'company' : 'mine', draft = null, saved = null, allowDraft = allowP, allowSaved = allowP;
  const load = () => { saved = scope === 'company' ? THEME.company() : THEME.effective(); draft = Object.assign({}, saved); allowDraft = allowSaved = THEME.allowPersonal(); };
  load();
  const locked = () => scope === 'mine' && !THEME.allowPersonal();
  const seg = (k, label, hint) => '<div class="ap-f"><div class="lbl" id="apl-' + k + '">' + esc(label) + '</div>' + (hint ? '<div class="muted small ap-h">' + esc(hint) + '</div>' : '') + '<div class="set-opts" role="radiogroup" aria-labelledby="apl-' + k + '">' +
    AP_LBL[k].map((o) => '<label><input type="radio" name="ap-' + k + '" data-k="' + k + '" value="' + o[0] + '"' + (draft[k] === o[0] ? ' checked' : '') + '> ' + esc(o[1]) + '</label>').join('') + '</div></div>';
  const swatches = () => '<div class="ap-f"><div class="lbl" id="apl-accent">Primary accent colour</div><div class="ap-sws" role="radiogroup" aria-labelledby="apl-accent">' +
    Object.keys(THEME.ACCENTS).map((k) => '<label class="ap-sw"><input type="radio" name="ap-accent" data-k="accent" value="' + k + '"' + (draft.accent === k ? ' checked' : '') + '><i style="--c:' + THEME.ACCENTS[k].hex + '"></i><span>' + esc(THEME.ACCENTS[k].label) + '</span></label>').join('') +
    '<label class="ap-sw"><input type="radio" name="ap-accent" data-k="accent" value="custom"' + (draft.accent === 'custom' ? ' checked' : '') + '><i id="ap-cust-sw" style="--c:' + esc(draft.custom) + '"></i><span>Custom</span></label></div>' +
    '<div class="ap-cust" id="ap-cust"' + (draft.accent === 'custom' ? '' : ' hidden') + '><label for="ap-hex">HEX colour</label><input type="color" id="ap-picker" value="' + esc(draft.custom) + '" aria-label="Pick a colour"><input id="ap-hex" value="' + esc(draft.custom) + '" maxlength="7" placeholder="#0a8590" aria-describedby="ap-hex-msg" style="max-width:120px"><span class="small" id="ap-hex-msg" role="status"></span></div></div>';
  const controls = () => '<div class="panel"><div class="ph"><h3>' + icon('palette') + 'Theme</h3></div><div class="pb ap-stack">' + swatches() + seg('bg', 'Background intensity', 'How deep the page behind the cards is.') + seg('mode', 'Light / dark mode') +
      seg('surface', 'Card and surface colour') + seg('sidebar', 'Sidebar colour') + '</div></div>' +
    '<div class="panel"><div class="ph"><h3>' + icon('text') + 'Typography</h3></div><div class="pb ap-stack"><div class="ap-f"><label class="lbl" for="ap-font">Font family</label><select id="ap-font" data-k="font" style="max-width:260px">' +
      Object.keys(THEME.FONTS).map((k) => '<option value="' + k + '"' + (draft.font === k ? ' selected' : '') + '>' + esc(THEME.FONTS[k].label) + '</option>').join('') + '</select></div>' +
      seg('size', 'Font size', 'Scales headings, tables, forms, buttons and menus together.') + seg('weight', 'Text weight') + '</div></div>' +
    '<div class="panel"><div class="ph"><h3>' + icon('layers') + 'Cards & layout</h3></div><div class="pb ap-stack">' + seg('depth', 'Card depth') +
      '<div class="ap-f"><label class="lbl" for="ap-radius">Corner radius <output id="ap-radius-o" for="ap-radius">' + draft.radius + ' px</output></label><input type="range" id="ap-radius" min="0" max="20" step="1" value="' + draft.radius + '" style="max-width:300px;height:auto"></div>' +
      seg('density', 'Layout density', 'Page margins, card padding and gaps.') + seg('rows', 'Table row density') + seg('header', 'Table header contrast') + seg('controls', 'Button and input size') + '</div></div>';

  const prevHtml = () => '<div class="ap-prev" id="ap-prev" role="img" aria-label="Live preview of the screens with the chosen look"><div class="ap-sb"><div class="ap-brand"><b>VGS</b> FLOW</div><a class="on">Sales Dashboard</a><a>Customer List</a><a>New Sales Entry</a><a>Raw Material</a></div>' +
    '<div class="ap-main"><div class="ap-top"><span class="muted small">Sales › Dashboard</span><span class="ap-av">TA</span></div><div class="ap-page"><h2>Sales Dashboard</h2><p class="muted small" style="margin:2px 0 10px">Orders, pipeline and what needs attention today.</p>' +
    '<div class="ap-kpis">' + kpiCard({ icon: 'file', label: 'Orders', value: '128', tone: 'sd-t-teal' }) + kpiCard({ icon: 'layers', label: 'In plan', value: '34', tone: 'sd-t-amber' }) + kpiCard({ icon: 'check', label: 'Dispatched', value: '71', tone: 'sd-t-green' }) + '</div>' +
    '<div class="panel"><div class="ph"><h3>Recent orders</h3></div><div class="pb tight"><table class="t"><thead><tr><th>Order</th><th class="num">Value</th><th>Status</th></tr></thead><tbody>' +
    '<tr><td class="mono">VGS-SO-2026-0001</td><td class="num">₹ 1,80,000</td><td><span class="pill ok">Ready</span></td></tr>' +
    '<tr><td class="mono">VGS-SO-2026-0002</td><td class="num">₹ 96,500</td><td><span class="pill warn">Planned</span></td></tr>' +
    '<tr><td class="mono">VGS-SO-2026-0003</td><td class="num">₹ 42,000</td><td><span class="pill crit">On hold</span></td></tr></tbody></table></div></div>' +
    '<div class="ap-form"><div class="f"><label>Customer PO / Reference</label><input value="PO-8801" aria-label="Sample input" tabindex="-1"></div><div class="ap-btns"><button type="button" class="btn primary" tabindex="-1">' + icon('save') + 'Save</button><button type="button" class="btn" tabindex="-1">Cancel</button><a href="#settings/appearance" tabindex="-1">A link</a></div></div></div></div></div>';

  const draw = () => {
    const lock = locked();
    body.innerHTML = '<div class="ap-top-note"></div>' +
      (adm ? '<div class="panel"><div class="pb ap-scope"><div class="lbl" id="apl-scope">You are editing</div><div class="set-opts" role="radiogroup" aria-labelledby="apl-scope"><label><input type="radio" name="ap-scope" value="company"' + (scope === 'company' ? ' checked' : '') + '> Company default (everyone)</label><label><input type="radio" name="ap-scope" value="mine"' + (scope === 'mine' ? ' checked' : '') + '> My own display only</label></div></div></div>' : '') +
      (lock ? '<div class="banner warn" role="status">Your administrator has switched off personal display preferences, so every screen uses the company look shown on the right.</div>' : '') +
      '<div class="ap-wrap"><div class="ap-controls' + (lock ? ' ap-locked' : '') + '">' + (lock ? '' : controls()) + (scope === 'company' && adm ? '<div class="panel"><div class="pb"><label class="chk"><input type="checkbox" id="ap-allow"' + (allowDraft ? ' checked' : '') + '> Let employees choose their own display preferences (kept in their own browser; this default stays the starting point)</label></div></div>' : '') + '</div>' +
      '<aside class="ap-side"><div class="panel"><div class="ph"><h3>Live preview</h3><span class="muted small" id="ap-dirty"></span></div><div class="pb">' + prevHtml() + '</div></div>' +
      '<div class="panel"><div class="ph"><h3>Readable contrast</h3><span class="muted small">Colours are adjusted automatically to stay readable</span></div><div class="pb"><ul class="ap-chk" id="ap-chk"></ul><div id="ap-notes" class="muted small" role="status"></div></div></div></aside></div>' +
      (lock ? '' : '<div class="ap-actions"><button class="btn" id="ap-try">' + icon('eye') + 'Preview on the whole app</button><button class="btn" id="ap-reset">' + icon('undo') + 'Reset to default</button><span class="grow"></span><button class="btn primary" id="ap-save">' + icon('save') + (scope === 'company' ? 'Save as company default' : 'Save my display') + '</button></div>' +
        '<p class="muted small" style="margin:8px 0 0">' + (scope === 'company' ? 'Saved on the server with the other company settings and applied to every user at their next load.' : (THEME.allowPersonal() ? 'Saved in this browser for your sign-in only. It does not follow you to another browser or device.' : '')) + '</p>');
    refresh(); wire();
  };
  const refresh = () => {
    const res = THEME.compute(draft), pv = $('#ap-prev', body); if (pv) THEME.paint(pv, res, draft);
    const ck = $('#ap-chk', body); if (ck) ck.innerHTML = res.checks.map((c) => '<li><span class="ap-aa" style="color:' + c.fg + ';background:' + c.bg + '" aria-hidden="true">Aa</span><span class="ap-cl">' + esc(c.label) + '</span><span class="mono small">' + c.ratio.toFixed(1) + ' : 1</span><span class="small ' + (c.ok ? 'ap-ok' : 'ap-bad') + '">' + (c.ok ? '✓ Readable' : '⚠ Low contrast') + '</span></li>').join('');
    const nt = $('#ap-notes', body); if (nt) nt.textContent = res.notes.join(' ');
    const dirty = !apSame(draft, saved) || (scope === 'company' && allowDraft !== allowSaved), dl = $('#ap-dirty', body); if (dl) dl.textContent = dirty ? 'Unsaved changes' : 'Matches what is saved';
    const o = $('#ap-radius-o', body); if (o) o.textContent = draft.radius + ' px';
    const cs = $('#ap-cust-sw', body); if (cs) cs.style.setProperty('--c', draft.custom);
    const cu = $('#ap-cust', body); if (cu) cu.hidden = draft.accent !== 'custom';
    if (THEME.previewing()) THEME.preview(draft);
  };
  const wire = () => {
    $$('[data-k]', body).forEach((i) => { i.onchange = () => { draft[i.dataset.k] = i.type === 'radio' ? i.value : i.value; if (i.dataset.k === 'accent') { const h = $('#ap-hex', body); if (h) h.value = draft.custom; } refresh(); }; });
    const rg = $('#ap-radius', body); if (rg) rg.oninput = () => { draft.radius = Number(rg.value); refresh(); };
    const hex = $('#ap-hex', body), pk = $('#ap-picker', body), msg = $('#ap-hex-msg', body);
    const setHex = (v) => { const h = VGS.theme.hex(v); if (!h) { msg.textContent = 'Enter a colour like #0a8590'; msg.style.color = 'var(--crit)'; return false; } msg.textContent = ''; draft.custom = h; draft.accent = 'custom'; const rb = $('input[name=ap-accent][value=custom]', body); if (rb) rb.checked = true; if (pk) pk.value = h; refresh(); return true; };
    if (hex) hex.oninput = () => { const v = hex.value.trim(), partial = /^#?[0-9a-f]{0,6}$/i.test(v); if (VGS.theme.hex(v) && (v.length === 4 || v.length === 7 || v.length === 6 || v.length === 3)) setHex(v); else if (!partial || v.length >= 6) { msg.textContent = 'Enter a colour like #0a8590'; msg.style.color = 'var(--crit)'; } else msg.textContent = ''; };
    if (pk) pk.oninput = () => { if (hex) hex.value = pk.value; setHex(pk.value); };
    const al = $('#ap-allow', body); if (al) al.onchange = () => { allowDraft = al.checked; refresh(); };
    $$('input[name=ap-scope]', body).forEach((r) => r.onchange = () => { if (THEME.previewing()) endPv(); scope = r.value; load(); draw(); });
    const save = $('#ap-save', body), reset = $('#ap-reset', body), tr = $('#ap-try', body);
    if (tr) tr.onclick = () => startPv();
    if (save) save.onclick = async () => {
      if (hex && draft.accent === 'custom' && !setHex(hex.value)) { hex.focus(); return; }
      try {
        if (scope === 'company') {
          const r = await api('settings.themeSave', { theme: draft, allow_personal: allowDraft }); S.meta.theme = r.theme; THEME.setCompany(r.theme); toast(r.changed ? 'Company appearance saved' : 'Nothing changed');
        } else {
          const co = THEME.company(), look = {}; Object.keys(draft).forEach((k) => { if (k !== 'mode' && draft[k] !== co[k]) look[k] = draft[k]; });
          UI.set({ theme: draft.mode === co.mode ? 'default' : draft.mode, density: 'default', look }); toast('Your display preferences are saved in this browser');
        }
        endPv(); UI.apply(); load(); draw();
      } catch (e) { toast(e.message, 'err'); }
    };
    if (reset) reset.onclick = async () => {
      if (scope === 'company') {
        if (!await confirmDialog('Reset the company appearance?', 'Everyone returns to the built-in VGS look (VGS Turquoise, Balanced background, Inter, Soft 3D cards) and personal preferences are switched back on. Orders, customers and other settings are not touched.', 'Reset to default', true)) return;
        try { const r = await api('settings.themeReset', {}); S.meta.theme = r.theme; THEME.setCompany(r.theme); endPv(); UI.apply(); load(); draw(); toast('Company appearance reset to the default'); } catch (e) { toast(e.message, 'err'); }
      } else { UI.set({ theme: 'default', density: 'default', look: {} }); endPv(); UI.apply(); load(); draw(); toast('Back to the company look'); }
    };
  };
  const startPv = () => {
    THEME.preview(draft); let bar = $('#ap-pvbar'); if (!bar) { bar = document.createElement('div'); bar.id = 'ap-pvbar'; bar.className = 'ap-pvbar'; bar.setAttribute('role', 'status'); document.body.appendChild(bar); }
    bar.innerHTML = '<span>Previewing your draft on the whole app. Nothing is saved until you press Save.</span><button class="btn sm" id="ap-pv-back">Back to the saved look</button>';
    $('#ap-pv-back', bar).onclick = endPv;
    const leave = () => { if (!/^#settings\/appearance/.test(location.hash)) { endPv(); window.removeEventListener('hashchange', leave); } }; window.addEventListener('hashchange', leave);
  };
  const endPv = () => { THEME.endPreview(); const b = $('#ap-pvbar'); if (b) b.remove(); };
  draw();
}
