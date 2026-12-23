// tests/kontrola-stanu.test.js — Kontrola stanu (routes/kontrola-stanu.js, 23.12.2026): historia ruchów produktu złożona z Dziennika,
// Sprzedaży i stanu Magazynu; lista zbiorcza; powód ręcznej zmiany ilości w edycji produktu; wpięcie w server.js i panel.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const K = require('../routes/kontrola-stanu');

const KORZEN = path.join(__dirname, '..');
const T = 'salon-test-001';

function atrapaBazy(odpowiedzi) {
    const zap = [];
    const wykonaj = (sql, params) => { zap.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] }); for (const [re, w] of odpowiedzi) if (re.test(sql)) return typeof w === 'function' ? w(sql, params) : w; return []; };
    const query = (sql, p, cb) => { const c = typeof p === 'function' ? p : cb; const params = typeof p === 'function' ? [] : p; let w; try { w = wykonaj(sql, params); } catch (e) { return c && c(e); } if (c) c(null, w); };
    return { query, zap };
}
const cichy = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
function app(db) { const a = express(); a.use(express.json()); a.use('/api', K(db, { log: cichy })); return a; }
const post = (a, body) => request(a).post('/api/kontrola-stanu').send({ tenant_id: T, rola: 'manager', pracownik: 'Ola', ...body });

const LOGI = [
    { data_zdarzenia: '2026-01-05 10:00:00', akcja: 'SYSTEM', pracownik: 'Marta', opis: 'Krem X stary (1 szt.) [Detal]' },
    { data_zdarzenia: '2026-02-01 09:00:00', akcja: 'EDYCJA KOSMETYKU', pracownik: 'Marta', opis: 'Krem X stary -> Krem X stary (250 zł)' },
    { data_zdarzenia: '2026-03-01 10:00:00', akcja: 'PRZYJĘCIE TOWARU', pracownik: 'Ania', opis: 'Krem X stary (2 szt.) [Detal]' },
    { data_zdarzenia: '2026-03-10 10:00:00', akcja: 'EDYCJA PRODUKTU', pracownik: 'Ania', opis: 'Krem X: Nazwa: Krem X stary -> Krem X | Ilość: 3.00 -> 2' },
    { data_zdarzenia: '2026-04-01 12:00:00', akcja: 'SPRZEDAŻ DETAL', pracownik: 'Ola', opis: 'Krem X: [ID:P1 -1] ' },
    { data_zdarzenia: '2026-05-01 12:00:00', akcja: 'SPRZEDAŻ DETAL', pracownik: 'Ola', opis: 'Krem X: [ID:P1 -1] ' },
    { data_zdarzenia: '2026-05-02 09:00:00', akcja: 'PRZYWRÓCENIE STANU', pracownik: 'Ola', opis: 'Krem X: +1 szt. (partia ID:P1, było 0 → 1)' },
    { data_zdarzenia: '2026-06-01 10:00:00', akcja: 'MAGAZYN INWENTARYZACJA', pracownik: 'Gosia', opis: 'Krem X (Stan: 1 -> 3)' },
    { data_zdarzenia: '2026-07-01 10:00:00', akcja: 'EDYCJA PRODUKTU', pracownik: 'Gosia', opis: 'Krem X: Ilość: 3.00 -> 2 | Powód: zużycie w gabinecie' },
    { data_zdarzenia: '2026-07-02 10:00:00', akcja: 'EDYCJA PRODUKTU', pracownik: 'Gosia', opis: 'Krem X: Ważność: 2027-01-01 -> 2028-01-01' },
    { data_zdarzenia: '2026-07-03 10:00:00', akcja: 'PRZYJĘCIE TOWARU', pracownik: 'Gosia', opis: 'Krem X MINI (1 szt.) [Detal]' },   // inny produkt o dłuższej nazwie
];
const SPRZEDAZ = [
    { id: 'S1', data_sprzedazy: '2026-04-01 12:00:05', klient: 'Anna', zabieg: 'Kosmetyk: Krem X', szczegoly: '1 szt.', kwota: '230.00', platnosc: 'Mix', sprzedawca: 'Ola', status: 'AKTYWNY' },
    { id: 'S2', data_sprzedazy: '2026-05-01 12:00:03', klient: 'Beata', zabieg: 'Kosmetyk: Krem X', szczegoly: '1 szt.', kwota: '250.00', platnosc: 'Karta', sprzedawca: 'Ola', status: 'USUNIĘTY' },
    { id: 'S3', data_sprzedazy: '2026-08-01 11:00:00', klient: 'Celina', zabieg: 'Suplement: Krem X', szczegoly: '1 szt.', kwota: '100.00', platnosc: 'Gotówka', sprzedawca: 'Ola', status: 'AKTYWNY' },
];
const PARTIE = [{ id: 'P1', nazwa_produktu: 'Krem X', typ: 'Kremy', ilosc: '1.00', min: '2.00', kategoria: 'Detal', data_waznosci: '2028-01-01', cena_netto: '100.00', cena_brutto: '123.00', kto_dodal: 'Ania', data_dodania: '2026-03-01 10:00:00' }];

