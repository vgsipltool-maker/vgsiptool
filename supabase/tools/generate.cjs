/* Generates supabase/migrations/20261117000000_vgs_flow_schema.sql from the code's OWN column lists (VGS.SCHEMA / VGS.TAB_DB), so the
   database cannot drift from what the backend reads and writes. Types, keys and relationships come from the rules below.
   Run from supabase/tools:  node generate.cjs      (needs nothing but Node; reads ../../backend through tests/helpers.js)  */
const fs = require('fs'), path = require('path');
const { boot } = require('../../tests/helpers');

const V = boot({ multi: true }).VGS, SCHEMA = V.SCHEMA, TAB_DB = V.TAB_DB, DB_NAMES = V.DB_NAMES, C = V.CONST;

/* ---- tabs that are NOT carried over: Postgres transactions and Supabase tooling replace them (see README) ---- */
const DROPPED = { Posting_Journal: 'a single Postgres transaction replaces the cross-spreadsheet journal', Schema_Versions: 'Supabase migrations record the schema version', Backup_Log: 'Supabase backups (and point-in-time recovery) replace the Drive copies' };

/* ---- primary keys (one business id per table; text, exactly as printed on documents and QR codes today) ---- */
const PK = {
  Customers: 'customer_id', Customer_Banking: 'customer_id', Customer_Model_Specs: 'spec_id', Model_Pad_Specs: 'pad_spec_id', Model_Spec_History: 'history_id', Sales_Orders: 'order_id', Sales_Order_Models: ['model_line_id', 'items_version'], Sales_Order_Pads: ['pad_line_id', 'items_version'], Order_Status_History: 'event_id', Order_Revision_History: 'revision_id', Order_Drafts: 'draft_id', Order_Attachments: 'attachment_id',
  RM_Master: 'rm_id', RM_Categories: 'category_id', RM_Code_Sequences: 'seq_key', Supplier_Master: 'supplier_id', RM_Supplier_Mapping: 'map_id', RM_Specification_Rules: 'rule_id', RM_Inwards: 'inward_id', RM_Inward_Lines: 'line_id', RM_Issues: 'issue_id', RM_Issue_Lines: 'line_id', RM_Issue_Order_Allocations: 'alloc_id', RM_Issue_Approvals: 'approval_id', RM_Stock_Ledger: 'ledger_id', RM_Physical_Verification_Header: 'verification_id', RM_Physical_Verification_Items: 'item_id', RM_Reconciliation_Cases: 'case_id', RM_Reconciliation_Actions: 'action_id', RM_Inward_Header: 'inward_internal_id', RM_Issue_Header: 'issue_internal_id', RM_Issue_Items: 'issue_item_id', RM_Inward_Items: 'item_id', RM_Batch_Attributes: 'attr_id', RM_BOM_Standards: 'bom_id', RM_Consumption: 'cons_id', RM_Consumption_Lines: 'line_id',
  Resin_Production_Entries: 'entry_id', Resin_Production_Materials: 'line_id', Resin_Production_Order_Allocations: 'alloc_id', Cutting_Entries: 'cutting_entry_id', Cutting_Entry_Sizes: 'cutting_size_id',
  Packing_Entries: 'packing_entry_id', Packing_Entry_Details: 'packing_detail_id', Packing_Source_Allocations: 'alloc_id', Packing_Dispatch_Lines: 'dispatch_line_id', Packing_Status_Log: 'log_id', Outbox_Configuration_Master: 'config_id',
  Dispatch_Entries: 'dispatch_id',
  FG_Store_Locations: 'location_id', FG_Stock_Movements: 'txn_id', FG_Adjustments: 'adj_id', FG_Config: 'key', FG_Verifications: 'verification_id', FG_Verification_Lines: 'line_id',
  Users: 'user_id', Access_Templates: 'template_id', System_Settings: 'setting_key', Audit_Log: 'audit_id', Counters: 'key', Deletion_Log: 'log_id', Planning_Requests: 'request_id', Planning_FG_Alloc: 'fga_id', Weekly_Plans: 'plan_id', Weekly_Plan_Allocations: 'alloc_id', Planning_Revisions: 'revision_id', Planning_Plan_Versions: 'pv_key', Material_Handovers: 'handover_id'
};

