# Google Sheets ⇄ VGS FLOW (Supabase) — two-way sync

Supabase is the **system of record**. Google Sheets stays in step with it in both directions:

```
 people edit in the app ─▶ Supabase ──(mirror, ~20 s)──▶ Google Sheets   (EVERY tab, read-only for people except master data)
 people edit master data in Sheets ──(sync, seconds)──▶ app rules ──▶ Supabase ──▶ frontend
```
Two Apps Script files in **one** Apps Script project do the Google side:
| File | Direction | What it is |
|---|---|---|
| `SheetSync.gs` | sheet → app | watches 5 master-data tabs, sends edits to the server |
| `SheetMirror.gs` | app → sheet | a web app the server calls to write changes into the sheets |

## What goes where
**Sheet → app (people may edit these in Sheets):** `Customers` (Sales), `Supplier_Master` and `RM_Categories` (Raw Material), `FG_Store_Locations` (Finished Goods), `Outbox_Configuration_Master` (Packing). Edits go through the app's own rules and audit trail (as the user "Google Sheets sync", with the editor's email in the reason).
**Not editable from Sheets, by design:** orders, stock ledgers, production/packing/dispatch entries, users, bank numbers, the audit trail, settings. **Not synced yet:** `RM_Master`, supplier mappings, specification rules, consumption standards (they need registration flows with generated codes).

**App → sheet (everything):** all 68 tabs of the seven spreadsheets are kept up to date, including orders, stock ledgers and the audit trail. Passwords and sealed bank account numbers are **never** written (those columns stay empty).

## How it behaves
* **Saving never waits for Google.** The app saves to Supabase and is done. The mirror notices and writes to the sheet shortly after (default every 20 s). If Google is down, saves still work and the sheet catches up automatically; failures are retried with a growing delay and shown in the status.
* **Only what changed is sent.** Append-only tabs (ledgers, audit, histories) send only new rows; other tabs send only changed rows.
* **Your extra columns are left alone.** Only the app's own columns are written; columns of the earlier design stay. A missing header is added at the right, never removed.
* **Plain text only.** Values are written as text, so something like `=IMPORTXML(...)` in a name can never run as a formula.
* **A person's pending edit is never overwritten.** If you edit a master-data cell and the sync has not applied it yet, the mirror skips that row (and tries again) instead of writing over your edit.
* **Rejected sheet edits** turn red with the reason; a **conflict** (same field changed in the app and the sheet) is rejected, not applied. Fix the cell to the app's value, or change it in the app.
* **No ping-pong.** What the mirror writes is recognised as already in the app; it is never sent back as an edit.
* **Repair pass.** Every 6 hours each tab (except append-only ones) is re-sent in full, so a value someone changed by hand where editing is not allowed is put back. A master-data edit waiting for the sync is still protected.
* **Adding a row** (master-data tabs): leave the ID empty; the server creates the record and writes the ID into the cell. **Deleting a row in the sheet never deletes the record** (delete in the app). **Do not edit ID cells.**
* **Several server copies are safe:** only one mirrors at a time.

