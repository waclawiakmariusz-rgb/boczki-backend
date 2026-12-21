// tests/rozliczenia.test.js — Rozliczenia ZA WYKONANIE (routes/rozliczenia.js, 21.12.2026): drugi model rozliczeń dla salonów
// z dodatkiem rozliczenia_wykonanie (Ambasada). Boczki rozliczają za sprzedaż i mają zostać bez zmian — test „bez dodatku” pilnuje,
// że każda akcja roz_* odmawia, a panel ma chip, zakładkę i pozycję menu ukryte, dopóki dodatek nie jest włączony.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const R = require('../routes/rozliczenia');

const KORZEN = path.join(__dirname, '..');
const T = 'salon-test-001';
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));

function atrapaBazy(odpowiedzi) {
    const zap = [];
    const wykonaj = (sql, params) => { zap.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] }); for (const [re, w] of odpowiedzi) if (re.test(sql)) return typeof w === 'function' ? w(sql, params) : w; return []; };
    const query = (sql, p, cb) => { const c = typeof p === 'function' ? p : cb; const params = typeof p === 'function' ? [] : p; let w; try { w = wykonaj(sql, params); } catch (e) { return c && c(e); } if (c) c(null, w); };
    return { query, zap };
}
const cichy = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
function app(db, dodatek) { const a = express(); a.use(express.json()); a.use('/api', R(db, { log: cichy, hasFeature: (t, k, cb) => cb(!!dodatek) })); return a; }
const post = (a, body) => request(a).post('/api/rozliczenia').send({ tenant_id: T, rola: 'manager', pracownik: 'Ola', ...body });

