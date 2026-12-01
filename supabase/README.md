# VGS FLOW — Supabase (Postgres) schema

The database of VGS FLOW: it replaces the seven Google spreadsheets. The business rules (`backend/*.gs`, unchanged) run in the API server (`server/`, see `server/README.md`), which stores everything here. The schema is **generated from the rules' own column lists** and was tested with the data of the 363 backend tests and your real sheet rows.

```
supabase/migrations/20261117000000_vgs_flow_schema.sql   the schema (generated; already applied to live databases, never edited)
supabase/migrations/20261118000000_table_versions.sql    additive: per-table version counters (generated)
supabase/migrations/20261119000000_sheet_sync.sql        additive: Google Sheets -> app sync bookkeeping (written by hand)
supabase/migrations/20261120000000_sheet_mirror.sql      additive: app -> Google Sheets mirror bookkeeping (written by hand)
supabase/tools/generate.cjs     writes that file from the backend's own column lists (VGS.SCHEMA), so it cannot drift from the code
supabase/tools/verify.cjs       loads it into a real PostgreSQL 16 (PGlite) and tests behaviour + data
supabase/tools/dump-preload.cjs captures the data the 363 backend tests build, for verify.cjs
```
Run it: Supabase dashboard → SQL Editor → paste the migration file → Run. (Or `supabase db push` after `supabase init`.) It is one transaction: all or nothing.

## What you get
**76 tables = 68 carried over from the sheets + 8 new (`kv_store`, `attachment_blobs`, `table_versions`, and the Google Sheets sync and mirror bookkeeping tables)**, 68 foreign keys, 30 unique indexes (15 duplicate-prevention rules + 15 "one form, one save" request ids), 10 value checks, indexes on every foreign key and filter column, append-only protection on 7 tables, a SQL audit-chain check, and a default-deny security setup.

| Department (was spreadsheet) | Tables | Primary keys |
|---|---|---|
| Sales | `customers`, `customer_banking`, `customer_model_specs`, `model_pad_specs`, `model_spec_history`, `sales_orders`, `sales_order_models`, `sales_order_pads`, `order_status_history`, `order_revision_history`, `order_drafts`, `order_attachments` | business ids as text (`CUST-0001`, `VGS-SO-2026-0001`) |
| Raw Material | 25 `rm_*` / `supplier_master` tables (master, inwards, issues, ledger, consumption, reconciliation, verification) | text ids |
| Production | `resin_production_entries`, `resin_production_materials`, `resin_production_order_allocations`, `cutting_entries`, `cutting_entry_sizes` | text ids |
| Packing | `packing_entries`, `packing_entry_details`, `packing_source_allocations`, `packing_dispatch_lines`, `packing_status_log`, `outbox_configuration_master` | text ids |
| Dispatch | `dispatch_entries` | `dispatch_id` |
| Finished Goods | `fg_store_locations`, `fg_stock_movements`, `fg_adjustments`, `fg_config`, `fg_verifications`, `fg_verification_lines` | text ids |
| Administration | `users`, `access_templates`, `system_settings`, `audit_log`, `counters`, `deletion_log` + the 7 Planning tables (module stays locked) | text ids |
| **New** | `kv_store` (sign-in sessions as hashes, login lock-out counters), `attachment_blobs` (attachment bytes that Drive held), `table_versions` (a counter per table, bumped by a trigger; lets the server cache safely and fast) | see below |

Table names are the sheet tab names in lowercase. Column names are unchanged. `DATABASE_MAP.md` (project root) lists which screen uses which table.

