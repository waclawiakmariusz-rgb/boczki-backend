// tests/pamiec-sync.test.js — pamięć Claude ↔ OneDrive (narzedzia/pamiec-sync.js, 23.12.2026): klucz katalogu ze ścieżki projektu,
// kopiowanie tylko nowszych plików w obie strony, zachowanie daty modyfikacji, nic nie jest kasowane, brak OneDrive = komunikat.
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../narzedzia/pamiec-sync');

const PROJEKT = 'C:\\Users\\aaell\\Desktop\\aplikacje boczki na bok\\system magazynowy\\boczki-backend';
let tmp, home, oneDrive;
const zapisz = (plik, tresc, kiedy) => { fs.mkdirSync(path.dirname(plik), { recursive: true }); fs.writeFileSync(plik, tresc); fs.utimesSync(plik, kiedy, kiedy); };
const czytaj = (plik) => fs.readFileSync(plik, 'utf8');

beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pamiec-sync-'));
    home = path.join(tmp, 'home'); oneDrive = path.join(tmp, 'OneDrive');
    fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(oneDrive, { recursive: true });
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

test('klucz katalogu pamięci powstaje ze ścieżki projektu tak, jak robi to Claude Code', () => {
    expect(S.kluczProjektu(PROJEKT)).toBe('C--Users-aaell-Desktop-aplikacje-boczki-na-bok-system-magazynowy-boczki-backend');
    expect(S.katalogPamieci(PROJEKT, home)).toBe(path.join(home, '.claude', 'projects', 'C--Users-aaell-Desktop-aplikacje-boczki-na-bok-system-magazynowy-boczki-backend', 'memory'));
    expect(S.katalogChmury(PROJEKT, oneDrive)).toBe(path.join(oneDrive, 'Estelio', 'pamiec-claude', 'C--Users-aaell-Desktop-aplikacje-boczki-na-bok-system-magazynowy-boczki-backend', 'memory'));
});

test('zapisz: pierwsza kopia do OneDrive z zachowaniem daty modyfikacji; druga nic nie kopiuje', () => {
    const lok = S.katalogPamieci(PROJEKT, home);
    const t1 = new Date('2026-12-20T10:00:00Z');
    zapisz(path.join(lok, 'MEMORY.md'), 'indeks', t1);
    zapisz(path.join(lok, 'kontrola_stanu.md'), 'kontrola', t1);
    const w = S.zapiszDoChmury({ projekt: PROJEKT, home, oneDrive });
    expect(w.skopiowane.sort()).toEqual(['MEMORY.md', 'kontrola_stanu.md']);
    const wChmurze = path.join(S.katalogChmury(PROJEKT, oneDrive), 'kontrola_stanu.md');
    expect(czytaj(wChmurze)).toBe('kontrola');
    expect(Math.abs(fs.statSync(wChmurze).mtimeMs - t1.getTime())).toBeLessThan(2000);
    const w2 = S.zapiszDoChmury({ projekt: PROJEKT, home, oneDrive });
    expect(w2.skopiowane).toEqual([]);
    expect(w2.pominiete).toBe(2);
});

test('wczytaj: dociąga tylko nowsze pliki z OneDrive, starszych nie nadpisuje, nowy plik dokłada, niczego nie kasuje', () => {
    const lok = S.katalogPamieci(PROJEKT, home);
    const chm = S.katalogChmury(PROJEKT, oneDrive);
    const stare = new Date('2026-12-20T10:00:00Z'), nowe = new Date('2026-12-23T10:00:00Z');
    zapisz(path.join(lok, 'a.md'), 'a lokalnie stare', stare);
    zapisz(path.join(lok, 'b.md'), 'b lokalnie nowe', nowe);
    zapisz(path.join(lok, 'tylko_lokalnie.md'), 'zostaje', stare);
    zapisz(path.join(chm, 'a.md'), 'a z chmury nowsze', nowe);
    zapisz(path.join(chm, 'b.md'), 'b z chmury starsze', stare);
    zapisz(path.join(chm, 'c.md'), 'c tylko w chmurze', stare);
    const w = S.wczytajZChmury({ projekt: PROJEKT, home, oneDrive });
    expect(w.skopiowane.sort()).toEqual(['a.md', 'c.md']);
    expect(w.pominiete).toBe(1);
    expect(czytaj(path.join(lok, 'a.md'))).toBe('a z chmury nowsze');
    expect(czytaj(path.join(lok, 'b.md'))).toBe('b lokalnie nowe');
    expect(czytaj(path.join(lok, 'c.md'))).toBe('c tylko w chmurze');
    expect(fs.existsSync(path.join(lok, 'tylko_lokalnie.md'))).toBe(true);
    expect(fs.existsSync(path.join(chm, 'b.md'))).toBe(true);
});

