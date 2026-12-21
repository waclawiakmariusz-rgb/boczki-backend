// narzedzia/proby/skrypty/rozliczenia-zasiew.js — zasiew próby „Rozliczenia za wykonanie” (demo-test, baza IZOLOWANA).
// Włącza dodatek rozliczenia_wykonanie dla demo-test, dodaje do cennika trzy pozycje (znacznik zrodlo = 'PROBA-ROZ'), wstawia
// sprzedaże z bieżącego miesiąca (id 'PROBA-ROZ-…'): pakiet endermologii sprzedany w całości przez Olę dla Anny Nowak (1006),
// zabiegi Marty i Anny, kosmetyk Marty. Czyści konfigurację rozliczeń demo-test z poprzedniego przebiegu.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const T = 'demo-test';

(async () => {
  const conn = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  require(path.join(KORZEN, 'routes', 'rozliczenia'))(conn, { log: { error: console.error, warn: () => {} } });   // tabele IF NOT EXISTS + wpis w katalogu dodatków
  const c = conn.promise();
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  await new Promise((r) => setTimeout(r, 800));
  for (const t of ['Rozliczenia_Wykonania', 'Rozliczenia_Grupy', 'Rozliczenia_Pracownicy', 'Rozliczenia_Pakiety', 'Rozliczenia_Ustawienia']) await q(`DELETE FROM ${t} WHERE tenant_id = ?`, [T]);
  await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'PROBA-ROZ-%'`, [T]);
  await q(`DELETE FROM Uslugi WHERE tenant_id = ? AND zrodlo = 'PROBA-ROZ'`, [T]);
  await q(`INSERT INTO Tenant_Features (tenant_id, feature_key, enabled, monthly_price_grosze, activated_at, activated_by) VALUES (?, 'rozliczenia_wykonanie', 1, 0, NOW(), 'proba')
           ON DUPLICATE KEY UPDATE enabled = 1, cancelled_at = NULL`, [T]).catch(async () => {
    await q(`DELETE FROM Tenant_Features WHERE tenant_id = ? AND feature_key = 'rozliczenia_wykonanie'`, [T]);
    await q(`INSERT INTO Tenant_Features (tenant_id, feature_key, enabled, monthly_price_grosze, activated_at, activated_by) VALUES (?, 'rozliczenia_wykonanie', 1, 0, NOW(), 'proba')`, [T]);
  });
  const uslugi = [['Manicure hybrydowy', '', 130, 'stylizacja paznokci'], ['Utwardzenie żelem', '', 160, 'stylizacja paznokci'], ['endermologia', 'pakiet 5 zabiegów', 1000, 'ciało']];
  for (const [k, w, cena, typ] of uslugi) await q(`INSERT INTO Uslugi (id, tenant_id, kategoria, wariant, cena, zrodlo, typ_zabiegu) VALUES (UUID(), ?, ?, ?, ?, 'PROBA-ROZ', ?)`, [T, k, w, cena, typ]);
  const dzis = new Date(); const m = dzis.toISOString().slice(0, 7);
  const dzien = (d) => `${m}-${String(Math.min(d, dzis.getDate())).padStart(2, '0')} 10:00:00`;
  const sprz = [
    ['PROBA-ROZ-1', dzien(1), 'Ewa Testowa', '1007', 'Manicure hybrydowy', '', 130, 'Karta', 'Marta'],
    ['PROBA-ROZ-2', dzien(2), 'Ewa Testowa', '1007', 'Utwardzenie żelem', 'ze zdobieniem', 160, 'Gotówka', 'Marta'],
    ['PROBA-ROZ-3', dzien(3), 'Ewa Testowa', '1007', 'Masaż', 'relaksacyjny', 200, 'Karta', 'Marta'],
    ['PROBA-ROZ-4', dzien(4), 'Ewa Testowa', '1007', 'Masaż', 'relaksacyjny', 250, 'Karta', 'Anna'],
    ['PROBA-ROZ-5', dzien(5), 'Ewa Testowa', '1007', 'Kosmetyk: Krem próbny', '1 szt.', 100, 'Karta', 'Marta'],
    ['PROBA-ROZ-6', dzien(6), 'Anna Nowak', '1006', 'endermologia', 'pakiet 5 zabiegów', 1000, 'Przelew', 'Ola'],
  ];
  for (const [id, data, klient, idk, zabieg, szcz, kwota, plat, sprzedawca] of sprz) {
    await q(`INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, id_klienta, zabieg, szczegoly, kwota, platnosc, sprzedawca, status, komentarz, kategoria_produktu) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTYWNY', 'PROBA-ROZ', ?)`,
      [id, T, data, klient, idk, zabieg, szcz, kwota, plat, sprzedawca, zabieg.startsWith('Kosmetyk:') ? 'kosmetyk' : null]);
  }
  // voucher 600 zł w portfelu Anny Nowak (bon, obsługa Ola) — do zdjęcia zabiegu jako sprzedaż z Portfela
  await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id_zadatku = 'PROBA-ROZ-V'`, [T]);
  await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND (id = 'PROBA-ROZ-V' OR cel LIKE 'Reszta z: PRÓBA-ROZ%')`, [T]);
  await q(`INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES ('PROBA-ROZ-V', ?, '1006', DATE_SUB(NOW(), INTERVAL 2 DAY), 'Anna Nowak', 'WPŁATA', 600, 'Karta', 'PRÓBA-ROZ voucher na dowolny zabieg', 'AKTYWNY', 'Ola', 1)`, [T]);
  console.log('zasiew: dodatek włączony, 3 pozycje cennika, 6 sprzedaży (pakiet endermologii 1000 zł dla Anny Nowak, zabiegi Marty i Anny, kosmetyk), voucher 600 zł w portfelu Anny Nowak');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
