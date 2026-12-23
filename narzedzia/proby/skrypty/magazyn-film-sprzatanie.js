// Sprzątanie po próbie „Magazyn — film" (salon demo-test, baza IZOLOWANA).
// Przywraca stany preparatów zapisane przez zasiew do pliku obok tego skryptu.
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
const KOPIA = path.join(__dirname, '.magazyn-film-stany.json');
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 20000).unref();

(async () => {
  if (!fs.existsSync(KOPIA)) {
    console.log('posprzątane: brak zapisanych stanów — zasiew nie doszedł do skutku');
    db.end();
    process.exit(0);
  }
  const przed = JSON.parse(fs.readFileSync(KOPIA, 'utf8'));
  const wynik = {};
  for (const [id, ilosc] of Object.entries(przed)) {
    const w = await q('UPDATE raport_magazyn SET ilosc = ? WHERE tenant_id = ? AND id = ?', [ilosc, T, id]);
    wynik[id] = `${ilosc} (${w.affectedRows})`;
  }
  fs.unlinkSync(KOPIA);
  console.log('przywrócone stany: ' + JSON.stringify(wynik));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
