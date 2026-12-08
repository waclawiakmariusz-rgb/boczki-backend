// narzedzia/proby/skrypty/kadromierz-sprzatanie.js — sprzątanie po próbie importu grafiku z Kadromierza (demo-test, baza IZOLOWANA).
// Kasuje wyjątki dzienne grafiku ze stycznia 2027 dla osób z pliku przykładowego, nową osobę „Karolina Nowa” z zespołu,
// zapamiętaną mapę nazwisk, sprawy E18 z importu i wpisy Dziennika. Używane jako przygotuj i posprzataj.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'demo-test';
const OSOBY = ['Anna', 'Ola', 'Marta', 'Karolina Nowa', 'Nina'];

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r).catch(() => ({ affectedRows: 0 }));
  const w = {};
  w.grafik = (await q(`DELETE FROM Term_Grafik WHERE tenant_id = ? AND pracownik IN (?) AND od_daty IS NOT NULL AND od_daty = do_daty AND od_daty BETWEEN '2027-01-01' AND '2027-01-31'`, [T, OSOBY])).affectedRows;
  w.nina = (await q(`DELETE FROM Term_Grafik WHERE tenant_id = ? AND pracownik = 'Nina'`, [T])).affectedRows;
  w.osoba = (await q(`DELETE FROM Pracownicy WHERE tenant_id = ? AND imie IN ('Karolina Nowa', 'Nina')`, [T])).affectedRows;
  w.termPrac = (await q(`DELETE FROM Term_Pracownicy WHERE tenant_id = ? AND pracownik IN ('Karolina Nowa', 'Nina')`, [T])).affectedRows;
  w.mapa = (await q(`DELETE FROM Term_Kadromierz_Mapa WHERE tenant_id = ?`, [T])).affectedRows;
  w.sprawy = (await q(`DELETE FROM Term_Sprawy WHERE tenant_id = ? AND klucz LIKE 'E18:kadromierz:%'`, [T])).affectedRows;
  w.dziennik = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND akcja = 'TERMINARZ: GRAFIK Z KADROMIERZA'`, [T])).affectedRows;
  console.log('sprzątanie:', JSON.stringify(w));
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
