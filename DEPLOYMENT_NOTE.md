> **SUPERSEDED.** This note describes the Google Apps Script / Google Sheets deployment, which is no longer how VGS FLOW runs. The current setup (Supabase + Node server) is in `server/README.md`. Kept for reference only.

# VGS FLOW — Deployment note (Google Apps Script)

**Status: never run against real Google Sheets.** Everything has been verified only on the in-memory mock (`tests/mock-gas.js`) and in a browser against that mock. The first live deployment is the first real test of Google's behaviour (locks, quotas, Drive, Sheets writes, Cache, time zone).

This note follows `ADMIN_GUIDE.md` section 2, with one correction: **the guide's step 3 lists only 14 backend files; the package has 29 `.gs` files plus `Index.html` and `appsscript.json`. Paste all of them.** (Order does not matter.)

## Files to paste into the Apps Script project
Script files (29): `Access.gs, Code.gs, Core.gs, HomeMonth.gs, ProdCommand.gs, ProdCutting.gs, ProdDashboard.gs, ProdDispatch.gs, ProdFGStock.gs, ProdFinishedGoods.gs, ProdPacking.gs, ProdPackingOps.gs, ProdPlanFlow.gs, ProdPlanning.gs, ProdResin.gs, RMConsumption.gs, RMCore.gs, RMInward.gs, RMIssue.gs, RMIssues.gs, RMMaster.gs, RMReconcile.gs, RMService.gs, RMStock.gs, RMStockReport.gs, Service.gs, ServiceSales.gs, Setup.gs, SheetsRepo.gs`
HTML file: `Index.html` (create as an HTML file named exactly `Index`).
Manifest: `appsscript.json` (time zone Asia/Kolkata, V8, web app executes as the deployer, access ANYONE_ANONYMOUS, scopes: spreadsheets, drive, script.container.ui).

## Steps
1. New Google Sheet named `VGSIPL Sales Database` (sign in as the account that should own the data).
2. Extensions → Apps Script. Add all files above. Show and replace the manifest. Save.
3. Reload the Sheet. Menu **VGSIPL Sales → 1. Set up (tabs, private folder, data key)**. Authorise (Review permissions → Advanced → Go to project → Allow). Run it again.
4. Project Settings → Script properties → copy `DATA_KEY` into a password manager (needed to read bank account numbers; never lost).
5. Menu **2. Create or reset an administrator** (this is the Super Admin owner).
6. Deploy → New deployment → Web app → Execute as **Me**, access **Anyone**. Copy the `/exec` URL. Sign in and change the password.
7. Your name → Company settings: legal name, address, GSTIN, phone, email, resin list, first order number.
8. Your name → User & Access Management: invite people (72-hour one-time code, then they set a password).
9. Optional: Triggers → `dailyBackup`, day timer.
10. Run the live verification checklist below.

**Updating later:** Deploy → Manage deployments → Edit → New version. Never "New deployment" (it changes the address and breaks printed QR codes).
Run **1. Set up** again after any update so new columns are added.

## Live verification checklist (what the mock cannot prove)
Use a test customer and test orders; cancel them afterwards (they stay in the audit trail).

1. **Setup:** every tab created, private Drive folder created, `DATA_KEY` present, menu items work (`Show status`, `Check integrity and repair`, `Make a backup copy now`).
2. **Sign-in:** admin login works; 5 wrong passwords lock 15 minutes; invited user activates with the code and sets a password; session expires after idle.
3. **Locking and idempotency:** double-click Save on an order and on one entry of each kind (resin, cutting, packing, dispatch) → exactly one record. Two people saving at once → no lost or duplicated IDs (order, customer, RPE-, packing, dispatch IDs).
4. **Sales:** add customer (duplicate refused), Excel import/export, party-wise spec, new order with totals matching the screen, revision, send to production, bulk delete, draft recovery.
5. **QR:** print an order, scan the QR on a phone; it opens `<web app URL>?order=<ID>` and asks for sign-in. Confirm it still works after a *New version* deployment.
6. **Raw Material:** inward (supplier and department return), issue (with and without orders), consumption draft → submit → verify (only Verify moves stock), reversal, stock by Stores/Floor/Quarantine/Rejected, reconciliation.
7. **Production:** resin entry (verifier ≠ enterer), cutting entry with several sizes and version-conflict message.
8. **Packing → Dispatch → Finished Goods:** pack from a Cutting Entry ID (overpacking refused), approve in Dispatch Readiness, dispatch (only Ready entries; partial dispatch), stock register changes match; blind stock verification; location transfer neither creates nor destroys stock.
9. **Ledger:** cancel a movement → a reversing row is appended; no ledger, transaction ID or audit row is editable. Run **Check integrity and repair** → audit chain verifies (`audit.verify`).
10. **Access:** Sales user cannot open Production, Packing, Dispatch (server refuses, not only the menu); Viewer is read-only; direct API calls without permission are denied; bank account number visible to Admin only, and each view is audited.
11. **Planning & Schedule** shows "Temporarily Disabled" and every `plan.*` request returns `MODULE_DISABLED`.
12. **Command Centre:** month selector, six KPI cards, Top 3 parties, Attention Required, donut, quick actions; Excel export (7 sheets) downloads; Download PDF opens the browser print dialog; Scrap shows "Data Unavailable".
13. **Dates and units:** dates and ISO week numbers are IST; CBM and PCS never added together; blank shows "—".
14. **Performance and quotas:** screens load with real data volumes (each request reads whole tabs); no 6-minute or lock-timeout errors.
15. **Preview file:** `preview/index.html` must show the visible banner "not connected to Google Sheets, demo data kept in the browser". It is a demo, not the deployed app.

## Known limits (state to staff)
- Amounts are the stored order-line amounts; no GST is stored. Dispatch value is matched to order lines by pad dimensions with an average-price fallback; stock dispatches are unpriced.
- Cutting has no Verified state; the Command Centre counts non-draft entries.
- Scrap % shows "Data Unavailable" until an Admin confirms the scrap formula.
- PDF uses the browser print dialog; Excel/PDF exports are verified only in a real deployment.
- Command Centre KPI and party links open Sales Orders without a month filter.
- Open question: should a deleted customer's name be reusable right away?
