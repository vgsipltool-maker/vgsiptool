/* Local test harness ONLY: serves the built Index.html through the real doGet() and routes /api to the real apiCall(),
   running the real backend files against the in-memory mock of Google Sheets. Nothing here ships to Google. */
const http = require('http'), fs = require('fs'), path = require('path');
const { boot } = require('./helpers');

function start(port, opts) {
  opts = opts || {};
  const t = boot(opts.planning === false ? { planning: false } : {});
  t.env.state.html.Index = fs.readFileSync(path.join(__dirname, '..', 'backend', 'Index.html'), 'utf8');
  t.env.state.webAppUrl = opts.baseUrl || ('http://127.0.0.1:' + port + '/exec');
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname === '/api') {
      let b = ''; req.on('data', (c) => { b += c; });
      req.on('end', () => { const out = t.sandbox.apiCall(b); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(out); });
    } else if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/exec')) {
      const q = {}; u.searchParams.forEach((v, k) => { q[k] = v; });
      const page = t.sandbox.doGet({ parameter: q }).html.replace('</head>', '<script>window.__DEV_API=true;</script></head>');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page);
    } else { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, t, url: 'http://127.0.0.1:' + port })));
}
module.exports = { start };
if (require.main === module) start(Number(process.env.PORT) || 8123).then((s) => console.log('harness on', s.url, '(admin@vgs.test / Adm1nPass!)'));
