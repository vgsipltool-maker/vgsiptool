'use strict';
/* ---------- Finished Goods Department, part 3: Stock Verification (blind physical count) ----------
   The storekeeper's screen never receives the system quantity: the backend keeps the snapshot and sends back only what must be counted. Nothing the storekeeper
   can open shows an ERP figure, a difference, a shortage or an excess, before or after submitting. Supervisors (Admin, Planning) see the discrepancy report.
   Stock is never changed by a verification. A supervisor can start a linked, approved adjustment from a result line. */
const FGVS = { tab: '', sel: '', filter: 'All', data: null, rp: { party: '', model: '', loc: '', from: '', to: '' }, loc: '' };
const fgvResCls = { Matched: 'fgv-ok', Shortage: 'fgv-short', Excess: 'fgv-excess', Unlisted: 'fgv-unl' };
const fgv2 = (n) => (n ? (n > 0 ? '+' : '−') + dcN2(Math.abs(n)) : '0.00');
const fgvAddDay = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** The weekly schedule as one strip: the numbers come from the server's saved verification times, never from a date typed in here. */
function fgvView(st) {
  const done = st.done_this_week || 0, req = st.required || 2, act = !!st.active;
  const label = act ? 'In Progress' : done >= req ? 'Completed' : done > 0 ? 'Partially Completed' : 'Pending';
  const next = act ? 'Finish the open count' : done >= req ? 'Next week, from ' + fmtDate(fgvAddDay(st.week_end, 1)) : st.can_start ? 'Available now' : st.next_allowed_at ? fmtTs(st.next_allowed_at) : 'Available now';
  return { done, req, label, next, overdue: st.status === 'Overdue' };
}
function fgvStrip(st) {
  const v = fgvView(st), cls = { Completed: 'ok', 'In Progress': 'warn', 'Partially Completed': 'warn', Pending: '' }[v.label];
  return '<div class="panel fgv-strip" id="fv-strip"><div class="pb"><div class="fgv-sg"><div><span class="muted small">Current week</span><b>' + esc(st.week_label) + '</b></div>' +
    '<div><span class="muted small">Verifications completed</span><b class="fgv-dots" aria-label="' + v.done + ' of ' + v.req + ' completed"><span class="' + (v.done >= 1 ? 'on' : '') + '"></span><span class="' + (v.done >= 2 ? 'on' : '') + '"></span> ' + v.done + '/' + v.req + '</b></div>' +
    '<div><span class="muted small">Status</span><b><span class="pill ' + cls + '">' + esc(v.label) + '</span>' + (v.overdue ? ' <span class="pill bad">Overdue</span>' : '') + '</b></div>' +
    '<div><span class="muted small">Next eligible verification</span><b>' + esc(v.next) + '</b></div></div>' + fgvHint(st) + '</div></div>';
}
const fgvHint = (st) => (st.status === 'Weekly Verification Completed' ? '' : '<div class="fgv-hint ' + (st.level === 'at_risk' ? 'risk' : st.level === 'due_soon' ? 'soon' : '') + '">' + esc(st.hint || '') + '</div>');
const fgvRecent = (rows) => (rows && rows.length ? '<div class="panel dd-pp"><div class="ph"><h3>Recent verification records</h3><span class="muted small">Latest five</span></div><div class="pb"><div class="tbl-wrap"><table class="t pk-t fgv-t2"><thead><tr><th>Verification ID</th><th>Date & Time</th><th>Verified By</th><th class="num">Items Counted</th><th>Status</th></tr></thead><tbody>' +
  rows.map((r) => '<tr><td class="mono small">' + esc(r.verification_id) + '</td><td>' + esc(fmtTs(r.completed_at || r.started_at)) + '</td><td>' + esc(r.completed_by || r.started_by) + '</td><td class="num">' + (r.status === 'Completed' ? pkInt(r.lines_total) : '<span class="muted">—</span>') + '</td><td><span class="pill ' + ({ Completed: 'ok', 'In Progress': 'warn', Abandoned: 'bad' }[r.status] || '') + '">' + esc(r.status) + '</span></td></tr>').join('') + '</tbody></table></div></div></div>' : '');

async function pageFgVerify(root) {
  const F = FGVS, sup = can('fgv.review'), counter = can('fgv.start'), tabs = [];
  if (counter) tabs.push(['count', 'Physical Count']); if (sup) tabs.push(['review', 'Discrepancy Report'], ['history', 'History']);
  if (!tabs.some((t) => t[0] === F.tab)) F.tab = tabs[0][0];
  root.innerHTML = pageHead('Stock Verification', 'Record the physical stock found in the store. The system compares quantities after submission.', counter ? '<button class="btn primary" id="fv-start" type="button" hidden>Start Physical Verification</button>' : '') + fgsNote() + '<div id="fv-top"></div>' +
    (tabs.length > 1 ? '<div class="seg" id="fv-tabs" role="tablist">' + tabs.map((t) => '<button role="tab" data-t="' + t[0] + '" class="' + (t[0] === F.tab ? 'on' : '') + '" aria-selected="' + (t[0] === F.tab) + '">' + t[1] + '</button>').join('') + '</div>' : '') + '<div id="fv-body"></div>';
  const body = $('#fv-body', root);
  const show = async () => { body.innerHTML = '<div class="empty">Loading…</div>'; try { if (F.tab === 'count') await fgvCount(body, show, root); else { await fgvTop(root); if (F.tab === 'review') await fgvReview(body); else await fgvHistory(body, (id) => { F.sel = id; F.tab = 'review'; F.filter = 'All'; sync(); show(); }, show); } } catch (e) { if (root.isConnected) body.innerHTML = '<div class="banner crit">' + esc(fgsErr(e)) + '</div>'; } };
  const sync = () => $$('#fv-tabs [data-t]', root).forEach((b) => { b.classList.toggle('on', b.dataset.t === F.tab); b.setAttribute('aria-selected', String(b.dataset.t === F.tab)); });
  $$('#fv-tabs [data-t]', root).forEach((b) => b.onclick = () => { F.tab = b.dataset.t; sync(); show(); });
  await show();
}
/** The schedule strip for tabs other than Physical Count (that tab loads the status itself, because it also needs the start action). */
async function fgvTop(root) { const st = await api('fgv.status', {}); if (root.isConnected) { $('#fv-top', root).innerHTML = fgvStrip(st); const b = $('#fv-start', root); if (b) b.hidden = true; } return st; }

