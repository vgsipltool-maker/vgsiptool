'use strict';
/* ---------- Production & Reports › Production Dashboard ----------
   A reporting screen only: it reads prod.dash.get (backend/ProdDashboard.gs), which rebuilds every figure from the Resin Production, Cutting Production,
   Weekly Production Schedule and Raw Material records. Nothing here writes, and nothing is invented: an empty period shows 0.00 for real zeros and N/A where a
   ratio cannot be calculated. Resin block CBM and Cutting pad CBM are never added together (they are two stages of one process). */
const PDB = { preset: 'today', start: '', end: '', line: '', shift: '', resin_type: '', model: '', unver: false, plan: 'Resin', rdept: 'All', data: null, err: '' };

/* The Production & Reports menu has exactly three items. Packing and Dispatch reports live inside their own departments. */
(function () {
  const mods = (window.NAV_MODULES = window.NAV_MODULES || []);
  let g = mods.filter((m) => m.key === 'prod')[0];
  if (!g) { g = { key: 'prod', label: 'Production & Reports', icon: 'prod', items: [] }; mods.push(g); }
  g.requires = 'prod.dash.get'; g.home = '#prod/dash';
  g.items = [['#prod/dash', 'Production Dashboard'], ['#prod/resin', 'Resin Production', 'prod.resin.report'], ['#prod/cutting', 'Cutting Production', 'prod.cut.report']];
})();
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  if (h !== 'prod/dash') return null;
  return { nav: 'prod/dash', crumb: 'Production & Reports › Production Dashboard', run: () => (can('prod.dash.get') ? pageProdDash(pg) : (pg.innerHTML = pageHead('Production Dashboard', '') + '<div class="banner warn">Your role cannot open the Production Dashboard.</div>')) };
});
Object.assign(ICONS, {
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/>',
  layers: '<path d="M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>', cube: '<path d="M12 2l9 5v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12L3 7"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>', chartbar: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>', paintp: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2s0-2 1.5-2h2a4 4 0 0 0 4-4 9 9 0 0 0-9-10z"/><circle cx="7.5" cy="11" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16.5" cy="11" r="1"/>'
});

