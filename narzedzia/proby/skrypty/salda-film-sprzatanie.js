// narzedzia/proby/skrypty/salda-film-sprzatanie.js — sprzątanie po próbie filmowej „Salda z poprzedniego systemu” (baza IZOLOWANA, demo-test).
// Kasuje tylko to, co powstało od czasu zasiewu dla Marty Kowalskiej (1001) i Dominiki Lis (1003): zadatki, sprzedaż, płatności, wpisy Dziennika;
// przywraca daty ważności pakietów, które istniały przed próbą.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const STAN = path.join(os.tmpdir(), 'estelio-proba-salda-film.json');
const KLIENTKI = { 1001: 'Marta Kowalska', 1003: 'Dominika Lis' };
(async () => {
  const stan = fs.existsSync(STAN) ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : null;
  if (!stan) { console.log('sprzątanie: brak pliku stanu — nic nie kasuję'); return; }
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const T = 'demo-test', OD = stan.od;
  let a = 0, b = 0, p = 0;
  for (const [id, nazwa] of Object.entries(KLIENTKI)) {
    const zad = await q(`SELECT id, kwota, metoda, cel, status, bon FROM Zadatki WHERE tenant_id = ? AND id_klienta = ? AND data_wplaty >= ?`, [T, id, OD]);
    for (const z of zad) console.log('  zadatek próby:', nazwa, z.id, z.kwota, z.metoda, z.status, 'bon=' + z.bon, '—', String(z.cel).slice(0, 70));
    const spr = await q(`SELECT id, zabieg, kwota, platnosc, data_waznosci FROM Sprzedaz WHERE tenant_id = ? AND id_klienta = ? AND data_sprzedazy >= ?`, [T, id, OD]);
    for (const s of spr) console.log('  sprzedaż próby:', nazwa, s.id, s.zabieg, s.kwota, s.platnosc, 'ważność', s.data_waznosci);
    a += (await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND id_klienta = ? AND data_wplaty >= ?`, [T, id, OD])).affectedRows;
    b += (await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id_klienta = ? AND data_sprzedazy >= ?`, [T, id, OD])).affectedRows;
    p += (await q(`DELETE FROM Platnosci WHERE tenant_id = ? AND klient = ? AND data_platnosci >= ?`, [T, nazwa, OD])).affectedRows;
  }
  const l = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND data_zdarzenia >= ?`, [T, OD])).affectedRows;
  let w = 0;
  for (const x of (stan.waznosci || [])) {
    const d = String(x.data_waznosci).slice(0, 10);
    const r = await q(`UPDATE Sprzedaz SET data_waznosci = ? WHERE tenant_id = ? AND id = ? AND data_waznosci <> ?`, [d, T, x.id, d]);
    if (r.affectedRows) { w++; console.log('  przywrócono ważność', x.id, '→', d); }
  }
  const po = {};
  for (const id of Object.keys(KLIENTKI)) {
    const [[z2]] = await c.query(`SELECT COUNT(*) AS n FROM Zadatki WHERE tenant_id = 'demo-test' AND id_klienta = ?`, [id]);
    const [[s2]] = await c.query(`SELECT COUNT(*) AS n FROM Sprzedaz WHERE tenant_id = 'demo-test' AND id_klienta = ?`, [id]);
    po[id] = { zadatki: z2.n, sprzedaz: s2.n };
  }
  console.log(`sprzątanie: zadatki ${a}, sprzedaż ${b}, płatności ${p}, dziennik ${l}, przywrócone ważności ${w}; teraz ${JSON.stringify(po)} (przed: ${JSON.stringify(stan.przed)})`);
  fs.unlinkSync(STAN);
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
