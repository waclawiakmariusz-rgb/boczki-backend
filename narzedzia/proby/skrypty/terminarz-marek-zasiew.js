// Zasiew do filmu „Jak umówić klientkę i sprawdzić zaplanowane zabiegi" (lektor Marek).
// Salon demo-test, baza IZOLOWANA estelio_test:3307. Odmawia pracy gdziekolwiek indziej.
//
// Kontrakt danych z briefu (Estelio_Remotion_Terminarz_PROMPT.md, §3), dopasowany do dema:
//  - Julia — nowa osoba w zespole (grafik pn–pt 09:00–19:00, sob 09:00–14:00), wykonuje endermologię,
//  - urządzenie id 3 („Endermolog LPG") na czas zdjęć nazywa się „Infinity 1",
//  - usługa DEMO-U-A (Endermologia / 1x, 60 min, bufor po 10) dopuszcza Gabinet 1 i 2, Julię,
//    a bufor dotyczy osoby, gabinetu i sprzętu (w demie stało „po", czego silnik nie rozpoznaje
//    i nie zapisywał żadnych buforów — patrz routes/terminarz-silnik.js:63-83),
//  - klientki Kowalskie: Anna 1017, Karolina 1018, Ewa 1019, Magdalena 1020, Maria 1021;
//    Marta Kowalska 1001 już istnieje w demie,
//  - wizyty z briefu, każda z pozycją i zajętością (plus bufory, jak zapisałby je silnik).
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
const STAN = path.join(__dirname, '.terminarz-marek-stan.json');
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 40000).unref();

const KLIENTKI = [
  ['1017', 'Anna Kowalska', '601 200 317'],
  ['1018', 'Karolina Kowalska', '601 200 318'],
  ['1019', 'Ewa Kowalska', '601 200 319'],
  ['1020', 'Magdalena Kowalska', '601 200 320'],
  ['1021', 'Maria Kowalska', '601 200 321'],
];

// [data, start, minuty, pracownik, id_klienta, usługa, gabinet, urządzenie, obecność, stan, sprzedaż]
const WIZYTY = [
  ['2026-11-05', '10:00', 30, 'Julia', '1020', 'DEMO-U-K1',  null, null, 'przybyl',    'wykonana',    '202611051030'],
  ['2026-11-06', '11:00', 60, 'Julia', '1017', 'DEMO-U-A',   1,    3,    'przybyl',    'wykonana',    '202611061200'],
  ['2026-11-09', '10:00', 60, 'Ola',   '1001', 'DEMO-U-A',   2,    3,    'przybyl',    'wykonana',    '202611091100'],
  ['2026-11-10', '12:00', 60, 'Julia', '1018', 'DEMO-U-A',   1,    3,    'przybyl',    'wykonana',    '202611101300'],
  ['2026-11-11', '13:00', 60, 'Ola',   '1019', 'DEMO-U-A',   2,    3,    'przybyl',    'wykonana',    '202611111400'],
  ['2026-11-13', '14:00', 60, 'Julia', '1021', 'DEMO-U-MAS', null, null, 'oczekiwana', 'zaplanowana', null],
  ['2026-11-13', '15:00', 30, 'Julia', '1020', 'DEMO-U-K1',  null, null, 'oczekiwana', 'zaplanowana', null],
  ['2026-11-13', '15:30', 60, 'Ola',   '1019', 'DEMO-U-A',   2,    3,    'oczekiwana', 'zaplanowana', null], // ← zajmuje Infinity 1 do 16:40
  ['2026-11-14', '10:00', 60, 'Ola',   '1001', 'DEMO-U-A',   2,    3,    'oczekiwana', 'zaplanowana', null],
];

