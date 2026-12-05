'use strict';
/* ---------- Raw Material: shared helpers (this file, 74-, 76- and 78- belong to the Raw Material module; Sales files do not depend on them) ---------- */
ICONS.rm = '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>';
const RMUI = { meta: null, openReconcile: '', prefillIssue: '' };
async function rmMeta(force) { if (!RMUI.meta || force) RMUI.meta = await api('rm.meta'); return RMUI.meta; }

const rmStats = (items) => '<div class="stats">' + items.map((x) => '<div class="stat"><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b>' + (x[2] ? '<small>' + esc(x[2]) + '</small>' : '') + '</div>').join('') + '</div>';
const rmQty = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 4 });
const RM_PILL = { Active: 'ok', Accepted: 'ok', Posted: 'ok', Issued: 'ok', Verified: 'ok', Allocated: 'ok', Inactive: 'warn', Quarantine: 'warn', 'Awaiting Approval': 'warn', 'Pending Order Allocation': 'warn',
  'Allocation On Hold': 'crit', Rejected: 'crit', Cancelled: 'crit', 'General Issue': '', 'Not applicable': '', 'Not yet checked': '' };
function rmPill(s) {
  s = String(s || ''); let k = RM_PILL[s];
  if (k === undefined) k = /^Overridden/.test(s) ? 'warn' : /^Mismatch|^Batch/.test(s) ? 'crit' : /^Manual/.test(s) ? 'warn' : '';
  return '<span class="pill ' + k + '">' + esc(s || '—') + '</span>';
}
const rmKv = (label, v) => '<div><span>' + esc(label) + '</span>' + (v === '' || v == null ? '<span class="dash">—</span>' : '<div>' + v + '</div>') + '</div>';
const rmNone = (msg) => '<div class="empty"><b>' + esc(msg) + '</b></div>';

/** Copies (preview) or downloads (deployed app) a CSV of the rows currently shown. */
function rmExport(name, cols, rows, fmt) {
  if (fmt === 'xlsx') {   /* real .xlsx with a styled header row; the same rows as the CSV */
    const H = (a) => a.map((v) => ({ v, s: 1 })), num = (v) => (v !== '' && v != null && !isNaN(Number(v)) && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(String(v).trim()) ? Number(v) : v);
    fgsXlsx(name + '-' + new Date().toISOString().slice(0, 10), [{ name: 'Export', rows: [H(cols.map((c) => c.label))].concat(rows.map((r) => cols.map((c) => { const v = c.get ? c.get(r) : r[c.key]; return num(v == null ? '' : v); }))), widths: cols.map((c) => Math.max(12, Math.min(40, String(c.label).length + 6))) }]);
    return;
  }
  const q = (v) => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const csv = [cols.map((c) => q(c.label)).join(',')].concat(rows.map((r) => cols.map((c) => q(c.get ? c.get(r) : r[c.key])).join(','))).join('\n');
  if (window.__PREVIEW) {
    const done = () => toast('Copied ' + rows.length + ' rows as CSV. Paste into a spreadsheet. (Download works in the deployed app.)');
    try { navigator.clipboard.writeText(csv).then(done, () => toast('Copy was blocked by the browser.', 'err')); } catch (e) { toast('Copy was blocked by the browser.', 'err'); }
    return;
  }
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), a = document.createElement('a');
  a.href = url; a.download = name + '-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const RM_ACT = { MATERIAL_CREATE: 'Material registered', SUPPLIER_CREATE: 'Supplier registered', MAPPING_CREATE: 'Material–supplier registered', MAPPING_UPDATE: 'Specification changed', MAPPING_STATUS: 'Status changed',
  MATERIAL_UPDATE: 'Grade changed', MATERIAL_STATUS: 'Status changed', SUPPLIER_UPDATE: 'Supplier details changed', RULE_CREATE: 'Rule added', RULE_UPDATE: 'Rule changed', INWARD_CREATE: 'Inward recorded', RETURN_CREATE: 'Return recorded',
  INWARD_UPDATE: 'Inward edited', QC_DECISION: 'QC decision', INWARD_CANCEL: 'Inward cancelled', ISSUE_CREATE: 'Issue created', ALLOCATION_ADD: 'Order linked', ALLOCATION_REMOVE: 'Order unlinked', ALLOCATION_STATUS: 'Allocation status',
  SPEC_HOLD: 'Specification hold', SPEC_VERIFIED: 'Specification verified', SPEC_OVERRIDE: 'Override approved', ISSUE_RELEASED: 'Released to department', ISSUE_CANCEL: 'Issue cancelled', DEPARTMENTS_CHANGE: 'Departments changed' };
