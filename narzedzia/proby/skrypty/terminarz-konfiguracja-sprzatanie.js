// Sprzątanie po próbie „Terminarz — konfiguracja" (salon demo-test, baza IZOLOWANA).
// Próba klika „Skopiuj godziny salonu do osób bez grafiku", żeby film pokazał EFEKT tego
// przycisku, a nie tylko jego położenie. Jedyną osobą bez grafiku w salonie demo jest Marta,
// więc cofnięcie polega na usunięciu wpisów grafiku właśnie jej.
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
const OSOBA_BEZ_GRAFIKU = 'Marta';
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 20000).unref();

(async () => {
  const w = await q('DELETE FROM term_grafik WHERE tenant_id = ? AND pracownik = ?', [T, OSOBA_BEZ_GRAFIKU]);
  console.log('posprzątane: ' + JSON.stringify({ wpisyGrafiku: w.affectedRows, osoba: OSOBA_BEZ_GRAFIKU }));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
