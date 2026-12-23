// narzedzia/proby/skrypty/kontrola-stanu-parowanie-zasiew.js — zasiew próby „Kontrola stanu: parowanie” (demo-test, baza IZOLOWANA).
// Odtwarza zgłoszenie Boczków z 23.12.2026 („estGen Aktywna pasta”): jedna sprzedaż, której wpis w Dzienniku ma godzinę o równo 2 h
// późniejszą niż wiersz w Sprzedaży — karta pokazywała ją dwa razy. Nazwa produktu celowo z PODWÓJNĄ spacją (drugi błąd: takie nazwy
// gubiły całą historię). Drugi produkt „PRÓBA-PAR Tonik” w dwóch partiach (2 i 1 szt.) służy do próby archiwizacji partii z towarem.
// Tryb sprzątania: node …-zasiew.js --sprzataj
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'demo-test';
const PASTA = 'PRÓBA-PAR Aktywna  pasta';   // dwie spacje w środku — celowo
const TONIK = 'PRÓBA-PAR Tonik';
const TYLKO_SPRZATANIE = process.argv.includes('--sprzataj');

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, charset: 'utf8mb4' });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const w = {};
  w.sprzedaz = (await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'PROBA-PAR-%'`, [T])).affectedRows;
  w.logi = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND opis LIKE '%PRÓBA-PAR%'`, [T])).affectedRows;
  w.magazyn = (await q(`DELETE FROM Magazyn WHERE tenant_id = ? AND id LIKE 'PROBA-PAR-%'`, [T])).affectedRows;
  w.archiwum = (await q(`DELETE FROM Archiwum WHERE tenant_id = ? AND id LIKE 'PROBA-PAR-%'`, [T])).affectedRows;
  if (TYLKO_SPRZATANIE) { console.log('sprzątanie:', JSON.stringify(w)); await c.end(); return; }

  await q(`INSERT INTO Magazyn (id, tenant_id, nazwa_produktu, typ, ilosc, min, jednostka, data_waznosci, cena_netto, cena_brutto, kategoria, kto_dodal, data_dodania)
           VALUES ('PROBA-PAR-P', ?, ?, 'Inne', 2, 1, 'szt.', DATE_ADD(CURDATE(), INTERVAL 400 DAY), 90, 110.70, 'Detal', 'Ola', DATE_SUB(NOW(), INTERVAL 60 DAY)),
                  ('PROBA-PAR-T1', ?, ?, 'Toniki', 2, 1, 'szt.', DATE_ADD(CURDATE(), INTERVAL 300 DAY), 40, 49.20, 'Detal', 'Ola', DATE_SUB(NOW(), INTERVAL 50 DAY)),
                  ('PROBA-PAR-T2', ?, ?, 'Toniki', 1, 1, 'szt.', DATE_ADD(CURDATE(), INTERVAL 500 DAY), 40, 49.20, 'Detal', 'Ola', DATE_SUB(NOW(), INTERVAL 15 DAY))`, [T, PASTA, T, TONIK, T, TONIK]);
  const logi = [
    [60, '19:38:57', 'Ola', 'SYSTEM', `${PASTA} (3 szt.) [Detal]`],
    [30, '12:22:19', 'Anna', 'SPRZEDAŻ DETAL', `${PASTA}: [ID:PROBA-PAR-P -1] `],      // Dziennik: 12:22:19
    [50, '10:00:00', 'Ola', 'PRZYJĘCIE TOWARU', `${TONIK} (2 szt.) [Detal]`],
    [15, '10:00:00', 'Ola', 'PRZYJĘCIE TOWARU', `${TONIK} (1 szt.) [Detal]`],
  ];
  for (const [dni, godz, kto, akcja, opis] of logi) {
    await q(`INSERT INTO Logi (id, tenant_id, data_zdarzenia, pracownik, akcja, modul, opis) VALUES (UUID(), ?, TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL ? DAY), ?), ?, ?, 'SYSTEM', ?)`, [T, dni, godz, kto, akcja, opis]);
  }
  // Sprzedaż: 10:22:19 — ten sam paragon, zegar o równo 2 h wcześniej niż Dziennik
  await q(`INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, id_klienta, zabieg, szczegoly, kwota, platnosc, sprzedawca, status, komentarz, kategoria_produktu)
           VALUES ('PROBA-PAR-S1', ?, TIMESTAMP(DATE_SUB(CURDATE(), INTERVAL 30 DAY), '10:22:19'), 'Ewa Testowa', '1007', ?, '1 szt.', 150, 'Karta', 'Anna', 'AKTYWNY', 'PROBA-PAR', 'kosmetyk')`, [T, 'Kosmetyk: ' + PASTA]);
  console.log('zasiew: „PRÓBA-PAR Aktywna  pasta” (3 szt. na start, 1 sprzedaż z zegarami rozjechanymi o 2 h, stan 2) i „PRÓBA-PAR Tonik” (partie 2 + 1 szt.)');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
