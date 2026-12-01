import { describe, expect, it, vi } from 'vitest';
import { ApiError, TOKEN_KEY, createClient } from './client.js';

const mem = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; };
const reply = (obj) => vi.fn(async () => ({ text: async () => (typeof obj === 'string' ? obj : JSON.stringify(obj)) }));

describe('api client', () => {
  it('POSTs the same JSON the original page sends, as text/plain (no CORS preflight)', async () => {
    const f = reply({ ok: true, data: { hi: 1 } }), c = createClient({ url: '/x', fetchImpl: f, storage: mem() });
    c.setToken('tok'); const r = await c.api('home.month', { month: '2026-11' });
    expect(r).toEqual({ hi: 1 });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('/x'); expect(init.method).toBe('POST'); expect(init.headers['Content-Type']).toMatch(/^text\/plain/);
    expect(JSON.parse(init.body)).toEqual({ token: 'tok', action: 'home.month', payload: { month: '2026-11' } });
  });
  it('keeps the token in session storage under the original key', () => { const s = mem(), c = createClient({ fetchImpl: reply({}), storage: s }); c.setToken('abc'); expect(s.getItem(TOKEN_KEY)).toBe('abc'); c.setToken(null); expect(s.getItem(TOKEN_KEY)).toBeNull(); });
  it('turns a server error into an ApiError with its code, message and details', async () => {
    const c = createClient({ fetchImpl: reply({ ok: false, error: { code: 'VALIDATION', message: 'Bad', details: [{ path: 'a', message: 'm' }] } }), storage: mem() });
    await expect(c.api('x')).rejects.toMatchObject({ code: 'VALIDATION', message: 'Bad', details: [{ path: 'a', message: 'm' }] });
    await expect(c.api('x')).rejects.toBeInstanceOf(ApiError);
  });
  it('UNAUTHENTICATED clears the token and tells the app the session ended (unless quiet)', async () => {
    const c = createClient({ fetchImpl: reply({ ok: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in' } }), storage: mem() }), ended = vi.fn();
    c.onSessionEnd(ended); c.setToken('t');
    await expect(c.api('meta.get')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(c.getToken()).toBeNull(); expect(ended).toHaveBeenCalledTimes(1);
    c.setToken('t2'); await expect(c.api('auth.logout', {}, { quiet: true })).rejects.toBeTruthy(); expect(ended).toHaveBeenCalledTimes(1);
  });
  it('a network failure or unreadable answer gets a plain message, not a stack trace', async () => {
    const down = createClient({ fetchImpl: vi.fn(async () => { throw new Error('boom'); }), storage: mem() });
    await expect(down.api('x')).rejects.toMatchObject({ code: 'NETWORK' });
    const junk = createClient({ fetchImpl: reply('<html>nope</html>'), storage: mem() });
    await expect(junk.api('x')).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });
  it('counts calls in flight', async () => {
    let release; const f = vi.fn(() => new Promise((res) => { release = () => res({ text: async () => '{"ok":true,"data":1}' }); })), c = createClient({ fetchImpl: f, storage: mem() });
    const p = c.api('x'); expect(c.inflight()).toBe(1); release(); await p; expect(c.inflight()).toBe(0);
  });
});
