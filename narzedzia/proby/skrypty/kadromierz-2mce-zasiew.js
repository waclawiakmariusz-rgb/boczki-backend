// narzedzia/proby/skrypty/kadromierz-2mce-zasiew.js — przygotowanie próby „plik z dwoma miesiącami” (demo-test, baza IZOLOWANA).
// Sprząta po poprzednim przebiegu i ustawia stan wyjściowy dla pięciu rzeczy zamówionych 9.12.2026:
//   • „Nina” w zespole ze stałym harmonogramem pn–pt (osoba, której nie ma w pliku),
//   • grudzień 2026 wczytany z pliku: Anna ma komplet dni z godzinami, Nina — same dni wolne
//     (dzięki temu przy imporcie stycznia Nina jest „drugi miesiąc bez grafiku”, a pasek przypomnienia ma ślad importu),
//   • urlop Marty 20–22.01.2027, żeby w widoku miesiąca było widać nieobecność.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const crypto = require('crypto');
const T = 'demo-test';
const OSOBY = ['Anna', 'Ola', 'Marta', 'Karolina Nowa', 'Nina', 'Prob F Dubel'];

const dniMiesiaca = (mc) => {
  const [r, m] = mc.split('-').map(Number);
  const ile = new Date(Date.UTC(r, m, 0)).getUTCDate();
  return Array.from({ length: ile }, (_, i) => ({ data: `${mc}-${String(i + 1).padStart(2, '0')}`, dow: new Date(Date.UTC(r, m - 1, i + 1)).getUTCDay() }));
};

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r).catch(() => ({ affectedRows: 0 }));

  await q(`DELETE FROM Term_Grafik WHERE tenant_id = ? AND pracownik IN (?) AND od_daty IS NOT NULL AND od_daty = do_daty AND od_daty BETWEEN '2026-12-01' AND '2027-03-31'`, [T, OSOBY]);
  await q(`DELETE FROM Term_Grafik WHERE tenant_id = ? AND pracownik = 'Nina'`, [T]);
  await q(`DELETE FROM Pracownicy WHERE tenant_id = ? AND imie IN ('Karolina Nowa', 'Nina')`, [T]);
  await q(`DELETE FROM Term_Pracownicy WHERE tenant_id = ? AND pracownik IN ('Karolina Nowa', 'Nina')`, [T]);
  await q(`DELETE FROM Term_Kadromierz_Mapa WHERE tenant_id = ?`, [T]);
  await q(`DELETE FROM Term_Sprawy WHERE tenant_id = ? AND klucz LIKE 'E18:kadromierz:%'`, [T]);
  await q(`DELETE FROM Logi WHERE tenant_id = ? AND akcja = 'TERMINARZ: GRAFIK Z KADROMIERZA'`, [T]);
  await q(`DELETE FROM Term_Nieobecnosci WHERE tenant_id = ? AND opis = 'próba: urlop zimowy'`, [T]);

  await q(`INSERT INTO Pracownicy (id, tenant_id, imie) VALUES (?, ?, 'Nina')`, [crypto.randomUUID(), T]);
  for (let dt = 1; dt <= 5; dt++) await q(`INSERT INTO Term_Grafik (tenant_id, pracownik, dzien_tyg, od, do_) VALUES (?, 'Nina', ?, '09:00', '17:00')`, [T, dt]);

  // grudzień 2026 „wczytany z Kadromierza”: Anna pracuje pn–pt, Nina ma cały miesiąc wolny
  for (const d of dniMiesiaca('2026-12')) {
    const dtyg = d.dow === 0 ? 7 : d.dow;
    const pracuje = d.dow >= 1 && d.dow <= 5;
    await q(`INSERT INTO Term_Grafik (tenant_id, pracownik, dzien_tyg, od, do_, od_daty, do_daty) VALUES (?, 'Anna', ?, ?, ?, ?, ?)`,
      [T, dtyg, pracuje ? '08:50' : '00:00', pracuje ? '15:00' : '00:00', d.data, d.data]);
    await q(`INSERT INTO Term_Grafik (tenant_id, pracownik, dzien_tyg, od, do_, od_daty, do_daty) VALUES (?, 'Nina', ?, '00:00', '00:00', ?, ?)`, [T, dtyg, d.data, d.data]);
  }
  await q(`INSERT INTO Term_Kadromierz_Mapa (tenant_id, nazwa_kadromierz, pracownik) VALUES (?, 'Anna Testowa', 'Anna')`, [T]);

  await q(`INSERT INTO Term_Nieobecnosci (tenant_id, pracownik, od, do_, typ, opis, utworzyl) VALUES (?, 'Marta', '2027-01-20 00:00:00', '2027-01-22 23:59:00', 'urlop', 'próba: urlop zimowy', 'proba')`, [T]);

  console.log('zasiew: Nina w zespole, grudzień 2026 z importu (Anna praca, Nina wolne), urlop Marty 20–22.01.2027');
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
