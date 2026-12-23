// Zasiew do filmu „Zgłoszenia w Estelio — pomysł, problem i rozmowa" (lektor Marek).
// Salon demo-test, baza IZOLOWANA estelio_test:3307. Odmawia pracy gdziekolwiek indziej.
//
// Co przygotowuje:
//  - osobę Kasia (manager, PIN 2222) w tabeli użytkowników — bohaterka historii; Marta (recepcja) już jest w demie,
//  - trzy stare zgłoszenia testowe salonu demo-test („Próba kandydata …") CHOWA na czas zdjęć (tenant_id → demo-test__film),
//    żeby lista pokazywała wyłącznie dwie sprawy z historii; sprzątanie je przywraca.
// Same zgłoszenia A i B oraz dopiski Kasi powstają w filmie przez PRAWDZIWY formularz (próby zgloszenia-film-*.json).
// Odpowiedzi Estelio dopisuje zgloszenia-film-krok.js dokładnie tak, jak robi to /api/admin/tickety/odpowiedz.
// Wszystko, co zmienia, zapisuje do pliku stanu obok, żeby sprzątanie mogło to cofnąć.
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
const STAN = path.join(__dirname, '.zgloszenia-film-stan.json');
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 30000).unref();

(async () => {
  if (fs.existsSync(STAN)) throw new Error('Jest plik stanu z poprzedniego zasiewu — najpierw uruchom zgloszenia-film-sprzatanie.js');
  const stan = { osoby: [], schowane: [], tickety: [] };

  // 1. Kasia — managerka z historii (PIN jawny jak w całym demie; routes/users.js porównuje tekstowo)
  const jest = await q('SELECT id FROM użytkownicy WHERE tenant_id = ? AND TRIM(imie_login) = ?', [T, 'Kasia']);
  if (jest.length) throw new Error('W demie już jest osoba Kasia');
  await q('INSERT INTO użytkownicy (id, tenant_id, imie_login, haslo_pin, rola) VALUES (UUID(), ?, ?, ?, ?)', [T, 'Kasia', '2222', 'manager']);
  stan.osoby.push('Kasia');

  // 2. stare zgłoszenia testowe → schowek na czas zdjęć
  const stare = await q('SELECT id FROM zgloszenia_tickety WHERE tenant_id = ?', [T]);
  for (const t of stare) {
    await q('UPDATE zgloszenia_tickety SET tenant_id = ? WHERE id = ?', [SCHOWEK, t.id]);
    await q('UPDATE zgloszenia_komentarze SET tenant_id = ? WHERE ticket_id = ? AND tenant_id = ?', [SCHOWEK, t.id, T]);
    await q('UPDATE zgloszenia_zalaczniki SET tenant_id = ? WHERE ticket_id = ? AND tenant_id = ?', [SCHOWEK, t.id, T]);
    stan.schowane.push(t.id);
  }

  fs.writeFileSync(STAN, JSON.stringify(stan, null, 2));
  console.log(`zasiew: Kasia (manager, PIN 2222) dodana; schowane zgłoszenia testowe: ${stan.schowane.join(', ') || 'brak'}`);
  console.log('lista Zgłoszeń salonu demo-test jest teraz pusta — gotowa do historii A i B');
  db.end();
})().catch((e) => { console.error('BŁĄD ZASIEWU:', e.message); db.end(); process.exit(1); });
