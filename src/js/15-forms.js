'use strict';
/* ---------- form fields and server-side error display ---------- */
function fld(label, name, value, o) {
  o = o || {};
  const id = 'f-' + name.replace(/\W+/g, '-');
  const common = ' id="' + id + '" data-f="' + esc(name) + '"' + (o.ro ? ' readonly' : '') + (o.max ? ' maxlength="' + o.max + '"' : '') + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + (o.attrs ? ' ' + o.attrs : '');
  let ctl;
  if (o.type === 'select') ctl = '<select' + common + '>' + (o.blank !== false ? '<option value="">' + esc(o.blank || 'Select…') + '</option>' : '') + o.options.map((x) => '<option' + (String(x) === String(value) ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select>';
  else if (o.type === 'textarea') ctl = '<textarea' + common + ' rows="' + (o.rows || 2) + '">' + esc(value) + '</textarea>';
  else ctl = '<input' + common + ' type="' + (o.type || 'text') + '" value="' + esc(value) + '"' + (o.list ? ' list="' + o.list + '"' : '') + (o.inputmode ? ' inputmode="' + o.inputmode + '"' : '') + ' autocomplete="off">';
  return '<div class="f ' + (o.cls || '') + '" data-field="' + esc(name) + '"><label for="' + id + '">' + esc(label) + (o.req ? ' <span class="req">*</span>' : '') + '</label>' + ctl + (o.hint ? '<div class="hint">' + o.hint + '</div>' : '') + '<div class="err"></div></div>';
}
const val = (root, name) => { const el = $('[data-f="' + name + '"]', root); return el ? el.value : ''; };
function clearErrors(root) { $$('.f.bad', root).forEach((f) => { f.classList.remove('bad'); const e = $('.err', f); if (e) e.textContent = ''; }); const s = $('.errsum', root); if (s) s.remove(); }
/** Shows server (or client) validation errors next to their fields. Returns the messages that had no field. */
function showErrors(root, details, fallbackMsg) {
  clearErrors(root);
  const loose = [];
  (details || []).forEach((d) => {
    const wrap = $('[data-field="' + d.path + '"]', root);
    if (wrap) { wrap.classList.add('bad'); $('.err', wrap).textContent = d.message; } else loose.push(d.message);
  });
  const first = $('.f.bad', root); if (first) { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); const i = $('input,select,textarea', first); if (i) i.focus(); }
  return loose;
}
