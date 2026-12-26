// Phase 07.7 knowledge-format acceptance fixtures: real extractors
// (pdf-parse, mammoth) against hand-crafted minimal PDF/DOCX binaries
// plus CSV/TXT/MD paths, binary/empty/unsupported rejections, and
// multilingual passthrough. All fixtures are synthetic (no customer data).
import { describe, it, expect } from 'vitest';
import { extractFileText } from '../api/_lib/ingest.js';

// --- minimal stored-entry ZIP builder (for the DOCX fixture) -------------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zipStore(entries) {
  const parts = []; const central = []; let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cenSize = central.reduce((a, b) => a + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cenSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

function minimalDocx(text) {
  const contentTypes = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
  const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
  const doc = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:body></w:document>`;
  return zipStore([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes) },
    { name: '_rels/.rels', data: Buffer.from(rels) },
    { name: 'word/document.xml', data: Buffer.from(doc) },
  ]);
}

function minimalPdf(text) {
  const stream = `BT /F1 24 Tf 100 700 Td (${text.replace(/([()\\])/g, '\\$1')}) Tj ET`;
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${Buffer.byteLength(stream)}>>stream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(new TextEncoder().encode(pdf).buffer); // exact-size buffer (pool views trigger pdf.js xref bugs)
}

describe('knowledge format fixtures (07.7)', () => {
  it('DOCX: extracts paragraph text via mammoth', async () => {
    const buf = minimalDocx('Refunds are available within 30 days of purchase.');
    const out = await extractFileText('policy.docx', buf);
    expect(out.text).toContain('30 days');
    expect(out.type).toBe('document');
  });
  it('PDF: extracts text via pdf-parse', async () => {
    const out = await extractFileText('policy.pdf', minimalPdf('Refund window is 30 days'));
    expect(out.text).toContain('30 days');
    expect(out.meta.pages).toBeGreaterThanOrEqual(1);
  });
  it('CSV: headers become field labels', async () => {
    const out = await extractFileText('plans.csv', Buffer.from('plan,price\nstarter,499\npro,999\n'));
    expect(out.text).toContain('plan: starter');
    expect(out.text).toContain('price: 499');
  });
  it('TXT/MD passthrough incl. multilingual (Hindi) content', async () => {
    const hindi = 'रिफंड 30 दिनों के भीतर उपलब्ध है।';
    const txt = await extractFileText('notes.txt', Buffer.from(`# Policy\n${hindi}`));
    expect(txt.text).toContain(hindi);
    const md = await extractFileText('guide.md', Buffer.from('# Title\n\nBody text here.'));
    expect(md.text).toContain('Body text here.');
  });
  it('large-but-legal text file (500KB) extracts fully', async () => {
    const big = 'x'.repeat(500_000);
    const out = await extractFileText('big.txt', Buffer.from(big));
    expect(out.text.length).toBe(500_000);
  });
  it('rejections: empty, binary-in-.txt, unsupported extension, corrupt pdf', async () => {
    await expect(extractFileText('empty.txt', Buffer.from(''))).rejects.toThrow(/empty/);
    await expect(extractFileText('bin.txt', Buffer.from([0x41, 0x00, 0x42]))).rejects.toThrow(/binary/);
    await expect(extractFileText('evil.exe', Buffer.from('MZ'))).rejects.toThrow(/Unsupported file type/);
    await expect(extractFileText('broken.pdf', Buffer.from('%PDF-1.4 garbage'))).rejects.toThrow(/Could not extract|No extractable/);
    await expect(extractFileText('fake.docx', Buffer.from('not a zip at all'))).rejects.toThrow(/does not match/);
  });
});
