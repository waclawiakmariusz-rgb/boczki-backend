// narzedzia/proby/skrypty/upominki-sprzatanie.js — sprzątanie po próbie „Upominki” (baza IZOLOWANA, demo-test).
// Kasuje sprzedaż z zasiewu (UPOM-*), wszystkie akcje i wręczenia demo-test oraz wpisy Dziennika od czasu zasiewu.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const STAN = path.join(os.tmpdir(), 'estelio-proba-upominki.json');
const T = 'demo-test';

(async () => {
  const stan = fs.existsSync(STAN) ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : null;
  if (!stan) { console.log('sprzątanie: brak pliku stanu — nic nie kasuję'); return; }
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const wynik = {};
  wynik.wreczenia = (await q(`DELETE FROM Upominki_Wreczone WHERE tenant_id = ?`, [T])).affectedRows;
  wynik.akcje = (await q(`DELETE FROM Akcje_Upominki WHERE tenant_id = ?`, [T])).affectedRows;
  wynik.sprzedaz = (await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'UPOM-%'`, [T])).affectedRows;
  wynik.dziennik = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND data_zdarzenia >= ?`, [T, stan.od])).affectedRows;
  const [[a]] = await c.query(`SELECT COUNT(*) n FROM Akcje_Upominki WHERE tenant_id = ?`, [T]);
  const [[w]] = await c.query(`SELECT COUNT(*) n FROM Upominki_Wreczone WHERE tenant_id = ?`, [T]);
  const [[s]] = await c.query(`SELECT COUNT(*) n FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'UPOM-%'`, [T]);
  console.log(`sprzątanie: ${JSON.stringify(wynik)}; zostało: akcji ${a.n}, wręczeń ${w.n}, sprzedaży UPOM ${s.n} (wszystkie powinny być 0)`);
  fs.unlinkSync(STAN);
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
