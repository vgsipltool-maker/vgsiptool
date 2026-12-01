/**
 * VGSIPL Sales Management — Setup.gs
 * One-time set-up, run from the spreadsheet menu "VGSIPL Sales" (created by onOpen) of the Google Sheet this script is attached to.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('VGSIPL Sales')
    .addItem('1. Set up (tabs, private folder, data key)', 'setupAll')
    .addItem('2. Create or reset an administrator', 'createAdminPrompt')
    .addSeparator()
    .addItem('Check integrity and repair', 'runIntegrityCheck')
    .addItem('Make a backup copy now', 'backupNow')
    .addItem('Show status', 'showStatus')
    .addToUi();
}

function _say(msg) {
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { console.log(msg); }
}

/** Creates every tab with headers, plain-text formats and edit-warning protection, the private attachment folder and the data key. Safe to re-run: nothing is overwritten. */
function setupAll() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), props = PropertiesService.getScriptProperties();
  props.setProperty('SPREADSHEET_ID', ss.getId());
  var created = [], numeric = VGS.NUMERIC_COLS;
  Object.keys(VGS.SCHEMA).forEach(function (name) {
    var cols = VGS.SCHEMA[name], sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); created.push(name); }
    var head = sh.getRange(1, 1, 1, cols.length);
    if (sh.getLastRow() === 0 || String(sh.getRange(1, 1).getValue()) === '') head.setValues([cols]);
    head.setFontWeight('bold').setBackground('#082F49').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    var maxRows = Math.max(sh.getMaxRows() - 1, 1);
    cols.forEach(function (c, i) { sh.getRange(2, i + 1, maxRows, 1).setNumberFormat(numeric[c] ? '0.#########' : '@'); });   // text cells can never run as formulas
    sh.setColumnWidths(1, cols.length, 130);
    if (name === 'Users') sh.hideColumns(cols.indexOf('password_hash') + 1, 2);                // hash + salt
    if (name === 'Customer_Banking') sh.hideColumns(cols.indexOf('account_enc') + 1, 1);       // sealed account numbers
    var prot = sh.protect().setDescription('Managed by the VGSIPL Sales app. Edit through the app.');
    prot.setWarningOnly(true);
  });
  var def = ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);
  var notes = [];
  if (!props.getProperty('DATA_KEY')) {
    props.setProperty('DATA_KEY', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
    notes.push('A data key was generated. Copy it somewhere safe (Project Settings > Script properties > DATA_KEY): without it saved bank account numbers cannot be read.');
  }
  if (!props.getProperty('ATTACHMENT_FOLDER_ID')) {
    var f = DriveApp.createFolder('VGSIPL Sales Attachments (private)');
    props.setProperty('ATTACHMENT_FOLDER_ID', f.getId());
    notes.push('Created the private Drive folder "' + f.getName() + '". Do not share it; the app serves files only after login.');
  }
  _say((created.length ? 'Created tabs: ' + created.join(', ') : 'All tabs already exist. Headers re-checked.') + (notes.length ? '\n\n' + notes.join('\n\n') : '') +
    '\n\nNext: VGSIPL Sales > 2. Create or reset an administrator.');
}

function createAdminPrompt() {
  var ui = SpreadsheetApp.getUi();
  var n = ui.prompt('Administrator name', 'Full name:', ui.ButtonSet.OK_CANCEL);
  if (n.getSelectedButton() !== ui.Button.OK) return;
  var e = ui.prompt('Administrator email', 'Used to sign in to the app (it does not need to be a Google account):', ui.ButtonSet.OK_CANCEL);
  if (e.getSelectedButton() !== ui.Button.OK) return;
  var p = ui.prompt('Temporary password', 'At least 8 characters with letters and numbers. The person must change it at first sign-in.', ui.ButtonSet.OK_CANCEL);
  if (p.getSelectedButton() !== ui.Button.OK) return;
  try {
    var u = VGS.bootstrapAdmin(VGS.gasContext(), n.getResponseText(), e.getResponseText(), p.getResponseText());
    ui.alert('Administrator ready: ' + u.email);
  } catch (err) { ui.alert('Could not create the administrator: ' + err.message); }
}

