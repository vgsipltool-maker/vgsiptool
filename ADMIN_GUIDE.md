> **Note:** the deployment, backup and "spreadsheet" parts of this guide describe the earlier Google Sheets version. The current setup (Supabase + Node server) is in `server/README.md`. The sections on roles, access, modules and daily use still apply.

# VGSIPL Sales — Administrator Guide

This guide covers deploying the app, creating users, protecting the data, backups and recovery, and adding modules later. It assumes no programming.

## 1. What you are deploying

- **Database:** one Google Sheet. The app creates 15 tabs in it (Customers, Customer_Banking, Customer_Model_Specs, Model_Pad_Specs, Model_Spec_History, Sales_Orders, Sales_Order_Models, Sales_Order_Pads, Order_Status_History, Order_Revision_History, Order_Attachments, Users, System_Settings, Audit_Log, Counters).
- **Server:** a Google Apps Script project attached to that Sheet. Every screen talks to it; it checks the sign-in and the role on every request.
- **Screens:** one web page (`Index.html`) served by the Apps Script web app. Staff open the web app address in a browser, on a PC or a phone.
- **Attachments:** PDF/JPG/PNG files go into a private Google Drive folder that the setup creates. They are served only through the app, after sign-in.

The app has its own users (email + password, set by you). Staff do not need Google accounts to use it when the web app is deployed with “Anyone” access (see step 6).

## 2. Deploy (about 15 minutes)

You need to be signed in to the Google account that should **own** the data. Everything below happens in your browser.

1. **Create the database.** Go to sheets.google.com, create a blank sheet and name it `VGSIPL Sales Database`.
2. **Open the script editor.** In the sheet: *Extensions → Apps Script*. Rename the project `VGSIPL Sales`.
3. **Add the files.** The editor starts with a `Code.gs` file. For each file in the `backend/` folder of this package:
   - `Core.gs`, `Access.gs`, `RMCore.gs`, `Service.gs`, `ServiceSales.gs`, `RMService.gs`, `RMIssues.gs`, `RMStock.gs`, `RMConsumption.gs`, `ProdResin.gs`, `ProdCutting.gs`, `SheetsRepo.gs`, `Code.gs`, `Setup.gs` — script files (the `RM*.gs` files are the Raw Material module; see RAW_MATERIAL.md) (use *+ → Script*; for `Code.gs` replace the existing contents). Paste the contents of each.
   - `Index.html` — *+ → HTML*, name it exactly `Index`, paste the contents.
   - `appsscript.json` — *Project Settings → tick “Show appsscript.json manifest file”*, then open it in the editor and replace its contents.
   Click **Save**. The order of the script files does not matter.
4. **Authorise and set up.** Reload the Google Sheet. A menu **VGSIPL Sales** appears after a few seconds. Choose **1. Set up (tabs, private folder, data key)**. Google asks for permission once: *Review permissions → choose your account → Advanced → Go to VGSIPL Sales → Allow*. (It says “unverified” because you wrote it, not because anything is wrong.) Run the menu item again after allowing.
   Setup creates the tabs, a private Drive folder `VGSIPL Sales Attachments (private)`, and a **data key**.
5. **Save the data key.** In the script editor: *Project Settings → Script properties → DATA_KEY*. Copy it into your password manager. Bank account numbers are stored encrypted with this key. **If it is lost, saved account numbers cannot be read again** (everything else is unaffected).
6. **Create the first administrator.** Menu **VGSIPL Sales → 2. Create or reset an administrator**. Enter name, email and a temporary password (8+ characters, letters and numbers). The person must change it at first sign-in.
7. **Deploy the web app.** In the script editor: *Deploy → New deployment → ⚙ → Web app*. Set **Execute as: Me** and **Who has access: Anyone**. Click *Deploy* and copy the **Web app URL** (it ends in `/exec`). This is your live address. Open it, sign in, change the password.
   - “Anyone” only means anyone can *load the sign-in page*. No data is shown without a valid app sign-in. If you would rather require a Google login first, set access to *Anyone with Google account* (staff then need Google accounts).
