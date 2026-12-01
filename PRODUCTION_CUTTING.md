# Production & Reports › Daily Cutting Report

Records what was actually cut each day and keeps a date-wise register. One entry holds any number of Back, Side or Other sizes. It is an entry and reporting screen only: no planning, no order requirements, no stock allocation, no source-resin fields, and it never moves stock.

## What was added
- `backend/ProdCutting.gs` (new). Two new tabs, `Cutting_Entries` and `Cutting_Entry_Sizes`, created by **1. Set up**.
- `src/js/87-prod-cutting.js` (new), and an appended block in `src/styles.css`. The "Daily Cutting Report" menu item (previously "soon") is now live.
- Nothing in Sales, Raw Material, Material Consumption or Daily Resin was changed. Test files that counted the "soon" items were updated from 4 to 3.

## Data model
| Tab | Key | Holds |
|---|---|---|
| `Cutting_Entries` | `cutting_entry_id` (CUT-YYYY-NNNN) | date, month, purpose, Sales Order ID, flute, totals (sizes, pieces, CBM), remarks, created/updated by and at, version |
| `Cutting_Entry_Sizes` | `cutting_size_id` (CUT-YYYY-NNNN-S01…) | parent entry ID, row order, component, L, W, H, pieces, CBM |

IDs are system-generated, never row numbers. A kept size keeps its ID when an entry is edited; a new size gets a new ID, and a removed ID is never reused.

## Rules
- **CBM** = L × W × H × Pcs ÷ 1,000,000,000 (mm). Stored unrounded (only binary floating-point noise removed). The **entry total is the sum of the unrounded sizes**, not of rounded values; the screen shows 3 decimals.
- **Counting.** Total Entries = distinct Cutting Entry IDs. Sizes Processed = size rows. Pieces and CBM sum over all sizes. All four KPIs follow the period, purpose and search filters.
- **Sales Order ID** is required only when the purpose is Sales Order. It must exist in Sales and must not be a cancelled order. The list is fetched on the server (`prod.cut.orders`), so Cutting users need no Sales permission. For other purposes any order ID is discarded.
- **Validation** (all problems reported at once, nothing written if any fails): date, purpose and flute required; at least one size; each size needs a valid component, L, W, H above 0 and whole Pcs above 0; negative or fractional values are refused.
- **Duplicate saves.** Each open form carries one request ID; repeating Save (double-click, retry) returns the first result and writes nothing.
- **Editing** keeps the same entry ID, checks the version (a stale form gets a CONFLICT message), replaces the sizes, recalculates totals and writes a field-by-field audit entry (header changes from → to, plus a sizes summary). Created By/At never change.
- **Roles.** Record and edit: Admin, Stores, Planning. View and export: those plus Viewer. Sales: no access (same as Daily Resin).
- **Register.** Server returns every size row of the chosen period; the screen pages them 25 at a time. Newest first (date, entry ID, size order). CSV export writes every filtered row with its entry ID (a clean table; in the browser preview it is copied to the clipboard because downloads are disabled there).

## Decisions made without being asked (change if wrong)
1. **Future cutting dates are refused.** Not in the specification; stops typos such as a wrong year.
2. **Default period is the current month** so the register is not empty on opening. Today, Yesterday, Weekly, Monthly and Custom range are available.
3. **A Sales Order that is cancelled cannot be chosen**, but an existing entry for an order cancelled later can still be edited.
4. **Stores and Planning record cutting** (there is no separate Production role in the ERP).
5. **Atomicity.** Google Sheets has no transactions. All validation happens first; the write runs inside one lock; sizes are written before the parent entry, so a crash part-way leaves no entry that looks complete. A true all-or-nothing needs a real database.
6. **The Production Dashboard is not built.** The specification lists it as existing; the menu still shows it as "soon".

## Entry form redesign (13 Nov 2026)
Only the New / Edit Cutting Entry drawer (`cutForm` in `src/js/87-prod-cutting.js`) and appended `cut-entry` CSS changed. The backend and the other screens were not touched.

- **Production Details:** Production Date (default today, no future dates), Shift (Day / Night), Flute (typed) and Sales Order ID / Reference (searchable). The customer shows inside the chosen order, and month and week are a small read-only hint. **Cutting Line, Purpose, Resin reference and the customer box are no longer on the form.**
- **Cutting Sizes & Output:** the two-table layout is kept. Table 1 lists the order's pad specifications with Ordered, Cut so far and Pending, plus Add. Add copies a specification into Table 2. Table 2 is editable, and the same size may be entered twice. + Add Size and Remove work as before. Total Sizes, Total Pieces and Total CBM update instantly. CBM = L × W × T × Pieces ÷ 1,000,000,000, and the distributor is stored but never added. The server recalculates CBM on save.
- **Remarks** is optional. Footer: Cancel, Save Draft, Submit Entry (Save Changes when editing an entry that was already submitted).
- **New entries** are saved as Sales Order cutting. Old entries keep their stored purpose, line and resin link when edited.
- **Stock.** In this module a Draft adds no Finished Goods stock. Submitting is the step that counts the pieces, and Finished Goods stock is worked out from the submitted size rows. Re-saving, or sending the same request twice, cannot add stock twice. Cut so far counts Submitted entries only.
- **Audit.** Create and every field and size change are recorded with the old and new value, the user and the time.

**Differences from the brief (decide if you want them changed):**
1. Cutting has **no Verified status or verification step**, only Draft and Submitted. FG inward happens on Submit. I did not invent a verification workflow.
2. There is **no delete** for cutting entries, so no deletion audit exists to preserve.
3. Flute is still required on Submit (existing rule), so it is marked *.
4. Audit rows carry user ID and name, not email.

**Tests:** `tests/cutting-entry-e2e.js` (26 checks covering the 11 validation points); `prod-cutting-e2e.js` updated to the new form. Not checked against a live Google Sheet.

## Test evidence
- `tests/prodcutting.test.js`: 9 backend tests (roles, stock and Sales Order entries, 5-size entry with exact CBM and unrounded totals, every validation rule with no partial writes, duplicate requests, edit with audit and conflicts, unique-entry KPIs, filters and periods, no writes to other modules).
- `tests/prod-cutting-e2e.js`: 69 browser checks, including the 16 integration points in the brief.
- Regression: Sales (26 backend, 80 browser), Raw Material (12 + 57), Stock (9 + 70), Consumption (10 + 76) and Daily Resin (14 + 73) all pass; the backend suites also pass with the script files loaded in reverse order. The browser preview build passes 37 checks.