/* ---- relationships: [child table, column, parent table]. Parent is always the parent's primary key. All are DEFERRABLE INITIALLY DEFERRED,
        so one transaction may write header and details in any order (the old "details first, header last" trick is no longer needed). ---- */
const FK = [
  ['Customer_Banking', 'customer_id', 'Customers'], ['Customer_Model_Specs', 'customer_id', 'Customers'], ['Customer_Model_Specs', 'source_order_id', 'Sales_Orders'], ['Model_Pad_Specs', 'spec_id', 'Customer_Model_Specs'],
  ['Model_Spec_History', 'spec_id', 'Customer_Model_Specs'], ['Model_Spec_History', 'customer_id', 'Customers'], ['Sales_Orders', 'customer_id', 'Customers'], ['Sales_Order_Models', 'order_id', 'Sales_Orders'], ['Sales_Order_Models', 'spec_id', 'Customer_Model_Specs'],
  ['Sales_Order_Pads', ['model_line_id', 'items_version'], 'Sales_Order_Models'], ['Sales_Order_Pads', 'order_id', 'Sales_Orders'], ['Order_Status_History', 'order_id', 'Sales_Orders'], ['Order_Revision_History', 'order_id', 'Sales_Orders'], ['Order_Attachments', 'order_id', 'Sales_Orders'],
  ['Order_Drafts', 'customer_id', 'Customers'], ['Order_Drafts', 'order_id', 'Sales_Orders'],
  ['RM_Master', 'category_id', 'RM_Categories'], ['RM_Code_Sequences', 'category_id', 'RM_Categories'], ['RM_Supplier_Mapping', 'rm_id', 'RM_Master'], ['RM_Supplier_Mapping', 'supplier_id', 'Supplier_Master'],
  ['RM_Inwards', 'supplier_id', 'Supplier_Master'], ['RM_Inward_Lines', 'inward_id', 'RM_Inwards'], ['RM_Inward_Lines', 'rm_id', 'RM_Master'], ['RM_Issue_Lines', 'issue_id', 'RM_Issues'], ['RM_Issue_Lines', 'rm_id', 'RM_Master'],
  ['RM_Issue_Order_Allocations', 'issue_id', 'RM_Issues'], ['RM_Issue_Order_Allocations', 'order_id', 'Sales_Orders'], ['RM_Issue_Approvals', 'issue_id', 'RM_Issues'], ['RM_Stock_Ledger', 'rm_id', 'RM_Master'],
  ['RM_Physical_Verification_Items', 'verification_id', 'RM_Physical_Verification_Header'], ['RM_Reconciliation_Cases', 'verification_id', 'RM_Physical_Verification_Header'], ['RM_Reconciliation_Actions', 'case_id', 'RM_Reconciliation_Cases'],
  ['RM_Inward_Items', 'inward_internal_id', 'RM_Inward_Header'], ['RM_Issue_Items', 'issue_internal_id', 'RM_Issue_Header'], ['RM_Batch_Attributes', 'rm_id', 'RM_Master'], ['RM_BOM_Standards', 'rm_id', 'RM_Master'], ['RM_Consumption_Lines', 'cons_id', 'RM_Consumption'], ['RM_Consumption_Lines', 'rm_id', 'RM_Master'],
  ['Resin_Production_Entries', 'cons_id', 'RM_Consumption'], ['Resin_Production_Materials', 'entry_id', 'Resin_Production_Entries'], ['Resin_Production_Order_Allocations', 'entry_id', 'Resin_Production_Entries'], ['Resin_Production_Order_Allocations', 'order_id', 'Sales_Orders'],
  ['Cutting_Entries', 'order_id', 'Sales_Orders'], ['Cutting_Entry_Sizes', 'cutting_entry_id', 'Cutting_Entries'],
  ['Packing_Entries', 'order_id', 'Sales_Orders'], ['Packing_Entries', 'customer_id', 'Customers'], ['Packing_Entry_Details', 'packing_entry_id', 'Packing_Entries'], ['Packing_Source_Allocations', 'packing_entry_id', 'Packing_Entries'], ['Packing_Source_Allocations', 'packing_detail_id', 'Packing_Entry_Details'], ['Packing_Source_Allocations', 'cutting_size_id', 'Cutting_Entry_Sizes'],
  ['Packing_Dispatch_Lines', 'packing_entry_id', 'Packing_Entries'], ['Packing_Dispatch_Lines', 'packing_detail_id', 'Packing_Entry_Details'], ['Packing_Dispatch_Lines', 'dispatch_entry_id', 'Dispatch_Entries'], ['Packing_Status_Log', 'packing_entry_id', 'Packing_Entries'],
  ['Dispatch_Entries', 'order_id', 'Sales_Orders'], ['Dispatch_Entries', 'customer_id', 'Customers'],
  ['FG_Stock_Movements', 'from_location_id', 'FG_Store_Locations'], ['FG_Stock_Movements', 'to_location_id', 'FG_Store_Locations'], ['FG_Adjustments', 'location_id', 'FG_Store_Locations'], ['FG_Adjustments', 'reverses_adj_id', 'FG_Adjustments'], ['FG_Adjustments', 'verification_id', 'FG_Verifications'],
  ['FG_Verification_Lines', 'verification_id', 'FG_Verifications'],
  ['Planning_Requests', 'order_id', 'Sales_Orders'], ['Planning_FG_Alloc', 'order_id', 'Sales_Orders'], ['Weekly_Plan_Allocations', 'plan_id', 'Weekly_Plans'], ['Planning_Plan_Versions', 'plan_id', 'Weekly_Plans'], ['Planning_Revisions', 'plan_id', 'Weekly_Plans'], ['Material_Handovers', 'order_id', 'Sales_Orders']
];

