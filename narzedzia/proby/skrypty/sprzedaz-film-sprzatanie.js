// Sprzątanie po próbie „Sprzedaż — film" (salon demo-test, baza IZOLOWANA).
// Do posprzątania są dwie rzeczy:
//   1. tło dnia dosiane przez sprzedaz-film-zasiew.js — rozpoznawane po prefiksie id FILM-,
//   2. sprzedaż zarejestrowana NAPRAWDĘ przez formularz w próbie — tej id nadaje aplikacja,
//      więc rozpoznajemy ją po trzech warunkach naraz: klient z próby, dzisiejsza data
//      i komentarz z próby. Trzy warunki, żeby nie ruszyć cudzego wpisu.
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
const KLIENT_PROBY = 'Patrycja Adamczyk';
const KOMENTARZ_PROBY = 'pierwsza wizyta';
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 20000).unref();

(async () => {
  const wynik = {};

  // 1. tło dnia z zasiewu
  wynik.tlo = (await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'FILM-%'`, [T])).affectedRows;

  // 2. sprzedaż zarejestrowana przez formularz w próbie
  wynik.zFormularza = (await q(
    `DELETE FROM Sprzedaz WHERE tenant_id = ? AND klient = ? AND komentarz LIKE ? AND DATE(data_sprzedazy) = CURDATE()`,
    [T, KLIENT_PROBY, KOMENTARZ_PROBY + '%']
  )).affectedRows;

  // 3. resztki po starszych biegach próby, gdy znacznikiem był tekst w komentarzu
  wynik.starszeZnaczniki = (await q(
    `DELETE FROM Sprzedaz WHERE tenant_id = ? AND (szczegoly LIKE '%PROBA-FILM%' OR komentarz LIKE '%PROBA-FILM%')`, [T]
  ).catch(() => ({ affectedRows: 'pominięte' }))).affectedRows;

  try {
    wynik.platnosci = (await q(
      `DELETE FROM Platnosci WHERE tenant_id = ? AND sprzedaz_id NOT IN (SELECT id FROM Sprzedaz WHERE tenant_id = ?)`, [T, T]
    )).affectedRows;
  } catch (e) { wynik.platnosci = 'pominięte'; }

  console.log('posprzątane: ' + JSON.stringify(wynik));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
