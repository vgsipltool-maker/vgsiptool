> **Legacy.** The seven-spreadsheet design is replaced by the Supabase database (`supabase/README.md`). Kept for reference; the migration rules in `server/README.md` move the data.

# VGS FLOW — Seven-Spreadsheet Integration

Status in one line: **built and tested on an in-memory mock of the seven files. Not yet run against your real Google Sheets, not deployed.** Section 9 lists exactly what you must do for that.

## 1. How it works

One Apps Script project talks to seven independent Google Spreadsheets. No master file. Every tab has exactly one home (`VGS.TAB_DB` in `backend/DatabaseRouting.gs`; a test fails if any tab is unrouted or sits in two files).

| Department | Spreadsheet id | Tabs |
|---|---|---|
| SALES | `1hYey6jkQqCeRxjOqXjiR052nteUMLJVaQk5F3vKgBbM` | Customers, Customer_Banking, Customer_Model_Specs, Model_Pad_Specs, Model_Spec_History, Sales_Orders, Sales_Order_Models, Sales_Order_Pads, Order_Status_History, Order_Revision_History, Order_Drafts, Order_Attachments |
| RAW_MATERIAL | `1n8cq9kl8LwknrSdMgkHWw-_zg58pTlsUwo1SSkhLer0` | the 25 RM_* and Supplier_Master tabs (master, inwards, issues, ledger, consumption, reconciliation, verification) |
| PRODUCTION | `1OonLfJcWk044h9wiMmQj_8BSvhD88qOaaMio7AJW__0` | Resin_Production_*, Cutting_Entries, Cutting_Entry_Sizes |
| PACKING | `1SfkKQjURasna2mbLSDT-So4ya60vP146jgSvEAGJSec` | Packing_Entries, _Entry_Details, _Source_Allocations, _Dispatch_Lines, _Status_Log, Outbox_Configuration_Master |
| DISPATCH | `1NWN8pxmNbk_-RZ--ZrjTI5hPjo9oM9psnjzNMpync3k` | Dispatch_Entries |
| FINISHED_GOODS | `1-LilG9PKX1yVLoo2IhHzZ56XRRsHgSi28yQ0qxxyTUs` | FG_Store_Locations, FG_Stock_Movements, FG_Adjustments, FG_Config, FG_Verifications, FG_Verification_Lines |
| ADMIN | `15wCmvPlI7jf7LqYhEGvc4MSVvNc01tvV0r_u-hcfi5M` | Users, Access_Templates, System_Settings, Audit_Log, Counters, Deletion_Log, **Posting_Journal, Schema_Versions, Backup_Log** (new), and the 7 locked Planning tabs |

Cross-department data is referenced by id (order id, packing detail id, cons id …), never copied. The repository layer (`SheetsRepo.gs`) is handed a *workbook router* that looks like one spreadsheet but sends each tab lookup to its file, so Sales, Raw Material, Production, Packing, Dispatch, Finished Goods, Administration and the Home Command Centre run unchanged. Proof: the entire pre-existing suite (334 tests) passes on the seven-file mock as well as on the single-file mock.

Mode switch: the Script Property `DATABASES_JSON` (written by `setupAllSeven()`). Present → seven files. Absent → the old single spreadsheet. The ids live in `VGS.DATABASES`; to change a file later, edit that map and run `setupAllSeven()` again.

## 2. Transaction safety — what is and is not guaranteed

Google Sheets has **no transaction across files**. This build does **not** claim atomicity. It gives:

