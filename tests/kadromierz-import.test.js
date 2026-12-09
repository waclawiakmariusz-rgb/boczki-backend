// tests/kadromierz-import.test.js
// Import grafiku z Kadromierza (8.12.2026, właściciel: „na podstawie pliku z kadromierza ustalać dostępność pracowników w konkretne
// dni”; decyzje: dni bez zmiany = wolne, osoby spoza Estelio dodać do zespołu i poinformować, od stycznia 2027).
// Plik przykładowy tests/fixtures/kadromierz-demo.xls (wymyślone osoby) ma ten sam układ co eksport „Zmiany” z Kadromierza.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const KAD = require('../routes/kadromierz');
const { zbudujXlsx } = require('./helpers/xlsx-prosty');
const M = require('../routes/terminarz');

const KORZEN = path.join(__dirname, '..');
const PLIK = fs.readFileSync(path.join(KORZEN, 'tests', 'fixtures', 'kadromierz-demo.xls'));
const T = 'salon-test-001';

describe('odczyt pliku z Kadromierza', () => {
    test('xlsx pod nazwą .xls: zakładka „Zmiany” → zmiany, osoby, miesiąc; wiersze „Urlop” pominięte (dzień zostaje wolny)', () => {
        const w = KAD.czytajXlsx(PLIK);
        expect(w[0]).toEqual(['Data', 'Pracownik', 'Stanowisko', 'Lokalizacja', 'Start', 'Koniec', 'Suma Godzin', 'Typ zdarzenia']);
        const p = KAD.parsujKadromierz(w);
        expect(p.bledy).toEqual([]);
        expect(p.miesiac).toBe('2027-01');
        expect(p.osoby).toEqual(['Anna Testowa', 'Ola Testowa', 'Marta Testowa', 'Karolina Nowa']);
        expect(p.zmiany.length).toBe(66);
        expect(p.pominiete.length).toBe(4);
        expect(p.pominiete[0]).toMatch(/Marta Testowa 2027-01-12 — „Urlop”, nie praca/);
        expect(p.zmiany.find((z) => z.pracownik === 'Ola Testowa' && z.data === '2027-01-05')).toEqual({ data: '2027-01-05', pracownik: 'Ola Testowa', od: '14:00', do: '20:15' });
    });

    test('plan grafiku: każdy dzień miesiąca, dwie zmiany jednego dnia zostają, sobota bez wiersza = wolne', () => {
        const p = KAD.parsujKadromierz(KAD.czytajXlsx(PLIK));
        const plan = KAD.planGrafiku(p.zmiany.filter((z) => z.pracownik === 'Anna Testowa'), '2027-01');
        expect(Object.keys(plan)).toHaveLength(31);
        expect(plan['2027-01-07']).toEqual([{ od: '08:50', do: '15:00' }, { od: '16:00', do: '18:00' }]);
        expect(plan['2027-01-02']).toEqual([]);   // sobota
        expect(plan['2027-01-04']).toEqual([{ od: '08:50', do: '15:00' }]);
        expect(KAD.dniMiesiaca('2027-02')).toHaveLength(28);
        expect(KAD.dniMiesiaca('2028-02')).toHaveLength(29);
    });

    test('dopasowanie nazwisk: zapamiętane > jedyna osoba o tym imieniu > nowa osoba', () => {
        const m = KAD.sugerujMape(['Anna Testowa', 'Ola Testowa', 'Karolina Nowa', 'Dominika X', 'Dominika Zielona', 'Julia Kowalska'], ['Anna', 'Ola', 'DominikaZ', 'DominikaB', 'Julia'], [{ nazwa_kadromierz: 'Ola Testowa', pracownik: 'Anna' }]);
        expect(m).toEqual([
            { kadromierz: 'Anna Testowa', estelio: 'Anna', zrodlo: 'imię' },
            { kadromierz: 'Ola Testowa', estelio: 'Anna', zrodlo: 'zapamietane' },
            { kadromierz: 'Karolina Nowa', estelio: '', zrodlo: 'brak w Estelio' },
            { kadromierz: 'Dominika X', estelio: '', zrodlo: 'kilka osób o tym imieniu' },
            { kadromierz: 'Dominika Zielona', estelio: 'DominikaZ', zrodlo: 'imię i inicjał' },   // login = imię + inicjał nazwiska (Boczki)
            { kadromierz: 'Julia Kowalska', estelio: 'Julia', zrodlo: 'imię' },
        ]);
    });

    test('złe pliki: nie-zip, brak kolumn; plik z dwoma miesiącami jest przyjmowany (9.12.2026)', () => {
        expect(() => KAD.czytajXlsx(Buffer.from('to nie jest zip'))).toThrow(/zip/);
        expect(KAD.parsujKadromierz([['Imię', 'Godzina'], ['x', 'y']]).bledy[0]).toMatch(/nie ma kolumn Data/);
        const dwa = KAD.parsujKadromierz([['Data', 'Pracownik', 'Start', 'Koniec', 'Typ zdarzenia'], ['2027-02-04', 'A', '08:00', '12:00', 'Praca'], ['2027-01-04', 'A', '08:00', '12:00', 'Praca']]);
        expect(dwa.bledy).toEqual([]);
        expect(dwa.miesiace).toEqual(['2027-01', '2027-02']);
        expect(dwa.miesiac).toBe('2027-01');
        expect(KAD.dniMiesiecy(dwa.miesiace)).toHaveLength(31 + 28);
        expect(Object.keys(KAD.planGrafiku(dwa.zmiany, dwa.miesiace))).toHaveLength(59);
        const xlsx = KAD.parsujKadromierz(KAD.czytajXlsx(zbudujXlsx([['Data', 'Pracownik', 'Start', 'Koniec'], ['2027-03-01', 'Ewa Nowak', '09:00', '17:00']])));
        expect(xlsx.miesiac).toBe('2027-03');
        expect(xlsx.zmiany).toEqual([{ data: '2027-03-01', pracownik: 'Ewa Nowak', od: '09:00', do: '17:00' }]);
    });
});