/* ---- storekeeper: status, then the blind count sheet ---- */
async function fgvCount(box, reload, root) {
  const st = await api('fgv.status', {}), top = $('#fv-top', root), btn = $('#fv-start', root); top.innerHTML = fgvStrip(st);
  if (btn) { btn.hidden = false; btn.textContent = st.active ? 'Continue Physical Verification' : 'Start Physical Verification'; btn.disabled = !st.active && !st.can_start; }
  if (st.active) { if (btn) btn.onclick = () => { const t = $('#fv-tbl', box) || box; t.scrollIntoView({ block: 'start' }); }; await fgvSheet(box, st, reload); return; }
  box.innerHTML = '<div class="panel"><div class="pb fgv-start"><div class="fgv-hero"><h3>Physical count</h3><div class="muted">Start a verification, choose the stock location you are counting, then enter the quantity you physically find on every line. The system quantity is never shown while you count.</div></div>' +
    (st.can_start ? '' : '<div class="banner">' + esc(st.block_reason) + '</div>') + '<div id="fv-err" class="small crit-t" role="alert"></div></div></div>' + fgvRecent(st.recent);
  if (btn) btn.onclick = async () => { btn.disabled = true; try { await api('fgv.start', {}); await reload(); } catch (e) { btn.disabled = false; $('#fv-err', box).textContent = fgsErr(e); } };
}
async function fgvSheet(box, st, reload) {
  const F = FGVS, sh = await api('fgv.sheet', { verification_id: st.active.verification_id }), vid = sh.verification_id, o = sh.options; let lines = sh.lines.slice(); const dirty = {};
  const locOf = (l) => (l.location_id ? l.location_name : 'Unassigned');
  box.innerHTML = '<div class="panel"><div class="ph fgv-ph"><div><h3>Physical count</h3><div class="small muted">Count what is physically in the store and enter it against each line. Enter 0 where nothing is there. Every line must be counted. The system quantity is not shown.</div></div>' +
    '<div class="fgv-locpick"><label for="fv-loc" class="small">Stock location being counted</label><select id="fv-loc" aria-label="Stock location being counted"></select></div></div>' + (st.active.stale ? '<div class="pb"><div class="banner warn">This verification was started more than 12 hours ago. It will be closed if a new one is started. Please finish it.</div></div>' : '') +
    '<div class="pb"><div class="banner crit" id="fv-sum" hidden></div><div class="fgv-stats" id="fv-stats"></div><div class="toolbar fgv-bar"><button class="btn" id="fv-add" type="button">+ Add Unlisted Stock Item</button><button class="btn" id="fv-draft" type="button">Save Draft</button><span class="muted small" id="fv-prog"></span></div></div><div id="fv-tbl"></div>' +
    '<div class="pb fgv-submit"><button class="btn primary lg" id="fv-sub" type="button">Submit Physical Verification</button><span class="small muted">After submitting, the count is locked. Saving a draft never changes stock.</span></div></div>' + fgvRecent(st.recent);
  const val = (l) => (dirty[l.line_id] !== undefined ? dirty[l.line_id] : l.counted ? String(l.actual_pcs) : '');
  const isCounted = (l) => val(l) !== '' && /^\d{1,9}$/.test(val(l));
  const locs = () => { const m = {}; lines.forEach((l) => { m[l.location_id || '__none'] = locOf(l); }); return Object.keys(m).map((k) => [k, m[k]]).sort((a, b) => (a[1] < b[1] ? -1 : 1)); };
  const fillLocs = () => { const sel = $('#fv-loc', box); sel.innerHTML = '<option value="">Select a location…</option><option value="__all">All locations</option>' + locs().map((x) => '<option value="' + esc(x[0]) + '">' + esc(x[1]) + '</option>').join(''); if (locs().some((x) => x[0] === F.loc) || F.loc === '__all') sel.value = F.loc; else F.loc = ''; };
  const inView = () => lines.filter((l) => F.loc === '__all' || (F.loc && (l.location_id || '__none') === F.loc));
  function stats() {
    const c = lines.filter(isCounted), cl = {}; c.forEach((l) => { cl[locOf(l)] = 1; });
    const tiles = [['Items counted', c.length], ['Items remaining', lines.length - c.length], ['Locations covered', Object.keys(cl).length], ['Packed items counted', c.filter((l) => l.bucket === 'Packed').length], ['Non-packed items counted', c.filter((l) => l.bucket === 'Non-Packed').length]];
    $('#fv-stats', box).innerHTML = tiles.map((t) => '<div class="fgv-stat"><span class="muted small">' + t[0] + '</span><b>' + pkInt(t[1]) + '</b></div>').join(''); $('#fv-prog', box).textContent = c.length + ' of ' + lines.length + ' lines entered';
  }
  function draw() {
    fillLocs(); const view = inView();
    if (!F.loc) { $('#fv-tbl', box).innerHTML = '<div class="pb"><div class="dd-empty"><b>Choose the stock location you are counting.</b><div class="muted">The lines for that location appear here. Choose “All locations” to count everything in one list.</div></div></div>'; stats(); return; }
    $('#fv-tbl', box).innerHTML = '<div class="tbl-wrap fg-wrap"><table class="t fg-t fg-mt fgv-t"><thead><tr><th>Party</th><th>Model</th><th>Pad Type</th><th class="num">Length (mm)</th><th class="num">Width (mm)</th><th class="num">Height (mm)</th><th class="num">Distributor (mm)</th><th>Flute</th><th>Stock Location</th><th>Stock Status</th><th class="num">Actual Physical Stock (Pcs)</th></tr></thead><tbody>' +
      (view.length ? view.map((l) => '<tr data-id="' + esc(l.line_id) + '" class="' + (l.kind === 'Unlisted' ? 'fgv-unlrow' : '') + '"><td>' + (l.party_name === 'General Stock' ? '<span class="fg-gen">General Stock</span>' : esc(l.party_name)) + (l.kind === 'Unlisted' ? '<div><span class="pill fgv-unlpill">Unlisted Physical Stock</span> <button class="btn sm" data-rm="' + esc(l.line_id) + '" type="button">Remove</button></div>' : '') + '</td><td>' + (l.model_name ? esc(l.model_name) : '<span class="muted">—</span>') + '</td><td>' + esc(l.component) + '</td>' +
        '<td class="num">' + dcN2(l.length_mm) + '</td><td class="num">' + dcN2(l.width_mm) + '</td><td class="num">' + dcN2(l.thickness_mm) + '</td><td class="num">' + fgvDist(l.distributor) + '</td><td>' + (l.flute ? esc(l.flute) : '<span class="muted">—</span>') + '</td><td>' + esc(locOf(l)) + '</td><td>' + esc(l.bucket) + '</td>' +
        '<td class="num"><input class="num fgv-in" inputmode="numeric" autocomplete="off" aria-label="Actual physical stock, pieces" data-id="' + esc(l.line_id) + '" value="' + esc(val(l)) + '"></td></tr>').join('') : '<tr><td colspan="11" class="muted">No lines for this location.</td></tr>') + '</tbody></table></div>';
    $$('.fgv-in', box).forEach((inp) => {
      const id = inp.dataset.id, l = () => lines.filter((x) => x.line_id === id)[0];
      inp.oninput = () => { $('#fv-sum', box).hidden = true; dirty[id] = inp.value.trim(); inp.classList.toggle('bad', dirty[id] !== '' && !/^\d{1,9}$/.test(dirty[id])); stats(); };
      inp.onblur = async () => { const v = inp.value.trim(); if (dirty[id] === undefined) return; if (v !== '' && !/^\d{1,9}$/.test(v)) return;
        try { await api('fgv.save', { verification_id: vid, counts: [{ line_id: id, actual_pcs: v }] }, { quiet: true }); const x = l(); x.counted = v !== ''; x.actual_pcs = v === '' ? null : Number(v); delete dirty[id]; inp.classList.remove('bad'); inp.closest('tr').classList.remove('fgv-miss'); stats(); } catch (e) { inp.classList.add('bad'); inp.title = fgsErr(e); } };
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const all = $$('.fgv-in', box), i = all.indexOf(inp); if (all[i + 1]) all[i + 1].focus(); else inp.blur(); } };
    });
    $$('[data-rm]', box).forEach((b) => b.onclick = async () => { b.disabled = true; try { await api('fgv.remove_unlisted', { verification_id: vid, line_id: b.dataset.rm }); lines = lines.filter((x) => x.line_id !== b.dataset.rm); draw(); } catch (e) { b.disabled = false; toast(fgsErr(e), 'err'); } });
    stats();
  }
  draw();
  $('#fv-loc', box).onchange = (e) => { F.loc = e.target.value; draw(); };
  $('#fv-add', box).onclick = () => fgvUnlisted(vid, o, (ln) => { lines.push(ln); if (F.loc && F.loc !== '__all' && (ln.location_id || '__none') !== F.loc) F.loc = '__all'; draw(); });
  const collectAll = () => lines.map((l) => ({ line_id: l.line_id, actual_pcs: val(l) }));
  $('#fv-draft', box).onclick = async (ev) => { const b = ev.currentTarget, ids = Object.keys(dirty).filter((id) => dirty[id] === '' || /^\d{1,9}$/.test(dirty[id])); b.disabled = true;
    try { if (ids.length) await api('fgv.save', { verification_id: vid, counts: ids.map((id) => ({ line_id: id, actual_pcs: dirty[id] })) }, { quiet: true }); ids.forEach((id) => { const x = lines.filter((l) => l.line_id === id)[0]; if (x) { x.counted = dirty[id] !== ''; x.actual_pcs = dirty[id] === '' ? null : Number(dirty[id]); } delete dirty[id]; }); toast('Draft saved. Stock has not been changed.', 'ok'); stats(); } catch (e) { toast(fgsErr(e), 'err'); } b.disabled = false; };
  $('#fv-sub', box).onclick = () => {
    const sum = $('#fv-sum', box); sum.hidden = true; $$('.fgv-miss', box).forEach((r) => r.classList.remove('fgv-miss'));
    const counts = collectAll(), blank = counts.filter((c) => c.actual_pcs === ''), badv = counts.filter((c) => c.actual_pcs !== '' && !/^\d{1,9}$/.test(c.actual_pcs));
    if (badv.length || blank.length) { F.loc = '__all'; draw(); blank.concat(badv).forEach((c) => { const tr = $('tr[data-id="' + c.line_id + '"]', box); if (tr) tr.classList.add('fgv-miss'); }); sum.hidden = false; sum.textContent = (blank.length ? blank.length + ' line' + (blank.length > 1 ? 's are' : ' is') + ' not counted yet. Enter the pieces on every line (0 if there is none). ' : '') + (badv.length ? badv.length + ' entr' + (badv.length > 1 ? 'ies are' : 'y is') + ' not a whole number of pieces. ' : ''); const f = $('.fgv-miss', box); if (f) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    const cl = {}; lines.forEach((l) => { cl[locOf(l)] = 1; });
    const m = openModal('<div class="dh"><h2>Submit physical verification?</h2></div><div class="db"><div class="banner warn">Once submitted, the count is locked and cannot be changed.</div><div class="kv dr-kv wide3"><div><span>Items counted</span><div>' + lines.length + '</div></div><div><span>Items remaining</span><div>0</div></div><div><span>Locations covered</span><div>' + Object.keys(cl).length + '</div></div><div><span>Packed items</span><div>' + lines.filter((l) => l.bucket === 'Packed').length + '</div></div><div><span>Non-packed items</span><div>' + lines.filter((l) => l.bucket === 'Non-Packed').length + '</div></div></div><div class="banner crit" id="cf-err" hidden></div></div><div class="df"><button class="btn" data-close>Go back</button><button class="btn primary" id="cf-ok">Submit Physical Verification</button></div>', { locked: true }), rid = uid();
    $('#cf-ok', m.el).onclick = async (ev) => { const b = ev.currentTarget, er = $('#cf-err', m.el); er.hidden = true; b.disabled = true;
      try { const x = await api('fgv.submit', { verification_id: vid, request_id: rid, counts }); m.close(); fgvDone(box, x, reload); }
      catch (e) { b.disabled = false; m.close(); F.loc = '__all'; draw(); const miss = (e.details || []).filter((d) => /^line:/.test(d.path)); miss.forEach((d) => { const tr = $('tr[data-id="' + d.path.slice(5) + '"]', box); if (tr) tr.classList.add('fgv-miss'); }); sum.hidden = false; sum.textContent = fgsErr(e); const f = $('.fgv-miss', box); if (f) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); } };
  };
}
const fgvDist = (d) => (d === '' || d == null ? '<span class="muted">—</span>' : /^\d+(\.\d+)?$/.test(String(d)) ? dcN2(d) : esc(d));
function fgvDone(box, x, reload) {
  box.innerHTML = '<div class="panel"><div class="pb fgv-start"><div class="fgv-done"><span class="fgv-tick" aria-hidden="true">✓</span><h2>Physical verification submitted</h2><div class="muted">Thank you. Your count has been recorded and locked. The supervisor will review it.</div></div>' +
    '<div class="fgv-status"><span class="muted small">Status for this week</span>' + '<span class="pill ' + (x.week_status === 'Weekly Verification Completed' ? 'ok' : 'warn') + '">' + (x.week_status === 'Weekly Verification Completed' ? 'Completed (2/2)' : 'Partially Completed (1/2)') + '</span>' + '</div><div><button class="btn" id="fv-back" type="button">Back to Stock Verification</button></div></div></div>';
  $('#fv-back', box).onclick = reload;
}