/* ---- uniqueness the backend enforces in code today (duplicate prevention, one active spec per customer+model ...) ---- */
const UNIQUE = {
  Customers: [['name_key']], Customer_Model_Specs: [['cm_key']], Sales_Orders: [['year', 'seq']], RM_Master: [['identity_key']], RM_Categories: [['name_key'], ['code_key']], Supplier_Master: [['name_key']], RM_Supplier_Mapping: [['pair_key']],
  RM_Inwards: [['year', 'seq']], RM_Issues: [['year', 'seq']], RM_Stock_Ledger: [['seq']], Audit_Log: [['seq']], RM_Inward_Header: [['inward_number']], RM_Issue_Header: [['issue_number']], Users: [['email']]
};
/* request_id = "one form, one save": a repeated save must write nothing. Unique among the non-empty values (blank = not applicable). */
const REQUEST_UNIQUE = ['Sales_Orders', 'RM_Inwards', 'RM_Issues', 'RM_Inward_Header', 'RM_Issue_Header', 'RM_Consumption', 'RM_Master', 'RM_Categories', 'Supplier_Master', 'Resin_Production_Entries', 'Cutting_Entries', 'Packing_Entries', 'Dispatch_Entries', 'FG_Stock_Movements', 'FG_Adjustments'];

/* ---- extra indexes for the screens that filter by date / status / month ---- */
const INDEX = {
  Sales_Orders: [['status'], ['order_date'], ['expected_delivery_date']], Customers: [['is_deleted']], Resin_Production_Entries: [['production_date'], ['status'], ['month']], Cutting_Entries: [['cutting_date'], ['status'], ['month']], Packing_Entries: [['packing_date'], ['status'], ['source_id']],
  Dispatch_Entries: [['dispatch_date'], ['status'], ['month']], RM_Stock_Ledger: [['rm_id', 'timestamp'], ['doc_id'], ['effective_date']], FG_Stock_Movements: [['stock_id', 'ts'], ['reference_id']], RM_Inwards: [['inward_date'], ['status']], RM_Issues: [['issue_date'], ['issue_status']],
  RM_Consumption: [['cons_date'], ['status']], Audit_Log: [['ref_type', 'ref_id'], ['user_id']], Order_Status_History: [['order_id', 'timestamp']], Weekly_Plans: [['dept', 'week_start']], FG_Adjustments: [['status'], ['stock_id']]
};

