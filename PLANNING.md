# Planning & Schedule

Sidebar group **Planning & Schedule** (between Raw Material and Production & Reports) with exactly two screens: **Order Planning** and **Weekly Production Schedule**. It is a new, separate module. It only *reads* Sales, Raw Material, Finished Goods, Resin, Cutting, Packing and Dispatch data and never writes to them (its one extra tab, `Material_Handovers`, is its own). No existing screen, tab or column was changed; the only shared edits are the file lists in `tests/helpers.js` and `build-preview.js`.

**Planning is not production.** A plan is a promise to produce; what was actually produced comes only from the department reports (Resin, Cutting, Packing, Dispatch: "executed"). Planning never changes physical finished-goods stock and never edits a historical production record.

## Order Planning
- **Register**: every Sales Order appears automatically, once. Columns: Sales Order ID, Customer / Party, Order Date, Priority, Ordered Qty (pcs), Ordered CBM, Compatible Packed Stock (pcs), Compatible Unpacked Stock (pcs), Remaining Production Requirement (CBM), Planning Status. Search, Priority and Planning Status filters. Cancelled orders are left out of the totals.
- **Order details**: each pad specification is its own line (pad type, L × W × T, distributor, resin, qty, CBM = L × W × T × qty ÷ 10⁹), with priority, delivery and dispatch dates and the packing / dispatch instructions from Sales.
- **How this order is fulfilled** (finished goods availability) per specification line: ordered, packed stock, unpacked stock, allocated packed, allocated unpacked (needs packing), remaining for production. The planner chooses packed stock, unpacked stock or new production per order and per specification. *Allocate* / *Allocate all available* (with a Packed / Unpacked choice) / *Release allocation* only reserve or free stock for this order. Allocating unpacked stock does not make it packed: only the Packing report does that. Compatibility = same resin type, flute and pad size (block geometry is not compared). Physical stock is deducted only by the Dispatch Department. The summary counts each physical piece once even if several orders could use it.
- **Raw material availability** comes from the Raw Material module (total in store, reserved, available, on the production floor). The module does **not** estimate consumption: no resin-per-CBM ratio is invented. Actual consumption is recorded in the Daily Resin Report.
- **Planning Status panel** (Block Production, Cutting, Packing, Dispatch): *Pending → Requested → Scheduled → In Progress → Completed*. Progress is taken from real production (Resin, Cutting, Packing, Dispatch records), not typed in.
- **Four buttons**: Send for Block / Cutting / Packing / Dispatch Planning. A second active request for the same order and department is refused. An order fully covered by allocated finished goods does not need Block or Cutting and can go straight to Dispatch.
- **Department planning requests** (second tab): all active requests grouped by department with customer, SO, quantity, CBM, priority, required date and status. A department can *Mark scheduled*; Planning can *Edit* or *Cancel*.
- **Edit Planning** (Modify Order Plan): works before, during and after the week. Lists the order's allocations (Edit / Move / Cancel remaining) and its active requests (Revise / Cancel). Only the unexecuted remainder can change. A change to the order quantity itself is made in the Sales module (Order Status & Modifications); planning picks it up and flags requests that no longer match.

### Order Planning workbench layout
Order Planning is one workbench: the five KPI cards and the *Sales Orders* / *Department planning requests* tabs on top, then three panels. **Left (about 25%)** the Sales Order Queue (search, priority and planning-status filters, selectable order cards, 50 per page, scrolls). **Centre (about 55%)** the selected order: a compact overview, *Edit Planning*, and two tabs, *Pad Requirements* (all specs) and *Finished Goods Availability* (FG table, allocation, raw material availability); the block production plan, the cutting / packing / dispatch plans and the planning history sit below as collapsible sections. **Right (about 20%)** the *Fulfilment Decision* (ordered, packed stock, unpacked stock, allocated, remaining production requirement) and the *Available Planning Actions*. Below 1400 px the decision panel moves under the workspace; below 900 px everything stacks. Tables keep their width and scroll inside their own box.

