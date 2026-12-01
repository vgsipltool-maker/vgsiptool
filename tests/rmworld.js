/* RM Dashboard (Phase 1): store / floor / company stock, period filters, floor reconciliation. node --test tests/rmdash.test.js */
const assert = require('node:assert/strict');
const { boot, orderPayload } = require('./helpers');

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function gstin(state, pan, ent) { const body = state + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; }
const err = (r) => (r.ok ? null : r.error);
const day = (off = 0) => new Date(Date.now() + 330 * 60000 + off * 86400000).toISOString().slice(0, 10);
const SALES_TABS = ['Customers', 'Customer_Banking', 'Customer_Model_Specs', 'Model_Pad_Specs', 'Model_Spec_History', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads', 'Order_Status_History'];
const RM_TABS = ['RM_Master', 'Supplier_Master', 'RM_Supplier_Mapping', 'RM_Inwards', 'RM_Inward_Lines', 'RM_Issues', 'RM_Issue_Lines', 'RM_Stock_Ledger'];
const snap = (t, tabs) => JSON.stringify(tabs.map((n) => t.env.ss.getSheetByName(n).grid));
const PROD_TABS = ['Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations'];

function world(t0) {
  const t = t0 || boot();
  const w = { t, stores: t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'), plan: t.mkUser('Planner One', 'plan@vgs.test', 'Planning'), view: t.mkUser('View Only', 'view@vgs.test', 'Viewer'), sales: t.mkUser('Sales One', 'sales@vgs.test', 'Sales'), admin: t.adminTok };
  const mk = (n, e, g) => ({ supplier_name: n, contact_person: 'Ramesh', phone: '98765 43211', email: e, gstin: g, address: 'Plot 1', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp, spec) => t.ok('rm.master.save', { kind: 'register', rm_type: type, grade, specification: spec || 'Standard spec', ...(typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }) }, w.stores);
  const a = reg('Resin', 'Resin Dura-X', mk('Apex Polymers', 'a@example.com', gstin('06', 'ABCDE1234F', '1'))); w.S1 = a.supplier_id; w.DURA = a.rm_id;
  w.REG = reg('Resin', 'Resin Regular-R', w.S1).rm_id; w.HARD = reg('Hardener', 'Hardener H-40', w.S1).rm_id; w.COL = reg('Colour', 'Colour Green', w.S1).rm_id; w.GLUE = reg('Glue', 'Glue G1', w.S1).rm_id;
  const b = reg('Paper', 'Kraft Paper', mk('Kraft Mills', 'k@example.com', gstin('07', 'PQRSX9876K', '1')), 'Kraft liner 120 GSM'); w.S2 = b.supplier_id; w.PAPER = b.rm_id;
  const inward = (sid, lines) => t.ok('rm.inwards.create', { request_id: t.rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'P', invoice_number: 'I-' + Math.random().toString(36).slice(2, 8), received_by: 'Ramesh', storage_location: 'Main RM Store' }, lines }, w.stores);
  const ln = (rm, batch, pk, q, pt) => ({ rm_id: rm, batch_no: batch, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  inward(w.S1, [ln(w.DURA, 'D-1', 100, 25), ln(w.REG, 'R-1', 20, 25), ln(w.HARD, 'H-1', 10, 10, 'Drum'), ln(w.COL, 'C-1', 10, 5, 'Drum'), ln(w.GLUE, 'G-1', 10, 20, 'Drum')]);
  inward(w.S2, [ln(w.PAPER, 'P-1', 40, 25, 'Roll')]);
  t.ok('rm.issues.create', { request_id: t.rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'SK', received_by: 'FL' },
    lines: [[w.DURA, 'D-1', 40, 25, 'Nug'], [w.REG, 'R-1', 10, 25, 'Nug'], [w.HARD, 'H-1', 5, 10, 'Drum'], [w.COL, 'C-1', 4, 5, 'Drum'], [w.GLUE, 'G-1', 5, 20, 'Drum'], [w.PAPER, 'P-1', 20, 25, 'Roll']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) }, w.stores);
  // floor now holds: Dura 1000, Regular 250, Hardener 50, Colour 20, Glue 100, Paper 500
  t.ok('prod.resin.settings', { lines: ['Line 1', 'Line 2'], reason: 'Initial lines' }, w.plan);
  w.lot = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin', rm_id: rm }, w.admin).lots[0];
  w.floor = (rm) => t.ok('rm.stock.lots', { location: 'Floor:Resin' }, w.admin).lots.filter((l) => !rm || l.rm_id === rm).reduce((s, l) => s + l.qty, 0);
  w.company = () => t.ok('rm.stock.lots', {}, w.admin).lots.filter((l) => /^(Stores|Quarantine|Floor:)/.test(l.location)).reduce((s, l) => s + l.qty, 0);
  w.M = (cat, rm, kg, extra = {}) => ({ category: cat, rm_id: rm, lot_key: w.lot(rm).lot_key, kg, ...extra });
  w.save = (header = {}, materials, o = {}, tok = w.stores) => t.call('prod.resin.save', { request_id: t.rid(), header: { production_date: day(-1), production_line: 'Line 1', shift: 'Day', resin_rm_id: w.DURA, flute: 'E', block_cbm: 10, block_qty: 4, ready_cbm: 9, purpose: 'Stock', internal_ref: '', remarks: '', ...header },
    materials: materials || [w.M('Resin', w.DURA, 100), w.M('Glue', w.GLUE, 20)], allocations: o.allocations || [], ...o.extra }, tok);
  w.mkEntry = (header, materials, o) => { const r = w.save(header, materials, o); assert.ok(r.ok, JSON.stringify(r)); return r.data.entry_id; };
  w.verified = (header, materials, o) => { const id = w.mkEntry(header, materials, o); t.ok('prod.resin.submit', { entry_id: id }, w.stores); t.ok('prod.resin.verify', { entry_id: id }, w.plan); return id; };
  w.report = (p, tok = w.view) => t.ok('prod.resin.report', p, tok);
  return w;
}

module.exports = { world, day };
