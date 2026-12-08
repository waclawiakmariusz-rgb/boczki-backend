// tests/kadromierz-osoby-poza-plikiem.test.js
// Zgłoszenie właściciela 8.12.2026 po pierwszym imporcie u Boczków: „osoba, której już nie ma w grafiku, nadal jest
// w terminarzu Estelio”. Import obejmował wyłącznie osoby obecne w pliku, a reszta zespołu zostawała na swoim stałym
// harmonogramie tygodniowym i dalej wychodziła jako dostępna. Teraz manager zaznacza takie osoby i dostają wolne na
// cały miesiąc. Druga część zgłoszenia („niech będzie też widać cały miesiąc, a nie tylko tygodnie”) = widok miesiąca.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const KAD = require('../routes/kadromierz');
const M = require('../routes/terminarz');

const KORZEN = path.join(__dirname, '..');
const PLIK = fs.readFileSync(path.join(KORZEN, 'tests', 'fixtures', 'kadromierz-demo.xls'));
const T = 'salon-test-001';
const PARS = KAD.parsujKadromierz(KAD.czytajXlsx(PLIK));
const MAPA = { 'Anna Testowa': 'Anna', 'Ola Testowa': 'Ola', 'Marta Testowa': 'Marta', 'Karolina Nowa': '' };

function atrapaBazy(odpowiedzi) {
    const zap = []; let rollbacki = 0, commity = 0;
    const wykonaj = (sql, params) => {
        zap.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] });
        for (const [re, w] of odpowiedzi) if (re.test(sql)) return typeof w === 'function' ? w(sql, params) : w;
        return /^\s*UPDATE /.test(String(sql)) ? { affectedRows: 1 } : [];
    };
    const query = (sql, p, cb) => {
        const c = typeof p === 'function' ? p : cb; const params = typeof p === 'function' ? [] : p;
        let w; try { w = wykonaj(sql, params); } catch (e) { return c && c(e); }
        if (c) c(null, w);
    };
    const conn = { query, beginTransaction: (cb) => cb(null), commit: (cb) => { commity++; cb(null); }, rollback: (cb) => { rollbacki++; cb(null); }, release: () => {} };
    return { query, getConnection: (cb) => cb(null, conn), zap, stan: () => ({ commity, rollbacki }) };
}
// zespół: cztery osoby z pliku + Nina, której w pliku nie ma (odpowiednik DominikaR u Boczków)
const baza = (dodatkowe = [], rola = 'manager') => atrapaBazy([
    [/SELECT rola FROM Użytkownicy/, [{ rola }]],
    [/FROM Pracownicy p LEFT JOIN Term_Pracownicy/, [{ imie: 'Anna', wykonuje_zabiegi: 1 }, { imie: 'Ola', wykonuje_zabiegi: 1 }, { imie: 'Marta', wykonuje_zabiegi: 1 }, { imie: 'Nina', wykonuje_zabiegi: 1 }]],
    [/FROM Term_Ustawienia/, [{ tenant_id: T, tryb: 'on', siatka_min: 15, tolerancja_min: 0, horyzont_dni: 90, wyprzedzenie_min: 0, godziny_json: null, wersja: 1, kontrola_zakupow: 'off', recepcja_potwierdza_wykonanie: 0, potracenie_nieobecnosc: 'off', seria_limit: 20 }]],
    [/SELECT DATE_FORMAT\(NOW\(\)/, [{ t: '2026-12-08 16:00:00' }]],
    [/IS_FREE_LOCK/, [{ w: 1 }]], [/GET_LOCK/, [{ l: 1 }]], [/RELEASE_LOCK/, [{ r: 1 }]],
    ...dodatkowe,
]);
const aplikacja = (db) => { const app = express(); app.use(express.json({ limit: '1mb' })); app.use('/api', M(db, { hasFeature: (t, k, cb) => cb(true) })); return app; };
const post = (db, body, pracownik = 'Ola') => request(aplikacja(db)).post('/api/terminarz').send({ tenant_id: T, pracownik, ...body });

describe('osoby z zespołu, których nie ma w pliku', () => {
    test('podgląd: osoba spoza pliku ma 0 dni pracy i cały miesiąc wolny, oznaczona jako poza_plikiem', async () => {
        const { body } = await post(baza(), { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, poza_plikiem: ['Nina'], podglad: true });
        expect(body.status).toBe('success');
        const nina = body.osoby.find((o) => o.kto === 'Nina');
        expect(nina).toEqual({ kadromierz: null, kto: 'Nina', nowa: false, poza_plikiem: true, dni_pracy: 0, dni_wolne: 31, dotkniete: 0 });
        expect(body.osoby.filter((o) => o.poza_plikiem)).toHaveLength(1);   // pozostałe cztery są z pliku
    });

    test('zapis: 31 dni wolnych dla osoby spoza pliku, bez wpisu w mapie Kadromierza, zdanie w Dzienniku', async () => {
        const db = baza();
        const { body } = await post(db, { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, poza_plikiem: ['Nina'], wymus: true });
        expect(body.status).toBe('success');
        expect(body.message).toBe('Zapisano grafik na 2027-01 dla 5 osób.');
        expect(db.stan()).toEqual({ commity: 1, rollbacki: 0 });

        const ninaIns = db.zap.filter((z) => /INSERT INTO Term_Grafik/.test(z.sql) && z.params[1] === 'Nina');
        expect(ninaIns).toHaveLength(31);
        expect(ninaIns.every((z) => z.params[3] === '00:00' && z.params[4] === '00:00')).toBe(true);
        expect(ninaIns[0].params[5]).toBe('2027-01-01');
        expect(ninaIns[30].params[5]).toBe('2027-01-31');

        const ninaDel = db.zap.filter((z) => /DELETE FROM Term_Grafik/.test(z.sql) && z.params[1] === 'Nina');
        expect(ninaDel).toHaveLength(1);                                     // poprzedni import miesiąca nadpisany
        expect(db.zap.some((z) => /INSERT INTO Term_Kadromierz_Mapa/.test(z.sql) && z.params.includes('Nina'))).toBe(false);
        expect(db.zap.some((z) => /INSERT INTO Pracownicy/.test(z.sql) && z.params.includes('Nina'))).toBe(false);

        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.params.join(' ')).toMatch(/Nina \(0 dni pracy, 31 wolnych, nieobecna w pliku — cały miesiąc wolny\)/);
    });

    test('wizyty osoby spoza pliku blokują zapis bez potwierdzenia, potem trafiają do spraw E18', async () => {
        const wizytaNiny = [[/FROM Term_Pozycje p JOIN Term_Rezerwacje r/, (sql, params) => (params.includes('Nina')
            ? [{ id: 9, rezerwacja_id: 91, pracownik: 'Nina', kategoria: 'Masaż', wariant: null, start: '2027-01-20 12:00:00', koniec: '2027-01-20 13:00:00', klient_nazwa: 'Ewa Kot', status: 'potwierdzona' }] : [])]];
        const bezWymusu = (await post(baza(wizytaNiny), { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, poza_plikiem: ['Nina'] })).body;
        expect(bezWymusu.wymaga_decyzji).toBe(true);
        expect(bezWymusu.message).toMatch(/dotknie 1 wizyty/);

        const db = baza(wizytaNiny);
        const zWymusem = (await post(db, { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, poza_plikiem: ['Nina'], wymus: true })).body;
        expect(zWymusem.dotkniete).toBe(1);
        expect(db.zap.some((z) => /Term_Sprawy/.test(z.sql) && z.params.some((p) => String(p) === 'E18:kadromierz:Nina:2027-01'))).toBe(true);
    });

    test('bez zaznaczenia nic się nie zmienia; osoba spoza zespołu odrzucona; osoba z pliku nie jest liczona dwa razy', async () => {
        const db = baza();
        const bez = (await post(db, { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, wymus: true })).body;
        expect(bez.osoby.some((o) => o.kto === 'Nina')).toBe(false);
        expect(db.zap.some((z) => /INSERT INTO Term_Grafik/.test(z.sql) && z.params[1] === 'Nina')).toBe(false);

        const zly = (await post(baza(), { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, poza_plikiem: ['Zenon'], wymus: true })).body;
        expect(zly.status).toBe('error');
        expect(zly.message).toMatch(/Nie ma osoby „Zenon”/);

        const podwojnie = (await post(baza(), { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, poza_plikiem: ['Anna'], podglad: true })).body;
        expect(podwojnie.osoby.filter((o) => o.kto === 'Anna')).toHaveLength(1);
        expect(podwojnie.osoby.find((o) => o.kto === 'Anna').dni_pracy).toBe(21);   // plik wygrywa nad zaznaczeniem
    });
});

