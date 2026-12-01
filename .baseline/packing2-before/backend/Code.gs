/**
 * VGSIPL Sales Management — Code.gs
 * Apps Script entry points. The web app serves Index.html and exposes ONE server function, apiCall(), which hands every
 * request to VGS.handle() (Service.gs). Permissions are enforced there, never in the browser. Google credentials, the data key
 * and the spreadsheet id stay on the server (Script Properties); the browser never sees them.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};
VGS.PBKDF_ITERATIONS = 500;   // HMAC-SHA256 rounds per password check; raise if login stays fast enough

/**
 * Serves the app. A scanned QR code opens  <web app URL>?order=VGS-SO-2026-0001 : the id is validated here, handed to the page, and the
 * page shows it only after the person has signed in and only if their role may see orders.
 */
function doGet(e) {
  var order = (e && e.parameter && e.parameter.order) || '';
  var boot = { base: '', order: /^VGS-SO-\d{4}-\d{4,}$/.test(order) ? order : '' };
  try { boot.base = ScriptApp.getService().getUrl() || ''; } catch (err) { }
  var html = HtmlService.createHtmlOutputFromFile('Index').getContent()
    .replace('/*__BOOT__*/', function () { return 'window.__BOOT=' + JSON.stringify(boot).replace(/</g, '\\u003c') + ';'; });
  return HtmlService.createHtmlOutput(html).setTitle('VGSIPL Sales')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Called from the browser via google.script.run. JSON string in, JSON string out. */
function apiCall(requestJson) {
  var res;
  try { res = VGS.handle(VGS.gasContext(), JSON.parse(requestJson)); }
  catch (e) {
    console.error(e && e.stack || e);
    var known = e && e.code;
    res = { ok: false, error: { code: known || 'INTERNAL', message: known ? e.message : 'Unexpected server error.', details: null } };
  }
  return JSON.stringify(res);
}

VGS.gasContext = function () {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty('SPREADSHEET_ID');
  var ss = ssId ? SpreadsheetApp.openById(ssId) : SpreadsheetApp.getActiveSpreadsheet();
  var cache = CacheService.getScriptCache();
  var depth = 0, repo = VGS.SheetsRepo(ss);

  var folderId = props.getProperty('ATTACHMENT_FOLDER_ID');
  var files = !folderId ? null : {
    save: function (name, mime, b64) {
      var blob = Utilities.newBlob(Utilities.base64Decode(b64), mime, name);
      return { file_id: DriveApp.getFolderById(folderId).createFile(blob).getId() };   // stays private to the owner; no sharing is ever set
    },
    load: function (id) {
      var f = DriveApp.getFileById(id);
      return { name: f.getName(), mime: f.getMimeType(), base64: Utilities.base64Encode(f.getBlob().getBytes()) };
    }
  };
  function hmac(key, msg) {
    return Utilities.computeHmacSha256Signature(Utilities.newBlob(String(msg)).getBytes(), Utilities.newBlob(String(key)).getBytes()).map(function (b) { return b & 255; });
  }

  return {
    repo: repo,
    files: files,
    lock: {
      run: function (fn) {
        if (depth > 0) return fn();
        var lock = LockService.getScriptLock();
        if (!lock.tryLock(25000)) throw VGS.Err('BUSY', 'The system is busy saving another change. Please try again in a few seconds.');
        depth++; repo.invalidate();   // anything read before the lock may be stale
        try { return fn(); } finally { depth--; lock.releaseLock(); }
      }
    },
    kv: {
      get: function (k) { return cache.get(k); },
      put: function (k, v, ttl) { cache.put(k, String(v), Math.min(ttl || 600, 21600)); },
      del: function (k) { cache.remove(k); }
    },
    now: function () { return Utilities.formatDate(new Date(), VGS.CONST.TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"); },
    uuid: function () { return Utilities.getUuid(); },
    crypto: {
      salt: function () { return Utilities.getUuid().replace(/-/g, ''); },
      token: function () { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); },
      hash: function (pw, salt) {
        var key = Utilities.newBlob(String(salt)).getBytes();
        var sig = Utilities.computeHmacSha256Signature(Utilities.newBlob(String(pw)).getBytes(), key);
        for (var i = 0; i < VGS.PBKDF_ITERATIONS; i++) sig = Utilities.computeHmacSha256Signature(sig, key);
        return Utilities.base64Encode(sig);
      },
      hmacBytes: hmac,
      dataKey: function () { return props.getProperty('DATA_KEY') || ''; }
    },
    log: function (e) { console.error(e && e.stack || e); }
  };
};
