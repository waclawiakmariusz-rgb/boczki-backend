// Sprzątanie po filmie „Jak umówić klientkę…" (lektor Marek). Baza IZOLOWANA estelio_test:3307.
// Cofa WSZYSTKO z zasiewu: wizyty FILMT-* i wizytę Anny umówioną w filmie, klientki 1017–1021,
// Julię z grafikiem, konfigurację DEMO-U-A i nazwę urządzenia (z pliku stanu).
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.terminarz-marek-stan.json');
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 40000).unref();

(async () => {
  const stare = await q("SELECT id FROM term_rezerwacje WHERE tenant_id = ? AND (klucz_idem LIKE 'FILMT-%' OR id_klienta IN ('1017','1018','1019','1020','1021'))", [T]);
  for (const r of stare) {
    await q('DELETE FROM term_zajecia WHERE rezerwacja_id = ?', [r.id]);
    await q('DELETE FROM term_pozycje WHERE rezerwacja_id = ?', [r.id]);
    for (const tab of ['term_historia', 'term_operacje', 'term_sprawy']) {
      await q(`DELETE FROM ${tab} WHERE tenant_id = ? AND rezerwacja_id = ?`, [T, r.id]).catch(() => {});
    }
  }
  await q("DELETE FROM term_rezerwacje WHERE tenant_id = ? AND (klucz_idem LIKE 'FILMT-%' OR id_klienta IN ('1017','1018','1019','1020','1021'))", [T]);
  const kl = await q("DELETE FROM klienci WHERE tenant_id = ? AND id_klienta IN ('1017','1018','1019','1020','1021')", [T]);
  await q("DELETE FROM term_grafik WHERE tenant_id = ? AND pracownik = 'Julia'", [T]);
  await q("DELETE FROM term_pracownicy WHERE tenant_id = ? AND pracownik = 'Julia'", [T]).catch(() => {});
  const ju = await q("DELETE FROM pracownicy WHERE tenant_id = ? AND imie = 'Julia'", [T]);

  let konfig = 'bez pliku stanu — konfiguracja nietknięta';
  if (fs.existsSync(STAN)) {
    const s = JSON.parse(fs.readFileSync(STAN, 'utf8'));
    if (s.usluga) await q('UPDATE term_uslugi SET gabinety_json = ?, pracownicy_json = ?, bufor_dotyczy = ? WHERE tenant_id = ? AND usluga_id = ?', [s.usluga.gabinety_json, s.usluga.pracownicy_json, s.usluga.bufor_dotyczy, T, 'DEMO-U-A']);
    if (s.urzadzenie) await q('UPDATE term_zasoby SET nazwa = ? WHERE tenant_id = ? AND id = 3', [s.urzadzenie.nazwa, T]);
    fs.unlinkSync(STAN);
    konfig = 'konfiguracja DEMO-U-A i nazwa urządzenia przywrócone';
  }
  const ile = await q('SELECT COUNT(*) c FROM term_rezerwacje WHERE tenant_id = ? AND usunieta = 0', [T]);
  const kk = await q('SELECT COUNT(*) c FROM klienci WHERE tenant_id = ?', [T]);
  console.log(`posprzątane: wizyty ${stare.length}, klientki ${kl.affectedRows}, Julia ${ju.affectedRows}; ${konfig}; rezerwacji w demie: ${ile[0].c}, klientek: ${kk[0].c}`);
  db.end();
})().catch((e) => { console.error('BŁĄD sprzątania: ' + e.message); process.exit(1); });
