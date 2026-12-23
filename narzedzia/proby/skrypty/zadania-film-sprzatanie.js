// Sprzątanie po filmie „Jak korzystać z Zadań zespołu" (lektor Marek). Baza IZOLOWANA estelio_test:3307.
// Cofa zasiew (osoby, klientka 1017, wizyta 19.11, archiwizacja zadań dema) i usuwa zadania założone w filmie
// (utworzone przez Patrycję: A, B, szablon C i jego poniedziałkową instancję) razem z podtabelami, historią i komentarzami.
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.zadania-film-stan.json');
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 40000).unref();

(async () => {
  const stan = fs.existsSync(STAN) ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : { osoby: ['Patrycja', 'Ania', 'Zosia', 'Lena'], klientka: '1017', zarchiwizowane: [], wizyta: null };

  // zadania z filmu (autor Patrycja) + instancje jej szablonów
  const film = await q("SELECT id FROM zadania WHERE tenant_id = ? AND (utworzone_przez = 'Patrycja' OR parent_powtarzajacy_id IN (SELECT id FROM (SELECT id FROM zadania WHERE tenant_id = ? AND utworzone_przez = 'Patrycja') x))", [T, T]);
  for (const z of film) {
    for (const tab of ['zadania_historia', 'zadania_komentarze', 'zadania_klienci', 'zadania_kategorie', 'zadania_przypisani', 'zadania_magazyn']) {
      await q(`DELETE FROM ${tab} WHERE tenant_id = ? AND id_zadania = ?`, [T, z.id]);
    }
    await q('DELETE FROM zadania WHERE tenant_id = ? AND id = ?', [T, z.id]);
  }

  // zadania dema z powrotem do aktywnych
  let przywrocone = 0;
  for (const id of stan.zarchiwizowane || []) {
    const r = await q("UPDATE zadania SET status = 'AKTYWNE', data_archiwizacji = NULL, kto_zarchiwizowal = NULL WHERE tenant_id = ? AND id = ? AND kto_zarchiwizowal = 'film-zadania'", [T, id]);
    przywrocone += r.affectedRows;
  }

  // wizyta Anny 19.11
  const wiz = await q("SELECT id FROM term_rezerwacje WHERE tenant_id = ? AND (klucz_idem = 'FILMZ-1' OR id_klienta = ?)", [T, stan.klientka || '1017']);
  for (const r of wiz) {
    await q('DELETE FROM term_zajecia WHERE rezerwacja_id = ?', [r.id]);
    await q('DELETE FROM term_pozycje WHERE rezerwacja_id = ?', [r.id]);
    for (const tab of ['term_historia', 'term_operacje', 'term_sprawy']) await q(`DELETE FROM ${tab} WHERE tenant_id = ? AND rezerwacja_id = ?`, [T, r.id]).catch(() => {});
    await q('DELETE FROM term_rezerwacje WHERE id = ?', [r.id]);
  }

  // klientka i osoby
  await q('DELETE FROM klienci WHERE tenant_id = ? AND id_klienta = ?', [T, stan.klientka || '1017']);
  for (const imie of stan.osoby || []) await q('DELETE FROM użytkownicy WHERE tenant_id = ? AND TRIM(imie_login) = ?', [T, imie]);

  if (fs.existsSync(STAN)) fs.unlinkSync(STAN);
  const [n] = await q("SELECT COUNT(*) n FROM zadania WHERE tenant_id = ? AND status = 'AKTYWNE'", [T]);
  console.log(`posprzątane: zadania filmu ${film.length}, przywrócone zadania dema ${przywrocone}, wizyty ${wiz.length}, osoby ${(stan.osoby || []).length}; aktywnych zadań w demie: ${n.n}`);
  db.end();
})().catch((e) => { console.error('BŁĄD sprzątania: ' + e.message); process.exit(1); });
