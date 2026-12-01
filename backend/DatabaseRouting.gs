/**
 * VGS FLOW — DatabaseRouting.gs
 * Seven independent Google Spreadsheets, one per department. Every tab belongs to exactly one of them (VGS.TAB_DB below).
 * The repository (SheetsRepo.gs) is handed a "workbook router" that looks like one spreadsheet but sends every sheet lookup to the right file,
 * so no module needs to know which workbook holds which tab.
 *
 * Routing is EXPLICIT: a tab with no entry is an error (never silently filed under Sales), and a test fails if any VGS.SCHEMA tab is unrouted.
 */
var VGS = (typeof VGS !== 'undefined') ? VGS : {};

/** Central database configuration. Spreadsheet ids are not secrets (Google sharing controls access). setupAllSeven() stores this map in the Script Property DATABASES_JSON,
 *  which is what switches the app from single-spreadsheet mode to seven-spreadsheet mode. To point at different files later, edit this map and run setupAllSeven() again. */
VGS.DATABASES = {
  SALES: '1hYey6jkQqCeRxjOqXjiR052nteUMLJVaQk5F3vKgBbM',
  RAW_MATERIAL: '1n8cq9kl8LwknrSdMgkHWw-_zg58pTlsUwo1SSkhLer0',
  PRODUCTION: '1OonLfJcWk044h9wiMmQj_8BSvhD88qOaaMio7AJW__0',
  PACKING: '1SfkKQjURasna2mbLSDT-So4ya60vP146jgSvEAGJSec',
  DISPATCH: '1NWN8pxmNbk_-RZ--ZrjTI5hPjo9oM9psnjzNMpync3k',
  FINISHED_GOODS: '1-LilG9PKX1yVLoo2IhHzZ56XRRsHgSi28yQ0qxxyTUs',
  ADMIN: '15wCmvPlI7jf7LqYhEGvc4MSVvNc01tvV0r_u-hcfi5M'
};
VGS.DB_NAMES = { SALES: 'Sales', RAW_MATERIAL: 'Raw Material', PRODUCTION: 'Production', PACKING: 'Packing', DISPATCH: 'Dispatch', FINISHED_GOODS: 'Finished Goods', ADMIN: 'Administration' };
VGS.DB_KEYS = ['SALES', 'RAW_MATERIAL', 'PRODUCTION', 'PACKING', 'DISPATCH', 'FINISHED_GOODS', 'ADMIN'];

/** Which workbook owns which tab. Cross-department data is referenced by ID (never copied), exactly as in the single-spreadsheet design. */
VGS.TAB_DB = (function () {
  var m = {};
  function put(db, names) { names.forEach(function (n) { m[n] = db; }); }
  put('SALES', ['Customers', 'Customer_Banking', 'Customer_Model_Specs', 'Model_Pad_Specs', 'Model_Spec_History', 'Sales_Orders', 'Sales_Order_Models', 'Sales_Order_Pads',
    'Order_Status_History', 'Order_Revision_History', 'Order_Drafts', 'Order_Attachments']);
  put('RAW_MATERIAL', ['RM_Master', 'RM_Categories', 'RM_Code_Sequences', 'Supplier_Master', 'RM_Supplier_Mapping', 'RM_Specification_Rules', 'RM_Inwards', 'RM_Inward_Lines',
    'RM_Issues', 'RM_Issue_Lines', 'RM_Issue_Order_Allocations', 'RM_Issue_Approvals', 'RM_Stock_Ledger', 'RM_Physical_Verification_Header', 'RM_Physical_Verification_Items',
    'RM_Reconciliation_Cases', 'RM_Reconciliation_Actions', 'RM_Inward_Header', 'RM_Issue_Header', 'RM_Issue_Items', 'RM_Inward_Items', 'RM_Batch_Attributes', 'RM_BOM_Standards',
    'RM_Consumption', 'RM_Consumption_Lines']);
  put('PRODUCTION', ['Resin_Production_Entries', 'Resin_Production_Materials', 'Resin_Production_Order_Allocations', 'Cutting_Entries', 'Cutting_Entry_Sizes']);
  put('PACKING', ['Packing_Entries', 'Packing_Entry_Details', 'Packing_Source_Allocations', 'Packing_Dispatch_Lines', 'Packing_Status_Log', 'Outbox_Configuration_Master']);
  put('DISPATCH', ['Dispatch_Entries']);
  put('FINISHED_GOODS', ['FG_Store_Locations', 'FG_Stock_Movements', 'FG_Adjustments', 'FG_Config', 'FG_Verifications', 'FG_Verification_Lines']);
  put('ADMIN', ['Users', 'Access_Templates', 'System_Settings', 'Audit_Log', 'Counters', 'Deletion_Log', 'Posting_Journal', 'Schema_Versions', 'Backup_Log',
    /* Planning & Schedule is locked; its tabs are kept in the Administration workbook only so the schema stays complete. */
    'Planning_Requests', 'Planning_FG_Alloc', 'Weekly_Plans', 'Weekly_Plan_Allocations', 'Planning_Revisions', 'Planning_Plan_Versions', 'Material_Handovers']);
  return m;
})();

