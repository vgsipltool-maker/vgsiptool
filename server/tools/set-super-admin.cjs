'use strict';
/* Makes an existing, activated account a Super Admin.
     node tools/set-super-admin.cjs --email someone@company.com            only works while NO Super Admin exists
     node tools/set-super-admin.cjs --email someone@company.com --add       adds a second (or later) Super Admin
     node tools/set-super-admin.cjs --email someone@company.com --move     transfers ownership; the previous owner becomes an ordinary Admin
   Create the account first with tools/setup.cjs. Needs DATABASE_URL (server/.env).                                                      */
require('../src/load-env');
const { createEngine } = require('../src/engine');
const { designateSuperAdmin } = require('../src/admin');
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
if (!arg('--email')) { console.error('Usage: node tools/set-super-admin.cjs --email <address> [--add|--move]'); process.exit(1); }
const e = createEngine({ db: process.env.PGLITE === '1' ? { kind: 'pglite', schemaSql: require('../src/schema').schemaSql() } : { kind: 'pg', url: process.env.DATABASE_URL }, dataKey: process.env.DATA_KEY || '' });
try {
  const mode = process.argv.indexOf('--move') > 0 ? 'MOVE' : (process.argv.indexOf('--add') > 0 ? 'ADD' : '');
  const r = designateSuperAdmin(e, arg('--email'), mode);
  console.log('Super Admin is now: ' + r.email + (r.previous_owner ? '\nPrevious owner ' + r.previous_owner + ' is now an ordinary Admin.' : ''));
  const a = e.db.q('select message from audit_verify()', [])[0]; console.log('Audit trail:', a.message);
} catch (x) { console.error('Not done: ' + x.message); process.exitCode = 1; }
e.close().then(() => process.exit(process.exitCode || 0));
