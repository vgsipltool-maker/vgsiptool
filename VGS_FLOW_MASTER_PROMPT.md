# MASTER PROMPT — VGS FLOW Manufacturing ERP (VGSIPL), final version

Paste this whole file into Claude Code, in an empty folder that also contains `VGS_FLOW_source.zip`.

---

## 0. Your mission and the one rule that overrides everything

Build and deliver the VGS FLOW Manufacturing ERP for VGSIPL **exactly as it exists in the final version**, with every module and feature listed below.

**Source of truth.**
1. `VGS_FLOW_source.zip` is the finished, tested implementation (about 11,000 lines of Apps Script backend, about 10,000 dense lines of front-end, 95 test files, and 15 specification documents). Unzip it first. Read `README.md`, then the module documents named in section 5.
2. Where this prompt and the source disagree, the **source and its tests win**. Report the disagreement; do not silently "fix" either side.
3. If the zip is missing, stop and tell me. Do not try to recreate 20,000 lines from this prompt alone: that produces a different, untested product. Only if I explicitly say "rebuild from spec" do you use section 8.

**Do not**: redesign, rename, "improve", modernise the stack, add frameworks, or change any business rule, permission, ID format or calculation. Planning & Schedule must stay **disabled**.

## 1. What the product is

- A manufacturing ERP for VGSIPL (cooling-pad manufacturer, Gurgaon). Brand name in the UI: **VGS FLOW**. Turquoise brand colour, light backgrounds, rounded cards, soft shadows.
- **Stack (fixed):** Google Sheets is the database, Google Apps Script is the API, the front end is a single self-contained `Index.html` (plain HTML/CSS/JS, no framework). Backend is **ES5 only** (no `let/const`/arrow functions/classes in `.gs`).
- Front-end source is `src/js/*.js` (concatenated by filename order) plus `src/styles.css` plus `src/vendor/qr.js`. `node build.js` produces `backend/Index.html`. `node build-preview.js` produces `preview/index.html`, a browser-only demo that runs the real backend rules against an in-memory Sheets simulator with demo data.
- **Preview mode** (`window.__PREVIEW`) must always show a visible warning: not connected to Google Sheets, demo data kept in the browser. Never claim live persistence is verified; it has only been tested against the mock (`tests/mock-gas.js`).

## 2. Architecture rules (do not break)

1. The browser is never trusted. Every permission, validation, total, ID and rule is enforced in `backend/`. The page repeats checks only for convenience.
2. Permission enforcement: `VGS.handle` → `VGS.ACC.allowed(user, action, payload)` for every handler. `backend/Access.gs` maps each action to `'v|<screen>'`-style grants. A test fails if any handler is unclassified. Default deny. The front end uses `can('action')` and the same grants for the sidebar and route guard.
3. Module registration pattern: `VGS.modules.push(function (reg) { reg('action.name', false, function (ctx, user, p) { ... }) })`.
4. Writes run inside the lock (`ctx.lock.run`). Header row is written last (commit point); a failed write removes the detail rows written before it. Each open form carries one request ID; repeated saves return the first result and write nothing (no duplicates on double-click or retry).
5. Stock is **derived from an append-only movement ledger**; nothing is typed in; cancellations append reversing rows; never edit or delete ledger rows, transaction IDs or audit rows.
6. Audit trail is hash-chained (`audit.verify`). Bank account numbers are encrypted and Admin-only, every view audited.
7. **Units are never combined**: CBM and PCS stay separate; pad CBM and outbox/block CBM stay separate; kg and other units stay separate. Blank is not zero (shown as "—").
8. CBM = L × W × H × pcs ÷ 1,000,000,000 (mm), stored unrounded. Dates and week numbers: ISO 8601, IST.
9. Mock rules for tests: booleans and flags stored as `'1'` / `''`; numeric columns are coerced to numbers.
10. Backend file lists live in `tests/helpers.js` (`ALL_FILES`) and `build-preview.js`; any new `.gs` file must be added to both.

## 3. Roles and access