/* ---- column types ----
   The backend rules are the authority: VGS.NUMERIC_COLS lists the columns they read as numbers (blank -> 0); every other column they read as TEXT.
   So: numeric where the rules say number (integer for whole-number columns), date / timestamptz for the date columns, text for everything else.
   Flags are TEXT because the rules write them in several forms ('Yes', 'Y', '1', 'TRUE'); *_json columns are TEXT because the rules read back exactly the
   string they wrote (jsonb would re-order keys). Both can be tightened when the rules are changed. */
const NUM = V.NUMERIC_COLS;
const INT = new Set(['seq', 'year', 'version', 'revision', 'items_version', 'edit_seq', 'week_no', 'week_year', 'row_no', 'line_no', 'model_count', 'pieces', 'pcs', 'delta_pcs', 'packed_pcs', 'available_pcs', 'total_pcs', 'total_pads', 'total_outboxes', 'full_outboxes', 'partial_pads', 'pads_per_outbox', 'full_cartons', 'partial_cartons', 'outboxes', 'lines_total', 'lines_matched', 'lines_short', 'lines_excess', 'lines_unlisted', 'line_count', 'total_items', 'total_lines', 'total_sizes', 'total_pieces', 'item_count', 'plan_version', 'shortage_pcs', 'excess_pcs', 'diff_pcs', 'snapshot_pcs', 'actual_pcs', 'erp_pcs', 'dispatched_pcs', 'alloc_pcs', 'req_pcs', 'revision_no', 'spec_version', 'added_in_version', 'ledger_mark', 'move_after']);
const BIGINT = new Set(['size', 'last_number', 'value']);
/* Text on purpose: Audit_Log.timestamp is hashed as written; handover_at / receipt_at / cutoff_ts take a LOCAL time typed by a person with no zone
   ('2026-11-04T09:30'). timestamptz would read it as UTC and silently move it by 5.5 hours (found by the differential test against the sheets engine). */
const TEXT_FORCE = new Set(['Audit_Log.timestamp', 'Material_Handovers.handover_at', 'Material_Handovers.receipt_at', 'RM_Physical_Verification_Header.cutoff_ts']);
const OVERRIDE = { 'Sales_Orders.total_qty': 'integer', 'Sales_Order_Models.total_qty': 'integer', 'Sales_Order_Pads.quantity': 'integer', 'Counters.value': 'bigint', 'RM_Code_Sequences.last_number': 'bigint' };

function typeOf(t, c) {
  const k = t + '.' + c; if (OVERRIDE[k]) return OVERRIDE[k]; if (TEXT_FORCE.has(k)) return 'text';
  if (/_date$/.test(c) || ['week_start', 'week_end', 'orig_date', 'new_date'].indexOf(c) >= 0) return 'date';
  if (/_at$/.test(c) || c === 'ts' || c === 'timestamp' || c === 'last_login' || c === 'invite_expires' || c === 'cutoff_ts' || c === 'at') return 'timestamptz';
  if (NUM[c]) return BIGINT.has(c) ? 'bigint' : (INT.has(c) || /_seq$/.test(c)) ? 'integer' : 'numeric';
  return 'text';
}

const tableName = (t) => t.toLowerCase();
const pkCols = (t) => [].concat(PK[t]);
const q = (c) => c;   // none of our column names needs quoting in Postgres (checked by loading the generated SQL)
const live = Object.keys(SCHEMA).filter((t) => !DROPPED[t]);
const missingPk = live.filter((t) => !PK[t]); if (missingPk.length) throw new Error('no primary key for: ' + missingPk.join(', '));
live.forEach((t) => pkCols(t).forEach((c) => { if (SCHEMA[t].indexOf(c) < 0) throw new Error(t + ': primary key column ' + c + ' is not a column'); }));
FK.forEach((f) => { const cc = [].concat(f[1]); if (!SCHEMA[f[2]] || cc.some((c) => SCHEMA[f[0]].indexOf(c) < 0) || cc.length !== pkCols(f[2]).length) throw new Error('bad FK ' + f.join(' ')); });

