'use strict';
/* ---------- Planning & Schedule, part 2: Weekly Production Schedule (Resin Production, Cutting, Packing, Dispatch) ----------
   Every department has the same Monday-Sunday calendar, its own plan (own plan ID and version history) and its own daily plan.
   Resin: Day / Night x Lines 1-3, planned in CBM. Cutting: Day and Night shift, planned from a Resin allocation in pad sizes. Packing and Dispatch: a single shift, planned in pieces from stock or from the upstream plan.
   There is no capacity limit. A submitted plan is never locked: every change is saved as a new version of the same weekly plan, with a reason, the user and the time.
   Planning and actual work stay separate: what was produced, cut, packed or dispatched comes from the formal reports and is shown next to the plan, never overwritten by it. */
/** Weekly Production Schedule shows CBM with two decimals; stored values and calculations keep full precision. */
const w2 = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const PLD = {
  Resin: { label: 'Resin Production', unit: 'CBM', shifts: ['Day', 'Night'], lines: [1, 2, 3], sign: 'Resin In-charge', doing: 'produced', what: 'block production' },
  Cutting: { label: 'Cutting', unit: 'pcs', shifts: ['Day', 'Night'], lines: [1], sign: 'Cutting In-charge', doing: 'cut', what: 'cutting' },
  Packing: { label: 'Packing', unit: 'pcs', shifts: ['Single'], lines: [1], sign: 'Packing In-charge', doing: 'packed', what: 'packing' },
  Dispatch: { label: 'Dispatch', unit: 'pcs', shifts: ['Single'], lines: [1], sign: 'Dispatch In-charge', doing: 'dispatched', what: 'dispatch' }
};
const PLN_DEPT_KEYS = ['Resin', 'Cutting', 'Packing', 'Dispatch'];
const PLN_SRC_SHORT = { 'Resin allocation': 'Resin plan', 'Unpacked FG': 'Unpacked stock', 'Packed FG': 'Packed stock', 'Cutting output': 'Cutting plan', 'Packing output': 'Packing plan' };
/** Quantity text of an allocation in the department's own unit. */
const plnQty = (a) => ((a.dept || 'Resin') === 'Resin' ? w2(a.planned_cbm) + ' CBM' : pkInt(a.pcs || 0) + ' pcs · ' + w2(a.planned_cbm) + ' CBM');
/** The place label of a calendar row. */
const plnRowLabel = (dp, sh, ln) => (PLD[dp].lines.length > 1 ? sh + ' · Line ' + ln : PLD[dp].shifts.length > 1 ? sh + ' Shift' : 'Single Shift');
/** Plain-text detail lines of an allocation (material, sizes, specification), used on the card, the daily plan and the prints. */
function plnDetail(a) {
  const dp = a.dept || 'Resin', out = [];
  if (dp === 'Resin') { const t = [a.resin_type ? 'Resin ' + a.resin_type : '', a.flute ? 'Flute ' + a.flute : ''].filter(Boolean).join(' · '); if (t) out.push(t); if (a.stock_cbm > 0 && !a.is_stock) out.push('Planned for Stock: ' + w2(a.stock_cbm) + ' CBM'); if (a.is_stock) out.push('Planned for Stock'); }
  else if (dp === 'Cutting') {
    const t = [a.resin_type ? 'Resin ' + a.resin_type : '', a.flute ? 'Flute ' + a.flute : ''].filter(Boolean).join(' · '); if (t) out.push(t);
    ((a.spec && a.spec.sizes) || []).forEach((z) => out.push(z.pad_type + ' ' + z.length_mm + ' × ' + z.width_mm + ' × ' + z.thickness_mm + ': ' + pkInt(z.pieces) + ' pcs (' + w2(z.cbm) + ' CBM) → ' + (z.target_order_id ? z.target_order_id : 'General stock') + (z.differs ? ' [differs from SO' + (z.ack_diff ? ', confirmed' : '') + ']' : '')));
    if (a.waste_cbm > 0) out.push('Expected waste ' + w2(a.waste_cbm) + ' CBM');
  } else {
    const sp = a.spec; if (sp && sp.pad_type) out.push(sp.pad_type + ' ' + sp.length_mm + ' × ' + sp.width_mm + ' × ' + sp.thickness_mm + (sp.model_name ? ' · ' + sp.model_name : ''));
    if (a.vehicle) out.push('Vehicle / transport: ' + a.vehicle);
  }
  if (dp !== 'Resin' && a.source_type) out.push('From ' + (PLN_SRC_SHORT[a.source_type] || a.source_type) + (a.source_label ? ' (' + a.source_label + ')' : ''));
  return out;
}

