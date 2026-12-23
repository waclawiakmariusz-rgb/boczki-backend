// Zasiew do próby „Papier się nie skończy" (film o materiałach gabinetowych).
// Salon demo-test, baza IZOLOWANA estelio_test:3307. Odmawia pracy gdziekolwiek indziej.
//
// Co robi:
//  1. chowa do Archiwum pozostałości po wcześniejszych próbach („Produkt próbny … (po edycji)”),
//     żeby nie trafiły w kadr; sprzątanie przywraca im dawne kategorie,
//  2. kasuje ewentualny stary wiersz podkładu — film zakłada go od zera przez formularz,
//  3. zakłada drugi produkt z briefu (zalecenia pozabiegowe), bo ten ma istnieć PRZED filmem.
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
const KOPIA = path.join(__dirname, '.materialy-film-stan.json');
const KATEGORIA = 'Inwentaryzacja Tygodniowa > Higieniczne';
const ID_ZALECENIA = 'MAT-ZALECENIA';
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 20000).unref();

(async () => {
  // 1. pozostałości po próbach — do Archiwum, z zapisem dawnych kategorii
  // Przy powtórnym zasiewie nie wolno zgubić dawnych kategorii — lista schowanych tylko rośnie.
  const wczesniej = fs.existsSync(KOPIA) ? (JSON.parse(fs.readFileSync(KOPIA, 'utf8')).schowane || []) : [];
  const nowe = await q("SELECT id, kategoria FROM raport_magazyn WHERE tenant_id = ? AND nazwa LIKE 'Produkt próbny%' AND kategoria <> 'Archiwum'", [T]);
  for (const r of nowe) await q("UPDATE raport_magazyn SET kategoria = 'Archiwum' WHERE tenant_id = ? AND id = ?", [T, r.id]);
  const smiecie = wczesniej.concat(nowe.filter((n) => !wczesniej.some((w) => w.id === n.id)));

  // 2. podkład zakłada sam film
  const stary = await q("DELETE FROM raport_magazyn WHERE tenant_id = ? AND nazwa LIKE '%Podkład higieniczny%'", [T]);

  // 3. drugi produkt — istnieje przed filmem, pojawia się tylko w scenie 7
  await q("DELETE FROM raport_magazyn WHERE tenant_id = ? AND id = ?", [T, ID_ZALECENIA]);
  await q(
    'INSERT INTO Raport_Magazyn (id, tenant_id, kategoria, nazwa, ilosc, `min`, jednostka, data_zmiany, edytowal) VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), ?)',
    [ID_ZALECENIA, T, KATEGORIA, 'Zalecenia pozabiegowe – Endermologia LPG Alliance', 120, 30, 'szt.', 'Zasiew filmu']
  );

  fs.writeFileSync(KOPIA, JSON.stringify({ schowane: smiecie, usunietychPodkladow: stary.affectedRows }, null, 1));
  console.log(`zasiane: schowane do Archiwum ${smiecie.length}, usunięte stare podkłady ${stary.affectedRows}, założone zalecenia 120 szt.`);
  db.end();
})().catch(e => { console.error('BŁĄD zasiewu: ' + e.message); process.exit(1); });