## Set-up (about 25 minutes)
**Before you start:** deploy the server on a public **HTTPS** address (Google's servers call it, and it calls Google). `localhost` or an office PC will not work. See `server/README.md`.

### 1. Server settings (`server/.env` already has the two secrets; copy them to your host)
| Variable | Meaning |
|---|---|
| `SYNC_SECRET` | signs requests **from Google to the server** (sheet → app) |
| `MIRROR_SECRET` | signs requests **from the server to Google** (app → sheet) |
| `MIRROR_URL` | the Apps Script web app address from step 3 (the mirror stays off until it is set) |
| `MIRROR_INTERVAL_SECONDS` (20), `MIRROR_BATCH_ROWS` (300), `MIRROR_RESYNC_HOURS` (6; 0 = off), `MIRROR_EXCLUDE` (comma list of tabs to leave out), `MIRROR_SHEETS` (JSON, only if the spreadsheet ids change) | optional |

### 2. Apps Script project
1. script.google.com → **New project**, name it "VGS FLOW sheet sync". The Google account must be able to open all seven spreadsheets.
2. Paste `SheetSync.gs` into `Code.gs`, then add a second file (**+ → Script**) named `SheetMirror`, and paste `SheetMirror.gs` into it.
3. **Project Settings → Script properties**, add:
   * `SYNC_URL` = `https://<your server>/sync/sheets`
   * `SYNC_SECRET` = the server's `SYNC_SECRET`
   * `MIRROR_SECRET` = the server's `MIRROR_SECRET`
4. Run `sheetMirrorSelfTest` once and authorise access (*Review permissions → your account → Advanced → Go to … → Allow*). The log must say OK for all seven spreadsheets.

### 3. Turn on app → sheet (the mirror)
1. **Deploy → New deployment → ⚙ Web app.** Execute as: **Me**. Who has access: **Anyone** (the signature, not the address, protects it: without the right `MIRROR_SECRET` signature nothing is read or written). Deploy and copy the **Web app URL** (ends in `/exec`).
2. Put it in the server's `MIRROR_URL` and restart the server. The log says *"Google Sheets mirror ON: 68 tabs"*. Within about a minute the first delivery writes all current data into the seven spreadsheets (`node tools/sheet-mirror-plan.cjs` in `server/` shows beforehand exactly what will be written, and sends nothing).
3. Later code changes: **Deploy → Manage deployments → ✏ Edit → New version** (never "New deployment": the address would change).

### 4. Turn on sheet → app (the sync)
1. Run `sheetSyncDryRun` and read **Executions**: per tab, what the server *would* do. It changes nothing anywhere.
2. Run `sheetSyncNow` once (each tab is recorded as a baseline; nothing changes in the app).
3. Run `sheetSyncInstall` once (creates the triggers).
4. Optional: `sheetSyncProtect` puts a warning on columns people should not edit.

### 5. Test both directions
* **App → sheet:** change a customer's phone in the app; within ~30 seconds the same row in the Sales spreadsheet shows it.
* **Sheet → app:** change the phone in the sheet; within seconds open the customer in the app (refresh if it was open): the new number is there and the audit trail shows the entry.

## Checking on it
* **Both directions at a glance:** `GET https://<server>/sync/status` (signed with `SYNC_SECRET`) lists the latest sheet→app runs and, per tab, how far the mirror has caught up (`up_to_date`, last error, retries). The same data is in the tables `sheet_sync_log` and `sheet_mirror_state` in Supabase.
* **In the app:** the audit trail shows every applied sheet edit under "Google Sheets sync".
* **In Google:** Apps Script → Executions; Script property `SYNC_LAST_ERROR`. After 5 failures in a row the owner gets one email (at most one per hour).

## Switching off
* Sheet → app: run `sheetSyncUninstall`, and/or remove `SYNC_SECRET` from the server.
* App → sheet: clear `MIRROR_URL` on the server (and optionally undeploy the web app).

## Troubleshooting
| Sign | Cause / fix |
|---|---|
| Sheets are not updating after an app change | check `/sync/status` → `mirror`: `last_error`. "not JSON … Anyone" = the web app is not deployed with access "Anyone"; "refused: Bad signature" = `MIRROR_SECRET` differs; "unreachable" = wrong `MIRROR_URL` |
| A row is not updated in the sheet, status says "not overwritten" | someone edited a master-data cell and it has not synced (check `SYNC_LAST_ERROR` and the red cell); fix or revert the cell |
| A cell turns red | read its note; fix the value, or (conflict) set it to the app's value |
| Edits in the sheet do not arrive | is the server reachable over HTTPS? do the two `SYNC_SECRET` values match? are the triggers installed (Apps Script → Triggers)? |
| "missing the column(s)…" | a header cell in row 1 was renamed or deleted: put the original name back |
| 401 | secret mismatch, or the clock is more than 5 minutes off |

## What is and is not proven
Proven by 76 server tests (embedded PostgreSQL 16 + a mock of Google's services running the **real** `SheetSync.gs` and `SheetMirror.gs`; plus the real server process talking real HTTP to a stand-in web app): every rule above, signatures, retries, the lease, chunking, composite keys, blank values, formula safety, no ping-pong and the repair pass. **Not yet seen live:** Google's real triggers firing, the web app's redirect behaviour, authorisation scopes, quotas (Apps Script has daily limits on run time; a very busy factory could meet them, see `MIRROR_INTERVAL_SECONDS`) and real latency. Steps 4–5 above are how you confirm it.