const pdN2 = (n) => (n == null || isNaN(n) ? 'N/A' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pdInt = (n) => Number(n || 0).toLocaleString('en-IN');
const pdDate = (s) => { if (!s) return ''; const d = new Date(s + 'T00:00:00Z'); return d.getUTCDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
const pdDM = (s) => pdDate(s).replace(/ \d{4}$/, '');
const pdMon = (s) => { const d = new Date(s + 'T00:00:00Z'), w = (d.getUTCDay() + 6) % 7; return rcnAdd(s, -w); };
const pdMonthRange = (s) => { const a = s.slice(0, 8) + '01', d = new Date(a + 'T00:00:00Z'); return [a, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)]; };
function pdRange(today) {
  const p = PDB.preset;
  if (p === 'today') return [today, today];
  if (p === 'yesterday') return [rcnAdd(today, -1), rcnAdd(today, -1)];
  if (p === 'week') { const m = pdMon(today); return [m, rcnAdd(m, 6)]; }
  if (p === 'month') return pdMonthRange(today);
  return [PDB.start || today, PDB.end || PDB.start || today];
}
const pdPeriodWord = () => ({ today: "Today's", yesterday: "Yesterday's", week: "This Week's", month: "This Month's" }[PDB.preset] || 'Selected Period');
const pdVs = () => ({ today: 'previous day', yesterday: 'previous day', week: 'previous 7 days', month: 'previous period' }[PDB.preset] || 'previous period');
/** Change line under a KPI: only when the previous period has a real value to compare against. */
function pdChange(cur, prev, pct, unit) {
  if (!(prev > 0)) return cur > 0 ? '<span class="pd-chg new">New activity · none in ' + pdVs() + '</span>' : '<span class="pd-chg">No comparison · nothing in ' + pdVs() + '</span>';
  const up = pct >= 0; return '<span class="pd-chg ' + (up ? 'up' : 'down') + '">' + (up ? '▲ +' : '▼ ') + pdN2(pct) + '% vs ' + pdVs() + '</span>';
}

async function pageProdDash(root) {
  root.innerHTML = pageHead('Production Dashboard', 'Overall production summary, planned vs actual and key performance metrics', '<button class="btn" id="pd-exp-x">Export Excel</button><button class="btn" id="pd-exp-c">Export CSV</button>') + '<div id="pd-body" class="loading">Loading…</div>';
  const body = $('#pd-body', root); let seq = 0, today = rcnToday();
  const params = () => { const [s, e] = pdRange(today); return { preset: PDB.preset, start: s, end: e, plan_dept: PDB.plan, recent_limit: 50, filters: { line: PDB.line, shift: PDB.shift, resin_type: PDB.resin_type, model: PDB.model, include_unverified: PDB.unver } }; };
  const load = async () => {
    const my = ++seq, st = $('#pd-state', root); if (st) st.innerHTML = '<span class="muted small">Refreshing…</span>';
    try {
      const d = await api('prod.dash.get', params()); if (my !== seq) return; PDB.data = d; PDB.err = ''; today = d.today || today; draw(d);
    } catch (e) { if (my !== seq) return; PDB.err = e.message || 'The dashboard could not be loaded.'; if (PDB.data) draw(PDB.data); else body.innerHTML = '<div class="banner crit">' + esc(PDB.err) + ' <button class="btn" id="pd-retry">Try again</button></div>'; const b = $('#pd-retry', root); if (b) b.onclick = load; }
  };
  const sel = (id, label, all, list, cur) => '<select id="' + id + '" aria-label="' + label + '"><option value="">' + all + '</option>' + list.map((x) => '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select>';
  function toolbar(d) {
    const o = d.options, pr = (k, l) => '<button type="button" data-p="' + k + '" class="' + (PDB.preset === k ? 'on' : '') + '">' + l + '</button>';
    return '<div class="panel pd-tool"><div class="pd-tool-in"><div class="seg pd-seg" id="pd-pre" role="group" aria-label="Quick date filters">' + pr('today', 'Today') + pr('yesterday', 'Yesterday') + pr('week', 'This Week') + pr('month', 'This Month') + pr('custom', 'Custom Date Range') + '</div>' +
      '<div class="pd-dates"><label class="pd-d"><span>From</span><input type="date" id="pd-s" value="' + d.period.start + '"' + (PDB.preset === 'custom' ? '' : ' disabled') + '></label><label class="pd-d"><span>To</span><input type="date" id="pd-e" value="' + d.period.end + '"' + (PDB.preset === 'custom' ? '' : ' disabled') + '></label></div>' +
      sel('pd-line', 'Production line', 'All Lines', o.lines, PDB.line) + sel('pd-shift', 'Shift', 'All Shifts', o.shifts, PDB.shift) + sel('pd-resin', 'Resin type or grade', 'All Resins', o.resin_types, PDB.resin_type) + sel('pd-model', 'Cooler model', 'All Models', o.models, PDB.model) +
      '<label class="pd-chk" title="Draft and Submitted Resin entries are not verified yet. They are left out unless you tick this."><input type="checkbox" id="pd-unv"' + (PDB.unver ? ' checked' : '') + '> Include unverified</label>' +
      '<button class="btn" id="pd-ref">' + icon('refresh') + 'Refresh</button><button class="btn" id="pd-clr">Clear Filters</button><span id="pd-state" class="pd-state"></span></div></div>';
  }
  function notes(d) {
    const n = []; if (!d.applicable.resin) n.push('<b>Resin</b> is switched off: ' + esc(d.applicable.resin_why) + ' Its figures show N/A.'); if (!d.applicable.cutting) n.push('<b>Cutting</b> is switched off: ' + esc(d.applicable.cutting_why) + ' Its figures show N/A.');
    if (!PDB.unver && d.not_counted_entries) n.push(d.not_counted_entries + ' Resin ' + (d.not_counted_entries === 1 ? 'entry is' : 'entries are') + ' Draft or Submitted and not counted yet (tick Include unverified to see them).');
    if (PDB.err) n.push('<b>Could not refresh:</b> ' + esc(PDB.err) + ' The figures below are from the last successful load.');
    if (d.period.end > d.today) n.push('This period is not over yet: figures run to ' + pdDate(d.today) + '.');
    return n.length ? '<div class="banner small pd-notes">' + n.join('<br>') + '</div>' : '';
  }
  const pdPlanOn = (d) => d.planning !== false;   // Planning & Schedule off: no planned figures, plan panel or achievement
  function kpis(d) {
    const r = d.resin, c = d.cutting, m = d.materials, a = d.achievement, ro = d.applicable.resin, co = d.applicable.cutting;
    const card = (cls, tone, ic, label, val, unit, l1, l2) => '<div class="kc pd-kc ' + cls + '"><span class="kic ' + tone + '">' + icon(ic) + '</span><span class="kt"><span class="kl dl">' + label + '</span><span class="kv2 dq"><b>' + val + '</b>' + (unit ? '<span class="ku">' + unit + '</span>' : '') + '</span>' + (l1 ? '<small class="kn">' + l1 + '</small>' : '') + (l2 || '') + '</span></div>';
    const na = '<small class="kn muted">N/A for the selected filters</small>';
    const ach = ro && a.resin !== null ? card('', 'green', 'target', 'Production Efficiency', pdN2(a.resin), '%', 'Plan achievement: Resin ' + pdN2(r.block_cbm) + ' of ' + pdN2(a.resin_planned_cbm) + ' CBM planned' + (co && a.cutting !== null ? ' · Cutting ' + pdN2(a.cutting) + '%' : ''),
      (a.resin_prev !== null ? '<span class="pd-chg ' + (a.resin - a.resin_prev >= 0 ? 'up' : 'down') + '">' + (a.resin - a.resin_prev >= 0 ? '▲ +' : '▼ ') + pdN2(a.resin - a.resin_prev) + ' pp vs ' + pdVs() + '</span>' : '<span class="pd-chg">No comparison · no plan in ' + pdVs() + '</span>'))
      : card('', 'green', 'target', 'Production Efficiency', 'N/A', '', ro ? 'Plan achievement needs a weekly plan with Resin planned CBM in this period. None found.' : 'Resin is switched off by the filters.', '');
    return '<div class="pd-kpis">' +
      (ro ? card('t1', '', 'cube', 'Total Production', pdN2(r.block_cbm), 'CBM', 'Resin block CBM · cutting is shown separately', pdChange(r.block_cbm, r.prev_block_cbm, r.change_pct)) : card('t1', '', 'cube', 'Total Production', 'N/A', '', 'Resin block CBM is not available for these filters.', '')) +
      (ro ? card('t2', 'violet', 'layers', 'Resin Production', pdN2(r.block_cbm), 'CBM', pdInt(r.entries) + (r.entries === 1 ? ' entry' : ' entries') + (r.ready_entries ? ' · Ready ' + pdN2(r.ready_cbm) + ' CBM' : ''), pdChange(r.block_cbm, r.prev_block_cbm, r.change_pct)) : card('t2', 'violet', 'layers', 'Resin Production', 'N/A', '', esc(d.applicable.resin_why), '')) +
      (co ? card('t3', 'violet', 'scissors', 'Cutting Production', pdInt(c.pieces), 'pcs', pdN2(c.cbm) + ' CBM finished pads · ' + pdInt(c.entries) + (c.entries === 1 ? ' entry' : ' entries'), pdChange(c.cbm, c.prev_cbm, c.change_pct)) : card('t3', 'violet', 'scissors', 'Cutting Production', 'N/A', '', esc(d.applicable.cutting_why), '')) +
      (ro ? card('t4', 'amber', 'flask', 'Total RM Consumption', pdN2(m.kg.Total), 'KG', 'From the material lines of ' + pdInt(m.entries_with) + ' Resin ' + (m.entries_with === 1 ? 'entry' : 'entries') + (m.entries_without ? ' · ' + m.entries_without + ' with none recorded' : ''), pdChange(m.kg.Total, m.prev_total, m.change_pct)) : card('t4', 'amber', 'flask', 'Total RM Consumption', 'N/A', '', 'Material is recorded on Resin entries only.', '')) + (pdPlanOn(d) ? ach : '') + '</div>';
  }
  /* ---- Production Trend: two series, one unit (CBM), never stacked ---- */
  function trend(d) {
    const pts = d.trend.points.filter((p) => p.key <= d.today), ro = d.applicable.resin, co = d.applicable.cutting, W = 600, H = 280, L = 48, Rr = 10, T = 12, B = 32, iw = W - L - Rr, ih = H - T - B;
    const bucket = { day: 'Daily', week: 'Weekly (Monday start)', month: 'Monthly' }[d.trend.bucket];
    const head = '<div class="ph"><span class="pd-hic">' + icon('chartbar') + '</span><h3>Production Trend (CBM)</h3><span class="grow"></span><span class="pd-leg"><i class="rs"></i>Resin block CBM</span><span class="pd-leg"><i class="ct"></i>Cutting pad CBM</span></div>';
    const vals = []; pts.forEach((p) => { if (ro) vals.push(p.resin_cbm); if (co) vals.push(p.cutting_cbm); });
    const any = vals.some((v) => v > 0);
    if (!pts.length || !any) return '<div class="panel pd-trend">' + head + '<div class="pb"><div class="pd-empty">No production entries in this period for the selected filters.<br><a href="#prod/resin">Open Resin Production</a> · <a href="#prod/cutting">Open Cutting Production</a></div></div></div>';
    const max = Math.max.apply(null, vals.concat([0.01])), step = (() => { const raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; })(), top = Math.ceil(max / step) * step;
    const y = (v) => T + ih - (v / top) * ih, gw = iw / pts.length, series = (ro ? 1 : 0) + (co ? 1 : 0), bw = Math.max(4, Math.min(34, (gw * 0.7) / series)), lab = (p) => (d.trend.bucket === 'month' ? pdDate(p.key).replace(/^\d+ /, '') : d.trend.bucket === 'week' ? 'Wk ' + pdDM(p.key) : pdDM(p.key));
    let svg = '<svg class="pd-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Production trend, Resin block CBM and Cutting pad CBM by ' + d.trend.bucket + '">';
    for (let v = 0; v <= top + 1e-9; v += step) svg += '<line x1="' + L + '" x2="' + (W - Rr) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="gl"/><text x="' + (L - 6) + '" y="' + (y(v) + 4) + '" class="ax" text-anchor="end">' + pdN2(v) + '</text>';
    const every = Math.ceil(pts.length / 12);
    pts.forEach((p, i) => {
      const cx = L + gw * i + gw / 2, x0 = cx - (bw * series) / 2, tip = lab(p) + '|' + (ro ? 'Resin block ' + pdN2(p.resin_cbm) + ' CBM (' + p.resin_entries + ' ' + (p.resin_entries === 1 ? 'entry' : 'entries') + ')' : 'Resin: N/A') + '|' + (co ? 'Cutting pads ' + pdN2(p.cutting_cbm) + ' CBM (' + p.cutting_entries + ' ' + (p.cutting_entries === 1 ? 'entry' : 'entries') + ')' : 'Cutting: N/A');
      svg += '<g class="bar-g" tabindex="0" data-tip="' + esc(tip) + '"><rect x="' + (cx - gw / 2) + '" y="' + T + '" width="' + gw + '" height="' + ih + '" class="hit"/>';
      let k = 0; if (ro) { const h = (p.resin_cbm / top) * ih; svg += '<rect x="' + (x0 + bw * k++) + '" y="' + (T + ih - h) + '" width="' + (bw - 2) + '" height="' + h + '" rx="3" class="rs"/>'; }
      if (co) { const h = (p.cutting_cbm / top) * ih; svg += '<rect x="' + (x0 + bw * k) + '" y="' + (T + ih - h) + '" width="' + (bw - 2) + '" height="' + h + '" rx="3" class="ct"/>'; }
      svg += '</g>'; if (i % every === 0) svg += '<text x="' + cx + '" y="' + (H - 12) + '" class="ax" text-anchor="middle">' + esc(lab(p)) + '</text>';
    });
    svg += '<line x1="' + L + '" x2="' + (W - Rr) + '" y1="' + (T + ih) + '" y2="' + (T + ih) + '" class="axl"/></svg>';
    return '<div class="panel pd-trend">' + head + '<div class="pb pd-chart">' + svg + '<div class="pd-tip" id="pd-tip" hidden></div></div><div class="pb small muted pd-cap">' + bucket + ' totals. The two series are different production stages (blocks, then pads cut from blocks), so they are compared, never added. Buckets with no entries show no bar.</div></div>';
  }
  /* ---- Weekly Plan vs Actual ---- */
  function planPanel(d) {
    if (!pdPlanOn(d)) return '';
    const p = d.plan, cut = PDB.plan === 'Cutting', tabs = '<div class="seg pd-seg2" id="pd-pl" role="group" aria-label="Department"><button type="button" data-d="Resin" class="' + (!cut ? 'on' : '') + '">Resin</button><button type="button" data-d="Cutting" class="' + (cut ? 'on' : '') + '">Cutting</button></div>';
    const head = '<div class="ph"><span class="pd-hic">' + icon('target') + '</span><h3>Weekly Plan vs Actual (CBM)</h3><span class="grow"></span>' + tabs + '</div>';
    if (!p.applicable) return '<div class="panel pd-plan">' + head + '<div class="pb"><div class="pd-empty">' + esc(p.why) + '</div></div></div>';
    const wk = '<div class="small muted pd-wk">Week ' + p.week_no + ' · ' + pdDM(p.week_start) + ' – ' + pdDate(p.week_end) + (p.exists ? ' · ' + esc(p.status) + (p.version > 0 ? ' · V' + p.version : ' · not submitted') + ' · <span class="mono">' + esc(p.plan_id) + '</span>' : '') + '</div>';
    if (!p.exists || !(p.planned_cbm > 0)) return '<div class="panel pd-plan">' + head + '<div class="pb">' + wk + '<div class="pd-empty">No ' + (cut ? 'Cutting' : 'Resin') + ' plan for this week. Actual ' + (cut ? 'cutting' : 'block production') + ' so far: <b>' + pdN2(p.actual_cbm) + ' CBM</b>' + (cut ? ' (' + pdInt(p.actual_pcs) + ' pcs)' : '') + '.<br><a href="#plan/week">Open the Weekly Production Schedule</a></div></div></div>';
    const a = p.achievement, R = 54, C = 2 * Math.PI * R, fill = Math.min(100, a) / 100 * C;
    const donut = '<svg class="pd-donut" viewBox="0 0 140 140" role="img" aria-label="Plan achievement ' + pdN2(a) + ' percent"><circle cx="70" cy="70" r="' + R + '" class="bg"/><circle cx="70" cy="70" r="' + R + '" class="fg" stroke-dasharray="' + fill + ' ' + (C - fill) + '" transform="rotate(-90 70 70)"/><text x="70" y="68" text-anchor="middle" class="pc">' + pdN2(a) + '%</text><text x="70" y="88" text-anchor="middle" class="pl">Achieved</text></svg>';
    const row = (l, v, u, cls) => '<div class="pd-st ' + (cls || '') + '"><span>' + l + '</span><b>' + v + '</b>' + (u ? ' <em>' + u + '</em>' : '') + '</div>';
    return '<div class="panel pd-plan">' + head + '<div class="pb">' + wk + '<div class="pd-plan-in">' + donut + '<div class="pd-sts">' + row('Weekly Plan', pdN2(p.planned_cbm), 'CBM') + row('Actual Production', pdN2(p.actual_cbm), 'CBM') +
      (p.excess_cbm > 0 ? row('Above plan', pdN2(p.excess_cbm), 'CBM', 'ex') : row('Balance', pdN2(p.remaining_cbm), 'CBM')) + '</div></div>' +
      '<div class="pd-sub">' + (cut ? 'Pieces: planned ' + pdInt(p.planned_pcs) + ' · made ' + pdInt(p.actual_pcs) + ' · ' : '') + 'of the actual, <b>' + pdN2(p.in_plan_cbm) + '</b> CBM matches a planned allocation and <b>' + pdN2(p.unplanned_cbm) + '</b> CBM is unplanned.</div></div>' +
      '<div class="pb small muted pd-cap">' + esc(p.basis) + '. Achievement = actual ÷ planned × 100.</div></div>';
  }
  /* ---- Material Consumption ---- */
  function materialPanel(d) {
    const m = d.materials, ic = { Resin: 'drop', Hardener: 'flask', Glue: 'draft', Colour: 'paintp', Paper: 'file' }, ro = d.applicable.resin;
    const head = '<div class="ph"><span class="pd-hic">' + icon('flask') + '</span><h3>Material Consumption (KG)</h3></div>';
    if (!ro) return '<div class="panel pd-mat">' + head + '<div class="pb"><div class="pd-empty">Material is recorded on Resin entries, which are switched off by the cooler-model filter.</div></div></div>';
    const rows = ['Resin', 'Hardener', 'Glue', 'Colour', 'Paper'].map((k) => '<div class="pd-mr"><span class="mi">' + icon(ic[k]) + '</span><span class="mn">' + k + '</span><b>' + pdN2(m.kg[k]) + ' KG</b></div>').join('');
    const det = m.detail.length ? '<details class="pd-det"><summary>By material and supplier</summary><div class="pd-detl">' + m.detail.map((x) => '<div><span>' + esc(x.category) + ' · ' + esc(x.type_grade || '—') + (x.supplier ? ' · ' + esc(x.supplier) : '') + '</span><b>' + pdN2(x.kg) + ' ' + esc(x.unit) + '</b></div>').join('') + '</div></details>' : '';
    return '<div class="panel pd-mat">' + head + '<div class="pb">' + rows + '<div class="pd-mt"><span>Total</span><b>' + pdN2(m.kg.Total) + ' KG</b></div>' + det +
      '<div class="small muted pd-cap">Actual KG from the material lines of counted Resin entries. Issues to the floor are not consumption and are not added. ' + (m.entries_without ? m.entries_without + ' counted ' + (m.entries_without === 1 ? 'entry has' : 'entries have') + ' no material recorded.' : '') + '</div>' +
      (can('rm.cons.report') ? '<a class="btn pd-viewc" href="#rm/consumption">View Detailed Consumption ' + icon('arrow') + '</a>' : '') + '</div></div>';
  }
  /* ---- Department summary ---- */
  function summary(d) {
    const status = (r) => { if (!r.applicable) return '<span class="pill">Not available</span>'; if (r.achievement === null) return '<span class="pill">' + (r.entries ? 'No plan' : 'No plan, no entries') + '</span>'; if (r.achievement >= 100) return '<span class="pill ok">Target met</span>'; if (r.entries) return '<span class="pill warn">In progress</span>'; return '<span class="pill crit">Not started</span>'; };
    const rows = d.summary.map((r) => {
      const cut = r.dept === 'Cutting', ic = cut ? 'scissors' : 'layers', off = !r.applicable, ach = r.achievement;
      const planned = off ? 'N/A' : cut ? (r.planned_cbm > 0 ? pdInt(r.planned_pcs) + ' pcs<small>' + pdN2(r.planned_cbm) + ' CBM</small>' : '<span class="muted">No plan</span>') : (r.planned_cbm > 0 ? pdN2(r.planned_cbm) + ' CBM' : '<span class="muted">No plan</span>');
      const actual = off ? 'N/A' : cut ? pdInt(r.actual_pcs) + ' pcs<small>' + pdN2(r.actual_cbm) + ' CBM</small>' : pdN2(r.actual_cbm) + ' CBM';
      return '<tr><td><span class="pd-dic">' + icon(ic) + '</span><b>' + r.dept + ' Production</b></td><td class="ta-r">' + (off ? 'N/A' : pdInt(r.entries)) + '</td>' + (pdPlanOn(d) ? '<td class="ta-r">' + planned + '</td>' : '') + '<td class="ta-r">' + actual + '</td>' + (pdPlanOn(d) ? '<td>' +
        (off || ach === null ? '<span class="muted">N/A</span>' : '<div class="pd-pb"><span>' + pdN2(ach) + '%</span><i><u style="width:' + Math.min(100, ach) + '%"></u></i></div>') + '</td><td class="ta-c">' + status(r) + '</td>' : '') + '</tr>';
    }).join('');
    const title = PDB.preset === 'custom' ? 'Production Summary · ' + pdDM(d.period.start) + (d.period.end !== d.period.start ? ' – ' + pdDM(d.period.end) : '') : pdPeriodWord() + ' Production Summary';
    return '<div class="panel pd-sum"><div class="ph"><span class="pd-hic">' + icon('list') + '</span><h3 id="pd-sum-h">' + esc(title) + '</h3></div><div class="tbl-wrap"><table class="pd-t"><thead><tr><th>Department</th><th class="ta-r">Entries</th>' + (pdPlanOn(d) ? '<th class="ta-r">Planned Output</th>' : '') + '<th class="ta-r">Actual Output</th>' + (pdPlanOn(d) ? '<th>Achievement</th><th class="ta-c">Status</th>' : '') + '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="pb small muted pd-cap">' + (pdPlanOn(d) ? 'Planned = active allocations of the weekly plans dated in this period. Actual includes any production that was not planned. ' : '') + 'Resin is in block CBM, Cutting in pieces and finished-pad CBM; units are never mixed.</div></div>';
  }
  /* ---- Recent entries ---- */
  function recent(d) {
    const list = d.recent.filter((r) => PDB.rdept === 'All' || r.dept === PDB.rdept), shown = list.slice(0, 10);
    const seg = ['All', 'Resin', 'Cutting'].map((k) => '<button type="button" data-r="' + k + '" class="' + (PDB.rdept === k ? 'on' : '') + '">' + k + '</button>').join('');
    const pill = (s) => '<span class="pill ' + ({ Verified: 'ok', Recorded: 'ok', Submitted: 'warn' }[s] || '') + '">' + esc(s) + '</span>';
    const out = (r) => (r.dept === 'Cutting' ? pdInt(r.pieces) + ' pcs<small>' + pdN2(r.cbm) + ' CBM</small>' : pdN2(r.cbm) + ' CBM');
    const rows = shown.map((r) => {
      const cut = r.dept === 'Cutting', can1 = can(cut ? 'prod.cut.report' : 'prod.resin.report'), canE = r.editable && can(cut ? 'prod.cut.save' : 'prod.resin.save');
      return '<tr><td class="mono nb">' + esc(r.entry_id) + '</td><td class="nb">' + pdDate(r.date) + '</td><td>' + r.dept + '</td><td>' + (cut ? '<span class="muted">—</span>' : esc(r.line) + ' / ' + esc(r.shift)) + '</td><td>' + (r.ref ? esc(r.ref) : '<span class="muted">—</span>') + '</td><td class="ta-r">' + out(r) + '</td><td class="ta-c">' + pill(r.status) + '</td><td class="pd-act">' +
        (can1 ? '<button type="button" class="lnk" data-v="' + esc(r.entry_id) + '" data-dp="' + r.dept + '" data-dt="' + r.date + '">View</button><button type="button" class="lnk" data-o="' + esc(r.entry_id) + '" data-dp="' + r.dept + '" data-dt="' + r.date + '">Open Full Entry</button>' : '<span class="muted">—</span>') + (canE ? '<button type="button" class="lnk" data-e="' + esc(r.entry_id) + '" data-dp="' + r.dept + '" data-dt="' + r.date + '">Edit</button>' : '') + '</td></tr>';
    }).join('');
    return '<div class="panel pd-rec"><div class="ph"><span class="pd-hic">' + icon('list') + '</span><h3>Recent Production Entries</h3><span class="grow"></span><div class="seg pd-seg2" id="pd-rd">' + seg + '</div>' +
      (can('prod.resin.report') ? '<a class="btn pd-va" href="#prod/resin">View All Resin ' + icon('arrow') + '</a>' : '') + (can('prod.cut.report') ? '<a class="btn pd-va" href="#prod/cutting">View All Cutting ' + icon('arrow') + '</a>' : '') + '</div>' +
      (shown.length ? '<div class="tbl-wrap"><table class="pd-t"><thead><tr><th>Entry ID</th><th>Production Date</th><th>Department</th><th>Line / Shift</th><th>Sales Order / Stock</th><th class="ta-r">Actual Output</th><th class="ta-c">Entry Status</th><th>Actions</th></tr></thead><tbody>' + rows + '</tbody></table></div><div class="pb small muted pd-cap">Latest first, within the selected dates and filters. ' + (list.length > 10 ? 'Showing 10 of ' + list.length + '. ' : '') + 'Cutting entries have no line, shift or status of their own.</div>'
        : '<div class="pb"><div class="pd-empty">No entries in this period for the selected filters.<br><a href="#prod/resin">Open Resin Production</a> · <a href="#prod/cutting">Open Cutting Production</a></div></div>') + '</div>';
  }
  function draw(d) {
    body.className = ''; body.innerHTML = toolbar(d) + '<div id="pd-notes">' + notes(d) + '</div>' + kpis(d) + '<div class="pd-an">' + trend(d) + planPanel(d) + materialPanel(d) + '</div><div class="pd-tb">' + summary(d) + recent(d) + '</div>';
    wire(d);
  }
  const reload = () => { PDB.data && ($('#pd-state', root) && ($('#pd-state', root).textContent = '')); load(); };
  function wire(d) {
    $$('#pd-pre button', root).forEach((b) => (b.onclick = () => { PDB.preset = b.dataset.p; if (PDB.preset === 'custom') { PDB.start = PDB.start || d.period.start; PDB.end = PDB.end || d.period.end; } load(); }));
    const dt = () => { if ($('#pd-s', root).value && $('#pd-e', root).value && $('#pd-e', root).value >= $('#pd-s', root).value) { PDB.start = $('#pd-s', root).value; PDB.end = $('#pd-e', root).value; load(); } else toast('The end date cannot be before the start date.', 'err'); };
    $('#pd-s', root).onchange = dt; $('#pd-e', root).onchange = dt;
    [['pd-line', 'line'], ['pd-shift', 'shift'], ['pd-resin', 'resin_type'], ['pd-model', 'model']].forEach(([id, k]) => ($('#' + id, root).onchange = (e) => { PDB[k] = e.target.value; load(); }));
    $('#pd-unv', root).onchange = (e) => { PDB.unver = e.target.checked; load(); };
    $('#pd-ref', root).onclick = reload; $('#pd-clr', root).onclick = () => { Object.assign(PDB, { preset: 'today', start: '', end: '', line: '', shift: '', resin_type: '', model: '', unver: false, plan: 'Resin', rdept: 'All' }); load(); };
    $$('#pd-pl button', root).forEach((b) => (b.onclick = () => { PDB.plan = b.dataset.d; load(); }));
    $$('#pd-rd button', root).forEach((b) => (b.onclick = () => { PDB.rdept = b.dataset.r; draw(PDB.data); }));
    $$('[data-v],[data-o],[data-e]', root).forEach((b) => (b.onclick = () => {
      const id = b.dataset.v || b.dataset.o || b.dataset.e, cut = b.dataset.dp === 'Cutting', dt2 = b.dataset.dt, T = cut ? CUT : PRR;
      if (b.dataset.o) { T.tab = 'custom'; T.start = T.end = dt2; if (!cut) PRR.date = dt2; } else T.open = id;
      location.hash = cut ? '#prod/cutting' : '#prod/resin';
    }));
    const tip = $('#pd-tip', root), ch = $('.pd-chart', root);
    if (tip && ch) $$('.bar-g', root).forEach((g) => { const show = () => { const [a, b, c] = g.dataset.tip.split('|'), r = g.getBoundingClientRect(), pr = ch.getBoundingClientRect(); tip.innerHTML = '<b>' + esc(a) + '</b><br>' + esc(b) + '<br>' + esc(c); tip.hidden = false; tip.style.left = Math.max(4, Math.min(pr.width - tip.offsetWidth - 4, r.left - pr.left + r.width / 2 - tip.offsetWidth / 2)) + 'px'; tip.style.top = '4px'; }; g.onmouseenter = show; g.onfocus = show; g.onmouseleave = () => (tip.hidden = true); g.onblur = () => (tip.hidden = true); });
    if (window.tblAlign) window.tblAlign(root);
  }
  /* ---- exports: the same data as the screen, numbers kept numeric ---- */
  const exportData = () => {
    const d = PDB.data; if (!d) { toast('Nothing to export yet.', 'err'); return null; }
    const f = d.filters, flt = [f.line && 'Line: ' + f.line, f.shift && 'Shift: ' + f.shift, f.resin_type && 'Resin: ' + f.resin_type, f.model && 'Model: ' + f.model, d.include_unverified ? 'Includes unverified Resin entries' : 'Verified Resin entries only'].filter(Boolean).join('; ');
    const sum = pdPlanOn(d) ? [['Department', 'Entries', 'Planned CBM', 'Planned pcs', 'Actual CBM', 'Actual pcs', 'Achievement %']].concat(d.summary.map((r) => [r.dept + ' Production', r.applicable ? r.entries : 'N/A', r.applicable ? r.planned_cbm : 'N/A', r.dept === 'Cutting' && r.applicable ? r.planned_pcs : '', r.applicable ? r.actual_cbm : 'N/A', r.dept === 'Cutting' && r.applicable ? r.actual_pcs : '', r.achievement === null ? 'N/A' : r.achievement])) : [['Department', 'Entries', 'Actual CBM', 'Actual pcs']].concat(d.summary.map((r) => [r.dept + ' Production', r.applicable ? r.entries : 'N/A', r.applicable ? r.actual_cbm : 'N/A', r.dept === 'Cutting' && r.applicable ? r.actual_pcs : '']));
    const mat = [['Material', 'KG']].concat(['Resin', 'Hardener', 'Glue', 'Colour', 'Paper', 'Total'].map((k) => [k, d.materials.kg[k]]));
    const tr = [['Period start', 'Resin block CBM', 'Resin entries', 'Cutting pad CBM', 'Cutting entries']].concat(d.trend.points.filter((p) => p.key <= d.today).map((p) => [p.key, d.applicable.resin ? p.resin_cbm : 'N/A', p.resin_entries, d.applicable.cutting ? p.cutting_cbm : 'N/A', p.cutting_entries]));
    const rec = [['Entry ID', 'Date', 'Department', 'Line', 'Shift', 'Sales Order / Stock', 'Output CBM', 'Output pcs', 'Status']].concat(d.recent.map((r) => [r.entry_id, r.date, r.dept, r.line, r.shift, r.ref, r.cbm, r.pieces == null ? '' : r.pieces, r.status]));
    return { d, flt, sum, mat, tr, rec };
  };
  $('#pd-exp-c', root).onclick = () => {
    const x = exportData(); if (!x) return; const q = (v) => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const m = [['Production Dashboard', x.d.period.start + ' to ' + x.d.period.end], ['Filters', x.flt], []].concat(x.sum, [[]], x.mat, [[]], x.tr, [[]], x.rec), csv = m.map((r) => r.map(q).join(',')).join('\n');
    if (window.__PREVIEW) { try { navigator.clipboard.writeText(csv).then(() => toast('Copied the dashboard as CSV. Paste into a spreadsheet. (Download works in the deployed app.)'), () => toast('Copy was blocked by the browser.', 'err')); } catch (e) { toast('Copy was blocked by the browser.', 'err'); } return; }
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), a = document.createElement('a'); a.href = url; a.download = 'production-dashboard-' + x.d.period.start + '.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  $('#pd-exp-x', root).onclick = () => {
    const x = exportData(); if (!x) return; const H = (a) => a.map((v) => ({ v, s: 1 })), B = (v) => ({ v, s: 4 });
    fgsXlsx('VGS-Production-Dashboard-' + x.d.period.start, [
      { name: 'Summary', rows: [[B('Production Dashboard')], ['Period', pdDate(x.d.period.start) + ' to ' + pdDate(x.d.period.end)], ['Filters', x.flt], ['Resin block CBM and Cutting pad CBM are different stages and are never added.'], [], H(x.sum[0])].concat(x.sum.slice(1)).concat([[], H(x.mat[0])]).concat(x.mat.slice(1)), widths: [22, 14, 16, 14, 16, 14, 16] },
      { name: 'Trend', rows: [H(x.tr[0])].concat(x.tr.slice(1)), widths: [16, 18, 14, 18, 16] }, { name: 'Entries', rows: [H(x.rec[0])].concat(x.rec.slice(1)), widths: [20, 14, 12, 10, 10, 26, 14, 12, 12] }]);
  };
  load();
}