function rmAuditHtml(rows) {
  if (!rows.length) return '<div class="muted small">No history yet.</div>';
  return '<ul class="timeline">' + rows.map((r) => '<li><span class="ts">' + fmtTs(r.timestamp) + '</span><span><b>' + esc(RM_ACT[r.action] || r.action) + '</b> · ' + esc(r.user_name) +
    (r.field ? '<div class="small">' + esc(r.field) + (r.previous_value || r.new_value ? ': <span class="muted">' + esc(r.previous_value || '—') + '</span> → ' + esc(r.new_value || '—') : '') + '</div>' : '') +
    (r.reason ? '<div class="small muted">Reason: ' + esc(r.reason) + '</div>' : '') + '</span></li>').join('') + '</ul>';
}
async function rmAudit(refIds) {
  const parts = await Promise.all([].concat(refIds).filter(Boolean).map((id) => api('rm.audit', { ref_id: id }).then((r) => r.rows, () => [])));
  return [].concat.apply([], parts).sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : b.seq - a.seq));
}

/** Server validation errors for table-style forms: marks the inputs and lists every message in one summary. */
function rmShowErrors(root, sumSel, details, lead) {
  $$('.bad', root).forEach((x) => { if (x.tagName === 'INPUT' || x.tagName === 'SELECT' || x.tagName === 'TEXTAREA') { x.classList.remove('bad'); x.removeAttribute('title'); } });
  clearErrors(root);
  const sum = $(sumSel, root), loose = [];
  (details || []).forEach((d) => {
    const el = $('[data-lp="' + d.path + '"]', root);
    if (el) { el.classList.add('bad'); el.title = d.message; return; }
    const wrap = $('[data-field="' + d.path + '"]', root);
    if (wrap) { wrap.classList.add('bad'); $('.err', wrap).textContent = d.message; } else loose.push(d.message);
  });
  const msgs = (details || []).map((d) => d.message);
  if (sum) { sum.hidden = !msgs.length; sum.innerHTML = msgs.length ? '<b>' + esc(lead || 'Please fix') + ' ' + msgs.length + ' problem' + (msgs.length > 1 ? 's' : '') + ':</b><ul style="margin:4px 0 0 18px;padding:0">' + msgs.slice(0, 12).map((m) => '<li>' + esc(m) + '</li>').join('') + '</ul>' : ''; if (msgs.length) sum.scrollIntoView({ block: 'nearest' }); }
  return loose;
}

/** Spec-check findings, shown as the MATERIAL SPECIFICATION MISMATCH panel. */
function rmFindingsHtml(findings, status) {
  if (!findings || !findings.length) return '';
  const head = { Mismatch: 'MATERIAL SPECIFICATION MISMATCH', Conflict: 'BATCH ORDERS NEED DIFFERENT MATERIAL', Missing: 'SPECIFICATION NOT ON FILE — MANUAL VERIFICATION REQUIRED' }[status] || 'SPECIFICATION FINDINGS';
  const label = { MISMATCH: 'Mismatch', CONFLICT: 'Batch conflict', MISSING: 'Missing' };
  return '<div class="spec-alert ' + (status === 'Missing' ? 'warn' : 'crit') + '"><div class="spec-h">' + esc(head) + '</div><div class="tbl-wrap"><table class="t"><thead><tr><th>Sales order</th><th>Customer</th><th>Model</th><th>Approved material</th><th>Requested material</th><th>Reason</th><th>Required approval</th></tr></thead><tbody>' +
    findings.map((f) => '<tr><td class="mono nowrap">' + esc(f.order_id) + '<div><span class="pill ' + (f.kind === 'MISSING' ? 'warn' : 'crit') + '">' + label[f.kind] + '</span></div></td><td>' + esc(f.customer) + '</td><td>' + esc(f.model) + '<div class="small muted">' + esc(f.sales_requirement) + '</div></td><td>' +
      (f.approved && f.approved.length ? esc(f.approved.join(', ')) : '<span class="muted">none on file</span>') + '</td><td>' + esc(f.requested || '—') + '<div class="small muted">' + esc(f.rm_type) + '</div></td><td>' + esc(f.reason) + '</td><td>' + esc(f.approval) + '</td></tr>').join('') + '</tbody></table></div></div>';
}