- Roles: **Super Admin** (one owner), Admin, Sales, Stores, Planning, Viewer. There is **no** Production or Dispatch role: Admin, Stores and Planning dispatch; Viewer reads; Sales cannot open Production, Packing, Dispatch.
- Access is **invitation-only and email-based** (72-hour one-time activation code stored hashed, then the person sets a password; no self-registration). 5 wrong passwords or codes lock for 15 minutes; sessions last up to 6 h idle and are re-checked on every request. Only the Super Admin manages access (permission tree per screen with View / Create / Edit / Export / Cancel-Reverse levels, access templates, convert-from-old-role, audit of every change). See `ACCESS_MANAGEMENT.md`.
- Settings: Appearance & Theme (company default by admins, personal display for everyone unless disabled), backend connection status, company settings. See `APPEARANCE.md`.

## 4. Shell and navigation (sidebar order)

Home (Command Centre) · Sales · Planning & Schedule (locked, shows "Temporarily Disabled") · Raw Material · Production & Reports · Packing Department · Dispatch Department · Finished Goods Department · Refresh · Settings · Collapse.
Top bar: fixed 56px height; breadcrumb; global search (orders, customers); notifications; user menu. Sidebar collapses to icons. Unsaved-form protection (dialog) and Sales drafts exist. Layout rules are in `LAYOUT.md` and `RM_UI_LAYOUT.md`.

## 5. Every module, with the document that specifies it

Build, keep and verify **all** of these. Each line names the document to read in the zip.

**Home › Command Centre** (`COMMAND_CENTRE.md`). Monthly management dashboard: Month/Year selector, Refresh, Export Excel (7 sheets), Download PDF, last-refresh time; six KPI cards (Total Orders, Pending Orders as of now, Orders Dispatched, Order Amount, Dispatch Amount, Pending Amount, ₹ in Lakh/Crore); Production Summary flow Resin → Cutting → Packing → Dispatch → Scrap plus a Production Trend chart with a series switcher and tooltips; Top 3 Parties (Order Wise / Dispatch Wise, by amount or CBM, grouped by Customer ID); Attention Required (Overdue Orders, Raw Material Shortage, Pending Dispatch, RM Reconciliation, Stock Verification, all "as of now"); Order & Dispatch donut (Not / Partially / Fully dispatched); Quick Actions (New Order, Material Inward, Material Issue, Resin Entry, Cutting Entry, Packing Entry, Dispatch Entry, each permission-gated). Scrap shows "Data Unavailable" until an Admin confirms the scrap formula. Backend `HomeMonth.gs`, action `home.month`.

**Sales** (`README.md`, `ADMIN_GUIDE.md`, `SALES_BULK_DELETE.md`). Customer List (Excel import/export, duplicate prevention), Party-Wise Model Specifications (versioned, KPIs, filters, Excel export; key = customer + normalised model name; orders never change a saved spec), New Order form (pad lines, resin, distributor, CBM, totals recomputed on the server), Order Status register (cards, quick view, Excel + PDF), order revisions, send to production, printable A4 order with a real QR code (`<web app address>?order=<ID>`), drafts, bulk delete, audit trail.

**Planning & Schedule** (`PLANNING.md`, `PLANNING_LOCK.md`). Fully built (Order Planning workbench, department requests, Weekly Production Schedule with versions, Friday deadline, conflict protection, prints, Quick Handover) but **locked**: every `plan.*` request returns `MODULE_DISABLED` unless the Super Admin re-activates it. Keep it locked and disconnected from other modules.

**Raw Material** (`RAW_MATERIAL.md`, `RM_DASHBOARD.md`, `RM_UI_LAYOUT.md`). Six sidebar screens: RM Dashboard; RM & Supplier Master; Material Inward (New Inward Entry + Inward Register; Supplier or Department Return; return reason; Row 1 Date | Received From, Row 2 Supplier/Department | Reference; table Material Name | Specification / Grade | Quantity | Unit | Remove; portal dropdown that never clips and flips upward); Material Issue (allocate orders later / link orders now / general department; specification check with "Awaiting Approval"); Material Stock (Stores / Floor / Quarantine / Rejected, batch dates, consumption standards); Material Reconciliation (daily / monthly / custom range; shortage, excess, pending and partial variances; investigation cases, recount, link, correction, authorised adjustment, audit, export; unconsumed issued material stays floor stock and is never auto-classified as a shortage). Material Consumption reporting (draft / submit / verify / reverse; only Verify moves stock). Stock formula: Closing Floor Stock = Opening + Issued − Verified Consumed − Returned ± authorised adjustments.

