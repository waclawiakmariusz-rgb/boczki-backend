// Zasiew przed próbą „Terminarz — film" (salon demo-test, baza IZOLOWANA).
//
// Terminarz testowy jest skonfigurowany (usługi, grafik Anny i Oli, gabinety i urządzenia),
// ale ma po jednej wizycie dziennie — na siatce nie widać wtedy ani kolorów kategorii,
// ani stanów, ani liczników. Ten skrypt wstawia JEDEN pełny dzień pracy salonu, taki,
// jaki opisuje przewodnik /pomoc-terminarz/: różne kategorie zabiegów (czyli różne kolory),
// komplet stanów obsługi i jedna wizyta z notatką.
//
// Wszystkie wizyty mają klucz_idem z prefiksem FILM- i tylko po nim je sprzątamy.
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 25000).unref();

// Dzień ułożony tak, żeby na jednej siatce było widać wszystko, o czym mówi przewodnik:
// od wizyty już rozliczonej, przez trwającą, po zaplanowane; obok nieobecność i spóźnienie.
//   [start, minuty, pracownik, klientka, usługa, obecność, stan pozycji, notatka, gabinet, urządzenie]
const DZIEN = [
  ['08:00', 60, 'Anna', 'Julia Wiśniewska',  'DEMO-U-A',   'przybyl',    'wykonana',    null, 1, 3],
  ['09:30', 60, 'Ola',  'Monika Sikora',     'DEMO-U-MAS', 'przybyl',    'wykonana',    null, 2, null],
  ['10:30', 50, 'Anna', 'Karolina Mazur',    'DEMO-U-MEZ', 'przybyl',    'w_trakcie',   null, 1, null],
  ['11:00', 30, 'Ola',  'Lena Dąbrowska',    'DEMO-U-DEP', 'spozniony',  'zaplanowana', null, 2, null],
  ['11:30', 45, 'Anna', 'Patrycja Adamczyk', 'DEMO-U-FAL', 'oczekiwana', 'zaplanowana', 'prosi o cieplejszy gabinet', 1, null],
  ['12:00', 20, 'Ola',  'Agnieszka Wróbel',  'DEMO-U-K1',  'nieobecny',  'zaplanowana', null, 2, null],
  ['13:00', 45, 'Anna', 'Natalia Krawczyk',  'DEMO-U-OX',  'oczekiwana', 'zaplanowana', null, 1, null],
  ['14:00', 50, 'Ola',  'Beata Pawlak',      'DEMO-U-MEZ', 'oczekiwana', 'zaplanowana', null, 2, null],
  ['15:00', 45, 'Anna', 'Klaudia Szymańska', 'DEMO-U-B',   'oczekiwana', 'zaplanowana', null, 1, 4],
];

// Jedna wizyta JUTRO — wyłącznie po to, żeby dało się pokazać czerwony wynik kompletu.
// Terminarz nie umawia wstecz, więc przeszkoda musi stać w przyszłości: próba zapisania
// czegoś na 12:15 trafia wtedy na zajętą Annę, jej gabinet i jej urządzenie.
const JUTRO = ['12:00', 60, 'Anna', 'Dominika Lis', 'DEMO-U-A', 'oczekiwana', 'zaplanowana', null, 1, 3];

// numer sprzedaży przy pierwszej wizycie — żeby pokazać etykietę „Rozliczona”, a przy
// drugiej (wykonana bez numeru) etykietę „Do rozliczenia”
const SPRZEDAZ_PRZY_PIERWSZEJ = '202611110915';