**Which actions are shown** is decided by the backend (`decision` in `plan.order.get`, function `decide` in `ProdPlanning.gs`), per exact pad specification, packed stock first, unpacked second, and only the rest is new production (so a piece is never offered twice):
- Block Production: the shortage that exact-specification stock cannot cover (less what is already produced as blocks and waiting to be cut).
- Cutting: the pieces the block output recorded for the order can still yield (share of the requirement produced x pieces needed, less pieces already cut), never more than the shortage.
- Packing: unpacked pieces physically available for the order (its own reservation plus unreserved stock). Confirmed cutting output is already in this figure because a Cutting report adds unpacked stock.
- Dispatch: packed pieces physically available for the order, never more than ordered less dispatched. Confirmed packing output is already in this figure.
- An action with an active request stays visible as *Edit request / Cancel*. Actions with nothing eligible are listed under *Not available now* with the reason. A cancelled order offers nothing.
The request form defaults to, and refuses more than, the eligible pieces for a new request; a revision may go up to the ordered quantity as before. Reserved pieces held by the order are capped by what is physically in stock, so pieces already packed or dispatched are not offered again. If other orders also hold part of the same physical pool the cap can be slightly generous; nothing is ever deducted by planning.

## Weekly Production Schedule
Four department tabs, each its own Monday-Sunday plan with its own id, versions and history: **Resin Production** (`WP-<Monday>`), **Cutting** (`WP-CUT-<Monday>`), **Packing** (`WP-PCK-<Monday>`), **Dispatch** (`WP-DSP-<Monday>`). **No capacity limits** anywhere; any number of allocations can share a cell.

Every tab has: the Mon-Sun calendar with a Total column; four summary cards (Eligible Sources, Weekly Planned CBM, Allocations, Plan Version); **+ Add Allocation** and an **Edit** button on every allocation card; Move / Remove (cancel the unexecuted part); Save / Submit and Revise; Revision history; **Print Weekly Plan** (A4 landscape); a **Daily Plan** view built from the latest saved weekly plan (any saved version can be chosen) with **Print Daily Plan** (A4 portrait); and the **Quick Handover** panel.

| Tab | Rows | Source of the material | Quantity planned in |
|---|---|---|---|
| Resin | Day / Night x Line 1-3 | Sales Order (or stock) | CBM. Quantity beyond what the order still needs is shown as *Planned for Stock*; it never raises physical finished goods |
| Cutting | Day Shift / Night Shift | **Only Resin allocations** (planned block production) | Pad sizes: type Back / Side / Other, L x W x T, pieces. CBM = L x W x T x pieces / 10^9. Sizes plus planned waste are reconciled against the block volume still available |
| Packing | Single Shift | Unpacked finished goods, or planned Cutting output | pieces |
| Dispatch | Single Shift | Packed finished goods, or planned Packing output. Partial dispatch allowed. Vehicle / transport optional | pieces |

- **Available to Plan = Eligible Source Quantity - Existing Active Allocations.** The source panel in each form shows *expected* (planned upstream) and *physically confirmed* separately, plus what other plans already take. The finished-goods ledger is the truth; saving a plan never changes physical stock.
- **Cutting sizes that differ from the Sales Order** are flagged. The planner either confirms the size for that order or assigns it to *General stock*. The Sales Order is never modified.
- **Upstream changes are flagged downstream** (*Source reduced* / *Source cancelled*) on the Packing and Dispatch cards; nothing is silently rewritten.
- **Never locked.** After submission any allocation can be edited, moved, increased, decreased or cancelled (unexecuted part), or a new one added. *Revise weekly plan* (Resin) edits several things under one reason and one new version.
- **Versions**: the plan id never changes; each saved change after submission raises the version (V1 = original, kept forever). History lists every version with who, when, reason, previous vs revised values and status. Any version can be viewed (read-only) and printed.
- **Friday deadline** (the Friday before the week) applies to the **first submission** only; it is not a lock. Status: Pending, Submitted, Revised, Overdue. A late first submission is recorded as late; later changes are recorded as revisions, never as on-time submissions. Dates in the past cannot be planned.
- **Reasons** are required for every change once a plan is Submitted.
- **Executed quantities are protected**: a plan cannot drop below what the department report already recorded (shown as "x done" on the card); cancelling a part-executed allocation reduces it to what was done.
- **Conflicts**: every save carries the edit counter it was based on; if someone else changed the plan meanwhile the save is refused and the screen reloads. Batches are all-or-nothing. Repeated submissions (double click, retry) are recognised and not duplicated.
- **Prints**: heading *VGS Industries*, department, week or date, plan id, version, last revised, shifts / totals (pieces too for Cutting, Packing, Dispatch), *Prepared By* and the department In-charge signature.

