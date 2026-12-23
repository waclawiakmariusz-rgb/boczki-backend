// Zasiew przed filmem 60 s „Od nowego kosmetyku do kontroli magazynu" (demo-test, baza IZOLOWANA).
//
// Brief wymaga, żeby marka „Marka Demo" JUŻ istniała w środowisku (film tylko ją wybiera,
// nie zakłada), a „Maska łagodząca" leżała w magazynie przed początkiem filmu — ma ilustrować
// krótki termin, nie proces przyjęcia. Zasiew dokłada jedno i drugie i upewnia się, że
// głównego produktu („Krem nawilżający 50 ml") jeszcze nie ma: film pokazuje jego narodziny.
//
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';

const MARKA = 'Marka Demo';
const PRODUKT_GLOWNY = 'Krem nawilżający 50 ml';
const PRODUKT_TLA = 'Tonik oczyszczający 200 ml'; // tylko po to, żeby marka była na liście firm
const MASKA = 'Maska łagodząca';
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 20000).unref();

(async () => {
  // 1. marka musi istnieć, zanim film ją wybierze
  await q('DELETE FROM slownik WHERE tenant_id = ? AND firma = ?', [T, MARKA]);
  await q(
    'INSERT INTO slownik (id, tenant_id, firma, model, cena_detal, utworzono_w) VALUES (?, ?, ?, ?, ?, NOW())',
    ['FILM60-TLO', T, MARKA, PRODUKT_TLA, 95.0]
  );

  // 2. główny produkt ma NIE istnieć — film pokazuje jego dodanie
  await q('DELETE FROM slownik WHERE tenant_id = ? AND model = ?', [T, PRODUKT_GLOWNY]);
  await q('DELETE FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu LIKE ?', [T, '%' + PRODUKT_GLOWNY + '%']);

  // 3. produkt drugoplanowy: leży w magazynie od wcześniej, 30 dni do końca terminu
  //    (data demo z briefu: 12.11.2026 → termin 12.12.2026)
  await q('DELETE FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu = ?', [T, MASKA]);
  await q(
    `INSERT INTO Magazyn (id, tenant_id, nazwa_produktu, typ, ilosc, min, jednostka, data_waznosci, cena_netto, cena_brutto, kategoria, kto_dodal, data_dodania)
     VALUES (?, ?, ?, 'Pielęgnacja twarzy', 3, 2, 'szt.', '2026-12-12', 86, 129, 'Detal', 'Ola', DATE_SUB(CURDATE(), INTERVAL 40 DAY))`,
    ['FILM60-MASKA', T, MASKA]
  );

  console.log('zasiane: marka „' + MARKA + '" (z produktem tła) oraz „' + MASKA + '" 3 szt. do 12.12.2026');
  console.log(JSON.stringify({ ZASIANE: 2 }));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