8. **First-run settings.** Sign in → your name (top right) → **Company settings**. Fill in the legal name, address, GSTIN, phone and email (printed on sales orders), the resin list, and **the first sales order number** (leave 1 to start at `VGS-SO-<year>-0001`).
9. **Invite people.** Your name → **User & Access Management → Add user**. Enter the name and email, tick what they may use, and send the invitation (section 3a). Run **1. Set up** again after updating the app so the new access columns are added.
10. **Check it.** Add one customer, punch one order, open the order and scan its QR code with a phone. Test records can be cancelled with a reason; see section 6 about removing test data.

### Updating the app later (important for the QR codes)
To release a change: *Deploy → **Manage deployments** → ✏ Edit → Version: New version → Deploy*. The **address stays the same**, so QR codes already printed keep working. Do **not** use *New deployment* for updates: it creates a different address and breaks printed QR codes.

## 3. Roles

| Role | Can do |
|---|---|
| **Admin** | Everything: users, company settings, account numbers (view/change), archive/restore saved specifications, revise orders up to “Ready”, audit trail, repair. |
| **Sales** | Add/edit customers (never account numbers), punch and revise orders until production has started, send orders to production, cancel an order while it is still “New” (after handover only an Admin can cancel, up to “Production Planned”), update saved model specifications (can be switched off in Company settings). |
| **Viewer** | Read-only: customers, orders, saved specifications. |
| **Stores** *(Raw Material)* | Register materials/suppliers, record inwards, QC release/reject, issue material, link orders to issues, read. No access to Sales screens. **Cannot approve a specification override.** |
| **Planning** *(Raw Material)* | Manage specification rules, link/change orders on issues, **approve specification overrides**, read. No access to Sales screens. |

Two switches in **Company settings**: whether Sales may update saved specifications, and whether Sales may revise orders created by other sales users.

Production and Dispatch roles do not exist yet (Stores and Planning exist for Raw Material only). They arrive with those modules (section 8). Until then an order stays at “Sent to Production” — Sales cannot mark anything produced or dispatched, by design.

## 3a. Who can enter, and who controls it (Super Admin access management)

Full detail, tests and limits: `ACCESS_MANAGEMENT.md`. In short:

- **One Super Admin owns access.** Only that account can open *User & Access Management*, invite people, suspend or deactivate them, and decide which modules, screens and actions each email gets. Ordinary Admins can do their normal work but cannot see or change anyone's access. The Super Admin cannot be demoted, suspended or removed from the app by anybody.
- **Sign-in is by invitation only.** There is no sign-up page. The Super Admin enters the employee's name and email; the system emails a one-time activation link/code (valid 72 hours, works once). The employee chooses their own password. An email typed into the sign-in form grants nothing. No shared or demo passwords exist in the deployed app.
- **Everything is denied unless ticked.** Per screen: View, Create, Edit, Export / Download, Cancel / Reverse (only the ones that make sense for that screen are shown). Ticking a screen gives View only. The sidebar shows only what a person may open, and the server refuses everything else, whatever the browser sends.
- **Changes are immediate.** Removing access or deactivating a person applies to their open session on its next request.
- **Templates** (Sales Operator, Production Operator, Storekeeper, Packing Operator, Dispatch Operator, or your own) only pre-tick the boxes. You can change anything for each person, and a job title never grants anything.
- **Existing users** keep working under their old role until you press *Convert to individual access*; the conversion never gives anyone more than their role allowed.
- **Audit:** every invitation, activation, suspension, permission add/remove (before → after), template change, refused access attempt and admin action is written to the hash-chained audit trail.

**Who is the Super Admin?** The first administrator created at setup (menu 2) becomes the Super Admin. On an existing installation, running menu **1. Set up** after the update marks the earliest active Admin as Super Admin and says so in the result.

