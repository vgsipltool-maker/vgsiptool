# VGSIPL Raw Material module

Lives inside the same app and sign-in as Sales. Sidebar: **Raw Material** (directly below Sales) → **RM Dashboard** (landing) · **Material Stock** · RM & Supplier Master · Material Inwards · Material Issue.

## What it does
- **RM & Supplier Master.** Material (type, grade) + supplier + the specification for that pair. A supplier is typed in once (all details mandatory), then picked from a list. No duplicate pair, many-to-many, edits need a reason, nothing is deleted (Active/Inactive), full history. Dashboard: total RMs, suppliers, active materials, material types.
- **Material Inwards.** *Supplier inward* (date, supplier, PO, invoice, received by) or *Production floor return* (original issue ID, department, shift/time, reason, received by). Multi-line: type, grade, batch/lot, packaging, packages × qty per package = auto total, QC status. Accepted → Stores; Quarantine/Rejected are never issuable. QC release/reject needs a reason. A return moves floor → Stores, cannot exceed what was issued or what the department still holds.
- **Material Issue.** Three modes: *allocate orders later* (Pending Order Allocation), *link orders now* (several orders per batch, planned CBM each), *general department issue* (reason mandatory). Stock is validated against Stores before confirming. Partly used packages are issued as loose quantity.
- **Specification check.** Issued material is compared with each linked order. Result: **match** → eligible; **mismatch** → issue held (“Awaiting Approval”), the red *MATERIAL SPECIFICATION MISMATCH* table (order, customer, model, approved vs requested material, reason, required approval); **missing rule** → manual verification; **orders in one batch needing different material** → batch conflict. Override = Planning/Admin, reason, name, role, time, audit; bound to the exact findings, so changing orders or material cancels it. **Stores cannot bypass.**
- **Accounting.** Stock is *derived from an append-only movement ledger* (never edited; cancellations append reversing rows). Separate Stores / Floor / Quarantine / Rejected balances. No negative stock; every save has a request id so a double-click or retry cannot post twice. Linking or changing orders later **never** moves stock. *Issued ≠ consumed*: consumption will come from the future DPR; the batch screen shows “Produced” as pending that module.

## Setup you must do once
1. Add rules under **RM & Supplier Master → Approved specification rules** (e.g. Resin / resin type *Dura* → Resin Dura-X). Until a rule exists, orders that need that material show “Missing → manual verification”. The system never guesses a requirement.
2. Admin → *Edit departments* if the default list (Resin, Oven, Maintenance, Scrap, Cutting, Packing, Other) needs changing.
3. Create **Stores** and **Planning** users.

