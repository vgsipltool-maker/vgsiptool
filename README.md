# VGSIPL — VGS FLOW (Supabase edition)

**Current setup:** the business rules in `backend/` run unchanged inside a Node API server (`server/`) and store everything in **Supabase / Postgres** (`supabase/`). Google Sheets and Google Apps Script are no longer used. **Start with `server/README.md`.**

```
server/      API server + set-up and data-migration tools + tests          (start here)
supabase/    the database schema (generated from the rules' column lists) and its verification tools
web/         new React web app (Home › Command Centre so far); the full original interface is served at /classic
backend/     the business rules (ES5, unchanged); the .gs files were written for Apps Script and now run in the server
src/         source of the original full interface (node build.js -> backend/Index.html)
tests/       the 363 original backend tests (on a Google Sheets mock) and the browser tests
```
The sections below describe the original Google Sheets / Apps Script package and its module layout (still accurate for the rules and the screens; ignore the deployment steps).

---

# VGSIPL Sales Management (Phase 1)

Production Sales module for the VGSIPL manufacturing ERP: customers, party-wise saved model specifications, sales orders with revisions, production handover, printable orders with a real QR code.
Google Sheets is the database, Google Apps Script is the API, and the front end is one plain HTML/CSS/JS page.

**Seven-spreadsheet database: read `SEVEN_SPREADSHEETS.md` first** (set-up, journal, backups, blockers). Then `ADMIN_GUIDE.md` to deploy. Nothing in this package runs until it is deployed into your Google account.

## Layout
```
backend/            what you paste into Apps Script
  Core.gs           rules shared by server and browser: schema, validation, CBM maths, permissions, workflow, spec rules
  Service.gs        request handler, sign-in, users, settings, attachments, audit trail
  ServiceSales.gs   customers, specifications, orders, revisions, handover
  RMCore.gs         Raw Material rules: lots, balances, specification check, RM tables, roles (additive installer)
  RMService.gs      Raw Material: master, rules, inwards, stock views
  RMIssues.gs       Raw Material: issues, order allocation, approvals
  RMStock.gs        Raw Material: RM Dashboard + Material Stock (read-only views; batch dates, consumption standards)
  RMConsumption.gs  Raw Material: Material Consumption (report + draft/submit/verify/reverse; only verify moves stock)
  ProdResin.gs      Production & Reports: Daily Resin Report (actual production + material used; posts through Material Consumption; see PRODUCTION_RESIN.md)
  ProdCutting.gs    Production & Reports: Daily Cutting Report (one entry, many Back/Side/Other sizes, CBM per size; see PRODUCTION_CUTTING.md)
  ProdPacking.gs    Packing Department: packing entries by pad size + outboxes, outbox master, one shared stock pool (see PRODUCTION_PACKING.md)
  ProdDispatch.gs   Dispatch Department: dashboard, dispatch entry (partial dispatch, overrides, CBM), order-wise status, register, reports (see DISPATCH.md)
  ProdFinishedGoods.gs  Finished Goods Department: derived stock register, stock movement, store locations, ledger engine (see FINISHED_GOODS.md)
  ProdPlanning.gs       Planning & Schedule: order planning, FG reservation, department requests, weekly production schedule with versions (see PLANNING.md)
  ProdPlanFlow.gs       Planning & Schedule part 2: Cutting / Packing / Dispatch weekly plans (sources, pad sizes), Quick Handover (see PLANNING.md)
  ProdFGStock.gs        Finished Goods part 2: stock report, adjustments & transfers, blind stock verification, stock ageing
  ProdPackingOps.gs Packing Department Phase 2: Order Wise Packing Status, Dispatch Readiness, Packing Report, dispatch-link contract (see PRODUCTION_PACKING.md)
  SheetsRepo.gs     the only code that touches Google Sheets
  Code.gs           doGet (serves the page + QR deep link), apiCall, Google service wiring
  Setup.gs          sheet menu: set up, administrator, integrity check, backups
  Index.html        built page (generated: node build.js)
  appsscript.json   manifest
src/                page source: styles.css, js/*.js, vendor/qr.js (QR encoder)
tests/              backend suite, browser suite, local harness
build.js            bundles Core.gs + QR + src/js + CSS into backend/Index.html
```