const out = [];
const w = (s) => out.push(s);
w(`-- VGS FLOW — Postgres schema for Supabase. GENERATED by supabase/tools/generate.cjs from the backend's own column lists (VGS.SCHEMA, schema ${V.SCHEMA_VERSION || '2026.11.1'}).
-- Do not edit by hand: change the rules in generate.cjs (or the backend schema) and regenerate. See supabase/README.md for every design decision.
--
-- Access model: the browser never talks to these tables. Every table has row level security ON and NO policies, and anon / authenticated have no
-- privileges, so only the server (service_role key, or a direct server connection) can read or write. Permissions stay enforced by the backend.

begin;
`);

const byDb = {}; live.forEach((t) => { (byDb[TAB_DB[t]] = byDb[TAB_DB[t]] || []).push(t); });
['SALES', 'RAW_MATERIAL', 'PRODUCTION', 'PACKING', 'DISPATCH', 'FINISHED_GOODS', 'ADMIN'].forEach((db) => {
  w(`-- =====================================================================================================================\n-- ${DB_NAMES[db].toUpperCase()}  (was Google spreadsheet "${db}")\n-- =====================================================================================================================\n`);
  byDb[db].forEach((t) => {
    const single = pkCols(t).length === 1;
    const cols = SCHEMA[t].map((c) => {
      const ty = typeOf(t, c), pk = single && PK[t] === c;
      return '  ' + q(c).padEnd(30) + ' ' + ty + (pk ? ' primary key' : '');
    });
    cols.push('  ' + 'row_seq'.padEnd(30) + ' bigint generated always as identity unique');   // insertion order: the rules rely on rows coming back in the order they were written
    if (!single) cols.push('  primary key (' + pkCols(t).join(', ') + ')');
    w(`create table ${tableName(t)} (\n${cols.join(',\n')}\n);\ncomment on table ${tableName(t)} is '${DB_NAMES[db]} · was Google Sheet tab ${t}';\n`);
  });
});

w(`-- ---------------------------------------------------------------------------------------------------------------------\n-- Relationships (the sheets had none). Deferred: checked when the transaction commits, so write order inside a save does not matter.\n-- ---------------------------------------------------------------------------------------------------------------------`);
const fkCols = {};
FK.forEach((f) => {
  const [ct, cc0, pt] = f, cc = [].concat(cc0), name = `fk_${tableName(ct)}_${cc.join('_')}`;
  w(`alter table ${tableName(ct)} add constraint ${name.slice(0, 62)} foreign key (${cc.join(', ')}) references ${tableName(pt)} (${pkCols(pt).join(', ')}) deferrable initially deferred;`);
  (fkCols[ct] = fkCols[ct] || []).push(cc);
});

w(`\n-- Uniqueness the backend enforces in code today (duplicate prevention, one saved spec per customer + model, order numbers per year ...).`);
Object.keys(UNIQUE).forEach((t) => UNIQUE[t].forEach((cols) => w(`create unique index ${('ux_' + tableName(t) + '_' + cols.join('_')).slice(0, 62)} on ${tableName(t)} (${cols.map(q).join(', ')});`)));
w(`\n-- One form, one save: a repeated request_id writes nothing (blank = not applicable).`);
REQUEST_UNIQUE.forEach((t) => w(`create unique index ${('ux_' + tableName(t) + '_request_id').slice(0, 62)} on ${tableName(t)} (request_id) where request_id is not null and request_id <> '';`));

w(`\n-- Indexes: every foreign key, plus the columns the screens filter by.`);
const seen = new Set();
const idx = (t, cols) => { const nm = ('ix_' + tableName(t) + '_' + cols.join('_')).slice(0, 62); if (seen.has(nm)) return; seen.add(nm); w(`create index ${nm} on ${tableName(t)} (${cols.map(q).join(', ')});`); };
Object.keys(fkCols).forEach((t) => fkCols[t].forEach((cc) => idx(t, cc)));
Object.keys(INDEX).forEach((t) => INDEX[t].forEach((cols) => idx(t, cols)));

