// narzedzia/proby/skrypty/voucher-sprzatanie.js — sprzątanie przed i po próbie „Voucher w profilu klienta” (demo-test, baza IZOLOWANA).
// Kasuje testowy voucher (cel zaczyna się od „próba voucher”) i wpisy Dziennika z tej próby.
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
  w.vouchery = (await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND cel LIKE 'próba voucher%'`, [T])).affectedRows;
  w.dziennik = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND akcja = 'WPŁATA ZADATKU' AND opis LIKE '%Voucher (bon podarunkowy)%'`, [T])).affectedRows;
  console.log('sprzątanie:', JSON.stringify(w));
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
