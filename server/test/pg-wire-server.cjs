/* Test helper: the embedded PostgreSQL 16 (with the schema) served over TCP in ITS OWN PROCESS, standing in for Supabase.
   node pg-wire-server.cjs <port>   prints "ready" when it accepts connections. */
const fs = require('fs'), path = require('path');
const { PGlite } = require('@electric-sql/pglite'); const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
(async () => {
  const pg = new PGlite(); await pg.waitReady;
  await pg.exec('create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;');
  await pg.exec(require('../src/schema').schemaSql());
  const srv = new PGLiteSocketServer({ db: pg, port: Number(process.argv[2]), host: '127.0.0.1' }); await srv.start();
  console.log('ready');
  process.on('SIGTERM', async () => { await srv.stop(); process.exit(0); });
})();