w(`\n-- Values the backend already validates; the database now refuses anything else as well.`);
const lst = (a) => a.map((x) => "'" + x + "'").join(', ');
w(`alter table sales_orders add constraint ck_sales_orders_status check (status in (${lst(C.STATUSES)}));`);
w(`alter table sales_orders add constraint ck_sales_orders_entry_type check (entry_type in (${lst(C.ENTRY_TYPES)}));`);
w(`alter table sales_orders add constraint ck_sales_orders_priority check (priority is null or priority = '' or priority in (${lst(C.PRIORITIES)}));`);
w(`alter table sales_order_pads add constraint ck_sales_order_pads_pad_type check (pad_type in (${lst(C.PAD_TYPES)}));`);
w(`alter table model_pad_specs add constraint ck_model_pad_specs_pad_type check (pad_type in (${lst(C.PAD_TYPES)}));`);
w(`alter table users add constraint ck_users_role check (role in ('Admin', 'Sales', 'Stores', 'Planning', 'Viewer'));`);
['resin_production_entries', 'cutting_entries', 'packing_entries', 'dispatch_entries'].forEach((t) => w(`alter table ${t} add constraint ck_${t}_month check (month is null or month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');`));

w(`
-- =====================================================================================================================
-- NEW (not in the sheets): what Apps Script's cache and Drive used to do
-- =====================================================================================================================

-- Small expiring key/value store. Apps Script kept sign-in sessions ("sess:<hash of token>", 6 h sliding), the wrong-password counters ("fail:<email>",
-- 15 minutes) and short caches in CacheService; the rules still ask for exactly that (ctx.kv). Session tokens are stored only as a hash.
create table kv_store (
  "key"       text primary key,
  "value"     text,
  expires_at  timestamptz
);
create index ix_kv_store_expires_at on kv_store (expires_at);
comment on table kv_store is 'NEW · replaces CacheService (sessions, login lock-out counters); expired rows are ignored and purged';

-- Attachment bytes (order attachments, max 5 MB each). Drive held these; here they live in the database so a save is one transaction.
-- order_attachments.file_id points at file_id. Move to Supabase Storage later if volume grows.
create table attachment_blobs (
  file_id     text primary key,
  name        text,
  mime        text,
  data        bytea not null,
  created_at  timestamptz not null default now()
);
comment on table attachment_blobs is 'NEW · replaces the private Drive folder';

-- Counters: gap-free-on-success id numbers (ORDER_2026, CUSTOMER, USER ...). One atomic statement; the row lock serialises concurrent callers.
create function next_counter(p_key text, p_floor bigint default 0) returns bigint
language sql as $$
  insert into counters ("key", "value", updated_at) values (p_key, greatest(p_floor, 0) + 1, now())
  on conflict ("key") do update set "value" = greatest(counters."value", p_floor) + 1, updated_at = now()
  returning "value";
$$;
comment on function next_counter is 'Same contract as ctx.repo.counters.next(key, floor): returns the next number for the key, never below floor + 1';

-- =====================================================================================================================
-- Append-only: ledgers, audit and histories can never be edited, deleted or truncated (cancellations append reversing rows).
-- =====================================================================================================================
create function forbid_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only: % is not allowed (add a reversing row instead)', tg_table_name, tg_op using errcode = 'restrict_violation';
end $$;
`);
['audit_log', 'rm_stock_ledger', 'fg_stock_movements', 'order_status_history', 'order_revision_history', 'model_spec_history', 'deletion_log'].forEach((t) => {
  w(`create trigger ${t}_append_only before update or delete on ${t} for each row execute function forbid_change();`);
  w(`create trigger ${t}_no_truncate before truncate on ${t} for each statement execute function forbid_change();`);
});