**Recovery / transfer of ownership (never from inside the app).** Only someone who can edit the Apps Script project (the Google account that owns the Sheet) can do this, from the script editor: run `designateSuperAdmin('new.owner@company.com', 'MOVE')`. The target must be an account that has already been activated; it becomes Admin and Super Admin, and the previous Super Admin stays an ordinary Admin (change or deactivate them afterwards in the app if needed). The move is written to the audit trail. If the Super Admin's password is lost, use menu **2. Create or reset an administrator** for that email. Keep the Google account that owns the Sheet secure with 2-step verification: it is the root of ownership.

## 4. Protecting the data

- **Share the Google Sheet with as few people as possible** (ideally only you). Anyone who can open the Sheet can read customer names, rates and orders, and the hidden password-hash columns. Bank account numbers are encrypted and need the data key, which lives only in the script's properties (visible to script editors).
- **Do not share the attachments folder.**
- Tabs are marked “edit through the app”. Hand edits are possible for owners but bypass the checks and the audit trail; the integrity check (below) reports an altered audit trail.
- **Passwords:** the app stores salted hashes, never passwords. Sessions last up to 6 hours of inactivity. Five wrong passwords for one email lock that email for 15 minutes.
- **Offboarding:** User & Access Management → *Deactivate*. Their access, including any open session, stops immediately. *Suspend* does the same but is meant to be temporary.
- **Account numbers:** only Admins see them. Each “Show” and each change is written to the audit trail (the number itself is never written there).

## 5. Backups and recovery

- **Manual copy:** menu **VGSIPL Sales → Make a backup copy now** saves a dated copy of the whole Sheet in your Drive.
- **Daily copy (recommended, one-time setup):** script editor → ⏰ *Triggers → Add Trigger* → function `dailyBackup`, event source *Time-driven*, *Day timer*, pick a time. The 14 newest copies are kept.
- **Google's own history:** *File → Version history* in the Sheet also works.
- **Attachments** are in the Drive folder and are not copied by the Sheet backup; they remain until deleted.
- **Keep the DATA_KEY** with your backups.

**Recovering after a mistake or loss**
1. Open the backup copy you want.
2. For a bad edit in one or two tabs: in the live Sheet, clear everything below the header row of the affected tabs and paste the same tab from the backup (values only). Restore **Counters** together with **Sales_Orders**, otherwise order numbers could repeat.
3. For a total loss: in the script editor *Project Settings → Script properties*, change `SPREADSHEET_ID` to the backup Sheet's ID (the long id in its address). The app then runs on the backup.
4. Menu **Check integrity and repair** afterwards. It removes half-saved rows, re-creates any missing saved specification from the orders, and verifies the audit chain.

## 6. Day-to-day notes

- **Test data / go-live clean-up:** the app starts empty. Practice orders can be cancelled with a reason, but they stay in the audit trail. To start completely clean before go-live: in the Google Sheet, delete every row *below the header row* in **every tab except `Users` and `System_Settings`** (that includes `Counters`, `Audit_Log` and `Customer_Banking`). Customer and order numbers then restart at `CUST-0001` and `VGS-SO-<year>-0001`, and the audit trail starts afresh. Do this only before real data exists, and take a backup copy first. (This exact procedure was run against the test copy of the app and issued `CUST-0001` / `VGS-SO-2026-0001` afterwards with the audit chain intact.)
- **Order revisions:** every change after saving is a numbered revision with a reason. After handover, a revision is flagged “waiting for production to acknowledge”. The acknowledgement button belongs to the future Production module; until it exists these flags simply stay visible.
- **Saved model specifications** are per customer and model. They change only through the explicit **Update Saved Model Specifications** action (reason required, new version, history kept). Existing orders keep the specification they were punched with.
- **If a save says “system is busy”,** press Save again; duplicate submissions are detected and never create two orders.
- **Integrity check** (menu) is safe to run at any time.
- **Rate flag:** each pad's rate defaults to the customer's fixed rate but can be overridden on the order (needed for samples/replacements). Overridden rates are highlighted in amber on the form and marked “≠ fixed” on the order. If you want to forbid overrides for Sales, tell your developer; it is a one-line server rule.

