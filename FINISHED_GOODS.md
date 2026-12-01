# Finished Goods Department

Sidebar group **Finished Goods Department** → *Finished Goods Stock Register*, *Stock Movement*. Store locations are maintained under the user menu → **Finished Goods Store Locations** (Settings). Nothing in Sales, Raw Material, Production, Packing or Dispatch was redesigned; the only shared-code edit is a small hook in `90-shell.js` that lets a module add a link to the Settings menu.

## How stock is worked out (nothing is typed in)
Every quantity is derived on each read from records the other departments already keep. There is no stock total to drift out of step.

| Stock event | Source record | Effect |
|---|---|---|
| Production inward | Cutting entry sizes | + Non-Packed pcs |
| Packing | Packing entry details / allocations | Non-Packed → Packed. **Total does not change** |
| Packing cancelled | Allocations are removed | Packed → Non-Packed |
| Dispatch confirmed | Dispatch lines (Active) | − Packed pcs and − outboxes. Cannot go below zero |
| Dispatch cancelled | Line marked Reversed | Stock Return (+) |

Only two things are stored: **FG_Store_Locations** (the locations master) and **FG_Stock_Movements** (Location Transfers). Both are new tabs; no existing tab or column changed.

## Register
One row per product line **and location**. A line is: party · model · Back/Side · L × W × H · distributor (mm) · resin (· flute for General Stock). Rows are never merged across party, model, type, size, distributor, location. Stock that belongs to no order is its own **General Stock / Unallocated** party.

- **Distributor** is the pad specification in millimetres (as in the Sales order), not a dealer.
- **Pad CBM** = L × W × H × pcs ÷ 10⁹. **Outbox CBM** = outbox L × W × H × outboxes ÷ 10⁹. They are shown separately and never added.
- **Pcs / Outbox** shows *Mixed* when a line holds more than one packing configuration (e.g. 5 × 10 + 6 × 5 = 80 pcs in 11 outboxes) or a partial carton. The View panel lists every configuration with its Packing Entry and Sales Order.
- Filters: Party, Model (list follows the party), Pad Type, Stock Location (incl. *Unassigned*), Stock Status, search (model, dimensions such as `750 x 500`, distributor, location). KPI cards, footer total and export always follow the filters. *Packed Only* / *Non-Packed Only* hide the other half so the screen, cards and export agree.
- Export: **Excel** (Summary + Stock Register sheets; outbox size, outbox CBM, location code, linked orders included) and **CSV**. Scope selector: *Filtered view* or *Full register*.

## Locations (Settings › Finished Goods Store Locations)
Fields: auto ID (FGL-0001…), name, unique code (upper-cased), warehouse/store, zone/section, rack/shelf, description, Active/Inactive. Nothing is built in or hard-coded. Admin adds/edits/(de)activates; Stores/Planning/Viewer can read.
- No location needed: unlocated stock shows **Unassigned**.
- Locations are never deleted. Deactivating keeps the stock where it is, keeps all history, hides the location from new selections, and keeps it filterable (labelled *inactive*) while it holds stock or history.
- **Assigning stock** (View panel → Move to) is a *Location Transfer*. It never creates or destroys stock. Packed stock moves by whole cartons.
- Pack and dispatch draw from assigned locations first (earliest-assigned first), then Unassigned. Packed cartons keep the location of the pads packed. A dispatch return goes back as Unassigned.

## Stock Movement
Production Inward · Packing Transfer · Dispatch Outward · Stock Return · Location Transfer (· Approved Stock Adjustment: vocabulary reserved, no workflow yet). IDs: `PI-/PT-/DO-/SR-` are derived from the source record, `FGM-YYYY-NNNN` is stored. Search, type/party/location/date filters, CSV export.

## Roles
View: Admin, Stores, Planning, Viewer. Assign location: Admin, Stores, Planning. Manage locations master: Admin. Sales role: no access.

## Known limits (deliberate, please read)
1. The ERP has **no QC / reject state in Cutting**, so every saved cutting entry counts as accepted stock. Rejected / pending-QC quantities cannot be excluded until Cutting records them.
2. Dispatch has no location input, so which location a dispatch draws from is inferred (see above).
3. Two models of one order with an identical pad size share a line, labelled "A / B", because Cutting does not record which model a pad belongs to.
4. Flute is not part of the identity of order stock (it is listed in the View panel); it is part of General Stock identity.
5. GSM is not recorded anywhere in the ERP, so it is not shown.
6. Location history before this module existed is Unassigned. (Stock adjustments now exist: see Part 2 below.)
7. This is the demo architecture (Apps Script backend + Google Sheets via the same code as the browser preview). Google Sheets connectivity is not claimed here; it is only real once the Apps Script project is deployed and *Set up* has been run.