(async () => {
  await posprzatajPoprzedni();

  // 1. konfiguracja — z zapisem stanu sprzed
  const [usl] = await q('SELECT gabinety_json, pracownicy_json, bufor_dotyczy FROM term_uslugi WHERE tenant_id = ? AND usluga_id = ?', [T, 'DEMO-U-A']);
  const [urz] = await q('SELECT nazwa FROM term_zasoby WHERE tenant_id = ? AND id = 3', [T]);
  const stan = { usluga: usl, urzadzenie: urz, wizyty: [], klientki: KLIENTKI.map((k) => k[0]) };
  fs.writeFileSync(STAN, JSON.stringify(stan, null, 1));

  await q("UPDATE term_uslugi SET gabinety_json = '[1,2]', pracownicy_json = '[\"Anna\",\"Ola\",\"Julia\"]', bufor_dotyczy = 'oba' WHERE tenant_id = ? AND usluga_id = 'DEMO-U-A'", [T]);
  await q("UPDATE term_zasoby SET nazwa = 'Infinity 1' WHERE tenant_id = ? AND id = 3", [T]);

  // 2. Julia w zespole + grafik
  await q("INSERT INTO pracownicy (id, tenant_id, imie) VALUES (UUID(), ?, 'Julia')", [T]);
  for (const d of [1, 2, 3, 4, 5]) await q("INSERT INTO term_grafik (tenant_id, pracownik, dzien_tyg, od, do_) VALUES (?, 'Julia', ?, '09:00', '19:00')", [T, d]);
  await q("INSERT INTO term_grafik (tenant_id, pracownik, dzien_tyg, od, do_) VALUES (?, 'Julia', 6, '09:00', '14:00')", [T]);

  // 3. klientki
  for (const [id, nazwa, tel] of KLIENTKI) {
    await q("INSERT INTO klienci (id, tenant_id, id_klienta, imie_nazwisko, telefon, data_rejestracji, status) VALUES (UUID(), ?, ?, ?, ?, NOW(), 'AKTYWNY')", [T, id, nazwa, tel]);
  }
  const klienci = await q('SELECT id_klienta, imie_nazwisko FROM klienci WHERE tenant_id = ?', [T]);
  const nazwa = (id) => (klienci.find((k) => String(k.id_klienta) === String(id)) || {}).imie_nazwisko;
  const cennik = await q("SELECT u.id, u.kategoria, u.wariant, u.cena, t.bufor_po_min FROM uslugi u LEFT JOIN term_uslugi t ON t.tenant_id = u.tenant_id AND t.usluga_id = u.id WHERE u.tenant_id = ?", [T]);

  // 4. wizyty z pozycjami i zajętością
  let i = 0;
  for (const [data, godz, min, prac, idK, uslId, gab, urzId, obecnosc, st, sprz] of WIZYTY) {
    i += 1;
    const u = cennik.find((x) => x.id === uslId);
    if (!u) throw new Error('brak usługi ' + uslId);
    const start = `${data} ${godz}:00`;
    const rez = await q(
      `INSERT INTO term_rezerwacje (tenant_id, id_klienta, klient_nazwa, status, obecnosc, kanal, start, koniec, wersja, klucz_idem, utworzyl, utworzono, sprzedaz_id, usunieta)
       VALUES (?, ?, ?, 'potwierdzona', ?, 'recepcja', ?, DATE_ADD(?, INTERVAL ? MINUTE), 1, ?, 'Ola', NOW(), ?, 0)`,
      [T, idK, nazwa(idK), obecnosc, start, start, min, 'FILMT-' + i, sprz]
    );
    const poz = await q(
      `INSERT INTO term_pozycje (tenant_id, rezerwacja_id, kolejnosc, usluga_id, kategoria, wariant, cena, czas_min, pracownik, start, koniec, gabinet_id, urzadzenie_id, stan, sprzedaz_id, jednostki_wymagane)
       VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL ? MINUTE), ?, ?, ?, ?, 1)`,
      [T, rez.insertId, uslId, u.kategoria, u.wariant, u.cena, min, prac, start, start, min, gab, urzId, st, sprz]
    );
    // zajętość jak zapisałby ją silnik: usługa dla każdego zasobu + bufor „po" (tu dotyczy wszystkich)
    const bufor = uslId === 'DEMO-U-A' ? 10 : 0;
    const zasoby = [['pracownik', prac], ['gabinet', gab], ['urzadzenie', urzId]].filter((z) => z[1]);
    for (const [typ, klucz] of zasoby) {
      await q(`INSERT INTO term_zajecia (tenant_id, rezerwacja_id, pozycja_id, typ_zasobu, klucz, od, do_, powod, aktywne) VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL ? MINUTE), 'usluga', 1)`,
        [T, rez.insertId, poz.insertId, typ, String(klucz), start, start, min]);
      if (bufor) await q(`INSERT INTO term_zajecia (tenant_id, rezerwacja_id, pozycja_id, typ_zasobu, klucz, od, do_, powod, aktywne) VALUES (?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL ? MINUTE), DATE_ADD(?, INTERVAL ? MINUTE), 'bufor', 1)`,
        [T, rez.insertId, poz.insertId, typ, String(klucz), start, min, start, min + bufor]);
    }
    stan.wizyty.push(rez.insertId);
  }
  fs.writeFileSync(STAN, JSON.stringify(stan, null, 1));
  console.log(`zasiane: Julia + grafik, ${KLIENTKI.length} klientek, ${WIZYTY.length} wizyt (FILMT-*), konfiguracja DEMO-U-A i nazwa urządzenia zmienione na czas zdjęć`);
  db.end();
})().catch((e) => { console.error('BŁĄD zasiewu: ' + e.message); process.exit(1); });

async function posprzatajPoprzedni() {
  const stare = await q("SELECT id FROM term_rezerwacje WHERE tenant_id = ? AND (klucz_idem LIKE 'FILMT-%' OR id_klienta IN ('1017','1018','1019','1020','1021'))", [T]);
  for (const r of stare) { await q('DELETE FROM term_zajecia WHERE rezerwacja_id = ?', [r.id]); await q('DELETE FROM term_pozycje WHERE rezerwacja_id = ?', [r.id]); }
  await q("DELETE FROM term_rezerwacje WHERE tenant_id = ? AND (klucz_idem LIKE 'FILMT-%' OR id_klienta IN ('1017','1018','1019','1020','1021'))", [T]);
  await q("DELETE FROM klienci WHERE tenant_id = ? AND id_klienta IN ('1017','1018','1019','1020','1021')", [T]);
  await q("DELETE FROM term_grafik WHERE tenant_id = ? AND pracownik = 'Julia'", [T]);
  await q("DELETE FROM pracownicy WHERE tenant_id = ? AND imie = 'Julia'", [T]);
}