describe('czyste funkcje', () => {
    test('nazwyProduktu: łańcuch zmian nazwy prowadzący do nazwy bieżącej, obce zmiany pominięte', () => {
        const nazwy = K.nazwyProduktu('Krem X', [
            { opis: 'Krem X: Nazwa: Krem X stary -> Krem X | Ilość: 3.00 -> 2' },
            { opis: 'Krem X stary: Nazwa: Krem X najstarszy -> Krem X stary' },
            { opis: 'Inny: Nazwa: A -> B' },
        ]);
        expect(nazwy).toEqual(['krem x', 'krem x stary', 'krem x najstarszy']);
        expect(K.nazwyProduktu('Serum', [])).toEqual(['serum']);
    });

    test('ruchZWpisu: każdy format Dziennika rozpoznany po treści, obcy produkt z dłuższą nazwą pominięty', () => {
        const n = ['krem x', 'krem x stary'];
        expect(K.ruchZWpisu(LOGI[0], n)).toMatchObject({ typ: 'przyjecie', ruch: 1, opis: 'stan otwarcia w systemie' });
        expect(K.ruchZWpisu(LOGI[1], n)).toMatchObject({ typ: 'cennik', ruch: 0, cena_cennik: 250 });
        expect(K.ruchZWpisu(LOGI[2], n)).toMatchObject({ typ: 'przyjecie', ruch: 2, opis: 'przyjęcie towaru [Detal]' });
        expect(K.ruchZWpisu(LOGI[3], n)).toEqual([expect.objectContaining({ typ: 'nazwa', ruch: 0 }), expect.objectContaining({ typ: 'edycja', ruch: -1, bez_sprzedazy: true })]);
        expect(K.ruchZWpisu(LOGI[4], n)).toMatchObject({ typ: 'sprzedaz', ruch: -1, partie: ['P1'] });
        expect(K.ruchZWpisu(LOGI[6], n)).toMatchObject({ typ: 'przywrocenie', ruch: 1, partie: ['P1'] });
        expect(K.ruchZWpisu(LOGI[7], n)).toMatchObject({ typ: 'inwentaryzacja', ruch: 2 });
        expect(K.ruchZWpisu(LOGI[8], n)).toEqual([expect.objectContaining({ typ: 'edycja', ruch: -1, powod: 'zużycie w gabinecie' })]);
        expect(K.ruchZWpisu(LOGI[9], n)).toBeNull();     // zmiana ważności nie rusza stanu
        expect(K.ruchZWpisu(LOGI[10], n)).toBeNull();    // „Krem X MINI” to inny produkt
        expect(K.ruchZWpisu({ akcja: 'MAGAZYN UPDATE', pracownik: 'Ola', data_zdarzenia: '2026-01-01', opis: 'Krem X (Stan: 5 -> 4)' }, n)).toMatchObject({ typ: 'korekta', ruch: -1, bez_sprzedazy: true });
    });

    test('zbudujHistorie: stan po każdym ruchu, sprzedaże dopasowane z klientką i kwotą, usunięta sprzedaż, sprzedaż bez Dziennika, podsumowanie', () => {
        const h = K.zbudujHistorie({ nazwa: 'Krem X', nazwy: ['krem x', 'krem x stary'], logi: LOGI, sprzedaz: SPRZEDAZ, partie: PARTIE, teraz: '2026-12-23T12:00:00' });
        expect(h.ruchy.map((r) => [r.typ, r.ruch, r.stan_po])).toEqual([
            ['przyjecie', 1, 1], ['cennik', 0, 1], ['przyjecie', 2, 3], ['nazwa', 0, 3], ['edycja', -1, 2],
            ['sprzedaz', -1, 1], ['sprzedaz', -1, 0], ['przywrocenie', 1, 1], ['inwentaryzacja', 2, 3], ['edycja', -1, 2], ['sprzedaz', -1, 1],
        ]);
        const s1 = h.ruchy[5], s2 = h.ruchy[6], s3 = h.ruchy[10];
        expect(s1).toMatchObject({ klient: 'Anna', kwota: 230, platnosc: 'Mix', sprzedaz_id: 'S1', usunieta: false });
        expect(s2).toMatchObject({ klient: 'Beata', usunieta: true });
        expect(s3).toMatchObject({ klient: 'Celina', kwota: 100, bez_dziennika: true });
        expect(h.ruchy[9].opis).toContain('powód: zużycie w gabinecie');
        expect(h.podsumowanie).toMatchObject({
            stan_dzis: 1, min: 2, weszlo: 3, sprzedano_szt: 2, sprzedano_zl: 330, bez_sprzedazy: 2, korekty_plus: 2, przywrocono: 1,
            pierwsze_zdarzenie: '2026-01-05', ostatnia_sprzedaz: '2026-08-01', dni_od_sprzedazy: 144, roznica: 0, pominiete: 2, cena_cennik: 250,
        });
        expect(h.partie[0]).toMatchObject({ id: 'P1', ilosc: 1, data_waznosci: '2028-01-01', cena_brutto: 123 });
        expect(h.nazwy_wczesniejsze).toEqual(['Krem X stary']);   // oryginalna pisownia, bez nazwy bieżącej
    });

    test('zbudujHistorie: różnica niewyjaśniona, gdy suma ruchów nie schodzi się ze stanem Magazynu', () => {
        const h = K.zbudujHistorie({ nazwa: 'Krem X', nazwy: ['krem x'], logi: [LOGI[2].opis ? { ...LOGI[2], opis: 'Krem X (2 szt.) [Detal]' } : LOGI[2]], sprzedaz: [], partie: [{ ...PARTIE[0], ilosc: '5.00' }] });
        expect(h.podsumowanie.roznica).toBe(3);
        expect(h.ruchy[0].stan_po).toBe(2);
    });

    test('zbudujListe: stan i minimum per produkt, sprzedaż 12 mies., wyszło bez sprzedaży, leżaki, sortowanie', () => {
        const lista = K.zbudujListe({
            magazyn: [
                { nazwa_produktu: 'Krem X', typ: 'Kremy', ilosc: '1.00', min: '2.00', kategoria: 'Detal' }, { nazwa_produktu: 'Krem X', typ: 'Kremy', ilosc: '0.00', min: '2.00', kategoria: 'Detal' },
                { nazwa_produktu: 'Serum', typ: 'Inne', ilosc: '5.00', min: '2.00', kategoria: 'Detal' }, { nazwa_produktu: 'Olejek', typ: 'Olejek', ilosc: '0.00', min: '0.00', kategoria: 'Gabinet' },
            ],
            sprzedaz12: [{ zabieg: 'Kosmetyk: Krem X', szczegoly: '1 szt.' }, { zabieg: 'Kosmetyk: Krem X', szczegoly: '2 szt.' }],
            ostatnieSprzedaze: [{ zabieg: 'Kosmetyk: Krem X', ostatnia: '2026-08-01 10:00:00' }],
            logi12: [
                { akcja: 'EDYCJA PRODUKTU', opis: 'Krem X: Ilość: 3.00 -> 2 | Powód: zużycie w gabinecie' },
                { akcja: 'MAGAZYN UPDATE', opis: 'Serum (Stan: 6 -> 5)' },
                { akcja: 'EDYCJA PRODUKTU', opis: 'Krem X: Nazwa: Krem X stary -> Krem X | Ilość: 3.00 -> 2' },
                { akcja: 'EDYCJA PRODUKTU', opis: 'Serum: Ilość: 2 -> 5' },
                { akcja: 'SPRZEDAŻ DETAL', opis: 'Serum: Ilość: 5 -> 4' },
            ],
            teraz: '2026-12-23T12:00:00',
        });
        expect(lista.map((p) => p.nazwa)).toEqual(['Krem X', 'Serum', 'Olejek']);
        expect(lista[0]).toMatchObject({ stan: 1, min: 2, partie: 2, sprzedano_12m: 3, bez_sprzedazy_12m: 2, ostatnia_sprzedaz: '2026-08-01', dni_od_sprzedazy: 144, ponizej_min: true, lezak: false });
        expect(lista[1]).toMatchObject({ stan: 5, bez_sprzedazy_12m: 1, ostatnia_sprzedaz: '', ponizej_min: false, lezak: true });
        expect(lista[2]).toMatchObject({ stan: 0, lezak: false, ponizej_min: false });
    });
});