### Quick Handover / Receive Material
Provisional floor record of material moving between departments (Resin to Cutting, Cutting to Packing, Packing to Dispatch, Finished Goods to Packing or Dispatch): who issued it, when, quantity and unit (CBM, pcs, blocks, cartons), exact specification, optional link to the planned allocation. The receiving department records who received it, fully or partly. It can be cancelled with a reason.
- It is **separate from the formal reports** and never changes finished-goods stock.
- **Physical Material Status** (Issued / Partially received / Received / Cancelled) and **Formal Report Status** (Report pending / Reported / Discrepancy / Stock ledger, no report / Not comparable) are shown side by side. Where they disagree, both numbers and the difference are shown; nothing is overwritten.
- **No double counting**: the confirmed quantity of a source is the larger of the formal report and the received handover, never their sum.

## Roles
Admin and Planning can plan, allocate, submit, revise and record or receive handovers. Viewer can read the register, all four schedules and the handover list only. Sales and Stores users do not see the module (their menus are unchanged); roles can be widened later by editing the read list in `ProdPlanning.gs`.

## Data (Google Sheets tabs, created by *Set up*)
`Planning_Requests`, `Planning_FG_Alloc`, `Weekly_Plans`, `Weekly_Plan_Allocations`, `Planning_Revisions` (append-only audit), `Planning_Plan_Versions` (full snapshot per version), `Material_Handovers`. Stable IDs: `PRQ-yyyy-nnnn`, `WPA-yyyy-nnnn`, `HND-yyyy-nnnn`, plan ids as above. Editing never creates a duplicate row: allocations keep their id for life. Everything is also written to the main audit log. Nothing is stored in the browser.

## Known approximations (stated, not hidden)
- Scrap / rejection is not modelled for Resin: planned CBM is treated as CBM needed. Cutting waste is entered per allocation (default 0).
- Compatibility of stock with an order = resin type + flute + pad size; block geometry is not compared.
- Formal-report reconciliation is matched by order and date, not by floor identity of the block or carton.
- Handover floors protect only Cutting and Packing, at order-and-day level.
- A Cutting allocation with several sizes moves as a whole (no partial move), and cannot be partly cancelled once cutting is recorded.
- Ledger-based sources (finished goods) count only pieces not yet executed by an earlier plan.
- Each saved change creates one version, except the batch *Revise weekly plan* which creates one version for the whole batch.
- The Resin Scrap % definition used by the Resin report is still to be confirmed by the owner; planning does not use it.

## Sample data
The 10-order / 350 CBM / 50 CBM finished-goods example exists only in `tests/` and in the **preview** (user menu > *Load planning demo data*). The deployed ERP starts with none.

## Tests
`node --test tests/planning.test.js tests/planning-flow.test.js` (27 backend tests, including the upgrade from an older sheet layout; also with `FILE_ORDER=reverse`) and `node tests/order-workbench-e2e.js ./shots-workbench` (22 browser checks: three-panel layout, tablet and phone, zero / unpacked / packed / partial stock, cutting output, revised request) and `node tests/planning-e2e.js ./shots-plan` (123 browser checks, including the four department tabs, forms, prints, the handover panel and an old-layout sheet) and `node tests/preview-upgrade.js` (the saved-preview-data case).

## Adding it to an existing deployment
Paste the new `ProdPlanning.gs`, `ProdPlanFlow.gs` and the re-built `Index.html`, run the menu *Set up* once (creates only the seven new tabs), then redeploy the web app.

**Upgrading from the first Planning version (automatic, additive only).** Tabs that an earlier version created keep their old headers, and the newer code needs extra columns (`stock_state` on `Planning_FG_Alloc`, `dept` and others on the weekly-plan tabs) and the `Material_Handovers` tab. This is handled for you, in two ways that do the same thing: (1) the first planning request after the new code is deployed, and (2) the menu *Set up* command. Both only (a) create a missing planning tab and (b) append the missing header cells to the **right** of the existing headers. Nothing is renamed, moved, reordered or deleted, no data row is written, other modules' tabs are never touched, and a healthy sheet is never written again. Each upgrade is recorded in the audit log (`SCHEMA_UPGRADE`).

**Old finished-goods reservations have no stock state.** A reservation made before `stock_state` existed is never assumed to be Unpacked or Packed. The app reads the finished-goods ledger: if the reservation's pool holds stock of one state only, and enough of it, that state is *derived* and shown as "Ledger shows Packed / Unpacked"; otherwise the reservation is flagged **Needs reconciliation** and its pieces are held back from both packed and unpacked availability, so nothing can be over-planned meanwhile. Order Planning shows a banner with a *Review* button: Planning or Admin can confirm everything the ledger proves in one click, or record a verified state per reservation (a reason is required, and the ledger must hold enough free pieces of that state). Confirming only records the state; it never moves physical stock. Dispatch Planning offers packed stock and Packing Planning offers unpacked stock, always.
