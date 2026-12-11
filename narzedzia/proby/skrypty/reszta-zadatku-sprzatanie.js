// narzedzia/proby/skrypty/reszta-zadatku-sprzatanie.js — sprzątanie po próbie „reszta vouchera i Podsumowanie Dnia” (demo-test, baza IZOLOWANA).
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'demo-test';

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r).catch(() => ({ affectedRows: 0 }));
  const w = {};
  w.zadatki = (await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND (id IN ('PROBA-R-VOUCHER', 'PROBA-R-ZADATEK') OR (id_klienta = '1006' AND cel LIKE 'Reszta z: próba %'))`, [T])).affectedRows;
  w.sprzedaz = (await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id_klienta = '1006' AND szczegoly = 'próba reszta'`, [T])).affectedRows;
  w.dziennik = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND DATE(data_zdarzenia) = CURDATE() AND akcja IN ('UŻYCIE ZADATKU', 'MULTI-SPRZEDAŻ') AND opis LIKE '%Anna Nowak%'`, [T])).affectedRows;
  console.log('sprzątanie:', JSON.stringify(w));
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
