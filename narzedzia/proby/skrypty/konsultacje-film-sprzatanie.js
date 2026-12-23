// Sprzątanie po filmie „Konsultacje" — baza IZOLOWANA estelio_test:3307, salon demo-test. Usuwa wszystko, co założył
// zasiew i co powstało w próbach przez interfejs: wpisy DEMO-K…, wpisy Tomasza Kowalskiego i Anny Kowalskiej
// z listopada 2026, typy akcji z filmu, konsultantkę Julię, ustawienia standardu, logi modułu z filmu.
// Kolumna `status` w Wyniki_konsultacja ZOSTAJE (kod jej wymaga).
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.konsultacje-film-stan.json');
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 60000).unref();

(async () => {
  const stan = fs.existsSync(STAN) ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : { zasiano: '2026-11-13T00:00:00Z' };
  const licz = {};
  const del = async (sql, p) => (await q(sql, p)).affectedRows;
  licz.wpisyDemo = await del('DELETE FROM Wyniki_konsultacja WHERE tenant_id = ? AND id LIKE ?', [T, 'DEMO-K%']);
  licz.wpisyFilm = await del("DELETE FROM Wyniki_konsultacja WHERE tenant_id = ? AND DATE_FORMAT(data_konsultacji, '%Y-%m') = '2026-11' AND klient IN ('Tomasz Kowalski', 'Anna Kowalska')", [T]);
  licz.typy = await del("DELETE FROM Typy_konsultacji WHERE tenant_id = ? AND nazwa IN ('Kriolipoliza dla mężczyzn', 'Mezoterapia twarzy — promocja', 'Modelowanie sylwetki — promocja')", [T]);
  licz.julia = await del("DELETE FROM Pracownicy_konsultacja WHERE tenant_id = ? AND imie = 'Julia'", [T]);
  licz.ustawienia = await del('DELETE FROM Ustawienia_Konsultacje WHERE tenant_id = ?', [T]);
  licz.logi = await del("DELETE FROM Logi WHERE tenant_id = ? AND (akcja LIKE '%KONSULT%' OR akcja LIKE '%KAMPANIA%') AND data_zdarzenia >= ?", [T, new Date(stan.zasiano)]);
  if (fs.existsSync(STAN)) fs.unlinkSync(STAN);
  const n = (await q("SELECT COUNT(*) n FROM Wyniki_konsultacja WHERE tenant_id = ? AND DATE_FORMAT(data_konsultacji, '%Y-%m') = '2026-11'", [T]))[0].n;
  console.log('posprzątane:', JSON.stringify(licz), '| zostało konsultacji z listopada 2026:', n);
  db.end();
})().catch(e => { console.error('BŁĄD sprzątania:', e.message); db.end(); process.exit(1); });
