// narzedzia/proby/skrypty/magda-voucher-zasiew.js — zasiew próby Panelu Magdy (ticket #40; baza IZOLOWANA).
// Panel Magdy czyta WYŁĄCZNIE tenant boczki-salon-glowny-001 — w bazie izolowanej to pusty salon, więc wstawiamy tam:
// prowizję 3% w Ustawieniach zadatków, voucher 1000 zł (bon, sprzedała Ania, obsługa DominikaD + Julia) i zwykły zadatek 136 zł.
// Identyfikatory „PROBA40-M-…”, po tym sprzątanie je rozpoznaje.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'boczki-salon-glowny-001';

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  await q(`ALTER TABLE Ustawienia_Zadatki ADD COLUMN IF NOT EXISTS voucher_prowizja_procent DECIMAL(5,2) NOT NULL DEFAULT 0`);
  await q(`ALTER TABLE Zadatki ADD COLUMN IF NOT EXISTS sprzedal VARCHAR(100) NULL`);
  await q(`ALTER TABLE Zadatki ADD COLUMN IF NOT EXISTS czy_rozliczone TINYINT NOT NULL DEFAULT 0`);
  await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND id LIKE 'PROBA40-M-%'`, [T]);
  await q(`INSERT INTO Ustawienia_Zadatki (tenant_id, voucher_prowizja_procent) VALUES (?, 3) ON DUPLICATE KEY UPDATE voucher_prowizja_procent = 3`, [T]);
  await q(`INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon, sprzedal, czy_rozliczone)
           VALUES ('PROBA40-M-V', ?, '0', NOW(), 'Klientka Testowa', 'WPŁATA', 1000, 'Karta', 'PRÓBA40 dowolny zabieg', 'AKTYWNY', 'DominikaD, Julia', 1, 'Ania', 0)`, [T]);
  await q(`INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon, sprzedal, czy_rozliczone)
           VALUES ('PROBA40-M-Z', ?, '0', NOW(), 'Klient Testowy', 'WPŁATA', 136, 'Karta', 'PRÓBA40 oczyszczanie wodorowe', 'AKTYWNY', 'DominikaD, Julia', 0, NULL, 1)`, [T]);
  console.log('zasiew: Boczki (baza izolowana) mają 3%, voucher 1000 zł (Ania) i zwykły zadatek 136 zł (rozliczony)');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