## Part 2: Stock Report, Stock Adjustments & Transfers, Stock Verification, Stock Ageing & Dead Stock
Sidebar order: Master Stock Register (the screen above, renamed), Stock Report, Stock Adjustments & Transfers, Stock Verification, Stock Ageing & Dead Stock, and Stock Movement (kept: it is the full audit ledger of every transaction, and nothing is duplicated under other departments). Code: `backend/ProdFGStock.gs` and the adjustment/ledger changes in `ProdFinishedGoods.gs`; screens in `src/js/89-fg-*.js`. "Distributor" always means the pad specification in mm.

**One engine.** Stock is still never typed in. Every position is replayed from the event ledger (cutting in, packing, dispatch out, returns, location transfers, approved adjustments). Replaying only events up to a date gives the historical position, so reports never use today's balance.

**Stock Report** (`fgr.report`). Weekly (any date in the week), Monthly or Custom range; filters Party, Model, Pad Type, Packed/Non-Packed, Location. Opening = ledger as at the day before the period; Closing = ledger as at the period end (today if the period is still running). Closing = Opening + Inward − Dispatched + Net Adjustments & Returns; Closing = Packed + Unpacked; packing moves pieces between the two and is never counted twice. Each line carries a check (must be 0) and a period ending today is checked against the live Master Stock Register; a failure shows a red banner. A line opens a breakdown (packed during the period vs closing packed balance, by location). Excel/CSV export.

**Stock Adjustments & Transfers** (`fga.*`). Location Transfer (posts at once, "Not required" approval, Unassigned allowed, locations come from Settings), Stock Correction (+), Stock Correction (−), Damaged Stock / Write-Off. Specs come from the Master Stock Register; balances are never edited. Records are append-only. Admin entries are approved on entry; Stores/Planning entries wait for an Admin ("Pending Approval") and pending removals hold the pieces. Approval re-checks stock, so stock can never go below zero. Corrections are undone by a reversal record (never deleted; a reversal cannot be reversed); a transfer is reversed by a mirrored transfer.

**Stock Verification** (`fgv.*`) is a blind count. The storekeeper's API responses contain no ERP quantity, difference, shortage or excess (tested by scanning the responses), before or after submitting, and the screen has no KPI cards and no remarks field. Rules, all enforced on the backend by timestamps (no date picker): two verifications per Monday–Sunday week, at least 72 hours apart; one active session at a time (a session older than 12 hours is closed as Abandoned when the next is started); every line must be counted (blank is not 0); whole numbers only. The ERP snapshot is taken when the count starts and kept only on the server. "+ Add Unlisted Stock" records "Unlisted Physical Stock" that never increases Master Stock and is flagged for supervisor review when the product exists elsewhere. Submitting locks the count and the backend works out the differences. Supervisors (Admin, Planning) get the Discrepancy Report (green matched, red shortage, amber excess, violet unlisted), a permanent History, and can start a linked correction/write-off from a result line (one live adjustment per line, never more than the difference, nothing is changed automatically). Status shown: Verification Pending / Weekly Verification Completed / Overdue, with an early hint when two verifications can no longer fit in the week. The go-live week is not held against anyone; an Admin can set the tracking start date (History tab).

**Stock Ageing & Dead Stock** (`fgg.*`). Age is per receipt lot (a cutting batch, or the approved adjustment that found the stock) from its original FG inward date; packing and transfers never reset it; dispatch takes the oldest lot first and the lot reference stays on what is left. Lots are reconciled to the register on every read (a mismatch shows a red banner). Bands: 0–30 Normal, 31–60 Attention, 61–90 Warning, 91+ Critical; filters include the age groups 0–15, 16–30, 31–60, 61–90, 91+; lot detail drawer; Excel/CSV export.

**Deliberate limits.** (a) A third verification in one week is refused (easy to relax). (b) The difference is against the ERP snapshot at count start; stock that moved afterwards is flagged on the line, not netted. (c) Historical reports are rebuilt from the records as they are now (an edited or cancelled packing entry is treated as saved/never made). (d) Reports use posting time, ageing uses the cutting date. (e) Packed-piece corrections and loose-piece packed transfers do not change carton counts. (f) Ageing is FIFO per location, found stock is dated at its approval. (g) Unlisted-stock matching compares party/size/model; it cannot tell a miscount from found stock. (h) Persistent vs preview: the backend is the real Apps Script code; in the browser preview it runs against demo data kept in the browser. In the deployed app all of this is stored in Google Sheets (new tabs `FG_Adjustments`, `FG_Config`, `FG_Verifications`, `FG_Verification_Lines`) and nothing is kept in the browser.

## Tests
Part 2: `node --test tests/fgstock.test.js` (22; also with FILE_ORDER=reverse) and `node tests/fg2-e2e.js ./shots-fg` (56 browser checks).

`node --test tests/finishedgoods.test.js` (10) and `node tests/fg-e2e.js ./shots-fg` (87 browser checks, needs python3 + openpyxl): all 13 specified scenarios plus roles, phone width and regression of the other modules.
