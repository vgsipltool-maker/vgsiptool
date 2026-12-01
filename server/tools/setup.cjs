'use strict';
/* One-time set-up of a new database (replaces "1. Set up" and "2. Create or reset an administrator" from the old spreadsheet menu).
     DATABASE_URL=postgres://... node tools/setup.cjs                       applies the schema if it is not there yet, checks the database
     DATABASE_URL=... DATA_KEY=... node tools/setup.cjs --admin-name "Siddhant" --admin-email me@company.com --admin-password 'Str0ngPass1'
                                                                            ...and also creates the administrator (the first one is the Super Admin)
   Safe to re-run: the schema is applied only when the tables are missing; an existing administrator with the same email only has the password reset. */
require('../src/load-env');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { createEngine } = require('../src/engine');

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const url = process.env.DATABASE_URL;
if (!url && process.env.PGLITE !== '1') { console.error('Set DATABASE_URL to your Supabase connection string (Project Settings > Database > Connection string).'); process.exit(1); }

const schema = require('../src/schema');
const sql = schema.schemaSql();

(async () => {
  const { SyncDb } = require('../src/db-sync');
  const db = new SyncDb(process.env.PGLITE === '1' ? { kind: 'pglite', schemaSql: sql } : { kind: 'pg', url });
  /* Migrations are applied in name order and recorded in schema_migrations, so re-running only applies what is new. A database that already had the first
     migration before this table existed is recognised (its customers table is there) and that migration is recorded without being run again. */
  if (process.env.PGLITE === '1') console.log('Schema ready (embedded database).');
  else {
    const had = db.q("select count(*)::int n from information_schema.tables where table_schema = 'public' and table_name = 'customers'", [])[0].n > 0;
    db.call('exec', ['create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now()); alter table schema_migrations enable row level security; revoke all on table schema_migrations from anon, authenticated;']);
    const done = new Set(db.q('select version from schema_migrations', []).map((r) => r.version));
    schema.files().forEach((f, i) => {
      if (done.has(f)) return;
      if (i === 0 && had) { console.log('Already applied earlier (recorded): ' + f); }
      else { console.log('Applying ' + f + ' (' + schema.read(f).split('\n').length + ' lines)...'); db.call('exec', [schema.read(f)]); console.log('Applied ' + f); }
      db.q('insert into schema_migrations (version) values ($1)', [f]);
    });
    if (schema.files().every((f) => done.has(f))) console.log('Schema is up to date: nothing to apply.');
  }
  const n = db.q("select count(*)::int n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'", [])[0].n;
  console.log('Tables in the database:', n);

  let dataKey = process.env.DATA_KEY || '';
  if (!dataKey) {
    dataKey = crypto.randomBytes(32).toString('hex');
    console.log('\nDATA_KEY is not set. A new one was generated for this run:\n  ' + dataKey + '\nStore it as the DATA_KEY environment variable of the server (password manager).\nWithout it saved bank account numbers cannot be read again. If you migrate data from the old Google Sheets app, use the OLD DATA_KEY instead\n(Apps Script: Project Settings > Script properties > DATA_KEY).\n');
  }
  const engine = createEngine({ db, dataKey });
  const name = arg('--admin-name'), email = arg('--admin-email'), pw = arg('--admin-password');
  if (name || email || pw) {
    if (!(name && email && pw)) { console.error('To create the administrator pass all three: --admin-name, --admin-email, --admin-password'); process.exit(1); }
    const u = engine.VGS.bootstrapAdmin(engine.ctx(), name, email, pw);
    console.log('Administrator ready:', u.email, u.is_super ? '(Super Admin)' : '', '- the person must change the password at first sign-in.');
  } else {
    const admins = engine.ctx().repo.users.all().filter((u) => u.role === 'Admin' && u.status === 'Active').length;
    console.log(admins ? 'Active administrators: ' + admins : 'No administrator yet. Re-run with --admin-name, --admin-email and --admin-password.');
  }
  const a = db.q('select * from audit_verify()', [])[0]; console.log('Audit trail:', a.message);
  await engine.close();
})().catch((e) => { console.error('Set-up failed:', e.message); process.exit(1); });
