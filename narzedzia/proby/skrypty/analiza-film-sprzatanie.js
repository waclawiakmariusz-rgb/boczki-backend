// Sprzątanie po filmie „Analiza: PODSTAWOWE”. Baza IZOLOWANA estelio_test:3307.
// Usuwa wszystkie wiersze filmu z Sprzedaz, Platnosci, Zadatki, Koszty, Koszty_Szczegoly (salon demo-test),
// przywraca kopię z tabel film_an_bak_* (albo z pliku stanu, gdy tabel brak), usuwa dodane klientki
// i kasuje tabele kopii oraz plik stanu.
'use strict';
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.analiza-film-stan.json');
const TABELE = ['Sprzedaz', 'Platnosci', 'Zadatki', 'Koszty', 'Koszty_Szczegoly'];
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 120000).unref();

(async () => {
  if (!fs.existsSync(STAN)) throw new Error('Brak pliku stanu ' + STAN + ' — nie ma czego sprzątać');
  const stan = JSON.parse(fs.readFileSync(STAN, 'utf8'));
  const istnieje = async (t) => (await q(`SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND LOWER(table_name) = ?`, [t.toLowerCase()]))[0].n > 0;

  for (const t of TABELE) {
    const r = await q(`DELETE FROM ${t} WHERE tenant_id = ?`, [T]);
    const bak = 'film_an_bak_' + t.toLowerCase();
    let przywrocone = 0;
    if (await istnieje(bak)) {
      const ins = await q(`INSERT INTO ${t} SELECT * FROM ${bak}`);
      przywrocone = ins.affectedRows;
      await q(`DROP TABLE ${bak}`);
    } else if (stan.kopia && stan.kopia[t] && stan.kopia[t].length) {
      const rows = stan.kopia[t];
      const kol = Object.keys(rows[0]);
      for (let i = 0; i < rows.length; i += 300) {
        await q(`INSERT INTO ${t} (${kol.map((k) => '`' + k + '`').join(', ')}) VALUES ?`, [rows.slice(i, i + 300).map((r) => kol.map((k) => r[k]))]);
      }
      przywrocone = rows.length;
    }
    console.log(`${t}: usunięto ${r.affectedRows}, przywrócono ${przywrocone}`);
  }
  if (stan.noweKlientki && stan.noweKlientki.length) {
    const r = await q(`DELETE FROM Klienci WHERE tenant_id = ? AND id IN (?)`, [T, stan.noweKlientki]);
    console.log(`Klienci: usunięto ${r.affectedRows} dodanych klientek`);
  }
  // wpisy dziennika zdarzeń z okna filmu (edycja sprzedaży Katarzyny) — zostają: to prawdziwa historia bazy testowej
  fs.unlinkSync(STAN);
  console.log('SPRZĄTANIE GOTOWE — plik stanu usunięty');
  db.end();
})().catch((e) => { console.error('BŁĄD SPRZĄTANIA: ' + e.message); db.end(); process.exit(1); });
