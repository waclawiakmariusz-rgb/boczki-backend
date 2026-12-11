// narzedzia/proby/skrypty/vouchery-dzien-zasiew.js — zasiew próby „Vouchery w Podsumowaniu Dnia” (demo-test, baza IZOLOWANA).
// Sprząta po poprzednim przebiegu i wstawia na DZIŚ: voucher 300 zł (zadatek z bonem) dla Anny Nowak (1006), zwykły zadatek 100 zł
// (bez bonu, nie może wejść do voucherów) i sprzedaż 200 zł opłaconą z Portfela tym voucherem (id_zadatku = id vouchera).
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
  await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND id LIKE 'PROBA-V-%'`, [T]);
  await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'PROBA-V-%'`, [T]);
  await q(`INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES ('PROBA-V-BON', ?, '1006', CONCAT(CURDATE(), ' 10:00:00'), 'Anna Nowak', 'WPŁATA', 300, 'Gotówka', 'próba voucher: dowolny zabieg', 'AKTYWNY', 'Ola', 1)`, [T]);
  await q(`INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES ('PROBA-V-ZAL', ?, '1006', CONCAT(CURDATE(), ' 10:05:00'), 'Anna Nowak', 'WPŁATA', 100, 'Karta', 'próba zaliczka: masaż', 'AKTYWNY', 'Ola', 0)`, [T]);
  await q(`INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, id_zadatku, typ_zabiegu) VALUES ('PROBA-V-SPRZ', ?, CONCAT(CURDATE(), ' 12:00:00'), 'Anna Nowak', 'Masaż relaksacyjny', 'Ola', 200, '', '', 'AKTYWNY', 'Portfel', '1006', 'Ola', 'PROBA-V-BON', 'zabieg')`, [T]);
  console.log('zasiew: voucher 300 zł, zaliczka 100 zł (bez bonu), sprzedaż 200 zł z Portfela opłacona voucherem — wszystko na dziś, Anna Nowak');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
