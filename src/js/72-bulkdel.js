'use strict';
/* ---------- Sales bulk selection and soft deletion (Customer List, Party-Wise Model Specifications) ----------
   The checkbox column, the selection bar, the confirm dialog and the Super Admin "Deleted records" restore view are shared;
   each screen supplies its own rows, labels and server actions. Nothing is ever erased: the server marks records deleted. */
if (!ICONS.trash) ICONS.trash = '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>';
const BD = {
  /** Checkbox column definition for tableHtml. `sel` is an {id: 1} map owned by the screen. */
  col: (sel, idOf, labelOf) => ({ key: 'bd_sel', label: '', nosort: true, cls: 'bd-c', html: (r) => '<input type="checkbox" class="bd-cb" data-bd="' + esc(idOf(r)) + '"' + (sel[idOf(r)] ? ' checked' : '') + ' aria-label="Select ' + esc(labelOf(r)) + '">' }),
  /** Wires the header Select All (current page only), the row boxes and the selection bar inside `body`. `redraw` repaints the table. */
  bind: (body, o) => {
    const rows = $$('.bd-cb', body), all = $('#bd-all', body);
    const page = () => rows.map((b) => b.dataset.bd);
    const sync = () => {
      const n = Object.keys(o.sel).length, bar = $('#bd-bar', body.parentNode) || $('#bd-bar');
      if (all) { all.checked = rows.length > 0 && rows.every((b) => b.checked); all.indeterminate = !all.checked && rows.some((b) => b.checked); }
      rows.forEach((b) => { const tr = b.closest('tr'); if (tr) tr.classList.toggle('bd-on', b.checked); });
      if (bar) { bar.hidden = !n; $('.bd-n', bar).textContent = n + ' ' + (n === 1 ? o.one : o.many) + ' Selected'; }
    };
    rows.forEach((b) => b.addEventListener('change', () => { if (b.checked) o.sel[b.dataset.bd] = 1; else delete o.sel[b.dataset.bd]; sync(); }));
    if (all) all.addEventListener('change', () => { page().forEach((id) => { if (all.checked) o.sel[id] = 1; else delete o.sel[id]; }); rows.forEach((b) => { b.checked = all.checked; }); sync(); });
    sync();
  },
  /** The selection bar markup: "X Customers Selected | Delete Selected | Clear Selection". */
  bar: () => '<div class="bd-bar" id="bd-bar" role="region" aria-label="Bulk actions" hidden><span class="bd-n" aria-live="polite"></span><span class="bd-sep" aria-hidden="true">|</span><button type="button" class="btn danger sm" id="bd-del">' + icon('trash') + 'Delete Selected</button><span class="bd-sep" aria-hidden="true">|</span><button type="button" class="btn sm" id="bd-clear">Clear Selection</button></div>',
  /** Header Select All checkbox goes into the first header cell after the table is drawn. */
  head: (body) => { const th = $('thead th', body); if (th && !$('#bd-all', th)) th.classList.add('bd-c'), th.innerHTML = '<input type="checkbox" id="bd-all" aria-label="Select all on this page">'; },
  /** Confirm + reason, then the server call. `items` = [{label, sub}] shown in the dialog; resolves with the server result or null. */
  async confirmDelete(o) {
    const list = '<div class="bd-list" role="list">' + o.items.map((i) => '<div class="bd-li" role="listitem"><b>' + esc(i.label) + '</b>' + (i.sub ? '<span>' + i.sub + '</span>' : '') + '</div>').join('') + '</div>';
    const reason = await askReason(o.title, '<p>You are about to delete <b>' + o.items.length + '</b> ' + (o.items.length === 1 ? o.one : o.many) + '. ' + o.note + '</p>' + list, 'Confirm Delete', true);
    if (reason == null) return null;
    return tryApi(o.action, { ids: o.ids, reason, confirm: true });
  },
  /** Super Admin only: list deleted records of one kind and restore chosen ones. */
  async deletedView(entity, onRestored) {
    const r = await tryApi('deleted.list', { entity }); if (!r) return;
    const sel = {}, nm = entity === 'specs' ? 'Specification' : 'Customer';
    const m = openModal('<div class="dialog-h"><h2>Deleted ' + (entity === 'specs' ? 'Model Specifications' : 'Customers') + '</h2></div><div class="dialog-b stack">' +
      (r.rows.length ? '<div class="tbl-wrap"><table class="t bd-dtbl"><thead><tr><th></th><th>' + (entity === 'specs' ? 'Customer' : 'Customer') + '</th>' + (entity === 'specs' ? '<th>Model</th>' : '<th>City</th>') + '<th class="num">Orders</th><th>Deleted by</th><th>Deleted on</th><th>Reason</th><th>Batch</th></tr></thead><tbody>' +
        r.rows.map((x) => '<tr><td><input type="checkbox" data-rs="' + esc(x.id) + '" aria-label="Select ' + esc(x.label) + '"></td><td>' + esc(x.label) + '</td><td>' + esc(x.detail) + '</td><td class="num">' + x.orders + '</td><td>' + esc(x.deleted_by) + '</td><td class="nowrap">' + fmtTs(x.deleted_at) + '</td><td>' + esc(x.reason) + '</td><td class="mono nowrap">' + esc(x.batch) + '</td></tr>').join('') + '</tbody></table></div>' +
        '<div class="f"><label for="bd-rr">Restore reason <span class="req">*</span></label><input id="bd-rr" maxlength="500" placeholder="Why are these being restored?"></div><div class="f"><span class="err" id="bd-re" role="alert"></span></div>'
        : '<div class="empty"><b>No deleted records</b>Nothing has been deleted.</div>') + '</div><div class="dialog-f"><button class="btn" data-close>Close</button>' + (r.rows.length ? '<span class="grow"></span><button class="btn primary" id="bd-rs">Restore Selected</button>' : '') + '</div>', { wide: true });
    $$('[data-rs]', m.el).forEach((b) => b.addEventListener('change', () => { if (b.checked) sel[b.dataset.rs] = 1; else delete sel[b.dataset.rs]; }));
    const go = $('#bd-rs', m.el); if (go) go.onclick = async () => {
      const ids = Object.keys(sel), reason = $('#bd-rr', m.el).value.trim(), er = $('#bd-re', m.el);
      if (!ids.length) { er.textContent = 'Select at least one record.'; return; }
      if (reason.length < 3) { er.textContent = 'Enter a reason of at least 3 characters.'; return; }
      go.disabled = true; const res = await tryApi(entity === 'specs' ? 'specs.restore' : 'customers.restore', { ids, reason, confirm: true }); go.disabled = false; if (!res) return;
      m.close(); toast(res.restored.length + ' ' + nm.toLowerCase() + (res.restored.length === 1 ? '' : 's') + ' restored' + (res.skipped.length ? '; ' + res.skipped.length + ' not eligible: ' + res.skipped.map((x) => x.reason).join(' ') : '') + ' (' + res.batch_ref + ')', res.skipped.length ? 'err' : undefined); if (onRestored) onRestored();
    };
  }
};
