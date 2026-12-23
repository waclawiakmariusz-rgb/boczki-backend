// Sprzątanie po filmie „Zgłoszenia w Estelio — prośba, problem i odpowiedź": usuwa zgłoszenia A, B, C (numery z pliku stanu)
// z komentarzami, załącznikami i wpisami dziennika maili, przywraca schowane zgłoszenia testowe salonu demo-test.
// Marta jest prawdziwą osobą dema — zostaje. Baza IZOLOWANA estelio_test:3307.
//   node narzedzia/proby/skrypty/zgloszenia2-film-sprzatanie.js
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const SCHOWEK = 'demo-test__film';
const STAN = path.join(__dirname, '.zgloszenia2-film-stan.json');
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 30000).unref();

(async () => {
  if (!fs.existsSync(STAN)) throw new Error('Brak pliku stanu — nie ma czego sprzątać (albo zasiew nie był uruchomiony)');
  const stan = JSON.parse(fs.readFileSync(STAN, 'utf8'));
  // 1. zgłoszenia filmu: zapamiętane numery + ewentualne zgłoszenia Marty założone po zasiewie (nieudane próby)
  const zapam = Object.values(stan.tickety || {});
  const pozniejsze = await q(`SELECT id FROM zgloszenia_tickety WHERE tenant_id = ? AND TRIM(pracownik) = 'Marta' AND utworzono_w >= ?`, [T, stan.start.replace('T', ' ').slice(0, 19)]).catch(() => []);
  const film = [...new Set([...zapam, ...pozniejsze.map((r) => r.id)])];
  for (const id of film) {
    await q('DELETE FROM zgloszenia_zalaczniki WHERE ticket_id = ? AND tenant_id = ?', [id, T]);
    await q('DELETE FROM zgloszenia_komentarze WHERE ticket_id = ? AND tenant_id = ?', [id, T]);
    await q('DELETE FROM zgloszenia_tickety WHERE id = ? AND tenant_id = ?', [id, T]);
  }
  const dz = film.length ? await q(`DELETE FROM maile_admin_log WHERE tenant_id = ? AND ticket_id IN (${film.map(() => '?').join(',')})`, [T, ...film]).catch(() => ({ affectedRows: 0 })) : { affectedRows: 0 };
  // 2. schowane zgłoszenia testowe wracają
  for (const id of stan.schowane || []) {
    await q('UPDATE zgloszenia_tickety SET tenant_id = ? WHERE id = ? AND tenant_id = ?', [T, id, SCHOWEK]);
    await q('UPDATE zgloszenia_komentarze SET tenant_id = ? WHERE ticket_id = ? AND tenant_id = ?', [T, id, SCHOWEK]);
    await q('UPDATE zgloszenia_zalaczniki SET tenant_id = ? WHERE ticket_id = ? AND tenant_id = ?', [T, id, SCHOWEK]);
  }
  const zostalo = await q('SELECT COUNT(*) AS n FROM zgloszenia_tickety WHERE tenant_id = ?', [T]);
  const schowek = await q('SELECT COUNT(*) AS n FROM zgloszenia_tickety WHERE tenant_id = ?', [SCHOWEK]);
  fs.unlinkSync(STAN);
  console.log(`sprzątanie: usunięte zgłoszenia filmu ${film.map((id) => '#' + id).join(', ') || '—'}, wpisów dziennika maili ${dz.affectedRows}`);
  console.log(`przywrócone testowe: ${(stan.schowane || []).length} · zgłoszeń demo-test teraz: ${zostalo[0].n} · w schowku zostało: ${schowek[0].n} (ma być 0)`);
  db.end();
})().catch((e) => { console.error('BŁĄD SPRZĄTANIA:', e.message); db.end(); process.exit(1); });