function fgvUnlisted(vid, o, done) {
  const parties = o.parties.map((p) => [p.key, p.name]).concat([['__general', 'General Stock / Unallocated']]);
  const m = openModal('<div class="dh"><h2>Unlisted Physical Stock</h2></div><div class="db"><div class="banner">Use this only for stock you physically found that is not on the sheet. It does not add to the system stock: a supervisor reviews it.</div><div class="banner crit" id="ul-sum" hidden></div>' +
    '<div class="grid prr-grid"><div class="f" data-field="party_key"><label for="ul-party">Party <span class="req">*</span></label>' + rmSel('id="ul-party"', parties, '', 'Select…') + '<div class="err"></div></div>' +
    '<div class="f" data-field="model_name" id="ul-mw"><label for="ul-model">Model <span class="req">*</span></label><select id="ul-model"><option value="">Select…</option></select><div class="err"></div></div>' +
    '<div class="f wide2" data-field="size" id="ul-sw"><label for="ul-size">Pad size <span class="req">*</span></label><select id="ul-size"><option value="">Select…</option></select><div class="err"></div></div></div>' +
    '<div class="grid prr-grid" id="ul-man" hidden>' + fld('Pad Type', 'component', '', { type: 'select', options: ['Back', 'Side'], blank: 'Select…', req: true }) + fld('Length (mm)', 'length_mm', '', { inputmode: 'decimal', req: true }) + fld('Width (mm)', 'width_mm', '', { inputmode: 'decimal', req: true }) + fld('Height (mm)', 'thickness_mm', '', { inputmode: 'decimal', req: true }) + fld('Distributor (mm)', 'distributor', '', { inputmode: 'decimal' }) + '</div>' +
    '<div class="grid prr-grid">' + fld('Flute', 'flute', '', { type: 'select', options: o.flutes || [], blank: 'Select…' }) + fld('Stock Status', 'bucket', '', { type: 'select', options: o.buckets, blank: 'Select…', req: true }) +
    '<div class="f" data-field="location_id"><label for="ul-loc">Stock Location <span class="req">*</span></label>' + rmSel('id="ul-loc"', (o.locations || []).map((l) => [l.location_id, l.location_name + ' (' + l.location_code + ')']).concat([['__none', 'Unassigned']]), '', 'Select…') + '<div class="err"></div></div>' +
    fld('Actual Physical Stock (Pcs)', 'actual_pcs', '', { inputmode: 'numeric', req: true }) + '</div></div><div class="df"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ul-ok">Add to count</button></div>', { wide: true, locked: true });
  const ov = m.el, gen = () => $('#ul-party', ov).value === '__general', pk = () => $('#ul-party', ov).value;
  const sizes = () => o.sizes.filter((s) => s.party_key === pk());
  const upd = () => { const g = gen(); $('#ul-man', ov).hidden = !g; $('#ul-mw', ov).hidden = g; $('#ul-sw', ov).hidden = g;
    const mods = [...new Set(sizes().map((s) => s.model_name))].sort(); const cur = $('#ul-model', ov).value; $('#ul-model', ov).innerHTML = '<option value="">Select…</option>' + mods.map((x) => '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>').join(''); updSize(); };
  const updSize = () => { const md = $('#ul-model', ov).value, list = sizes().filter((s) => s.model_name === md); $('#ul-size', ov).innerHTML = '<option value="">Select…</option>' + list.map((s, i) => '<option value="' + i + '">' + esc(s.component + ' ' + pkQ(s.length_mm) + ' × ' + pkQ(s.width_mm) + ' × ' + pkQ(s.thickness_mm) + (s.distributor !== '' && s.distributor != null ? ' · Dist. ' + s.distributor : '')) + '</option>').join(''); };
  $('#ul-party', ov).onchange = upd; $('#ul-model', ov).onchange = updSize;
  $('#ul-ok', ov).onclick = async (ev) => {
    const b = ev.currentTarget, sum = $('#ul-sum', ov), g = gen(), p = { verification_id: vid, party_key: pk(), flute: val(ov, 'flute'), bucket: val(ov, 'bucket'), location_id: $('#ul-loc', ov).value, actual_pcs: val(ov, 'actual_pcs').trim() }; sum.hidden = true;
    if (g) Object.assign(p, { model_name: '', component: val(ov, 'component'), length_mm: val(ov, 'length_mm'), width_mm: val(ov, 'width_mm'), thickness_mm: val(ov, 'thickness_mm'), distributor: val(ov, 'distributor') });
    else { const md = $('#ul-model', ov).value, s = sizes().filter((x) => x.model_name === md)[$('#ul-size', ov).value === '' ? -1 : +$('#ul-size', ov).value]; if (!s) { showErrors(ov, [{ path: md ? 'size' : 'model_name', message: md ? 'Choose the pad size.' : 'Choose the model.' }]); return; } Object.assign(p, { model_name: md, component: s.component, length_mm: s.length_mm, width_mm: s.width_mm, thickness_mm: s.thickness_mm, distributor: s.distributor }); }
    b.disabled = true;
    try { const x = await api('fgv.add_unlisted', p); m.close(); done(x.line); } catch (e) { b.disabled = false; const loose = showErrors(ov, e.details || []); sum.hidden = !(loose.length || !(e.details || []).length); sum.textContent = loose.length ? loose.join(' ') : e.message; }
  };
}

