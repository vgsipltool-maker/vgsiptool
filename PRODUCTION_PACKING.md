# Packing Department › Packing Dashboard + Daily Packing Entry

Records what was actually packed: pad pieces by size, and the outer cartons (outboxes) they went into. Packing Dashboard and Daily Packing Entry are live. Order Wise Packing Status, Dispatch Readiness and Packing Report appear in the menu as "soon" and change nothing.

## What was added
- `backend/ProdPacking.gs` (new): four tabs, created by **1. Set up** — `Packing_Entries`, `Packing_Entry_Details`, `Packing_Source_Allocations`, `Outbox_Configuration_Master`.
- `src/js/88-packing.js` (new) and an appended `.pk-*` block in `src/styles.css`; one icon added to `src/js/00-util.js`.
- One guard added to `backend/ProdCutting.gs` (see "Cutting guard"). Nothing else in Sales, Raw Material, Consumption, Resin or Cutting changed. Four sidebar-count assertions in older tests went from 3 groups to 4.

## The gap this had to solve (please read)
The ERP has **no finished-goods register**. Sales holds ordered quantities; Resin holds block/ready CBM, not pieces; the only record of pad *pieces* is the Daily Cutting Report (`Cutting_Entry_Sizes`). Ordered quantity is never treated as stock. The minimum linkage built:
- **"Daily Production ID" = a Cutting Entry ID.** Pieces cut are treated as packable. If you meant a different record (e.g. a QC-passed or finished-goods count), this is the place to change.
- **Availability of a cut size = pieces cut − pieces already packed against it.** Every packing, from either source, is stored per cut-size row in `Packing_Source_Allocations`, so the Production-ID path and the Sales-Order path draw from **one pool**; the same physical pads cannot be counted twice.
- **Sales Order packing** takes pieces from that order's cut rows with the same component and L × W × thickness, oldest cut first, and is also capped by *ordered − already packed for that pad line*.
- Remaining quantities are always recomputed from saved packing records (nothing stored as a running balance), so they cannot drift.

## Data model
| Tab | Key | Holds |
|---|---|---|
| `Packing_Entries` | `packing_entry_id` (PAK-YYYY-NNNN) | date, month, source type/ID, Sales Order ID, customer, party snapshot, source status snapshot, status, totals, remarks, request ID, version, created/updated by and at |
| `Packing_Entry_Details` | `packing_detail_id` (PAK-…-D01) | one row per pad size: dimensions, resin, flute, GSM, available at entry time, packed pcs, pad CBM, outbox config ID + dimensions, pads per outbox, full / partial / total outboxes, outbox CBM |
| `Packing_Source_Allocations` | `alloc_id` | which cut-size row each packed piece came from |
| `Outbox_Configuration_Master` | `config_id` (OBX-NNNN) | pad size → outbox L × W × H and pads per outbox, active flag |

## Rules
- **Pad CBM** = L × W × T × Pcs ÷ 10⁹. **Outboxes** per pad size: Full = floor(pcs ÷ per), Partial pads = pcs mod per, Total = ceil(pcs ÷ per), Outbox CBM = oL × oW × oH × Total ÷ 10⁹. Zero pieces = zero outboxes. A partial carton counts as one. Pad sizes are never mixed in one outbox. Stored unrounded; summary totals add the unrounded values; the screen shows 3 decimals.
- **Overpacking** is refused on screen and again on the server inside the lock, using the quantities as they are at that moment.
- **Duplicates.** One request ID per open form; a repeated Save returns the first result and writes nothing. Double-click saves once.
- **Editing** replaces the entry's own rows and allocations in one operation; its own pieces count as available again while editing, so nothing is deducted twice. Source cannot be changed. Stale form → CONFLICT.
- **Status** is *Ready for Dispatch*. Nothing here marks anything *Dispatched* or touches the Sales order status; dispatch quantities and dates belong to the Dispatch Department.
- **Outbox master.** Admin and Planning add/change configurations from "Manage outbox sizes" on Section 03. A configuration is suggested by exact pad size; the operator can override any value (the link to the configuration is then dropped).
- **Roles.** Record and edit: Admin, Stores, Planning. View: those plus Viewer. Sales: no access.
- **Failure recovery.** Details and allocations are written first, the parent row last; a failed write removes what was written. Google Sheets has no true transactions, so a crash exactly between steps could leave orphan detail rows, which are ignored because only parents are read (same limit as Cutting and Resin).

## Cutting guard (the one change to an existing backend)
Once pieces from a cut size are packed, editing that Cutting entry cannot remove the size, change its component or dimensions, reduce its pieces below the packed quantity, or change the entry's Sales Order. The error says how many pieces are packed.

## Missing source data (reported, not invented)
- **GSM** is not recorded for pads anywhere (it exists only on Resin paper lines). The column is shown as "—" and stored blank.
- **Flute** comes from the Cutting entry. **Resin** comes from the Sales order line; a cut size with no matching order line shows "—".
- **Outbox master starts empty.** Until configurations are added, carton size and pads per outbox are typed per entry.
- **No quality/QC status** exists, so "eligible" means "cut and not yet packed".

## Decisions made without being asked (change if wrong)
1. Cutting entry = Daily Production ID (answered "no preference").
2. Future packing dates are refused.
3. Default dashboard period is This Month; Today, Last 7 Days, This Month, All Time are offered.
4. Cancelled and Dispatched orders are not offered as sources; an existing entry of a cancelled order can still be edited.
5. The Max button fills a row with everything available.

