// Zasiew do próby „Moduł Retencji" (salon demo-test, baza IZOLOWANA).
// Moduł pokazuje tylko klientki ze zgodą na kontakt telefoniczny, a w bazie demo takie zgody
// ma garstka osób — lista byłaby pusta i film nie miałby czego pokazać. Dosiewamy zgody dla
// klientek, które MAJĄ historię wizyt, żeby ekran wyglądał jak w prawdziwym salonie.
// Wszystkie dosiane wpisy mają pracownika „PROBA-RETENCJA", więc sprzątanie jest jednoznaczne.
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const { randomUUID } = require('crypto');
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
const ZNACZNIK = 'PROBA-RETENCJA';
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 20000).unref();

(async () => {
  await q('DELETE FROM rejestr_rodo WHERE tenant_id = ? AND pracownik = ?', [T, ZNACZNIK]);
  await q('DELETE FROM Retencja WHERE tenant_id = ? AND pracownik = ?', [T, ZNACZNIK]);

  // klientki z historią wizyt, które jeszcze nie mają wpisu zgody
  const kandydaci = await q(
    `SELECT K.id_klienta, K.imie_nazwisko, COUNT(S.id) AS wizyt, MAX(S.data_sprzedazy) AS ostatnia
       FROM Klienci K
       JOIN Sprzedaz S ON S.tenant_id = K.tenant_id AND S.id_klienta = K.id_klienta
      WHERE K.tenant_id = ?
        AND NOT EXISTS (SELECT 1 FROM rejestr_rodo R WHERE R.tenant_id = K.tenant_id AND R.id_klienta = K.id_klienta)
      GROUP BY K.id_klienta, K.imie_nazwisko
      HAVING wizyt >= 2
      ORDER BY ostatnia DESC
      LIMIT 8`,
    [T]
  );

  let dodane = 0;
  for (const k of kandydaci) {
    await q(
      `INSERT INTO rejestr_rodo (id, tenant_id, klient, data_podpisu, wizerunek, newsletter_sms, kontakt_tel,
                                 newsletter_email, booksy_sms, id_klienta, pracownik)
       VALUES (?, ?, ?, CURDATE(), 'NIE', 'TAK', 'TAK', 'NIE', 'NIE', ?, ?)`,
      [randomUUID(), T, k.imie_nazwisko, k.id_klienta, ZNACZNIK]
    );
    dodane++;
  }
  console.log('zasiane: ' + JSON.stringify({ zgody_na_telefon: dodane, kandydaci: kandydaci.length }));
  db.end();
  process.exit(0);
})().catch(e => { console.error('BŁĄD: ' + e.message); process.exit(1); });
