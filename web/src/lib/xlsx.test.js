// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { workbookBlob } from './xlsx.js';

describe('xlsx writer', () => {
  it('writes a stored zip: PK header, one file per part, end record count matches', async () => {
    const blob = workbookBlob([{ name: 'A', rows: [['x', 1, { v: 2.5, s: 2 }]], widths: [10, 10, 10] }, { name: 'B & C', rows: [[{ v: 'h', s: 1 }]], widths: [8] }]);
    const buf = new Uint8Array(await blob.arrayBuffer());
    expect(Array.from(buf.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const end = buf.length - 22, dv = new DataView(buf.buffer, buf.byteOffset);
    expect(dv.getUint32(end, true)).toBe(0x06054b50);
    expect(dv.getUint16(end + 10, true)).toBe(5 + 2);   // 5 fixed parts + 2 sheets
    const text = new TextDecoder().decode(buf);
    expect(text).toContain('B &amp; C');                // sheet names are escaped
    expect(text).toContain('<v>2.5</v>');               // numbers stay numbers
  });
  it('blank cells are skipped, never written as zero', async () => {
    const text = new TextDecoder().decode(new Uint8Array(await workbookBlob([{ name: 'S', rows: [['', null, undefined, 0]], widths: [5] }]).arrayBuffer()));
    expect(text).toContain('<c r="D1"><v>0</v></c>'); expect(text).not.toContain('r="A1"'); expect(text).not.toContain('r="B1"'); expect(text).not.toContain('r="C1"');
  });
});
