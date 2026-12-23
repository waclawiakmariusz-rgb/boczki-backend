// Zasiew do reprodukcji ticketu #25 (przycisk „Edytuj zadanie” na Pulpicie nic nie robi).
// Baza IZOLOWANA estelio_test:3307, salon demo-test. Odmawia pracy gdziekolwiek indziej.
// Wstawia: szablon cykliczny założony przez Olę (jak szablon Ani w Boczkach) + zwykłe zadanie Oli.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 20000).unref();

(async () => {
  await q("DELETE FROM Zadania WHERE tenant_id = ? AND (id LIKE 'T25-%' OR parent_powtarzajacy_id LIKE 'T25-%')", [T]);
  await q(
    `INSERT INTO Zadania (id, tenant_id, data_utworzenia, utworzone_przez, przypisane_do, tytul, opis, kategoria, priorytet, status, powtarzaj, powtarzaj_dzien, powtarzaj_co, is_szablon, rodzaj)
     VALUES ('T25-SZABLON', ?, NOW(), 'Ola', 'recepcja', 'T25 szablon: mail z promocją (co miesiąc)', '', 'KLIENT', 'NORMALNY', 'AKTYWNE', 'MIESIECZNIE', 1, 1, 1, 'DO_ZROBIENIA')`,
    [T]
  );
  await q(
    `INSERT INTO Zadania (id, tenant_id, data_utworzenia, utworzone_przez, przypisane_do, tytul, opis, kategoria, priorytet, status, powtarzaj, powtarzaj_co, is_szablon, rodzaj)
     VALUES ('T25-ZWYKLE', ?, NOW(), 'Ola', 'Ola', 'T25 zwykłe zadanie Oli', '', 'INNE', 'NORMALNY', 'AKTYWNE', 'NIE', 1, 0, 'DO_ZROBIENIA')`,
    [T]
  );
  console.log('zasiane: T25-SZABLON (is_szablon=1, miesięcznie) i T25-ZWYKLE');
  db.end();
})().catch((e) => { console.error('BŁĄD zasiewu: ' + e.message); process.exit(1); });