w(`
-- =====================================================================================================================
-- Hash-chained audit trail. Same recipe as VGS.auditHash / VGS.auditVerify in Core.gs: sha256 of the fields joined by chr(31).
-- The timestamp column is TEXT on purpose: the hash covers the exact string that was written.
-- =====================================================================================================================
create function audit_hash(p_prev text, r audit_log) returns text language sql immutable as $$
  select encode(sha256(convert_to(concat_ws(chr(31), coalesce(p_prev, ''), coalesce(r.audit_id, ''), coalesce(r.seq::text, ''), coalesce(r."timestamp", ''), coalesce(r.user_id, ''),
    coalesce(r.module, ''), coalesce(r.action, ''), coalesce(r.ref_type, ''), coalesce(r.ref_id, ''), coalesce(r.field, ''), coalesce(r.previous_value, ''), coalesce(r.new_value, ''), coalesce(r.reason, '')), 'UTF8')), 'hex');
$$;

-- Returns one row: ok + message (the wording of audit.verify). Run it any time; it reads every row in sequence order.
create function audit_verify() returns table (ok boolean, message text) language plpgsql stable as $$
declare r audit_log; prev text := ''; n bigint := 0;
begin
  for r in select * from audit_log order by seq loop
    n := n + 1;
    if r.seq <> n then return query select false, format('Audit row %s: sequence jumps from %s to %s (a row was removed or inserted).', n + 1, n - 1, r.seq); return; end if;
    if coalesce(r.prev_hash, '') <> prev then return query select false, format('Audit row %s (%s): chain link broken.', n + 1, r.audit_id); return; end if;
    if audit_hash(prev, r) <> r.row_hash then return query select false, format('Audit row %s (%s): contents were changed after they were written.', n + 1, r.audit_id); return; end if;
    prev := r.row_hash;
  end loop;
  return query select true, case when n = 0 then 'No entries yet.' else format('Intact: %s entries, chain verified.', n) end;
end $$;

-- =====================================================================================================================
-- Locked down. Row level security ON for every table with NO policies = nobody but the server (service_role / direct connection) gets in.
-- =====================================================================================================================`);
const all = live.map(tableName).concat(['kv_store', 'attachment_blobs']);
all.forEach((t) => w(`alter table ${t} enable row level security;`));
w(`
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

commit;
`);

const target = path.join(__dirname, '..', 'migrations', '20261117000000_vgs_flow_schema.sql');
fs.writeFileSync(target, out.join('\n'));
console.log('wrote', path.relative(process.cwd(), target), '| tables', live.length, '+ 2 new | foreign keys', FK.length, '| not carried over:', Object.keys(DROPPED).join(', '));

/* ---------------------------------------------------------------------------------------------------------------------------------------------------
   Second migration: table version numbers. Every INSERT / UPDATE / DELETE / TRUNCATE on a table bumps its row in table_versions (one bump per statement),
   even a change made by hand in the Supabase dashboard. The API server keeps the contents of tables in memory and re-reads a table only when its version
   moved, so a typical screen costs one query instead of dozens (each query to a remote database costs a network round trip).
   Separate file on purpose: the first migration is already applied to live databases and must never change. */
const verTables = live.map(tableName);
const ver = [];
ver.push(`-- VGS FLOW — table version numbers (speed). GENERATED by supabase/tools/generate.cjs. Additive: safe on a database that already has the first migration.
begin;

create table table_versions (
  "name"  text primary key,
  v       bigint not null default 0
);
comment on table table_versions is 'NEW · one counter per table, bumped by a trigger on every change; lets the API server cache table contents safely';

create function bump_table_version() returns trigger language plpgsql as $$
begin
  insert into table_versions ("name", v) values (tg_table_name, 1) on conflict ("name") do update set v = table_versions.v + 1;
  return null;
end $$;

insert into table_versions ("name") values ${verTables.map((t) => `('${t}')`).join(', ')};
`);
verTables.forEach((t) => {
  ver.push(`create trigger ${t}_version after insert or update or delete on ${t} for each statement execute function bump_table_version();`);
  ver.push(`create trigger ${t}_version_trunc after truncate on ${t} for each statement execute function bump_table_version();`);
});
ver.push(`
alter table table_versions enable row level security;
revoke all on table_versions from anon, authenticated;
revoke execute on function bump_table_version() from public, anon, authenticated;

commit;
`);
const target2 = path.join(__dirname, '..', 'migrations', '20261118000000_table_versions.sql');
fs.writeFileSync(target2, ver.join('\n'));
console.log('wrote', path.relative(process.cwd(), target2), '| triggers on', verTables.length, 'tables');
