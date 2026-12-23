// Sprzątanie po próbie „Terminarz — film" (salon demo-test, baza IZOLOWANA).
// Usuwa wyłącznie wizyty zasiane przez terminarz-film-zasiew.js — rozpoznawane po
// kluczu technicznym FILM- w polu klucz_idem, razem z ich pozycjami.
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 20000).unref();

// Wizyta założona NAPRAWDĘ przez formularz w próbie „umawianie” — numer nadaje jej aplikacja,
// więc nie ma klucza FILM-. Rozpoznajemy ją po trzech warunkach naraz: ta klientka, jutrzejszy
// termin i założenie dzisiaj. Trzy warunki, żeby nie ruszyć cudzego wpisu.
const KLIENTKA_PROBY = 'Lena Dąbrowska';

(async () => {
  const zFormularza = await q(
    `SELECT id FROM term_rezerwacje
      WHERE tenant_id = ? AND klient_nazwa = ?
        AND DATE(start) = DATE_ADD(CURDATE(), INTERVAL 1 DAY)
        AND DATE(utworzono) = CURDATE()`,
    [T, KLIENTKA_PROBY]
  );
  for (const r of zFormularza) {
    await q('DELETE FROM term_zajecia WHERE rezerwacja_id = ?', [r.id]);
    await q('DELETE FROM term_pozycje WHERE rezerwacja_id = ?', [r.id]);
    await q('DELETE FROM term_rezerwacje WHERE tenant_id = ? AND id = ?', [T, r.id]);
  }

  const rez = await q("SELECT id FROM term_rezerwacje WHERE tenant_id = ? AND klucz_idem LIKE 'FILM-%'", [T]);
  let pozycje = 0, zajecia = 0;
  for (const r of rez) {
    const z = await q('DELETE FROM term_zajecia WHERE rezerwacja_id = ?', [r.id]);
    zajecia += z.affectedRows;
    const w = await q('DELETE FROM term_pozycje WHERE rezerwacja_id = ?', [r.id]);
    pozycje += w.affectedRows;
  }
  const w = await q("DELETE FROM term_rezerwacje WHERE tenant_id = ? AND klucz_idem LIKE 'FILM-%'", [T]);

  // ślady, które terminarz mógł dopisać przy klikaniu w próbie
  let historia = 'pominięte';
  try {
    const h = await q(
      `DELETE FROM term_historia WHERE tenant_id = ? AND rezerwacja_id NOT IN (SELECT id FROM term_rezerwacje WHERE tenant_id = ?)`,
      [T, T]
    );
    historia = h.affectedRows;
  } catch (e) { /* tabela może mieć inną kolumnę — nie zgadujemy */ }

  console.log('posprzątane: ' + JSON.stringify({ wizyty: w.affectedRows, zFormularza: zFormularza.length, pozycje, zajecia, historia }));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
