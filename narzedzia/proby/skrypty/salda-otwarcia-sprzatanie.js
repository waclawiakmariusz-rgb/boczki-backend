// narzedzia/proby/skrypty/salda-otwarcia-sprzatanie.js — sprzątanie po próbie „salda otwarcia” (baza IZOLOWANA, demo-test).
// Kasuje tylko to, co powstało od czasu zasiewu dla Marty Kowalskiej (1001): zadatki, sprzedaż, płatności i wpisy Dziennika.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const STAN = path.join(os.tmpdir(), 'estelio-proba-salda-otwarcia.json');
(async () => {
  const stan = fs.existsSync(STAN) ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : null;
  if (!stan) { console.log('sprzątanie: brak pliku stanu — nic nie kasuję'); return; }
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const T = 'demo-test', OD = stan.od;
  const zad = await q(`SELECT id, kwota, metoda, cel, status, bon FROM Zadatki WHERE tenant_id = ? AND id_klienta = '1001' AND data_wplaty >= ?`, [T, OD]);
  for (const z of zad) console.log('  zadatek próby:', z.id, z.kwota, z.metoda, z.status, 'bon=' + z.bon, '—', String(z.cel).slice(0, 80));
  const spr = await q(`SELECT id, zabieg, kwota, platnosc, data_waznosci FROM Sprzedaz WHERE tenant_id = ? AND id_klienta = '1001' AND data_sprzedazy >= ?`, [T, OD]);
  for (const s of spr) console.log('  sprzedaż próby:', s.id, s.zabieg, s.kwota, s.platnosc, 'ważność', s.data_waznosci);
  const a = (await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND id_klienta = '1001' AND data_wplaty >= ?`, [T, OD])).affectedRows;
  const b = (await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id_klienta = '1001' AND data_sprzedazy >= ?`, [T, OD])).affectedRows;
  const p = (await q(`DELETE FROM Platnosci WHERE tenant_id = ? AND klient = 'Marta Kowalska' AND data_platnosci >= ?`, [T, OD])).affectedRows;
  const l = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND data_zdarzenia >= ?`, [T, OD])).affectedRows;
  let w = 0;
  for (const x of (stan.waznosci || [])) { const d = (x.data_waznosci instanceof Date) ? x.data_waznosci.toISOString().slice(0, 10) : String(x.data_waznosci).slice(0, 10); const r = await q(`UPDATE Sprzedaz SET data_waznosci = ? WHERE tenant_id = ? AND id = ? AND data_waznosci <> ?`, [d, T, x.id, d]); if (r.affectedRows) { w++; console.log('  przywrócono ważność', x.id, '→', d); } }
  const [[z2]] = await c.query(`SELECT COUNT(*) AS n FROM Zadatki WHERE tenant_id = 'demo-test' AND id_klienta = '1001'`);
  const [[s2]] = await c.query(`SELECT COUNT(*) AS n FROM Sprzedaz WHERE tenant_id = 'demo-test' AND id_klienta = '1001'`);
  console.log(`sprzątanie: zadatki ${a}, sprzedaż ${b}, płatności ${p}, dziennik ${l}, przywrócone ważności ${w}; Marta ma teraz zadatków ${z2.n} (przed: ${stan.zadatkiPrzed}), sprzedaży ${s2.n} (przed: ${stan.sprzedazPrzed})`);
  fs.unlinkSync(STAN);
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
