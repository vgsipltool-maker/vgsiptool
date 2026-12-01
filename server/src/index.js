'use strict';
/* VGS FLOW API server. One endpoint, same contract the Apps Script web app had:
     POST /api   body = JSON { token, action, payload }  ->  JSON { ok, data | error }
   plus GET /health. Every rule, permission, total and id is enforced by the business rules (backend/*.gs, unchanged); this file only moves bytes.
   Configuration (environment):
     DATABASE_URL   Supabase / Postgres connection string (required)        DATA_KEY     secret for sealing bank account numbers (required, keep it safe)
     PORT           default 8787                                             CORS_ORIGIN  comma-separated allowed web app origins (default: any; set it in production)
     APP_URL        public address of the web app (used in invitation emails) SMTP_URL / MAIL_FROM   outgoing email (invitations)
     STATIC_DIR     optional: serve the new React web app (web/dist) at /. Without it, / serves the full original interface. The original interface is always at /classic                                                                     */
require('./load-env');   // optional local server/.env
const http = require('http'), fs = require('fs'), path = require('path');
const { createEngine } = require('./engine');
const sheetSync = require('./sheet-sync');
const { SheetMirror } = require('./sheet-mirror');

const MAX_BODY = 9 * 1024 * 1024;   // attachments are base64 (5 MB file ~ 6.7 MB)

function loadConfig(env) {
  env = env || process.env;
  const cfg = { port: Number(env.PORT) || 8787, databaseUrl: env.DATABASE_URL || '', dataKey: env.DATA_KEY || '', appUrl: env.APP_URL || '', smtpUrl: env.SMTP_URL || '', mailFrom: env.MAIL_FROM || '',
    syncSecret: env.SYNC_SECRET || '', mirrorUrl: env.MIRROR_URL || '', mirrorSecret: env.MIRROR_SECRET || '', mirrorInterval: Number(env.MIRROR_INTERVAL_SECONDS) || 20, mirrorBatch: Number(env.MIRROR_BATCH_ROWS) || 300, mirrorResync: env.MIRROR_RESYNC_HOURS === undefined || env.MIRROR_RESYNC_HOURS === '' ? 6 : Number(env.MIRROR_RESYNC_HOURS),
    mirrorExclude: String(env.MIRROR_EXCLUDE || '').split(',').map((x) => x.trim()).filter(Boolean), mirrorSheets: (() => { try { return env.MIRROR_SHEETS ? JSON.parse(env.MIRROR_SHEETS) : {}; } catch (e) { return {}; } })(), origins: String(env.CORS_ORIGIN || '*').split(',').map((s) => s.trim()).filter(Boolean), staticDir: env.STATIC_DIR || '', pglite: env.PGLITE === '1' };
  /* Network access (the Super Admin's allow-list) needs the browser's real address. Behind a hosting proxy the socket only shows the proxy, so the proxy's
     X-Forwarded-For is used: trustProxyHops = how many proxies in front append to it (the real address is that many entries from the RIGHT, the part a
     client cannot forge). Railway and Fly have one. With none (a direct connection, local use) the header is ignored completely. */
  const onHost = !!(env.RAILWAY_PROJECT_ID || env.RAILWAY_ENVIRONMENT_NAME || env.FLY_APP_NAME);
  cfg.trustProxyHops = env.TRUSTED_PROXY_HOPS !== undefined && env.TRUSTED_PROXY_HOPS !== '' ? Math.max(0, Math.min(5, Number(env.TRUSTED_PROXY_HOPS) || 0)) : (onHost ? 1 : 0);
  return cfg;
}

/** The browser's address as this server can know it (see trustProxyHops). Returns '' when it cannot be determined (a request from an unknown address is then refused by the network rule). */
function clientIp(cfg, req) {
  const sock = String((req.socket && req.socket.remoteAddress) || '');
  if (!cfg.trustProxyHops) return sock;
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (xff.length < cfg.trustProxyHops) return '';          // the proxy did not add its entry: do not guess
  return xff[xff.length - cfg.trustProxyHops];
}

