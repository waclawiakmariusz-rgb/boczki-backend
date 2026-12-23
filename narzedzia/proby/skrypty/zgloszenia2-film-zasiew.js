// Zasiew do filmu „Zgłoszenia w Estelio — prośba, problem i odpowiedź" (wersja z PRAWDZIWYMI historiami, lektor Marek).
// Salon demo-test, baza IZOLOWANA estelio_test:3307. Odmawia pracy gdziekolwiek indziej.
//
// Nikogo nie dodaje — bohaterką jest Marta (recepcja), która już jest w demie (PIN 3333). Jedyne, co robi:
// stare zgłoszenia testowe salonu demo-test („Próba kandydata …") CHOWA na czas zdjęć (tenant_id → demo-test__film),
// żeby lista pokazywała wyłącznie trzy sprawy z filmu; sprzątanie je przywraca. Zgłoszenia A, B, C i dopisek Marty
// powstają w filmie przez PRAWDZIWY formularz (próby zgloszenia2-film-*.json); odpowiedzi Estelio dopisuje
// zgloszenia2-film-krok.js dokładnie tak, jak robi to /api/admin/tickety/odpowiedz.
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
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 30000).unref();

(async () => {
  if (fs.existsSync(STAN)) throw new Error('Jest plik stanu z poprzedniego zasiewu — najpierw uruchom zgloszenia2-film-sprzatanie.js');
  const marta = await q('SELECT rola, haslo_pin FROM użytkownicy WHERE tenant_id = ? AND TRIM(imie_login) = ?', [T, 'Marta']);
  if (!marta.length || marta[0].rola !== 'recepcja') throw new Error('W demie nie ma Marty z rolą recepcja');
  const stan = { schowane: [], tickety: {}, start: new Date().toISOString() };
  const stare = await q('SELECT id FROM zgloszenia_tickety WHERE tenant_id = ?', [T]);
  for (const t of stare) {
    await q('UPDATE zgloszenia_tickety SET tenant_id = ? WHERE id = ?', [SCHOWEK, t.id]);
    await q('UPDATE zgloszenia_komentarze SET tenant_id = ? WHERE ticket_id = ? AND tenant_id = ?', [SCHOWEK, t.id, T]);
    await q('UPDATE zgloszenia_zalaczniki SET tenant_id = ? WHERE ticket_id = ? AND tenant_id = ?', [SCHOWEK, t.id, T]);
    stan.schowane.push(t.id);
  }
  fs.writeFileSync(STAN, JSON.stringify(stan, null, 2));
  console.log(`zasiew: Marta (recepcja, PIN ${marta[0].haslo_pin}) jest w demie; schowane zgłoszenia testowe: ${stan.schowane.join(', ') || 'brak'}`);
  console.log('lista Zgłoszeń salonu demo-test jest teraz pusta — gotowa do historii A, B i C');
  db.end();
})().catch((e) => { console.error('BŁĄD ZASIEWU:', e.message); db.end(); process.exit(1); });
