// Zasiew do próby „Komplet na pierwszą wizytę" (film o drukach dla klientek).
// Salon demo-test, baza IZOLOWANA estelio_test:3307. Odmawia pracy gdziekolwiek indziej.
//
// Film zakłada kategorię i druki NA EKRANIE, więc zasiew tylko sprząta po ewentualnym
// wcześniejszym przebiegu i chowa z kadru pozostałości po dawnych próbach.
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
const KOPIA = path.join(__dirname, '.dokumenty-film-stan.json');
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 20000).unref();

(async () => {
  // pozostałości po dawnych próbach chowamy do Archiwum; sprzątanie przywróci im kategorie
  const wczesniej = fs.existsSync(KOPIA) ? (JSON.parse(fs.readFileSync(KOPIA, 'utf8')).schowane || []) : [];
  const nowe = await q("SELECT id, kategoria FROM raport_magazyn WHERE tenant_id = ? AND nazwa LIKE 'Produkt próbny%' AND kategoria <> 'Archiwum'", [T]);
  for (const r of nowe) await q("UPDATE raport_magazyn SET kategoria = 'Archiwum' WHERE tenant_id = ? AND id = ?", [T, r.id]);
  const schowane = wczesniej.concat(nowe.filter((n) => !wczesniej.some((w) => w.id === n.id)));

  // czysty start: kategoria i druki powstają w filmie
  const druki = await q("DELETE FROM raport_magazyn WHERE tenant_id = ? AND (kategoria LIKE '%Dokumenty dla klientek%' OR nazwa LIKE 'Ankieta — pierwsza wizyta%' OR nazwa LIKE 'Zgoda na zabieg%' OR nazwa LIKE 'Zalecenia po zabiegu%')", [T]);
  const kat = await q("DELETE FROM raport_kategorie WHERE tenant_id = ? AND pelna_sciezka LIKE 'Dokumenty dla klientek%'", [T]);

  fs.writeFileSync(KOPIA, JSON.stringify({ schowane }, null, 1));
  console.log(`zasiane: schowane do Archiwum ${schowane.length}, usunięte stare druki ${druki.affectedRows}, usunięte stare kategorie ${kat.affectedRows}`);
  db.end();
})().catch((e) => { console.error('BŁĄD zasiewu: ' + e.message); process.exit(1); });