describe('panel: wybór osób spoza pliku i widok miesiąca w obsadzie', () => {
    const JS = fs.readFileSync(path.join(KORZEN, 'public', 'terminarz.js'), 'utf8');
    const CSS = fs.readFileSync(path.join(KORZEN, 'public', 'terminarz.css'), 'utf8');

    test('karta importu: lista osób spoza pliku z domyślnym zaznaczeniem i podpowiedzią o zakładce Zespół', () => {
        expect(JS).toContain('const poza = (d.pracownicy || []).filter(p => !dopasowani.has(p));');
        expect(JS).toContain('poza.forEach(p => { if (k.poza[p] === undefined) k.poza[p] = true; });');
        expect(JS).toContain('id="trm-kad-poza"');
        expect(JS).toMatch(/TRM\.kadPoza = \(kto, zazn\) =>/);
        expect(JS).toContain("const pozaPlikiem = Object.keys(k.poza || {}).filter(p => k.poza[p]);");
        expect(JS).toContain('poza_plikiem: pozaPlikiem');
        expect(JS).toMatch(/wyłączyć go w zakładce <b>Zespół<\/b>/);
        expect(CSS).toMatch(/\.trm-kad-poza-lista \{ display:flex;/);
    });

    test('obsada: przełącznik Tydzień/Miesiąc, siatka dni miesiąca, suma dni i godzin, wspólna komórka', () => {
        for (const f of ['TRM.ustObsadaTryb = (tryb) =>', 'TRM.ustMiesiac = (n) =>', 'function przedzialyDnia(p, dz)']) expect(JS).toContain(f);
        expect(JS).toContain("const miesiac = TRM.ust.obsadaTryb === 'miesiac';");
        expect(JS).toContain('onclick="TRM.ustObsadaTryb(\'miesiac\')">Miesiąc</button>');
        expect(JS).toContain('<button class="trm-btn sm fix" onclick="TRM.ustMiesiac(0)">Ten miesiąc</button>');
        expect(JS).toMatch(/dni = \[\]; for \(let i = 1; i <= ile; i\+\+\) dni\.push/);
        expect(JS).toMatch(/\$\{dniP === 1 \? 'dzień' : 'dni'\} · \$\{Math\.round\(min \/ 60\)\} h/);
        expect(JS).toContain('onclick="TRM.ustDzienWybierz(');        // klik działa w obu trybach
        expect(CSS).toMatch(/\.trm-obsada\.mies \{ font-size:11px;/);
        expect(CSS).toMatch(/\.trm-obsada\.mies th\.os, \.trm-obsada\.mies td\.os \{ position:sticky; left:0;/);
    });
});
