# Sales bulk deletion and sidebar accordion (13 Nov 2026)

## Bulk soft deletion — Customer List and Party-Wise Model Specifications
* Checkbox column (first), header Select All (current page only), bar "X Customers/Specifications Selected | Delete Selected | Clear Selection". The selection is dropped for rows a filter hides.
* Confirm dialog lists the selected names (customers: with their order count; specs: customer · model · linked orders), requires a reason (≥3 characters), Cancel / Confirm Delete.
* **Soft delete only.** `is_deleted='Y'` plus `deleted_at/by(email)/delete_reason/delete_batch` on `Customers` and `Customer_Model_Specs`. Rows, spec versions, pads, history and every Sales Order are untouched. A deleted customer cannot be edited and still reserves its name until restored. (Status stays Active/Inactive; FG stock logic is unaffected.)
* **Permission:** new level `d` (Delete) on `sales.customers` and `sales.specs`, granted only by the Super Admin in User & Access Management. Legacy roles (including Admin) get no delete. Enforced by the server (`customers.delete`, `specs.delete`).
* **Restore / deleted list:** Super Admin only (`customers.restore`, `specs.restore`, `deleted.list`); buttons "Deleted Customers" / "Deleted Specifications" open the restore view. Restore is refused ("not eligible") if a live customer now has the same name or GSTIN.
* **Audit:** `Audit_Log` rows `CUSTOMER_DELETE/RESTORE`, `SPEC_DELETE/RESTORE` (record, from → to status, reason, email, batch) and a new `Deletion_Log` tab (ID, original record JSON, action, email, time, reason, previous/new status, batch reference, linked orders). Batch reference `DEL-nnnn`.
* A spec delete/restore writes a new version row (history shows DELETED / UNDELETED).

## Sidebar
All departments collapse on load; one open at a time (`navSet`); clicking an open heading collapses it; Home and Settings collapse all; a department page opens only its own department (setting "Open the department of the page I am on", default on); the collapsed rail and bottom bar are unchanged.

## Not tested
Against real Google Sheets/Apps Script (simulator only); screens other than the two above.