**Production & Reports** (`PRODUCTION_RESIN.md`, `PRODUCTION_CUTTING.md`). Production Dashboard; Daily Resin Report (entry ID `RPE-YYYY-NNNN`; Draft → Submitted → Verified, Returned, Cancelled, Reversed; verifier is never the entering user; material lines from the RM master; blank is not zero; ratios use period totals; Sales Orders optional); Daily Cutting Report (one entry, many Back/Side/Other sizes; CBM per size; order table with Ordered / Cut so far / Pending; Draft and Submit; field-level audit; version conflict protection). Open question documented: Scrap % formula.

**Packing Department** (`PRODUCTION_PACKING.md`). Packing Dashboard; Daily Packing Entry (source = a Cutting Entry ID; availability = cut − packed; overpacking refused on screen and on the server; outbox master; full/partial outbox maths); Order Wise Packing Status; Dispatch Readiness (approval step before dispatch); Packing Report (Excel/CSV/print).

**Dispatch Department** (`DISPATCH.md`). Dashboard; New Dispatch Entry (partial dispatch, stock dispatch against an open order, overrides, CBM); order-wise status; register; reports. Entries must be Ready (approved in Dispatch Readiness). No consignee master. GSM and stock location are shown as "—" because they are not recorded.

**Finished Goods Department** (`FINISHED_GOODS.md`). Master Stock Register (derived), Stock Report, Stock Adjustments & Transfers, blind Stock Verification, Stock Ageing & Dead Stock, Stock Movement, Store Locations (location transfers move whole cartons and never create or destroy stock).

**Platform** (`ADMIN_GUIDE.md`, `ACCESS_MANAGEMENT.md`, `APPEARANCE.md`, `LAYOUT.md`). Deployment steps, setup menu in Sheets (set up, administrator, integrity check, backups), QR deep link, theme system, layout audit.

## 6. Quality gates (all must be true before you say "done")

Run from the unzipped folder (Node 18+, Playwright + Chromium installed):

```
export NODE_PATH=$(npm root -g):$(pwd)/node_modules
node build.js && node build-preview.js
node --test tests/*.test.js            # about 4 minutes; expect 0 failures (334 at hand-over)
node tests/command-centre-e2e.js       # 31 checks
node tests/rm-ui-layout-e2e.js         # 27 checks
node tests/<name>-e2e.js               # every browser test; run them in the background
```

Failures that already existed at hand-over (report, do not hide): `cutting-redesign-e2e`, `drafts-e2e` (can fail under load; passes alone), `fg-verify-e2e` (1), `planning-e2e` (the module is locked), `preview` (1), `rm-e2e` (the "Stores user…" sidebar check). Anything beyond these is a regression you must fix.

## 7. Deliverables and the honest report

1. The working folder, built (`backend/Index.html`, `preview/index.html`), with tests passing as above.
2. A short deployment note for Google Apps Script (follow `ADMIN_GUIDE.md`), including the live verification checklist (step 10). **The ERP has never been run against real Google Sheets**; say so, and list exactly what the live check must confirm.
3. A final report (one to two minutes of reading): what was built, test counts, the known limits below, and anything that differs from the source.

Known limits to state plainly:
- Everything is verified on the mock and in the browser preview only.
- Amounts are the stored order-line amounts; the ERP stores no GST. Dispatch value is matched to order lines by pad dimensions with an average-price fallback; stock dispatches are unpriced.
- Cutting has no Verified state; the Command Centre counts non-draft entries.
- Scrap % shows "Data Unavailable" until the scrap formula is confirmed.
- PDF uses the browser print dialog; the artifact viewer blocks downloads, so exports are verified only in a real deployment.
- The Command Centre's KPI and party links open Sales Orders without a month filter (no hash filter exists).
- An open question: should a deleted customer's name be reusable right away?

## 8. Only if I say "rebuild from spec" (zip unavailable)

Build in this order, one phase at a time, each with its own backend tests before the screen: (1) Core, Sheets repository, auth, access, audit, settings, shell; (2) Customers, specifications, orders, revisions, PDF/QR; (3) Raw Material master, inward, issue, ledger, stock, consumption, dashboard, reconciliation; (4) Resin, Cutting; (5) Packing; (6) Dispatch; (7) Finished Goods; (8) Planning, then lock it; (9) Command Centre; (10) layout rectification. Use the documents' rules verbatim. State at the start that the result will not be identical to the tested version, and list the documents you were given.
