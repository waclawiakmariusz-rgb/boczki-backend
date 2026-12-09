// narzedzia/kadromierz-przyklad.js — tworzy przykładowy eksport z Kadromierza (ten sam układ kolumn, co prawdziwy plik „Zmiany”)
// z wymyślonymi osobami dema. Wynik: tests/fixtures/kadromierz-demo.xls (xlsx pod nazwą .xls, jak w Kadromierzu).
// Do testów i prób — bez danych prawdziwych pracowników.
//
// Użycie:
//   node narzedzia/kadromierz-przyklad.js                       → jeden miesiąc (2027-01) do kadromierz-demo.xls
//   node narzedzia/kadromierz-przyklad.js 2027-01 2027-02       → dwa miesiące do kadromierz-demo-2mce.xls (9.12.2026)
'use strict';
const fs = require('fs');
const path = require('path');
const { zbudujXlsx } = require('../tests/helpers/xlsx-prosty');

const MIESIACE = process.argv.slice(2).filter((x) => /^\d{4}-\d{2}$/.test(x));
if (!MIESIACE.length) MIESIACE.push('2027-01');
const naglowek = ['Data', 'Pracownik', 'Stanowisko', 'Lokalizacja', 'Start', 'Koniec', 'Suma Godzin', 'Typ zdarzenia'];
const wiersze = [naglowek];
const godzin = (od, do_) => (((+do_.slice(0, 2) * 60 + +do_.slice(3)) - (+od.slice(0, 2) * 60 + +od.slice(3))) / 60).toFixed(2);
const dodaj = (miesiac, dzien, kto, od, do_, typ = 'Praca') => wiersze.push([`${miesiac}-${String(dzien).padStart(2, '0')}`, kto, 'Obsługa klienta', 'Salon demo', od, do_, godzin(od, do_), typ]);

// Anna: pon–pt rano; Ola: wt–sob popołudnia; Karolina Nowa (nie ma jej w Estelio): soboty; Marta: urlop 12–16 (nie „Praca” → wolne).
for (const MIESIAC of MIESIACE) {
  const [R, M] = MIESIAC.split('-').map(Number);
  const ile = new Date(Date.UTC(R, M, 0)).getUTCDate();
  for (let d = 1; d <= ile; d++) {
    const dow = new Date(Date.UTC(R, M - 1, d)).getUTCDay(); // 0 = niedziela
    if (dow >= 1 && dow <= 5) dodaj(MIESIAC, d, 'Anna Testowa', '08:50', '15:00');
    if (dow >= 2 && dow <= 6) dodaj(MIESIAC, d, 'Ola Testowa', '14:00', '20:15');
    if (dow === 6) dodaj(MIESIAC, d, 'Karolina Nowa', '08:50', '16:15');
    if (dow >= 1 && dow <= 5 && !(d >= 12 && d <= 16)) dodaj(MIESIAC, d, 'Marta Testowa', '10:00', '18:00');
    if (dow >= 1 && dow <= 5 && d >= 12 && d <= 16) dodaj(MIESIAC, d, 'Marta Testowa', '00:00', '00:00', 'Urlop');
  }
  // Anna ma w jeden dzień dwie zmiany (przerwa w środku) — Terminarz ma dostać dwa przedziały.
  if (MIESIAC === MIESIACE[0]) dodaj(MIESIAC, 7, 'Anna Testowa', '16:00', '18:00');
}

const nazwa = MIESIACE.length > 1 ? 'kadromierz-demo-2mce.xls' : 'kadromierz-demo.xls';
const cel = path.join(__dirname, '..', 'tests', 'fixtures', nazwa);
fs.mkdirSync(path.dirname(cel), { recursive: true });
fs.writeFileSync(cel, zbudujXlsx(wiersze, 'Zmiany'));
console.log(`zapisano ${cel}: ${wiersze.length - 1} wierszy, miesiące ${MIESIACE.join(', ')}`);