## Design decisions
1. **Keys stay as the business ids, as text.** They are printed on orders, QR codes and registers, so nothing is renumbered.
2. **Order lines are versioned snapshots.** An unchanged model or pad keeps its id in the next revision, so the key is `(model_line_id, items_version)` and `(pad_line_id, items_version)`, and pads reference models on both columns. *(The test data showed this; my first draft used the id alone.)*
3. **Types follow what the rules actually do** (the rules' `VGS.NUMERIC_COLS` list decides): numbers are `numeric` / `integer` (CBM, amounts and quantities are stored unrounded); columns the rules read as numbers read blank as 0, exactly as before. Dates are `date`, system-written times are `timestamptz` (shown in IST). **Flags and `*_json` columns are `text`**, because the rules write flags as `'Yes'`, `'Y'`, `'1'` or `'TRUE'` and read back exactly the JSON string they wrote (jsonb would reorder keys). **Person-typed local times** (`handover_at`, `receipt_at`, `cutoff_ts`) are `text` too: as `timestamptz` a typed `09:30` was silently moved by 5.5 hours (found by the differential test). Every table also has `row_seq`, an insertion-order number: the rules rely on rows coming back in the order they were written. Blank is stored as `NULL` and read back as `''` or `0`, like a blank cell.
4. **`audit_log.timestamp` is text on purpose.** The hash covers the exact string that was written; converting it would break the chain.
5. **Relationships are enforced** (the sheets had none) and are *deferred*: checked when the transaction commits, so a save may write the header and details in any order. The old "details first, header last" trick is not needed.
6. **A real transaction replaces the workarounds.** One Postgres transaction is atomic across every department, so these Apps Script mechanisms are **not carried over**: `Posting_Journal` (cross-spreadsheet journal), `Schema_Versions` (Supabase migrations record versions) and `Backup_Log` (Supabase backups + point-in-time recovery). The "crosscheck and repair" job disappears: a half-written dispatch can no longer exist.
7. **Append-only is enforced by the database**, not by good behaviour: `audit_log`, `rm_stock_ledger`, `fg_stock_movements`, `order_status_history`, `order_revision_history`, `model_spec_history` and `deletion_log` refuse UPDATE, DELETE and TRUNCATE. Cancellations append reversing rows, as before. (Other history-like tables are not locked because the code has not been shown to be insert-only there.)
8. **Hash-chained audit trail kept.** `audit_hash()` and `audit_verify()` reproduce `VGS.auditHash` / `VGS.auditVerify` exactly. **Proof: your real 35-row audit chain verifies in SQL**, and the SQL check agrees with the JavaScript one on all 112 test worlds.
9. **Duplicate prevention kept, exactly as today.** Unique `name_key` on customers (a deleted customer's name is **not** reusable, matching the current code; this is your open question, so it is a one-line change, not baked in), one saved spec per customer + model (`cm_key`), one order number per year, unique emails, and `request_id` unique among non-blank values ("one form, one save").
10. **Security: default deny.** Row level security is ON for all 76 tables with **no policies**, and `anon` / `authenticated` have no privileges on tables or functions. So the Supabase public key can read and write nothing. Only the server (the `service_role` key or a direct server connection) gets in, and the permissions stay enforced by the backend, as today. **Never put the service key in the browser; the React app must call your server, not Supabase directly.** Bank account numbers stay encrypted by the server in `customer_banking.account_enc`.
11. **Sign-in stays as designed** (invitation codes, 72-hour one-time codes, 5-wrong-attempts lock, 6 h idle). Supabase Auth is *not* used, because that would change those rules. `kv_store` replaces Apps Script's cache for the session (only a hash of the token is stored) and the lock-out counters.
12. **Counters:** the rules' own counter logic runs unchanged; `next_counter(key, floor)` is also provided as one atomic statement.
13. **Attachments** are stored in `attachment_blobs` (5 MB each, as before) so a save with a file is one transaction. Move to Supabase Storage later if volume grows.

## Checked
Schema checks (`node tools/verify.cjs --dumps <dir>`; PostgreSQL 16 in-process): migrations load; 76 tables; RLS on everywhere with no policies; the browser key is refused; ledgers, audit and histories cannot be edited, deleted or truncated; duplicates, repeated request ids and bad values are refused; header and detail in any order inside one transaction; every row the 363 backend tests produce loads (112 worlds, 9,148 rows); your real audit chain verifies in SQL.

Behaviour of the rules on this schema (`server/`): **every API call of the 363 tests was also run on Postgres and compared** (9,485 calls; see `server/README.md`), the production `pg` driver was exercised over the Postgres wire protocol, the full original interface opens all 35 screens, and your real data migrates (82 rows, counts match, 47-entry audit chain verifies, the app reads it).

## Migration rules (done by `server/tools/migrate-from-sheets.cjs`)
1. Blank becomes `NULL`. 2. Columns and tabs of the earlier sheet design that the app never used are skipped (31 tabs, 55 columns). 3. A `Reversed` carton link whose dispatch was never written (a failed dispatch's leftover) keeps its row and loses its dead dispatch reference. 4. Everything loads in one transaction into an empty database, then row counts and the audit chain are verified and the app reads the data back.

## Not carried over on purpose
`Posting_Journal`, `Schema_Versions`, `Backup_Log` (a transaction, Supabase migrations and Supabase backups replace them), Google Drive (attachments are in the database).

## Limits
* Never run on a real Supabase project (TLS, pooler, latency, real volume are untested here).
* Constraints are deliberately light (most columns allow NULL, only confirmed value lists are checked): the rules, not the database, stay the source of truth. Tighten after the rules are next changed.
* Three tables had no test data: `order_attachments`, `outbox_configuration_master`, `fg_config`.
* Stock views are not in the database: stock is computed from the ledgers by the rules, as before.