## 7. Limits you should know

- Google Sheets is the database: every request reads whole tabs. This is comfortable for thousands of orders; if you reach tens of thousands of orders, plan a move to a real database (the storage code is isolated in `SheetsRepo.gs`).
- Apps Script allows ~30 simultaneous requests and 6 minutes per request; saves are serialised by a lock (25-second wait). Each attachment is limited to 5 MB, 10 files per order.
- Daily Apps Script quotas apply to free Google accounts (generous for this use). A Google Workspace account has higher limits.
- Password hashing uses what Apps Script provides (500 rounds of HMAC-SHA256). Use long passwords and keep the Sheet's sharing tight.

## 7a. Raw Material module (added)
Full notes, accounting rules and test evidence: **RAW_MATERIAL.md**. To add it to an existing deployment: paste the four new `RM*.gs` files and the re-built `Index.html`, replace `Core.gs` (one appended hook), *Deploy → Manage deployments → Edit → New version*, then run **1. Set up** once more (it only adds the 13 new RM tabs; Sales tabs and data are not touched). If you already deployed Raw Material earlier, only `RMStock.gs` and the new `Index.html` are new: paste them, deploy a new version and run **1. Set up** once to add `RM_Batch_Attributes` and `RM_BOM_Standards`. If you deployed up to Dashboard and Material Stock, only `RMConsumption.gs` and the new `Index.html` are new: paste them, deploy a new version and run **1. Set up** once to add `RM_Consumption` and `RM_Consumption_Lines` (17 RM tabs in all). Consumption is verified by Admin or Planning, who must be a different person from the one who recorded it. Create users with the new **Stores** / **Planning** roles. No new script property is needed.

## 7b. Production & Reports › Daily Resin Report (added)
Notes, rules, deviations and test evidence: **PRODUCTION_RESIN.md**. To add it to an existing deployment: paste the new `ProdResin.gs`, replace `RMConsumption.gs` (four small additive hooks) and `Index.html`, deploy a new version, then run **1. Set up** once more. It only adds three tabs (`Resin_Production_Entries`, `Resin_Production_Materials`, `Resin_Production_Order_Allocations`); no existing tab or row is touched.

## 7c. Production & Reports › Daily Cutting Report (added)
Notes, rules, deviations and test evidence: **PRODUCTION_CUTTING.md**. To add it to an existing deployment: paste the new `ProdCutting.gs` and the re-built `Index.html`, deploy a new version, then run **1. Set up** once more. It only adds two tabs (`Cutting_Entries`, `Cutting_Entry_Sizes`); no existing file other than `Index.html` changes, and no existing tab or row is touched.

## 7d. Packing Department › Packing Dashboard + Daily Packing Entry (added)
Notes, rules, the finished-goods gap, missing data and test evidence: **PRODUCTION_PACKING.md**. To add it to an existing deployment: paste the new `ProdPacking.gs`, the updated `ProdCutting.gs` (it gained a guard so packed pieces cannot be orphaned by a Cutting edit) and the re-built `Index.html`, deploy a new version, then run **1. Set up** once more. It adds four tabs (`Packing_Entries`, `Packing_Entry_Details`, `Packing_Source_Allocations`, `Outbox_Configuration_Master`); no existing tab or row is touched. Add your carton sizes once under Daily Packing Entry › Manage outbox sizes (Admin or Planning); until then they are typed on each entry. Dispatch is not implemented here: packed entries are only marked *Ready for Dispatch*.

