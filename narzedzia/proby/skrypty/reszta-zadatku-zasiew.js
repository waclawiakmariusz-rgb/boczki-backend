// narzedzia/proby/skrypty/reszta-zadatku-zasiew.js — zasiew próby „reszta vouchera i Podsumowanie Dnia” (demo-test, baza IZOLOWANA).
// Sprząta po poprzednim przebiegu i wstawia voucher 1700 zł (zadatek z bonem, obsługa Ola) z datą sprzed 3 dni — dokładnie jak u Ambasady —
// oraz zwykły zadatek 300 zł (bez bonu) sprzed 2 dni, oba dla Anny Nowak (1006). Sprzedaże z Portfela (170 zł z vouchera, 100 zł z zadatku)
// robi sama próba przez API, żeby serwer naprawdę rozliczył reszty.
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
  await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND (id IN ('PROBA-R-VOUCHER', 'PROBA-R-ZADATEK') OR (id_klienta = '1006' AND cel LIKE 'Reszta z: próba %'))`, [T]);
  await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id_klienta = '1006' AND szczegoly = 'próba reszta'`, [T]);
  await q(`DELETE FROM Logi WHERE tenant_id = ? AND DATE(data_zdarzenia) = CURDATE() AND akcja IN ('UŻYCIE ZADATKU', 'MULTI-SPRZEDAŻ') AND opis LIKE '%Anna Nowak%'`, [T]);
  await q(`INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES ('PROBA-R-VOUCHER', ?, '1006', DATE_SUB(NOW(), INTERVAL 3 DAY), 'Anna Nowak', 'WPŁATA', 1700, 'Gotówka', 'próba voucher: endermologia 10 zabiegów', 'AKTYWNY', 'Ola', 1)`, [T]);
  await q(`INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES ('PROBA-R-ZADATEK', ?, '1006', DATE_SUB(NOW(), INTERVAL 2 DAY), 'Anna Nowak', 'WPŁATA', 300, 'Karta', 'próba zadatek: masaż', 'AKTYWNY', 'Ola', 0)`, [T]);
  console.log('zasiew: voucher 1700 zł (bon, Ola) sprzed 3 dni + zwykły zadatek 300 zł (bez bonu, Ola) sprzed 2 dni dla Anny Nowak');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
