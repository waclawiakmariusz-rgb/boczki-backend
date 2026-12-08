// tests/helpers/xlsx-prosty.js — buduje minimalny plik xlsx (zip bez kompresji, inline strings) z tablicy wierszy.
// Do testów i do przykładowego eksportu z Kadromierza (narzedzia/kadromierz-przyklad.js). Nie do produkcji.
'use strict';

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) { c = (crc ^ buf[i]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const litera = (i) => { let s = ''; i += 1; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };

/** Zip „stored” (metoda 0) z listy { nazwa, dane: Buffer }. */
function zbudujZip(wpisy) {
  const czesci = [], centralne = [];
  let offset = 0;
  for (const { nazwa, dane } of wpisy) {
    const n = Buffer.from(nazwa, 'utf8'), crc = crc32(dane);
    const lok = Buffer.alloc(30);
    lok.writeUInt32LE(0x04034b50, 0); lok.writeUInt16LE(20, 4); lok.writeUInt16LE(0, 6); lok.writeUInt16LE(0, 8); lok.writeUInt16LE(0, 10); lok.writeUInt16LE(0, 12);
    lok.writeUInt32LE(crc, 14); lok.writeUInt32LE(dane.length, 18); lok.writeUInt32LE(dane.length, 22); lok.writeUInt16LE(n.length, 26); lok.writeUInt16LE(0, 28);
    czesci.push(lok, n, dane);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0, 8); cen.writeUInt16LE(0, 10); cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(dane.length, 20); cen.writeUInt32LE(dane.length, 24); cen.writeUInt16LE(n.length, 28); cen.writeUInt16LE(0, 30); cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34); cen.writeUInt16LE(0, 36); cen.writeUInt32LE(0, 38); cen.writeUInt32LE(offset, 42);
    centralne.push(cen, n);
    offset += 30 + n.length + dane.length;
  }
  const cd = Buffer.concat(centralne);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6); eocd.writeUInt16LE(wpisy.length, 8); eocd.writeUInt16LE(wpisy.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...czesci, cd, eocd]);
}

/** Tablica wierszy (tablice tekstów) → Buffer xlsx z jednym arkuszem o podanej nazwie. */
function zbudujXlsx(wiersze, nazwaArkusza = 'Zmiany') {
  const rows = wiersze.map((w, r) => `<row r="${r + 1}">${w.map((v, c) => `<c r="${litera(c)}${r + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('')}</row>`).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(nazwaArkusza)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;
  const b = (s) => Buffer.from(s, 'utf8');
  return zbudujZip([
    { nazwa: '[Content_Types].xml', dane: b(types) },
    { nazwa: '_rels/.rels', dane: b(rels) },
    { nazwa: 'xl/workbook.xml', dane: b(workbook) },
    { nazwa: 'xl/_rels/workbook.xml.rels', dane: b(wbRels) },
    { nazwa: 'xl/worksheets/sheet1.xml', dane: b(sheet) },
  ]);
}

module.exports = { zbudujXlsx, zbudujZip, crc32 };
