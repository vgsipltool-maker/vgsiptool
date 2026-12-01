'use strict';
/* ---------- tiny DOM and formatting helpers ---------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n, dp) => uiNumber(Number(n) || 0, dp === undefined ? 2 : dp);
const rupee = (n) => '₹' + inr(n, 2);
const cbm3 = (n) => (Number(n) || 0).toFixed(3);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? uiDate(m[1], m[2], m[3]) : '—'; };
const fmtTs = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s || ''); return m ? uiDate(m[1], m[2], m[3]) + ', ' + m[4] + ':' + m[5] : '—'; };
const uid = () => 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
const num = (v) => { const s = String(v == null ? '' : v).trim(); return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN; };   // same strictness as the server: no 1e3, no negatives, no text

const STATUS_CLASS = { 'New': 's-new', 'Sent to Production': 's-sent', 'Production Planned': 's-plan', 'In Production': 's-prod', 'Partially Ready': 's-part', 'Ready': 's-ready', 'Dispatched': 's-disp', 'Cancelled': 's-cancel' };
const pill = (s) => '<span class="pill ' + (STATUS_CLASS[s] || '') + '">' + esc(s) + '</span>';
const prioPill = (p) => '<span class="pill p-' + esc(String(p).toLowerCase()) + '">' + esc(p) + '</span>';

const ICONS = {
  sales: '<path d="M3 3v18h18M7 15l4-4 3 3 5-6"/>', chev: '<path d="M6 9l6 6 6-6"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>', x: '<path d="M18 6L6 18M6 6l12 12"/>', edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  dup: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>', trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  back: '<path d="M19 12H5M12 19l-7-7 7-7"/>', print: '<path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z"/>',
  send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>', clip: '<path d="M21.4 11l-9.2 9.2a5 5 0 0 1-7-7l9.2-9.2a3.3 3.3 0 0 1 4.7 4.7l-9.2 9.2a1.7 1.7 0 0 1-2.4-2.4l8.5-8.5"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>', pack: '<path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/>', save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8"/>'
};
const icon = (n) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[n] || '') + '</svg>';

/* ---------- toast / modal ---------- */
function toast(msg, kind) {
  let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.className = 'toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
  const t = document.createElement('div'); t.className = 'toast' + (kind === 'err' ? ' err' : ''); t.textContent = msg; box.appendChild(t);
  setTimeout(() => t.remove(), kind === 'err' ? 8000 : 3800);
}
function openModal(html, opts) {
  opts = opts || {};
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = '<div class="dialog' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
  document.body.appendChild(ov);
  const api = { el: ov, close: () => { ov.remove(); document.removeEventListener('keydown', onKey); if (opts.onClose) opts.onClose(); } };
  function onKey(e) { if (e.key === 'Escape' && !opts.locked) api.close(); }
  document.addEventListener('keydown', onKey);
  if (!opts.locked) ov.addEventListener('mousedown', (e) => { if (e.target === ov) api.close(); });
  $$('[data-close]', ov).forEach((b) => b.addEventListener('click', api.close));
  const first = $('input:not([readonly]):not([type=hidden]),select,textarea', ov); if (first) first.focus();
  if (opts.onMount) opts.onMount(api);
  return api;
}
function confirmDialog(title, message, okLabel, danger) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal('<div class="dialog-h"><h2>' + esc(title) + '</h2></div><div class="dialog-b">' + message + '</div><div class="dialog-f"><button class="btn" data-close>Not now</button><button class="btn ' + (danger ? 'danger solid' : 'primary') + '" id="cd-ok">' + esc(okLabel || 'Confirm') + '</button></div>',
      { onClose: () => { if (!done) resolve(false); } });
    $('#cd-ok', m.el).addEventListener('click', () => { done = true; m.close(); resolve(true); });
  });
}
/** Asks for a short reason (revisions, cancellations, saved-specification changes). Resolves with the text, or null. */
function askReason(title, message, okLabel, danger) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal('<div class="dialog-h"><h2>' + esc(title) + '</h2></div><div class="dialog-b stack">' + (message || '') + '<div class="f"><label for="rs-t">Reason <span class="req">*</span></label><textarea id="rs-t" rows="3" maxlength="500" placeholder="At least 3 characters"></textarea><div class="err" id="rs-e"></div></div></div><div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn ' + (danger ? 'danger solid' : 'primary') + '" id="rs-ok">' + esc(okLabel || 'Save') + '</button></div>',
      { onClose: () => { if (!done) resolve(null); } });
    $('#rs-ok', m.el).addEventListener('click', () => {
      const v = $('#rs-t', m.el).value.trim();
      if (v.length < 3) { $('#rs-e', m.el).textContent = 'Enter a reason of at least 3 characters.'; return; }
      done = true; m.close(); resolve(v);
    });
  });
}

