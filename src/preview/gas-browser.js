/* PREVIEW ONLY. Stand-ins for the Google services, so the real backend files run inside the page with no Google account.
   Data is kept in this browser (localStorage) and nowhere else. Nothing here ships to the Google deployment. */
function pvSha256(bytes) {
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const primes = []; for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
  const frac = (x) => Math.floor((x - Math.floor(x)) * 4294967296) >>> 0;
  const K = primes.map((p) => frac(Math.cbrt(p)));
  const H = primes.slice(0, 8).map((p) => frac(Math.sqrt(p)));
  const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
  const dv = new DataView(m.buffer); dv.setUint32(n - 8, Math.floor(l / 0x20000000)); dv.setUint32(n - 4, (l << 3) >>> 0);
  const w = new Uint32Array(64);
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32), o = new DataView(out.buffer); H.forEach((v, i) => o.setUint32(i * 4, v));
  return out;
}
function pvHmac(key, msg) {
  let k = Uint8Array.from(key); if (k.length > 64) k = pvSha256(k);
  const ip = new Uint8Array(64 + msg.length), op = new Uint8Array(96);
  for (let i = 0; i < 64; i++) { const kb = i < k.length ? k[i] : 0; ip[i] = kb ^ 0x36; op[i] = kb ^ 0x5c; }
  ip.set(msg, 64); op.set(pvSha256(ip), 64);
  return pvSha256(op);
}

function pvCreateGoogle(snapshot) {
  const state = { dirty: false, lockHeld: false, props: {}, cache: new Map(), files: {}, nFiles: 0 };
  const touch = () => { state.dirty = true; };
  class Range {
    constructor(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
    getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh.cell(this.r + i, this.c + j)); out.push(row); } return out; }
    getValue() { return this.sh.cell(this.r, this.c); }
    setValues(v) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.set(this.r + i, this.c + j, v[i][j]); touch(); return this; }
    setNumberFormats() { return this; } setNumberFormat() { return this; } setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; }
  }
  class Sheet {
    constructor(name, grid) { this.name = name; this.grid = grid || []; }
    cell(r, c) { const row = this.grid[r - 1]; const v = row ? row[c - 1] : undefined; return v === undefined ? '' : v; }
    set(r, c, v) { while (this.grid.length < r) this.grid.push([]); const row = this.grid[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v; }
    getLastRow() { for (let i = this.grid.length; i > 0; i--) if (this.grid[i - 1].some((x) => x !== '' && x !== undefined)) return i; return 0; }
    getLastColumn() { let m = 0; this.grid.forEach((r) => r.forEach((x, i) => { if (x !== '' && x !== undefined && i + 1 > m) m = i + 1; })); return m; }
    getMaxRows() { return 1000; }
    getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
    deleteRows(start, count) { this.grid.splice(start - 1, count); touch(); }
    setFrozenRows() {} setColumnWidths() {} hideColumns() {}
    protect() { return { setDescription() { return this; }, setWarningOnly() { return this; } }; }
  }
  class Spreadsheet {
    constructor() { this.sheets = [new Sheet('Sheet1')]; }
    getId() { return 'PREVIEW'; } getName() { return 'VGSIPL ERP Data (preview, in this browser)'; } getUrl() { return ''; }
    getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
    insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); touch(); return s; }
    getSheets() { return this.sheets; }
    deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); touch(); }
  }
  const ss = new Spreadsheet();
  if (snapshot) {
    ss.sheets = (snapshot.sheets || []).map((s) => new Sheet(s.name, s.grid));
    state.props = snapshot.props || {}; state.files = snapshot.files || {}; state.nFiles = Object.keys(state.files).length;
    (snapshot.cache || []).forEach((e) => state.cache.set(e[0], e[1]));
  }

  const enc = new TextEncoder();
  const bytes = (x) => Array.isArray(x) ? Uint8Array.from(x.map((b) => b & 255)) : enc.encode(String(x));
  const signed = (u) => Array.from(u).map((x) => x > 127 ? x - 256 : x);
  const pad = (n) => String(n).padStart(2, '0');
  const b64enc = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
  const b64dec = (s) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = crypto.getRandomValues(new Uint8Array(1))[0] & 15; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

  const globals = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss, getUi: () => ({ alert: (m) => console.log(m), createMenu: () => ({ addItem() { return this; }, addSeparator() { return this; }, addToUi() {} }) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => state.props[k] || null, setProperty: (k, v) => { state.props[k] = v; touch(); } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => { const e = state.cache.get(k); if (!e) return null; if (e.exp && e.exp < Date.now()) { state.cache.delete(k); return null; } return e.v; },
      put: (k, v, ttl) => { state.cache.set(k, { v: String(v), exp: Date.now() + (ttl || 600) * 1000 }); touch(); },
      remove: (k) => { state.cache.delete(k); touch(); } }) },
    LockService: { getScriptLock: () => ({
      tryLock: () => { if (state.lockHeld) throw new Error('DOUBLE LOCK'); state.lockHeld = true; return true; },
      releaseLock: () => { state.lockHeld = false; } }) },
    Utilities: {
      getUuid: uuid,
      formatDate: (d, tz, f) => {
        const t = new Date(d.getTime() + 330 * 60000), y = t.getUTCFullYear(), mo = pad(t.getUTCMonth() + 1), da = pad(t.getUTCDate());
        return f === 'yyyy-MM-dd' ? y + '-' + mo + '-' + da : y + '-' + mo + '-' + da + 'T' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()) + ':' + pad(t.getUTCSeconds()) + '+05:30';
      },
      newBlob: (data, mime, name) => ({ data: signed(bytes(data)), mime: mime, name: name, getBytes() { return this.data; } }),
      base64Decode: (s) => signed(b64dec(s)),
      base64Encode: (x) => b64enc(bytes(x)),
      computeHmacSha256Signature: (v, k) => signed(pvHmac(bytes(k), bytes(v)))
    },
    ScriptApp: { getService: () => ({ getUrl: () => '' }) },
    MailApp: { sendEmail: (o) => { (window.__PREVIEW_MAILS = window.__PREVIEW_MAILS || []).push(o); } },
    HtmlService: { createHtmlOutputFromFile: () => ({ getContent: () => '' }), createHtmlOutput: (h) => ({ html: h, setTitle() { return this; }, addMetaTag() { return this; } }) },
    DriveApp: {
      createFolder: (name) => ({ getId: () => 'FOLDER1', getName: () => name }),
      getFolderById: (id) => ({ createFile: (blob) => { const fid = 'F' + (++state.nFiles); state.files[fid] = { name: blob.name, mime: blob.mime, b64: b64enc(bytes(blob.data)), folder: id }; touch(); return { getId: () => fid }; } }),
      getFileById: (id) => { const f = state.files[id]; if (!f) throw new Error('No such file'); return { getName: () => f.name, getMimeType: () => f.mime, getBlob: () => ({ getBytes: () => signed(b64dec(f.b64)) }) }; },
      searchFiles: () => ({ hasNext: () => false })
    }
  };
  const snap = (withFiles) => ({ sheets: ss.sheets.map((s) => ({ name: s.name, grid: s.grid })), props: state.props,
    cache: Array.from(state.cache.entries()).filter((e) => !e[1].exp || e[1].exp > Date.now()), files: withFiles ? state.files : {} });
  return { state, globals, snapshot: snap };
}
