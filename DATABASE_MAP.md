> The sheet-to-page map below still tells you which screen uses which data. In the Supabase database every tab is a table with the same name in lowercase (`Sales_Orders` is `sales_orders`); see `supabase/README.md`.

# VGS FLOW — Which Google Sheet holds what

Scanned live from the seven shared spreadsheets on 17 Nov 2026 and compared with the code (`backend/DatabaseRouting.gs`, `VGS.TAB_DB`, and the column lists in `Core.gs` / `RMCore.gs`). The routing is done **by the server**: the web page never chooses a sheet. It sends an action (for example `orders.create`); the backend writes to the one workbook that owns each tab. A test fails if any tab is unrouted or sits in two files.

## The seven databases

| Department | Spreadsheet | Code tabs | Tabs present | Rows of data now |
|---|---|---:|---:|---:|
| Sales | [1hYey6jkQq…](https://docs.google.com/spreadsheets/d/1hYey6jkQqCeRxjOqXjiR052nteUMLJVaQk5F3vKgBbM/edit) | 12 | 12 | 1 |
| Raw Material | [1n8cq9kl8L…](https://docs.google.com/spreadsheets/d/1n8cq9kl8LwknrSdMgkHWw-_zg58pTlsUwo1SSkhLer0/edit) | 25 | 25 | 10 |
| Production | [1OonLfJcWk…](https://docs.google.com/spreadsheets/d/1OonLfJcWk044h9wiMmQj_8BSvhD88qOaaMio7AJW__0/edit) | 5 | 5 | 0 |
| Packing | [1SfkKQjURa…](https://docs.google.com/spreadsheets/d/1SfkKQjURasna2mbLSDT-So4ya60vP146jgSvEAGJSec/edit) | 6 | 6 | 0 |
| Dispatch | [1NWN8pxmNb…](https://docs.google.com/spreadsheets/d/1NWN8pxmNbk_-RZ--ZrjTI5hPjo9oM9psnjzNMpync3k/edit) | 1 | 1 | 0 |
| Finished Goods | [1-LilG9PKX…](https://docs.google.com/spreadsheets/d/1-LilG9PKX1yVLoo2IhHzZ56XRRsHgSi28yQ0qxxyTUs/edit) | 6 | 6 | 0 |
| Administration | [15wCmvPlI7…](https://docs.google.com/spreadsheets/d/15wCmvPlI7jf7LqYhEGvc4MSVvNc01tvV0r_u-hcfi5M/edit) | 16 | 16 | 145 |

**Result: all 71 tabs the code needs exist, in the right workbook, with every column the code reads.** (`Schema_Versions` records the same 71 as "provisioned", version 2026.11.1.)

## Page → sheet map

### Sales — `1hYey6jkQqCeRxjOqXjiR052nteUMLJVaQk5F3vKgBbM`

| Tab | Used by | Rows now |
|---|---|---:|
| `Customers` | Sales › Customer List | 1 |
| `Customer_Banking` | Sales › Customer List (bank account numbers, encrypted, Admin-only) | 0 |
| `Customer_Model_Specs` | Sales › Party-Wise Model Specifications | 0 |
| `Model_Pad_Specs` | Sales › Party-Wise Model Specifications | 0 |
| `Model_Spec_History` | Sales › Party-Wise Model Specifications (versions) | 0 |
| `Sales_Orders` | Sales › New Sales Entry, Order Status & Modifications, printable order / QR | 0 |
| `Sales_Order_Models` | Sales › orders (model lines) | 0 |
| `Sales_Order_Pads` | Sales › orders (pad lines, CBM, amounts) | 0 |
| `Order_Status_History` | Sales › Order Status & Modifications | 0 |
| `Order_Revision_History` | Sales › order revisions | 0 |
| `Order_Drafts` | Sales › drafts | 0 |
| `Order_Attachments` | Sales › order attachments (file bytes live in Drive) | 0 |

Not used by the app (present in the sheet, ignored by the code): `Model_Specifications`, `Sales_Order_Lines`, `Order_Changes`.

### Raw Material — `1n8cq9kl8LwknrSdMgkHWw-_zg58pTlsUwo1SSkhLer0`

| Tab | Used by | Rows now |
|---|---|---:|
| `RM_Master` | Raw Material › RM & Supplier Master | 0 |
| `RM_Categories` | Raw Material › RM & Supplier Master | 9 |
| `RM_Code_Sequences` | Raw Material › RM & Supplier Master (material / supplier codes) | 1 |
| `Supplier_Master` | Raw Material › RM & Supplier Master | 0 |
| `RM_Supplier_Mapping` | Raw Material › RM & Supplier Master | 0 |
| `RM_Specification_Rules` | Raw Material › Material Issue (specification check) | 0 |
| `RM_Inwards` | Raw Material › Material Inward | 0 |
| `RM_Inward_Lines` | Raw Material › Material Inward | 0 |
| `RM_Issues` | Raw Material › Material Issue | 0 |
| `RM_Issue_Lines` | Raw Material › Material Issue | 0 |
| `RM_Issue_Order_Allocations` | Raw Material › Material Issue (link to orders) | 0 |
| `RM_Issue_Approvals` | Raw Material › Material Issue (Awaiting Approval) | 0 |
| `RM_Stock_Ledger` | Raw Material › Material Stock, RM Dashboard (append-only ledger, stock is derived) | 0 |
| `RM_Physical_Verification_Header` | Raw Material › Material Reconciliation | 0 |
| `RM_Physical_Verification_Items` | Raw Material › Material Reconciliation | 0 |
| `RM_Reconciliation_Cases` | Raw Material › Material Reconciliation | 0 |
| `RM_Reconciliation_Actions` | Raw Material › Material Reconciliation | 0 |
| `RM_Inward_Header` | Raw Material › Material Inward (entry form) | 0 |
| `RM_Issue_Header` | Raw Material › Material Issue (entry form) | 0 |
| `RM_Issue_Items` | Raw Material › Material Issue (entry form) | 0 |
| `RM_Inward_Items` | Raw Material › Material Inward (entry form) | 0 |
| `RM_Batch_Attributes` | Raw Material › Material Stock (batch dates) | 0 |
| `RM_BOM_Standards` | Raw Material › Material Stock (consumption standards) | 0 |
| `RM_Consumption` | Raw Material › Material Consumption (only Verify moves stock) | 0 |
| `RM_Consumption_Lines` | Raw Material › Material Consumption | 0 |

Not used by the app (present in the sheet, ignored by the code): `Material_Supplier_Map`, `RM_Inward`, `RM_Issue`, `RM_Reconciliation`, `RM_Corrections`.

### Production — `1OonLfJcWk044h9wiMmQj_8BSvhD88qOaaMio7AJW__0`

| Tab | Used by | Rows now |
|---|---|---:|
| `Resin_Production_Entries` | Production & Reports › Daily Resin Report | 0 |
| `Resin_Production_Materials` | Production & Reports › Daily Resin Report (material lines) | 0 |
| `Resin_Production_Order_Allocations` | Production & Reports › Daily Resin Report (optional orders) | 0 |
| `Cutting_Entries` | Production & Reports › Daily Cutting Report | 0 |
| `Cutting_Entry_Sizes` | Production & Reports › Daily Cutting Report (Back/Side/Other sizes) | 0 |

Not used by the app (present in the sheet, ignored by the code): `Resin_Production`, `Resin_Consumption`, `Cutting_Production`, `Cutting_Lines`.

### Packing — `1SfkKQjURasna2mbLSDT-So4ya60vP146jgSvEAGJSec`

| Tab | Used by | Rows now |
|---|---|---:|
| `Packing_Entries` | Packing Department › Daily Packing Entry | 0 |
| `Packing_Entry_Details` | Packing Department › Daily Packing Entry (pad lines) | 0 |
| `Packing_Source_Allocations` | Packing Department › Daily Packing Entry (source = Cutting Entry ID) | 0 |
| `Packing_Dispatch_Lines` | Packing Department › Dispatch Readiness; Dispatch (carton links) | 0 |
| `Packing_Status_Log` | Packing Department › Order Wise Packing Status, Dispatch Readiness | 0 |
| `Outbox_Configuration_Master` | Packing Department › outbox master | 0 |

Not used by the app (present in the sheet, ignored by the code): `Packing_Lines`, `Packing_Status`.

### Dispatch — `1NWN8pxmNbk_-RZ--ZrjTI5hPjo9oM9psnjzNMpync3k`

| Tab | Used by | Rows now |
|---|---|---:|
| `Dispatch_Entries` | Dispatch Department › New Dispatch Entry, Order-wise Status, Register, Reports | 0 |

Not used by the app (present in the sheet, ignored by the code): `Dispatch_Lines`, `Dispatch_Reversals`.

### Finished Goods — `1-LilG9PKX1yVLoo2IhHzZ56XRRsHgSi28yQ0qxxyTUs`

| Tab | Used by | Rows now |
|---|---|---:|
| `FG_Store_Locations` | Finished Goods › Store Locations | 0 |
| `FG_Stock_Movements` | Finished Goods › Master Stock Register, Stock Report, Stock Movement, Ageing (append-only ledger) | 0 |
| `FG_Adjustments` | Finished Goods › Stock Adjustments & Transfers | 0 |
| `FG_Config` | Finished Goods › Stock Verification settings | 0 |
| `FG_Verifications` | Finished Goods › Stock Verification (blind) | 0 |
| `FG_Verification_Lines` | Finished Goods › Stock Verification (count lines) | 0 |

Not used by the app (present in the sheet, ignored by the code): `FG_Items`, `FG_Stock_Ledger`, `FG_Allocations`, `FG_Count_Lines`.

### Administration — `15wCmvPlI7jf7LqYhEGvc4MSVvNc01tvV0r_u-hcfi5M`

| Tab | Used by | Rows now |
|---|---|---:|
| `Users` | Sign-in, Settings › User & Access Management | 3 |
| `Access_Templates` | Settings › User & Access Management (access templates) | 0 |
| `System_Settings` | Settings › Company settings, Appearance & Theme, module switches, scrap formula | 2 |
| `Audit_Log` | Settings › Audit trail (hash-chained) | 35 |
| `Counters` | ID numbers (orders, customers, users, categories ...) | 3 |
| `Deletion_Log` | Sales › bulk delete record | 0 |
| `Posting_Journal` | Platform › cross-spreadsheet posting journal | 31 |
| `Schema_Versions` | Platform › set-up record (one row per tab) | 71 |
| `Backup_Log` | Platform › backups | 0 |
| `Planning_Requests` | Planning & Schedule (locked) | 0 |
| `Planning_FG_Alloc` | Planning & Schedule (locked) | 0 |
| `Weekly_Plans` | Planning & Schedule (locked) | 0 |
| `Weekly_Plan_Allocations` | Planning & Schedule (locked) | 0 |
| `Planning_Revisions` | Planning & Schedule (locked) | 0 |
| `Planning_Plan_Versions` | Planning & Schedule (locked) | 0 |
| `Material_Handovers` | Planning & Schedule (locked) | 0 |

Not used by the app (present in the sheet, ignored by the code): `Roles`, `Permissions`, `User_Permissions`, `Masters`, `ID_Sequences`, `Request_Log`, `System_Config`, `Integration_Status`.

Cross-department screens read several workbooks by id and copy nothing: **Home › Command Centre** (Sales, Production, Packing, Dispatch, Raw Material, Finished Goods, Admin), **Dispatch** (Packing carton links + Finished Goods), **Daily Resin Report** (Raw Material consumption).

## What the scan found

1. **Provisioning is complete and consistent.** No tab missing, no renamed header, no conflict. (`Resin_Production_Order_Allocations` looks cut to 31 characters in an `.xlsx` export; Google's own sheet has the full name, confirmed directly.)
2. **The app has already run live.** Between 15 and 16 Nov: 12 sign-ins, 31 posting-journal entries (all `Completed`, none `Failed` or `Interrupted`), customer `CUST-0001` created, 9 raw material categories, 8 user invitations / re-invitations, theme saved, `Audit_Log` 35 rows. Users: 3 (one Super Admin).
3. **Extra tabs and columns from an earlier design are present but unused**: 8 tabs in Administration (`Roles`, `Permissions`, `User_Permissions`, `Masters`, `ID_Sequences`, `Request_Log`, `System_Config`, `Integration_Status`), 5 in Raw Material, 4 in Finished Goods, 3 in Sales, 4 in Production, 2 each in Packing and Dispatch, and extra columns in 14 tabs (for example `Users.display_name`, `Audit_Log.entity_type`, `RM_Stock_Ledger.movement_id`). The app accepts extra columns and ignores them. They are harmless, but two names for one thing (`Users.name` vs `display_name`) invite mistakes when editing by hand. **Nothing was changed.** I only read the sheets.
4. **Booleans** are stored as `TRUE` / `FALSE` text (for example `Users.is_super`). That is what `SheetsRepo.gs` writes and reads (lines 77 and 87), so it matches. The test mock stores `1` / blank instead, which is one reason the live check matters.

## To point the new React web app at these sheets
The React app talks to the Apps Script backend, and the backend reads/writes these seven sheets. Remaining steps (need your Google account):
1. Paste the new `backend/Code.gs` (it now has `doPost`) into the Apps Script project, then Deploy → Manage deployments → Edit → New version (keeps the address).
2. Confirm the deployment is Execute as **Me**, access **Anyone**.
3. Build the web app with `VITE_API_URL=<your /exec address>` and check sign-in from a browser on another origin (the one thing not yet seen live: Apps Script's redirect + CORS on a cross-origin POST).
