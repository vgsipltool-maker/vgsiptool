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
    if (card) card.insertAdjacentHTML('beforeend', '<div class="banner" style="margin-top:4px"><b>Preview sign-in</b><br>Email <span class="mono">' + ADMIN.email + '</span><br>Password <span class="mono">' + ADMIN.password + '</span></div><div class="small muted">Starts empty, no sample data. Everything you enter stays in this browser only.</div>');
  };
  const _chrome = renderChrome;
  renderChrome = function () {
    _chrome();
    const tb = document.querySelector('.topbar');
    if (tb) {
      tb.insertAdjacentHTML('afterbegin', '<span class="pv-tag" title="Test data kept in this browser only">PREVIEW</span>');
      const um = document.getElementById('um');
      if (um) um.insertAdjacentHTML('beforeend', '<hr><button id="pv-reset">Reset preview data</button>');
      const rb = document.getElementById('pv-reset');
      if (rb) rb.onclick = async () => {
        if (!(await confirmDialog('Reset preview data?', 'This deletes every customer, order and user you created in this preview and starts again empty.', 'Reset', true))) return;
        lsClear(); try { sessionStorage.clear(); } catch (e) { /* fine */ } location.hash = ''; location.reload();
      };
    }
  };
  document.body.insertAdjacentHTML('afterbegin', strip);
})();
