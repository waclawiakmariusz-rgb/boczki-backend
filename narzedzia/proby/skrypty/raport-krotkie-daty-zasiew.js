// narzedzia/proby/skrypty/raport-krotkie-daty-zasiew.js — zasiew/sprzątanie próby „krótkie daty w Zadaniach na dziś” (ticket #38).
// Baza IZOLOWANA, demo-test. Dwa produkty w rozbudowanym magazynie: data ważności za 75 dni (ma być w raporcie przy progu 90)
// i za 120 dni (ma NIE być). Z flagą --sprzataj kasuje oba.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'demo-test';
const ID75 = 'PRD_TEST38_75', ID120 = 'PRD_TEST38_120';

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const usun = await q(`DELETE FROM Raport_Magazyn WHERE tenant_id = ? AND id IN (?, ?)`, [T, ID75, ID120]);
  if (process.argv.includes('--sprzataj')) { console.log('sprzątanie: usunięto', usun.affectedRows); await c.end(); return; }
  await q(`INSERT INTO Raport_Magazyn (id, tenant_id, kategoria, nazwa, ilosc, min, jednostka, data_zmiany, edytowal, cena_netto, cena_brutto, data_waznosci, utworzono_w)
           VALUES (?, ?, 'Test > Krótkie daty', 'Krem testowy — koniec za 75 dni', 1, 0, 'szt', NOW(), 'Ola', 10, 20, DATE_ADD(CURDATE(), INTERVAL 75 DAY), NOW()),
                  (?, ?, 'Test > Krótkie daty', 'Krem testowy — koniec za 120 dni', 1, 0, 'szt', NOW(), 'Ola', 10, 20, DATE_ADD(CURDATE(), INTERVAL 120 DAY), NOW())`, [ID75, T, ID120, T]);
  console.log('zasiew: 2 produkty testowe (75 i 120 dni) w Raport_Magazyn demo-test');
  await c.end();
})().catch((e) => { console.error('BŁĄD:', e.message); process.exit(1); });
