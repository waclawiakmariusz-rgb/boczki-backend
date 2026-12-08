// narzedzia/proby/skrypty/kadromierz-zasiew.js — przygotowanie próby importu grafiku z Kadromierza (demo-test, baza IZOLOWANA).
// Sprząta po poprzedniej próbie (ten sam zestaw DELETE co kadromierz-sprzatanie.js), a potem dodaje „Ninę” — osobę
// z zespołu, której NIE MA w pliku przykładowym, ze stałym harmonogramem pn–pt 09:00–17:00. Odtwarza zgłoszenie
// właściciela z 8.12.2026: po imporcie taka osoba zostawała na stałym harmonogramie i dalej wychodziła jako pracująca.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const crypto = require('crypto');
const T = 'demo-test';
const OSOBY = ['Anna', 'Ola', 'Marta', 'Karolina Nowa', 'Nina', 'Prob F Dubel'];

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r).catch(() => ({ affectedRows: 0 }));
  await q(`DELETE FROM Term_Grafik WHERE tenant_id = ? AND pracownik IN (?) AND od_daty IS NOT NULL AND od_daty = do_daty AND od_daty BETWEEN '2027-01-01' AND '2027-01-31'`, [T, OSOBY]);
  await q(`DELETE FROM Term_Grafik WHERE tenant_id = ? AND pracownik = 'Nina'`, [T]);
  await q(`DELETE FROM Pracownicy WHERE tenant_id = ? AND imie IN ('Karolina Nowa', 'Nina')`, [T]);
  await q(`DELETE FROM Term_Pracownicy WHERE tenant_id = ? AND pracownik IN ('Karolina Nowa', 'Nina')`, [T]);
  await q(`DELETE FROM Term_Kadromierz_Mapa WHERE tenant_id = ?`, [T]);
  await q(`DELETE FROM Term_Sprawy WHERE tenant_id = ? AND klucz LIKE 'E18:kadromierz:%'`, [T]);
  await q(`DELETE FROM Logi WHERE tenant_id = ? AND akcja = 'TERMINARZ: GRAFIK Z KADROMIERZA'`, [T]);
  await q(`INSERT INTO Pracownicy (id, tenant_id, imie) VALUES (?, ?, 'Nina')`, [crypto.randomUUID(), T]);
  for (let dt = 1; dt <= 5; dt++) await q(`INSERT INTO Term_Grafik (tenant_id, pracownik, dzien_tyg, od, do_) VALUES (?, 'Nina', ?, '09:00', '17:00')`, [T, dt]);
  console.log('zasiew: posprzątano i dodano Ninę do zespołu demo-test (stały harmonogram pn–pt 09:00–17:00)');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