test('zapisz po wczytaj: nowszy wygrywa w obie strony, więc oba komputery kończą z tym samym', () => {
    const lok = S.katalogPamieci(PROJEKT, home);
    const chm = S.katalogChmury(PROJEKT, oneDrive);
    zapisz(path.join(lok, 'x.md'), 'HP nowsze', new Date('2026-12-23T12:00:00Z'));
    zapisz(path.join(chm, 'x.md'), 'DELL starsze', new Date('2026-12-22T12:00:00Z'));
    zapisz(path.join(chm, 'y.md'), 'DELL nowsze', new Date('2026-12-23T12:00:00Z'));
    zapisz(path.join(lok, 'y.md'), 'HP starsze', new Date('2026-12-22T12:00:00Z'));
    S.wczytajZChmury({ projekt: PROJEKT, home, oneDrive });
    S.zapiszDoChmury({ projekt: PROJEKT, home, oneDrive });
    for (const k of [lok, chm]) { expect(czytaj(path.join(k, 'x.md'))).toBe('HP nowsze'); expect(czytaj(path.join(k, 'y.md'))).toBe('DELL nowsze'); }
});

test('świeży komputer: wczytaj zakłada katalog pamięci; brak OneDrive albo brak pamięci = komunikat, nie wyjątek', () => {
    const chm = S.katalogChmury(PROJEKT, oneDrive);
    zapisz(path.join(chm, 'MEMORY.md'), 'indeks z chmury', new Date('2026-12-23T10:00:00Z'));
    const w = S.wczytajZChmury({ projekt: PROJEKT, home, oneDrive });
    expect(w.skopiowane).toEqual(['MEMORY.md']);
    expect(czytaj(path.join(S.katalogPamieci(PROJEKT, home), 'MEMORY.md'))).toBe('indeks z chmury');
    const bez = S.zapiszDoChmury({ projekt: PROJEKT, home, oneDrive: path.join(tmp, 'nie-ma-takiego') });
    expect(bez.brakChmury).toBe(true);
    expect(S.opisz(bez, 'zapisz')).toMatch(/brak OneDrive/);
    const bezPamieci = S.zapiszDoChmury({ projekt: 'D:\\inny\\projekt', home, oneDrive });
    expect(bezPamieci.brakPamieci).toBe(true);
    expect(S.opisz(S.wczytajZChmury({ projekt: 'D:\\inny\\projekt', home, oneDrive }), 'wczytaj')).toMatch(/brak OneDrive/);
});

test('wpięcie: start-pracy dociąga, koniec-pracy odkłada, package.json ma skróty', () => {
    const KORZEN = path.join(__dirname, '..');
    const start = fs.readFileSync(path.join(KORZEN, 'narzedzia', 'praca-start.js'), 'utf8');
    const koniec = fs.readFileSync(path.join(KORZEN, 'narzedzia', 'praca-koniec.js'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(KORZEN, 'package.json'), 'utf8'));
    expect(start).toContain("require('./pamiec-sync')");
    expect(start).toContain('wczytajZChmury(');
    expect(koniec).toContain("require('./pamiec-sync')");
    expect(koniec).toContain('zapiszDoChmury(');
    expect(pkg.scripts['pamiec-zapisz']).toBe('node narzedzia/pamiec-sync.js zapisz');
    expect(pkg.scripts['pamiec-wczytaj']).toBe('node narzedzia/pamiec-sync.js wczytaj');
});
