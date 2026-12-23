// narzedzia/pamiec-sync.js - pamiec Claude o projekcie <-> OneDrive, zeby drugi komputer (DELL) widzial to samo, co HP.
//
// Pamiec Claude lezy POZA gitem: ~/.claude/projects/<klucz-ze-sciezki-projektu>/memory/. Git jej nie przenosi, a sa w niej
// notatki z haslami, wiec na GitHub isc nie moze. Zamiast tego: "koniec-pracy" odklada kopie do OneDrive, "start-pracy"
// dociaga z OneDrive to, co nowsze. Zasady:
//   - porownanie plik po pliku po dacie modyfikacji: wygrywa NOWSZY (w obie strony), data modyfikacji jest zachowywana;
//   - nic nigdy nie jest kasowane - ani lokalnie, ani w chmurze;
//   - brak OneDrive albo brak katalogu pamieci = komunikat, nie blad.
// Uzycie samodzielne: node narzedzia/pamiec-sync.js zapisz | wczytaj   (npm run pamiec-zapisz / pamiec-wczytaj)
// Komunikaty bez polskich ogonkow (konsola Windows nie jest domyslnie w UTF-8).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

// Klucz katalogu w ~/.claude/projects/ powstaje ze sciezki projektu: kazdy znak spoza [A-Za-z0-9] -> '-'.
// C:\Users\aaell\Desktop\aplikacje boczki na bok\... -> C--Users-aaell-Desktop-aplikacje-boczki-na-bok-...
function kluczProjektu(katalogProjektu) {
  return String(katalogProjektu).replace(/[^A-Za-z0-9]/g, '-');
}
function katalogPamieci(katalogProjektu, home) {
  return path.join(home || os.homedir(), '.claude', 'projects', kluczProjektu(katalogProjektu), 'memory');
}
function katalogChmury(katalogProjektu, oneDrive) {
  const od = oneDrive || process.env.OneDrive || path.join(os.homedir(), 'OneDrive');
  return path.join(od, 'Estelio', 'pamiec-claude', kluczProjektu(katalogProjektu), 'memory');
}

function listaPlikow(katalog, baza) {
  const wynik = [];
  if (!fs.existsSync(katalog)) return wynik;
  for (const wpis of fs.readdirSync(katalog, { withFileTypes: true })) {
    const pelna = path.join(katalog, wpis.name);
    const wzgledna = baza ? path.join(baza, wpis.name) : wpis.name;
    if (wpis.isDirectory()) wynik.push(...listaPlikow(pelna, wzgledna));
    else if (wpis.isFile()) wynik.push(wzgledna);
  }
  return wynik;
}

// Kopiuje z `zrodlo` do `cel` tylko pliki, ktorych w celu nie ma albo sa starsze (data modyfikacji). Zachowuje mtime.
function kopiujNowsze(zrodlo, cel) {
  const skopiowane = [];
  let pominiete = 0;
  for (const wzgledna of listaPlikow(zrodlo)) {
    const z = path.join(zrodlo, wzgledna);
    const d = path.join(cel, wzgledna);
    const sz = fs.statSync(z);
    let nowszy = true;
    if (fs.existsSync(d)) nowszy = sz.mtimeMs > fs.statSync(d).mtimeMs + 1000;   // 1 s luzu: OneDrive/NTFS zaokraglaja czasy
    if (!nowszy) { pominiete++; continue; }
    fs.mkdirSync(path.dirname(d), { recursive: true });
    fs.copyFileSync(z, d);
    fs.utimesSync(d, sz.atime, sz.mtime);
    skopiowane.push(wzgledna);
  }
  return { skopiowane, pominiete };
}

// koniec-pracy: lokalna pamiec -> OneDrive (nowsze pliki)
function zapiszDoChmury(opcje = {}) {
  const projekt = opcje.projekt || process.cwd();
  const lokalnie = katalogPamieci(projekt, opcje.home);
  const chmura = katalogChmury(projekt, opcje.oneDrive);
  const bazaChmury = path.resolve(chmura, '..', '..', '..', '..');   // katalog OneDrive
  if (!fs.existsSync(bazaChmury)) return { lokalnie, chmura, brakChmury: true, skopiowane: [], pominiete: 0 };
  if (!fs.existsSync(lokalnie)) return { lokalnie, chmura, brakPamieci: true, skopiowane: [], pominiete: 0 };
  fs.mkdirSync(chmura, { recursive: true });
  return { lokalnie, chmura, ...kopiujNowsze(lokalnie, chmura) };
}

// start-pracy: OneDrive -> lokalna pamiec (nowsze pliki). Na swiezym komputerze zaklada katalog pamieci.
function wczytajZChmury(opcje = {}) {
  const projekt = opcje.projekt || process.cwd();
  const lokalnie = katalogPamieci(projekt, opcje.home);
  const chmura = katalogChmury(projekt, opcje.oneDrive);
  if (!fs.existsSync(chmura)) return { lokalnie, chmura, brakChmury: true, skopiowane: [], pominiete: 0 };
  fs.mkdirSync(lokalnie, { recursive: true });
  return { lokalnie, chmura, ...kopiujNowsze(chmura, lokalnie) };
}

function opisz(w, kierunek) {
  if (w.brakChmury) return `Pamiec Claude: brak OneDrive (${kierunek === 'zapisz' ? 'nie ma gdzie odlozyc kopii' : 'nie ma skad dociagnac'}): ${w.chmura}`;
  if (w.brakPamieci) return `Pamiec Claude: brak katalogu pamieci na tym komputerze: ${w.lokalnie}`;
  const n = w.skopiowane.length;
  if (kierunek === 'zapisz') return n ? `Pamiec Claude: ${n} plik(ow) odlozone do OneDrive (${w.pominiete} bez zmian).` : `Pamiec Claude: OneDrive ma juz wszystko (${w.pominiete} plikow).`;
  return n ? `Pamiec Claude: ${n} nowszy(ch) plik(ow) dociagniete z OneDrive: ${w.skopiowane.slice(0, 6).join(', ')}${n > 6 ? ', ...' : ''}` : `Pamiec Claude: lokalna kopia jest aktualna (${w.pominiete} plikow).`;
}

module.exports = { kluczProjektu, katalogPamieci, katalogChmury, kopiujNowsze, zapiszDoChmury, wczytajZChmury, opisz };

if (require.main === module) {
  const tryb = process.argv[2];
  if (tryb !== 'zapisz' && tryb !== 'wczytaj') { console.log('Uzycie: node narzedzia/pamiec-sync.js zapisz | wczytaj'); process.exit(1); }
  const w = tryb === 'zapisz' ? zapiszDoChmury() : wczytajZChmury();
  console.log(opisz(w, tryb));
  console.log('  lokalnie: ' + w.lokalnie + '\n  OneDrive: ' + w.chmura);
}