/* ---- supervisor: discrepancy report (only after a count is submitted) ---- */
const fgvResTxt = (r) => (r.result === 'Unlisted' ? 'Unlisted Stock' : r.result);
async function fgvReview(box) {
  const F = FGVS, rp = F.rp, h = await api('fgv.history', {});
  let done = h.rows.filter((r) => r.status === 'Completed');
  if (!done.length) { box.innerHTML = '<div class="panel"><div class="pb">' + rmNone('No verification has been submitted yet. The discrepancy report appears here as soon as the storekeeper submits a count.') + '</div></div>'; return; }
  const inRange = done.filter((r) => { const d = (r.completed_at || '').slice(0, 10); return (!rp.from || d >= rp.from) && (!rp.to || d <= rp.to); });
  if (inRange.length && (!F.sel || !inRange.some((r) => r.verification_id === F.sel))) F.sel = inRange[0].verification_id;
  const head = '<div class="panel"><div class="ph fgv-ph"><div><h3>Discrepancy Report</h3><div class="small muted" id="rv-sub"></div></div><div class="toolbar"><button class="btn" id="rv-xls" type="button">Excel</button><button class="btn" id="rv-pdf" type="button">PDF</button><button class="btn" id="rv-csv" type="button">CSV</button></div></div>';
  if (!inRange.length) { box.innerHTML = head + '<div class="pb fgv-frow" id="rv-f">' + fgvDateF(rp) + '</div><div class="pb">' + rmNone('No verification was completed in this date range.') + '</div></div>'; fgvFBind(box, rp, () => fgvReview(box)); return; }
  const d = await api('fgv.review', { verification_id: F.sel }), v = d.verification, all = d.lines;
  const uniq = (k) => [...new Set(all.map((x) => x[k]).filter((x) => x))].sort();
  const locOf = (r) => (r.location_name && r.location_name !== '—' ? r.location_name : 'Unassigned');
  const locs = [...new Set(all.map(locOf))].sort();
  const base = all.filter((x) => (!rp.party || x.party_name === rp.party) && (!rp.model || x.model_name === rp.model) && (!rp.loc || locOf(x) === rp.loc));
  const cnt = (r) => base.filter((x) => x.result === r).length, flt = F.filter, view = base.filter((x) => flt === 'All' || x.result === flt);
  const recCls = { 'No discrepancy': 'ok', Reconciled: 'ok', Open: 'bad', 'Partially reconciled': 'warn', 'Pending approval': 'warn' }[v.reconciliation] || '';
  const opt = (arr, cur, all0) => '<option value="">' + all0 + '</option>' + arr.map((x) => '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>').join('');
  box.innerHTML = head + '<div class="pb fgv-frow" id="rv-f"><label>Verification<select id="rv-sel" aria-label="Verification">' + inRange.map((r) => '<option value="' + esc(r.verification_id) + '"' + (r.verification_id === F.sel ? ' selected' : '') + '>' + esc(r.verification_id + ' · ' + fmtTs(r.completed_at)) + '</option>').join('') + '</select></label>' +
    '<label>Party<select id="rv-party">' + opt(uniq('party_name'), rp.party, 'All parties') + '</select></label><label>Model<select id="rv-model">' + opt(uniq('model_name'), rp.model, 'All models') + '</select></label><label>Location<select id="rv-loc">' + opt(locs, rp.loc, 'All locations') + '</select></label>' + fgvDateF(rp) + '</div>' +
    '<div class="pb fgv-sumline"><span class="pill ' + recCls + '">' + esc(v.reconciliation || '—') + '</span><span class="small">Lines ' + v.lines_total + ' · Matched ' + v.lines_matched + ' · Shortage ' + v.lines_short + ' · Excess ' + v.lines_excess + ' · Unlisted ' + v.lines_unlisted + ' · Net difference <b>' + fgSigned(v.diff_pcs) + ' pcs</b> / <b>' + fgv2(v.diff_cbm) + ' CBM</b></span></div>' +
    '<div class="pb"><div class="fgv-chips" id="rv-chips">' + [['All', base.length], ['Shortage', cnt('Shortage')], ['Excess', cnt('Excess')], ['Unlisted', cnt('Unlisted')], ['Matched', cnt('Matched')]].map((c) => '<button type="button" class="chip ' + (flt === c[0] ? 'on' : '') + ' ' + (fgvResCls[c[0]] || '') + '" data-f="' + c[0] + '">' + (c[0] === 'Unlisted' ? 'Unlisted Stock' : c[0]) + ' (' + c[1] + ')</button>').join('') + '</div></div><div id="rv-tbl"></div></div>';
  $('#rv-sub', box).textContent = 'Counted ' + fmtTs(v.completed_at) + ' by ' + v.completed_by + ' · System quantity as at the count start (' + fmtTs(v.snapshot_at) + '). Stock is not changed by a verification.';
  const re = () => fgvReview(box);
  $('#rv-sel', box).onchange = (e) => { F.sel = e.target.value; F.filter = 'All'; rp.party = rp.model = rp.loc = ''; re(); };
  $('#rv-party', box).onchange = (e) => { rp.party = e.target.value; re(); }; $('#rv-model', box).onchange = (e) => { rp.model = e.target.value; re(); }; $('#rv-loc', box).onchange = (e) => { rp.loc = e.target.value; re(); };
  fgvFBind(box, rp, re);
  $$('#rv-chips [data-f]', box).forEach((b) => b.onclick = () => { F.filter = b.dataset.f; re(); });
  const cols = [{ key: 'party_name', label: 'Party', html: (r) => esc(r.party_name) }, { key: 'model_name', label: 'Model', html: (r) => (r.model_name ? esc(r.model_name) : '<span class="muted">—</span>') }, { key: 'component', label: 'Pad Type' },
    { key: 'length_mm', label: 'Length (mm)', num: 1, html: (r) => pkQ(r.length_mm) }, { key: 'width_mm', label: 'Width (mm)', num: 1, html: (r) => pkQ(r.width_mm) }, { key: 'thickness_mm', label: 'Height (mm)', num: 1, html: (r) => pkQ(r.thickness_mm) },
    { key: 'distributor', label: 'Distributor (mm)', html: (r) => fgDist(r.distributor) }, { key: 'flute', label: 'Flute', html: (r) => (r.flute ? esc(r.flute) : '<span class="muted">—</span>') }, { key: 'location_name', label: 'Stock Location', html: (r) => (locOf(r) === 'Unassigned' ? '<span class="muted">Unassigned</span>' : esc(r.location_name)) },
    { key: 'bucket', label: 'Packed / Non-Packed' }, { key: 'erp_pcs', label: 'System Qty (Pcs)', num: 1, html: (r) => pkInt(r.erp_pcs) }, { key: 'actual_pcs', label: 'Physical Qty (Pcs)', num: 1, html: (r) => pkInt(r.actual_pcs) },
    { key: 'diff_pcs', label: 'Difference (Pcs)', num: 1, html: (r) => '<b>' + (r.diff_pcs ? fgSigned(r.diff_pcs) : '0') + '</b>' }, { key: 'diff_cbm', label: 'Difference (CBM)', num: 1, html: (r) => fgv2(r.diff_cbm) },
    { key: 'result', label: 'Discrepancy Status', html: (r) => '<b>' + esc(fgvResTxt(r)) + '</b>' + (r.move_after ? '<div class="small muted" title="Stock moved in the system after the count started">Stock moved after count start: ' + fgSigned(r.move_after) + '</div>' : '') + (r.possible_match ? '<div class="small fgv-pm">Review: ' + esc(r.possible_match) + '</div>' : '') },
    { key: 'act', label: 'Adjustment', nosort: 1, html: (r) => (r.result === 'Matched' ? '' : r.adjustment ? '<span class="pill ' + (r.adjustment.status === 'Approved' ? 'ok' : 'warn') + '">' + esc(r.adjustment_state) + '</span><div class="small muted mono">' + esc(r.adjustment.adj_id) + '</div>' : (v.can_adjust ? '<button class="btn sm" type="button" data-adj="' + esc(r.line_id) + '">Adjust stock</button>' : '<span class="muted small">Open</span>')) }];
  cols.forEach((c) => { if (!c.sortVal && !c.nosort) c.sortVal = (r) => r[c.key]; });
  if (!view.length) $('#rv-tbl', box).innerHTML = rmNone('No lines match these filters.');
  else { const st = F.tblState || (F.tblState = {}), t = tableHtml(cols, view, { state: st, pageSize: 100, rowAttr: (r) => 'class="' + (fgvResCls[r.result] || '') + ' fgv-row"' }); $('#rv-tbl', box).innerHTML = t.html.replace('class="tbl-wrap"', 'class="tbl-wrap fg-wrap"').replace('<table class="t"', '<table class="t fg-t fg-mt fgv-rt"'); bindTable($('#rv-tbl', box), st, re); }
  $$('[data-adj]', box).forEach((b) => b.onclick = () => { const r = all.filter((x) => x.line_id === b.dataset.adj)[0];
    fgaForm({ line_id: r.line_id, stock_id: r.stock_id, location_id: r.location_id, bucket: r.bucket, diff: r.diff_pcs, erp: r.erp_pcs, actual: r.actual_pcs, row: r, label: [r.party_name, r.model_name, r.component + ' ' + fgsDims(r)].filter(Boolean).join(' · ') }, re); });
  const hd = ['Party', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Height (mm)', 'Distributor (mm)', 'Flute', 'Stock Location', 'Packed / Non-Packed', 'System Qty (Pcs)', 'Physical Qty (Pcs)', 'Difference (Pcs)', 'Difference (CBM)', 'Discrepancy Status', 'Adjustment'];
  const line = (r) => [r.party_name, r.model_name, r.component, r.length_mm, r.width_mm, r.thickness_mm, r.distributor, r.flute, locOf(r), r.bucket, r.erp_pcs, r.actual_pcs, r.diff_pcs, dcN2(Number(r.diff_cbm)), fgvResTxt(r), r.adjustment ? r.adjustment.adj_id + ' (' + r.adjustment_state + ')' : r.result === 'Matched' ? '' : 'Open'];
  const info = [['Verification', v.verification_id], ['Week', v.week_label], ['Count started (system quantity as at)', fmtTs(v.snapshot_at)], ['Completed', fmtTs(v.completed_at)], ['Verified by', v.completed_by], ['Reconciliation', v.reconciliation], ['Filters', [rp.party, rp.model, rp.loc, flt !== 'All' ? flt : ''].filter(Boolean).join(' · ') || 'None']];
  $('#rv-csv', box).onclick = () => prrCsv('stock-verification-' + v.verification_id, [['STOCK VERIFICATION: DISCREPANCY REPORT'], ...info, [], hd, ...view.map(line)]);
  $('#rv-xls', box).onclick = () => fgsXlsx('stock-verification-' + v.verification_id, [{ name: 'Discrepancy Report', rows: [[fgsB('STOCK VERIFICATION: DISCREPANCY REPORT')], ...info.map((r) => [fgsB(r[0]), r[1]]), [], fgsH(hd), ...view.map((r) => line(r).map((x, i) => (i >= 10 && i <= 12 ? { v: x, s: 3 } : i === 13 ? { v: Number(x), s: 5 } : x)))], widths: hd.map((x) => Math.max(11, x.length + 2)) }]);
  $('#rv-pdf', box).onclick = () => {
    if (window.__PREVIEW) { toast('PDF download is switched off in the preview. The deployed app prints this report to PDF.', 'err'); return; }
    const root = $('#printroot'); if (!root) return;
    root.innerHTML = '<div class="printdoc pk-print dr-print"><div class="ph-top"><div class="co"><img class="logo" src="' + LOGO_URI + '" alt="VGS FLOW" style="height:34px"><div>Stock Verification: Discrepancy Report</div></div><div class="so"><div class="id">' + esc(v.verification_id) + '</div><div>' + esc(fmtTs(v.completed_at)) + '</div></div></div>' +
      '<table>' + info.map((r) => '<tr><th style="width:24%">' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>').join('') + '</table><table class="pk-print-reg"><thead><tr>' + hd.map((x) => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' + view.map((r) => '<tr>' + line(r).map((x, i) => '<td class="' + (i >= 10 && i <= 13 ? 'num' : '') + '">' + esc(x) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
    const fin = () => { root.innerHTML = ''; window.removeEventListener('afterprint', fin); }; window.addEventListener('afterprint', fin); window.print(); setTimeout(fin, 1500);
  };
}
const fgvDateF = (rp) => '<label>Verified from<input type="date" id="rv-from" value="' + esc(rp.from) + '"></label><label>Verified to<input type="date" id="rv-to" value="' + esc(rp.to) + '"></label><button class="btn" type="button" id="rv-reset">Reset filters</button>';
function fgvFBind(box, rp, re) {
  $('#rv-from', box).onchange = (e) => { rp.from = e.target.value; re(); }; $('#rv-to', box).onchange = (e) => { rp.to = e.target.value; re(); };
  $('#rv-reset', box).onclick = () => { rp.party = rp.model = rp.loc = rp.from = rp.to = ''; FGVS.filter = 'All'; re(); };
}

/* ---- supervisor: history and weekly tracking ---- */
async function fgvHistory(box, open, reload) {
  const h = await api('fgv.history', {}), st = h.status, adm = can('fgv.config');
  box.innerHTML = '<div class="panel"><div class="ph"><div><h3>Weekly tracking</h3><div class="small muted">Two verifications per Monday–Sunday week, at least 72 hours apart. ' + (st.track_from ? 'Tracked from the week of ' + esc(st.track_from) + '.' : 'Tracking starts after the first verification, or from the date an Admin sets.') + '</div></div>' + (adm ? '<button class="btn sm" id="hv-cfg" type="button">Set tracking start</button>' : '') + '</div>' +
    (h.weeks.length ? '<div class="pb"><div class="tbl-wrap"><table class="t pk-t fgv-t2"><thead><tr><th>Week</th><th class="num">Verifications completed</th><th>Weekly requirement</th></tr></thead><tbody>' + h.weeks.map((w) => '<tr><td>' + esc(w.week_label) + (w.current ? ' <span class="muted small">(this week)</span>' : '') + '</td><td class="num">' + w.done + ' of 2</td><td>' + (w.met ? '<span class="pill ok">Met</span>' : w.current ? '<span class="pill warn">In progress</span>' : '<span class="pill bad">Missed</span>') + '</td></tr>').join('') + '</tbody></table></div></div>' : '') + '</div>' +
    '<div class="panel"><div class="ph"><h3>Verification history</h3><span class="muted small">Permanent record. Entries are never deleted.</span></div><div id="hv-tbl"></div></div>';
  const rows = h.rows, dn = (r) => r.status === 'Completed', disc = (r) => (r.lines_short || 0) + (r.lines_excess || 0) + (r.lines_unlisted || 0);
  const recPill = (r) => (r.reconciliation ? '<span class="pill ' + ({ 'No discrepancy': 'ok', Reconciled: 'ok', Open: 'bad', 'Partially reconciled': 'warn', 'Pending approval': 'warn' }[r.reconciliation] || '') + '">' + esc(r.reconciliation) + '</span>' : (r.status === 'In Progress' ? '<span class="pill warn">In progress</span>' : r.status === 'Abandoned' ? '<span class="pill bad">Abandoned</span>' : ''));
  const cols = [{ key: 'verification_id', label: 'Verification ID', html: (r) => '<span class="mono small">' + esc(r.verification_id) + '</span>' },
    { key: 'completed_at', label: 'Date & Time', html: (r) => esc(fmtTs(r.completed_at || r.started_at)) + (r.cycle ? '<div class="small muted">Verification ' + r.cycle + ' of the week</div>' : '') },
    { key: 'completed_by', label: 'Verified By', html: (r) => esc(r.completed_by || r.started_by) },
    { key: 'locations', label: 'Location', nosort: 1, html: (r) => ((r.locations || []).length ? esc(r.locations.join(', ')) : '<span class="muted">—</span>') },
    { key: 'lines_total', label: 'Items Counted', num: 1, html: (r) => (dn(r) ? pkInt(r.lines_total) : '<span class="muted">—</span>') },
    { key: 'disc', label: 'Discrepancies Found', num: 1, sortVal: disc, html: (r) => (dn(r) ? pkInt(disc(r)) : '<span class="muted">—</span>') },
    { key: 'reconciliation', label: 'Reconciliation Status', html: recPill },
    { key: 'act', label: '', nosort: 1, html: (r) => (dn(r) ? '<button class="btn sm" type="button" data-open="' + esc(r.verification_id) + '">View Details</button>' : '') }];
  cols.forEach((c) => { if (!c.sortVal && !c.nosort) c.sortVal = (r) => r[c.key]; });
  const st2 = FGVS.hist || (FGVS.hist = {}), draw = () => { const t = tableHtml(cols, rows, { state: st2, pageSize: 25 }); $('#hv-tbl', box).innerHTML = rows.length ? t.html.replace('class="tbl-wrap"', 'class="tbl-wrap fg-wrap"').replace('<table class="t"', '<table class="t fg-t fg-mt"') : rmNone('No verification has been started yet.'); bindTable($('#hv-tbl', box), st2, draw); $$('[data-open]', box).forEach((b) => b.onclick = () => open(b.dataset.open)); };
  draw();
  if (adm) $('#hv-cfg', box).onclick = () => {
    const m = openModal('<div class="dh"><h2>Verification tracking start</h2></div><div class="db"><div class="banner">Weeks before this date are not counted as missed. By default, tracking starts the week after the first verification, so the go-live week is not held against anyone.</div><div class="banner crit" id="cf-err" hidden></div><div class="grid prr-grid">' + fld('Tracking starts from', 'verification_start', st.configured_start || st.track_from || '', { type: 'date', req: true }) + '</div></div><div class="df"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cf-ok">Save</button></div>', { locked: true });
    $('#cf-ok', m.el).onclick = async (ev) => { const b = ev.currentTarget; b.disabled = true; try { await api('fgv.config', { verification_start: val(m.el, 'verification_start') }); m.close(); toast('Saved.', 'ok'); reload(); } catch (e) { b.disabled = false; const loose = showErrors(m.el, e.details || []); const er = $('#cf-err', m.el); er.hidden = !(loose.length || !(e.details || []).length); er.textContent = loose.length ? loose.join(' ') : e.message; } };
  };
}