describe('poprawki po zgłoszeniu z 23.12.2026 („estGen Aktywna pasta”: jedna sprzedaż pokazana dwa razy)', () => {
    const partia = (ilosc) => [{ ...PARTIE[0], nazwa_produktu: 'Pasta', ilosc }];
    const przyjecie = { data_zdarzenia: '2026-04-01 19:38:57', akcja: 'SYSTEM', pracownik: 'Marta', opis: 'Pasta (3 szt.) [Detal]' };
    const wpis = (kiedy) => ({ data_zdarzenia: kiedy, akcja: 'SPRZEDAŻ DETAL', pracownik: 'DominikaD', opis: 'Pasta: [ID:P1 -1] ' });
    const sprz = (id, kiedy, klient) => ({ id, data_sprzedazy: kiedy, klient, zabieg: 'Kosmetyk: Pasta', szczegoly: '1 szt.', kwota: '150.00', platnosc: 'Karta', sprzedawca: 'DominikaD', status: 'AKTYWNY' });
    const hist = (logi, sprzedaz, ilosc) => K.zbudujHistorie({ nazwa: 'Pasta', nazwy: ['pasta'], logi, sprzedaz, partie: partia(ilosc), teraz: '2026-12-23T12:00:00' });

    test('Dziennik równo 2 h po Sprzedaży (ten sam paragon): jedna sprzedaż z klientką, stan 3 → 2, bez różnicy', () => {
        const h = hist([przyjecie, wpis('2026-08-21 12:22:19')], [sprz('S1', '2026-08-21 10:22:19', 'Natalia')], '2.00');
        expect(h.ruchy.map((r) => [r.typ, r.ruch, r.stan_po])).toEqual([['przyjecie', 3, 3], ['sprzedaz', -1, 2]]);
        expect(h.ruchy[1]).toMatchObject({ klient: 'Natalia', kwota: 150, sprzedaz_id: 'S1', partie: ['P1'] });
        expect(h.ruchy[1].bez_dziennika).toBeUndefined();
        expect(h.podsumowanie).toMatchObject({ stan_dzis: 2, sprzedano_szt: 1, sprzedano_zl: 150, roznica: 0 });
    });

    test('różnica równo 1 h też łączy, w obie strony; 90 minut to już dwie różne sprawy', () => {
        expect(hist([przyjecie, wpis('2026-11-10 11:00:10')], [sprz('S1', '2026-11-10 12:00:00', 'A')], '2.00').podsumowanie).toMatchObject({ sprzedano_szt: 1, roznica: 0 });
        const h = hist([przyjecie, wpis('2026-11-10 11:00:00')], [sprz('S1', '2026-11-10 12:30:00', 'A')], '1.00');
        expect(h.podsumowanie).toMatchObject({ sprzedano_szt: 2, roznica: 0 });
        expect(h.ruchy.filter((r) => r.bez_dziennika).length).toBe(1);
    });

    test('para co do minuty wygrywa z parą przesuniętą: dwie sprzedaże tego samego dnia trafiają do właściwych wpisów', () => {
        // wpis 12:00 ma sprzedaż 12:00:05 (ten sam czas) i 10:00:10 (równo 2 h wcześniej); drugi wpis 14:00 pasuje tylko do 12:00:05 z przesunięciem
        const h = hist([przyjecie, wpis('2026-08-21 12:00:00'), wpis('2026-08-21 12:00:20')], [sprz('RANO', '2026-08-21 10:00:10', 'Rano'), sprz('POLUDNIE', '2026-08-21 12:00:05', 'Poludnie')], '1.00');
        const s = h.ruchy.filter((r) => r.typ === 'sprzedaz');
        expect(s.map((r) => r.sprzedaz_id).sort()).toEqual(['POLUDNIE', 'RANO']);
        expect(s.find((r) => r.kiedy === '2026-08-21 12:00:00').sprzedaz_id).toBe('POLUDNIE');
        expect(h.podsumowanie).toMatchObject({ sprzedano_szt: 2, roznica: 0 });
    });

    test('nazwa z podwójną spacją: wpisy Dziennika rozpoznane, wzorzec LIKE z % zamiast odstępów i cytowanymi znakami specjalnymi', () => {
        const n = ['zestaw vitamic c'];
        expect(K.ruchZWpisu({ akcja: 'PRZYJĘCIE TOWARU', pracownik: 'A', data_zdarzenia: '2026-04-29 10:00:00', opis: 'Zestaw  Vitamic C (2 szt.) [Detal]' }, n)).toMatchObject({ typ: 'przyjecie', ruch: 2 });
        expect(K.ruchZWpisu({ akcja: 'SPRZEDAŻ DETAL', pracownik: 'A', data_zdarzenia: '2026-05-13 08:17:44', opis: 'Zestaw  Vitamic C: [ID:P9 -1] ' }, n)).toMatchObject({ typ: 'sprzedaz', ruch: -1, partie: ['P9'] });
        expect(K.ruchZWpisu({ akcja: 'PRZYJĘCIE TOWARU', pracownik: 'A', data_zdarzenia: '2026-04-29 10:00:00', opis: 'Zestaw Vitamic C MINI (2 szt.) [Detal]' }, n)).toBeNull();
        expect(K.wzorzecLike('Zestaw  Vitamic C ')).toBe('%zestaw%vitamic%c%');
        expect(K.wzorzecLike('Gel 98% a_b')).toBe('%gel%98\\%%a\\_b%');
    });

    test('ks_historia: partia o nazwie z podwójną spacją trafia do karty (porównanie po sprowadzeniu odstępów)', async () => {
        const db = atrapaBazy([
            [/FROM Logi WHERE tenant_id = \? AND \(/, [{ data_zdarzenia: '2026-04-29 10:00:00', akcja: 'PRZYJĘCIE TOWARU', pracownik: 'A', opis: 'Zestaw  Vitamic C (2 szt.) [Detal]' }]],
            [/FROM Magazyn/, [{ ...PARTIE[0], id: 'P9', nazwa_produktu: 'Zestaw  Vitamic C', ilosc: '2.00' }, { ...PARTIE[0], id: 'P8', nazwa_produktu: 'Zestaw Vitamic C MINI', ilosc: '7.00' }]],
        ]);
        const r = await post(app(db), { action: 'ks_historia', nazwa: 'Zestaw  Vitamic C' });
        expect(r.body.podsumowanie).toMatchObject({ stan_dzis: 2, weszlo: 2, roznica: 0 });
        const zapMag = db.zap.find((z) => /FROM Magazyn/.test(z.sql));
        expect(zapMag.params).toEqual([T, '%zestaw%vitamic%c%']);
    });

    test('starszy format „(Nowa nazwa: …)”: zmiana nazwy i ilości z jednego wpisu', () => {
        const w = { akcja: 'SYSTEM', pracownik: 'Marta', data_zdarzenia: '2025-12-29 15:29:19', opis: 'Purles 111 (Nowa nazwa: Purles 111 Soothing Cream): Nazwa: Purles 111 -> Purles 111 Soothing Cream | Ilość: 1 -> 0 | Ważność: 2025-01-01 -> 2025-05-05' };
        expect(K.ruchZWpisu(w, ['purles 111 soothing cream', 'purles 111'])).toEqual([expect.objectContaining({ typ: 'nazwa', ruch: 0 }), expect.objectContaining({ typ: 'edycja', ruch: -1, bez_sprzedazy: true })]);
    });

    test('archiwum: partia przeniesiona razem z towarem zdejmuje go ze stanu, przywrócona oddaje; stary wpis bez ilości nie rusza stanu', () => {
        const w = (akcja, opis) => ({ akcja, pracownik: 'Gosia', data_zdarzenia: '2026-12-24 10:00:00', opis });
        expect(K.ruchZWpisu(w('ARCHIWIZACJA', 'Pasta - zarchiwizowano (z ilością 2 szt.)'), ['pasta'])).toMatchObject({ typ: 'info', ruch: -2, bez_sprzedazy: true, opis: 'przeniesiono do archiwum razem z 2 szt.' });
        expect(K.ruchZWpisu(w('PRZYWRÓCENIE', 'Pasta - przywrócono z archiwum (z ilością 1.5 szt.)'), ['pasta'])).toMatchObject({ typ: 'info', ruch: 1.5, opis: 'przywrócono z archiwum razem z 1,5 szt.' });
        expect(K.ruchZWpisu(w('ARCHIWIZACJA', 'Pasta - zarchiwizowano'), ['pasta'])).toMatchObject({ typ: 'info', ruch: 0, opis: 'przeniesiono do archiwum' });
        const h = hist([przyjecie, w('ARCHIWIZACJA', 'Pasta - zarchiwizowano (z ilością 2 szt.)')], [], '1.00');
        expect(h.podsumowanie).toMatchObject({ bez_sprzedazy: 2, roznica: 0 });
    });
});

describe('POST /api (ks_*)', () => {
    test('recepcja ma taki sam dostęp jak manager (decyzja właściciela 23.12.2026)', async () => {
        const db = atrapaBazy([[/FROM Magazyn/, PARTIE]]);
        const r = await post(app(db), { action: 'ks_historia', nazwa: 'Krem X', rola: 'Recepcja' });
        expect(r.body.status).toBe('success');
        expect(r.body.podsumowanie.stan_dzis).toBe(1);
        const bez = await post(app(atrapaBazy([])), { action: 'ks_lista', rola: '' });
        expect(bez.body.status).toBe('success');
    });

    test('bez tenant_id — błąd, bez zapytań', async () => {
        const db = atrapaBazy([]);
        const r = await request(app(db)).post('/api/kontrola-stanu').send({ action: 'ks_lista' });
        expect(r.body.status).toBe('error');
        expect(db.zap.length).toBe(0);
    });

    test('ks_historia: szuka wpisów pod każdą nazwą produktu i składa historię', async () => {
        const db = atrapaBazy([
            [/opis LIKE '%Nazwa: %->%'/, [{ opis: 'Krem X: Nazwa: Krem X stary -> Krem X | Ilość: 3.00 -> 2' }]],
            [/FROM Logi/, LOGI],
            [/FROM Sprzedaz/, SPRZEDAZ.concat([{ id: 'S9', data_sprzedazy: '2026-09-01 10:00:00', klient: 'Z', zabieg: 'Kosmetyk: Krem X MINI', szczegoly: '1 szt.', kwota: '50.00', platnosc: 'Karta', sprzedawca: 'Ola', status: 'AKTYWNY' }])],
            [/FROM Magazyn/, PARTIE],
        ]);
        const r = await post(app(db), { action: 'ks_historia', nazwa: 'Krem X', rola: 'Admin' });
        expect(r.body.status).toBe('success');
        expect(r.body.nazwy).toEqual(['krem x', 'krem x stary']);
        expect(r.body.ruchy.length).toBe(11);                       // sprzedaż „Krem X MINI” (S9) odfiltrowana po dokładnej nazwie
        expect(r.body.podsumowanie).toMatchObject({ stan_dzis: 1, sprzedano_szt: 2, bez_sprzedazy: 2, roznica: 0 });
        const zapLogi = db.zap.find((z) => /FROM Logi WHERE tenant_id = \? AND \(opis LIKE \? OR opis LIKE \?\)/.test(z.sql));
        expect(zapLogi.params).toEqual([T, '%krem%x%', '%krem%x%stary%']);   // odstępy jako %, bo w bazie nazwa bywa z podwójną spacją
    });

    test('ks_lista: cztery zapytania (magazyn, sprzedaż 12 mies., ostatnie sprzedaże, Dziennik 12 mies.) i lista zbiorcza', async () => {
        const db = atrapaBazy([
            [/MAX\(data_sprzedazy\)/, [{ zabieg: 'Kosmetyk: Krem X', ostatnia: '2026-08-01 10:00:00' }]],
            [/FROM Sprzedaz/, [{ zabieg: 'Kosmetyk: Krem X', szczegoly: '1 szt.' }]],
            [/FROM Logi/, [{ akcja: 'EDYCJA PRODUKTU', opis: 'Krem X: Ilość: 3.00 -> 2' }]],
            [/FROM Magazyn/, [{ nazwa_produktu: 'Krem X', typ: 'Kremy', ilosc: '1.00', min: '2.00', kategoria: 'Detal' }]],
        ]);
        const r = await post(app(db), { action: 'ks_lista' });
        expect(r.body.status).toBe('success');
        expect(r.body.lista).toEqual([expect.objectContaining({ nazwa: 'Krem X', stan: 1, sprzedano_12m: 1, bez_sprzedazy_12m: 1, ostatnia_sprzedaz: '2026-08-01', ponizej_min: true })]);
        expect(db.zap.length).toBe(4);
        expect(db.zap.every((z) => z.params[0] === T)).toBe(true);
    });

    test('nieznana akcja → błąd', async () => {
        const r = await post(app(atrapaBazy([])), { action: 'ks_cokolwiek' });
        expect(r.body.status).toBe('error');
    });
});

describe('Magazyn: powód ręcznej zmiany ilości (edit_product)', () => {
    const M = require('../routes/magazyn');
    const appM = (db) => { const a = express(); a.use(express.json()); a.use('/api', M(db)); return a; };
    const STARY = [{ id: 'P1', nazwa_produktu: 'Krem X', ilosc: '3.00', data_waznosci: '2027-01-01', cena_netto: '10.00', cena_brutto: '12.30', typ: 'Kremy' }];
    const body = (extra) => ({ action: 'edit_product', tenant_id: T, id: 'P1', nazwa: 'Krem X', ilosc: '2', waznosc: '2027-01-01', netto: '10.00', brutto: '12.30', typ: 'Kremy', pracownik: 'Gosia', ...extra });
    const wpisDziennika = (db) => { const z = db.zap.find((x) => /INSERT INTO Logi/.test(x.sql)); return z ? z.params.join(' | ') : ''; };

    test('powód trafia na koniec opisu wpisu Dziennika, gdy ilość się zmieniła', async () => {
        const db = atrapaBazy([[/SELECT id, nazwa_produktu, ilosc, data_waznosci/, STARY]]);
        const r = await request(appM(db)).post('/api/magazyn').send(body({ powod: 'zużycie w gabinecie' }));
        expect(r.body.status).toBe('success');
        expect(wpisDziennika(db)).toContain('Krem X: Ilość: 3.00 -> 2 | Powód: zużycie w gabinecie');
    });

    test('bez powodu wpis jak dotąd; powód bez zmiany ilości jest ignorowany', async () => {
        const db1 = atrapaBazy([[/SELECT id, nazwa_produktu, ilosc, data_waznosci/, STARY]]);
        await request(appM(db1)).post('/api/magazyn').send(body({}));
        expect(wpisDziennika(db1)).toContain('Ilość: 3.00 -> 2');
        expect(wpisDziennika(db1)).not.toContain('Powód');
        const db2 = atrapaBazy([[/SELECT id, nazwa_produktu, ilosc, data_waznosci/, STARY]]);
        await request(appM(db2)).post('/api/magazyn').send(body({ ilosc: '3.00', powod: 'inny powód' }));
        expect(wpisDziennika(db2)).not.toContain('Powód');
    });
});

describe('Magazyn: archiwizacja i przywrócenie partii zapisują ilość w Dzienniku', () => {
    const M = require('../routes/magazyn');
    const appM = (db) => { const a = express(); a.use(express.json()); a.use('/api', M(db)); return a; };
    const wiersz = (ilosc) => [{ id: 'P1', nazwa_produktu: 'Pasta', typ: 'Kremy', ilosc, min: '1.00', jednostka: 'szt.', data_waznosci: '2028-01-01', cena_netto: '10.00', cena_brutto: '12.30', kategoria: 'Detal', kto_dodal: 'Marta', data_dodania: '2026-04-01' }];
    const wpisDziennika = (db) => { const z = db.zap.find((x) => /INSERT INTO Logi/.test(x.sql)); return z ? z.params.join(' | ') : ''; };

    test('partia z towarem: wpis z ilością; pusta partia: wpis jak dotąd', async () => {
        const db1 = atrapaBazy([[/SELECT \* FROM Magazyn/, wiersz('2.00')]]);
        expect((await request(appM(db1)).post('/api/magazyn').send({ action: 'delete', tenant_id: T, id: 'P1', pracownik: 'Gosia' })).body.status).toBe('success');
        expect(wpisDziennika(db1)).toContain('Pasta - zarchiwizowano (z ilością 2 szt.)');
        const db2 = atrapaBazy([[/SELECT \* FROM Magazyn/, wiersz('0.00')]]);
        await request(appM(db2)).post('/api/magazyn').send({ action: 'delete', tenant_id: T, id: 'P1', pracownik: 'Gosia' });
        expect(wpisDziennika(db2)).toMatch(/Pasta - zarchiwizowano( \||$)/);
    });

    test('przywrócenie z archiwum partii z towarem: wpis z ilością', async () => {
        const db = atrapaBazy([[/SELECT \* FROM Archiwum/, wiersz('3.00')]]);
        expect((await request(appM(db)).post('/api/magazyn').send({ action: 'restore', tenant_id: T, id: 'P1', pracownik: 'Gosia' })).body.status).toBe('success');
        expect(wpisDziennika(db)).toContain('Pasta - przywrócono z archiwum (z ilością 3 szt.)');
    });
});

describe('wpięcie: server.js i panel', () => {
    const SERVER = fs.readFileSync(path.join(KORZEN, 'server.js'), 'utf8');
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');

    test('server.js montuje router i kieruje akcje ks_* do niego', () => {
        expect(SERVER).toContain("require('./routes/kontrola-stanu')(db)");
        expect(SERVER).toContain("const kontrolaStanuActions = ['ks_historia', 'ks_lista'];");
        expect(SERVER).toContain("req.url = '/kontrola-stanu';");
    });

    test('panel: chip w Analizie, widok, karta, ikona przy produkcie (obie gałęzie Magazynu), powód w edycji produktu', () => {
        expect(INDEX).toContain('id="an_tab-kontrola-stanu"');
        expect(INDEX).toContain('id="an_view-kontrola-stanu"');
        expect((INDEX.match(/'an_view-kontrola-stanu'/g) || []).length).toBeGreaterThanOrEqual(3);   // trzy listy analizaViews
        expect((INDEX.match(/id === 'kontrola_stanu' && typeof ks_listaInit === 'function'/g) || []).length).toBeGreaterThanOrEqual(3);
        expect(INDEX).toContain('id="ks-overlay"');
        expect((INDEX.match(/ks_przycisk\(g\.nazwa\)/g) || []).length).toBe(2);
        expect(INDEX).toContain('id="ep_powod"');
        expect(INDEX).toContain("powod: (document.getElementById('ep_powod')");
        expect(INDEX).toContain("if (typeof ks_aktualizujWidocznosc === 'function') ks_aktualizujWidocznosc();");
        for (const f of ['ks_otworz', 'ks_render', 'ks_kopiuj', 'ks_listaInit', 'ks_listaRender', 'ks_listaFiltr', 'ep_powodToggle', 'ks_mozeWidziec']) expect(INDEX).toContain(`function ${f}(`);
    });

    test('ks_przycisk: ikona dla recepcji i managera (KS_ROLE pusta = wszyscy); apostrof w nazwie nie psuje atrybutu', () => {
        const blok = INDEX.slice(INDEX.indexOf('const KS_ROLE = '), INDEX.indexOf('koniec: KONTROLA STANU'));
        expect(blok.startsWith('const KS_ROLE = [];')).toBe(true);
        const wytnij = (h) => { const s = blok.indexOf(h); let i = blok.indexOf('{', s), g = 0; for (; i < blok.length; i++) { if (blok[i] === '{') g++; else if (blok[i] === '}') { g--; if (g === 0) return blok.slice(s, i + 1); } } };
        const zbuduj = (role) => new Function('localStorage', `const ICON_HISTORIA = 'IKONA'; const KS_ROLE = ${JSON.stringify(role)};` + wytnij('function ks_mozeWidziec()') + wytnij('function ks_przycisk(nazwa)') + '; return ks_przycisk;');
        const store = { v: 'Recepcja' };
        const f = zbuduj([])({ getItem: () => store.v });
        expect(f("L'Oréal Krem")).toContain("ks_otworz('L%27Or%C3%A9al%20Krem')");
        store.v = 'Manager';
        expect(f("L'Oréal Krem")).toContain('IKONA');
        const tylkoManager = zbuduj(['manager'])({ getItem: () => 'Recepcja' });   // mechanizm ograniczenia nadal działa, gdyby kiedyś był potrzebny
        expect(tylkoManager('Krem')).toBe('');
    });
});
