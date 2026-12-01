'use strict';
/* Minimal, dependency-free .xlsx reader (zip + SpreadsheetML), enough for Google Sheets exports and for the files the app itself writes.
   readXlsx(buffer) -> { sheetName: [[cell, ...], ...] }  rows are arrays; blank cells are ''; numbers stay numbers, booleans become 'TRUE'/'FALSE'. */
const zlib = require('zlib');

function unzip(buf) {
  let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not an .xlsx file (zip directory not found).');
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const files = {};
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Damaged zip directory.');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen); p += 46 + nlen + elen + clen;
    const lh = off, data = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28), raw = buf.subarray(data, data + csize);
    files[name] = () => (method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : (() => { throw new Error('Unsupported zip method ' + method); })()).toString('utf8');
  }
  return files;
}
const ent = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e]));
const colIdx = (ref) => { let n = 0; for (const ch of /^[A-Z]+/.exec(ref)[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const textOf = (xml) => { let out = '', m; const re = /<t[^>]*>([\s\S]*?)<\/t>|<t\/>/g; while ((m = re.exec(xml))) out += m[1] ? ent(m[1]) : ''; return out; };

function readXlsx(buf) {
  const z = unzip(buf), get = (n) => (z[n] ? z[n]() : '');
  const shared = []; const ss = get('xl/sharedStrings.xml'); { const re = /<si>([\s\S]*?)<\/si>|<si\/>/g; let m; while ((m = re.exec(ss))) shared.push(m[1] ? textOf(m[1]) : ''); }
  const rels = {}; { const re = /<Relationship\b[^>]*>/g, x = get('xl/_rels/workbook.xml.rels'); let m; while ((m = re.exec(x))) { const id = /Id="([^"]+)"/.exec(m[0]), t = /Target="([^"]+)"/.exec(m[0]); if (id && t) rels[id[1]] = t[1].replace(/^\//, '').replace(/^(?!xl\/)/, 'xl/'); } }
  const out = {}; const re = /<sheet\b[^>]*>/g; let m; const wb = get('xl/workbook.xml');
  while ((m = re.exec(wb))) {
    const name = ent(/name="([^"]*)"/.exec(m[0])[1]), rid = /r:id="([^"]+)"/.exec(m[0]), file = rid && rels[rid[1]]; if (!file || !z[file]) continue;
    const xml = z[file](), rows = []; const rre = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g; let r;
    while ((r = rre.exec(xml))) {
      const cells = []; const cre = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let c;
      while ((c = cre.exec(r[1] || ''))) {
        const attrs = c[1], body = c[2] || '', ref = /r="([A-Z]+\d+)"/.exec(attrs), t = (/t="(\w+)"/.exec(attrs) || [])[1], v = /<v>([\s\S]*?)<\/v>/.exec(body); let val = '';
        if (t === 's') val = v ? shared[Number(v[1])] : '';
        else if (t === 'inlineStr') val = textOf(body);
        else if (t === 'str') val = v ? ent(v[1]) : '';
        else if (t === 'b') val = v && v[1] === '1' ? 'TRUE' : 'FALSE';
        else if (t === 'e') val = '';
        else if (v && v[1] !== '') val = Number(v[1]);
        if (ref) cells[colIdx(ref[1])] = val;
      }
      for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
      rows.push(cells);
    }
    while (rows.length && rows[rows.length - 1].every((x) => x === '')) rows.pop();   // Google pre-formats ~1000 empty rows per tab
    out[name] = rows;
  }
  return out;
}
module.exports = { readXlsx };
