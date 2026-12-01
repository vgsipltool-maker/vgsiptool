'use strict';
/**
 * Minimal QR Code encoder (ISO/IEC 18004): byte mode, error correction level M, versions 1-20 (up to 666 bytes).
 * Written for this project because no package registry is reachable from the build environment.
 * Verified by decoding its output with OpenCV's QR decoder (tests/qr-verify.py).
 *   QR.encode(text)  -> { size, version, mask, dark(x, y) }
 *   QR.svg(text, { scale, margin, fg, bg }) -> '<svg ...>'
 */
const QR = (function () {
  /* ---- GF(256) and Reed-Solomon ---- */
  const EXP = new Array(512), LOG = new Array(256);
  (function () { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
  const mul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;
  function rsGen(n) {
    let p = [1];
    for (let i = 0; i < n; i++) { const q = new Array(p.length + 1).fill(0); for (let j = 0; j < p.length; j++) { q[j] ^= p[j]; q[j + 1] ^= mul(p[j], EXP[i]); } p = q; }
    return p;
  }
  function rsRem(data, n) {
    const g = rsGen(n), r = new Array(n).fill(0);
    data.forEach((d) => { const f = d ^ r[0]; r.shift(); r.push(0); for (let i = 0; i < n; i++) r[i] ^= mul(g[i + 1], f); });
    return r;
  }

  /* ---- version tables, error correction level M: [ec codewords per block, blocks in group 1, data cw in group-1 block, blocks in group 2, data cw in group-2 block] ---- */
  const BLOCKS = [null,
    [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0], [16, 4, 27, 0, 0], [18, 4, 31, 0, 0],
    [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44], [30, 1, 50, 4, 51], [22, 6, 36, 2, 37], [22, 8, 37, 1, 38], [24, 4, 40, 5, 41],
    [24, 5, 41, 5, 42], [28, 7, 45, 3, 46], [28, 10, 46, 1, 47], [26, 9, 43, 4, 44], [26, 3, 44, 11, 45], [26, 3, 41, 13, 42]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62],
    [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]];
  const dataCap = (v) => { const b = BLOCKS[v]; return b[1] * b[2] + b[3] * b[4]; };
  const bit = (x, i) => ((x >>> i) & 1) === 1;

  function utf8(str) {
    const s = unescape(encodeURIComponent(String(str))), out = [];
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function codewords(bytes, v) {
    const cap = dataCap(v) * 8, bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); put(bytes.length, v <= 9 ? 8 : 16); bytes.forEach((b) => put(b, 8));
    put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
    const out = []; for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; out.push(b); }
    for (let pad = 0xEC; out.length < dataCap(v); pad ^= 0xEC ^ 0x11) out.push(pad);
    return out;
  }
  function interleave(data, v) {
    const b = BLOCKS[v], ecn = b[0], blocks = [];
    let k = 0;
    for (let i = 0; i < b[1]; i++) { blocks.push(data.slice(k, k + b[2])); k += b[2]; }
    for (let i = 0; i < b[3]; i++) { blocks.push(data.slice(k, k + b[4])); k += b[4]; }
    const ecs = blocks.map((d) => rsRem(d, ecn)), out = [], maxd = Math.max(b[2], b[4]);
    for (let i = 0; i < maxd; i++) blocks.forEach((d) => { if (i < d.length) out.push(d[i]); });
    for (let i = 0; i < ecn; i++) ecs.forEach((e) => out.push(e[i]));
    return out;
  }

  function build(v, cw) {
    const size = 17 + 4 * v, m = [], fn = [];
    for (let y = 0; y < size; y++) { m.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    const set = (x, y, dark) => { m[y][x] = dark; fn[y][x] = true; };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }                 // timing
    const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= size || y >= size) continue; const d = Math.max(Math.abs(dx), Math.abs(dy)); set(x, y, d !== 2 && d !== 4); } };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    const al = ALIGN[v];
    al.forEach((cy, i) => al.forEach((cx, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    function formatBits(mask) {
      const data = mask; let rem = data;                                                                 // level M = 00
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const bits = ((data << 10) | rem) ^ 0x5412;
      for (let i = 0; i <= 5; i++) set(8, i, bit(bits, i));
      set(8, 7, bit(bits, 6)); set(8, 8, bit(bits, 7)); set(7, 8, bit(bits, 8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(bits, i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(bits, i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(bits, i));
      set(8, size - 8, true);
    }
    formatBits(0);                                                                                       // reserve the area
    if (v >= 7) {
      let rem = v; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      const bits = (v << 12) | rem;
      for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, bit(bits, i)); set(b, a, bit(bits, i)); }
    }
    // zig-zag data placement
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
        if (!fn[y][x] && i < cw.length * 8) { m[y][x] = bit(cw[i >>> 3], 7 - (i & 7)); i++; }
      }
    }
    return { size, m, fn, formatBits };
  }
  const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
    (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];

  function penalty(m, size) {
    let p = 0;
    const lines = [];
    for (let y = 0; y < size; y++) { lines.push(m[y]); const c = []; for (let x = 0; x < size; x++) c.push(m[x][y]); lines.push(c); }
    const A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    lines.forEach((l) => {
      let run = 1;
      for (let i = 1; i <= size; i++) { if (i < size && l[i] === l[i - 1]) run++; else { if (run >= 5) p += 3 + (run - 5); run = 1; } }
      for (let i = 0; i + 11 <= size; i++) {
        let a = true, b = true;
        for (let k = 0; k < 11; k++) { const v = l[i + k] ? 1 : 0; if (v !== A[k]) a = false; if (v !== B[k]) b = false; }
        if (a) p += 40; if (b) p += 40;
      }
    });
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) { const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3; }
    let dark = 0; m.forEach((r) => r.forEach((c) => { if (c) dark++; }));
    const total = size * size; p += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return p;
  }

  function encode(text, force) {
    const bytes = utf8(text);
    let v = 1; while (v <= 20 && 4 + (v <= 9 ? 8 : 16) + bytes.length * 8 > dataCap(v) * 8) v++;
    if (v > 20) throw new Error('Text is too long for the QR code (max 666 bytes).');
    const cw = interleave(codewords(bytes, v), v);
    let best = null;
    for (let mask = 0; mask < 8; mask++) {
      if (force !== undefined && mask !== force) continue;
      const q = build(v, cw), f = MASKS[mask];
      for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (!q.fn[y][x] && f(x, y)) q.m[y][x] = !q.m[y][x];
      q.formatBits(mask);
      const pen = penalty(q.m, q.size);
      if (!best || pen < best.pen) best = { pen: pen, q: q, mask: mask };
    }
    const q = best.q;
    return { size: q.size, version: v, mask: best.mask, dark: (x, y) => x >= 0 && y >= 0 && x < q.size && y < q.size && q.m[y][x] };
  }
  function svg(text, o) {
    o = o || {}; const q = encode(text), mg = o.margin == null ? 4 : o.margin, n = q.size + mg * 2; let d = '';
    for (let y = 0; y < q.size; y++) { let x = 0; while (x < q.size) { if (q.dark(x, y)) { let e = x; while (e < q.size && q.dark(e, y)) e++; d += 'M' + (x + mg) + ' ' + (y + mg) + 'h' + (e - x) + 'v1h-' + (e - x) + 'z'; x = e; } else x++; } }
    const px = o.scale ? ' width="' + n * o.scale + '" height="' + n * o.scale + '"' : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + ' ' + n + '"' + px + ' shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="' + n + '" height="' + n + '" fill="' + (o.bg || '#fff') + '"/><path d="' + d + '" fill="' + (o.fg || '#000') + '"/></svg>';
  }
  return { encode: encode, svg: svg };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = QR;