1. **One script-wide lock** around every write request (already present), so two requests never interleave.
2. **Idempotency**: every write carries a `request_id`; a repeat is answered from the first result and writes nothing.
3. **Commit-point ordering** (already present): detail rows first, header row last; a crash leaves the old version readable.
4. **Module compensation**: if a step fails, the module reverses its own earlier steps (e.g. Dispatch reverses its Packing carton links).
5. **Posting journal** (`Journal.gs`, tab `Posting_Journal` in ADMIN): the first write of a request opens a `Pending` row; every write is listed as `DB/Tab:op:rows`; the row is closed `Completed` or `Failed` *before the lock is released*. A row still `Pending` after 10 minutes is marked `Interrupted` (script killed or timed out).
6. **Cross-workbook check** (`system.crosscheck`, Super Admin): finds what a hard kill can leave between files. It **repairs** only the safe case — active Packing carton links whose Dispatch record was never written (they are marked Reversed, cartons return to packed stock). It **reports, never changes**: Confirmed dispatches with no carton links; Verified consumptions with no ledger movements; resin entries pointing to a missing consumption.

Honest residual risk: if Apps Script is killed between two file writes, the journal and the check *find* it; most cases are repaired automatically, the rest need a person.

## 3. Set-up (idempotent, repeatable)

From the Apps Script editor (the account must have **edit access to all seven files**):

1. `inspectSeven()` — read-only report per department. Run first.
2. `setupAllSeven()` — for each file: creates missing tabs; writes a header only into an **empty** tab; **appends** only the missing columns to a tab that has a partial header; accepts reordered headers and extra columns; **refuses** (reports `CONFLICT`, changes nothing) when an existing header does not match, looks renamed (`Order ID` vs `order_id`), or a tab has data but no header. Never deletes or overwrites data, never creates a duplicate tab, removes only an *empty* default `Sheet1`, does not stack protections on re-run. Gives wide tabs room for >26 columns. Records every tab in `Schema_Versions` (schema `2026.11.1`). Returns `{ready, report}`; `ready` is false while any conflict remains.
3. Create the administrator (menu 2). The first administrator becomes Super Admin.
4. `installBackupTrigger()` then `backupAllSeven()` once.

`migrateSingleToSeven(sourceId, run)` copies an old single-spreadsheet install into the seven files by column name; dry run by default; refuses any destination tab that already holds data.

## 4. Departments and rules preserved

Raw Material (supplier inward, issue, verified consumption, department return — immutable ledger, no negative stock), Production (resin, cutting), Packing, Dispatch (partial dispatch, over-dispatch refused), Finished Goods (derived stock, blind verification), Administration (server-side auth, salted password hashes, role/permission checks on every action). Planning & Schedule stays **disabled** (module setting off, tabs provisioned in ADMIN only). No employee chat exists.

## 5. Frontend persistence

All data goes through `google.script.run.apiCall`; a success message appears only after the server answers `ok`. Browser storage holds only: theme/UI preferences, the session token (sessionStorage) and an unsent *dispatch draft* — never business records. The live bundle `backend/Index.html` contains no demo backend and no preview flag (test F1); the demo exists only in `preview/index.html`.

## 6. Backups

`backupAllSeven()`: dated copy of each of the seven files into a private Drive folder (`BACKUP_FOLDER_ID`), one `Backup_Log` row each, newest **14 per file** kept (older ones go to the Drive bin), one failing file never stops the others, any failure e-mails the Super Admin(s) and the script owner and shows in `showStatusSeven()`. `installBackupTrigger()` schedules it daily (~02:00), once.

**Restore one tab**: `restoreTabFromBackup('SALES','Customers', <backupFileId>, 'RESTORE Customers')`. It checks the backup tab's columns, takes the script lock, saves the current tab as "`Customers (before restore <time>)`", replaces the rows (by column name) and logs a `Restored` row. **Restore a whole file**: open the backup copy, copy its id, put it in `VGS.DATABASES`, run `setupAllSeven()`.
`VGS.verifyBackupFile(db, fileId)` checks a copy has every tab and header.

