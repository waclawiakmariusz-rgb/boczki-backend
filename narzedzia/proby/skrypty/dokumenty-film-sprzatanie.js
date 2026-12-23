// Sprzątanie po próbie „Komplet na pierwszą wizytę". Baza IZOLOWANA estelio_test:3307.
// Kasuje kategorię i druki założone w filmie, czyści po nich dziennik i przywraca
// kategorie pozycjom schowanym na czas zdjęć.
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
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 20000).unref();

(async () => {
  let przywrocone = 0;
  if (fs.existsSync(KOPIA)) {
    const zapis = JSON.parse(fs.readFileSync(KOPIA, 'utf8'));
    for (const r of zapis.schowane || []) {
      const w = await q('UPDATE raport_magazyn SET kategoria = ? WHERE tenant_id = ? AND id = ?', [r.kategoria, T, r.id]);
      przywrocone += w.affectedRows;
    }
    fs.unlinkSync(KOPIA);
  }
  const druki = await q("DELETE FROM raport_magazyn WHERE tenant_id = ? AND (kategoria LIKE '%Dokumenty dla klientek%' OR nazwa LIKE 'Ankieta — pierwsza wizyta%' OR nazwa LIKE 'Zgoda na zabieg%' OR nazwa LIKE 'Zalecenia po zabiegu%')", [T]);
  const kat = await q("DELETE FROM raport_kategorie WHERE tenant_id = ? AND pelna_sciezka LIKE 'Dokumenty dla klientek%'", [T]);
  let dziennik = { affectedRows: 0 };
  try {
    dziennik = await q("DELETE FROM raport_logi WHERE tenant_id = ? AND (produkt LIKE 'Ankieta — pierwsza wizyta%' OR produkt LIKE 'Zgoda na zabieg%' OR produkt LIKE 'Zalecenia po zabiegu%')", [T]);
  } catch (e) { dziennik = { affectedRows: -1, blad: e.message }; }
  const ile = await q('SELECT COUNT(*) AS c FROM raport_magazyn WHERE tenant_id = ?', [T]);
  const ileK = await q('SELECT COUNT(*) AS c FROM raport_kategorie WHERE tenant_id = ?', [T]);
  console.log(`posprzątane: przywrócone kategorie ${przywrocone}, usunięte druki ${druki.affectedRows}, usunięte kategorie ${kat.affectedRows}, wpisy dziennika ${dziennik.affectedRows}${dziennik.blad ? ' (' + dziennik.blad + ')' : ''}; pozycji w magazynie: ${ile[0].c}, kategorii: ${ileK[0].c}`);
  db.end();
})().catch((e) => { console.error('BŁĄD sprzątania: ' + e.message); process.exit(1); });