## Tests
`node --test tests/prodpacking.test.js` (13, also with `FILE_ORDER=reverse`) and `node tests/packing-e2e.js ./shots-packing` (91 browser checks, including the 12-step workflow, partial and repeated packing, overpacking, double-click, edit, roles and no-regression). Packing steps were also added to `tests/preview.js`.


---

# Phase 2: Order Wise Packing Status, Dispatch Readiness, Packing Report

The Packing Department still has exactly five subtabs: Packing Dashboard, Daily Packing Entry (both unchanged in look and flow), **Order Wise Packing Status**, **Dispatch Readiness**, **Packing Report**. Backend: `backend/ProdPackingOps.gs` (new) plus small changes in `ProdPacking.gs`. Screens: `src/js/89-packing-ops.js`. Nothing is hardcoded; every figure is worked out from saved Sales orders, packing entries and dispatch links.

## Order Wise Packing Status
- Balance is kept **per Sales Order line (pad size)**, never as one order total. An order is Fully Packed only when every line is. Extra pieces on one size never cover a shortage on another.
- Packed pieces count toward a line when the packing entry's order matches and the pad size (type, length, width, thickness) matches. Production-linked entries count only when the entry was explicitly allocated to that order. Cancelled entries never count.
- If the order is edited later, the new lines are matched by size. Pieces packed against a size that is no longer on the order stay on file and are shown as "packed, but not a size on this order", never counted toward completion. Packing history is never rewritten.
- Progress = (ordered − pending, summed per line) ÷ ordered, capped at 100%. Cancelled orders are not listed.
- The four KPI cards ignore the Packing Status filter (they describe all orders in the chosen order-date range); the table obeys every filter.

## Dispatch Readiness
- Status flow: **Packed** (saved, not yet approved) → **Ready for Dispatch** or **On Hold** (a person decides; hold needs a reason) → **Partially Dispatched** / **Fully Dispatched**. The two dispatch states are **never selected by hand**: they are derived from dispatch links.
- Only Ready entries with cartons left count in the Ready cards. On Hold, Packed, Cancelled and fully dispatched entries do not.
- Cartons are tracked as real cartons: full cartons and at most one partial carton per size, with its real piece count. No standard carton fill is assumed and cartons are not split or repacked.
- Mark Ready / On Hold: Admin, Stores, Planning. Every change is written to `Packing_Status_Log` (who, when, from, to, reason) and to the audit trail.
- Cancel entry (new, in the entry drawer): reason required; refused once any carton is dispatched; the entry and its history stay on file but it no longer counts anywhere.

## Dispatch integration (important: read this)
**There is no Dispatch Department in the ERP yet**, so there is no screen that records a dispatch. What exists is the backend contract that a Dispatch module will call, tested end to end:
- `pack.dispatch.link` – a Dispatch Entry ID plus, per packing line, full cartons and 0/1 partial carton. Refused when the entry is not Ready, the date is before packing or in the future, the quantity exceeds what is left (over-dispatch), or the Dispatch Entry ID is already used. Safe to resend (same request ID returns the first result).
- `pack.dispatch.reverse` – marks a dispatch's lines Reversed so the cartons become available again.
Links are stored in `Packing_Dispatch_Lines`. Until Dispatch is built, nothing ever becomes Partially/Fully Dispatched in real use.

## Packing Report
Daily, Weekly (Monday–Sunday, from any date in the week), Monthly (month and year, default current month), Custom Date Range (both dates included; From later than To is refused). Filters: Source (All / Sales Order / Daily Production), Group By (Date, Party, Source, Pad Size, Resin, Flute, GSM), search (Packing Entry ID, Sales Order ID, Production ID, Party). Dates are packing dates in India time, not entry-creation times. Totals are built from the size-level lines, so every grouping adds up to the same KPI totals. CBM is calculated at full precision and shown to 3 decimals.
- Exports follow exactly what is on screen (period, filters, grouping, totals): **Excel** (.xlsx, sheets *Report Summary*, *Grouped Summary*, *Detailed Packing Register*, with generation time and period; CBM cells are real numbers formatted 0.000), **CSV** (same three sections) and **Print Report**.
- In the hosted preview, Excel and print are switched off and CSV is copied to the clipboard; they work in the deployed app.

## Data added
Two new tabs only (no existing tab or column changed): `Packing_Dispatch_Lines`, `Packing_Status_Log`. New entries now start as **Packed** instead of Ready for Dispatch. To get the old behaviour back (auto-Ready), set `PK.STATUS` to `ST.READY` in `ProdPacking.gs`; entries saved earlier keep the status they have.

## Things to know
- **GSM** is not recorded for pads anywhere in the ERP, so GSM columns show "—" and Group By GSM returns one "Not recorded" group. Resin comes from the Sales order model; flute from the cutting entry.
- No quality-check step exists, so Ready is a manual approval, not a QC result.
- Google Sheets has no multi-row transactions. All writes run under the ERP's lock and are ordered so a failure part-way cannot over-count; a crash between two writes could leave a log row without its status change, which the audit trail would show.
- Phase 1 change: a Sales Order packing source is now capped per size line (it was an order total before).

## Phase 2 tests
`node --test tests/packingops.test.js` (9, also `FILE_ORDER=reverse`) and `node tests/packing-ops-e2e.js ./shots-packing2` (74 browser checks: order status on every size, wrong sizes, partial accumulation, hold/ready/dispatch states, daily/weekly/monthly/custom periods, grouping totals, CSV and a real .xlsx opened with openpyxl, print, cancel, roles, phone width, and no regression of Sales, Production, Packing Dashboard, Daily Packing Entry). The preview suite has Phase 2 steps too (46 checks).
