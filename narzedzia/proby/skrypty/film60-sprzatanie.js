// Sprzątanie po filmie 60 s (demo-test, baza IZOLOWANA).
// Usuwa wszystko, co powstało na potrzeby filmu: markę demonstracyjną z katalogu,
// przyjętą partię głównego produktu i produkt drugoplanowy.
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
const MARKA = 'Marka Demo';
const PRODUKT_GLOWNY = 'Krem nawilżający 50 ml';
const MASKA = 'Maska łagodząca';
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 20000).unref();

(async () => {
  const wynik = {};
  wynik.katalog = (await q('DELETE FROM slownik WHERE tenant_id = ? AND firma = ?', [T, MARKA])).affectedRows;
  wynik.partie = (await q('DELETE FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu LIKE ?', [T, '%' + PRODUKT_GLOWNY + '%'])).affectedRows;
  wynik.maska = (await q('DELETE FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu = ?', [T, MASKA])).affectedRows;
  console.log('posprzątane: ' + JSON.stringify(wynik));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