(async () => {
  await sprzatnij();

  const klienci = await q('SELECT id, imie_nazwisko FROM klienci WHERE tenant_id = ?', [T]);
  const cennik = await q("SELECT id, kategoria, wariant, cena FROM uslugi WHERE tenant_id = ? AND id LIKE 'DEMO-U-%'", [T]);
  const idKlienta = (imie) => (klienci.find((k) => k.imie_nazwisko === imie) || {}).id || null;
  const usluga = (id) => cennik.find((u) => u.id === id);

  let i = 0;
  for (const [godz, minuty, prac, klient, uslugaId, obecnosc, stan, notatka, gabinet, urzadzenie] of [...DZIEN, JUTRO]) {
    i += 1;
    const u = usluga(uslugaId);
    if (!u) throw new Error('brak usługi w cenniku: ' + uslugaId);

    const dzien = i > DZIEN.length ? 'DATE_ADD(CURDATE(), INTERVAL 1 DAY)' : 'CURDATE()';
    const start = `CONCAT(${dzien}, ' ${godz}:00')`;
    const koniec = `DATE_ADD(CONCAT(${dzien}, ' ${godz}:00'), INTERVAL ${minuty} MINUTE)`;
    const sprzedazId = i === 1 ? SPRZEDAZ_PRZY_PIERWSZEJ : null;

    const rez = await q(
      `INSERT INTO term_rezerwacje
         (tenant_id, id_klienta, klient_nazwa, status, obecnosc, kanal, start, koniec, notatka, wersja, klucz_idem, utworzyl, utworzono, sprzedaz_id, usunieta)
       VALUES (?, ?, ?, 'potwierdzona', ?, 'recepcja', ${start}, ${koniec}, ?, 1, ?, 'Ola', NOW(), ?, 0)`,
      [T, idKlienta(klient), klient, obecnosc, notatka, 'FILM-' + i, sprzedazId]
    );

    const poz = await q(
      `INSERT INTO term_pozycje
         (tenant_id, rezerwacja_id, kolejnosc, usluga_id, kategoria, wariant, cena, czas_min, pracownik, start, koniec, gabinet_id, urzadzenie_id, stan, sprzedaz_id, jednostki_wymagane)
       VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ${start}, ${koniec}, ?, ?, ?, ?, 1)`,
      [T, rez.insertId, uslugaId, u.kategoria, u.wariant, u.cena, minuty, prac, gabinet, urzadzenie, stan, sprzedazId]
    );

    // Zajętość siedzi w osobnej tabeli i to JEJ pyta kontrola kompletu przy umawianiu
    // (routes/terminarz.js — Term_Zajecia, aktywne = 1). Siatka rysuje się z pozycji, więc
    // bez tych wierszy wizyta byłaby widoczna na ekranie, ale niewidzialna dla sprawdzania
    // kolizji — i system pokazałby zajęty termin jako wolny.
    const zajete = [['pracownik', prac]];
    if (gabinet) zajete.push(['gabinet', gabinet]);
    if (urzadzenie) zajete.push(['urzadzenie', urzadzenie]);
    for (const [typ, klucz] of zajete) {
      await q(
        `INSERT INTO term_zajecia (tenant_id, rezerwacja_id, pozycja_id, typ_zasobu, klucz, od, do_, powod, aktywne)
         VALUES (?, ?, ?, ?, ?, ${start}, ${koniec}, 'usluga', 1)`,
        [T, rez.insertId, poz.insertId, typ, String(klucz)]
      );
    }
  }

  console.log('zasiane wizyty: ' + (DZIEN.length + 1) + ' (w tym jedna jutro, jako przeszkoda do pokazania konfliktu)');
  console.log(JSON.stringify({ ZASIANE: DZIEN.length + 1 }));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });

async function sprzatnij() {
  const stare = await q("SELECT id FROM term_rezerwacje WHERE tenant_id = ? AND klucz_idem LIKE 'FILM-%'", [T]);
  for (const r of stare) { await q('DELETE FROM term_zajecia WHERE rezerwacja_id = ?', [r.id]); await q('DELETE FROM term_pozycje WHERE rezerwacja_id = ?', [r.id]); }
  await q("DELETE FROM term_rezerwacje WHERE tenant_id = ? AND klucz_idem LIKE 'FILM-%'", [T]);
}