// ── akcje Terminarza z atrapą bazy (jak tests/terminarz-audyt-b.test.js) ──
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
    [/FROM Pracownicy p LEFT JOIN Term_Pracownicy/, [{ imie: 'Anna', wykonuje_zabiegi: 1 }, { imie: 'Ola', wykonuje_zabiegi: 1 }, { imie: 'Marta', wykonuje_zabiegi: 1 }]],
    [/FROM Term_Ustawienia/, [{ tenant_id: T, tryb: 'on', siatka_min: 15, tolerancja_min: 0, horyzont_dni: 90, wyprzedzenie_min: 0, godziny_json: null, wersja: 1, kontrola_zakupow: 'off', recepcja_potwierdza_wykonanie: 0, potracenie_nieobecnosc: 'off', seria_limit: 20 }]],
    [/SELECT DATE_FORMAT\(NOW\(\)/, [{ t: '2026-12-08 16:00:00' }]],
    [/IS_FREE_LOCK/, [{ w: 1 }]], [/GET_LOCK/, [{ l: 1 }]], [/RELEASE_LOCK/, [{ r: 1 }]],
    ...dodatkowe,
]);
const aplikacja = (db) => { const app = express(); app.use(express.json({ limit: '1mb' })); app.use('/api', M(db, { hasFeature: (t, k, cb) => cb(true) })); return app; };
const post = (db, body, pracownik = 'Ola') => request(aplikacja(db)).post('/api/terminarz').send({ tenant_id: T, pracownik, ...body });
const PARS = KAD.parsujKadromierz(KAD.czytajXlsx(PLIK));
const MAPA = { 'Anna Testowa': 'Anna', 'Ola Testowa': 'Ola', 'Marta Testowa': 'Marta', 'Karolina Nowa': '' };

describe('trm_kadromierz_podglad', () => {
    test('manager: plik → miesiąc, zmiany, propozycja dopasowania (imię / brak w Estelio), lista zespołu', async () => {
        const db = baza();
        const { body } = await post(db, { action: 'trm_kadromierz_podglad', plik_b64: PLIK.toString('base64'), nazwa_pliku: 'export_Salon demo_2027-01-01-2027-01-31.xls' });
        expect(body.status).toBe('success');
        expect(body.miesiac).toBe('2027-01');
        expect(body.dni).toHaveLength(31);
        expect(body.zmiany).toHaveLength(66);
        expect(body.osoby.map((o) => [o.kadromierz, o.estelio])).toEqual([['Anna Testowa', 'Anna'], ['Ola Testowa', 'Ola'], ['Marta Testowa', 'Marta'], ['Karolina Nowa', '']]);
        expect(body.pracownicy).toEqual(['Anna', 'Ola', 'Marta']);
        expect(body.nazwa_pliku).toBe('export_Salon demo_2027-01-01-2027-01-31.xls');
    });

    test('recepcja — odmowa; zły plik — czytelny komunikat', async () => {
        const r1 = (await post(baza([], 'recepcja'), { action: 'trm_kadromierz_podglad', plik_b64: PLIK.toString('base64') })).body;
        expect(r1.status).toBe('error');
        expect(r1.message).toMatch(/uprawnienia/);
        const r2 = (await post(baza(), { action: 'trm_kadromierz_podglad', plik_b64: Buffer.from('<html>').toString('base64') })).body;
        expect(r2.status).toBe('error');
        expect(r2.message).toMatch(/To nie jest plik arkusza z Kadromierza/);
    });
});

