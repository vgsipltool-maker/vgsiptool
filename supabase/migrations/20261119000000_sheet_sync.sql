-- VGS FLOW — Google Sheets → Supabase sync bookkeeping. Additive: safe on a database that already has the earlier migrations. (Written by hand, not generated.)
--
-- sheet_sync_state: for every synced sheet row, what the sheet looked like the LAST time the server saw it. A sheet edit is detected by comparing the sheet
--   with this record, NOT with the database. That is what stops a stale sheet from overwriting a change somebody made in the app.
-- sheet_sync_log: one row per sync request (who edited, how many rows were created / updated / rejected ...), for support and audit.
begin;

create table sheet_sync_state (
  tab         text        not null,
  row_key     text        not null,
  cells       text        not null,          -- JSON of the editable cells as the sheet last showed them
  db_version  bigint,                        -- the record's version in the database at that moment
  seen_at     timestamptz not null default now(),
  primary key (tab, row_key)
);
comment on table sheet_sync_state is 'NEW · last-seen state of each synced Google Sheets row (edit detection)';

create table sheet_sync_log (
  id                   bigint generated always as identity primary key,
  at                   timestamptz not null default now(),
  mode                 text        not null,   -- baseline | normal | dry
  spreadsheet_id       text,
  tab                  text        not null,
  edited_by            text,
  received             integer     not null default 0,
  created              integer     not null default 0,
  updated              integer     not null default 0,
  rejected             integer     not null default 0,
  conflicts            integer     not null default 0,
  ignored              integer     not null default 0,
  missing              integer     not null default 0,
  baseline_differences integer     not null default 0,
  note                 text
);
create index ix_sheet_sync_log_at on sheet_sync_log (at desc);
create index ix_sheet_sync_log_tab on sheet_sync_log (tab, at desc);
comment on table sheet_sync_log is 'NEW · one row per Google Sheets sync request';

alter table sheet_sync_state enable row level security;
alter table sheet_sync_log   enable row level security;
revoke all on table sheet_sync_state, sheet_sync_log from anon, authenticated;

commit;
