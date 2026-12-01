# Dispatch Department

Five subtabs under **Dispatch Department** in the sidebar: Dispatch Dashboard, New Dispatch Entry, Order-Wise Dispatch Status, Dispatch Register, Dispatch Reports.
Nothing in Sales, Customers or Packing was changed. Dispatch reads them and writes only its own records.

## Where the data comes from (no duplicate records)
| Thing | Source |
|---|---|
| Packed orders ready for dispatch | Packing entries marked **Ready for Dispatch** (Packing › Dispatch Readiness) that are linked to a Sales Order |
| Finished goods stock | Ready packing entries **not** linked to an order. Entries linked to an order are treated as reserved for it and never offered as stock |
| Ordered / pending quantity, party, brand, PO | Sales Orders (read only) |
| What has been dispatched | The existing `Packing_Dispatch_Lines` ledger, one line per carton group, written by a dispatch (its `dispatch_entry_id` is the Dispatch ID) |
| The shipment itself | New tab `Dispatch_Entries` (one row per dispatch: delivery, vehicle, totals, overrides, status) |

Order-level status (Pending Dispatch / Partially Dispatched / Fully Dispatched) is worked out per pad size from confirmed ledger lines. Nothing is written back to Sales Orders.

## New Dispatch Entry
1. Choose **Packed Orders** or **Finished Goods Stock**, then the Sales Order. Clicking *Dispatch* on the dashboard opens this page already filled.
2. Order, party, brand, PO, expected date and delivery details fill automatically. *Deliver To* defaults to the ordering party; the receiving party and the ordering party are saved separately.
3. **Override Delivery Details** (consignee, address, city, contact): needs a reason, applies to this dispatch only, and the original values are kept on the record and shown in its history.
4. **Quantity** is entered in pads. Cartons are real and cannot be split: the quantity must be whole full cartons, plus the one partly filled carton if there is one. The page tells you the allowed counts and refuses anything else. It can never exceed what is packed, what is still unshipped, or (for stock) what the order still needs of that size.
5. **Override Carton Details** changes the outbox size used for the *CBM* of this dispatch only (reason required). It cannot create cartons or pieces, and the packed contents are never changed.
6. **CBM**: Pad CBM = L × W × T × pads ÷ 10⁹. Outbox CBM = L × W × H × outboxes ÷ 10⁹, summed per carton size. They are shown and stored separately and recalculate live.
7. **Vehicle number is mandatory**; transporter, driver, driver mobile, LR/GR, invoice, challan, mode and remarks are recorded.
8. *Confirm Dispatch* creates `DSP-YYYY-NNNN`, deducts the cartons once and updates every screen. If any check fails nothing is deducted. A repeated click or a retry with the same request is recognised and creates no second shipment.

A dispatch can be **cancelled** from the register with a reason: cartons return to stock and the order balance is restored. The record stays, marked Cancelled.

## Decisions you should know about
- **Consignee is not a master.** There is no consignee table in the ERP. The delivery party starts as the ordering party with the order/customer address; anything else is an override with a reason.
- **Stock = packing entries with no Sales Order.** A stock dispatch must name an open Sales Order that still needs that pad size.
- **GSM and stock location are not recorded** anywhere in the ERP, so those columns show "—" rather than invented values.
- **No Dispatch role.** Admin, Stores and Planning can dispatch; Viewer can read; Sales cannot open the department.
- **Entries must be Ready** (approved in Dispatch Readiness) before they can be dispatched.
- **"Total Dispatched CBM" on the dashboard is Pad CBM**; Outbox CBM is shown under it.
- Pads-per-outbox and carton-count changes (repacking) are not supported by the carton override; do that in Packing.

## Reports
Daily, Weekly (Mon–Sun), Monthly, Custom Date Range, All Time, by dispatch date, with filters for Sales Order, party, consignee, city, vehicle, transporter and status (Confirmed by default). Seven KPIs and a detailed register with one row per pad size per dispatch. Export Excel (Report Summary + Detailed Dispatch Report), Export CSV and Print use the same figures as the screen. In the browser preview, Excel and Print are switched off and CSV copies to the clipboard.

## Deploying to an existing installation
Paste the new `ProdDispatch.gs`, the updated `ProdPackingOps.gs` (its dispatch-link code was moved into shared functions, behaviour unchanged) and the re-built `Index.html`; run the menu **Set up** once (it only creates the new `Dispatch_Entries` tab). Redeploy as a new version.

## Tests
`node --test tests/dispatch.test.js` (12 backend tests, also with `FILE_ORDER=reverse`) and `node tests/dispatch-e2e.js ./shots-dispatch` (75 browser checks covering the 12 workflows in the specification, including a real .xlsx opened with openpyxl). Existing suites were re-run: all pass; only the sidebar group counts in three older tests were updated for the new menu group.
