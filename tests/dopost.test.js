/* doPost (backend/Code.gs): the entry point used by the separate React web app (web/). node --test tests/dopost.test.js
   It must hand the request body to the SAME apiCall()/VGS.handle() as google.script.run, so permissions and sessions are enforced identically.
   Mock only: ContentService is stubbed here; real Google behaviour (redirects, CORS headers) is for the live check. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');

function withContentService(t) {
  t.sandbox.ContentService = { MimeType: { JSON: 'JSON' }, createTextOutput: (s) => ({ text: s, mime: null, setMimeType(m) { this.mime = m; return this; } }) };
  return (body) => t.sandbox.doPost({ postData: { contents: body } });
}

test('D1 doPost answers exactly what apiCall answers, as JSON text', () => {
  const t = boot(), post = withContentService(t);
  const body = JSON.stringify({ action: 'auth.login', payload: { email: 'admin@vgs.test', password: 'Adm1nPass!' } });
  const out = post(body);
  assert.equal(out.mime, 'JSON');
  const r = JSON.parse(out.text); assert.equal(r.ok, true); assert.ok(r.data.token, 'login returns a session token');
});

test('D2 the session token in the body is enforced: no token, no data; a real token works', () => {
  const t = boot(), post = withContentService(t);
  const bad = JSON.parse(post(JSON.stringify({ action: 'meta.get', payload: {} })).text);
  assert.equal(bad.ok, false); assert.equal(bad.error.code, 'UNAUTHENTICATED');
  const good = JSON.parse(post(JSON.stringify({ token: t.adminTok, action: 'meta.get', payload: {} })).text);
  assert.equal(good.ok, true); assert.ok(Array.isArray(good.data.can));
});

test('D3 permissions are the same as through apiCall: a Viewer cannot create an order', () => {
  const t = boot(), post = withContentService(t), view = t.mkUser('View Only', 'view@vgs.test', 'Viewer');
  const r = JSON.parse(post(JSON.stringify({ token: view, action: 'orders.create', payload: {} })).text);
  assert.equal(r.ok, false); assert.notEqual(r.error.code, 'INTERNAL');
});

test('D4 empty, missing or garbage bodies never throw: they return a JSON error', () => {
  const t = boot(), post = withContentService(t);
  [undefined, '', 'not json', '{"action":"nope.nothing"}'].forEach((b) => {
    const out = b === undefined ? t.sandbox.doPost({}) : post(b);
    const r = JSON.parse(out.text); assert.equal(r.ok, false, String(b));
  });
});
