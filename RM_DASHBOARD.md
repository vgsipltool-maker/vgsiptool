# Raw Material Dashboard (Phase 1)

Layout follows the approved reference image. Read-only: nothing on this page moves stock. Backend action `rm.dash` (read access = RM Dashboard permission); all figures are computed from the immutable `RM_Stock_Ledger`, never hard-coded.

## Stock rules (ledger-driven)
| Movement | Store | Production Floor | Total Company |
|---|---|---|---|
| Supplier receipt | + | | + |
| Issue to production | − | + | unchanged |
| Actual consumption (verified Resin entry only) | | − | − |
| Return from production (Material Inward › Return) | + | − | unchanged |

Total Company Stock = Store + Production Floor (Resin, Oven, Cutting, Packing) + other holdings (other departments, Quarantine). A reversal counts as the original movement with the opposite sign, so nothing is deducted twice and nothing is deleted.

## Reconciliation
`Closing Floor = Opening Floor + Issued − Consumed − Returned ± authorised adjustments`. Issued material not yet consumed is shown as stock on the floor, never as a shortage. A discrepancy is only reported when a verified physical count differs from the expected closing; **no physical-count record exists yet, so none is ever assumed** (`physical_count_recorded:false`). `Check ledger` appears only if a closing balance would be negative. The adjustments column is derived from the ledger (closing − expected) and is 0 today because no authorised-adjustment movement exists yet.

## Date filter
Today · Yesterday · This Week (Mon–today) · This Month · Custom Range. It applies to Inward, Issue, Consumption, Recent Transactions and the reconciliation movements (opening floor stock = balance before the period start). Key Items / Low Stock are always current balances. Units are never combined: KPIs list one figure per unit.

## Navigation
Sidebar (Raw Material): RM Dashboard · RM & Supplier Master · Material Inward · Material Issue · Material Stock · Material Reconciliation (Under Development screen). The already-built Inward / Issue / Stock / Master screens stay live. The old Material Consumption report and the previous requirements / FIFO-FEFO view remain reachable at `#rm/consumption` and `#rm/requirements` but are no longer in the sidebar.
Quick Action **Consumption Entry (Production)** → `#prod/resin/new` = the existing *Resin Production › New Resin Entry* form (no second form; Resin / Hardener / Paper / Glue, no Colour).

## Preview
The preview shows a banner that figures are illustrative; "Load Raw Material demo data" in the user menu seeds sample data (a demo verifier user is created because the app requires a different person to verify a Resin entry).

## Tests
`tests/rmdash.test.js` (6 unit), `tests/rm-dashboard-e2e.js` (34 browser), `tests/rm-preview-demo.js` (5). Simulator only: not run against real Google Sheets.
