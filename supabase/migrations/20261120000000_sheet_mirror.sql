-- VGS FLOW — Supabase → Google Sheets mirror bookkeeping. Additive. (Written by hand, not generated.)
--
-- Every change in the app already bumps a table's number in table_versions. The mirror worker compares that number with the one it last delivered to Google
-- (sheet_mirror_state) and sends only the rows whose content changed (sheet_mirror_rows holds a fingerprint of each row as last delivered). A failed delivery
-- is retried with a growing delay and never blocks a save.
begin;

create table sheet_mirror_state (
  tab           text primary key,
  v_synced      bigint      not null default 0,   -- table_versions.v that was fully delivered
  rows_total    integer     not null default 0,
  last_row_seq  bigint      not null default 0,   -- append-only tabs (ledgers, audit): the last row already delivered, so only new rows are read
  last_ok_at    timestamptz,
  last_try_at   timestamptz,
  attempts      integer     not null default 0,   -- consecutive failures
  last_error    text,
  next_try_at   timestamptz
);
comment on table sheet_mirror_state is 'NEW · per tab: how far the Google Sheets mirror has caught up';

create table sheet_mirror_rows (
  tab      text not null,
  row_key  text not null,
  hash     text not null,                         -- fingerprint of the row as last delivered
  cells    text,                                  -- master-data tabs only: the editable cells as last delivered (to detect a person's edit in the sheet)
  primary key (tab, row_key)
);
comment on table sheet_mirror_rows is 'NEW · fingerprint of each row last delivered to Google Sheets';

create table sheet_mirror_lease (
  id      integer primary key check (id = 1),
  holder  text,
  until   timestamptz
);
comment on table sheet_mirror_lease is 'NEW · only one server instance runs the mirror at a time';
insert into sheet_mirror_lease (id) values (1);

alter table sheet_mirror_state enable row level security;
alter table sheet_mirror_rows  enable row level security;
alter table sheet_mirror_lease enable row level security;
revoke all on table sheet_mirror_state, sheet_mirror_rows, sheet_mirror_lease from anon, authenticated;

commit;
