// Emits QR matrices for strings of many lengths; tests/qr-verify.py decodes them with OpenCV and compares.
const QR = require('../src/vendor/qr.js');
const out = [];
const base = 'https://script.google.com/macros/s/AKfycbxQ9zT3v0kLmN8pRsT2uVwXyZ1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/exec?order=VGS-SO-2026-';
const lens = [1, 5, 14, 15, 26, 27, 42, 43, 62, 63, 84, 85, 106, 107, 122, 123, 152, 153, 180, 181, 213, 214, 251, 300, 350, 400, 500, 600, 650, 666];
lens.forEach((n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(33 + ((i * 7 + n) % 90)); out.push(s); });
for (let i = 1; i <= 40; i++) out.push(base + String(i * 37).padStart(4, '0'));
out.push('VGS-SO-2026-0001', 'Cooler ₹ 12,34,567 — résumé');
const res = out.map((s) => { const q = QR.encode(s); const rows = []; for (let y = 0; y < q.size; y++) { let r = ''; for (let x = 0; x < q.size; x++) r += q.dark(x, y) ? '1' : '0'; rows.push(r); } return { text: s, version: q.version, mask: q.mask, rows }; });
require('fs').writeFileSync(process.argv[2], JSON.stringify(res));
console.log(res.length, 'codes; versions', [...new Set(res.map((r) => r.version))].sort((a, b) => a - b).join(','));
