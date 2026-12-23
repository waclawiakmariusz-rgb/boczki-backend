// Zasiew przed próbą „Sprzedaż — film" (salon demo-test, baza IZOLOWANA).
// Dosiewa kilka sprzedaży z DZISIEJSZĄ datą, żeby Podsumowanie Dnia pokazywało realny dzień
// pracy salonu (różne metody płatności, różni sprzedawcy), a nie jedną transakcję z próby.
// Wszystkie wpisy mają id z prefiksem FILM- i tylko po nim je sprzątamy.
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 20000).unref();

// Godzina, klient, zabieg, wariant, kwota, płatność, sprzedawca
const DZIEN = [
  ['09:15:00', 'Julia Wiśniewska',  'Mezoterapia igłowa',        '1x', 450, 'Karta',   'Anna'],
  ['10:40:00', 'Monika Sikora',     'Masaż relaksacyjny 60 min', '1x', 200, 'Gotówka', 'Ola'],
  ['12:20:00', 'Karolina Mazur',    'Fala uderzeniowa',          '1x', 250, 'Przelew', 'Marta'],
  ['14:05:00', 'Lena Dąbrowska',    'Depilacja laserowa — pachy','1x', 120, 'Karta',   'Anna'],
  ['16:30:00', 'Natalia Krawczyk',  'Mezoterapia igłowa',        '1x', 450, 'Karta',   'Marta'],
];

(async () => {
  // najpierw sprzątamy po ewentualnym poprzednim biegu, żeby zasiew się nie dublował
  await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'FILM-%'`, [T]);

  const [k] = [await q('SELECT id, imie_nazwisko FROM klienci WHERE tenant_id = ?', [T])];
  const idKlienta = (imie) => (k.find((x) => x.imie_nazwisko === imie) || {}).id || null;

  let i = 0;
  for (const [godz, klient, zabieg, wariant, kwota, platnosc, sprzedawca] of DZIEN) {
    i += 1;
    await q(
      `INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, szczegoly, status, platnosc, id_klienta)
       VALUES (?, ?, CONCAT(CURDATE(), ' ', ?), ?, ?, ?, ?, ?, 'AKTYWNY', ?, ?)`,
      [`FILM-${i}`, T, godz, klient, zabieg, sprzedawca, kwota, wariant, platnosc, idKlienta(klient)]
    );
  }

  console.log('zasiane sprzedaże: ' + DZIEN.length);
  console.log(JSON.stringify({ ZASIANE: DZIEN.length }));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