const PLW = { dept: 'Resin', ws: '', ver: null, d: null, day: '', dver: null };
async function pagePlanWeek(root) {
  const S0 = PLW; let seq = 0; if (!PLD[S0.dept]) S0.dept = 'Resin';
  root.innerHTML = pageHead('Weekly Production Schedule', 'One Monday to Sunday plan per department: Resin Production, Cutting, Packing and Dispatch. Add, edit, move or remove allocations at any time; every change after submission is a new version with a reason.',
    '<button class="btn" id="wk-ho">' + icon('send') + 'Quick Handover</button><button class="btn" id="wk-hist">Revision history</button><button class="btn" id="wk-print">' + icon('print') + 'Print Weekly Plan</button>') + fgsNote() +
    '<div class="pln-tabs pln-dtabs wkb-tabs" role="tablist" aria-label="Department">' + PLN_DEPT_KEYS.map((k) => '<button role="tab" data-dept="' + k + '">' + icon({ Resin: 'factory', Cutting: 'list', Packing: 'inbox', Dispatch: 'send' }[k]) + '<span>' + esc(PLD[k].label) + '</span></button>').join('') + '</div>' +
    '<div id="wk-kpi"></div><div id="wk-head"></div><div id="wk-ver"></div><div class="panel pln-calwrap wkb-wrap"><div id="wk-grid" class="pln-scroll"><div class="loading">Loading…</div></div></div><div class="wkb-below"><div id="wk-day"></div><div id="wk-ho-panel"></div></div>';
  const tabs = $$('.pln-dtabs button', root), paintTabs = () => tabs.forEach((b) => { const on = b.dataset.dept === S0.dept; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  tabs.forEach((b) => { b.onclick = () => { if (S0.dept === b.dataset.dept) return; S0.dept = b.dataset.dept; S0.ver = null; S0.dver = null; paintTabs(); $('#wk-grid', root).innerHTML = '<div class="loading">Loading…</div>'; $('#wk-day', root).innerHTML = ''; load(S0.ws); }; });
  paintTabs();
  async function load(ws, ver) {
    const mine = ++seq; let d;
    try { d = await api('plan.week.get', { dept: S0.dept, week_start: ws || S0.ws || undefined, version: ver || undefined }); } catch (e) { if (mine === seq && root.isConnected && $('#wk-grid', root)) $('#wk-grid', root).innerHTML = '<div class="banner crit">' + esc(plnErr(e)) + '</div>'; return; }
    if (mine !== seq || !root.isConnected || !$('#wk-kpi', root)) return; S0.d = d; S0.ws = d.week_start; S0.ver = ver || null; if (!S0.day || plnWs(S0.day) !== d.week_start) S0.day = d.today >= d.week_start && d.today <= d.week_end ? d.today : d.week_start; draw();
  }
  const reload = () => load(S0.ws, S0.ver);
  const cfg = () => PLD[S0.dept], resin = () => S0.dept === 'Resin';

  function kpis(d) {
    const resinD = d.dept === 'Resin', elig = resinD ? (d.orders || []).filter((o) => o.unplanned_cbm > 0).length : d.eligible_sources;
    const note = { Resin: 'Sales Orders with CBM still to plan', Cutting: 'Resin allocations with volume left to cut', Packing: 'Unpacked stock and Cutting plans with pieces left', Dispatch: 'Packed stock and Packing plans with pieces left' }[d.dept];
    const pcs = (d.totals_pcs && d.totals_pcs.week) || 0;
    const doneV = resinD ? w2(d.executed_total) : pkInt(d.allocations.reduce((x, a) => x + (a.executed_pcs || 0), 0)), doneU = resinD ? 'CBM' : 'pcs';
    $('#wk-kpi', root).innerHTML = '<div class="kgrid wkb-kpis">' + pkoCard('Eligible Sources', d.is_latest ? pkInt(elig) : '—', '', d.is_latest ? note : 'Not shown for an earlier version') + pkoCard('Weekly Planned', resinD ? w2(d.totals.week) : pkInt(pcs), resinD ? 'CBM' : 'pcs', resinD ? 'Block production this week' : w2(d.totals.week) + ' CBM of pads') +
      pkoCard('Allocations', pkInt(d.allocations.length), '', d.shortfalls ? d.shortfalls + ' with a source problem' : 'In this week\'s plan') + pkoCard(resinD ? 'Produced So Far' : 'Done So Far', doneV, doneU, 'From the ' + esc(PLD[d.dept].label) + ' reports, not the plan') + pkoCard('Plan Version', d.viewing_version ? 'V' + d.viewing_version : 'Draft', '', d.status + (d.is_latest ? '' : ' · earlier version')) + '</div>';
  }
  function draw() {
    const d = S0.d, edit = can('plan.alloc.save') && d.is_latest, sub = can('plan.week.submit'), unit = d.dept === 'Resin' ? 'CBM' : 'pcs';
    const stPill = plnPill(d.status), made = d.dept === 'Resin' ? w2(d.executed_total) + ' CBM' : pkInt(d.allocations.reduce((s, a) => s + (a.executed_pcs || 0), 0)) + ' pcs';
    kpis(d);
    const dueTxt = esc(plnDow(d.deadline_date) + ' ' + plnDM(d.deadline_date));
    $('#wk-head', root).innerHTML = '<div class="panel wkb-ctl"><div class="wkb-bar"><div class="pln-nav wkb-nav"><button class="btn" id="wk-prev" aria-label="Previous week">‹</button><div class="pln-wkname"><b>Week ' + d.week_no + '</b> · ' + esc(plnDM(d.week_start)) + ' – ' + esc(plnDMY(d.week_end)) + '</div><button class="btn" id="wk-next" aria-label="Next week">›</button>' +
      '<button class="btn" id="wk-today">This week</button><input type="date" id="wk-jump" value="' + esc(d.week_start) + '" aria-label="Go to week containing date"></div>' +
      '<div class="wkb-meta"><div><span>Plan status</span>' + stPill + (d.submitted_late ? ' <span class="pill warn" title="The first submission came after the Friday deadline">Late</span>' : '') + '</div><div><span>Plan ID</span><b class="mono">' + esc(d.plan_id) + '</b></div><div><span>Version</span><b>' + (d.version ? 'V' + d.version : 'Not submitted') + '</b></div><div><span>Submission due</span><b>' + dueTxt + '</b></div></div>' +
      '<div class="wkb-act">' + (edit ? '<button class="btn" id="wk-addalloc">+ Add Allocation</button>' : '') + '<button class="btn" id="wk-csv">Download</button><button class="btn" id="wk-share">Share</button>' + (d.is_latest && sub && !d.submitted ? '<button class="btn primary" id="wk-submit">' + icon('send') + 'Submit Weekly Plan</button>' : '') + (d.is_latest && d.submitted && can('plan.week.revise') ? '<button class="btn primary" id="wk-revise">' + icon('edit') + 'Revise Weekly Plan</button>' : '') + '</div></div>' +
      '<div class="small muted wkb-note">' + (d.submitted ? 'A submitted plan stays editable. Every change is saved as a new version with a reason.' : d.status === 'Overdue' ? 'Draft, saved automatically as you add allocations. The Friday deadline has passed; you can still submit and it will be marked late.' : 'Draft, saved automatically as you add allocations. Submit by ' + dueTxt + '; it stays editable after submission.') + (d.last_revised_at ? ' Last revised ' + esc(fmtTs(d.last_revised_at)) + ' by ' + esc(d.last_revised_by) + '.' : '') + '</div>' +
      (d.last_revision_reason && d.version > 1 ? '<div class="small muted">Latest revision reason: ' + esc(d.last_revision_reason) + '</div>' : '') + (d.shortfalls ? '<div class="banner warn">' + d.shortfalls + ' allocation' + (d.shortfalls === 1 ? ' has' : 's have') + ' a source that was reduced, cancelled or is short of stock. They are marked on the calendar; edit or remove them.</div>' : '') + '</div>';
    $('#wk-ver', root).innerHTML = d.is_latest ? '' : '<div class="banner warn">You are viewing <b>version ' + d.viewing_version + '</b> of this plan (read only, not the latest). <button class="btn sm" id="wk-latest">Back to the latest version (V' + d.version + ')</button></div>';
    $('#wk-prev', root).onclick = () => load(plnAdd(d.week_start, -7)); $('#wk-next', root).onclick = () => load(plnAdd(d.week_start, 7)); $('#wk-today', root).onclick = () => load(plnWs(d.today));
    $('#wk-jump', root).onchange = (e) => { if (e.target.value) load(plnWs(e.target.value)); };
    const sb = $('#wk-submit', root); if (sb) sb.onclick = () => submitPlan(d); const rb = $('#wk-revise', root); if (rb) rb.onclick = () => (d.dept === 'Resin' ? reviseModal(d) : reviseDeptModal(d));
    const lb = $('#wk-latest', root); if (lb) lb.onclick = () => load(d.week_start, null);
    const ab = $('#wk-addalloc', root); if (ab) ab.onclick = () => openAdd({});
    $('#wk-csv', root).onclick = () => prrCsv('weekly-plan-' + d.dept.toLowerCase() + '-' + d.week_start, planMatrix(d)); $('#wk-share', root).onclick = () => sharePlan(d);
    $('#wk-grid', root).innerHTML = gridHtml(d, edit);
    $$('[data-add]', root).forEach((b) => { b.onclick = () => { const p = b.dataset.add.split('|'); openAdd({ date: p[0], shift: p[1], line: Number(p[2]) }); }; });
    $$('[data-chip]', root).forEach((b) => { b.onclick = () => allocView(d, d.allocations.filter((a) => a.alloc_id === b.dataset.chip)[0], edit); });
    $$('[data-edit]', root).forEach((b) => { b.onclick = () => plnAllocEdit(d.allocations.filter((a) => a.alloc_id === b.dataset.edit)[0], reload); });
    $$('[data-move]', root).forEach((b) => { b.onclick = () => plnAllocMove(d.allocations.filter((a) => a.alloc_id === b.dataset.move)[0], reload); });
    drawDay(); drawHo();
  }
  const openAdd = (pre) => (S0.dept === 'Resin' ? plnAllocForm({ pre, done: reload }) : plnDeptForm({ dept: S0.dept, pre, done: reload }));
  const cbm = (n) => (Number(n) ? w2(n) : '<span class="muted">—</span>');
  /* The board: shift labels span their lines, one card per allocation (any number per cell), totals derived from the allocations. */
  function gridHtml(d, edit) {
    const t = d.totals, tp = d.totals_pcs || { cells: {}, rows: {}, shift_day: {}, shift: {}, day: {}, week: 0 }, today = d.today, dp = d.dept, rs = dp === 'Resin', multi = PLD[dp].lines.length > 1, nLab = multi ? 2 : 1;
    const pz = (n) => (!rs && Number(n) ? '<small>' + pkInt(n) + ' pcs</small>' : '');
    const card = (a) => {
      const done = rs ? a.executed_cbm : a.executed_pcs, left = rs ? a.remaining_cbm : (a.pcs || 0) - (a.executed_pcs || 0), bad = a.source_status && a.source_status !== 'OK';
      const st = a.order_cancelled ? ['Order cancelled', 'crit'] : bad ? ['Check source', 'warn'] : done > 0 && left <= 1e-9 ? ['Done', 'ok'] : done > 0 ? ['In progress', 'prog'] : ['Planned', ''];
      const mat = rs ? [a.resin_type, a.flute ? 'flute ' + a.flute : ''].filter(Boolean).join(' · ') : [a.spec && a.spec.model_name, a.spec && a.spec.pad_type, dp === 'Cutting' && a.spec && a.spec.sizes ? a.spec.sizes.length + ' size' + (a.spec.sizes.length === 1 ? '' : 's') : '', a.source_type ? (PLN_SRC_SHORT[a.source_type] || a.source_type) : ''].filter(Boolean).join(' · ');
      return '<div class="pln-chip wkb-card' + (a.is_stock ? ' stock' : '') + (a.order_cancelled ? ' cancelled' : '') + (done > 0 ? ' made' : '') + (bad ? ' short' : '') + '"><button type="button" class="pln-chip-v" data-chip="' + esc(a.alloc_id) + '" title="' + esc(a.customer_name + (a.order_id ? ' · ' + a.order_id : '') + ' · ' + plnQty(a) + (a.remarks ? ' · ' + a.remarks : '')) + '">' +
        '<span class="so mono">' + esc(a.order_id ? plnSoShort(a.order_id) : 'Stock production') + '</span><span class="who">' + esc((a.is_stock ? 'Stock' : a.customer_name) + (mat && rs ? ' · ' + mat : '')) + '</span>' + (!rs && mat ? '<span class="sub">' + esc(mat) + '</span>' : '') +
        '<span class="q mono">' + (rs ? w2(a.planned_cbm) + ' CBM' : pkInt(a.pcs || 0) + ' pcs · ' + w2(a.planned_cbm) + ' CBM') + '</span>' +
        '<span class="st' + (st[1] ? ' ' + st[1] : '') + '">' + esc(st[0]) + (done > 0 && st[0] !== 'Done' ? ' · ' + (rs ? w2(done) + ' CBM' : pkInt(done) + ' pcs') : '') + '</span>' +
        (rs && !a.is_stock && a.stock_cbm > 0 ? '<span class="sub">Planned for Stock ' + w2(a.stock_cbm) + ' CBM</span>' : '') + (bad ? '<span class="sub warn-t">⚠ ' + esc(a.source_status) + '</span>' : '') + (a.added_in_version > 1 ? '<span class="sub">added in V' + a.added_in_version + '</span>' : '') + '</button>' +
        (edit ? '<span class="wkb-card-a"><button type="button" class="pln-chip-e" data-edit="' + esc(a.alloc_id) + '" aria-label="Edit ' + esc((a.is_stock ? 'Stock' : a.customer_name) + ' ' + (a.order_id || '')) + '">Edit</button>' + (left > 0 ? '<button type="button" class="pln-chip-e" data-move="' + esc(a.alloc_id) + '" aria-label="Move ' + esc((a.is_stock ? 'Stock' : a.customer_name) + ' ' + (a.order_id || '')) + '">Move</button>' : '') + '</span>' : '') + '</div>';
    };
    const head = '<thead><tr><th class="shl">Shift</th>' + (multi ? '<th class="lnl">Line</th>' : '') + d.days.map((x, i) => '<th class="dy' + (x === today ? ' today' : '') + '">' + PLN_DAYS[i] + '<small>' + esc(plnDM(x)) + '</small></th>').join('') + '<th class="rt">Total (CBM)</th></tr></thead>';
    const rows = [];
    d.shifts.forEach((sh) => {
      d.lines.forEach((ln, li) => {
        rows.push('<tr class="wkb-r">' + (li === 0 ? '<th class="shl" rowspan="' + d.lines.length + '"><span class="shn">' + esc(multi || PLD[dp].shifts.length > 1 ? sh + ' Shift' : 'Single Shift') + '</span></th>' : '') + (multi ? '<th class="lnl">Line ' + ln + '</th>' : '') + d.days.map((x) => {
          const list = d.allocations.filter((a) => a.production_date === x && a.shift === sh && a.line_no === ln), c = sh + '|' + ln + '|' + x;
          return '<td class="cell' + (x === today ? ' today' : '') + (x < today ? ' past' : '') + '" data-cell="' + esc(c) + '">' + list.map(card).join('') + (edit ? '<button type="button" class="pln-add" data-add="' + esc(x + '|' + sh + '|' + ln) + '" aria-label="Add ' + esc(PLD[dp].what + ' ' + plnRowLabel(dp, sh, ln) + ' ' + x) + '">+ Add</button>' : '') + '<div class="cell-t">' + (list.length > 1 ? 'Cell total ' + w2(t.cells[c]) + (rs ? '' : ' CBM') : '') + '</div></td>';
        }).join('') + '<td class="rt mono">' + cbm(t.rows[sh + '|' + ln]) + pz(tp.rows[sh + '|' + ln]) + '</td></tr>');
      });
      if (multi) rows.push('<tr class="tot"><th class="lab" colspan="2">' + esc(sh) + ' Total</th>' + d.days.map((x) => '<td class="mono">' + w2(t.shift_day[sh + '|' + x] || 0) + '</td>').join('') + '<td class="rt mono"><b>' + w2(t.shift[sh] || 0) + '</b></td></tr>');
    });
    rows.push('<tr class="grand"><th class="lab" colspan="' + nLab + '">Weekly Total</th>' + d.days.map((x) => '<td class="mono">' + w2(t.day[x] || 0) + (rs ? '' : (tp.day[x] ? '<small>' + pkInt(tp.day[x]) + ' pcs</small>' : '')) + '</td>').join('') + '<td class="rt mono"><b>' + w2(t.week) + ' CBM</b>' + (rs ? '' : '<small>' + pkInt(tp.week) + ' pcs</small>') + '</td></tr>');
    const note = { Resin: 'All quantities are planned block production in CBM. The status line shows what the Daily Resin Report has already recorded for that order and cell.', Cutting: 'Cutting is planned from a Resin allocation in pad sizes. Totals are CBM of pads (pieces below). The status line shows pieces already recorded in the Cutting report.', Packing: 'Packing is planned in pieces from unpacked stock or a Cutting plan. A plan never turns unpacked stock into packed stock; only the Packing report does.', Dispatch: 'Dispatch is planned from packed stock or a Packing plan. Stock leaves only through the Dispatch documentation, never because a dispatch is planned.' }[dp];
    return '<div class="wkb-scroll"><table class="pln-cal wkb ' + (multi ? 'wkb-multi' : 'wkb-single') + '" data-noalign aria-label="Weekly ' + esc(PLD[dp].label) + ' schedule">' + head + '<tbody>' + rows.join('') + '</tbody></table></div><div class="pb small muted wkb-foot">' + note + ' There is no capacity limit: plan as much as needed. Several cards in one box are separate allocations.</div>';
  }

  /* ----- one allocation ----- */
  function allocView(d, a, edit) {
    if (!a) return; const dp = a.dept || 'Resin', rs = dp === 'Resin', hist = (d.revisions || []).filter((r) => r.alloc_id === a.alloc_id), left = rs ? a.remaining_cbm : (a.pcs || 0) - (a.executed_pcs || 0), did = rs ? a.executed_cbm : a.executed_pcs;
    const kv = [['Date', esc(plnDow(a.production_date) + ' ' + plnDMY(a.production_date))], ['Shift', esc(PLD[dp].lines.length > 1 ? a.shift + ' · Line ' + a.line_no : PLD[dp].shifts.length > 1 ? a.shift : 'Single shift')], ['Customer', esc(a.is_stock ? 'Stock' : a.customer_name)], ['Sales order', esc(a.order_id || '—')], ['Priority', esc(a.priority || '—')]];
    if (rs) kv.push(['Planned CBM', '<b>' + w2(a.planned_cbm) + '</b>'], ['Against the order', w2(a.against_order_cbm)], ['Planned for Stock', w2(a.stock_cbm)], ['Produced so far', w2(a.executed_cbm)], ['Still to produce', w2(a.remaining_cbm)], ['Resin type', esc(a.resin_type || '—')], ['Flute', esc(a.flute || '—')]);
    else kv.push(['Planned pieces', '<b>' + pkInt(a.pcs) + '</b>'], ['Planned CBM', w2(a.planned_cbm)], [PLD[dp].doing[0].toUpperCase() + PLD[dp].doing.slice(1) + ' so far', pkInt(a.executed_pcs || 0) + ' pcs'], ['Still to do', pkInt(left) + ' pcs'], ['Material source', esc((PLN_SRC_SHORT[a.source_type] || a.source_type || '—'))], ['Source', esc(a.source_label || '—')], ['Resin type / flute', esc([a.resin_type, a.flute].filter(Boolean).join(' · ') || '—')]);
    if (dp === 'Dispatch') kv.push(['Vehicle / transport', esc(a.vehicle || '—')]);
    kv.push(['Instructions / remarks', esc(a.remarks)]);
    const sizes = dp === 'Cutting' && a.spec && a.spec.sizes ? '<div><b class="small">Pad sizes cut from this block</b><div class="tbl-wrap"><table class="t pln-t"><thead><tr><th>Size</th><th class="num">Pieces</th><th class="num">CBM</th><th>Allocated to</th><th>Note</th></tr></thead><tbody>' + a.spec.sizes.map((z) => '<tr><td>' + plnSizeLine(z) + '</td><td class="num">' + pkInt(z.pieces) + '</td><td class="num">' + w2(z.cbm) + '</td><td>' + esc(z.target_order_id || 'General stock') + '</td><td class="small">' + esc(z.note || '') + (z.ack_diff ? ' (confirmed)' : '') + '</td></tr>').join('') + '</tbody><tfoot><tr><td><b>Pads</b></td><td class="num"><b>' + pkInt(a.pcs) + '</b></td><td class="num"><b>' + w2(a.planned_cbm) + '</b></td><td colspan="2" class="small">+ waste ' + w2(a.waste_cbm) + ' CBM = ' + w2(a.planned_cbm + a.waste_cbm) + ' CBM of the block</td></tr></tfoot></table></div></div>' : '';
    const m = openModal('<div class="dialog-h"><h2>' + esc(a.is_stock ? 'Stock production' : a.customer_name) + '</h2><div class="small muted mono">' + esc(a.alloc_id) + (a.order_id ? ' · ' + esc(a.order_id) : '') + ' · ' + esc(PLD[dp].label) + '</div></div><div class="dialog-b stack"><div class="pln-kv">' + kv.map((p) => rmKv(p[0], p[1])).join('') + '</div>' + sizes +
      (a.source_status && a.source_status !== 'OK' ? '<div class="banner warn"><b>' + esc(a.source_status) + '.</b> ' + esc(a.source_note) + '</div>' : '') + (a.order_cancelled ? '<div class="banner warn">The Sales Order is cancelled. Cancel the remaining plan.</div>' : '') + (a.moved_from ? '<div class="small muted">Moved from allocation ' + esc(a.moved_from) + '.</div>' : '') +
      (hist.length ? '<div><b class="small">History of this allocation</b><ul class="timeline">' + hist.map((h) => '<li><span class="ts">' + fmtTs(h.modified_at) + '</span><span><b>V' + h.plan_version + '</b> · ' + esc(h.summary) + ' <span class="muted">(' + esc(h.reason) + ' · ' + esc(h.modified_by) + ')</span></span></li>').join('') + '</ul></div>' : '') + '</div>' +
      '<div class="dialog-f"><button class="btn" data-close>Close</button>' + (edit ? '<button class="btn" id="av-edit">Edit</button><button class="btn" id="av-move"' + (left > 0 ? '' : ' disabled') + '>Move / reschedule</button><button class="btn danger" id="av-cancel"' + (left > 0 ? '' : ' disabled') + '>' + (did > 0 ? 'Cancel remaining' : 'Remove') + '</button>' : '') + '</div>', { wide: dp === 'Cutting' });
    if (edit) { $('#av-edit', m.el).onclick = () => { m.close(); plnAllocEdit(a, reload); }; $('#av-move', m.el).onclick = () => { m.close(); plnAllocMove(a, reload); }; $('#av-cancel', m.el).onclick = () => { m.close(); plnAllocCancel(a, reload); }; }
  }

  /* ----- submit ----- */
  function submitPlan(d) {
    const late = d.status === 'Overdue';
    const m = openModal('<div class="dialog-h"><h2>Submit weekly plan · ' + esc(PLD[d.dept].label) + '</h2></div><div class="dialog-b stack"><div class="small">Week ' + d.week_no + ' · ' + esc(plnDM(d.week_start)) + ' – ' + esc(plnDMY(d.week_end)) + ' · <b>' + w2(d.totals.week) + ' CBM</b> planned across ' + d.allocations.length + ' allocation' + (d.allocations.length === 1 ? '' : 's') + '.</div>' +
      (late ? '<div class="banner warn">The Friday deadline (' + esc(plnDow(d.deadline_date) + ' ' + plnDM(d.deadline_date)) + ') has passed. The plan will be recorded as submitted late.</div>' : '') +
      '<div class="small muted">Submitting records this as <b>version 1</b>. It does not lock the plan: you can keep editing and every change becomes a new version with a reason.</div><div class="small crit-t" id="sp-err" role="alert"></div></div><div class="dialog-f"><button class="btn" data-close>Not yet</button><button class="btn primary" id="sp-ok">Submit plan</button></div>');
    $('#sp-ok', m.el).onclick = async () => { try { await api('plan.week.submit', { dept: d.dept, week_start: d.week_start, expected_edit_seq: d.edit_seq }); m.close(); toast('Weekly plan submitted (version 1).'); reload(); } catch (e) { $('#sp-err', m.el).textContent = plnErr(e); if (e.code === 'CONFLICT') reload(); } };
  }
  /* ----- Revise Weekly Plan: several changes saved together as one new version with one reason ----- */
  function reviseModal(d) {
    const orders = d.orders; let newN = 0;
    const m = openModal('<div class="dialog-h"><h2>Revise weekly plan</h2><div class="small muted">Week ' + d.week_no + ' · currently version V' + d.version + '. Everything you change here is saved together as <b>V' + (d.version + 1) + '</b> of the same plan (' + esc(d.plan_id) + ').</div></div><div class="dialog-b stack">' +
      '<div class="banner crit" id="rv-err" hidden></div><div class="banner small">Only the part not yet produced can change: the planned CBM of a cell cannot go below what the Daily Resin Report has recorded for it. Dates in the past cannot be used.</div><div class="tbl-wrap"><table class="t pln-t" id="rv-t"><thead><tr><th>Customer / Sales Order</th><th>Date</th><th>Shift</th><th>Line</th><th class="num">Planned CBM</th><th class="num">Produced</th><th>Remove</th></tr></thead><tbody></tbody></table></div>' +
      '<div><button class="btn sm" id="rv-add">+ Add another order</button></div>' + fld('Reason for this revision', 'reason', '', { req: true, type: 'textarea', rows: 2, max: 500, ph: 'For example: delivery delayed, customer asked for more, machine down' }) + '</div>' +
      '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rv-ok">Save revision V' + (d.version + 1) + '</button></div>', { wide: true, locked: true });
    const tb = $('#rv-t tbody', m.el), shifts = d.shifts, lines = d.lines;
    const sel = (cls, opts, cur) => '<select class="' + cls + '">' + opts.map((o) => '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';
    d.allocations.forEach((a) => {
      const tr = document.createElement('tr'); tr.dataset.aid = a.alloc_id; tr.dataset.ver = a.version; tr.dataset.ex = a.executed_cbm; tr.dataset.orig = JSON.stringify([a.production_date, a.shift, a.line_no, a.planned_cbm]);
      tr.innerHTML = '<td>' + esc(a.is_stock ? 'Stock production' : a.customer_name) + (a.order_id ? '<div class="small muted mono">' + esc(a.order_id) + '</div>' : '') + '</td><td><input type="date" class="rv-d" value="' + esc(a.production_date) + '"' + (a.executed_cbm > 0 ? ' disabled title="Production has started in this cell. Use Move to shift only the remainder."' : '') + '></td><td>' + sel('rv-s', shifts.map((s) => [s, s]), a.shift).replace('<select', '<select' + (a.executed_cbm > 0 ? ' disabled' : '')) + '</td><td>' + sel('rv-l', lines.map((l) => [l, 'Line ' + l]), a.line_no).replace('<select', '<select' + (a.executed_cbm > 0 ? ' disabled' : '')) + '</td>' +
        '<td class="num"><input type="number" class="rv-c" min="' + a.executed_cbm + '" step="0.001" value="' + a.planned_cbm + '"></td><td class="num">' + plnC(a.executed_cbm) + '</td><td>' + (a.executed_cbm > 0 ? '<span class="muted small">Reduce to produced</span>' : '<input type="checkbox" class="rv-x" aria-label="Remove this allocation">') + '</td>';
      tb.appendChild(tr);
    });
    if (!d.allocations.length) tb.innerHTML = '<tr class="rv-empty"><td colspan="7" class="muted">No allocations yet. Add one below.</td></tr>';
    $('#rv-add', m.el).onclick = () => {
      const e0 = $('.rv-empty', tb); if (e0) e0.remove(); const tr = document.createElement('tr'); tr.className = 'rv-new'; tr.dataset.n = ++newN;
      tr.innerHTML = '<td><select class="rv-o"><option value="">Select Sales Order…</option><option value="__stock">Stock production (no order)</option>' + orders.map((o) => '<option value="' + esc(o.order_id) + '">' + esc(o.order_id + ' · ' + o.customer_name + ' · to plan ' + w2(o.unplanned_cbm)) + '</option>').join('') + '</select></td><td><input type="date" class="rv-d" min="' + esc(d.today) + '"></td><td>' + sel('rv-s', shifts.map((s) => [s, s]), 'Day') + '</td><td>' + sel('rv-l', lines.map((l) => [l, 'Line ' + l]), 1) + '</td><td class="num"><input type="number" class="rv-c" min="0" step="0.001" value=""></td><td class="num">—</td><td><button class="btn sm" type="button" aria-label="Discard this new row">×</button></td>';
      $('button', tr).onclick = () => tr.remove(); tb.appendChild(tr);
    };
    $('#rv-ok', m.el).onclick = async () => {
      const ops = [], map = [];
      $$('tr[data-aid]', tb).forEach((tr) => {
        const o0 = JSON.parse(tr.dataset.orig), x = $('.rv-x', tr), ex = Number(tr.dataset.ex), nd = $('.rv-d', tr).value, ns = $('.rv-s', tr).value, nl = Number($('.rv-l', tr).value), nc = Number($('.rv-c', tr).value);
        if (x && x.checked) { ops.push({ op: 'cancel', alloc_id: tr.dataset.aid, expected_version: Number(tr.dataset.ver) }); map.push(tr); return; }
        if (nd !== o0[0] || ns !== o0[1] || nl !== o0[2] || nc !== o0[3]) { ops.push({ op: 'edit', alloc_id: tr.dataset.aid, production_date: nd, shift: ns, line_no: nl, planned_cbm: nc, expected_version: Number(tr.dataset.ver) }); map.push(tr); } void ex;
      });
      $$('tr.rv-new', tb).forEach((tr) => {
        const o = $('.rv-o', tr).value; if (!o && !$('.rv-c', tr).value) return;
        ops.push(Object.assign({ op: 'add', production_date: $('.rv-d', tr).value, shift: $('.rv-s', tr).value, line_no: Number($('.rv-l', tr).value), planned_cbm: $('.rv-c', tr).value, client_rid: plnNewRid() }, o === '__stock' ? { is_stock: true } : { order_id: o })); map.push(tr);
      });
      const box = $('#rv-err', m.el); box.hidden = true; $$('.bad', m.el).forEach((x) => x.classList.remove('bad'));
      if (!ops.length) { box.hidden = false; box.textContent = 'You have not changed anything yet.'; return; }
      try { const r = await api('plan.week.revise', { dept: 'Resin', week_start: d.week_start, reason: val(m.el, 'reason'), expected_edit_seq: d.edit_seq, ops }); m.close(); toast('Plan revised: now version V' + (r.plans[0] ? r.plans[0].version : d.version + 1) + '.'); reload(); }
      catch (e) {
        const msgs = []; (e.details || []).forEach((x) => { const mm = /^ops\[(\d+)\]\.(\w+)/.exec(x.path || ''); if (mm && map[+mm[1]]) { const tr = map[+mm[1]], inp = mm[2] === 'planned_cbm' ? $('.rv-c', tr) : mm[2] === 'production_date' ? $('.rv-d', tr) : mm[2] === 'order_id' ? $('.rv-o', tr) : null; if (inp) inp.classList.add('bad'); msgs.push('Row ' + (+mm[1] + 1) + ': ' + x.message); } else if (x.path === 'reason') { showErrors(m.el, [x]); } else msgs.push(x.message); });
        box.hidden = false; box.textContent = msgs.length ? msgs.join(' ') : (e.details ? 'Please correct the highlighted fields.' : e.message); if (e.code === 'CONFLICT') { box.textContent += ' The plan was reloaded.'; reload(); }
      }
    };
  }

  /* ----- Revise Weekly Plan for Cutting, Packing and Dispatch: date / shift / pieces / removal of several allocations saved together as one new version ----- */
  function reviseDeptModal(d) {
    const dp = d.dept, cf = PLD[dp], cut = dp === 'Cutting';
    const m = openModal('<div class="dialog-h"><h2>Revise weekly plan · ' + esc(cf.label) + '</h2><div class="small muted">Week ' + d.week_no + ' · currently version V' + d.version + '. Everything you change here is saved together as <b>V' + (d.version + 1) + '</b> of the same plan (' + esc(d.plan_id) + ').</div></div><div class="dialog-b stack">' +
      '<div class="banner crit" id="rv-err" hidden></div><div class="banner small">Only what is not yet ' + esc(cf.doing) + ' can change: pieces cannot go below what the ' + esc(cf.label) + ' report has already recorded. ' + (cut ? 'Sizes of a cutting allocation are changed with Edit on its card; here you can reschedule or remove it. ' : '') + 'To add an allocation use Add Allocation.</div>' +
      '<div class="tbl-wrap"><table class="t pln-t" id="rv-t"><thead><tr><th>Customer / Sales Order</th><th>Source</th><th>Date</th>' + (cf.shifts.length > 1 ? '<th>Shift</th>' : '') + '<th class="num">Pieces</th><th class="num">Done</th><th>Remove</th></tr></thead><tbody></tbody></table></div>' +
      fld('Reason for this revision', 'reason', '', { req: true, type: 'textarea', rows: 2, max: 500, ph: 'For example: delivery delayed, customer asked for more, machine down' }) + '</div>' +
      '<div class="dialog-f"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rv-ok">Save revision V' + (d.version + 1) + '</button></div>', { wide: true, locked: true });
    const tb = $('#rv-t tbody', m.el);
    if (!d.allocations.length) tb.innerHTML = '<tr><td colspan="7" class="muted">No allocations in this plan.</td></tr>';
    d.allocations.forEach((a) => {
      const tr = document.createElement('tr'); tr.dataset.aid = a.alloc_id; tr.dataset.ver = a.version; tr.dataset.orig = JSON.stringify([a.production_date, a.shift, a.pcs || 0]); const done = (a.executed_pcs || 0) > 0;
      tr.innerHTML = '<td>' + esc(a.is_stock ? 'Stock' : a.customer_name) + (a.order_id ? '<div class="small muted mono">' + esc(a.order_id) + '</div>' : '') + '</td><td class="small">' + esc(PLN_SRC_SHORT[a.source_type] || a.source_type || '—') + '</td><td><input type="date" class="rv-d" value="' + esc(a.production_date) + '"' + (done ? ' disabled title="Work has started on this day. Use Move to shift only the remainder."' : '') + '></td>' +
        (cf.shifts.length > 1 ? '<td><select class="rv-s"' + (done ? ' disabled' : '') + '>' + cf.shifts.map((s) => '<option' + (s === a.shift ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></td>' : '') +
        '<td class="num">' + (cut ? pkInt(a.pcs) : '<input type="number" class="rv-c" min="' + (a.executed_pcs || 1) + '" step="1" value="' + a.pcs + '">') + '</td><td class="num">' + plnC(a.executed_pcs) + '</td><td>' + (done ? '<span class="muted small">Reduce to done</span>' : '<input type="checkbox" class="rv-x" aria-label="Remove this allocation">') + '</td>';
      tb.appendChild(tr);
    });
    $('#rv-ok', m.el).onclick = async () => {
      const ops = [], map = [];
      $$('tr[data-aid]', tb).forEach((tr) => {
        const o0 = JSON.parse(tr.dataset.orig), x = $('.rv-x', tr), nd = $('.rv-d', tr).value, sEl = $('.rv-s', tr), ns = sEl ? sEl.value : o0[1], cEl = $('.rv-c', tr), nc = cEl ? Number(cEl.value) : o0[2];
        if (x && x.checked) { ops.push({ op: 'cancel', dept: dp, alloc_id: tr.dataset.aid, expected_version: Number(tr.dataset.ver) }); map.push(tr); return; }
        if (nd !== o0[0] || ns !== o0[1] || nc !== o0[2]) { const op = { op: 'edit', dept: dp, alloc_id: tr.dataset.aid, production_date: nd, shift: ns, expected_version: Number(tr.dataset.ver) }; if (!cut && nc !== o0[2]) op.pcs = nc; ops.push(op); map.push(tr); }
      });
      const box = $('#rv-err', m.el); box.hidden = true; $$('.bad', m.el).forEach((x) => x.classList.remove('bad'));
      if (!ops.length) { box.hidden = false; box.textContent = 'You have not changed anything yet.'; return; }
      try { const r = await api('plan.week.revise', { dept: dp, week_start: d.week_start, reason: val(m.el, 'reason'), expected_edit_seq: d.edit_seq, ops }); m.close(); toast('Plan revised: now version V' + (r.plans[0] ? r.plans[0].version : d.version + 1) + '.'); reload(); }
      catch (e) {
        const msgs = []; (e.details || []).forEach((x) => { const mm = /^ops\[(\d+)\]\.(\w+)/.exec(x.path || ''); if (mm && map[+mm[1]]) { const tr = map[+mm[1]], inp = mm[2] === 'pcs' ? $('.rv-c', tr) : mm[2] === 'production_date' ? $('.rv-d', tr) : null; if (inp) inp.classList.add('bad'); msgs.push('Row ' + (+mm[1] + 1) + ': ' + x.message); } else if (x.path === 'reason') { showErrors(m.el, [x]); } else msgs.push(x.message); });
        box.hidden = false; box.textContent = msgs.length ? msgs.join(' ') : (e.details ? 'Please correct the highlighted fields.' : e.message); if (e.code === 'CONFLICT') { box.textContent += ' The plan was reloaded.'; reload(); }
      }
    };
  }

  /* ----- revision history, versions ----- */
  async function history() {
    const d = S0.d; let r; try { r = await api('plan.week.revisions', { dept: d.dept, week_start: d.week_start }); } catch (e) { toast(plnErr(e), 'err'); return; }
    const verStatus = (v) => (v.version === 1 ? (d.submitted_late ? 'Submitted (late)' : 'Submitted') : 'Revised');
    const m = openModal('<div class="dialog-h"><h2>Revision history · ' + esc(PLD[d.dept].label) + '</h2><div class="small muted">Week ' + d.week_no + ' · ' + esc(d.plan_id) + '. Every version is kept; nothing is overwritten. The Friday deadline applies to the first submission only; later revisions are recorded as revisions, never as on-time submissions.</div></div><div class="dialog-b stack">' +
      (r.versions.length ? '<div class="tbl-wrap"><table class="t pln-t"><thead><tr><th>Version</th><th>Status</th><th>Saved</th><th>By</th><th>Reason</th><th>What changed</th><th></th></tr></thead><tbody>' + r.versions.slice().reverse().map((v) => '<tr><td><b>V' + v.version + '</b>' + (v.version === 1 ? ' <span class="muted small">original</span>' : '') + (v.version === d.version ? ' <span class="pill ok">latest</span>' : '') + '</td><td>' + esc(verStatus(v)) + '</td><td>' + esc(fmtTs(v.at)) + '</td><td>' + esc(v.by) + '</td><td>' + esc(v.reason) + '</td><td class="small">' + esc(v.summary) + '</td><td class="pln-act"><button class="btn sm" data-view="' + v.version + '">View</button><button class="btn sm" data-prt="' + v.version + '">Print</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="muted">This plan has not been submitted yet (status: ' + esc(d.status) + '), so there are no versions. The first version is created when the plan is submitted.</div>') +
      (r.revisions.length ? '<div><b class="small">Every change</b></div><div class="tbl-wrap"><table class="t pln-t"><thead><tr><th>Version</th><th>Allocation</th><th>Sales Order</th><th>Change</th><th>Previous</th><th>Revised</th><th>Reason</th><th>Modified by</th><th>Date and time</th></tr></thead><tbody>' + r.revisions.map((x) => {
        const o = x.orig_date ? plnDM(x.orig_date) + ' ' + x.orig_shift + (d.dept === 'Resin' ? ' L' + x.orig_line : '') + ' · ' + w2(x.orig_cbm) + ' CBM' : '—', n = x.new_date ? plnDM(x.new_date) + ' ' + x.new_shift + (d.dept === 'Resin' ? ' L' + x.new_line : '') + ' · ' + w2(x.new_cbm) + ' CBM' : '—';
        return '<tr><td>V' + x.plan_version + '</td><td class="mono small">' + esc(x.alloc_id || '—') + '</td><td class="mono small">' + esc(x.order_id || '—') + '</td><td>' + esc(x.change_type) + '<div class="small muted">' + esc(x.summary) + '</div></td><td class="small">' + esc(o) + '</td><td class="small">' + esc(n) + '</td><td>' + esc(x.reason) + '</td><td>' + esc(x.modified_by) + '</td><td>' + esc(fmtTs(x.modified_at)) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '') + '</div><div class="dialog-f"><button class="btn" data-close>Close</button></div>', { wide: true });
    $$('[data-view]', m.el).forEach((b) => { b.onclick = () => { m.close(); load(d.week_start, Number(b.dataset.view) === d.version ? null : Number(b.dataset.view)); }; });
    $$('[data-prt]', m.el).forEach((b) => { b.onclick = () => { m.close(); printWeek(Number(b.dataset.prt)); }; });
  }
  $('#wk-hist', root).onclick = history;
  $('#wk-print', root).onclick = () => printWeek(null);
  $('#wk-ho', root).onclick = () => plnHoForm({ dept: S0.dept }, () => drawHo());

  /* ----- print the weekly plan: latest saved version by default, any earlier version from the history ----- */
  async function printWeek(ver) {
    const d0 = S0.d; let d; try { d = (ver && ver !== d0.version) ? await api('plan.week.get', { dept: d0.dept, week_start: d0.week_start, version: ver }) : await api('plan.week.get', { dept: d0.dept, week_start: d0.week_start }); } catch (e) { toast(plnErr(e), 'err'); return; }
    const vs = d.versions || d0.versions || [];
    const m = openModal('<div class="dialog-h"><h2>Print weekly plan · ' + esc(PLD[d0.dept].label) + '</h2></div><div class="dialog-b stack"><div class="pln-pv-bar"><label class="small" for="pw-ver">Version to print</label><select id="pw-ver">' + (vs.length ? vs.slice().reverse().map((v) => '<option value="' + v.version + '"' + (v.version === d.viewing_version ? ' selected' : '') + '>V' + v.version + (v.version === d0.version ? ' (latest saved)' : '') + (v.version === 1 ? ' · original' : '') + ' · ' + esc(fmtTs(v.at)) + '</option>').join('') : '<option value="0">Draft (not yet submitted)</option>') + '</select></div><div class="pln-pv" id="pw-doc"></div></div>' +
      '<div class="dialog-f"><button class="btn" data-close>Close</button><button class="btn primary" id="pw-go">' + icon('print') + 'Print / Save as PDF</button></div>', { wide: true });
    const paint = (dd) => { $('#pw-doc', m.el).innerHTML = weekDoc(dd, d0.version); };
    paint(d);
    $('#pw-ver', m.el).onchange = async (e) => { const v = Number(e.target.value); try { paint(v === d0.version || !v ? await api('plan.week.get', { dept: d0.dept, week_start: d0.week_start }) : await api('plan.week.get', { dept: d0.dept, week_start: d0.week_start, version: v })); } catch (er) { toast(plnErr(er), 'err'); } };
    $('#pw-go', m.el).onclick = () => plnPrint($('#pw-doc', m.el).innerHTML, 'landscape');
  }
  function weekDoc(d, latest) {
    const t = d.totals, tp = d.totals_pcs || { rows: {}, shift_day: {}, shift: {}, day: {}, week: 0 }, dp = d.dept, rs = dp === 'Resin', multi = PLD[dp].lines.length > 1;
    const cell = (x, sh, ln) => d.allocations.filter((a) => a.production_date === x && a.shift === sh && a.line_no === ln).map((a) => '<div class="pc"><span>' + esc(a.is_stock ? 'Stock production' : a.customer_name) + (a.order_id ? ' <i>' + esc(plnSoShort(a.order_id)) + '</i>' : '') + (rs ? (a.resin_type || a.flute ? '<br><i>' + esc([a.resin_type, a.flute ? 'flute ' + a.flute : ''].filter(Boolean).join(' · ')) + '</i>' : '') : plnDetail(a).filter((l) => !/^Resin |^Flute /.test(l)).slice(0, 4).map((l) => '<br><i>' + esc(l) + '</i>').join('')) + '</span><b>' + (rs ? w2(a.planned_cbm) : pkInt(a.pcs || 0) + ' pcs') + (rs ? '' : '<br><i>' + w2(a.planned_cbm) + ' CBM</i>') + '</b></div>').join('');
    const z = (n) => (Number(n) ? w2(n) : '');
    let body = '';
    d.shifts.forEach((sh) => {
      d.lines.forEach((ln) => { body += '<tr><th>' + esc(plnRowLabel(dp, sh, ln)) + '</th>' + d.days.map((x) => '<td>' + cell(x, sh, ln) + '</td>').join('') + '<td class="num"><b>' + z(t.rows[sh + '|' + ln]) + '</b>' + (rs || !tp.rows[sh + '|' + ln] ? '' : '<br>' + pkInt(tp.rows[sh + '|' + ln]) + ' pcs') + '</td></tr>'; });
      if (multi) body += '<tr class="tt"><th>' + esc(sh) + ' Total</th>' + d.days.map((x) => '<td class="num">' + z(t.shift_day[sh + '|' + x]) + '</td>').join('') + '<td class="num"><b>' + z(t.shift[sh]) + '</b></td></tr>';
    });
    body += '<tr class="gt"><th>Weekly Total (CBM)</th>' + d.days.map((x) => '<td class="num">' + z(t.day[x]) + '</td>').join('') + '<td class="num"><b>' + w2(t.week) + '</b></td></tr>';
    if (!rs) body += '<tr class="tt"><th>Total pieces</th>' + d.days.map((x) => '<td class="num">' + (tp.day[x] ? pkInt(tp.day[x]) : '') + '</td>').join('') + '<td class="num"><b>' + pkInt(tp.week) + '</b></td></tr>';
    const old = d.viewing_version && d.version && d.viewing_version !== latest;
    return '<div class="printdoc pln-doc land"><div class="ph-top"><div class="co"><b>VGS Industries</b><div>Weekly Production Plan · ' + esc(PLD[dp].label) + (rs ? ' (block production, CBM)' : ' (pieces and CBM)') + '</div></div><div class="so"><div class="id">Week ' + d.week_no + ' · ' + esc(plnDM(d.week_start)) + ' – ' + esc(plnDMY(d.week_end)) + '</div>' +
      '<div class="small">Plan ' + esc(d.plan_id) + ' · ' + (d.viewing_version ? '<b>Version V' + d.viewing_version + '</b>' + (old ? ' (superseded; latest is V' + latest + ')' : ' (latest saved)') : '<b>Draft, not yet submitted</b>') + '</div><div class="small">Last revised: ' + (d.last_revised_at ? esc(fmtTs(d.last_revised_at)) + ' by ' + esc(d.last_revised_by) : '—') + '</div></div></div>' +
      '<table class="pln-pt"><thead><tr><th>' + (multi ? 'Shift / Line' : 'Shift') + '</th>' + d.days.map((x, i) => '<th>' + PLN_DAYS[i] + '<br>' + esc(plnDM(x)) + '</th>').join('') + '<th>Total</th></tr></thead><tbody>' + body + '</tbody></table>' +
      '<div class="small">Several orders in one box are separate allocations. This is a plan; actual work is recorded in the department reports and physical material movement is confirmed on the floor.</div>' +
      '<div class="sign"><div><b>' + esc(d.last_revised_by || d.created_by || '') + '</b><br>Prepared By</div><div>&nbsp;<br>' + esc(PLD[dp].sign) + '</div></div></div>';
  }

  /* ----- CSV and share of the latest department plan ----- */
  function planMatrix(d) {
    const rs = d.dept === 'Resin', m = [['VGS Industries · Weekly Production Plan · ' + PLD[d.dept].label], ['Plan', d.plan_id, 'Week', d.week_no, plnDMY(d.week_start) + ' - ' + plnDMY(d.week_end), 'Version', d.viewing_version ? 'V' + d.viewing_version : 'Draft', 'Status', d.status], [],
      ['Date', 'Day', 'Shift', 'Line', 'Customer', 'Sales Order', 'Planned CBM', rs ? '' : 'Planned pcs', 'Source', 'Details', 'Priority', 'Remarks']];
    d.allocations.slice().sort((a, b) => cmpStr(a.production_date + a.shift + a.line_no, b.production_date + b.shift + b.line_no)).forEach((a) => m.push([a.production_date, plnDow(a.production_date), a.shift, PLD[d.dept].lines.length > 1 ? a.line_no : '', a.is_stock ? 'Stock' : a.customer_name, a.order_id, a.planned_cbm, rs ? '' : a.pcs, a.source_label || '', plnDetail(a).join(' | '), a.priority, a.remarks]));
    m.push([], ['Total', '', '', '', '', '', d.totals.week, rs ? '' : (d.totals_pcs || {}).week]); return m;
  }
  const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  async function sharePlan(d) {
    const lines = planMatrix(d).slice(3).map((r) => r.filter((x) => x !== '' && x !== undefined).join(' · ')).join('\n');
    const txt = 'VGS Industries · ' + PLD[d.dept].label + ' · Week ' + d.week_no + ' · ' + d.plan_id + (d.viewing_version ? ' V' + d.viewing_version : ' (draft)') + '\n' + lines;
    if (!navigator.share) { try { await navigator.clipboard.writeText(txt); toast('Plan summary copied. Paste it into WhatsApp or e-mail.'); } catch (e) { toast('Sharing is not available here. Use Download.', 'err'); } return; }
    try { await navigator.share({ title: 'VGS ' + PLD[d.dept].label + ' weekly plan ' + d.plan_id, text: 'VGS Industries · ' + PLD[d.dept].label + ' · Week ' + d.week_no + ' · ' + d.plan_id + (d.viewing_version ? ' V' + d.viewing_version : ' (draft)') + '\n' + lines }); } catch (e) { if (e && e.name !== 'AbortError') toast('Sharing is not available here. Use Download plan (CSV).', 'err'); }
  }

  /* ----- Daily Plan, built from the latest saved weekly plan (an earlier version can be chosen) ----- */
  async function drawDay() {
    const host = $('#wk-day', root); if (!host) return; const d = S0.d; let g;
    try { g = await api('plan.day.get', { dept: d.dept, date: S0.day, version: S0.dver && S0.dver !== d.version ? S0.dver : undefined }); } catch (e) { host.innerHTML = '<div class="banner crit">' + esc(plnErr(e)) + '</div>'; return; }
    if (!root.isConnected || !$('#wk-day', root) || g.date !== S0.day || g.dept !== S0.dept) return;
    const rs = g.dept === 'Resin', vs = d.versions || [];
    const rowsHtml = []; g.shifts.forEach((sh) => {
      const rs0 = g.rows.filter((r) => r.shift === sh); rs0.forEach((r, i) => rowsHtml.push('<tr><td>' + (i === 0 ? '<b>' + esc(PLD[g.dept].shifts.length > 1 ? sh : 'Single shift') + '</b>' : '') + '</td>' + (PLD[g.dept].lines.length > 1 ? '<td>Line ' + r.line_no + '</td>' : '') + '<td>' + esc(r.is_stock ? 'Stock production' : r.customer_name) + (r.order_id ? ' <span class="mono small muted">' + esc(r.order_id) + '</span>' : '') + '</td><td class="small">' + plnDetail(r).map(esc).join('<br>') + '</td><td class="num">' + (rs ? w2(r.planned_cbm) : pkInt(r.pcs || 0) + ' pcs<div class="small muted">' + w2(r.planned_cbm) + ' CBM</div>') + '</td><td>' + esc(r.remarks) + '</td></tr>'));
      if (rs0.length && PLD[g.dept].shifts.length > 1) rowsHtml.push('<tr class="tot"><td colspan="' + (PLD[g.dept].lines.length > 1 ? 4 : 3) + '"><b>' + esc(sh) + ' shift total</b></td><td class="num"><b>' + (rs ? w2(g.shift_totals[sh]) : pkInt(g.shift_totals_pcs[sh]) + ' pcs · ' + w2(g.shift_totals[sh]) + ' CBM') + '</b></td><td></td></tr>');
    });
    rowsHtml.push('<tr class="grand"><td colspan="' + (PLD[g.dept].lines.length > 1 ? 4 : 3) + '"><b>Daily total</b></td><td class="num"><b>' + (rs ? w2(g.total_cbm) + ' CBM' : pkInt(g.total_pcs) + ' pcs · ' + w2(g.total_cbm) + ' CBM') + '</b></td><td></td></tr>');
    host.innerHTML = '<section class="panel"><div class="ph"><h3>Daily Plan · ' + esc(PLD[g.dept].label) + '</h3><span class="muted small">Built from the latest saved weekly plan. A planning document, not a department report.</span><span class="grow"></span><button class="btn sm primary" id="dy-print">' + icon('print') + 'Print Daily Plan</button></div><div class="pb"><div class="toolbar"><div class="f"><label for="dy-date">Date</label><input type="date" id="dy-date" value="' + esc(S0.day) + '"></div>' +
      (vs.length > 1 ? '<div class="f"><label for="dy-ver">Plan version</label><select id="dy-ver">' + vs.slice().reverse().map((v) => '<option value="' + v.version + '"' + (v.version === g.version ? ' selected' : '') + '>V' + v.version + (v.version === d.version ? ' (latest)' : '') + '</option>').join('') + '</select></div>' : '') +
      '<div class="pln-daymeta small"><b>' + esc(g.weekday + ' ' + plnDMY(g.date)) + '</b> · ' + (g.exists ? (g.version ? 'Plan V' + g.version + (g.historical ? ' (earlier version)' : '') + ' · last revised ' + esc(fmtTs(g.last_revised_at)) + ' by ' + esc(g.last_revised_by) : 'Plan not yet submitted (draft)') : 'No plan for this week yet') + '</div></div>' +
      (g.rows.length ? '<div class="tbl-wrap"><table class="t pln-t pln-daily"><thead><tr><th>Shift</th>' + (PLD[g.dept].lines.length > 1 ? '<th>Line</th>' : '') + '<th>Customer / Sales Order</th><th>Material and details</th><th class="num">Planned quantity</th><th>Instructions</th></tr></thead><tbody>' + rowsHtml.join('') + '</tbody></table></div>' : '<div class="empty"><b>Nothing is planned for this day</b>Add an allocation to the calendar above.</div>') + '</div></section>';
    $('#dy-date', host).onchange = (e) => { if (!e.target.value) return; S0.day = e.target.value; S0.dver = null; if (plnWs(S0.day) !== S0.ws) load(plnWs(S0.day)); else drawDay(); };
    const vsel = $('#dy-ver', host); if (vsel) vsel.onchange = (e) => { S0.dver = Number(e.target.value); drawDay(); };
    $('#dy-print', host).onclick = () => printDay(g);
  }
  function printDay(g) {
    const rs = g.dept === 'Resin', rows = [];
    g.shifts.forEach((sh) => { const r0 = g.rows.filter((r) => r.shift === sh); r0.forEach((r, i) => rows.push('<tr><td>' + (i === 0 ? '<b>' + esc(PLD[g.dept].shifts.length > 1 ? sh : 'Single shift') + '</b>' : '') + '</td>' + (PLD[g.dept].lines.length > 1 ? '<td>Line ' + r.line_no + '</td>' : '') + '<td>' + esc(r.is_stock ? 'Stock production' : r.customer_name) + (r.order_id ? '<br><small>' + esc(r.order_id) + '</small>' : '') + '</td><td class="small">' + plnDetail(r).map(esc).join('<br>') + '</td><td class="num">' + (rs ? w2(r.planned_cbm) : pkInt(r.pcs || 0) + ' pcs<br><small>' + w2(r.planned_cbm) + ' CBM</small>') + '</td><td>' + esc(r.remarks) + '</td></tr>'));
      if (r0.length && PLD[g.dept].shifts.length > 1) rows.push('<tr class="tt"><td colspan="' + (PLD[g.dept].lines.length > 1 ? 4 : 3) + '"><b>' + esc(sh) + ' shift total</b></td><td class="num"><b>' + (rs ? w2(g.shift_totals[sh]) : pkInt(g.shift_totals_pcs[sh]) + ' pcs · ' + w2(g.shift_totals[sh]) + ' CBM') + '</b></td><td></td></tr>'); });
    const html = '<div class="printdoc pln-doc"><div class="ph-top"><div class="co"><b>VGS Industries</b><div>Daily Plan · ' + esc(PLD[g.dept].label) + '</div></div><div class="so"><div class="id">' + esc(g.weekday + ' ' + plnDMY(g.date)) + '</div><div class="small">' + (g.version ? 'Plan ' + esc(g.plan_id) + ' · <b>Version V' + g.version + '</b>' + (g.historical ? ' (earlier version)' : '') : 'Plan ' + esc(g.plan_id) + ' · <b>Draft, not yet submitted</b>') + '</div><div class="small">Last revised: ' + (g.last_revised_at ? esc(fmtTs(g.last_revised_at)) + ' by ' + esc(g.last_revised_by) : '—') + '</div></div></div>' +
      '<div class="small">' + esc(PLD[g.dept].label) + ' plan for <b>' + esc(plnDMY(g.date)) + '</b>. ' + (PLD[g.dept].shifts.length > 1 ? 'Shifts: ' + g.shifts.join(' and ') + '. ' : 'Single shift. ') + 'This is a planning document; actual work is recorded in the department report.</div>' +
      (g.rows.length ? '<table class="pln-pt pln-dpt"><thead><tr><th>Shift</th>' + (PLD[g.dept].lines.length > 1 ? '<th>Line</th>' : '') + '<th>Customer / Sales Order</th><th>Material and details</th><th>Planned quantity</th><th>Instructions</th></tr></thead><tbody>' + rows.join('') + '<tr class="gt"><td colspan="' + (PLD[g.dept].lines.length > 1 ? 4 : 3) + '"><b>Daily total</b></td><td class="num"><b>' + (rs ? w2(g.total_cbm) + ' CBM' : pkInt(g.total_pcs) + ' pcs · ' + w2(g.total_cbm) + ' CBM') + '</b></td><td></td></tr></tbody></table>' : '<p><b>Nothing is planned for this day.</b></p>') +
      '<div class="sign"><div><b>' + esc(g.prepared_by || '') + '</b><br>Prepared By</div><div>&nbsp;<br>' + esc(PLD[g.dept].sign) + '</div></div></div>';
    const m = openModal('<div class="dialog-h"><h2>Print daily plan · ' + esc(PLD[g.dept].label) + '</h2></div><div class="dialog-b"><div class="pln-pv" id="pd-doc">' + html + '</div></div><div class="dialog-f"><button class="btn" data-close>Close</button><button class="btn primary" id="pd-go">' + icon('print') + 'Print / Save as PDF</button></div>', { wide: true });
    $('#pd-go', m.el).onclick = () => plnPrint($('#pd-doc', m.el).innerHTML, 'portrait');
  }
  const drawHo = () => plnHoPanel($('#wk-ho-panel', root), { dept: () => S0.dept, root });
  await load();
}