VGS.dbForTab = function (name) {
  var d = VGS.TAB_DB[name];
  if (!d) { var e = new Error('No database is assigned to the tab "' + name + '". Add it to VGS.TAB_DB in DatabaseRouting.gs.'); e.code = 'SETUP'; throw e; }
  return d;
};

/** The configured id map, or null when the app runs in single-spreadsheet mode. Reads DATABASES_JSON (written by setupAllSeven). Every one of the seven ids must be present and distinct. */
VGS.databaseIds = function (props) {
  var raw = props && props.getProperty('DATABASES_JSON');
  if (!raw) return null;
  var map; try { map = JSON.parse(raw); } catch (e) { throw new Error('DATABASES_JSON is not valid JSON. Run setupAllSeven() again.'); }
  var seen = {};
  VGS.DB_KEYS.forEach(function (k) {
    if (!map[k] || typeof map[k] !== 'string') throw new Error('DATABASES_JSON has no spreadsheet id for ' + k + '.');
    if (seen[map[k]]) throw new Error('The same spreadsheet id is used for ' + k + ' and ' + seen[map[k]] + '. Each department needs its own file.');
    seen[map[k]] = k;
  });
  return map;
};

/** Looks like one spreadsheet to the repository, but every lookup goes to the workbook that owns the tab. */
VGS.Workbooks = function (books) {
  var router = {
    _multi: true, books: books,
    getSheetByName: function (n) { return books[VGS.dbForTab(n)].getSheetByName(n); },
    insertSheet: function (n) { return books[VGS.dbForTab(n)].insertSheet(n); },
    getSheets: function () { var out = []; VGS.DB_KEYS.forEach(function (k) { out = out.concat(books[k].getSheets()); }); return out; },
    getId: function () { return books.ADMIN.getId(); },
    getName: function () { return books.ADMIN.getName(); },
    /** which workbook a tab lives in (used by the journal to record where a request wrote) */
    dbOf: function (n) { return VGS.dbForTab(n); }
  };
  return router;
};

/** Opens all seven spreadsheets. Throws one clear message naming every file that could not be opened (wrong id, or this Google account has no edit access). */
VGS.openDatabases = function (ids) {
  var books = {}, bad = [];
  VGS.DB_KEYS.forEach(function (k) {
    try { books[k] = SpreadsheetApp.openById(ids[k]); } catch (e) { bad.push(VGS.DB_NAMES[k] + ' (' + ids[k] + '): ' + (e && e.message || e)); }
  });
  if (bad.length) { var err = new Error('Could not open: ' + bad.join(' | ') + '. The Google account that runs this script needs edit access to all seven spreadsheets.'); err.code = 'SETUP'; throw err; }
  return books;
};
