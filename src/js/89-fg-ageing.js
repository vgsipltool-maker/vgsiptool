'use strict';
/* ---------- Finished Goods Department, part 4: Stock Ageing & Dead Stock ----------
   Age is worked out per receipt lot (a cutting batch, or the approved adjustment that found the stock) and counted from its ORIGINAL FG inward date.
   Packing, location transfers and partial dispatch never reset it: dispatch takes the oldest lot first (FIFO) and the lot reference stays on what is left. */
const FGG = { party: '', model: '', type: '', status: '', location: '', age_group: '', q: '', tab: 'age', data: null, tbl: {}, combos: {} };
const fggCls = { Normal: 'fgg-n', Attention: 'fgg-a', Warning: 'fgg-w', Critical: 'fgg-c' };
const FGG_GROUPS = [['0-30', '0–30 days (Normal)'], ['31-60', '31–60 days (Attention)'], ['61-90', '61–90 days (Warning)'], ['91+', '91+ days (Critical)'], ['0-15', '0–15 days'], ['16-30', '16–30 days']];
const FGG_LBL = { Normal: 'Normal (0–30)', Attention: 'Attention (31–60)', Warning: 'Warning (61–90)', Critical: 'Critical (91+)' };
const fggPct = (n, t) => (t > 0 ? (Math.round((n / t) * 1000) / 10).toFixed(1) + '%' : '0.0%');
async function pageFgAgeing(root) {
  const F = FGG; let seq = 0; F.combos = {};
  root.innerHTML = pageHead('Stock Ageing & Dead Stock', 'How long finished goods have been in store, counted from the original FG inward date of each lot. Packing, transfers and location moves never reset the age.',
    '<button class="btn" id="ag-csv" type="button">Export CSV</button><button class="btn primary" id="ag-xls" type="button">Export to Excel</button>') + fgsNote() +
    '<div id="ag-kpi"></div><div class="seg" id="ag-tabs" role="tablist"><button role="tab" data-t="age">Stock Ageing</button><button role="tab" data-t="dead">Dead Stock — 91+ Days</button></div>' +
    '<div class="panel"><div class="pb"><div class="toolbar cn-filters fg-filters" id="ag-f"></div><div class="small crit-t" id="ag-err" role="alert"></div></div></div><div class="panel fg-reg"><div class="ph"><h3 id="ag-title">Stock by receipt lot</h3><span class="muted small" id="ag-count"></span></div><div class="pb" id="ag-note" hidden><div class="banner">Age-based critical stock is a review category. Old stock is not automatically damaged or unsaleable: check it, then sell, rework or write it off through an authorised stock adjustment.</div></div><div id="ag-body"></div>' +
    '<div class="pb small muted">Colours: <span class="fgg-key fgg-n">0–30 days Normal</span> <span class="fgg-key fgg-a">31–60 days Attention</span> <span class="fgg-key fgg-w">61–90 days Warning</span> <span class="fgg-key fgg-c">91+ days Critical</span> · Click a line for the lot detail and movement history.</div></div>';
  $('#ag-f', root).innerHTML = '<div class="f wide"><label for="ag-q">Search</label><input id="ag-q" type="search" placeholder="Party, model, dimensions, lot reference" value="' + esc(F.q) + '" autocomplete="off"></div>' +
    '<div class="f"><label>Party Name</label><div id="agc-party"></div></div><div class="f"><label>Model Name</label><div id="agc-model"></div></div>' +
    '<div class="f"><label for="ag-type">Pad Type</label><select id="ag-type"><option value="">All</option><option>Back</option><option>Side</option></select></div>' +
    '<div class="f"><label for="ag-st">Packed / Non-Packed</label><select id="ag-st"><option value="">All</option><option>Packed</option><option>Non-Packed</option></select></div>' +
    '<div class="f"><label>Stock Location</label><div id="agc-loc"></div></div>' +
    '<div class="f"><label for="ag-g">Age Group</label><select id="ag-g"><option value="">All ages</option>' + FGG_GROUPS.map((g) => '<option value="' + g[0] + '">' + g[1] + '</option>').join('') + '</select></div><div class="f fgs-btns"><button class="btn" id="ag-reset" type="button">Reset Filters</button></div>';
  F.combos.party = fgCombo($('#agc-party', root), { label: 'Party', all: 'All parties', options: [], value: F.party, onChange: (k) => { F.party = k; load(); } });
  F.combos.model = fgCombo($('#agc-model', root), { label: 'Model', all: 'All models', options: [], value: F.model, onChange: (k) => { F.model = k; load(); } });
  F.combos.loc = fgCombo($('#agc-loc', root), { label: 'Location', all: 'All locations', options: [], value: F.location, onChange: (k) => { F.location = k; load(); } });
  const sel = (id, key) => { const el = $('#' + id, root); el.value = F[key]; el.onchange = () => { F[key] = el.value; load(); }; };
  sel('ag-type', 'type'); sel('ag-st', 'status'); sel('ag-g', 'age_group');
  $('#ag-q', root).oninput = debounce((e) => { F.q = e.target.value.trim(); load(); }, 250);
  $('#ag-reset', root).onclick = () => { Object.assign(F, { party: '', model: '', type: '', status: '', location: '', age_group: '', q: '' }); ['ag-q', 'ag-type', 'ag-st', 'ag-g'].forEach((i) => { $('#' + i, root).value = ''; }); ['party', 'model', 'loc'].forEach((k) => F.combos[k].fgSet('')); load(); };
  const syncTab = () => { $$('#ag-tabs [data-t]', root).forEach((b) => { b.classList.toggle('on', b.dataset.t === F.tab); b.setAttribute('aria-selected', String(b.dataset.t === F.tab)); }); const g = $('#ag-g', root); g.disabled = F.tab === 'dead'; if (F.tab === 'dead') g.value = '91+'; else g.value = F.age_group; $('#ag-note', root).hidden = F.tab !== 'dead'; $('#ag-title', root).textContent = F.tab === 'dead' ? 'Dead stock: lots aged 91+ days' : 'Stock by receipt lot'; };
  $$('#ag-tabs [data-t]', root).forEach((b) => b.onclick = () => { F.tab = b.dataset.t; F.tbl.page = 1; syncTab(); if (F.data) draw(); });
  const shown = () => (F.tab === 'dead' ? F.data.rows.filter((r) => r.category === 'Critical') : F.data.rows);
  async function load() {
    const mine = ++seq; let d;
    try { d = await api('fgg.ageing', { party: F.party, model: F.model, type: F.type, status: F.status, location: F.location, age_group: F.age_group, q: F.q }); } catch (e) { if (mine === seq && root.isConnected) $('#ag-err', root).textContent = fgsErr(e); return; }
    if (mine !== seq || !root.isConnected) return; $('#ag-err', root).textContent = ''; F.data = d; const o = d.options;
    F.combos.party.fgSet(F.party, o.parties.map((p) => [p.key, p.name])); F.combos.model.fgSet(F.model, o.models.map((m) => [m, m]));
    F.combos.loc.fgSet(F.location, (o.has_unassigned ? [['__none', 'Unassigned']] : []).concat(o.locations.map((l) => [l.location_id, l.location_name + (l.location_code ? ' (' + l.location_code + ')' : '')]))); draw();
  }
  const COLS = [
    { key: 'batch_ref', label: 'Receipt Lot / Inward Ref', html: (r) => '<span class="mono small">' + esc(r.batch_ref) + '</span>' }, { key: 'inward_date', label: 'Original FG Inward Date', html: (r) => esc(fmtDate(r.inward_date)) },
    { key: 'age_days', label: 'Age (Days)', num: 1, html: (r) => '<b>' + r.age_days + '</b>' }, { key: 'category', label: 'Age Group', html: (r) => '<b>' + esc(FGG_LBL[r.category]) + '</b>' },
    { key: 'party_name', label: 'Party / Customer', html: (r) => (r.party_name === 'General Stock' ? '<span class="fg-gen">General Stock</span>' : esc(r.party_name)) }, { key: 'model_name', label: 'Model', html: (r) => (r.model_name ? esc(r.model_name) : '<span class="muted">—</span>') },
    { key: 'length_mm', label: 'Pad Dimensions (mm)', html: (r) => fgsDims(r) }, { key: 'distributor', label: 'Distributor (mm)', html: (r) => fgDist(r.distributor) }, { key: 'component', label: 'Pad Type' },
    { key: 'flute', label: 'Flute', html: (r) => (r.flute ? esc(r.flute) : '<span class="muted">—</span>') }, { key: 'bucket', label: 'Packed / Non-Packed' },
    { key: 'location_name', label: 'Stock Location', html: (r) => (r.location_id ? esc(r.location_name) : '<span class="muted">Unassigned</span>') },
    { key: 'pcs', label: 'Remaining Qty (Pcs)', num: 1, html: (r) => pkInt(r.pcs) }, { key: 'cbm', label: 'Remaining CBM', num: 1, html: (r) => dcN2(r.cbm) },
    { key: 'act', label: 'Action', nosort: 1, html: (r) => '<button class="btn sm" type="button" data-view="' + esc(r.row_id) + '">View Details</button>' }];
  COLS.forEach((c) => { if (!c.nosort) c.sortVal = (r) => r[c.key]; });
  function draw() {
    const d = F.data, k = d.kpi, box = $('#ag-body', root), B = k.buckets, rows = shown(), tp = k.total_pcs;
    const card = (cls, lbl, key) => '<div class="kcard fgg-card ' + cls + '"><span class="dl">' + lbl + '</span><div class="dq"><b>' + pkInt(B[key].pcs) + '</b> <span>pcs</span></div><small class="muted">' + fggPct(B[key].pcs, tp) + ' of inventory · ' + dcN2(B[key].cbm) + ' CBM</small></div>';
    $('#ag-kpi', root).innerHTML = '<div class="kgrid cut-kpis fg-kpis fgg-kpis">' + pkoCard('Total FG Inventory', pkInt(tp), 'pcs', dcN2(k.total_cbm) + ' CBM · as at ' + esc(fmtDate(d.today))) + card('fgg-n', '0–30 days · Normal', 'Normal') + card('fgg-a', '31–60 days · Attention', 'Attention') + card('fgg-w', '61–90 days · Warning', 'Warning') + card('fgg-c', '91+ days · Critical', 'Critical') + '</div>' +
      '<div class="small muted fgg-cum" id="ag-cum">Cumulative thresholds (stock is counted in each that applies, so these overlap): older than 30 days <b>' + pkInt(k.over30_pcs) + '</b> pcs · older than 60 days <b>' + pkInt(k.over60_pcs) + '</b> pcs · older than 90 days <b>' + pkInt(k.over90_pcs) + '</b> pcs. The four cards above never overlap.</div>' +
      (d.unreconciled_pcs ? '<div class="banner crit">Check failed: the lots differ from the Master Stock Register by ' + pkInt(Math.abs(d.unreconciled_pcs)) + ' pcs. Do not rely on this report until this is investigated.</div>' : '');
    $('#ag-count', root).textContent = rows.length + ' lot line' + (rows.length === 1 ? '' : 's') + ' · as at ' + fmtDate(d.today);
    if (!rows.length) { box.innerHTML = rmNone(F.tab === 'dead' ? (F.q || F.party || F.model || F.type || F.status || F.location ? 'No dead stock (91+ days) matches these filters.' : 'There is no stock aged 91 days or more.') : (F.q || F.party || F.model || F.type || F.status || F.location || F.age_group ? 'No stock matches these filters.' : 'There is no finished goods stock in the store.')); return; }
    const t = tableHtml(COLS, rows, { state: F.tbl, pageSize: 50, perOptions: [25, 50, 100], rowAttr: (r) => 'data-rid="' + esc(r.row_id) + '" tabindex="0" class="fgs-click ' + (fggCls[r.category] || '') + '"' });
    const tot = rows.reduce((a, r) => a + r.pcs, 0), cbm = rows.reduce((a, r) => a + r.cbm, 0);
    const tf = '<tfoot><tr>' + COLS.map((c, i) => '<td class="' + (c.num ? 'num' : '') + '">' + (i === 0 ? '<b>Total</b>' : c.key === 'pcs' ? '<b>' + pkInt(tot) + '</b>' : c.key === 'cbm' ? '<b>' + dcN2(cbm) + '</b>' : '') + '</td>').join('') + '</tr></tfoot>';
    box.innerHTML = t.html.replace('class="tbl-wrap"', 'class="tbl-wrap fg-wrap"').replace('<table class="t"', '<table class="t fg-t fg-mt fgg-t"').replace('</tbody></table>', '</tbody>' + tf + '</table>'); bindTable(box, F.tbl, draw);
    $$('tr[data-rid]', box).forEach((tr) => { const open = () => fggBatch(d.rows.filter((r) => r.row_id === tr.dataset.rid)[0]); tr.onclick = open; tr.onkeydown = (e) => { if (e.key === 'Enter') open(); }; });
    $$('[data-view]', box).forEach((b) => b.onclick = (e) => { e.stopPropagation(); fggBatch(d.rows.filter((r) => r.row_id === b.dataset.view)[0]); });
  }
  const head = ['Party', 'Model', 'Pad Type', 'Length (mm)', 'Width (mm)', 'Height (mm)', 'Distributor (mm)', 'Flute', 'Packed / Non-Packed', 'Stock Location', 'Original FG Inward Date', 'Lot Reference', 'Age (Days)', 'Remaining Qty (Pcs)', 'Remaining CBM', 'Age Group'];
  const line = (r) => [r.party_name, r.model_name, r.component, r.length_mm, r.width_mm, r.thickness_mm, r.distributor, r.flute, r.bucket, r.location_id ? r.location_name : 'Unassigned', r.inward_date, r.batch_ref, r.age_days, r.pcs, r.cbm, FGG_LBL[r.category]];
  const sumRows = (d, n) => { const k = d.kpi, B = k.buckets; return [['View', n], ['As at', d.today], ['Total FG inventory (Pcs)', k.total_pcs], ['Total FG inventory (CBM)', dcN2(k.total_cbm)], ...['Normal', 'Attention', 'Warning', 'Critical'].map((c) => [FGG_LBL[c] + ' (Pcs / % / CBM)', B[c].pcs + ' / ' + fggPct(B[c].pcs, k.total_pcs) + ' / ' + dcN2(B[c].cbm)]), ['Older than 30 days, cumulative (Pcs)', k.over30_pcs], ['Older than 60 days, cumulative (Pcs)', k.over60_pcs], ['Older than 90 days, cumulative (Pcs)', k.over90_pcs]]; };
  const vname = () => (F.tab === 'dead' ? 'Dead Stock: 91+ days (review category, not proof of damage)' : 'Stock Ageing');
  $('#ag-csv', root).onclick = () => { const d = F.data; if (!d) return; const rows = shown(); if (!rows.length) return; prrCsv(F.tab === 'dead' ? 'dead-stock-91plus' : 'stock-ageing', [['STOCK AGEING & DEAD STOCK'], ...sumRows(d, vname()), [], head, ...rows.map((r) => line(r).map((v, i) => (i === 14 ? Number(v).toFixed(2) : v)))]); };
  $('#ag-xls', root).onclick = () => { const d = F.data; if (!d) return; const rows = shown(); if (!rows.length) return; const k = d.kpi;
    fgsXlsx((F.tab === 'dead' ? 'dead-stock-' : 'stock-ageing-') + d.today, [{ name: 'Summary', rows: [[fgsB('STOCK AGEING & DEAD STOCK')], ...sumRows(d, vname()).map((r, i) => (i === 2 || i >= 8 ? [r[0], { v: Number(r[1]), s: 3 }] : r))], widths: [48, 34] },
      { name: F.tab === 'dead' ? 'Dead Stock 91+' : 'Ageing', rows: [fgsH(head), ...rows.map((r) => line(r).map((v, i) => (i === 12 || i === 13 ? { v, s: 3 } : i === 14 ? { v, s: 5 } : v))), head.map((h, i) => (i === 0 ? fgsB('Total') : i === 13 ? { v: rows.reduce((a, r) => a + r.pcs, 0), s: 4 } : i === 14 ? { v: Math.round(rows.reduce((a, r) => a + r.cbm, 0) * 100) / 100, s: 5 } : ''))], widths: head.map((h) => Math.max(11, h.length + 2)) }]); };
  syncTab(); await load();
}
async function fggBatch(r) {
  if (!r) return; const dr = prrDrawerShell('Lot ' + r.batch_ref, (r.model_name ? r.model_name + ' · ' : '') + r.party_name, true), ov = dr.el; let b;
  try { b = await api('fgg.batch', { stock_id: r.stock_id, batch_ref: r.batch_ref }); } catch (e) { $('#dr-b', ov).innerHTML = '<div class="banner crit">' + esc(fgsErr(e)) + '</div>'; return; }
  const kv = (a) => '<div class="kv dr-kv wide3">' + a.map((p) => rmKv(p[0], p[1])).join('') + '</div>';
  $('#dr-b', ov).innerHTML = '<div class="fg-drw">' + kv([['Party', esc(b.party_name)], ['Model', b.model_name ? esc(b.model_name) : '—'], ['Pad', esc(b.component) + ' ' + fgsDims(b)], ['Distributor (mm)', fgDist(b.distributor)], ['Flute', b.flute ? esc(b.flute) : '—'], ['Lot source', esc(b.source || '—') + (b.origin_ref ? ' <span class="mono small">' + esc(b.origin_ref) + '</span>' : '')]]) +
    '<div class="kgrid cut-kpis fg-kpis">' + pkoCard('Original FG inward', esc(b.inward_date || '—'), '', 'Age never resets') + pkoCard('Age', String(b.age_days), 'days', esc(b.category)) + pkoCard('Remaining', pkInt(b.remaining_pcs), 'pcs', '') + pkoCard('Remaining CBM', dcN2(b.remaining_cbm), 'CBM', '') + '</div>' +
    '<h3 class="rd-sub">Where this lot is now</h3>' + (b.positions.length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Location</th><th>Status</th><th class="num">Pcs</th></tr></thead><tbody>' + b.positions.map((p) => '<tr><td>' + (p.location_id ? esc(p.location_name) : 'Unassigned') + '</td><td>' + esc(p.bucket) + '</td><td class="num">' + pkInt(p.pcs) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">Nothing of this lot is left in store.</div>') +
    '<h3 class="rd-sub">History of this lot</h3>' + (b.history.length ? '<div class="tbl-wrap"><table class="t pk-t"><thead><tr><th>Date & Time</th><th>Event</th><th>Reference</th><th>Status</th><th>From</th><th>To</th><th class="num">Pcs</th><th>User</th></tr></thead><tbody>' +
      b.history.map((h) => '<tr><td>' + esc(fmtTs(h.ts)) + '</td><td>' + esc(h.type) + '</td><td class="mono small">' + esc(h.ref || '') + '</td><td>' + esc(h.bucket || '') + '</td><td>' + esc(h.from_location || '—') + '</td><td>' + esc(h.to_location || '—') + '</td><td class="num">' + pkInt(h.pcs) + '</td><td>' + esc(h.user || '') + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="muted small">No events.</div>') + '</div>';
}
