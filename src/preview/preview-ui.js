/* PREVIEW ONLY: boot sequence, the google.script.run stand-in, the preview strip and the reset button. */
(function () {
  const KEY = 'vgs.sales.preview.v1', ADMIN = { name: 'Preview Admin', email: 'admin@vgsipl.test', password: 'Preview2026' };
  const lsGet = () => { try { const t = localStorage.getItem(KEY); return t ? JSON.parse(t) : null; } catch (e) { return null; } };
  const lsSet = (obj) => { try { localStorage.setItem(KEY, JSON.stringify(obj)); return true; } catch (e) { return false; } };
  const lsClear = () => { try { localStorage.removeItem(KEY); } catch (e) { /* nothing to clear */ } };
  let env, gas, warned = false;

  function boot(snapshot) {
    env = pvCreateGoogle(snapshot);
    gas = PV_BACKEND(env.globals.SpreadsheetApp, env.globals.PropertiesService, env.globals.CacheService, env.globals.LockService, env.globals.Utilities, env.globals.ScriptApp, env.globals.HtmlService, env.globals.DriveApp);
    if (!snapshot) {
      gas.setupAll();
      const ctx = gas.VGS.gasContext();
      gas.VGS.bootstrapAdmin(ctx, ADMIN.name, ADMIN.email, ADMIN.password);
      ctx.lock.run(() => { const u = ctx.repo.users.byEmail(ADMIN.email); u.must_change_password = false; ctx.repo.users.save(u); });
      env.state.dirty = true; persist();
    } else {
      /* a snapshot saved before the Raw Material module existed has no RM tabs: create the missing ones (setup only ever adds, it never clears) */
      try { const have = {}; env.state.sheetNames = null; (snapshot.sheets || []).forEach((x) => { have[x.name] = 1; });
        if (Object.keys(gas.VGS.SCHEMA).some((n) => !have[n])) { gas.setupAll(); env.state.dirty = true; persist(); } } catch (e) { console.warn('preview upgrade failed', e); }
    }
  }
  function persist() {
    if (!env.state.dirty) return; env.state.dirty = false;
    if (lsSet(env.snapshot(true))) return;
    if (lsSet(env.snapshot(false))) { warn('Browser storage is full, so uploaded files will be lost on refresh. Orders and customers are still saved.'); return; }
    warn('This browser is not keeping the preview data, so it will reset on refresh.');
  }
  function warn(m) { if (!warned) { warned = true; try { toast(m, 'err'); } catch (e) { console.warn(m); } } }

  boot(lsGet());
  const mk = (ok, fail) => ({
    withSuccessHandler: (f) => mk(f, fail), withFailureHandler: (f) => mk(ok, f),
    apiCall: (json) => setTimeout(() => { let out; try { out = gas.apiCall(json); } catch (e) { fail(e); return; } persist(); ok(out); }, 12)
  });
  window.google = { script: { run: mk(function () {}, function () {}) } };

  /* ---- UI additions (wrapping the real screens; the app code itself is untouched) ---- */
  const strip = '<div class="pv-strip"><b>PREVIEW</b> Runs entirely in this browser with its own test data. Not connected to Google Sheets. Printing, file download and the QR web link need the deployed app.</div>';
  const _login = showLogin;
  showLogin = function (msg) {
    _login(msg);
    const card = document.querySelector('.login .card');
    if (card) card.insertAdjacentHTML('beforeend', '<div class="banner" style="margin-top:4px"><b>Preview sign-in</b><br>Email <span class="mono">' + ADMIN.email + '</span><br>Password <span class="mono">' + ADMIN.password + '</span></div><div class="small muted">Starts empty. For a quick tour use the user menu > Load planning demo data (preview only). Everything you enter stays in this browser only.</div>');
  };
  const _chrome = renderChrome;
  renderChrome = function () {
    _chrome();
    const tb = document.querySelector('.topbar');
    if (tb) {
      tb.insertAdjacentHTML('afterbegin', '<span class="pv-tag" title="Test data kept in this browser only">PREVIEW</span>');
      const um = document.getElementById('um');
      if (um) um.insertAdjacentHTML('beforeend', '<hr><button id="pv-reset">Reset preview data</button>');
      if (um) um.insertAdjacentHTML('beforeend', '<button id="pv-demo">Load planning demo data</button><button id="pv-rmdemo">Load Raw Material demo data</button>');
      const rd = document.getElementById('pv-rmdemo'); if (rd) rd.onclick = loadRmDemo;
      const db = document.getElementById('pv-demo');
      if (db) db.onclick = loadPlanningDemo;
      const rb = document.getElementById('pv-reset');
      if (rb) rb.onclick = async () => {
        if (!(await confirmDialog('Reset preview data?', 'This deletes every customer, order and user you created in this preview and starts again empty.', 'Reset', true))) return;
        lsClear(); try { sessionStorage.clear(); } catch (e) { /* fine */ } location.hash = ''; location.reload();
      };
    }
  };
  /* PREVIEW ONLY: sample data for trying Planning & Schedule (10 Sales Orders = 350 CBM, 50 CBM of finished goods). The live ERP has no such data. */
  async function loadPlanningDemo() {
    if (!(await confirmDialog('Load planning demo data?', 'Adds 5 demo customers, 10 demo Sales Orders (350 CBM in total) and 500 pcs (50 CBM) of finished goods in General Stock to this preview. Nothing is added to a deployed ERP.', 'Load demo data'))) return;
    const rid = () => 'demo-' + Math.random().toString(36).slice(2, 12), td = new Date(), iso = (d) => d.toISOString().slice(0, 10), add = (n) => iso(new Date(td.getTime() + n * 864e5));
    const specs = [[1000, 1000, 100, 500], [1000, 1000, 100, 400], [1000, 1000, 125, 280], [1000, 1000, 125, 240], [1000, 1000, 80, 500], [1000, 1000, 80, 375], [1000, 1000, 50, 500], [1000, 1000, 70, 500], [500, 1000, 100, 500], [1000, 1000, 160, 250]];
    try {
      const names = ['Alpha Coolers', 'Beta Industries', 'Gamma Air', 'Delta Cooling', 'Epsilon Appliances'], cs = [];
      for (let i = 0; i < names.length; i++) { const r = await api('customers.save', { customer: { customer_name: 'Demo ' + names[i], city: 'Sonipat', phone: '98765 4' + (1100 + i), rate_per_cbm: '12000' } }); cs.push(r.customer.customer_id); }
      for (let i = 0; i < specs.length; i++) {
        const sp = specs[i];
        await api('orders.create', { request_id: rid(), order: { order_date: add(-(i % 3)), customer_id: cs[i % 5], customer_po: 'DEMO-' + (100 + i), entry_type: 'Order', order_source: 'WhatsApp', committed_dispatch_date: add(10), expected_delivery_date: add(14), priority: i === 1 ? 'Urgent' : i === 2 ? 'High' : 'Normal', payment_terms: '30 days', delivery_address: 'Demo address', packing_instructions: '', remarks: 'Demo data',
          models: [{ model_name: 'DEMO-' + (7000 + i), resin_type: 'Dura', color: 'Green', pads: [{ pad_type: 'Back', length_mm: sp[0], width_mm: sp[1], thickness_mm: sp[2], distributor_mm: 7, quantity: sp[3], rate_per_cbm: 12000 }] }] } });
      }
      try { await api('prod.cut.save', { request_id: rid(), header: { cutting_date: iso(td), purpose: 'Stock', order_id: '', flute: 'EB', remarks: 'Demo finished goods' }, sizes: [{ component: 'Back', length_mm: 1000, width_mm: 1000, height_mm: 100, pieces: 500 }] }); } catch (e) { toast('Orders added, but demo finished goods could not be added: ' + (e.message || e), 'err'); }
      toast('Demo data loaded. Open Planning & Schedule > Order Planning.'); location.hash = '#plan/orders'; location.reload();
    } catch (e) { toast('Demo data failed: ' + (e.message || e), 'err'); }
  }
  /* PREVIEW ONLY: illustrative Raw Material data (supplier receipts, an issue to Resin, one verified Resin entry) so the RM Dashboard has numbers to show. Not real inventory. */
async function loadRmDemoImpl(api, day, login, as) {
  const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', gst = (st, pan, ent) => { const body = st + pan + ent + 'Z'; let sum = 0; for (let i = 0; i < 14; i++) { const p = B36.indexOf(body[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); } return body + B36[(36 - (sum % 36)) % 36]; };
  const rid = () => 'rmdemo-' + Math.random().toString(36).slice(2, 12);
  const mk = (n, e, g) => ({ supplier_name: n, contact_person: 'Demo Contact', phone: '98765 43211', email: e, gstin: g, address: 'Demo address', city: 'Panipat', payment_terms: '30 days' });
  const reg = (type, grade, sp, spec, extra) => api('rm.master.save', Object.assign({ kind: 'register', rm_type: type, grade, specification: spec || 'Demo specification' }, typeof sp === 'string' ? { supplier_id: sp } : { supplier: sp }, extra || {}));
  const s1 = await reg('Resin', 'Resin (Demo)', mk('Demo Chemtech Industries', 'demo1@example.com', gst('06', 'ABCDE1234F', '1')));
  const S1 = s1.supplier_id, RES = s1.rm_id;
  const HARD = (await reg('Hardener', 'Hardener (Demo)', S1)).rm_id, GLUE = (await reg('Glue', 'Glue (Demo)', S1, '', { min_stock: 7000 })).rm_id;
  const s2 = await reg('Paper', 'Paper YY (Demo)', mk('Demo Paper Mills', 'demo2@example.com', gst('07', 'PQRSX9876K', '1')), 'Kraft liner 120 GSM'), S2 = s2.supplier_id, PAP = s2.rm_id;
  const ln = (rm, batch, pk, q, pt) => ({ rm_id: rm, batch_no: batch, package_type: pt || 'Nug', packages: pk, qty_per_package: q, unit: 'KG', qc_status: 'Accepted' });
  const inward = (sid, lines) => api('rm.inwards.create', { request_id: rid(), mode: 'Supplier', header: { inward_date: day(), supplier_id: sid, po_number: 'DEMO-PO', invoice_number: 'DEMO-' + Math.random().toString(36).slice(2, 8), received_by: 'Demo', storage_location: 'Main RM Store' }, lines });
  await inward(S1, [ln(RES, 'DR-1', 828, 25), ln(HARD, 'DH-1', 560, 10, 'Drum'), ln(GLUE, 'DG-1', 540, 20, 'Drum')]);
  await inward(S2, [ln(PAP, 'DP-1', 2670, 25, 'Roll')]);
  await api('rm.issues.create', { request_id: rid(), mode: 'General', general_reason: 'Production', header: { issue_date: day(), department: 'Resin', issued_by: 'Demo', received_by: 'Demo' },
    lines: [[RES, 'DR-1', 320, 25, 'Nug'], [HARD, 'DH-1', 240, 10, 'Drum'], [GLUE, 'DG-1', 210, 20, 'Drum'], [PAP, 'DP-1', 1280, 25, 'Roll']].map(([rm, bt, pk, q, pt]) => ({ rm_id: rm, batch_no: bt, package_type: pt, unit: 'KG', packages: pk, qty_per_package: q, loose_qty: 0 })) });
  await api('prod.resin.settings', { lines: ['Line 1', 'Line 2'], reason: 'Demo set-up' });
  const lots = (await api('rm.stock.lots', { location: 'Floor:Resin' })).lots, lot = (rm) => lots.filter((l) => l.rm_id === rm)[0].lot_key;
  const M = (cat, rm, kg) => ({ category: cat, rm_id: rm, lot_key: lot(rm), kg });
  const e = await api('prod.resin.save', { request_id: rid(), header: { production_date: day(), production_line: 'Line 1', shift: 'Day', resin_rm_id: RES, flute: 'E', block_cbm: 40, block_qty: 16, ready_cbm: 38, purpose: 'Stock', internal_ref: 'DEMO', remarks: 'Demo entry' },
    materials: [M('Resin', RES, 5800), M('Hardener', HARD, 1950), M('Paper', PAP, 25200), M('Glue', GLUE, 3200)], allocations: [] });
  await api('prod.resin.submit', { entry_id: e.entry_id });
  await api('users.save', { user: { name: 'Demo Verifier', email: 'demo.verifier@vgsipl.test', role: 'Planning', status: 'Active', password: 'DemoVerify1234' } });
  const vt = await login('demo.verifier@vgsipl.test', 'DemoVerify1234');
  await as(vt, 'prod.resin.verify', { entry_id: e.entry_id });   // a different person verifies: the app's own control is kept
}

  async function loadRmDemo() {
    if (!(await confirmDialog('Load Raw Material demo data?', 'Adds illustrative materials, suppliers, receipts, an issue to Resin and one verified Resin entry to this preview, plus a demo verifier user. Nothing is added to a deployed ERP.', 'Load', false))) return;
    const raw = async (tk, a, p) => { const r = JSON.parse(await transport(JSON.stringify({ token: tk, action: a, payload: p || {} }))); if (!r.ok) throw new Error(r.error.message); return r.data; };
    const iso = () => new Date().toISOString().slice(0, 10);
    try { await loadRmDemoImpl((a, p) => api(a, p), iso, async (e, pw) => (await raw(null, 'auth.login', { email: e, password: pw })).token, raw); toast('Demo data loaded. Opening the RM Dashboard.'); location.hash = '#rm/dashboard'; location.reload(); }
    catch (e) { toast('Demo data failed: ' + (e.message || e), 'err'); }
  }
  document.body.insertAdjacentHTML('afterbegin', strip);
})();