const KONFIG = {
    pracownicy: [
        { pracownik: 'Marta', stawka_pozostale: 20, stawka_kosmetyki: 10, grupy: [{ nazwa: 'Paznokcie', pozycje: [{ kategoria: 'Manicure hybrydowy', wariant: '' }, { kategoria: 'Utwardzenie żelem', wariant: '' }], stawka: 30 }] },
        { pracownik: 'Anna', stawka_pozostale: null, stawka_kosmetyki: null, grupy: [] },
    ],
    pakiety: [{ kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', jednostki: 5 }],
};
const SPRZEDAZ = [
    { id: 'S1', data_sprzedazy: '2026-12-03 10:00:00', klient: 'A', zabieg: 'Manicure hybrydowy', szczegoly: '', sprzedawca: 'Marta', kwota: '130.00', platnosc: 'Karta', status: 'AKTYWNY', kategoria_produktu: null },
    { id: 'S2', data_sprzedazy: '2026-12-04 10:00:00', klient: 'B', zabieg: 'Utwardzenie żelem', szczegoly: 'ze zdobieniem [Rabat: -10 zł]', sprzedawca: 'Marta', kwota: '160.00', platnosc: 'Gotówka', status: 'AKTYWNY', kategoria_produktu: null },
    { id: 'S3', data_sprzedazy: '2026-12-05 10:00:00', klient: 'C', zabieg: 'Masaż', szczegoly: '', sprzedawca: 'Marta, Anna', kwota: '200.00', platnosc: 'Portfel', status: 'AKTYWNY', kategoria_produktu: null },
    { id: 'S4', data_sprzedazy: '2026-12-06 10:00:00', klient: 'D', zabieg: 'Kosmetyk: Krem', szczegoly: '1 szt.', sprzedawca: 'Marta', kwota: '100.00', platnosc: 'Karta', status: 'AKTYWNY', kategoria_produktu: 'kosmetyk' },
    { id: 'S5', data_sprzedazy: '2026-12-07 10:00:00', klient: 'E', zabieg: 'endermologia', szczegoly: 'pakiet 5 zabiegów', sprzedawca: 'Ola', kwota: '1000.00', platnosc: 'Przelew', status: 'AKTYWNY', kategoria_produktu: null },
    { id: 'S6', data_sprzedazy: '2026-12-08 10:00:00', klient: 'F', zabieg: 'Masaż', szczegoly: '', sprzedawca: 'Anna', kwota: '-50.00', platnosc: 'Zwrot', status: 'AKTYWNY', kategoria_produktu: null },
    { id: 'S7', data_sprzedazy: '2026-12-09 10:00:00', klient: 'G', zabieg: 'pedicure', szczegoly: 'hybrydowy [Rabat: -100%]', sprzedawca: 'Anna', kwota: '0.00', platnosc: 'Gotówka', status: 'AKTYWNY', kategoria_produktu: null },
    { id: 'S8', data_sprzedazy: '2026-12-10 10:00:00', klient: 'H', zabieg: 'Masaż', szczegoly: '', sprzedawca: 'Anna', kwota: '300.00', platnosc: 'Ręczne', status: 'AKTYWNY', kategoria_produktu: null },
    { id: 'S9', data_sprzedazy: '2026-12-11 10:00:00', klient: 'I', zabieg: 'Masaż', szczegoly: '', sprzedawca: 'Anna', kwota: '400.00', platnosc: 'Karta', status: 'USUNIĘTY', kategoria_produktu: null },
];
const WYKONANIA = [
    { id: 1, data_wykonania: '2026-12-12', klient: 'E', sprzedaz_id: 'S5', kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', wykonawca: 'Marta', kwota: '200.00', bez_prowizji: 0, uwagi: '', usunieto: null },
    { id: 2, data_wykonania: '2026-12-13', klient: 'E', sprzedaz_id: 'S5', kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', wykonawca: 'Anna', kwota: '0.00', bez_prowizji: 1, uwagi: 'poprawka', usunieto: null },
];

describe('czyste funkcje', () => {
    test('jednostkiZNazwy: pakiet/seria/x/szt, bez sufiksu rabatu; pojedynczy zabieg → null', () => {
        expect(R.jednostkiZNazwy('endermologia pakiet 10 zabiegów')).toBe(10);
        expect(R.jednostkiZNazwy('Twarz, szyja, dekolt seria 3 zabiegów [Rabat: -35 zł]')).toBe(3);
        expect(R.jednostkiZNazwy('15x')).toBe(15);
        expect(R.jednostkiZNazwy('Tropokolagen 1 ampułka pakiet 3 zabiegów')).toBe(3);
        expect(R.jednostkiZNazwy('pojedynczy zabieg')).toBeNull();
        expect(R.jednostkiZNazwy('Tropokolagen 2 ampułki')).toBeNull();
    });

    test('czyPakiet: kategoria i wariant (fragment, bez wielkości liter, bez sufiksu rabatu)', () => {
        const def = [{ kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', jednostki: 5 }, { kategoria: 'Sirion', wariant: '', jednostki: 4 }];
        expect(R.czyPakiet(def, 'Endermologia', 'pakiet 5 zabiegów [Rabat: -35 zł]').jednostki).toBe(5);
        expect(R.czyPakiet(def, 'endermologia', 'pojedynczy zabieg')).toBeNull();
        expect(R.czyPakiet(def, 'sirion', 'Ramiona seria 4 zabiegów').jednostki).toBe(4);
        expect(R.czyPakiet([], 'endermologia', 'pakiet 5 zabiegów')).toBeNull();
    });

    test('dopasujGrupe i czyKosmetyk', () => {
        const grupy = KONFIG.pracownicy[0].grupy;
        expect(R.dopasujGrupe(grupy, 'manicure hybrydowy', 'ze zdobieniem').nazwa).toBe('Paznokcie');
        expect(R.dopasujGrupe(grupy, 'Masaż', '')).toBeNull();
        expect(R.czyKosmetyk({ zabieg: 'Kosmetyk: Krem', kategoria_produktu: null })).toBe(true);
        expect(R.czyKosmetyk({ zabieg: 'Krem', kategoria_produktu: 'suplement' })).toBe(true);
        expect(R.czyKosmetyk({ zabieg: 'Masaż', kategoria_produktu: null })).toBe(false);
    });

    test('policzRaport: grupy, pozostałe, kosmetyki, pakiet poza utargiem sprzedającego, zdjęcia z pakietu dla wykonującego, pominięcia', () => {
        const r = R.policzRaport({ sprzedaz: SPRZEDAZ, wykonania: WYKONANIA, konfig: KONFIG, widacProwizje: true });
        const marta = r.osoby.find((o) => o.imie === 'Marta'), anna = r.osoby.find((o) => o.imie === 'Anna');
        expect(r.osoby.map((o) => o.imie)).toEqual(['Marta', 'Anna']);                 // Ola sprzedała tylko pakiet → bez karty
        expect(marta.grupy[0]).toEqual({ nazwa: 'Paznokcie', utarg: 290, n: 2, stawka: 30, prowizja: 87 });
        expect(marta.pozostale).toEqual({ utarg: 300, n: 2, stawka: 20, prowizja: 60 });   // masaż 100 (po równo z Anną) + 200 z pakietu
        expect(marta.kosmetyki).toEqual({ utarg: 100, n: 1, stawka: 10, prowizja: 10 });
        expect(marta.zabiegi).toBe(590); expect(marta.razem).toBe(690); expect(marta.prowizja_razem).toBe(157);
        expect(anna.pozostale).toEqual({ utarg: 100, n: 2, stawka: null, prowizja: null });   // 100 z masażu + 0 zł z pakietu (bez prowizji)
        expect(anna.prowizja_razem).toBeNull();
        expect(anna.lista.find((x) => x.zrodlo === 'pakiet').bez_prowizji).toBe(true);
        expect(r.pakiety).toEqual([{ sprzedaz_id: 'S5', data: '2026-12-07', klient: 'E', zabieg: 'endermologia — pakiet 5 zabiegów', kwota: 1000, sprzedawca: 'Ola', jednostki: 5 }]);
        expect(r.pominiete).toEqual({ zwroty: 1, zero: 1, reczne: 1, kosmetyki: 1 });
        expect(marta.lista.map((x) => x.data)).toEqual(['2026-12-12', '2026-12-05', '2026-12-04', '2026-12-03']);
    });

    test('policzRaport bez prawa do prowizji: ani stawek, ani kwot prowizji w odpowiedzi', () => {
        const r = R.policzRaport({ sprzedaz: SPRZEDAZ, wykonania: WYKONANIA, konfig: KONFIG, widacProwizje: false });
        const marta = r.osoby[0];
        expect(marta.grupy[0]).toEqual({ nazwa: 'Paznokcie', utarg: 290, n: 2 });
        expect(marta.pozostale).toEqual({ utarg: 300, n: 2 });
        expect(marta.prowizja_razem).toBeUndefined(); expect(marta.prowizja_zabiegi).toBeUndefined();
        expect(JSON.stringify(r)).not.toMatch(/stawka|prowizja/);
    });
});

describe('akcje roz_* — dodatek, rola, konfiguracja, pakiety klientki, zdjęcie zabiegu, raport', () => {
    const wiersze = () => [
        [/FROM Rozliczenia_Ustawienia/, [{ manager_widzi_prowizje: 0, po_terminie_liczy: 1 }]],
        [/FROM Rozliczenia_Pracownicy/, [{ pracownik: 'Marta', stawka_pozostale: '20.00', stawka_kosmetyki: '10.00' }]],
        [/FROM Rozliczenia_Grupy/, [{ id: 7, pracownik: 'Marta', nazwa: 'Paznokcie', pozycje: JSON.stringify(KONFIG.pracownicy[0].grupy[0].pozycje), stawka: '30.00', kolejnosc: 0 }]],
        [/FROM Rozliczenia_Pakiety/, [{ id: 3, kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', jednostki: 5 }]],
        [/SELECT DISTINCT kategoria, wariant, cena FROM Uslugi/, [{ kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', cena: '1000.00' }, { kategoria: 'Masaż', wariant: '', cena: '200.00' }]],
        [/SELECT imie FROM Pracownicy/, [{ imie: 'Marta' }, { imie: 'Anna' }]],
        [/FROM Sprzedaz WHERE tenant_id = \? AND id_klienta = \?/, [SPRZEDAZ[4]]],
        [/FROM Sprzedaz WHERE tenant_id = \? AND id = \?/, [{ ...SPRZEDAZ[4], id_klienta: '1006' }]],
        [/SELECT sprzedaz_id, COUNT\(\*\) AS n FROM Rozliczenia_Wykonania/, [{ sprzedaz_id: 'S5', n: 2 }]],
        [/SELECT COUNT\(\*\) AS n FROM Rozliczenia_Wykonania/, [{ n: 2 }]],
        [/FROM Rozliczenia_Wykonania WHERE tenant_id = \? AND id_klienta = \?/, WYKONANIA.slice(0, 1)],
        [/FROM Sprzedaz WHERE tenant_id = \? AND DATE_FORMAT/, SPRZEDAZ],
        [/FROM Rozliczenia_Wykonania WHERE tenant_id = \? AND DATE_FORMAT/, WYKONANIA],
        [/INSERT INTO Rozliczenia_Wykonania/, { insertId: 44 }],
        [/UPDATE Rozliczenia_Wykonania SET usunieto/, { affectedRows: 1 }],
    ];

    test('BOCZKI BEZ ZMIAN: bez dodatku każda akcja odmawia (kod DODATEK) i nie czyta tabel rozliczeń', async () => {
        const db = atrapaBazy(wiersze());
        const a = app(db, false);
        for (const action of ['roz_konfig_get', 'roz_konfig_zapisz', 'roz_pakiety_klienta', 'roz_wykonanie_dodaj', 'roz_wykonanie_usun', 'roz_raport']) {
            const { body } = await post(a, { action, miesiac: '2026-12', id: 1 });
            expect(body).toEqual(expect.objectContaining({ status: 'error', code: 'DODATEK' }));
        }
        expect(db.zap.filter((z) => /Rozliczenia_|Sprzedaz/.test(z.sql) && !/CREATE TABLE/.test(z.sql))).toHaveLength(0);
    });

    test('recepcja i kosmetolog: odmowa (kod ROLA) nawet z dodatkiem', async () => {
        const a = app(atrapaBazy(wiersze()), true);
        for (const rola of ['Recepcja', 'kosmetolog', '']) {
            const { body } = await post(a, { action: 'roz_raport', miesiac: '2026-12', rola });
            expect(body).toEqual(expect.objectContaining({ status: 'error', code: 'ROLA' }));
        }
    });

    test('roz_konfig_get: manager bez stawek, właściciel ze stawkami; cennik z podpowiedzią liczby zabiegów', async () => {
        const a = app(atrapaBazy(wiersze()), true);
        const m = (await post(a, { action: 'roz_konfig_get' })).body;
        expect(m.status).toBe('success'); expect(m.widacProwizje).toBe(false); expect(m.wlasciciel).toBe(false);
        expect(m.konfig.pracownicy[0]).toEqual({ pracownik: 'Marta', grupy: [{ id: 7, nazwa: 'Paznokcie', pozycje: KONFIG.pracownicy[0].grupy[0].pozycje }] });
        expect(m.konfig.pakiety).toEqual([{ id: 3, kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', jednostki: 5 }]);
        expect(m.cennik[0].jednostki).toBe(5); expect(m.cennik[1].jednostki).toBeNull();
        expect(m.pracownicy_salonu).toEqual(['Marta', 'Anna']);
        const w = (await post(a, { action: 'roz_konfig_get', rola: 'Admin' })).body;
        expect(w.widacProwizje).toBe(true); expect(w.wlasciciel).toBe(true);
        expect(w.konfig.pracownicy[0].stawka_pozostale).toBe(20); expect(w.konfig.pracownicy[0].grupy[0].stawka).toBe(30);
    });

    test('roz_konfig_zapisz: manager nie zmienia stawek ani widoczności, właściciel tak; pakiety i grupy zapisane', async () => {
        const db = atrapaBazy(wiersze());
        const a = app(db, true);
        const konfig = { ustawienia: { manager_widzi_prowizje: true, po_terminie_liczy: false }, pracownicy: [{ pracownik: 'Marta', stawka_pozostale: 50, stawka_kosmetyki: 50, grupy: [{ nazwa: 'Paznokcie', pozycje: [{ kategoria: 'Manicure hybrydowy' }], stawka: 99 }, { nazwa: 'Nowa', pozycje: [{ kategoria: 'Masaż', wariant: '' }], stawka: 5 }] }], pakiety: [{ kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', jednostki: 5 }, { kategoria: 'Sirion', wariant: '', jednostki: 1 }] };
        const m = (await post(a, { action: 'roz_konfig_zapisz', konfig })).body;
        expect(m.status).toBe('success');
        const ust = db.zap.find((z) => /INSERT INTO Rozliczenia_Ustawienia/.test(z.sql));
        expect(ust.params.slice(0, 3)).toEqual([T, 0, 0]);                                   // widoczność bez zmian (manager), po_terminie wyłączone
        const prac = db.zap.find((z) => /INSERT INTO Rozliczenia_Pracownicy/.test(z.sql));
        expect(prac.params).toEqual([T, 'Marta', 20, 10]);                                  // stare stawki zostają
        const grupy = db.zap.filter((z) => /INSERT INTO Rozliczenia_Grupy/.test(z.sql));
        expect(grupy.map((g) => [g.params[2], g.params[4]])).toEqual([['Paznokcie', 30], ['Nowa', null]]);   // stara stawka grupy zostaje, nowa bez
        const pak = db.zap.filter((z) => /INSERT INTO Rozliczenia_Pakiety/.test(z.sql));
        expect(pak.map((p) => p.params.slice(1))).toEqual([['endermologia', 'pakiet 5 zabiegów', 5]]);        // 1 zabieg to nie pakiet
        db.zap.length = 0;
        const w = (await post(a, { action: 'roz_konfig_zapisz', konfig, rola: 'megaadmin' })).body;
        expect(w.status).toBe('success');
        expect(db.zap.find((z) => /INSERT INTO Rozliczenia_Ustawienia/.test(z.sql)).params.slice(0, 3)).toEqual([T, 1, 0]);
        expect(db.zap.find((z) => /INSERT INTO Rozliczenia_Pracownicy/.test(z.sql)).params).toEqual([T, 'Marta', 50, 50]);
        expect(db.zap.filter((z) => /INSERT INTO Rozliczenia_Grupy/.test(z.sql)).map((g) => g.params[4])).toEqual([99, 5]);
    });

    test('roz_pakiety_klienta: pakiet z licznikiem zdjętych i kwotą na zabieg; zdjęte zabiegi klientki', async () => {
        const a = app(atrapaBazy(wiersze()), true);
        const { body } = await post(a, { action: 'roz_pakiety_klienta', id_klienta: '1006', klient: 'E' });
        expect(body.status).toBe('success');
        expect(body.pakiety).toEqual([expect.objectContaining({ sprzedaz_id: 'S5', kategoria: 'endermologia', wariant: 'pakiet 5 zabiegów', kwota: 1000, jednostki: 5, wykorzystane: 2, pozostalo: 3, kwota_na_zabieg: 200, sprzedawca: 'Ola' })]);
        expect(body.wykonania).toHaveLength(1);
        expect(body.wykonania[0]).toEqual(expect.objectContaining({ data_wykonania: '2026-12-12', wykonawca: 'Marta', kwota: 200, bez_prowizji: false }));
    });

    test('roz_wykonanie_dodaj: kwota = pakiet ÷ zabiegi, licznik, Dziennik; bez prowizji = 0 zł; pakiet wyczerpany → odmowa', async () => {
        const db = atrapaBazy(wiersze());
        const a = app(db, true);
        const { body } = await post(a, { action: 'roz_wykonanie_dodaj', sprzedaz_id: 'S5', wykonawca: 'Marta', data: '2026-12-14', uwagi: 'trzeci' });
        await czekaj(20);
        expect(body).toEqual(expect.objectContaining({ status: 'success', id: 44, kwota: 200, wykorzystane: 3, jednostki: 5 }));
        const ins = db.zap.find((z) => /INSERT INTO Rozliczenia_Wykonania/.test(z.sql));
        expect(ins.params).toEqual([T, '2026-12-14', '1006', 'E', 'S5', 'endermologia', 'pakiet 5 zabiegów', 'Marta', 200, 0, 'trzeci', 'Ola']);
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.params.join(' ')).toMatch(/ZDJĘCIE ZABIEGU Z PAKIETU/); expect(log.params.join(' ')).toMatch(/wykonał\(a\): Marta \| 2026-12-14 \| 3\/5/);
        db.zap.length = 0;
        const bez = (await post(a, { action: 'roz_wykonanie_dodaj', sprzedaz_id: 'S5', wykonawca: 'Anna', data: '2026-12-14', bez_prowizji: true })).body;
        expect(bez.kwota).toBe(0);
        expect(db.zap.find((z) => /INSERT INTO Rozliczenia_Wykonania/.test(z.sql)).params.slice(8, 10)).toEqual([0, 1]);
        const zle = (await post(a, { action: 'roz_wykonanie_dodaj', sprzedaz_id: 'S5', wykonawca: 'Anna', data: '14.12.2026' })).body;
        expect(zle.status).toBe('error');
        const pelny = app(atrapaBazy([[/SELECT COUNT\(\*\) AS n FROM Rozliczenia_Wykonania/, [{ n: 5 }]], ...wiersze()]), true);   // pierwszy pasujący wzorzec wygrywa: 5 z 5 zdjętych
        const w = (await post(pelny, { action: 'roz_wykonanie_dodaj', sprzedaz_id: 'S5', wykonawca: 'Anna', data: '2026-12-14' })).body;
        expect(w).toEqual(expect.objectContaining({ status: 'error', code: 'PAKIET_WYKORZYSTANY' }));
    });

    test('roz_wykonanie_usun: miękkie usunięcie z autorem', async () => {
        const db = atrapaBazy(wiersze());
        const { body } = await post(app(db, true), { action: 'roz_wykonanie_usun', id: 1 });
        expect(body.status).toBe('success');
        const upd = db.zap.find((z) => /UPDATE Rozliczenia_Wykonania SET usunieto = NOW\(\), usunal = \?/.test(z.sql));
        expect(upd.params).toEqual(['Ola', T, 1]);
    });

    test('roz_raport: manager bez prowizji, właściciel z prowizjami; zapytania po miesiącu', async () => {
        const db = atrapaBazy(wiersze());
        const a = app(db, true);
        const m = (await post(a, { action: 'roz_raport', miesiac: '2026-12' })).body;
        expect(m.status).toBe('success'); expect(m.widacProwizje).toBe(false);
        expect(m.osoby[0].imie).toBe('Marta'); expect(m.osoby[0].grupy[0]).toEqual({ nazwa: 'Paznokcie', utarg: 290, n: 2 });
        expect(db.zap.find((z) => /FROM Sprzedaz WHERE tenant_id = \? AND DATE_FORMAT/.test(z.sql)).params).toEqual([T, '2026-12']);
        const w = (await post(a, { action: 'roz_raport', miesiac: '2026-12', rola: 'admin' })).body;
        expect(w.widacProwizje).toBe(true); expect(w.osoby[0].prowizja_razem).toBe(157);
        expect((await post(a, { action: 'roz_raport', miesiac: 'grudzień' })).body.status).toBe('error');
    });
});

describe('wpięcie: server.js i panel — nic nie widać bez dodatku', () => {
    const SERVER = fs.readFileSync(path.join(KORZEN, 'server.js'), 'utf8');
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');

    test('server.js: moduł zamontowany, akcje roz_* w dyspozytorze', () => {
        expect(SERVER).toContain("const rozliczeniaRoutes = require('./routes/rozliczenia')(db);");
        expect(SERVER).toContain("app.use('/api', rozliczeniaRoutes);");
        expect(SERVER).toContain("const rozliczeniaActions = ['roz_konfig_get', 'roz_konfig_zapisz', 'roz_pakiety_klienta', 'roz_wykonanie_dodaj', 'roz_wykonanie_usun', 'roz_raport'];");
        expect(SERVER).toMatch(/rozliczeniaActions\.includes\(action\)\) \{\s*req\.url = '\/rozliczenia';/);
    });

    test('panel: chip Analizy i zakładka Pakiety domyślnie ukryte; pozycja menu tylko z dodatkiem i dla ról zarządzających; blok kompiluje się', () => {
        expect(INDEX).toContain('<button class="an_tab" id="an_tab-rozliczenia" onclick="an_goTo(\'rozliczenia\')" data-view="rozliczenia" style="display:none;">🧮 Rozliczenia</button>');
        expect(INDEX).toContain('<button class="pp-tab" id="pp-tab-pakiety" style="display:none;" onclick="przelaczTabProfilu(\'pakiety\',this)">📦 Pakiety</button>');
        expect(INDEX).toContain("'rozliczenia_wykonanie': { label: 'Rozliczenia', icon: '🧮', sectionId: 'rozliczenia-kreator', zarzadzanie: true, init: 'roz_kreatorInit()' },");
        expect(INDEX).toContain("if (cfg.zarzadzanie && !(typeof roz_mozeWidziec === 'function' && roz_mozeWidziec())) return false;");
        expect(INDEX).toContain("'an_view-rozliczenia', 'an_view-archiwum'");
        expect(INDEX).toContain('<div id="rozliczenia-kreator" class="section">');
        expect(INDEX).toContain('<div id="tab-profil-pakiety" style="display:none;">');
        expect((INDEX.match(/if \(id === 'rozliczenia' && typeof roz_raportInit === 'function'\) roz_raportInit\(\);/g) || []).length).toBeGreaterThanOrEqual(2);
        const blok = INDEX.slice(INDEX.indexOf('const ROZ_ROLE = '), INDEX.indexOf('// (Ustalenia z Estelio — ciąg dalszy)'));
        expect(() => new Function(blok)).not.toThrow();
        // widoczność: dodatek + rola — wycinamy funkcje i sprawdzamy na atrapach
        const wytnij = (h) => { const s = blok.indexOf(h); let i = blok.indexOf('{', s), g = 0; for (; i < blok.length; i++) { if (blok[i] === '{') g++; else if (blok[i] === '}') { g--; if (g === 0) return blok.slice(s, i + 1); } } };
        const kod = "const ROZ_ROLE = ['manager', 'admin', 'megaadmin'];" + wytnij('function roz_rola()') + wytnij('function roz_mozeWidziec()') + wytnij('function roz_dodatek()') + wytnij('function roz_aktualizujWidocznosc()') + '; return roz_aktualizujWidocznosc;';
        const uruchom = (rola, dodatek) => { const chip = { style: { display: 'none' } }, tab = { style: { display: 'none' } }; new Function('localStorage', 'hasFeature', 'document', kod)({ getItem: () => rola }, () => dodatek, { getElementById: (id) => (id === 'an_tab-rozliczenia' ? chip : tab) })(); return [chip.style.display, tab.style.display]; };
        expect(uruchom('Manager', true)).toEqual(['', '']);
        expect(uruchom('Manager', false)).toEqual(['none', 'none']);     // Boczki: dodatek wyłączony
        expect(uruchom('Recepcja', true)).toEqual(['none', 'none']);
    });

    test('zdjęcie zabiegu z vouchera = zwykła sprzedaż z Portfela (add_multi_sale), aktywne wpłaty z portfela', () => {
        const blok = INDEX.slice(INDEX.indexOf('const ROZ_ROLE = '), INDEX.indexOf('// (Ustalenia z Estelio — ciąg dalszy)'));
        const wytnij = (h) => { const s = blok.indexOf(h); let i = blok.indexOf('{', s), g = 0; for (; i < blok.length; i++) { if (blok[i] === '{') g++; else if (blok[i] === '}') { g--; if (g === 0) return blok.slice(s, i + 1); } } };
        const f = new Function(wytnij('function roz_sprzedazZVouchera(p)') + '; return roz_sprzedazZVouchera;')();
        expect(f({ wykonawca: 'Marta', pracownik: 'Ola', klient: 'Anna Nowak', id_klienta: '1006', kategoria: 'Manicure hybrydowy', wariant: '', kwota: 130, depositId: 'DEP-V' })).toEqual({
            action: 'add_multi_sale', sprzedawca: ['Marta'], pracownik: 'Ola', klient: 'Anna Nowak', id_klienta: '1006',
            pozycje: [{ typ: 'Zabieg', kategoria: 'Manicure hybrydowy', wariant: '', kwota: '130', platnosc: 'Portfel', depositId: 'DEP-V' }],
        });
        const g = new Function(wytnij('function roz_voucheryZPortfela(historia)') + '; return roz_voucheryZPortfela;')();
        const v = g([
            { id: 'DEP-V', typ: 'WPŁATA', status: 'AKTYWNY', kwota: '600.00', cel: 'voucher', bon: 1, pracownicy: 'Ola', data: '2026-12-10 12:00:00' },
            { id: 'DEP-U', typ: 'WPŁATA', status: 'WYKORZYSTANY', kwota: '300.00', cel: 'x', bon: 0 },
            { id: 'DEP-R', typ: 'WPŁATA', status: 'AKTYWNY', kwota: '0.00', cel: 'y', bon: 0 },
            { id: 'DEP-K', typ: 'KARA', status: 'AKTYWNY', kwota: '50.00', cel: 'z', bon: 0 },
        ]);
        expect(v).toEqual([{ id: 'DEP-V', kwota: 600, cel: 'voucher', bon: true, pracownicy: 'Ola', data: '2026-12-10', metoda: '' }]);
        expect(INDEX).toContain('✂️ Zdejmij z ${v.bon ? \'vouchera\' : \'zadatku\'}');
        expect(INDEX).toContain("fetch(API_URL + '?action=get_wallet&klient='");
    });
});
