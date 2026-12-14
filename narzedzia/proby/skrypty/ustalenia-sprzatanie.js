// narzedzia/proby/skrypty/ustalenia-sprzatanie.js — sprzątanie po próbie „Ustalenia z Estelio” (demo-test, baza IZOLOWANA).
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
  w.ustalenia = (await q(`DELETE FROM Ustalenia WHERE tenant_id = ? AND tytul LIKE 'PRÓBA: %'`, [T])).affectedRows;
  w.dziennik = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND akcja LIKE 'USTALENIA%' AND DATE(data_zdarzenia) = CURDATE()`, [T])).affectedRows;
  w.maile = (await q(`DELETE FROM Maile_admin_log WHERE rodzaj = 'ustalenia' AND tenant_id = ?`, [T])).affectedRows;
  console.log('sprzątanie:', JSON.stringify(w));
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
