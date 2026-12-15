// narzedzia/proby/skrypty/ticket-40-zasiew.js — zasiew próby ticketu #40 (prowizja za sprzedaż vouchera; demo-test, baza IZOLOWANA).
// Włącza w Ustawieniach zadatków salonu demo-test prowizję 3% i sprząta vouchery z poprzedniego przebiegu (cel „PRÓBA40 …”).
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'demo-test';

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  await q(`ALTER TABLE Ustawienia_Zadatki ADD COLUMN IF NOT EXISTS voucher_prowizja_procent DECIMAL(5,2) NOT NULL DEFAULT 0`);
  await q(`ALTER TABLE Zadatki ADD COLUMN IF NOT EXISTS sprzedal VARCHAR(100) NULL`);
  await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND cel LIKE 'PRÓBA40%'`, [T]);
  await q(`DELETE FROM Logi WHERE tenant_id = ? AND DATE(data_zdarzenia) = CURDATE() AND opis LIKE '%PRÓBA40%'`, [T]);
  await q(`INSERT INTO Ustawienia_Zadatki (tenant_id, voucher_prowizja_procent) VALUES (?, 3) ON DUPLICATE KEY UPDATE voucher_prowizja_procent = 3`, [T]);
  console.log('zasiew: demo-test ma prowizję 3% za sprzedaż vouchera; stare vouchery PRÓBA40 usunięte');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