## 7e. Packing Department Phase 2 › Order Wise Packing Status, Dispatch Readiness, Packing Report (added)
Details, rules, decisions and tests: **PRODUCTION_PACKING.md** (Phase 2 section). To add it to an existing deployment: paste the new `ProdPackingOps.gs`, the updated `ProdPacking.gs` and the re-built `Index.html`, deploy a new version, then run **1. Set up** once more. It adds two tabs (`Packing_Dispatch_Lines`, `Packing_Status_Log`); no existing tab or column is changed. New packing entries now start as **Packed**; someone with Admin, Stores or Planning access marks them **Ready for Dispatch** (or **On Hold**, with a reason) on the Dispatch Readiness page. Entries saved before this update keep the status they had. The Packing Report Excel download needs no add-on.

## 7f. Dispatch Department › Dashboard, New Dispatch Entry, Order-Wise Status, Register, Reports (added)
Details, rules and decisions: **DISPATCH.md**. To add it to an existing deployment: paste the new `ProdDispatch.gs`, the updated `ProdPackingOps.gs` and the re-built `Index.html`, run the menu *Set up* once (creates only the new `Dispatch_Entries` tab), then *Deploy → Manage deployments → Edit → New version*. Admin, Stores and Planning can confirm and cancel dispatches; Viewer can read; Sales has no access. Entries must be marked Ready in Packing › Dispatch Readiness before they can be dispatched.

## 7g. Finished Goods Department › Stock Register, Stock Movement; Settings › Finished Goods Store Locations (added)
Details, rules and limits: **FINISHED_GOODS.md**. To add it to an existing deployment: paste the new `ProdFinishedGoods.gs` and the re-built `Index.html`, run the menu *Set up* once (creates only the two new tabs `FG_Store_Locations` and `FG_Stock_Movements`; nothing existing changes), then redeploy the web app. Stock itself is never stored: it is derived from Cutting, Packing and Dispatch. Admin adds store locations under the user menu → *Finished Goods Store Locations*; until then all stock shows *Unassigned*.

## 7h. Finished Goods part 2 › Stock Report, Stock Adjustments & Transfers, Stock Verification, Stock Ageing & Dead Stock (added)
Details and limits: **FINISHED_GOODS.md** (Part 2). To add it to an existing deployment: paste the new `ProdFGStock.gs`, the updated `ProdFinishedGoods.gs`, `ProdPacking.gs`, `ProdDispatch.gs` and the re-built `Index.html`, run the menu *Set up* once (creates only the new tabs `FG_Adjustments`, `FG_Config`, `FG_Verifications`, `FG_Verification_Lines`), then redeploy. Weekly verification: Stores count, Admin/Planning review. Corrections by Stores/Planning wait for an Admin to approve. Optionally set the verification tracking start date (Stock Verification › History › Set tracking start); without it, tracking begins the week after the first verification.

## 7i. Planning & Schedule › Order Planning, Weekly Production Schedule (added)
Details, rules and limits: **PLANNING.md**. The Weekly Production Schedule has four tabs (Resin Production, Cutting, Packing, Dispatch) and a Quick Handover panel. To add it to an existing deployment: paste the new `ProdPlanning.gs`, `ProdPlanFlow.gs` and the re-built `Index.html`, run the menu *Set up* once (creates only the new tabs `Planning_Requests`, `Planning_FG_Alloc`, `Weekly_Plans`, `Weekly_Plan_Allocations`, `Planning_Revisions`, `Planning_Plan_Versions`, `Material_Handovers`), then redeploy. Admin and Planning plan and record handovers; Viewer reads; Sales and Stores do not see it. Planning never changes stock or production records. If you already ran *Set up* for the first Planning version, nothing needs deleting: *Set up* (or simply opening any Planning screen once after deploying) adds only the missing header columns to the right of the existing ones and creates the missing `Material_Handovers` tab; no existing row or column is changed. Finished-goods reservations from the earlier version are listed under a banner in Order Planning (*Review*) so their Packed / Unpacked state can be confirmed from the ledger.

