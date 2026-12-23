// Między ujęciami filmu 60 s: „po kolejnych sprzedażach zostaje 1 sztuka".
//
// Brief wyraźnie zabrania udawania sprzedaży klikaniem w aplikacji i wykonywania pięciu
// prawdziwych transakcji. Film pokazuje upływ czasu planszą redakcyjną, a stan demo
// przestawia ten skrypt — jednym ruchem, na bazie izolowanej.
//
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
setTimeout(() => { console.error('TIMEOUT'); process.exit(1); }, 20000).unref();

(async () => {
  const w = await q(
    "UPDATE Magazyn SET ilosc = 1 WHERE tenant_id = ? AND nazwa_produktu LIKE '%Krem nawilżający 50 ml%'",
    [T]
  );
  const r = await q(
    "SELECT nazwa_produktu, ilosc, data_waznosci FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu LIKE '%Krem nawilżający 50 ml%'",
    [T]
  );
  console.log('stan po „sprzedaży 5 sztuk": ' + JSON.stringify(r) + ' (zmieniono wierszy: ' + w.affectedRows + ')');
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
