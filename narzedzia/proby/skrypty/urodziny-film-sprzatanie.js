// narzedzia/proby/skrypty/urodziny-film-sprzatanie.js — sprzątanie po próbie „kontakty urodzinowe” (baza IZOLOWANA, demo-test).
// Kasuje wiersze z zasiewu (Grudzień, Styczeń), wpisy dodane w próbie z profilu (Grudzień od czasu zasiewu), wszystkie kontakty
// urodzinowe demo-test od zasiewu, sprzedaż próbną i wpisy Dziennika od zasiewu.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const STAN = path.join(os.tmpdir(), 'estelio-proba-urodziny-film.json');
const T = 'demo-test';

(async () => {
  const stan = fs.existsSync(STAN) ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : null;
  if (!stan) { console.log('sprzątanie: brak pliku stanu — nic nie kasuję'); return; }
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const OD = stan.od;
  const wynik = {};
  wynik.kontakty = (await q(`DELETE FROM Urodziny_Kontakty WHERE tenant_id = ? AND (id LIKE 'FILM-UK-%' OR data_zdarzenia >= ? OR wpis_id LIKE 'FILM-UR-%')`, [T, OD])).affectedRows;
  wynik.grudzien = (await q(`DELETE FROM \`Grudzień\` WHERE tenant_id = ? AND (id LIKE 'FILM-UR-%' OR utworzono_w >= ?)`, [T, OD])).affectedRows;
  wynik.styczen = (await q(`DELETE FROM \`Styczeń\` WHERE tenant_id = ? AND (id LIKE 'FILM-UR-%' OR utworzono_w >= ?)`, [T, OD])).affectedRows;
  wynik.sprzedaz = (await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'FILM-UR-SPRZ-%'`, [T])).affectedRows;
  wynik.dziennik = (await q(`DELETE FROM Logi WHERE tenant_id = ? AND data_zdarzenia >= ?`, [T, OD])).affectedRows;
  const [[g]] = await c.query(`SELECT COUNT(*) n FROM \`Grudzień\` WHERE tenant_id = ?`, [T]);
  const [[s]] = await c.query(`SELECT COUNT(*) n FROM \`Styczeń\` WHERE tenant_id = ?`, [T]);
  const [[k]] = await c.query(`SELECT COUNT(*) n FROM Urodziny_Kontakty WHERE tenant_id = ?`, [T]);
  console.log(`sprzątanie: ${JSON.stringify(wynik)}; zostało: Grudzień ${g.n}, Styczeń ${s.n}, kontaktów ${k.n} (wszystkie powinny być 0)`);
  fs.unlinkSync(STAN);
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
