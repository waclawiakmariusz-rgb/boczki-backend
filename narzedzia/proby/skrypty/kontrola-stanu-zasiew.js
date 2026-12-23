// narzedzia/proby/skrypty/kontrola-stanu-zasiew.js — zasiew próby „Kontrola stanu” (demo-test, baza IZOLOWANA).
// Produkt detaliczny „PRÓBA-KS Krem kontrolny” w dwóch partiach (0 i 3 szt.) oraz wpisy Dziennika odtwarzające jego historię:
// przyjęcie 2 szt. pod starą nazwą → zmiana nazwy → ręczne zejście 2 → 1 (Marta, bez sprzedaży) → przyjęcie 3 szt. → sprzedaż 1 szt. (Anna,
// Ewa Testowa, 120 zł). Stan dziś 3 = suma ruchów, więc karta nie pokazuje różnicy.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'demo-test';
const N = 'PRÓBA-KS Krem kontrolny';

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, charset: 'utf8mb4' });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'PROBA-KS-%'`, [T]);
  await q(`DELETE FROM Logi WHERE tenant_id = ? AND opis LIKE '%PRÓBA-KS%'`, [T]);
  await q(`DELETE FROM Magazyn WHERE tenant_id = ? AND id LIKE 'PROBA-KS-%'`, [T]);
  await q(`INSERT INTO Magazyn (id, tenant_id, nazwa_produktu, typ, ilosc, min, jednostka, data_waznosci, cena_netto, cena_brutto, kategoria, kto_dodal, data_dodania)
           VALUES ('PROBA-KS-A', ?, ?, 'Kremy', 0, 2, 'szt.', DATE_ADD(CURDATE(), INTERVAL 400 DAY), 80, 98.40, 'Detal', 'Ola', DATE_SUB(NOW(), INTERVAL 60 DAY)),
                  ('PROBA-KS-B', ?, ?, 'Kremy', 3, 2, 'szt.', DATE_ADD(CURDATE(), INTERVAL 500 DAY), 80, 98.40, 'Detal', 'Ola', DATE_SUB(NOW(), INTERVAL 20 DAY))`, [T, N, T, N]);
  const logi = [
    [60, '10:00:00', 'Ola', 'PRZYJĘCIE TOWARU', `${N} stary (2 szt.) [Detal]`],
    [45, '11:00:00', 'Ola', 'EDYCJA PRODUKTU', `${N}: Nazwa: ${N} stary -> ${N}`],
    [40, '12:00:00', 'Marta', 'EDYCJA PRODUKTU', `${N}: Ilość: 2.00 -> 1`],
    [20, '09:30:00', 'Ola', 'PRZYJĘCIE TOWARU', `${N} (3 szt.) [Detal]`],
    [10, '14:00:00', 'Anna', 'SPRZEDAŻ DETAL', `${N}: [ID:PROBA-KS-A -1] `],
  ];
  for (const [dni, godz, kto, akcja, opis] of logi) {
    await q(`INSERT INTO Logi (id, tenant_id, data_zdarzenia, pracownik, akcja, modul, opis) VALUES (UUID(), ?, TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL ? DAY), ?), ?, ?, 'SYSTEM', ?)`, [T, dni, godz, kto, akcja, opis]);
  }
  await q(`INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, id_klienta, zabieg, szczegoly, kwota, platnosc, sprzedawca, status, komentarz, kategoria_produktu)
           VALUES ('PROBA-KS-S1', ?, TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 10 DAY), '14:00:02'), 'Ewa Testowa', '1007', ?, '1 szt.', 120, 'Karta', 'Anna', 'AKTYWNY', 'PROBA-KS', 'kosmetyk')`, [T, 'Kosmetyk: ' + N]);
  console.log('zasiew: produkt PRÓBA-KS Krem kontrolny (partie 0 + 3 szt.), 5 wpisów Dziennika, 1 sprzedaż (Ewa Testowa, 120 zł)');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