function corsHeaders(cfg, req) {
  const origin = req.headers.origin, h = { 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
  if (cfg.origins.indexOf('*') >= 0) h['Access-Control-Allow-Origin'] = '*';
  else if (origin && cfg.origins.indexOf(origin) >= 0) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
function serveStatic(cfg, req, res) {
  const dir = path.resolve(cfg.staticDir); let p = path.resolve(dir, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (p.indexOf(dir) !== 0) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dir, 'index.html');   // single page app: any unknown path serves the app
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream', 'Cache-Control': /assets\//.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache' });
  fs.createReadStream(p).pipe(res);
}

/** The original full interface (backend/Index.html, built from src/): every screen of every module, unchanged. It talks to this server through the same /api
    call the tests use (window.__DEV_API). Same boot data as doGet() in Code.gs: a scanned QR code (?order=ID) and an invitation link (?activate=CODE&e=EMAIL). */
function classicPage(cfg, url) {
  const file = path.join(__dirname, '..', '..', 'backend', 'Index.html');
  if (!fs.existsSync(file)) return null;
  const q = (n) => url.searchParams.get(n) || '', order = q('order'), act = q('activate');
  const boot = { base: cfg.appUrl || '', order: /^VGS-SO-\d{4}-\d{4,}$/.test(order) ? order : '', activate: /^[A-Za-z0-9]{8,40}$/.test(act) ? act : '', activate_email: q('e').slice(0, 200) };
  return fs.readFileSync(file, 'utf8').replace('/*__BOOT__*/', () => 'window.__DEV_API=true;window.__BOOT=' + JSON.stringify(boot).replace(/</g, '\\u003c') + ';');
}

function createServer(engine, cfg) {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), cors = corsHeaders(cfg, req);
    const send = (code, obj) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors)); res.end(JSON.stringify(obj)); };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method === 'GET' && url.pathname === '/health') {
      try { engine.db.q('select 1', []); return send(200, { ok: true }); } catch (e) { return send(503, { ok: false, error: 'database unreachable' }); }
    }
    /* Google Sheets sync (server-to-server from the Apps Script agent; signed with SYNC_SECRET, never called by a browser) */
    if (url.pathname === '/sync/sheets' || url.pathname === '/sync/status') {
      if (!cfg.syncSecret) return send(404, { ok: false, error: { code: 'NOT_FOUND', message: 'Not found.' } });
      const isPost = req.method === 'POST' && url.pathname === '/sync/sheets', isGet = req.method === 'GET' && url.pathname === '/sync/status';
      if (!isPost && !isGet) return send(405, { ok: false, error: { code: 'METHOD', message: 'Method not allowed.' } });
      const chunks = []; let size = 0, dead = false;
      req.on('data', (c) => { size += c.length; if (size > sheetSync.LIMITS.bodyBytes) { dead = true; send(413, { ok: false, error: { code: 'TOO_LARGE', message: 'The request is too large.' } }); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (dead) return;
        const body = Buffer.concat(chunks).toString('utf8');
        try {
          sheetSync.verify(cfg.syncSecret, req.headers['x-sync-timestamp'], req.headers['x-sync-signature'], isGet ? '' : body);
          if (isGet) return send(200, { ok: true, runs: sheetSync.status(engine, url.searchParams.get('limit')), mirror: engine.mirror ? engine.mirror.status() : null });
          let snap; try { snap = JSON.parse(body); } catch (e) { return send(400, { ok: false, error: { code: 'BAD_REQUEST', message: 'The request was not valid JSON.' } }); }
          const t0 = Date.now(), out = sheetSync.processSnapshot(engine, snap), S = out.summary;
          console.log(new Date().toISOString(), 'sheet-sync', snap.tab, out.mode, 'rows ' + S.received, 'created ' + S.created, 'updated ' + S.updated, 'rejected ' + S.rejected, (Date.now() - t0) + 'ms');
          return send(200, out);
        } catch (e) {
          if (e && e.status) return send(e.status, { ok: false, error: { code: 'SYNC', message: e.message } });
          console.error(e && e.stack || e); return send(500, { ok: false, error: { code: 'INTERNAL', message: 'Unexpected server error.' } });
        }
      });
      return;
    }
    if (req.method === 'POST' && (url.pathname === '/api' || url.pathname === '/')) {
      const chunks = []; let size = 0, dead = false;
      req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { dead = true; send(413, { ok: false, error: { code: 'TOO_LARGE', message: 'The request is too large.' } }); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (dead) return;
        let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return send(400, { ok: false, error: { code: 'BAD_REQUEST', message: 'The request was not valid JSON.' } }); }
        if (body && typeof body === 'object') body.net = { ip: clientIp(cfg, req) };   // always set by the server; anything the browser sent as "net" is discarded
        const t0 = Date.now(), out = engine.handle(body);
        console.log(new Date().toISOString(), String(body && body.action), out.ok ? 'ok' : (out.error && out.error.code), (Date.now() - t0) + 'ms');   // never log payloads: they hold passwords and tokens
        send(200, out);
      });
      return;
    }
    if (req.method === 'GET' && (url.pathname === '/classic' || url.pathname === '/classic/' || (!cfg.staticDir && url.pathname === '/'))) {
      const html = classicPage(cfg, url);
      if (!html) return send(500, { ok: false, error: { code: 'NO_PAGE', message: 'backend/Index.html is missing. Run: node build.js' } });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' }); return res.end(html);
    }
    if (cfg.staticDir && req.method === 'GET') return serveStatic(cfg, req, res);
    send(404, { ok: false, error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });
}

