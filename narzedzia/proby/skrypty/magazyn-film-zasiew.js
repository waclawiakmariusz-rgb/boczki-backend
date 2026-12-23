// Zasiew przed próbą „Magazyn — film" (salon demo-test, baza IZOLOWANA).
//
// Magazyn gabinetu w salonie demo jest cały uzupełniony, więc „Zadania na dziś" pokazują
// tylko „Magazyn uzupełniony" — a to właśnie sekcja braków jest sercem tego ekranu.
// Zasiew obniża stan dwóch preparatów poniżej minimum, tak jak dzieje się to po tygodniu
// pracy, i zapamiętuje poprzednie wartości, żeby sprzątanie mogło je przywrócić co do sztuki.
// Odmawia pracy poza estelio_test:3307.
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';

// id produktu → stan po zasiewie (minimum tych pozycji wynosi 1)
const BRAKI = { P1: 0, P5: 1 };
const KOPIA = path.join(__dirname, '.magazyn-film-stany.json');
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 20000).unref();

(async () => {
  const przed = {};
  for (const id of Object.keys(BRAKI)) {
    const r = await q('SELECT ilosc FROM raport_magazyn WHERE tenant_id = ? AND id = ?', [T, id]);
    if (!r.length) throw new Error('brak produktu ' + id + ' w magazynie gabinetu');
    przed[id] = r[0].ilosc;
    await q('UPDATE raport_magazyn SET ilosc = ? WHERE tenant_id = ? AND id = ?', [BRAKI[id], T, id]);
  }
  fs.writeFileSync(KOPIA, JSON.stringify(przed, null, 2));

  console.log('obniżone stany: ' + JSON.stringify(BRAKI) + ' (poprzednie zapisane do przywrócenia)');
  console.log(JSON.stringify({ ZASIANE: Object.keys(BRAKI).length }));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