/** Creates the administrator, or resets the password of an existing user with the same email. */
VGS.bootstrapAdmin = function (ctx, name, email, password) {
  email = String(email || '').trim().toLowerCase();
  if (String(name || '').trim().length < 2) throw new Error('Enter a name.');
  if (!VGS.validate.email(email)) throw new Error('Enter a valid email.');
  if (typeof password !== 'string' || password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('Password needs 8+ characters with letters and numbers.');
  return ctx.lock.run(function () {
    var u = ctx.repo.users.byEmail(email), now = ctx.now(), isNew = !u;
    if (!u) {
      var taken = ctx.repo.users.all().map(function (x) { return x.user_id; }), id;
      do { id = 'USR-' + VGS.util.pad4(ctx.repo.counters.next('USER', 0)); } while (taken.indexOf(id) >= 0);
      u = { user_id: id, created_at: now, last_login: '' };
    }
    u.name = String(name).trim(); u.email = email; u.role = 'Admin'; u.status = 'Active';
    u.salt = ctx.crypto.salt(); u.password_hash = ctx.crypto.hash(password, u.salt); u.must_change_password = true;
    ctx.repo.users.save(u);
    VGS.audit(ctx, null, [{ module: 'Users', action: isNew ? 'ADMIN_CREATE' : 'ADMIN_RESET', ref_type: 'User', ref_id: u.user_id, field: 'administrator', to: u.email + ' (set up from the spreadsheet menu)' }]);
    return u;
  });
};

function runIntegrityCheck() {
  var r = VGS.repairIntegrity(VGS.gasContext());
  _say('Orders checked: ' + r.orders_checked + '\nUncommitted rows removed: ' + r.uncommitted_rows_removed + '\nSaved specifications re-created: ' + r.specifications_recreated +
    '\nDuplicate specification keys: ' + r.duplicate_specification_keys + '\nAudit trail: ' + r.audit_message);
}

/** A dated copy of the whole spreadsheet in the same Drive folder as the original (a manual backup; see the administrator guide for scheduling it). */
function backupNow() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), stamp = Utilities.formatDate(new Date(), VGS.CONST.TZ, 'yyyy-MM-dd HH.mm');
  var copy = DriveApp.getFileById(ss.getId()).makeCopy(ss.getName() + ' — backup ' + stamp);
  _say('Backup saved in your Drive: "' + copy.getName() + '".');
}

/** Run once from the Apps Script editor (Triggers > Add trigger > dailyBackup > Time-driven) to keep a daily copy; the 14 newest copies are kept. */
function dailyBackup() {
  var ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')), file = DriveApp.getFileById(ss.getId());
  var prefix = ss.getName() + ' — daily backup ', stamp = Utilities.formatDate(new Date(), VGS.CONST.TZ, 'yyyy-MM-dd');
  file.makeCopy(prefix + stamp);
  var all = [], q = DriveApp.searchFiles('title contains "' + prefix.replace(/"/g, '') + '" and trashed = false');
  while (q.hasNext()) { var f = q.next(); all.push({ f: f, d: f.getDateCreated().getTime() }); }
  all.sort(function (a, b) { return b.d - a.d; }).slice(14).forEach(function (x) { x.f.setTrashed(true); });
}

function showStatus() {
  var p = PropertiesService.getScriptProperties(), ctx = VGS.gasContext(), problems = [], ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(VGS.SCHEMA).forEach(function (n) { if (!ss.getSheetByName(n)) problems.push('Missing tab: ' + n); });
  var admins = problems.length ? 0 : ctx.repo.users.all().filter(function (u) { return u.role === 'Admin' && u.status === 'Active'; }).length;
  _say([
    'Spreadsheet linked: ' + (p.getProperty('SPREADSHEET_ID') ? 'yes' : 'NO (run 1. Set up)'),
    'Attachment folder: ' + (p.getProperty('ATTACHMENT_FOLDER_ID') ? 'yes' : 'not set (attachments disabled)'),
    'Data key (bank account numbers): ' + (p.getProperty('DATA_KEY') ? 'present' : 'MISSING (run 1. Set up)'),
    'Active administrators: ' + admins,
    'Web app address: ' + (function () { try { return ScriptApp.getService().getUrl() || 'not deployed yet'; } catch (e) { return 'not deployed yet'; } })(),
    problems.length ? 'Problems: ' + problems.join('; ') : 'Tabs: all present'
  ].join('\n'));
}