## 7j. Sales › Order Status, Customers, Drafts (added)
No new files to paste beyond the re-built `Index.html` and the updated `Core.gs`, `ServiceSales.gs`, `ProdPlanning.gs`. Run the menu *Set up* once, or simply use the app: the new Customers columns (`billing_address`, `delivery_address`, `payment_terms`) and the new `Order_Drafts` tab are added without touching existing data. **Order Status & Modifications** shows eight cards worked out from the Planning, Cutting, Packing and Dispatch records (sales-order status itself is not advanced automatically; delivery is not tracked), plus Excel export and a per-order PDF named `<order id>-Rev-NN.pdf`. **Customers** can be imported from and exported to Excel (existing customers are never overwritten; only an Administrator gets full account numbers in the export). **Save draft** keeps an unfinished sales entry; it is not an order, is visible only to its owner and Administrators, and appears under the Draft card. Leaving a form with unsaved changes asks first.

## 7k. Look and structure aligned to the approved UI; Raw Material minimums (added)

- **Look**: Inter only, light sidebar, turquoise accent, icon KPI cards, compact forms, top-bar search and collapse. **Sales › Dashboard** is a fifth Sales link (the reference image shows it; the prompt lists four).
- **New Sales Entry** is three steps (Customer, Order details, Review and submit); **Order Details** has tabs (Overview, Models and Pads, Production Progress, Revisions, Documents). Progress comes from the order's real fulfilment figures; delivery is not tracked, so it is not shown.
- **Material Inwards**: only supplier, material and quantity are needed. PO, invoice, vehicle, storage location, batch and packaging are optional (blank batch is stored as *Unbatched*, blank packaging as *Loose*). Quantity can be typed directly or as packages x quantity per package. The duplicate-invoice check applies only when an invoice number is given. A production return no longer needs an issue ID, shift or reason: pick what the department holds.
- **Material Issue**: required fields are issue date, receiving department and issued-by (pre-filled); line, batch, shift, purpose, receiver and remarks are under *Optional details*.
- **RM & Supplier Master**: material registration is grouped (Material information, Operational defaults, Supplier association, Additional details). Supplier is optional; a material with no supplier appears in the directory and is linked to the supplier of its first receipt. Once linked, other suppliers still need approval. Minimum stock feeds the Low Stock count. Nine optional columns are appended to the RM_Master tab on the next *Setup / upgrade* run (no existing data is touched).
- **RM Dashboard**: five KPIs, quick actions, stock by material type, alerts, recent transactions; requirement tables are folded under one section.
- **Exports**: Material Stock, Inwards, Issues and Master have *Export Excel* beside *Export CSV*. Tables show *Showing x-y of z* with a rows-per-page selector.

## 8. Adding a module later (Raw Material, Production Planning, Reports, Finished Goods, Supplier Master)

The structure is built for this and only the Sales module is enabled.
1. **Schema:** add the new tabs to `VGS.SCHEMA` in `Core.gs`; run menu *Set up* again (nothing existing is touched).
2. **Server:** add a `ServiceXxx.gs` that registers handlers exactly as `ServiceSales.gs` does (`VGS.modules.push(function (reg) { reg('xxx.action', false, fn); })`).
3. **Permissions:** add its actions to `VGS.ACCESS`, its prefix to `VGS.ACTION_MODULE`, and the module name to `VGS.CONST.ENABLED_MODULES`. A module that is not in that list is unreachable even for an administrator.
4. **Roles:** add `Planning`, `Production`, `Dispatch` to `VGS.CONST.ROLES` when those modules arrive. Their screens report progress by calling `orders.workflowEvent` with an allowed event (`PRODUCTION_PLANNED`, `PRODUCTION_STARTED`, `PARTIALLY_READY`, `READY`, `DISPATCHED`, `REVISION_ACKNOWLEDGED`). The server enforces who may fire which event and from which status.
5. **Screens:** add a file in `src/js/`, a sidebar group in `90-shell.js`, then run `node build.js` and paste the new `Index.html`.
