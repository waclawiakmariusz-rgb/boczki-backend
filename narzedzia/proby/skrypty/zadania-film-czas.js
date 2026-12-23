// Czas w historii filmu „Jak korzystać z Zadań zespołu". Baza IZOLOWANA estelio_test:3307.
//
// Przeglądarka w próbach ma zegar przesunięty na piątek 13.11 / poniedziałek 16.11.2026 (dataSymulowana), ale serwer
// i baza zapisują prawdziwy czas (NOW()). Ten skrypt po każdej próbie przestawia znaczniki czasu zapisów na chwile
// z historii filmu, żeby to, co widać na ekranie (historia prób, kolumna „Wykonanie"), zgadzało się z opowieścią.
// Zmienia TYLKO wiersze założone w filmie (autor Patrycja i ich instancje). Dodatkowo tryb `instancja` zakłada
// poniedziałkowe zadanie z szablonu C tak, jak zrobiłby to serwer w poniedziałek (routes/zadania.js, materializujWzorce):
// dziś nie jest poniedziałek, więc serwer go nie założy, a próba Zosi musi je zobaczyć.
//
//   node narzedzia/proby/skrypty/zadania-film-czas.js instancja   # po próbie Patrycji: poniedziałkowe C + daty założenia
//   node narzedzia/proby/skrypty/zadania-film-czas.js po-zosi     # wykonanie C 16.11 08:55, komentarz 08:54
//   node narzedzia/proby/skrypty/zadania-film-czas.js po-marcie   # próba Marty 16.11 10:02
//   node narzedzia/proby/skrypty/zadania-film-czas.js po-ani      # rozmowa Ani i zamknięcie B 16.11 15:05
const path = require('path');
const { randomUUID } = require('crypto');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const TRYB = process.argv[2];
setTimeout(() => { console.error('TIMEOUT'); process.exit(1); }, 30000).unref();

const A = 'Sprawdź dostawę ręczników';
const B = 'Oddzwoń do Anny w sprawie endermologii';
const C = 'Umyj półki w szafce z ręcznikami';

(async () => {
  if (TRYB === 'instancja') {
    const [sz] = await q("SELECT * FROM zadania WHERE tenant_id = ? AND tytul = ? AND is_szablon = 1 AND utworzone_przez = 'Patrycja'", [T, C]);
    if (!sz) throw new Error('brak szablonu C');
    const jest = await q('SELECT id FROM zadania WHERE tenant_id = ? AND parent_powtarzajacy_id = ?', [T, sz.id]);
    if (jest.length) throw new Error('instancja C już istnieje');
    const id = randomUUID();
    await q(
      `INSERT INTO zadania (id, tenant_id, data_utworzenia, utworzone_przez, przypisane_do, tytul, opis, kategoria, priorytet, deadline, status, id_klienta, klient_nazwa, parent_powtarzajacy_id, is_szablon, rodzaj, telefon, kontakt_typ, kontakt_id, kontakt_nazwa)
       VALUES (?, ?, '2026-11-16 00:05:00', ?, ?, ?, ?, ?, ?, '2026-11-16 09:00:00', 'AKTYWNE', ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      [id, T, sz.utworzone_przez, sz.przypisane_do, sz.tytul, sz.opis, sz.kategoria, sz.priorytet, sz.id_klienta, sz.klient_nazwa, sz.id, sz.rodzaj || 'DO_ZROBIENIA', sz.telefon, sz.kontakt_typ, sz.kontakt_id, sz.kontakt_nazwa]
    );
    await q('INSERT INTO zadania_kategorie (id, tenant_id, id_zadania, kategoria) SELECT UUID(), tenant_id, ?, kategoria FROM zadania_kategorie WHERE tenant_id = ? AND id_zadania = ?', [id, T, sz.id]);
    await q('INSERT INTO zadania_przypisani (id, tenant_id, id_zadania, przypisany) SELECT UUID(), tenant_id, ?, przypisany FROM zadania_przypisani WHERE tenant_id = ? AND id_zadania = ?', [id, T, sz.id]);
    // daty założenia: piątek 13.11 po 15:00 (kolejno A, B, C)
    const r1 = await q("UPDATE zadania SET data_utworzenia = '2026-11-13 15:04:00' WHERE tenant_id = ? AND tytul = ? AND utworzone_przez = 'Patrycja'", [T, A]);
    const r2 = await q("UPDATE zadania SET data_utworzenia = '2026-11-13 15:07:00' WHERE tenant_id = ? AND tytul = ? AND utworzone_przez = 'Patrycja'", [T, B]);
    const r3 = await q("UPDATE zadania SET data_utworzenia = '2026-11-13 15:10:00' WHERE tenant_id = ? AND tytul = ? AND is_szablon = 1 AND utworzone_przez = 'Patrycja'", [T, C]);
    console.log(`instancja C na 16.11 09:00 założona (${id}); daty założenia A/B/C: ${r1.affectedRows}/${r2.affectedRows}/${r3.affectedRows}`);
  } else if (TRYB === 'po-zosi') {
    const r = await q("UPDATE zadania SET data_wykonania = '2026-11-16 08:55:00' WHERE tenant_id = ? AND tytul = ? AND is_szablon = 0 AND status = 'WYKONANE' AND wykonane_przez = 'Zosia'", [T, C]);
    const k = await q("UPDATE zadania_komentarze SET data_utworzenia = '2026-11-16 08:54:00' WHERE tenant_id = ? AND autor = 'Zosia' AND tresc LIKE 'Półki umyte%'", [T]);
    console.log(`wykonanie C: ${r.affectedRows}, komentarz Zosi: ${k.affectedRows}`);
  } else if (TRYB === 'po-marcie') {
    // TYLKO wpis przy zadaniu B z filmu (pierwsze uruchomienie 12.11 bez tego warunku dotknęło 4 wpisy demo-stat Marty — patrz SOURCE_NOTES)
    const h = await q("UPDATE zadania_historia SET data = '2026-11-16 10:02:00' WHERE tenant_id = ? AND typ = 'WYNIK' AND wynik = 'NIE_ODEBRALA' AND autor = 'Marta' AND id_zadania IN (SELECT id FROM zadania WHERE tenant_id = ? AND tytul = ? AND utworzone_przez = 'Patrycja')", [T, T, B]);
    console.log(`próba Marty: ${h.affectedRows}`);
  } else if (TRYB === 'po-ani') {
    const h = await q("UPDATE zadania_historia SET data = '2026-11-16 15:05:00' WHERE tenant_id = ? AND typ = 'WYNIK' AND wynik = 'UMOWIONA' AND autor = 'Ania' AND id_zadania IN (SELECT id FROM zadania WHERE tenant_id = ? AND tytul = ? AND utworzone_przez = 'Patrycja')", [T, T, B]);
    const r = await q("UPDATE zadania SET data_wykonania = '2026-11-16 15:05:00' WHERE tenant_id = ? AND tytul = ? AND status = 'WYKONANE' AND wykonane_przez = 'Ania'", [T, B]);
    console.log(`rozmowa Ani: ${h.affectedRows}, zamknięcie B: ${r.affectedRows}`);
  } else {
    throw new Error('tryb: instancja | po-zosi | po-marcie | po-ani');
  }
  db.end();
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
