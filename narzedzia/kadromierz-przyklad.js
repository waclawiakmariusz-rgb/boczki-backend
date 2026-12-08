// narzedzia/kadromierz-przyklad.js — tworzy przykładowy eksport z Kadromierza (ten sam układ kolumn, co prawdziwy plik „Zmiany”)
// z wymyślonymi osobami dema. Wynik: tests/fixtures/kadromierz-demo.xls (xlsx pod nazwą .xls, jak w Kadromierzu).
// Do testów i prób — bez danych prawdziwych pracowników.
'use strict';
const fs = require('fs');
const path = require('path');
const { zbudujXlsx } = require('../tests/helpers/xlsx-prosty');

const MIESIAC = process.argv[2] || '2027-01';
const [R, M] = MIESIAC.split('-').map(Number);
const ile = new Date(Date.UTC(R, M, 0)).getUTCDate();
const naglowek = ['Data', 'Pracownik', 'Stanowisko', 'Lokalizacja', 'Start', 'Koniec', 'Suma Godzin', 'Typ zdarzenia'];
const wiersze = [naglowek];
const godzin = (od, do_) => (((+do_.slice(0, 2) * 60 + +do_.slice(3)) - (+od.slice(0, 2) * 60 + +od.slice(3))) / 60).toFixed(2);
const dodaj = (dzien, kto, od, do_, typ = 'Praca') => wiersze.push([`${MIESIAC}-${String(dzien).padStart(2, '0')}`, kto, 'Obsługa klienta', 'Salon demo', od, do_, godzin(od, do_), typ]);

// Anna: pon–pt rano; Ola: wt–sob popołudnia; Karolina Nowa (nie ma jej w Estelio): soboty; Marta: urlop 12–16 (nie „Praca” → wolne).
for (let d = 1; d <= ile; d++) {
  const dow = new Date(Date.UTC(R, M - 1, d)).getUTCDay(); // 0 = niedziela
  if (dow >= 1 && dow <= 5) dodaj(d, 'Anna Testowa', '08:50', '15:00');
  if (dow >= 2 && dow <= 6) dodaj(d, 'Ola Testowa', '14:00', '20:15');
  if (dow === 6) dodaj(d, 'Karolina Nowa', '08:50', '16:15');
  if (dow >= 1 && dow <= 5 && !(d >= 12 && d <= 16)) dodaj(d, 'Marta Testowa', '10:00', '18:00');
  if (dow >= 1 && dow <= 5 && d >= 12 && d <= 16) dodaj(d, 'Marta Testowa', '00:00', '00:00', 'Urlop');
}
// Anna ma w jeden dzień dwie zmiany (przerwa w środku) — Terminarz ma dostać dwa przedziały.
dodaj(7, 'Anna Testowa', '16:00', '18:00');

const cel = path.join(__dirname, '..', 'tests', 'fixtures', 'kadromierz-demo.xls');
fs.mkdirSync(path.dirname(cel), { recursive: true });
fs.writeFileSync(cel, zbudujXlsx(wiersze, 'Zmiany'));
console.log(`zapisano ${cel}: ${wiersze.length - 1} wierszy, miesiąc ${MIESIAC}`);