describe('trm_kadromierz_zapisz', () => {
    const WIZYTA_W_SOBOTE = [[/FROM Term_Pozycje p JOIN Term_Rezerwacje r/, (sql, params) => (params.includes('Anna') ? [{ id: 5, rezerwacja_id: 77, pracownik: 'Anna', kategoria: 'Endermologia', wariant: '1x', start: '2027-01-02 10:00:00', koniec: '2027-01-02 11:00:00', klient_nazwa: 'Julia Wiśniewska', status: 'potwierdzona' }] : [])]];

    test('podgląd: dni pracy / wolne na osobę, nowa osoba oznaczona, wizyta Anny w sobotę (teraz dzień wolny) jako dotknięta', async () => {
        const db = baza(WIZYTA_W_SOBOTE);
        const { body } = await post(db, { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, podglad: true });
        expect(body.status).toBe('success');
        expect(body.podglad).toBe(true);
        expect(body.osoby).toEqual([
            // styczeń 2027: 1.01 to piątek → 21 dni pn–pt, 5 sobót; Ola wt–sb = 22; Marta pn–pt bez urlopu 12–15 (wt–pt) = 17.
            // Kolejność osób = pierwsza zmiana w pliku (1.01: Anna 08:50, Marta 10:00, Ola 14:00; Karolina dopiero w sobotę 2.01).
            { kadromierz: 'Anna Testowa', kto: 'Anna', nowa: false, poza_plikiem: false, dni_pracy: 21, dni_wolne: 10, dotkniete: 1 },
            { kadromierz: 'Marta Testowa', kto: 'Marta', nowa: false, poza_plikiem: false, dni_pracy: 17, dni_wolne: 14, dotkniete: 0 },
            { kadromierz: 'Ola Testowa', kto: 'Ola', nowa: false, poza_plikiem: false, dni_pracy: 22, dni_wolne: 9, dotkniete: 0 },
            { kadromierz: 'Karolina Nowa', kto: 'Karolina Nowa', nowa: true, poza_plikiem: false, dni_pracy: 5, dni_wolne: 26, dotkniete: 0 },
        ]);
        expect(body.nowe_osoby).toEqual(['Karolina Nowa']);
        expect(body.dotkniete).toHaveLength(1);
        expect(db.zap.some((z) => /INSERT INTO Term_Grafik/.test(z.sql))).toBe(false);
    });

    test('bez wymuszenia przy dotkniętej wizycie: wymaga_decyzji, nic nie zapisane', async () => {
        const db = baza(WIZYTA_W_SOBOTE);
        const { body } = await post(db, { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA });
        expect(body.wymaga_decyzji).toBe(true);
        expect(body.message).toMatch(/Nowy grafik dotknie 1 wizyty/);
        expect(db.stan().commity).toBe(0);
    });

    test('zapis: nowa osoba do zespołu, stare wyjątki miesiąca skasowane, wyjątek na KAŻDY dzień (wolne = 00:00–00:00), mapa zapamiętana, Dziennik, sprawa E18', async () => {
        const db = baza(WIZYTA_W_SOBOTE);
        const { body } = await post(db, { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: MAPA, wymus: true });
        expect(body.status).toBe('success');
        expect(body.message).toBe('Zapisano grafik na 2027-01 dla 4 osób.');
        expect(body.nowe_osoby).toEqual(['Karolina Nowa']);
        expect(body.dotkniete).toBe(1);
        expect(db.stan()).toEqual({ commity: 1, rollbacki: 0 });
        const prac = db.zap.filter((z) => /INSERT INTO Pracownicy/.test(z.sql));
        expect(prac).toHaveLength(1);
        expect(prac[0].params.slice(1)).toEqual([T, 'Karolina Nowa']);
        const del = db.zap.filter((z) => /DELETE FROM Term_Grafik WHERE tenant_id = \? AND pracownik = \? AND od_daty IS NOT NULL AND do_daty IS NOT NULL AND od_daty = do_daty AND od_daty BETWEEN \? AND \?/.test(z.sql));
        expect(del.map((z) => z.params)).toEqual([[T, 'Anna', '2027-01-01', '2027-01-31'], [T, 'Marta', '2027-01-01', '2027-01-31'], [T, 'Ola', '2027-01-01', '2027-01-31'], [T, 'Karolina Nowa', '2027-01-01', '2027-01-31']]);
        const ins = db.zap.filter((z) => /INSERT INTO Term_Grafik/.test(z.sql));
        expect(ins).toHaveLength(32 + 31 + 31 + 31);   // Anna ma 7.01 dwie zmiany
        const anna7 = ins.filter((z) => z.params[1] === 'Anna' && z.params[5] === '2027-01-07').map((z) => [z.params[3], z.params[4]]);
        expect(anna7).toEqual([['08:50', '15:00'], ['16:00', '18:00']]);
        const annaSobota = ins.find((z) => z.params[1] === 'Anna' && z.params[5] === '2027-01-02');
        expect(annaSobota.params.slice(2)).toEqual([6, '00:00', '00:00', '2027-01-02', '2027-01-02']);
        const martaUrlop = ins.find((z) => z.params[1] === 'Marta' && z.params[5] === '2027-01-13');
        expect(martaUrlop.params.slice(3, 5)).toEqual(['00:00', '00:00']);
        const mapa = db.zap.filter((z) => /INSERT INTO Term_Kadromierz_Mapa/.test(z.sql));
        expect(mapa.map((z) => z.params.slice(1))).toEqual([['Anna Testowa', 'Anna'], ['Marta Testowa', 'Marta'], ['Ola Testowa', 'Ola'], ['Karolina Nowa', 'Karolina Nowa']]);
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.params.join(' ')).toMatch(/TERMINARZ: GRAFIK Z KADROMIERZA/);
        expect(log.params.join(' ')).toMatch(/Użytkownik Ola wczytał grafik z Kadromierza na 2027-01: Anna \(21 dni pracy, 10 wolnych\); Marta \(17 dni pracy, 14 wolnych\); Ola \(22 dni pracy, 9 wolnych\); Karolina Nowa \(5 dni pracy, 26 wolnych, nowa osoba w zespole\)\. Wizyt poza nową dostępnością: 1\./);
        expect(db.zap.some((z) => /Term_Sprawy/.test(z.sql) && z.params.some((p) => String(p) === 'E18:kadromierz:Anna:2027-01'))).toBe(true);
    });

    test('dopasowanie do osoby spoza zespołu albo dwie osoby na jedną — odmowa przed zapisem', async () => {
        const r1 = (await post(baza(), { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: { ...MAPA, 'Anna Testowa': 'Zenon' }, wymus: true })).body;
        expect(r1.status).toBe('error');
        expect(r1.message).toMatch(/Nie ma osoby „Zenon”/);
        const r2 = (await post(baza(), { action: 'trm_kadromierz_zapisz', miesiac: '2027-01', zmiany: PARS.zmiany, mapa: { ...MAPA, 'Ola Testowa': 'Anna' }, wymus: true })).body;
        expect(r2.message).toMatch(/Dwie osoby z pliku wskazują tę samą osobę w Estelio: Anna/);
    });
});

