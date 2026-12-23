// Zasiew do filmu „Jak korzystać z Zadań zespołu" (lektor Marek). Salon demo-test, baza IZOLOWANA estelio_test:3307.
// Odmawia pracy gdziekolwiek indziej.
//
// Co przygotowuje (brief Estelio_Remotion_Zadania_Zespolu_PROMPT.md, §4):
//  - osoby z rolami w tabeli użytkowników: Patrycja (manager), Ania (recepcja), Zosia i Lena (praktykantka);
//    Marta (recepcja) już jest w demie,
//  - klientka Anna Kowalska 1017 (601 200 317) — ta sama co w filmie o Terminarzu,
//  - aktywne zadania dema ([demo-stat] i inne) na czas zdjęć ARCHIWIZUJE, żeby lista pokazywała tylko trzy sprawy
//    z filmu; sprzątanie przywraca im status AKTYWNE,
//  - wizytę Anny na endermologię 19.11.2026 16:00 u Oli (Gabinet 1, Infinity 1) — osobna czynność w Terminarzu
//    do sceny S14 („Po zapisaniu wizyty w Terminarzu"), nie skutek zapisania wyniku rozmowy.
// Same zadania A, B i C powstają w filmie przez prawdziwy formularz (próby zadania-film-*.json), nie tutaj.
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
const STAN = path.join(__dirname, '.zadania-film-stan.json');
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 40000).unref();

const OSOBY = [['Patrycja', 'manager', '4444'], ['Ania', 'recepcja', '5555'], ['Zosia', 'praktykantka', '6666'], ['Lena', 'praktykantka', '7777']];
const KLIENTKA = ['1017', 'Anna Kowalska', '601 200 317'];
const WIZYTA = { data: '2026-11-19', godz: '16:00', min: 60, prac: 'Ola', usl: 'DEMO-U-A', gab: 1, urz: 3 };

(async () => {
  if (fs.existsSync(STAN)) throw new Error('Jest plik stanu z poprzedniego zasiewu — najpierw uruchom zadania-film-sprzatanie.js');
  const stan = { osoby: [], klientka: null, zarchiwizowane: [], wizyta: null };

  // 1. osoby z rolami (PIN jawny jak w całym demie — routes/users.js porównuje tekstowo)
  for (const [imie, rola, pin] of OSOBY) {
    const jest = await q('SELECT id FROM użytkownicy WHERE tenant_id = ? AND TRIM(imie_login) = ?', [T, imie]);
    if (jest.length) throw new Error('W demie już jest osoba ' + imie);
    await q('INSERT INTO użytkownicy (id, tenant_id, imie_login, haslo_pin, rola) VALUES (UUID(), ?, ?, ?, ?)', [T, imie, pin, rola]);
    stan.osoby.push(imie);
  }

  // 2. klientka Anna Kowalska 1017
  const jestK = await q('SELECT id FROM klienci WHERE tenant_id = ? AND id_klienta = ?', [T, KLIENTKA[0]]);
  if (jestK.length) throw new Error('Klientka 1017 już istnieje');
  await q("INSERT INTO klienci (id, tenant_id, id_klienta, imie_nazwisko, telefon, data_rejestracji, status) VALUES (UUID(), ?, ?, ?, ?, '2026-10-02 11:20:00', 'AKTYWNY')", [T, ...KLIENTKA]);
  stan.klientka = KLIENTKA[0];

  // 3. aktywne zadania dema → archiwum na czas zdjęć (lista ma pokazywać tylko sprawy z filmu)
  const aktywne = await q("SELECT id FROM zadania WHERE tenant_id = ? AND status = 'AKTYWNE'", [T]);
  for (const z of aktywne) {
    await q("UPDATE zadania SET status = 'ZARCHIWIZOWANE', data_archiwizacji = NOW(), kto_zarchiwizowal = 'film-zadania' WHERE id = ?", [z.id]);
    stan.zarchiwizowane.push(z.id);
  }

  // 4. wizyta Anny 19.11 16:00 (jak zapisałby ją kreator: rezerwacja + pozycja + zajętość + bufor 10 min)
  const [u] = await q('SELECT kategoria, wariant, cena FROM uslugi WHERE tenant_id = ? AND id = ?', [T, WIZYTA.usl]);
  if (!u) throw new Error('brak usługi ' + WIZYTA.usl);
  const start = `${WIZYTA.data} ${WIZYTA.godz}:00`;
  const rez = await q(
    `INSERT INTO term_rezerwacje (tenant_id, id_klienta, klient_nazwa, status, obecnosc, kanal, start, koniec, wersja, klucz_idem, utworzyl, utworzono, sprzedaz_id, usunieta)
     VALUES (?, ?, ?, 'potwierdzona', 'oczekiwana', 'recepcja', ?, DATE_ADD(?, INTERVAL ? MINUTE), 1, 'FILMZ-1', 'Ania', NOW(), NULL, 0)`,
    [T, KLIENTKA[0], KLIENTKA[1], start, start, WIZYTA.min]
  );
  const poz = await q(
    `INSERT INTO term_pozycje (tenant_id, rezerwacja_id, kolejnosc, usluga_id, kategoria, wariant, cena, czas_min, pracownik, start, koniec, gabinet_id, urzadzenie_id, stan, sprzedaz_id, jednostki_wymagane)
     VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL ? MINUTE), ?, ?, 'zaplanowana', NULL, 1)`,
    [T, rez.insertId, WIZYTA.usl, u.kategoria, u.wariant, u.cena, WIZYTA.min, WIZYTA.prac, start, start, WIZYTA.min, WIZYTA.gab, WIZYTA.urz]
  );
  for (const [typ, klucz] of [['pracownik', WIZYTA.prac], ['gabinet', WIZYTA.gab], ['urzadzenie', WIZYTA.urz]]) {
    await q(`INSERT INTO term_zajecia (tenant_id, rezerwacja_id, pozycja_id, typ_zasobu, klucz, od, do_, powod, aktywne) VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL ? MINUTE), 'usluga', 1)`,
      [T, rez.insertId, poz.insertId, typ, String(klucz), start, start, WIZYTA.min]);
    await q(`INSERT INTO term_zajecia (tenant_id, rezerwacja_id, pozycja_id, typ_zasobu, klucz, od, do_, powod, aktywne) VALUES (?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL ? MINUTE), DATE_ADD(?, INTERVAL ? MINUTE), 'bufor', 1)`,
      [T, rez.insertId, poz.insertId, typ, String(klucz), start, WIZYTA.min, start, WIZYTA.min + 10]);
  }
  stan.wizyta = rez.insertId;

  fs.writeFileSync(STAN, JSON.stringify(stan, null, 1));
  console.log(`zasiane: ${stan.osoby.join(', ')}; klientka 1017; ${stan.zarchiwizowane.length} zadań dema odłożonych do archiwum; wizyta Anny 19.11 16:00 (id ${stan.wizyta})`);
  db.end();
})().catch((e) => { console.error('BŁĄD zasiewu: ' + e.message); process.exit(1); });
