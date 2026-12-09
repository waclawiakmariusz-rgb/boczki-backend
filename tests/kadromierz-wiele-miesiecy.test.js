// tests/kadromierz-wiele-miesiecy.test.js
// Pięć rzeczy zamówionych przez właściciela 9.12.2026 po przeglądzie planów:
//  1. plik z Kadromierza może obejmować kilka miesięcy („myślałem, że już tak to działa”),
//  2. przypomnienie o grafiku na kolejny miesiąc — tylko dla salonu, który grafik z pliku wczytuje,
//  3. eksport obsady do Excela,
//  4. podpowiedź, gdy ta sama osoba drugi miesiąc z rzędu nie ma zmian w pliku,
//  5. urlopy i blokady widoczne także w widoku miesiąca.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const KAD = require('../routes/kadromierz');
const M = require('../routes/terminarz');

const KORZEN = path.join(__dirname, '..');
const PLIK2 = fs.readFileSync(path.join(KORZEN, 'tests', 'fixtures', 'kadromierz-demo-2mce.xls'));
const T = 'salon-test-001';
const PARS2 = KAD.parsujKadromierz(KAD.czytajXlsx(PLIK2));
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
const baza = (dodatkowe = [], rola = 'manager') => atrapaBazy([
    [/SELECT rola FROM Użytkownicy/, [{ rola }]],
    [/FROM Pracownicy p LEFT JOIN Term_Pracownicy/, [{ imie: 'Anna', wykonuje_zabiegi: 1 }, { imie: 'Ola', wykonuje_zabiegi: 1 }, { imie: 'Marta', wykonuje_zabiegi: 1 }, { imie: 'Nina', wykonuje_zabiegi: 1 }]],
    [/FROM Term_Ustawienia/, [{ tenant_id: T, tryb: 'on', siatka_min: 15, tolerancja_min: 0, horyzont_dni: 90, wyprzedzenie_min: 0, godziny_json: null, wersja: 1, kontrola_zakupow: 'off', recepcja_potwierdza_wykonanie: 0, potracenie_nieobecnosc: 'off', seria_limit: 20 }]],
    [/SELECT DATE_FORMAT\(NOW\(\)/, [{ t: '2026-12-09 10:00:00' }]],
    [/IS_FREE_LOCK/, [{ w: 1 }]], [/GET_LOCK/, [{ l: 1 }]], [/RELEASE_LOCK/, [{ r: 1 }]],
    ...dodatkowe,
]);
const aplikacja = (db) => { const app = express(); app.use(express.json({ limit: '2mb' })); app.use('/api', M(db, { hasFeature: (t, k, cb) => cb(true) })); return app; };
const post = (db, body, pracownik = 'Ola') => request(aplikacja(db)).post('/api/terminarz').send({ tenant_id: T, pracownik, ...body });

describe('plik z kilkoma miesiącami', () => {
    test('parser: dwa miesiące w jednym pliku, plan obejmuje wszystkie dni obu', () => {
        expect(PARS2.bledy).toEqual([]);
        expect(PARS2.miesiace).toEqual(['2027-01', '2027-02']);
        expect(PARS2.zmiany.length).toBe(127);
        const plan = KAD.planGrafiku(PARS2.zmiany.filter((z) => z.pracownik === 'Anna Testowa'), PARS2.miesiace);
        expect(Object.keys(plan)).toHaveLength(31 + 28);
        expect(plan['2027-01-07']).toEqual([{ od: '08:50', do: '15:00' }, { od: '16:00', do: '18:00' }]);   // dwie zmiany tylko w pierwszym miesiącu
        expect(plan['2027-02-01']).toEqual([{ od: '08:50', do: '15:00' }]);
        expect(plan['2027-02-06']).toEqual([]);                                                            // sobota
        expect(KAD.dniMiesiecy(['2027-02', '2027-01'])[0]).toBe('2027-01-01');                             // kolejność zawsze rosnąca
    });

    test('podgląd zwraca listę miesięcy i komplet dni', async () => {
        const { body } = await post(baza(), { action: 'trm_kadromierz_podglad', plik_b64: PLIK2.toString('base64'), nazwa_pliku: 'export_2mce.xls' });
        expect(body.status).toBe('success');
        expect(body.miesiace).toEqual(['2027-01', '2027-02']);
        expect(body.miesiac).toBe('2027-01');
        expect(body.dni).toHaveLength(59);
        expect(body.poprzedni_miesiac).toBe('2026-12');
    });

    test('zapis: wyjątki w obu miesiącach, osobne kasowanie każdego, jedno zdanie w Dzienniku', async () => {
        const db = baza();
        const { body } = await post(db, { action: 'trm_kadromierz_zapisz', miesiace: ['2027-01', '2027-02'], zmiany: PARS2.zmiany, mapa: MAPA, wymus: true });
        expect(body.status).toBe('success');
        expect(body.message).toBe('Zapisano grafik na 2027-01, 2027-02 dla 4 osób.');
        expect(body.miesiace).toEqual(['2027-01', '2027-02']);

        const ins = db.zap.filter((z) => /INSERT INTO Term_Grafik/.test(z.sql) && z.params[1] === 'Anna');
        expect(ins).toHaveLength(31 + 28 + 1);                                   // +1: 7.01 ma dwie zmiany
        expect(ins.filter((z) => String(z.params[5]).startsWith('2027-02'))).toHaveLength(28);
        const del = db.zap.filter((z) => /DELETE FROM Term_Grafik/.test(z.sql) && z.params[1] === 'Anna');
        expect(del.map((z) => [z.params[2], z.params[3]])).toEqual([['2027-01-01', '2027-01-31'], ['2027-02-01', '2027-02-28']]);
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.params.join(' ')).toMatch(/wczytał grafik z Kadromierza na 2027-01, 2027-02:/);
    });

    test('osoba spoza pliku dostaje wolne we wszystkich miesiącach pliku', async () => {
        const db = baza();
        const { body } = await post(db, { action: 'trm_kadromierz_zapisz', miesiace: ['2027-01', '2027-02'], zmiany: PARS2.zmiany, mapa: MAPA, poza_plikiem: ['Nina'], wymus: true });
        const nina = body.osoby.find((o) => o.kto === 'Nina');
        expect(nina.dni_pracy).toBe(0);
        expect(nina.dni_wolne).toBe(59);
        const ins = db.zap.filter((z) => /INSERT INTO Term_Grafik/.test(z.sql) && z.params[1] === 'Nina');
        expect(ins).toHaveLength(59);
        expect(ins.every((z) => z.params[3] === '00:00' && z.params[4] === '00:00')).toBe(true);
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.params.join(' ')).toMatch(/Nina \(0 dni pracy, 59 wolnych, nieobecna w pliku — wszystkie dni wolne\)/);
    });

    test('miesiące nieciągłe: wizyta w miesiącu pominiętym nie jest liczona jako dotknięta', async () => {
        const wizytaWLutym = [[/FROM Term_Pozycje p JOIN Term_Rezerwacje r/, (sql, params) => (params.includes('Anna')
            ? [{ id: 3, rezerwacja_id: 31, pracownik: 'Anna', kategoria: 'Masaż', wariant: null, start: '2027-02-10 21:00:00', koniec: '2027-02-10 22:00:00', klient_nazwa: 'Ewa Kot', status: 'potwierdzona' }] : [])]];
        const zmianyStyczenMarzec = PARS2.zmiany.filter((z) => z.data.startsWith('2027-01')).concat([{ data: '2027-03-01', pracownik: 'Anna Testowa', od: '09:00', do: '17:00' }]);
        const { body } = await post(baza(wizytaWLutym), { action: 'trm_kadromierz_zapisz', miesiace: ['2027-01', '2027-03'], zmiany: zmianyStyczenMarzec, mapa: MAPA, podglad: true });
        expect(body.status).toBe('success');
        expect(body.dotkniete).toEqual([]);                                      // luty leży pomiędzy, ale nie był importowany
    });

    test('zbyt szeroki zakres odrzucony', async () => {
        const trzynascie = Array.from({ length: 13 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`).slice(0, 13);
        const { body } = await post(baza(), { action: 'trm_kadromierz_zapisz', miesiace: trzynascie.concat('2028-01'), zmiany: PARS2.zmiany, mapa: MAPA, wymus: true });
        expect(body.status).toBe('error');
        expect(body.message).toMatch(/najwyżej 12 miesięcy/);
    });
});

describe('podpowiedź o osobie bez grafiku drugi miesiąc z rzędu', () => {
    test('podgląd zwraca osoby, które w poprzednim miesiącu miały z importu same dni wolne', async () => {
        const grudzien = [[/SELECT pracownik, COUNT\(\*\) AS ile, SUM\(od = '00:00'/, [
            { pracownik: 'Nina', ile: 31, wolne: 31 },     // cały grudzień wolny → to już drugi raz
            { pracownik: 'Anna', ile: 31, wolne: 9 },      // normalny miesiąc pracy
            { pracownik: 'Marta', ile: 20, wolne: 20 },    // niepełny miesiąc → nie liczy się
        ]]];
        const { body } = await post(baza(grudzien), { action: 'trm_kadromierz_podglad', plik_b64: PLIK2.toString('base64') });
        expect(body.wolni_poprzednio).toEqual(['Nina']);
        expect(body.poprzedni_miesiac).toBe('2026-12');
    });
});

describe('panel: wiele miesięcy, eksport obsady, przypomnienie, urlopy w miesiącu', () => {
    const JS = fs.readFileSync(path.join(KORZEN, 'public', 'terminarz.js'), 'utf8');
    const CSS = fs.readFileSync(path.join(KORZEN, 'public', 'terminarz.css'), 'utf8');
    const EXP = fs.readFileSync(path.join(KORZEN, 'public', 'eksport-excel.js'), 'utf8');

    test('karta importu: osobna tabela na każdy miesiąc, miesiące w opisie i na przycisku', () => {
        expect(JS).toContain('const mce = d.miesiace && d.miesiace.length ? d.miesiace : [d.miesiac];');
        expect(JS).toContain("const dniMc = d.dni.filter(dz => dz.slice(0, 7) === mc);");
        expect(JS).toContain('Zapisz grafik na ${esc(mce.join(", "))}');
        expect(JS).toContain('miesiace: k.dane.miesiace || [k.dane.miesiac]');
        expect(CSS).toMatch(/\.trm-kad-mc \{ font-weight:700;/);
    });

    test('osoba bez grafiku drugi raz: oznaczenie i skrót „Wyłącz w zespole”', () => {
        expect(JS).toContain("const znowu = (d.wolni_poprzednio || []).includes(p);");
        expect(JS).toContain('drugi miesiąc bez grafiku');
        expect(JS).toMatch(/TRM\.kadWylaczWZespole = async \(kto\) =>/);
        expect(JS).toContain("api('trm_zespol_zapisz', { pracownik_zespol: kto, wykonuje_zabiegi: false })");
        expect(CSS).toMatch(/\.trm-kad-poza-lista \.znak \{/);
    });

    test('przypomnienie o grafiku na kolejny miesiąc tylko przy końcu miesiąca i tylko po imporcie', () => {
        expect(JS).toContain('function brakGrafikuNaNastepny(dzisArg) {');
        expect(JS).toContain('const dzis = dzisArg || dzisStr();');   // data wymuszana tylko w próbach ekranowych
        expect(JS).toContain("if (Number(dzis.slice(8, 10)) < 20) return null;");
        expect(JS).toContain('if (ile(mc) < 25) return null;');
        expect(JS).toContain('if (ile(nast) > 0) return null;');
        expect(JS).toContain('${paskiSzkicu()}${pasekGrafikuNaNastepny()}');
        expect(JS).toMatch(/TRM\.idzDoImportu = \(\) =>/);
        expect(CSS).toMatch(/\.trm-pasek-grafik \{/);
    });

    test('eksport obsady: dwa arkusze, godziny jako liczby, podpięcie w eksport-excel.js', () => {
        expect(JS).toMatch(/TRM\.obsadaEksport = \(\) =>/);
        expect(JS).toContain("if (!TRM.dane || !TRM.dane.pracownicy || TRM.widok !== 'ustawienia' || TRM.ust.tab !== 'grafik') return null;");
        expect(JS).toContain("{ nazwa: 'Obsada', naglowki: ['Osoba', 'Data', 'Dzień', 'Od', 'Do', 'Godziny', 'Status', 'Uwagi'], wiersze }");
        expect(JS).toContain("{ nazwa: 'Podsumowanie', naglowki: ['Osoba', 'Dni pracy', 'Godziny']");
        expect(EXP).toContain('terminarz: function () {');
        expect(EXP).toContain("global.TRM.obsadaEksport()");
    });

    test('urlop i blokada widoczne w komórce miesiąca', () => {
        expect(JS).toContain('(bl.length ? `<span class="powod">${esc(bl[0].typ || \'wolne\')}</span>`');
        expect(CSS).toMatch(/\.trm-obsada\.mies \.kom \.powod \{/);
    });
});