describe('wpięcie: AKCJE, panel, style', () => {
    const JS = fs.readFileSync(path.join(KORZEN, 'public', 'terminarz.js'), 'utf8');
    const CSS = fs.readFileSync(path.join(KORZEN, 'public', 'terminarz.css'), 'utf8');
    test('akcje w AKCJE modułu; karta importu w zakładce Grafik; funkcje panelu; style tabeli', () => {
        expect(M.AKCJE).toEqual(expect.arrayContaining(['trm_kadromierz_podglad', 'trm_kadromierz_zapisz']));
        expect(JS).toContain("Zapisz grafik</button></div></div>` + kadHtml();");
        expect(JS).toContain('<input type="file" id="trm-kad-plik" accept=".xls,.xlsx" onchange="TRM.kadWczytaj(this)">');
        for (const f of ['TRM.kadWczytaj = (input) =>', 'TRM.kadMapa = (i, val) =>', 'TRM.kadZapisz = async (podglad, wymus) =>']) expect(JS).toContain(f);
        expect(JS).toContain("api('trm_kadromierz_podglad', { plik_b64: b64, nazwa_pliku: f.name })");
        expect(JS).toContain('Dla porządku nadaj tej osobie dostęp (PIN) w Administracja → Dostępy.');
        expect(CSS).toMatch(/\.trm-kad-tabela \{ border-collapse:collapse;/);
    });
});