## Design rules worth knowing
- **The browser is never trusted.** Every rule (permissions, validation, totals, IDs, spec learning) is enforced in `backend/`; the page repeats some checks only for convenience. Totals are always recomputed on the server.
- **No partial saves.** An order writes its detail rows first and its header row last; the header is the commit point. Half-written attempts are invisible and cleaned up. Retrying the same submission never duplicates an order.
- **Saved specification key = customer + normalised model name.** Orders never change a saved specification; only the explicit confirmed update does (new version, history kept).
- **Bank account numbers** are encrypted (HMAC-SHA256 keystream + MAC, key in Script Properties), visible only to Admins, every view audited.
- **Audit trail** is hash-chained; `audit.verify` detects edits made outside the app.
- **QR code** encodes `<web app address>?order=<ID>`. The ID is validated by `doGet`; the page shows the order only after sign-in and role check.

## Run the tests (Node 18+, no installs for the backend suite)
```
node --test tests/sales.test.js                  # 26 backend tests against a mock of Sheets/Drive/Cache/Lock
FILE_ORDER=reverse node --test tests/sales.test.js   # same, Apps Script files loaded in the opposite order
node --test tests/rm.test.js                     # 12 Raw Material backend tests (also run with FILE_ORDER=reverse)
node build.js && node tests/e2e.js ./shots       # Sales browser walkthrough (needs Playwright + Chromium), 80 checks
node tests/rm-e2e.js ./shots-rm                  # Raw Material browser walkthrough + Sales regression pass, 57 checks
node --test tests/prodcutting.test.js            # 9 Daily Cutting Report backend tests (also run with FILE_ORDER=reverse)
node tests/prod-cutting-e2e.js ./shots-cutting   # Daily Cutting Report browser walkthrough, 69 checks
node --test tests/prodpacking.test.js            # 13 Packing backend tests (also run with FILE_ORDER=reverse)
node tests/packing-e2e.js ./shots-packing        # Packing Dashboard + Daily Packing Entry browser walkthrough, 91 checks
node --test tests/packingops.test.js             # 9 Packing Phase 2 backend tests (also run with FILE_ORDER=reverse)
node tests/packing-ops-e2e.js ./shots-packing2   # Order status, Dispatch Readiness, Packing Report, Excel/CSV/print, 74 checks (needs python3 + openpyxl for the .xlsx check)
node --test tests/dispatch.test.js               # 12 Dispatch backend tests (also run with FILE_ORDER=reverse)
node tests/dispatch-e2e.js ./shots-dispatch      # Dispatch Department browser walkthrough, 75 checks (needs python3 + openpyxl for the .xlsx check)
node --test tests/finishedgoods.test.js           # 10 Finished Goods backend tests (also run with FILE_ORDER=reverse)
node --test tests/fgstock.test.js                  # 22 Finished Goods part 2 backend tests (also FILE_ORDER=reverse)
node tests/fg2-e2e.js ./shots-fg                 # part 2 browser walkthrough, 56 checks
node tests/fg-e2e.js ./shots-fg                  # Finished Goods browser walkthrough, 87 checks (needs python3 + openpyxl for the .xlsx check)
node --test tests/planning.test.js                # 16 Planning & Schedule backend tests (also run with FILE_ORDER=reverse)
node tests/planning-e2e.js ./shots-plan          # Planning & Schedule browser walkthrough, 123 checks
node tests/order-workbench-e2e.js ./shots-workbench  # Order Planning workbench layout + conditional actions, 22 checks
node tests/specs-e2e.js ./shots-specs            # Party-Wise Model Specifications: KPIs, filters, table, Open, Excel export, 39 checks (needs python3 + openpyxl)
node tests/shell-e2e.js ./shots-shell            # sidebar, Settings, Refresh, notifications, unsaved-form kept, 60 checks
node tests/orders-e2e.js ./shots-orders          # Order Status register, cards, quick view, Excel + PDF, 29 checks (needs python3 + openpyxl + pdftotext)
node tests/customers-e2e.js ./shots-customers    # Customer List, Excel import/export, duplicate prevention, 32 checks (needs python3 + openpyxl)
node tests/drafts-e2e.js ./shots-drafts          # Sales drafts + unsaved-changes dialog, 24 checks
node tests/layout-audit.js --widths 1440,1100,800,400   # layout & alignment audit of every screen (see LAYOUT.md), ~12 min
node tests/qr-verify.js && python3 tests/qr-verify.py   # QR encoder vs OpenCV decoder (needs opencv-python)
node tests/devserver.js                          # local copy of the app on http://127.0.0.1:8123 (admin@vgs.test / Adm1nPass!), in-memory data only
```
The tests use a mock of Google's services, so they prove the logic, not Google's behaviour. See the checklist in the admin guide (step 10) for the live verification after deployment.

## Changing the page
Edit `src/`, run `node build.js`, paste the new `backend/Index.html` into the Apps Script `Index` file, then *Deploy → Manage deployments → Edit → New version* (keeps the same address).
