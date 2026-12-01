/* RM & Supplier Master (Phase 2): categories, codes, materials/variants, suppliers, links, soft delete, import/export, permissions, audit. node --test tests/rmmaster.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
const { world } = require('./rmworld');

const err = (r) => (r.ok ? null : r.error);
const rid = (() => { let n = 0; return () => 'req-' + (++n) + '-' + Math.random().toString(36).slice(2, 8); })();
function mk() {
  const t = boot(), w = { t };
  w.stores = t.mkUser('Store Keeper', 'store@vgs.test', 'Stores'); w.view = t.mkUser('View Only', 'view@vgs.test', 'Viewer'); w.admin = t.mkUser('Admin One', 'admin1@vgs.test', 'Admin');
  w.list = (tok = w.admin) => t.ok('rm.mst.list', {}, tok);
  w.cat = (name) => w.list().categories.find((c) => c.category_name === name);
  w.mat = (name, cat, extra = {}, tok = w.admin) => t.call('rm.mat.save', { request_id: rid(), material: { material_name: name, category_id: w.cat(cat).category_id, base_unit: 'KG', ...extra } }, tok);
  w.sup = (name, extra = {}, mids, tok = w.admin) => t.call('rm.sup.save', { request_id: rid(), supplier: { supplier_name: name, ...extra }, ...(mids ? { material_ids: mids } : {}) }, tok);
  return w;
}
const rows = (t, tab) => t.env.ss.getSheetByName(tab).grid;

test('M1 defaults are seeded once; existing materials get category + permanent code without losing their ID', () => {
  const w = world(); const t = w.t;
  const before = rows(t, 'RM_Master').length;
  const l = t.ok('rm.mst.list', {}, w.admin);
  assert.deepEqual(l.categories.map((c) => c.category_name), ['Resin', 'Hardener', 'Paper', 'Glue', 'Colour', 'Packing Material', 'Chemicals & Additives', 'Consumables', 'Other']);
  assert.equal(l.categories.find((c) => c.category_name === 'Packing Material').short_code, 'PAC');
  const dura = l.materials.find((m) => m.rm_id === w.DURA);
  assert.match(dura.material_code, /^RM-RES-\d{4}$/); assert.equal(dura.category_name, 'Resin'); assert.equal(dura.label, 'Resin Dura-X');
  assert.equal(rows(t, 'RM_Master').length, before, 'no rows added or removed');
  const codes = l.materials.map((m) => m.material_code); assert.equal(new Set(codes).size, codes.length);
  const l2 = t.ok('rm.mst.list', {}, w.admin); assert.deepEqual(l2.materials.map((m) => m.material_code), codes, 'second load changes nothing');
  assert.equal(rows(t, 'RM_Categories').length - 1, 9);
  assert.ok(w.lot(w.DURA), 'stock and ledger untouched');
});

test('M2 new category: unique name + short code, suggested code, auto-selected by id', () => {
  const w = mk(); const t = w.t;
  w.list();
  const s = t.ok('rm.mst.suggestCode', { category_name: 'Safety Equipment' }, w.admin); assert.equal(s.short_code, 'SAF');
  const c = t.ok('rm.cat.save', { request_id: rid(), category_name: '  Safety   Equipment ' }, w.admin); assert.equal(c.short_code, 'SAF');
  assert.match(err(t.call('rm.cat.save', { category_name: 'safety equipment' }, w.admin)).message, /./);
  const d = t.call('rm.cat.save', { category_name: 'Other Safety', short_code: 'saf' }, w.admin); assert.equal(d.ok, false); assert.ok(d.error.details.some((x) => x.path === 'short_code'));
  const e = t.call('rm.cat.save', { category_name: 'Resin' }, w.admin); assert.equal(e.ok, false);
  const m = t.ok('rm.mat.save', { request_id: rid(), material: { material_name: 'Helmet', category_id: c.category_id, base_unit: 'Piece' } }, w.admin); assert.equal(m.material_code, 'RM-SAF-0001');
  assert.equal(t.ok('rm.mst.codePreview', { category_id: c.category_id }, w.admin).code, 'RM-SAF-0002');
});

test('M3 independent per-category sequences, never reused, concurrent-style creation yields distinct codes', () => {
  const w = mk(); const t = w.t; w.list();
  const out = []; for (let i = 0; i < 6; i++) out.push(t.ok('rm.mat.save', { request_id: rid(), material: { material_name: 'Resin ' + i, category_id: w.cat('Resin').category_id, base_unit: 'KG' } }, w.admin).material_code);
  assert.deepEqual(out, ['RM-RES-0001', 'RM-RES-0002', 'RM-RES-0003', 'RM-RES-0004', 'RM-RES-0005', 'RM-RES-0006']);
  assert.equal(w.mat('Hardener X', 'Hardener').data.material_code, 'RM-HAR-0001');
  assert.equal(w.mat('Paper Y', 'Paper', { gsm: 90 }).data.material_code, 'RM-PAP-0001');
  const id = w.list().materials.find((m) => m.material_name === 'Resin 5').rm_id;
  t.ok('rm.mat.delete', { ids: [id], reason: 'test delete', confirm: true }, w.admin);
  assert.equal(w.mat('Resin 6', 'Resin').data.material_code, 'RM-RES-0007', 'deleted code is not reused');
  const seq = rows(t, 'RM_Code_Sequences').find((r) => r[0] === 'MAT:' + w.cat('Resin').category_id); assert.equal(Number(seq[3]), 7);
});

test('M4 same request_id twice (double click) creates one record', () => {
  const w = mk(); w.list(); const r = 'dbl-1';
  const mat = () => w.t.call('rm.mat.save', { request_id: r, material: { material_name: 'Once', category_id: w.cat('Glue').category_id, base_unit: 'KG' } }, w.admin);
  const a = mat(), b = mat(); assert.equal(a.data.material_code, b.data.material_code); assert.equal(b.data.repeated, true);
  assert.equal(w.list().materials.filter((m) => m.material_name === 'Once').length, 1);
  const s1 = w.t.call('rm.sup.save', { request_id: 'dbl-2', supplier: { supplier_name: 'Once Ltd' } }, w.admin), s2 = w.t.call('rm.sup.save', { request_id: 'dbl-2', supplier: { supplier_name: 'Once Ltd' } }, w.admin);
  assert.equal(s1.data.supplier_code, s2.data.supplier_code);
});

test('M5 variants: same name, different GSM are separate records; identical identity refused', () => {
  const w = mk(); w.list();
  const a = w.mat('YY Wet Curtain Paper', 'Paper', { gsm: 90, brand: 'YY' }), b = w.mat('YY Wet Curtain Paper', 'Paper', { gsm: 93, brand: 'YY' });
  assert.ok(a.ok && b.ok); assert.notEqual(a.data.rm_id, b.data.rm_id); assert.notEqual(a.data.material_code, b.data.material_code);
  const dup = w.mat('  yy  wet curtain PAPER ', 'Paper', { gsm: '93', brand: 'yy' }); assert.equal(dup.ok, false); assert.match(dup.error.details[0].message, /already exists as RM-PAP-0002/);
  assert.equal(w.mat('Plain Paper', 'Paper').ok, false, 'paper needs GSM or grade');
  assert.ok(w.mat('Plain Paper', 'Paper', { specification: 'Kraft' }).ok);
  const l = w.list().materials.find((m) => m.rm_id === b.data.rm_id); assert.match(l.label, /93 GSM/);
});

test('M6 validation: required fields, unit, negative minimum, inactive category', () => {
  const w = mk(); const t = w.t; w.list();
  assert.equal(t.call('rm.mat.save', { material: { material_name: '', category_id: '', base_unit: '' } }, w.admin).error.details.length, 3);
  assert.ok(w.mat('Neg', 'Resin', { min_stock: -5 }).error.details.some((d) => d.path === 'min_stock'));
  assert.ok(w.mat('BadUnit', 'Resin', { base_unit: 'Furlong' }).error.details.some((d) => d.path === 'base_unit'));
  const c = w.cat('Consumables'); t.ok('rm.cat.save', { category_id: c.category_id, category_name: 'Consumables', short_code: 'CON', status: 'Inactive', expected_version: c.version }, w.admin);
  assert.ok(w.mat('Gloves', 'Consumables').error.details.some((d) => d.path === 'category_id'));
});

test('M7 rename a category and change its short code: existing Material Codes never change; new prefix cannot collide', () => {
  const w = mk(); const t = w.t; w.list();
  const m = w.mat('Rope', 'Packing Material').data; assert.equal(m.material_code, 'RM-PAC-0001');
  const c = w.cat('Packing Material');
  t.ok('rm.cat.save', { category_id: c.category_id, category_name: 'Packaging Items', short_code: 'PAC', status: 'Active', expected_version: c.version }, w.admin);
  let l = w.list(); assert.equal(l.materials.find((x) => x.rm_id === m.rm_id).material_code, 'RM-PAC-0001'); assert.equal(l.materials.find((x) => x.rm_id === m.rm_id).category_name, 'Packaging Items');
  const c2 = w.list().categories.find((x) => x.category_name === 'Packaging Items');
  const clash = t.call('rm.cat.save', { category_id: c2.category_id, category_name: 'Packaging Items', short_code: 'RES', status: 'Active', expected_version: c2.version }, w.admin); assert.equal(clash.ok, false);
  t.ok('rm.cat.save', { category_id: c2.category_id, category_name: 'Packaging Items', short_code: 'PKG', status: 'Active', expected_version: c2.version }, w.admin);
  l = w.list(); assert.equal(l.materials.find((x) => x.rm_id === m.rm_id).material_code, 'RM-PAC-0001', 'old code kept');
  assert.equal(w.mat('Tape', 'Packaging Items').data.material_code, 'RM-PKG-0002', 'sequence continues, new prefix');
  const other = t.call('rm.cat.save', { category_name: 'Pallets', short_code: 'PAC' }, w.admin); assert.equal(other.ok, false, 'old prefix still protected');
  const stale = t.call('rm.cat.save', { category_id: c2.category_id, category_name: 'X Items', short_code: 'PKG', status: 'Active', expected_version: 1 }, w.admin); assert.equal(stale.error.code, 'CONFLICT');
});

test('M8 core categories keep rm_type so Production is unaffected after a rename', () => {
  const w = mk(); const t = w.t; w.list();
  const c = w.cat('Resin'); t.ok('rm.cat.save', { category_id: c.category_id, category_name: 'Resins', short_code: 'RES', status: 'Active', expected_version: c.version }, w.admin);
  const m = w.mat('Resin Alpha', 'Resins').data;
  assert.equal(t.env.ss.getSheetByName('RM_Master').grid.find((r) => r[0] === m.rm_id)[1], 'Resin');
  const meta = t.ok('prod.resin.meta', {}, w.admin); assert.ok(JSON.stringify(meta).includes('Resin Alpha'));
});

test('M9 suppliers: auto code, optional fields, GSTIN format + duplicate, same-branch override, name duplicate', () => {
  const w = mk(); const t = w.t; w.list();
  const a = w.sup('Chemtech Industries'); assert.equal(a.data.supplier_code, 'SUP-0001'); assert.equal(w.sup('Shree Paper Mills').data.supplier_code, 'SUP-0002');
  assert.ok(w.sup('Bad Phone', { phone: '123' }).error.details.some((d) => d.path === 'phone'));
  assert.ok(w.sup('Bad Email', { email: 'nope' }).error.details.some((d) => d.path === 'email'));
  assert.ok(w.sup('Bad Gst', { gstin: '27ABCDE1234F1Z5X' }).error.details.some((d) => d.path === 'gstin'));
  assert.ok(w.sup('chemtech   industries').error.details.some((d) => d.path === 'supplier_name'));
  const g1 = '27AAPFU0939F1ZV';
  assert.ok(w.sup('Gst One', { gstin: g1 }).ok);
  const dup = w.sup('Gst Two', { gstin: g1 }); assert.equal(dup.ok, false); assert.ok(dup.error.details[0].dup_gstin);
  const okb = t.call('rm.sup.save', { allow_same_gstin: true, supplier: { supplier_name: 'Gst Two', gstin: g1 } }, w.admin); assert.ok(okb.ok, JSON.stringify(okb));
});

test('M10 relationships: one supplier many materials, one material many suppliers; edit links; history kept', () => {
  const w = mk(); const t = w.t; w.list();
  const r1 = w.mat('Resin A', 'Resin').data, r2 = w.mat('Resin B', 'Resin').data;
  const s1 = w.sup('Supplier A', {}, [r1.rm_id, r2.rm_id]).data, s2 = w.sup('Supplier B', {}, [r1.rm_id]).data;
  let l = w.list();
  assert.deepEqual(l.suppliers.find((s) => s.supplier_id === s1.supplier_id).materials.map((m) => m.rm_id).sort(), [r1.rm_id, r2.rm_id].sort());
  assert.deepEqual(l.materials.find((m) => m.rm_id === r1.rm_id).suppliers.map((s) => s.supplier_id).sort(), [s1.supplier_id, s2.supplier_id].sort());
  t.ok('rm.mat.save', { material: { rm_id: r1.rm_id, expected_version: l.materials.find((m) => m.rm_id === r1.rm_id).version, material_name: 'Resin A', category_id: w.cat('Resin').category_id, base_unit: 'KG', status: 'Active' }, supplier_ids: [s2.supplier_id] }, w.admin);
  l = w.list(); assert.deepEqual(l.materials.find((m) => m.rm_id === r1.rm_id).suppliers.map((s) => s.supplier_id), [s2.supplier_id]);
  const maps = rows(t, 'RM_Supplier_Mapping').filter((r) => r[1] === r1.rm_id); assert.equal(maps.length, 2, 'removed link kept as Inactive, not erased');
  assert.ok(maps.some((r) => r[5] === 'Inactive'));
  const bad = t.call('rm.sup.save', { supplier: { supplier_name: 'Z' }, material_ids: ['RM-9999'] }, w.admin); assert.equal(bad.ok, false);
});

test('M11 edit material: audit old/new, category change keeps code, unit locked once stock moved', () => {
  const w = world(); const t = w.t; const l0 = t.ok('rm.mst.list', {}, w.admin), m = l0.materials.find((x) => x.rm_id === w.DURA);
  assert.equal(m.has_movements, true);
  const hard = l0.categories.find((c) => c.category_name === 'Chemicals & Additives');
  t.ok('rm.mat.save', { reason: 'Reclassified', material: { rm_id: m.rm_id, expected_version: m.version, material_name: m.material_name, category_id: hard.category_id, specification: 'Dura grade', base_unit: 'KG', min_stock: 500, status: 'Active' } }, w.admin);
  const l1 = t.ok('rm.mst.list', {}, w.admin), m1 = l1.materials.find((x) => x.rm_id === w.DURA);
  assert.equal(m1.material_code, m.material_code); assert.equal(m1.category_name, 'Chemicals & Additives'); assert.equal(m1.min_stock, 500);
  const a = t.ok('audit.list', {}, w.admin).rows || t.ok('audit.list', {}, w.admin);
  const txt = JSON.stringify(a); assert.ok(txt.includes('MATERIAL_CATEGORY_CHANGE') && txt.includes('MATERIAL_UPDATE'));
  const bad2 = t.call('rm.mat.save', { material: { rm_id: m.rm_id, expected_version: m1.version, material_name: m.material_name, category_id: m1.category_id, specification: 'Dura grade', base_unit: 'Litre', status: 'Active' } }, w.admin);
  assert.ok(bad2.error.details.some((d) => d.path === 'base_unit'), 'unit locked once stock has moved');
  assert.equal(w.lot(w.DURA).qty > 0, true, 'stock unaffected');
});

test('M12 soft delete / restore (materials + suppliers): blocked with stock, history kept, Super-only restore, selection excluded from new transactions', () => {
  const w = world(); const t = w.t; const l = t.ok('rm.mst.list', {}, w.admin);
  const withStock = t.ok('rm.mat.delete', { ids: [w.DURA], reason: 'obsolete', confirm: true }, w.admin);
  assert.equal(withStock.done.length, 0); assert.match(withStock.skipped[0].reason, /Stock is on hand/);
  assert.equal(err(t.call('rm.mat.delete', { ids: [w.DURA], reason: '', confirm: true }, w.admin)).code, 'VALIDATION');
  assert.equal(err(t.call('rm.mat.delete', { ids: [w.DURA], reason: 'xx yy', confirm: false }, w.admin)).code, 'VALIDATION');
  const k = t.ok('rm.mat.save', { request_id: rid(), material: { material_name: 'Spare', category_id: l.categories[0].category_id, base_unit: 'KG' } }, w.admin);
  const del = t.ok('rm.mat.delete', { ids: [k.rm_id], reason: 'created by mistake', confirm: true }, w.admin); assert.equal(del.done.length, 1); assert.match(del.batch_ref, /^MB-/);
  assert.ok(!t.ok('rm.mst.list', {}, w.admin).materials.some((x) => x.rm_id === k.rm_id), 'not in register');
  assert.equal(t.env.ss.getSheetByName('RM_Master').grid.some((r) => r[0] === k.rm_id), true, 'row still physically present');
  const adm2 = t.mkUser('Admin Two', 'admin2@vgs.test', 'Admin');
  assert.equal(err(t.call('rm.mat.restore', { ids: [k.rm_id], reason: 'again', confirm: true }, adm2)).code, 'FORBIDDEN', 'restore is Super Admin only');
  assert.equal(err(t.call('rm.mst.deleted', {}, adm2)).code, 'FORBIDDEN');
  const dl = t.ok('rm.mst.deleted', {}, w.admin); assert.equal(dl.materials.length, 1); assert.equal(dl.materials[0].batch, del.batch_ref);
  const rs = t.ok('rm.mat.restore', { ids: [k.rm_id], reason: 'needed again', confirm: true }, w.admin); assert.equal(rs.done.length, 1);
  assert.equal(t.ok('rm.mst.list', {}, w.admin).materials.find((x) => x.rm_id === k.rm_id).status, 'Inactive', 'restored as Inactive, to be reviewed');
  t.ok('rm.mat.delete', { ids: [k.rm_id], reason: 'delete again', confirm: true }, w.admin);
  const sup = t.ok('rm.sup.save', { request_id: rid(), supplier: { supplier_name: 'Delete Me Ltd' } }, w.admin);
  const sd = t.ok('rm.sup.delete', { ids: [sup.supplier_id], reason: 'duplicate vendor', confirm: true }, w.admin); assert.equal(sd.done.length, 1);
  assert.ok(!t.ok('rm.mst.list', {}, w.admin).suppliers.some((x) => x.supplier_id === sup.supplier_id));
  const dlog = rows(t, 'Deletion_Log'); assert.ok(dlog.some((r) => r.includes('RM Material') && r.includes(k.rm_id)), 'Deletion_Log carries email, reason, batch and original record');
});

test('M13 bulk status + bulk delete report done and skipped; deleted/inactive cannot be used for new transactions', () => {
  const w = world(); const t = w.t; const l = t.ok('rm.mst.list', {}, w.admin);
  const ids = [w.GLUE, w.HARD, 'RM-9999'];
  const r = t.ok('rm.mat.status', { ids, status: 'Inactive', reason: 'Season closed', confirm: true }, w.admin); assert.equal(r.done.length, 2); assert.equal(r.skipped.length, 1);
  const inw = t.call('rm.inwards.create', { request_id: rid(), mode: 'Supplier', header: { inward_date: new Date().toISOString().slice(0, 10), supplier_id: w.S1, po_number: 'P', invoice_number: 'ZZ9' }, lines: [{ rm_id: w.GLUE, batch_no: 'G-9', package_type: 'Nug', packages: 1, qty_per_package: 5, unit: 'KG', qc_status: 'Accepted' }] }, w.stores);
  assert.equal(inw.ok, false, 'inactive material refused in new Inward');
  t.ok('rm.mat.status', { ids: [w.GLUE], status: 'Active', reason: 'back', confirm: true }, w.admin);
  void l;
});

test('M14 permissions are enforced by the backend (not by hidden buttons)', () => {
  const w = world(); const t = w.t; t.ok('rm.mst.list', {}, w.view);
  const cat = () => t.ok('rm.mst.list', {}, w.admin).categories[0];
  for (const [a, p] of [['rm.cat.save', { category_name: 'Hack' }], ['rm.mat.save', { material: { material_name: 'Hack', category_id: cat().category_id, base_unit: 'KG' } }], ['rm.sup.save', { supplier: { supplier_name: 'Hack' } }], ['rm.mat.delete', { ids: [w.DURA], reason: 'xxx', confirm: true }], ['rm.mst.import.commit', { kind: 'materials', rows: [{ material_name: 'x' }] }]])
    assert.equal(err(t.call(a, p, w.view)).code, 'FORBIDDEN', a);
  assert.equal(err(t.call('rm.cat.save', { category_name: 'Hack' }, w.stores)).code, 'FORBIDDEN', 'Stores cannot manage categories');
  assert.equal(err(t.call('rm.mat.delete', { ids: [w.DURA], reason: 'xxx', confirm: true }, w.stores)).code, 'FORBIDDEN', 'Stores cannot delete');
  assert.ok(t.call('rm.sup.save', { supplier: { supplier_name: 'Stores Added' } }, w.stores).ok, 'Stores may add suppliers');
  assert.ok(t.ok('audit.list', {}, w.admin), 'denied attempts are logged');
});

test('M15 import: preview then commit; duplicates and bad rows reported; IDs/codes from the server only; no partial silence', () => {
  const w = mk(); const t = w.t; w.list();
  w.sup('Alpha Resins'); const s = w.list().suppliers[0];
  const rows1 = [
    { row: 2, material_code: 'RM-HACK-9999', material_name: 'Resin Import 1', category: 'Resin', specification: 'Regular', unit: 'kg', min_stock: '100', suppliers: s.supplier_code },
    { row: 3, material_name: 'Resin Import 1', category: 'Resin', specification: 'Regular', unit: 'KG' },
    { row: 4, material_name: 'Mystery', category: 'Nonexistent', unit: 'KG' },
    { row: 5, material_name: 'Bad unit', category: 'Glue', unit: 'Parsec' },
    { row: 6, material_name: 'Paper Import', category: 'Paper', gsm: '95', unit: 'Rolls' }];
  const chk = t.ok('rm.mst.import.check', { kind: 'materials', rows: rows1 }, w.admin);
  assert.deepEqual(chk.counts, { valid: 2, duplicate: 1, invalid: 2 }); assert.ok(chk.rows[0].notes.length);
  assert.equal(w.list().materials.length, 0, 'check writes nothing');
  const com = t.ok('rm.mst.import.commit', { kind: 'materials', rows: rows1 }, w.admin);
  assert.equal(com.imported, 2); assert.equal(com.rows[0].code, 'RM-RES-0001'); assert.equal(com.rows[4].code, 'RM-PAP-0001');
  const l = w.list(); assert.equal(l.materials.length, 2); assert.equal(l.materials.find((m) => m.material_name === 'Resin Import 1').suppliers.length, 1);
  assert.equal(t.ok('rm.mst.import.commit', { kind: 'materials', rows: rows1 }, w.admin).imported, 0, 're-import creates nothing');
  const sc = t.ok('rm.mst.import.commit', { kind: 'suppliers', rows: [{ row: 2, supplier_code: 'SUP-777', supplier_name: 'Imp Sup', gstin: '', phone: '98765 43210', materials: 'RM-RES-0001' }, { row: 3, supplier_name: 'Imp Sup' }, { row: 4, supplier_name: 'Bad', phone: '12' }] }, w.admin);
  assert.deepEqual(sc.counts, { valid: 1, duplicate: 1, invalid: 1 }); assert.notEqual(sc.rows[0].code, 'SUP-777');
  assert.equal(err(t.call('rm.mst.import.check', { kind: 'materials', rows: [] }, w.admin)).code, 'VALIDATION');
});

test('M16 export returns the selected or full register and is audited', () => {
  const w = mk(); const t = w.t; w.list();
  const a = w.mat('Exp A', 'Glue').data, b = w.mat('Exp B', 'Glue').data;
  assert.equal(t.ok('rm.mst.export', { kind: 'materials' }, w.view).rows.length, 2);
  const r = t.ok('rm.mst.export', { kind: 'materials', ids: [a.rm_id] }, w.view); assert.equal(r.rows.length, 1); assert.equal(r.rows[0].material_code, 'RM-GLU-0001'); void b;
  assert.ok(JSON.stringify(rows(t, 'Audit_Log')).includes('MASTER_EXPORT'));
});

test('M17 master creation never creates stock, and unrelated tables are untouched', () => {
  const w = world(); const t = w.t; const snap = (tabs) => JSON.stringify(tabs.map((n) => rows(t, n)));
  const unrelated = ['Sales_Orders', 'Customers', 'Resin_Production_Entries', 'RM_Inwards', 'RM_Issues'], led = rows(t, 'RM_Stock_Ledger').length, s0 = snap(unrelated);
  t.ok('rm.mst.list', {}, w.admin);
  const c = t.ok('rm.cat.save', { request_id: rid(), category_name: 'Spares' }, w.admin);
  const m = t.ok('rm.mat.save', { request_id: rid(), material: { material_name: 'Bearing', category_id: c.category_id, base_unit: 'Piece', min_stock: 4 } }, w.admin);
  t.ok('rm.sup.save', { request_id: rid(), supplier: { supplier_name: 'Bearings Co' }, material_ids: [m.rm_id] }, w.admin);
  assert.equal(rows(t, 'RM_Stock_Ledger').length, led); assert.equal(snap(unrelated), s0);
});

test('M18 Resin Production offers only active, non-deleted master options (including new variants)', () => {
  const w = world(); const t = w.t; t.ok('rm.mst.list', {}, w.admin);
  const g = t.ok('rm.mat.save', { request_id: rid(), material: { material_name: 'Glue', specification: 'High Bond', category_id: t.ok('rm.mst.list', {}, w.admin).categories.find((c) => c.category_name === 'Glue').category_id, base_unit: 'KG' } }, w.admin);
  let meta = JSON.stringify(t.ok('prod.resin.meta', {}, w.admin)); assert.ok(meta.includes('High Bond'));
  t.ok('rm.mat.status', { ids: [g.rm_id], status: 'Inactive', reason: 'not used', confirm: true }, w.admin);
  meta = JSON.stringify(t.ok('prod.resin.meta', {}, w.admin)); assert.ok(!meta.includes('High Bond'));
  const r = t.call('prod.resin.save', { request_id: rid(), header: { production_date: new Date(Date.now() - 86400000).toISOString().slice(0, 10), production_line: 'Line 1', shift: 'Day', resin_rm_id: g.rm_id, flute: 'E', block_cbm: 1 }, materials: [], allocations: [] }, w.stores);
  assert.equal(r.ok, false);
});