## 7. Test report (mock environment)

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | Create customer | **Passed** (mock) | E2E step 1; row is in the Sales file only |
| 2 | Sales order + lines | **Passed** (mock) | 1 order, 1 model, 2 pads in Sales; `orders.get` returns them |
| 3 | Modify order | **Passed** (mock) | version +1, quantity 100→120, revision history row |
| 4 | Supplier + raw material | **Passed** (mock) | rows in Raw Material file only |
| 5 | Material inward raises Store stock | **Passed** (mock) | Stores +2,500 kg |
| 6 | Issue: Store ↓, department ↑ | **Passed** (mock) | Stores −1,000 / Floor:Resin +1,000 |
| 7 | Verified consumption lowers company stock | **Passed** (mock) | draft moves nothing; verify −300; over-consumption refused |
| 8 | Resin + Cutting entries | **Passed** (mock) | resin verify −100 kg; cutting adds 160 pcs to FG |
| 9 | Packing entries + movements | **Passed** (mock) | entry + details in Packing; Ready |
| 10 | Partial dispatch, outstanding qty | **Passed** (mock) | 24 of 160 dispatched, outstanding 136; over-dispatch refused |
| 11 | Finished Goods stock decreases | **Passed** (mock) | FG register −24 |
| 12 | Home dashboard figures | **Passed** (mock) | no section errors; dispatch 24, cutting 160, packing 60 pcs; amounts from order lines |
| 13 | Refresh / reopen persistence | **Passed** (mock) | fresh context (no cache) reads everything back |
| 14 | Duplicate, invalid, unauthorised | **Passed** (mock) | same request id → one dispatch; empty vehicle refused; Viewer/Stores/bad token refused |
| 15 | Interrupted cross-spreadsheet posting | **Passed** (mock) | X1 rollback + Failed journal; X2 orphan detected and repaired; J4 killed request → Interrupted |
| 16 | Backup and restore | **Passed** (mock) | 7 copies, retention 14, failure alert, tab restored, damaged copy refused |

Suites: **359/359** unit/integration tests pass on the single-file mock AND on the seven-file mock (334 existing + 25 new in `tests/seven.test.js`). Browser regression (56 suites): all pass except 3 failures that were already failing before this work — `preview` (older-snapshot upgrade), `rm-e2e` (Stores-user menu text) — and `drafts-e2e`, which fails only under parallel load and passes 24/24 alone. **"Passed (mock)" is not "works on your Google account".** Items that need the real files are in section 9.

## 8. Files added or changed

New: `backend/DatabaseRouting.gs`, `Journal.gs`, `Setup7.gs`; `tests/seven.test.js`. Changed: `Core.gs` (3 tabs), `SheetsRepo.gs` (write hooks), `Code.gs` (multi-mode context, journal), `Service.gs` (request context), `Access.gs` (journal actions Super-only), `Setup.gs` (menu; setup/status/backup delegate in seven mode), `appsscript.json` (scopes for mail + triggers), build lists, `tests/mock-gas.js`, `tests/helpers.js` (7-file mock; default order dates now relative to today — the old fixed dates had silently turned overdue).

## 9. What only you can do (blockers I could not clear)

| Blocker | Why | Exact action |
|---|---|---|
| Live run against the seven sheets | They belong to a Google account this session cannot open (Drive returned "not found") | Open the Apps Script project, run `inspectSeven()`, then `setupAllSeven()`. Send me the printed report if any department says CONFLICT. |
| Authorisation | Google asks the account to approve Sheets, Drive, Mail and Triggers scopes | Run any function once and click Review permissions → Allow. |
| Web-app deployment | Needs your Google account; **no URL exists yet** | Deploy → New deployment → Web app → Execute as *Me* → Access as you decide → copy the URL. |
| Backups verified live | Copies, retention, e-mail alerts and the trigger can only be proven on Drive | Run `installBackupTrigger()` then `backupAllSeven()`; check 7 files in the "VGS FLOW Backups (private)" folder and 7 `Backup_Log` rows; then do one tab restore on a scratch copy. |
| Existing headers unseen | I could not read your seven sheets | `inspectSeven()` tells you per tab; conflicts are listed, never overwritten. |
| Performance on real Sheets | Seven `openById` calls per request plus the journal's two small writes | Measure the first week; if requests feel slow, say so. |
