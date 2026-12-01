'use strict';
/* ---------- Raw Material › RM Dashboard (Phase 1, approved layout) ----------
   Everything comes from the backend (rm.dash): period figures follow the date filter, current balances never do.
   Read-only: nothing on this page moves stock. Consumption is recorded only through Production & Reports › Resin Production › New Resin Entry. */
const RMD2 = { preset: 'week', from: '', to: '', tab: 'inward', data: null };
const RMD2_PRESETS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This Week'], ['month', 'This Month'], ['custom', 'Custom Range']];
const rmdList = (list) => (list && list.length ? list.map((x) => '<span class="rmd-u"><b>' + rmQty(x.qty) + '</b> ' + esc(x.unit) + '</span>').join('') : '<span class="rmd-u"><b>0</b></span>');
const rmdIst = (d) => (d ? fmtDate(d) : '');

function pageUnderDev(root, title, text) {
  root.innerHTML = pageHead(title, 'Under development') + '<div class="panel rmd-dev"><div class="pb"><div class="rmd-dev-i">' + icon('wrench') + '</div><h2>Under Development</h2><p>' + esc(text || 'This screen is being built and will be available after approval.') + '</p><a class="btn primary" href="#rm/dashboard">Back to RM Dashboard</a></div></div>';
}

async function pageRmDashboard2(root) {
  root.innerHTML = '<div class="rmd" id="rmd"><div class="rmd-head"><div><h1>Raw Material Dashboard</h1><div class="sub">Real-time view of raw material stock, movements and reconciliation.</div></div>' +
    '<div class="rmd-filter"><label class="rmd-sel"><span class="vh">Date range</span><select id="rmd-preset" aria-label="Date range">' + RMD2_PRESETS.map((p) => '<option value="' + p[0] + '"' + (p[0] === RMD2.preset ? ' selected' : '') + '>' + p[1] + '</option>').join('') + '</select></label>' +
    '<span id="rmd-custom" class="rmd-custom"' + (RMD2.preset === 'custom' ? '' : ' hidden') + '><input type="date" id="rmd-from" value="' + esc(RMD2.from) + '" aria-label="From"><span>to</span><input type="date" id="rmd-to" value="' + esc(RMD2.to) + '" aria-label="To"><button class="btn sm" id="rmd-apply">Apply</button></span></div></div>' +
    (window.__PREVIEW ? '<div class="banner info rmd-pv">Preview Mode — the figures below are illustrative sample data, not real inventory.</div>' : '') +
    '<div id="rmd-body" class="loading">Loading…</div></div>';
  const pre = $('#rmd-preset', root);
  const load = async () => {
    const body = $('#rmd-body', root); if (!body) return;
    const p = { preset: RMD2.preset }; if (RMD2.preset === 'custom') { if (!RMD2.from || !RMD2.to) { body.className = ''; body.innerHTML = '<div class="banner warn">Choose a From and To date, then press Apply.</div>'; return; } p.from = RMD2.from; p.to = RMD2.to; }
    let d; try { d = await api('rm.dash', p); } catch (e) { body.className = ''; body.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; return; }
    RMD2.data = d; if (!$('#rmd-body', root)) return; body.className = ''; draw(d);
  };
  pre.onchange = () => {
    RMD2.preset = pre.value; $('#rmd-custom', root).hidden = RMD2.preset !== 'custom';
    if (RMD2.preset === 'custom') { const r0 = RMD2.data && RMD2.data.range; if (!RMD2.from && r0) { RMD2.from = r0.from; RMD2.to = r0.to; } $('#rmd-from', root).value = RMD2.from; $('#rmd-to', root).value = RMD2.to; }
    load();
  };
  $('#rmd-apply', root).onclick = () => { RMD2.from = $('#rmd-from', root).value; RMD2.to = $('#rmd-to', root).value; load(); };

  function draw(d) {
    const body = $('#rmd-body', root); if (!body) return;   // the user has already left this page
    const r = d.range, per = r.label + (r.from === r.to ? ' · ' + rmdIst(r.from) : ' · ' + rmdIst(r.from) + ' – ' + rmdIst(r.to));
    const c = d.cards;
    const kpi = (ic, tone, label, inner, note) => '<div class="rmd-k"><span class="kic ' + tone + '">' + icon(ic) + '</span><span class="rmd-kt"><span class="rmd-kl">' + label + '</span>' + inner + (note ? '<span class="rmd-kn">' + note + '</span>' : '') + '</span></div>';
    const kpis = '<div class="rmd-kpis">' +
      kpi('list', '', 'Total RM Items', '<span class="rmd-u"><b>' + c.total_items + '</b></span>', 'active materials') +
      kpi('inbox', 'green', 'Material Inward', rmdList(c.inward), esc(r.label)) +
      kpi('arrow', 'green', 'Material Issue', rmdList(c.issue), esc(r.label) + ' · to production') +
      kpi('flask', 'violet', 'Actual Consumption', rmdList(c.consumption), esc(r.label) + ' · production entries') +
      kpi('alert', 'amber', 'Low Stock Items', '<span class="rmd-u"><b>' + c.low_stock + '</b></span>', 'current · below minimum') + '</div>';

    const stBadge = (s) => '<span class="rmd-st ' + (s === 'OK' ? 'ok' : s === 'Low' ? 'low' : 'out') + '">' + esc(s) + '</span>';
    const items = d.key_items.slice(0, 8);
    const stock = '<section class="panel rmd-p"><div class="ph"><h3>Material Stock – Key Items</h3><span class="grow"></span><span class="rmd-tag now">Current balances</span><a class="rmd-link" href="#rm/stock">View Full Stock →</a></div><div class="pb">' +
      (items.length ? '<div class="tbl-wrap"><table class="t rmd-t"><thead><tr><th>Material</th><th class="num">Available Store Stock</th><th class="num" title="Issued to production and not yet consumed or returned">On Production Floor</th><th class="num" title="Store + Production Floor + other holdings">Total Company Stock</th><th>Status</th></tr></thead><tbody>' +
        items.map((i) => '<tr><td><b>' + esc(i.grade) + '</b><div class="small muted">' + esc(i.rm_type) + '</div></td><td class="num">' + rmQty(i.store) + ' ' + esc(i.unit) + '</td><td class="num">' + rmQty(i.floor) + ' ' + esc(i.unit) + '</td><td class="num"><b>' + rmQty(i.total) + '</b> ' + esc(i.unit) + '</td><td>' + stBadge(i.status) + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('No materials registered yet')) +
      '<div class="small muted rmd-f">Total Company Stock = Store Stock + Production Floor Stock + other department holdings (incl. Quarantine). Issue moves stock to the floor; only consumption reduces it. Units are never combined.</div></div></section>';

    const wf = [['Material Inward', 'From Supplier / Return', 'inbox', '#rm/inwards'], ['Store Stock', 'Main Store Available', 'pack', '#rm/stock'], ['Material Issue', 'To Production / Departments', 'arrow', '#rm/issues'], ['Actual Consumption', 'In Production Entry', 'flask', '#prod/resin/new'], ['Reconciliation', 'Opening + Issued − Consumed − Returned', 'check', '#rm/reconciliation']];
    const workflow = '<section class="panel rmd-p"><div class="ph"><h3>Workflow (RM Movement)</h3></div><div class="pb"><div class="rmd-wf">' + wf.map((w, i) => (i ? '<span class="rmd-ar" aria-hidden="true">→</span>' : '') + '<a class="rmd-w w' + i + '" href="' + w[3] + '"><span class="rmd-wi">' + icon(w[2]) + '</span><b>' + w[0] + '</b><span>' + w[1] + '</span></a>').join('') + '</div></div></section>';

    const tabs = [['inward', 'Inward'], ['issue', 'Issue'], ['consumption', 'Consumption'], ['reconciliation', 'Reconciliation']], viewAll = { inward: '#rm/inwards', issue: '#rm/issues', consumption: '#rm/consumption', reconciliation: '#rm/reconciliation' };
    const partyHead = { inward: 'Supplier / From', issue: 'To', consumption: 'Department', reconciliation: 'Detail' };
    const recent = '<section class="panel rmd-p"><div class="ph"><h3>Recent Transactions</h3><span class="grow"></span><span class="rmd-tag per">' + esc(r.label) + '</span><a class="rmd-link" id="rmd-va" href="' + viewAll[RMD2.tab] + '">View All →</a></div><div class="pb"><div class="rmd-tabs" role="tablist">' +
      tabs.map((t) => '<button type="button" role="tab" class="rmd-tab' + (t[0] === RMD2.tab ? ' on' : '') + '" data-tab="' + t[0] + '" aria-selected="' + (t[0] === RMD2.tab) + '">' + t[1] + '</button>').join('') + '</div><div id="rmd-rec"></div></div></section>';

    const rec = '<section class="panel rmd-p"><div class="ph"><h3>Issue vs Consumption – Reconciliation</h3><span class="grow"></span><span class="rmd-tag per">' + esc(r.label) + '</span></div><div class="pb">' +
      (d.recon.length ? '<div class="tbl-wrap"><table class="t rmd-t"><thead><tr><th>Material</th><th class="num">Opening Floor Stock</th><th class="num">Issued</th><th class="num">Consumed</th><th class="num">Returned</th><th class="num">Closing Floor Stock</th><th>Reconciliation Status</th></tr></thead><tbody>' +
        d.recon.map((x) => '<tr><td><b>' + esc(x.grade) + '</b><div class="small muted">' + esc(x.unit) + '</div></td><td class="num">' + rmQty(x.opening) + '</td><td class="num">' + rmQty(x.issued) + '</td><td class="num">' + rmQty(x.consumed) + '</td><td class="num">' + rmQty(x.returned) + '</td><td class="num"><b>' + rmQty(x.closing) + '</b>' + (x.adjustments ? '<div class="small muted">incl. ' + rmQty(x.adjustments) + ' adj.</div>' : '') + '</td><td><span class="rmd-st ' + (x.status === 'Balanced' ? 'ok' : 'out') + '">' + esc(x.status) + '</span>' + (x.closing > 0 ? '<div class="small muted" title="Issued, not yet consumed: stock on the production floor, not a shortage">on floor</div>' : '') + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('No floor stock or movement for this period')) +
      '<div class="small muted rmd-f"><b>Closing Floor Stock = Opening + Issued − Consumed − Returned ± authorised adjustments.</b> Issued material that is not yet consumed stays on the production floor; it is not a shortage. A discrepancy is shown only when a verified physical count differs from the expected closing balance' + (d.physical_count_recorded ? '' : ' (no physical count has been recorded yet, so none is assumed)') + '.</div></div></section>';

    const qa = [['Material Inward', 'Record received material from supplier or return', '#rm/inwards/new', 'inbox', 'q0', 'rm.inwards.create'], ['Material Issue', 'Issue material to production or departments', '#rm/issues/new', 'arrow', 'q1', 'rm.issues.create'], ['Consumption Entry (Production)', 'Record actual consumption in the Resin Production entry (Resin / Hardener / Paper / Glue)', '#prod/resin/new', 'flask', 'q2', 'prod.resin.save'], ['Material Stock', 'View & search current stock', '#rm/stock', 'pack', 'q3', 'rm.stock.register'], ['RM & Supplier Master', 'Manage materials, suppliers and specifications', '#rm/master', 'users', 'q4', '']];
    const quick = '<section class="panel rmd-p rmd-qa"><div class="ph"><h3>Quick Actions</h3></div><div class="rmd-qs">' + qa.map((q) => (!q[5] || can(q[5]) ? '<a class="rmd-q ' + q[4] + '" href="' + q[2] + '"><span class="rmd-qi">' + icon(q[3]) + '</span><b>' + esc(q[0]) + '</b><span>' + esc(q[1]) + '</span></a>' : '<span class="rmd-q ' + q[4] + ' dis" aria-disabled="true"><span class="rmd-qi">' + icon(q[3]) + '</span><b>' + esc(q[0]) + '</b><span>You do not have access</span></span>')).join('') + '</div></section>';

    body.innerHTML = '<div class="rmd-per small muted">Period figures: <b>' + esc(per) + '</b> · Stock balances are always current (as of now).</div>' + kpis +
      '<div class="rmd-row">' + stock + workflow + '</div><div class="rmd-row r2">' + recent + rec + '</div>' + quick;
    const drawRec = () => {
      const rows = d.recent[RMD2.tab] || [], box = $('#rmd-rec', body);
      box.innerHTML = rows.length ? '<div class="tbl-wrap"><table class="t rmd-t"><thead><tr><th>Material / Date</th><th>Reference</th><th>' + partyHead[RMD2.tab] + '</th><th class="num">Qty</th></tr></thead><tbody>' +
        rows.map((x) => '<tr><td><b>' + esc(x.grade) + '</b><div class="small muted">' + fmtDate(x.date) + '</div></td><td class="mono small" title="' + esc(x.ledger_id + ' · ' + x.user_name) + '">' + esc(x.doc_id) + '</td><td class="rmd-ell" title="' + esc(x.party) + '">' + esc(RMD2.tab === 'reconciliation' ? 'Reversal of ' + String(x.original_type).replace(/_/g, ' ').toLowerCase() + (x.party ? ' · ' + x.party : '') : x.party) + '</td><td class="num nowrap"><b>' + rmQty(x.qty) + '</b> ' + esc(x.unit) + '</td></tr>').join('') + '</tbody></table></div>' : rmNone('No ' + RMD2.tab + ' transactions in this period');
      $('#rmd-va', body).href = viewAll[RMD2.tab];
      $$('.rmd-tab', body).forEach((b) => { const on = b.dataset.tab === RMD2.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    };
    $$('.rmd-tab', body).forEach((b) => { b.onclick = () => { RMD2.tab = b.dataset.tab; drawRec(); }; });
    drawRec();
  }
  load();
}