function start(env) {
  const cfg = loadConfig(env);
  if (!cfg.databaseUrl && !cfg.pglite) { console.error('DATABASE_URL is not set. Put your Supabase connection string in it (see server/README.md).'); process.exit(1); }
  if (!cfg.dataKey) console.warn('WARNING: DATA_KEY is not set. Bank account numbers cannot be saved or read until it is.');
  if (cfg.origins.indexOf('*') >= 0) console.warn('NOTE: CORS_ORIGIN is not set, so any web page may call this API. Set CORS_ORIGIN to your web app address in production.');
  const dbCfg = cfg.pglite ? { kind: 'pglite', schemaSql: require('./schema').schemaSql() } : { kind: 'pg', url: cfg.databaseUrl };
  dbCfg.mail = { smtpUrl: cfg.smtpUrl, from: cfg.mailFrom };
  const engine = createEngine({ db: dbCfg, dataKey: cfg.dataKey, appUrl: cfg.appUrl });
  if (cfg.pglite && !engine.ctx().repo.users.all().length) {   // local trial only: an empty throw-away database gets a demo administrator
    engine.VGS.bootstrapAdmin(engine.ctx(), 'Demo Admin', 'admin@vgs.test', 'Adm1nPass!');
    console.log('Demo administrator: admin@vgs.test / Adm1nPass!  (you are asked to change the password at first sign-in; data disappears when the server stops)');
  }
  const server = createServer(engine, cfg);
  if (cfg.mirrorUrl || cfg.mirrorSecret) {
    if (!(cfg.mirrorUrl && cfg.mirrorSecret)) console.warn('NOTE: the Google Sheets mirror needs BOTH MIRROR_URL and MIRROR_SECRET; it is off.');
    else {
      try { engine.mirror = new SheetMirror(engine, { url: cfg.mirrorUrl, secret: cfg.mirrorSecret, intervalMs: cfg.mirrorInterval * 1000, batchRows: cfg.mirrorBatch, resyncHours: cfg.mirrorResync, exclude: cfg.mirrorExclude, sheets: cfg.mirrorSheets, log: (m) => console.warn(m) }); engine.mirror.start(); console.log('Google Sheets mirror ON: ' + engine.mirror.tabs.length + ' tabs, checked every ' + cfg.mirrorInterval + 's'); }
      catch (e) { console.error('Google Sheets mirror NOT started: ' + e.message); }
    }
  }
  server.listen(cfg.port, () => console.log('VGS FLOW API listening on http://localhost:' + cfg.port + '  (database: ' + (cfg.pglite ? 'embedded, in memory' : 'Postgres') + ')'));
  const stop = () => { if (engine.mirror) engine.mirror.stop(); server.close(); engine.close().then(() => process.exit(0)); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  return { engine, server, cfg };
}

if (require.main === module) start();
module.exports = { start, createServer, loadConfig, clientIp };