## Where this differs from the request (read this)
| Request | What was built | Why |
|---|---|---|
| Sales schema may lack material specs: report, don't change Sales | Sales stores only **resin type and colour** per model. A separate **RM_Specification_Rules** table maps those to approved materials. Hardener, glue, paper, packing etc. have no Sales requirement at all, so they show “Missing” unless a rule of type *any* is added. | Sales was not changed; nothing is invented. |
| Table `RM_Audit_Log` | RM events go into the shared hash-chained **Audit_Log** (module “Raw Material”), shown per record in each screen. | Reuses the tamper-evident chain; a second log would weaken it. |
| Extra table | `RM_Issue_Approvals` (override records). | Needed for the approver/reason/time requirement. |
| Roles | New **Stores** and **Planning** roles (Stores can't approve overrides). | Required to enforce “Stores cannot bypass”. |
| Planned CBM above ordered | Warning, not a block. | Partial/extra planning is normal; blocking would stop production. |
| Quantities in different units | Never added together (KG and Litre totals shown separately). | Avoids meaningless sums. |
| Export | Deployed app downloads CSV. In the artifact preview the CSV is copied to the clipboard instead. | Preview frame blocks downloads. |

## Shared files touched (everything else in Sales is byte-identical)
| File | Change |
|---|---|
| `backend/Core.gs` | **4 lines appended** at the end: run installers registered by module files, mark core ready. 0 lines altered. |
| `src/js/90-shell.js` | Sidebar renders extra groups from `window.NAV_MODULES`, route hook `window.ROUTE_HOOKS` before “Not found”, role-aware landing page (Sales users still land on Customer List), Sales group hidden for users with no Sales access. 6 lines replaced, 15 added. |
| `src/styles.css` | Appended RM rules only (0 lines removed). |
| `tests/helpers.js`, `tests/sales.test.js`, `tests/e2e.js`, `tests/preview.js` | Load the RM files; the three assertions that said “exactly one sidebar group / modules == [sales]” now say Sales first, Raw Material second. |
| `build-preview.js`, `src/preview/preview-ui.js` | Preview only: bundle RM files; add missing RM tabs to an older saved snapshot. |

## Evidence (run before delivery)
- Baseline hashes of every Sales file were recorded first (`.baseline/`). Unchanged and byte-identical: `ServiceSales.gs`, `Service.gs`, `SheetsRepo.gs`, `Code.gs`, `Setup.gs`, and all Sales screens (`00-util`, `10-api`, `15-forms`, `20-customers`, `40-orderform`, `50-orders`, `60-specs`, `70-admin`).
- Sales backend tests 26/26 and RM backend tests 12/12, in normal and reversed file-load order. Sales schema and access rules compared programmatically with the pre-RM copy: identical for existing roles.
- Sales browser walkthrough 80/80 (customers, orders, revisions, specs, print/QR, roles). RM browser walkthrough 57/57, including: Sales tables byte-identical after a full RM session; each Sales screen re-opened; Sales users never see Raw Material; phone-width layout.
- Preview build 17/17, including upgrading a saved older snapshot without losing Sales data.

## RM Dashboard and Material Stock (added later; read-only over the modules above)
**Files.** New: `backend/RMStock.gs`, `src/js/80-rm-dashboard.js`, `src/js/82-rm-stock.js`, `tests/rmstock.test.js`, `tests/rm-stock-e2e.js`. Edited: `src/js/72-rm-common.js` (menu: RM Dashboard, Material Stock, Master, Inwards, Issue; two routes), `src/js/90-shell.js` (one line: opening a module group goes to its `home` page), `src/styles.css` (rules appended, 0 removed), `build-preview.js` and `tests/helpers.js` (file lists). `Core.gs`, all Sales files, `RMCore.gs`, `RMService.gs`, `RMIssues.gs` and the Master / Inwards / Issue screens are byte-identical to the copy taken before this work.

**How stock is calculated.** Nothing is typed in. Every row comes from the existing append-only movement ledger: supplier receipt → Stores; issue → department (company total unchanged); production return → Stores; QC hold/reject stay in their own areas. One row per batch, per place (Stores / each department / quarantine / rejected), so *750 KG in Main RM Store* and *450 KG in Resin Department* are separate rows. Issued stock is **not** treated as consumed; consumption will reduce stock when the Daily Production Report exists.

**Dashboard.** Six cards (grades, shortages, expiring in 30 days, Stores stock, floor stock, pending QC) are calculated on every load; quantities are shown per unit and never added across units. *Requirement vs availability* uses: net additional = planned − already given to the batch (issued net of returns, plus quantities reserved by issues awaiting approval); available = approved Stores stock − reservations; shortage = MAX(0, net − available). Grade and unit must match. Several orders in one batch are supported (requirement is counted once per batch and order line). Specific standards (resin type / colour) override a generic "every order" standard; an approved specification rule that names a different grade removes the material from that order. **FIFO / FEFO** card: eligible Stores stock only; lots with an expiry date go earliest-expiry first, the rest oldest-received first; expired, quarantined, rejected, reserved and department-held stock is never listed.

**Two small additive tables (created by "1. Set up", no existing table changes).**
| Table | Why it exists |
|---|---|
| `RM_Batch_Attributes` | Manufacturing, expiry and retest date and physical store location per batch. Inward does not capture them, so they are entered from the drawer (Stores/Admin, reason required, audited) from the supplier certificate. Nothing is ever auto-assigned: a batch with no expiry date is "Not applicable" and issued FIFO. |
| `RM_BOM_Standards` | Approved quantity of a material per CBM of finished product (Planning/Admin, reason required, audited). Sales holds no consumption data, so without a standard a material with open orders shows **Pending Verification**. No value is invented. |

**Deviations you should know about.**
1. The approved desktop preview code was not attached to the request. Layout follows the written specification and the existing ERP design system; compare it with your preview and tell me what differs.
2. *Authorized FIFO/FEFO override with reason and audit* is **not enforced**. Doing so means changing the Material Issue screen, which was out of bounds. The priority is advisory: expired or lower-priority lots can still be selected in Material Issue. This is the main gap.
3. Reservations are approximated as quantities on issues in **Awaiting Approval**. There is no separate reservation document yet.
4. The *Approved* filter matches the badge, so batches expiring soon or expired have their own filter. *QC Hold* shows quarantined and rejected batches.
5. Ageing bands (0–30 / 31–60 / 61–90 / over 90 days) use the first supplier receipt date, not "last movement".
6. Consumption / DPR is not built.

**Roles.** View: Admin, Stores, Planning, Viewer. Edit batch dates: Admin, Stores. Edit consumption standards: Admin, Planning. Sales role: no access.

**Evidence.** `tests/rmstock.test.js` 9/9 (balances after receipt, issue and return; department transfer leaves company total unchanged; returns reconcile; QC hold and rejected excluded; FIFO/FEFO order; expired excluded; formulas and Pending Verification; reservations; reading changes no Sales or RM table), both file-load orders. `tests/rm-stock-e2e.js` 70/70 in a real browser (cards, filters working together, Reset, CSV of filtered rows, drawer fields and close, role gating, tablet width, no console errors). Earlier suites re-run unchanged: Sales 26/26, RM 12/12, Sales browser 80/80, RM browser 57/57 (only its sidebar assertion updated), preview 24/24.

## Material Consumption (added later; reporting module plus one small posting workflow)
**Files.** New: `backend/RMConsumption.gs`, `src/js/84-rm-consumption.js`, `tests/rmcons.test.js`, `tests/rm-cons-e2e.js`. Edited, additively: `src/js/72-rm-common.js` (one menu entry below Material Issue and one route line; nothing removed), `src/styles.css` (rules appended, 0 removed), `build-preview.js` and `tests/helpers.js` (file lists), and the menu assertions in `tests/rm-e2e.js` / `tests/rm-stock-e2e.js` (a sixth link). Every other file, including Sales, `RMCore.gs`, `RMService.gs`, `RMIssues.gs`, `RMStock.gs` and the Dashboard, Stock, Master, Inwards and Issue screens, is byte-identical to the copy taken before this work (`.baseline/sha256-before-consumption.txt`).

**No consumption record existed, so a minimal one was needed.** The specification says not to build a duplicate process if actual consumption is recorded elsewhere. Nothing in the ERP records it (no DPR), so *New entry* on the screen creates the record. A future DPR can write to the same record through `source_ref`.

**Stock rules.**
- Draft and Submitted are provisional: the report shows them (flagged), but stock does not move.
- **Verify** is the only step that posts. It moves the lot from `Floor:<department>` to *Consumed* in the existing ledger, once (idempotent by movement key), and is refused if the department no longer holds the quantity. The verifier must be a different person from the recorder and the submitter (Admin or Planning).
- A verified record is corrected only by **Reverse** (reason required), which appends reversal rows. Nothing is edited. Drafts can be edited, returned or cancelled.
- Opening, filtering or exporting the report never writes. Daily, Weekly, Monthly and Custom are the same records read over different dates; one record is one deduction.
- Because the Dashboard and Material Stock read the same ledger, consumption lowers *Production Floor Stock* there automatically. Those screens were not changed.

**Report rules.** Production CBM is counted once per production entry (the `source_ref`, or the record itself when none). Records sharing a `source_ref` must carry the same CBM. Per-CBM = KG ÷ distinct entries' CBM for that material, shown to three decimals, **N/A** when there is no CBM. Quantities in other units are listed separately, never added to KG. Comparison: previous period; same period last month / last year (shifted by calendar month, clamped); custom compares the preceding range of equal length; *compare only the elapsed portion* is offered when the period is unfinished. No percentage is shown when the comparison value is zero. Arrows are neutral (not red/green) because more or less material is not good or bad by itself; red/green appears only for variance against an **approved** standard (`RM_BOM_Standards`, KG only, entries where a single standard resolves).

**Two small additive tables** (created by "1. Set up"): `RM_Consumption` (header: date, department, line, shift, source entry, run, CBM, status, recorded / submitted / verified by and times) and `RM_Consumption_Lines` (lot, quantity, GSM, flute).

**Deviations you should know about.**
1. The approved desktop preview code was again not attached. Layout follows the written specification and the existing design system.
2. Flute and GSM are typed on each Paper line (no master list exists). Production line is free text; filter options are built from recorded data. Supplier comes from the lot's receipt.
3. Attribute filters (grade, flute, GSM, suppliers) are entry-level for the material they describe: *Resin Grade = X* keeps entries that used X and narrows resin lines to X; it does not hide the entry's other materials.
4. The default view includes Draft and Submitted. Set Entry Status to Verified for posted figures only.
5. Variance against standard covers only entries where a standard can be resolved; coverage is shown.
6. One person cannot both record and verify, so a single-user deployment can create but not post entries.
7. The Material Issue screen's *remaining returnable* figure does not subtract consumption (that screen was not changed); an over-return is still blocked by the stock check.
8. Linked Sales orders are looked up read-only from the Issue's order allocations, matched on the production batch / run ID.

**Roles.** View report: Admin, Stores, Planning, Viewer. Record, submit, return, cancel: Admin, Stores, Planning. Verify and reverse: Admin, Planning. Sales role: no access.

**Evidence.** `tests/rmcons.test.js` 10/10 in both file orders (verification-only movement; replay and double-verify do not deduct twice; stock gone before verification is refused; reversal; validation and idempotent create; periods; comparisons incl. elapsed and custom; filters, units and CBM-once; variance; Sales and RM tables unchanged by reads). `tests/rm-cons-e2e.js` 76/76 in a real browser. Regression: `sales.test.js` 26, `rm.test.js` 12, `rmstock.test.js` 9, `e2e.js` 80, `rm-stock-e2e.js` 70, `rm-e2e.js` 57, `preview.js` 28.