/* ---------- path helpers ---------- */
function pathKeys(p) { return p.replace(/\[(\d+)\]/g, '.$1').split('.'); }
function getPath(o, p) { return pathKeys(p).reduce((a, k) => (a == null ? a : a[k]), o); }

/* ---------- searchable, sortable, paged table ---------- */
/** cols: [{key,label,get?(row),html?(row),num?,sort?}] . Returns {el-html, bind(root)} so pages can redraw only the table. */
function tableHtml(cols, rows, o) {
  o = o || {};
  const st = o.state || {};
  let list = rows.slice();
  if (st.sort) {
    const c = cols.find((x) => x.key === st.sort), dir = st.dir === 'desc' ? -1 : 1;
    if (c) list.sort((a, b) => { const x = c.sortVal ? c.sortVal(a) : (c.get ? c.get(a) : a[c.key]), y = c.sortVal ? c.sortVal(b) : (c.get ? c.get(b) : b[c.key]); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
  }
  const per = st.per || o.pageSize || 25, pages = Math.max(1, Math.ceil(list.length / per)); st.page = Math.min(Math.max(1, st.page || 1), pages);
  const view = list.slice((st.page - 1) * per, st.page * per);
  const head = cols.map((c) => '<th class="' + (c.num ? 'num ' : '') + (c.cls && /(^| )ctr( |$)/.test(c.cls) ? 'ctr ' : '') + (c.nosort ? '' : 'sortable') + '" ' + (c.nosort ? '' : 'data-sort="' + esc(c.key) + '"') + '>' + esc(c.label) + (st.sort === c.key ? (st.dir === 'desc' ? ' ▾' : ' ▴') : '') + '</th>').join('');
  const body = view.map((r) => '<tr' + (o.rowAttr ? ' ' + o.rowAttr(r) : '') + '>' + cols.map((c) => '<td class="' + (c.num ? 'num ' : '') + (c.cls || '') + '"' + (o.labels && c.label ? ' data-label="' + esc(c.label) + '"' : '') + '>' + (c.html ? c.html(r) : esc(c.get ? c.get(r) : r[c.key])) + '</td>').join('') + '</tr>').join('');
  if (o.compact) { /* compact footer: "Showing a–b of z <noun>", rows per page, previous / current page / next */
    const n = list.length, noun = o.noun || 'record', opts = o.perOptions || [10, 25, 50, 100];
    return { total: n, html: '<div class="tbl-wrap"><table class="t"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div><div class="pager pg-compact"><span class="pg-info">Showing ' + (n ? (st.page - 1) * per + 1 : 0) + '–' + Math.min(st.page * per, n) + ' of ' + n + ' ' + noun + (n === 1 ? '' : 's') + '</span><span class="grow"></span><label class="pg-per">Rows per page <select data-per>' + opts.map((x) => '<option' + (x === per ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label><span class="pg-nav"><button type="button" class="pg-btn" data-pg="-1" aria-label="Previous page" title="Previous page"' + (st.page <= 1 ? ' disabled' : '') + '>' + icon('chev') + '</button><span class="pg-cur" aria-current="page" title="Page ' + st.page + ' of ' + pages + '">' + st.page + '</span><button type="button" class="pg-btn nx" data-pg="1" aria-label="Next page" title="Next page"' + (st.page >= pages ? ' disabled' : '') + '>' + icon('chev') + '</button></span></div>' };
  }
  return { total: list.length, html: '<div class="tbl-wrap"><table class="t"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
    (list.length > 10 || list.length > per ? '<div class="pager"><span>Showing ' + ((st.page - 1) * per + 1) + '–' + Math.min(st.page * per, list.length) + ' of ' + list.length + '</span><span class="grow"></span><label class="pg-per">Rows per page <select data-per>' + [10, 20, 25, 50, 100].filter((n, k, a) => n === per || a.indexOf(n) === k).sort((a, b) => a - b).map((n) => '<option' + (n === per ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label><button class="btn sm" data-pg="-1" ' + (st.page <= 1 ? 'disabled' : '') + '>Previous</button><button class="btn sm" data-pg="1" ' + (st.page >= pages ? 'disabled' : '') + '>Next</button></div>' : '<div class="pager"><span>' + list.length + ' record' + (list.length === 1 ? '' : 's') + '</span></div>') };
}
/** Wires sort headers and the pager inside `root`; `redraw` is called after the state changes. */
function bindTable(root, st, redraw) {
  $$('[data-sort]', root).forEach((th) => th.addEventListener('click', () => { const k = th.dataset.sort; st.dir = st.sort === k && st.dir !== 'desc' ? 'desc' : 'asc'; st.sort = k; redraw(); }));
  $$('[data-pg]', root).forEach((b) => b.addEventListener('click', () => { st.page = (st.page || 1) + Number(b.dataset.pg); redraw(); }));
  $$('[data-per]', root).forEach((sel) => sel.addEventListener('change', () => { st.per = Number(sel.value); st.page = 1; redraw(); }));
}

/* ---------- Columns control (shared by the register screens): a button + checklist menu. `hidden` is {key: 1}; keeps at least one column visible. ---------- */
function colsCtl(host, cols, hidden, onChange) {
  host.className = 'dc-xw cc-w';
  const visible = () => cols.filter((c) => !hidden[c.key]).length;
  host.innerHTML = '<button class="btn cc-b" type="button" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/></svg> Columns</button><div class="dc-menu cc-menu" role="group" aria-label="Show or hide columns" hidden>' +
    cols.map((c) => '<label class="cc-i"><input type="checkbox" data-cc="' + esc(c.key) + '"' + (hidden[c.key] ? '' : ' checked') + '> <span>' + esc(c.label) + '</span></label>').join('') + '<button class="dc-mi cc-all" type="button">Show all columns</button></div>';
  const btn = host.querySelector('.cc-b'), menu = host.querySelector('.cc-menu');
  btn.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
  const off = (e) => { if (!document.body.contains(host)) { document.removeEventListener('click', off); return; } if (!host.contains(e.target)) { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); } };
  document.addEventListener('click', off);
  host.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); } });
  host.querySelectorAll('[data-cc]').forEach((cb) => cb.onchange = () => {
    if (!cb.checked && visible() <= 1) { cb.checked = true; return; }
    if (cb.checked) delete hidden[cb.dataset.cc]; else hidden[cb.dataset.cc] = 1; onChange();
  });
  host.querySelector('.cc-all').onclick = () => { Object.keys(hidden).forEach((k) => delete hidden[k]); host.querySelectorAll('[data-cc]').forEach((cb) => { cb.checked = true; }); onChange(); };
}

const pageHead = (title, sub, actions) => '<div class="page-head"><div><h1>' + esc(title) + '</h1>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + '</div>' + (actions ? '<div class="actions">' + actions + '</div>' : '') + '</div>';
const cbm4 = (n) => (Number(n) || 0).toFixed(4);

const kb = (n) => (Number(n) < 1024 ? Number(n) + ' B' : Math.round(Number(n) / 1024) + ' KB');