/** Small helper: a <select> of options [[value,label]]. */
const rmSel = (attrs, opts, cur, blank) => '<select ' + attrs + '>' + (blank === false ? '' : '<option value="">' + esc(blank || 'Select…') + '</option>') + opts.map((o) => '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';

/* ---------- navigation hooks: the shell reads these, so Sales code never needs to know about this module ---------- */
(window.NAV_MODULES = window.NAV_MODULES || []).push({ key: 'rm', label: 'Raw Material', icon: 'rm', requires: 'rm.meta', home: '#rm/dashboard', items: [
  ['#rm/dashboard', 'RM Dashboard'], ['#settings/opening-stock', 'Opening Stock'], ['#rm/master', 'RM & Supplier Master'], ['#rm/inwards', 'Material Inward'], ['#rm/issues', 'Material Issue'], ['#rm/stock', 'Material Stock'], ['#rm/reconciliation', 'Material Reconciliation']] });
(window.ROUTE_HOOKS = window.ROUTE_HOOKS || []).push((h, pg) => {
  if (!/^rm\//.test(h)) return null;
  const NO = () => { pg.innerHTML = pageHead('Raw Material', '') + '<div class="banner warn">Your role cannot open Raw Material.</div>'; };
  if (!can('rm.meta')) return { nav: '', crumb: 'Raw Material', run: NO };
  let m;
  if (h === 'rm/dashboard') return { nav: 'rm/dashboard', crumb: 'Raw Material › RM Dashboard', run: () => (can('rm.dash') ? pageRmDashboard2(pg) : NO()) };
  if (h === 'rm/requirements') return { nav: 'rm/dashboard', crumb: 'Raw Material › Consumption Standards', run: () => (can('rm.stock.dashboard') ? pageRmRequirements(pg) : NO()) };
  if (h === 'rm/reconciliation') return { nav: 'rm/reconciliation', crumb: 'Raw Material › Material Reconciliation', run: () => pageMaterialReconciliation(pg) };
  if (h === 'rm/stock/batches') return { nav: 'rm/stock', crumb: 'Raw Material › Material Stock › Batch-wise Register', run: () => (can('rm.stock.register') ? pageRmStock(pg) : NO()) };
  if (h === 'rm/stock' || h === 'rm/stock/report' || h === 'rm/stock/location' || h === 'rm/stock/movement' || h === 'rm/stock/low') return { nav: 'rm/stock', crumb: 'Raw Material › Material Stock', run: () => (can('rm.st.report') ? pageMaterialStock(pg, h === 'rm/stock' ? '' : h.slice(9)) : NO()) };
  if (h === 'rm/master') return { nav: 'rm/master', crumb: 'Raw Material › RM & Supplier Master', run: () => pageRmMaster(pg) };
  if (h === 'rm/rules') return { nav: 'rm/master', crumb: 'Raw Material › RM & Supplier Master › Specification rules', run: () => (can('rm.master.list') ? pageRmRules(pg) : NO()) };
  if (h === 'rm/inwards') return { nav: 'rm/inwards', crumb: 'Raw Material › Material Inward', run: () => pageInwardNew(pg) };
  if (h === 'rm/inwards/new') return { nav: 'rm/inwards', crumb: 'Raw Material › Material Inward › New Inward Entry', run: () => (can('rm.in.create') ? pageInwardNew(pg, 'new') : NO()) };
  if (h === 'rm/inwards/register') return { nav: 'rm/inwards', crumb: 'Raw Material › Material Inward › Inward Register', run: () => pageInwardNew(pg, 'register') };
  if ((m = /^rm\/inward\/(MIN-\d{4}-\d{4,})$/.exec(h))) return { nav: 'rm/inwards', crumb: 'Raw Material › Material Inwards › ' + m[1], run: () => pageInwardDetail(pg, m[1]) };
  if (h === 'rm/consumption') return { nav: 'rm/consumption', crumb: 'Raw Material › Material Consumption', run: () => (can('rm.cons.report') ? pageRmConsumption(pg) : NO()) };
  if (h === 'rm/issues') return { nav: 'rm/issues', crumb: 'Raw Material › Material Issue', run: () => pageIssueNew(pg) };
  if (h === 'rm/issues/new') return { nav: 'rm/issues', crumb: 'Raw Material › Material Issue › New Material Issue', run: () => (can('rm.is.create') ? pageIssueNew(pg, 'new') : NO()) };
  if (h === 'rm/issues/register') return { nav: 'rm/issues', crumb: 'Raw Material › Material Issue › Issue Register', run: () => pageIssueNew(pg, 'register') };
  if ((m = /^rm\/issue\/(MIS-\d{4}-\d{4,})$/.exec(h))) return { nav: 'rm/issues', crumb: 'Raw Material › Material Issue › ' + m[1], run: () => pageIssueDetail(pg, m[1]) };
  return null;
});
