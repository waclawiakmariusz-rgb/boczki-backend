// tests/upominki.test.js
// Dodatek „Upominki” (6.12.2026): akcja upominkowa (nazwa, ikona, status), wręczenia po jednym na klientkę (UNIQUE w bazie → ER_DUP_ENTRY
// zamieniany na czytelny komunikat), lista „kto powinien dostać” = klientki z aktywnym pakietem posortowane po wydatkach z 12 miesięcy,
// role (cofnięcie, założenie i zakończenie akcji tylko manager/admin), Dziennik pełnym zdaniem, wpięcie w panel i w server.js.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const { mockDb } = require('./helpers/mockDb');
const upominkiFactory = require('../routes/upominki');

const buildApp = (db) => { const app = express(); app.use(express.json()); app.use('/api', upominkiFactory(db)); return app; };
const sqlCalls = (db) => db.query.mock.calls.map((c) => c[0]);
const znajdz = (db, re) => db.query.mock.calls.find((c) => re.test(c[0]));
const T = 'demo-test';
const AKCJA = { id: 7, nazwa: 'Świąteczne ciasteczko 2026', ikona: '🍪', status: 'aktywna', od: '06.12.2026', utworzyl: 'Ola' };
const KLIENCI = [
    { id_klienta: '1001', imie_nazwisko: 'Marta Kowalska', telefon: '601 200 301' },
    { id_klienta: '1009', imie_nazwisko: 'Karolina Mazur', telefon: '601 200 309' },
    { id_klienta: '1016', imie_nazwisko: 'Klaudia Szymańska', telefon: '' },
];
const PAKIETY = [
    { id_klienta: '1001', klient: 'Marta Kowalska', zabieg: 'Lipoliza iniekcyjna', szczegoly: '40 ml 1x', do_kiedy: '20.12.2026' },
    { id_klienta: '1009', klient: 'Karolina Mazur', zabieg: 'Adipologie', szczegoly: '2 obszary 4x', do_kiedy: '15.01.2027' },
    { id_klienta: '1009', klient: 'Karolina Mazur', zabieg: 'Endermologia Alliance', szczegoly: '10x', do_kiedy: '04.02.2027' },
    { id_klienta: '1099', klient: 'Osoba Bez Karty', zabieg: 'Konsultacja', szczegoly: '1x', do_kiedy: '10.12.2026' },
];
const WYDATKI = [{ id_klienta: '1001', suma: '2300.00' }, { id_klienta: '1009', suma: '4800.00' }];
const WRECZENIA = [
    { id: 'w1', id_klienta: '1009', kiedy_fmt: '06.12.2026 12:00', kiedy: '2026-12-06 12:00:00', kto: 'Ola', notatka: null, poza_lista: 0 },
    { id: 'w2', id_klienta: '1016', kiedy_fmt: '06.12.2026 12:05', kiedy: '2026-12-06 12:05:00', kto: 'Ola', notatka: 'wpadła po krem', poza_lista: 1 },
];
const ARCHIWUM = [{ id: 3, nazwa: 'Walentynki 2026', ikona: '💐', od: '10.02.2026', do_kiedy: '20.02.2026', zakonczyl: 'Ola', wreczono: '12' }];

describe('GET up_stan — bieżąca akcja i mapa wręczeń do plakietek', () => {
    test('bez akcji: jedno zapytanie, akcja null, pusta mapa', async () => {
        const db = mockDb({ rows: [] });
        const res = await request(buildApp(db)).get('/api/upominki?action=up_stan&tenant_id=' + T);
        expect(res.body).toEqual({ status: 'success', akcja: null, wreczone: {}, licznik: { wreczono: 0, uprawnionych: 0, uprawnionych_z_upominkiem: 0 } });
        expect(sqlCalls(db)).toHaveLength(1);
        expect(sqlCalls(db)[0]).toMatch(/FROM Akcje_Upominki WHERE tenant_id = \? AND status = 'aktywna' ORDER BY id DESC LIMIT 1/);
    });

    test('z akcją: wręczenia po id klientki, uprawnione = aktywne pakiety (niezakończone, ważne dziś)', async () => {
        const db = mockDb({ rows: [AKCJA] }, { rows: WRECZENIA }, { rows: [{ id_klienta: '1009' }, { id_klienta: '1001' }, { id_klienta: '1005' }] });
        const res = await request(buildApp(db)).get('/api/upominki?action=up_stan&tenant_id=' + T);
        expect(res.body.akcja).toMatchObject({ id: 7, nazwa: 'Świąteczne ciasteczko 2026', ikona: '🍪' });
        expect(res.body.wreczone['1009']).toEqual({ kiedy: '06.12.2026 12:00', kto: 'Ola', poza_lista: false });
        expect(res.body.wreczone['1016'].poza_lista).toBe(true);
        expect(res.body.licznik).toEqual({ wreczono: 2, uprawnionych: 3, uprawnionych_z_upominkiem: 1 });
        const sql = sqlCalls(db);
        expect(sql[1]).toMatch(/FROM Upominki_Wreczone WHERE tenant_id = \? AND akcja_id = \?/);
        expect(db.query.mock.calls[1][1]).toEqual([T, 7]);
        expect(sql[2]).toMatch(/SELECT DISTINCT id_klienta FROM Sprzedaz WHERE tenant_id = \? AND COALESCE\(status, ''\) != 'USUNIĘTY' AND karnet_zamkniety_w IS NULL AND data_waznosci IS NOT NULL AND data_waznosci >= CURDATE\(\)/);
    });
});

describe('GET up_lista — widok Upominki', () => {
    const zapytaj = async (akcja = AKCJA) => {
        const zestawy = [{ rows: akcja ? [akcja] : [] }, { rows: PAKIETY }, { rows: KLIENCI }, { rows: WYDATKI }];
        if (akcja) zestawy.push({ rows: WRECZENIA });
        zestawy.push({ rows: ARCHIWUM });
        const db = mockDb(...zestawy);
        const res = await request(buildApp(db)).get('/api/upominki?action=up_lista&tenant_id=' + T);
        return { db, body: res.body };
    };

    test('kolejność zapytań: akcja → aktywne pakiety → Klienci → wydatki 12 mies. → wręczenia → archiwum', async () => {
        const { db } = await zapytaj();
        const sql = sqlCalls(db);
        expect(sql).toHaveLength(6);
        expect(sql[1]).toMatch(/FROM Sprzedaz WHERE tenant_id = \? AND COALESCE\(status, ''\) != 'USUNIĘTY' AND karnet_zamkniety_w IS NULL .* ORDER BY data_waznosci ASC/);
        expect(sql[2]).toMatch(/SELECT id_klienta, imie_nazwisko, telefon FROM Klienci WHERE tenant_id = \? AND \(status = 'AKTYWNY' OR status IS NULL\)/);
        expect(sql[3]).toMatch(/SUM\(kwota\) AS suma FROM Sprzedaz .* data_sprzedazy >= DATE_SUB\(CURDATE\(\), INTERVAL 12 MONTH\) .* GROUP BY id_klienta/);
        expect(sql[4]).toMatch(/FROM Upominki_Wreczone WHERE tenant_id = \? AND akcja_id = \? ORDER BY kiedy DESC/);
        expect(sql[5]).toMatch(/FROM Akcje_Upominki a WHERE a.tenant_id = \? AND a.status = 'zakonczona' ORDER BY a.id DESC LIMIT 20/);
    });

    test('uprawnione: po wydatkach malejąco, pakiety zgrupowane, osoba bez karty pominięta, wręczenie dopięte', async () => {
        const { body } = await zapytaj();
        expect(body.uprawnieni.map((u) => u.id_klienta)).toEqual(['1009', '1001']);
        const karolina = body.uprawnieni[0];
        expect(karolina).toMatchObject({ nazwa: 'Karolina Mazur', telefon: '601 200 309', wydatki: 4800 });
        expect(karolina.pakiety).toEqual([
            { zabieg: 'Adipologie', szczegoly: '2 obszary 4x', do_kiedy: '15.01.2027' },
            { zabieg: 'Endermologia Alliance', szczegoly: '10x', do_kiedy: '04.02.2027' },
        ]);
        expect(karolina.wreczono).toMatchObject({ id: 'w1', kiedy: '06.12.2026 12:00', kto: 'Ola', poza_lista: false });
        expect(body.uprawnieni[1].wreczono).toBeNull();
        expect(body.licznik).toEqual({ wreczono: 2, uprawnionych: 2, uprawnionych_z_upominkiem: 1 });
    });

    test('wręczeni: nazwa z karty, „poza listą” i notatka; archiwum z liczbą wręczeń', async () => {
        const { body } = await zapytaj();
        expect(body.wreczeni).toHaveLength(2);
        expect(body.wreczeni[1]).toMatchObject({ id_klienta: '1016', nazwa: 'Klaudia Szymańska', poza_lista: true, notatka: 'wpadła po krem', kto: 'Ola' });
        expect(body.archiwum).toEqual([{ id: 3, nazwa: 'Walentynki 2026', ikona: '💐', od: '10.02.2026', do_kiedy: '20.02.2026', zakonczyl: 'Ola', wreczono: 12 }]);
    });

    test('bez akcji: zapytanie o wręczenia pominięte, lista uprawnionych i archiwum nadal są', async () => {
        const { db, body } = await zapytaj(null);
        expect(sqlCalls(db)).toHaveLength(5);
        expect(body.akcja).toBeNull();
        expect(body.wreczeni).toEqual([]);
        expect(body.uprawnieni.map((u) => u.id_klienta)).toEqual(['1009', '1001']);
        expect(body.archiwum).toHaveLength(1);
    });
});

describe('POST up_wrecz — wręczenie (jedna klientka, jeden upominek)', () => {
    const wrecz = async (db, body) => (await request(buildApp(db)).post('/api/upominki').send({ action: 'up_wrecz', tenant_id: T, pracownik: 'Ola', ...body })).body;

    test('zapis + Dziennik pełnym zdaniem; osoba z aktywnym pakietem (nie „poza listą”)', async () => {
        const db = mockDb({ rows: [AKCJA] }, { rows: [{ id_klienta: '1001', imie_nazwisko: 'Marta Kowalska' }] }, { rows: [{ n: 1 }] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const body = await wrecz(db, { id_klienta: '1001' });
        expect(body.status).toBe('success');
        expect(body.wreczenie).toMatchObject({ id_klienta: '1001', kto: 'Ola', poza_lista: false });
        expect(body.wreczenie.kiedy).toMatch(/^\d\d\.\d\d\.\d{4} \d\d:\d\d$/);
        const ins = znajdz(db, /INSERT INTO Upominki_Wreczone/);
        expect(ins[0]).toMatch(/\(id, tenant_id, akcja_id, id_klienta, kiedy, kto, notatka, poza_lista\)/);
        expect(ins[1].slice(1, 4)).toEqual([T, 7, '1001']);
        expect(ins[1][5]).toBe('Ola');
        expect(ins[1][7]).toBe(0);
        const log = znajdz(db, /INSERT INTO Logi/);
        expect(log[1][3]).toBe('UPOMINEK WRĘCZONY');
        expect(log[1][4]).toMatch(/^Użytkownik Ola wręczył 🍪 Świąteczne ciasteczko 2026 dla Marta Kowalska \(ID 1001\) \d\d\.\d\d\.\d{4} o \d\d:\d\d\.$/);
    });

    test('osoba bez aktywnego pakietu: wolno, ale „poza listą” w zapisie i w Dzienniku', async () => {
        const db = mockDb({ rows: [AKCJA] }, { rows: [{ id_klienta: '1016', imie_nazwisko: 'Klaudia Szymańska' }] }, { rows: [{ n: 0 }] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const body = await wrecz(db, { id_klienta: '1016', notatka: 'wpadła po krem' });
        expect(body.status).toBe('success');
        expect(body.wreczenie.poza_lista).toBe(true);
        expect(znajdz(db, /INSERT INTO Upominki_Wreczone/)[1][7]).toBe(1);
        expect(znajdz(db, /INSERT INTO Logi/)[1][4]).toMatch(/; osoba spoza listy z aktywnymi pakietami\. Notatka: wpadła po krem\.$/);
    });

    test('drugi upominek dla tej samej osoby: baza odbija (ER_DUP_ENTRY) → czytelny komunikat, bez wpisu w Dzienniku', async () => {
        const dup = Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
        const db = mockDb({ rows: [AKCJA] }, { rows: [{ id_klienta: '1009', imie_nazwisko: 'Karolina Mazur' }] }, { rows: [{ n: 2 }] }, { err: dup }, { rows: [{ kiedy_fmt: '06.12.2026 12:00', kto: 'Ania' }] });
        const body = await wrecz(db, { id_klienta: '1009' });
        expect(body.status).toBe('error');
        expect(body.kod).toBe('JUZ_WRECZONO');
        expect(body.message).toBe('Karolina Mazur dostała już 🍪 Świąteczne ciasteczko 2026: 06.12.2026 12:00 · Ania. Jedna osoba, jeden upominek.');
        expect(sqlCalls(db).some((s) => /INSERT INTO Logi/.test(s))).toBe(false);
    });

    test('bez trwającej akcji i bez identyfikacji pracownika — odmowa', async () => {
        const db = mockDb({ rows: [] });
        expect((await wrecz(db, { id_klienta: '1001' })).message).toMatch(/Brak trwającej akcji upominkowej/);
        const db2 = mockDb({ rows: [AKCJA] });
        const res = await request(buildApp(db2)).post('/api/upominki').send({ action: 'up_wrecz', tenant_id: T, id_klienta: '1001' });
        expect(res.body.message).toMatch(/Brak identyfikacji pracownika/);
        expect(sqlCalls(db2)).toHaveLength(0);
    });
});

describe('POST up_cofnij — każda osoba (od 8.12.2026 także recepcja), z powodem, Dziennik', () => {
    const cofnij = async (db, body) => (await request(buildApp(db)).post('/api/upominki').send({ action: 'up_cofnij', tenant_id: T, pracownik: 'Ola', id_klienta: '1009', powod: 'pomyłka', ...body })).body;
    const WYNIKI = () => [{ rows: [AKCJA] }, { rows: [{ id: 'w1', kiedy_fmt: '06.12.2026 12:00', kto: 'Ania' }] }, { rows: [{ imie_nazwisko: 'Karolina Mazur' }] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } }];

    test('recepcja może cofnąć (właściciel 8.12.2026): bez pytania o rolę, DELETE i Dziennik z imieniem osoby z recepcji', async () => {
        const db = mockDb(...WYNIKI());
        const body = await cofnij(db, { pracownik: 'Marta' });
        expect(body).toEqual({ status: 'success', message: 'Cofnięto wręczenie: Karolina Mazur' });
        expect(sqlCalls(db).some((s) => /FROM Użytkownicy/.test(s))).toBe(false);
        const log = znajdz(db, /INSERT INTO Logi/);
        expect(log[1][2]).toBe('Marta');
        expect(log[1][4]).toMatch(/^Użytkownik Marta cofnął wręczenie 🍪 Świąteczne ciasteczko 2026 dla Karolina Mazur \(ID 1009\)/);
    });

    test('manager: DELETE po id wpisu + pełne zdanie z powodem i pierwotnym wręczeniem', async () => {
        const db = mockDb(...WYNIKI());
        const body = await cofnij(db, {});
        expect(body).toEqual({ status: 'success', message: 'Cofnięto wręczenie: Karolina Mazur' });
        const del = znajdz(db, /DELETE FROM Upominki_Wreczone WHERE tenant_id = \? AND id = \?/);
        expect(del[1]).toEqual([T, 'w1']);
        const log = znajdz(db, /INSERT INTO Logi/);
        expect(log[1][3]).toBe('UPOMINEK COFNIĘTY');
        expect(log[1][4]).toMatch(/^Użytkownik Ola cofnął wręczenie 🍪 Świąteczne ciasteczko 2026 dla Karolina Mazur \(ID 1009\) .* Powód: pomyłka\. Pierwotnie wręczono 06\.12\.2026 12:00 \(Ania\)\.$/);
    });

    test('panel: „Cofnij” rysowane bez warunku roli — w tabeli „Wręczone” i w hero profilu', () => {
        const INDEX = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
        expect(INDEX).toContain(`+ '<td style="text-align:right;"><button type="button" class="up-cofnij" onclick="upCofnij(\\'' + upEsc(x.id_klienta) + '\\', \\'\\')">Cofnij</button></td>'`);
        expect(INDEX).toContain(`? upPlakietka(id, false) + ' <button type="button" class="up-cofnij" onclick="upCofnij(\\'' + upEsc(id) + '\\', \\'\\')">Cofnij</button>'`);
        expect(INDEX).not.toMatch(/upManager\(\) \? ' <button type="button" class="up-cofnij"/);
    });

    test('bez powodu — odmowa przed jakimkolwiek zapytaniem', async () => {
        const db = mockDb({ rows: [{ rola: 'manager' }] });
        expect((await cofnij(db, { powod: '  ' })).message).toMatch(/Podaj powód/);
        expect(sqlCalls(db)).toHaveLength(0);
    });
});

describe('POST up_akcja_nowa / up_akcja_zakoncz — cykl akcji', () => {
    const post = async (db, body) => (await request(buildApp(db)).post('/api/upominki').send({ tenant_id: T, pracownik: 'Ola', ...body })).body;

    test('nowa akcja: rola, brak trwającej, INSERT z ikoną i zegarem salonu, Dziennik', async () => {
        const db = mockDb({ rows: [{ rola: 'admin' }] }, { rows: [] }, { rows: { affectedRows: 1, insertId: 9 } }, { rows: { affectedRows: 1 } });
        const body = await post(db, { action: 'up_akcja_nowa', nazwa: '  Walentynki 2027 ', ikona: '💐' });
        expect(body.status).toBe('success');
        expect(body.akcja).toMatchObject({ id: 9, nazwa: 'Walentynki 2027', ikona: '💐', status: 'aktywna', utworzyl: 'Ola' });
        const ins = znajdz(db, /INSERT INTO Akcje_Upominki/);
        expect(ins[1].slice(0, 3)).toEqual([T, 'Walentynki 2027', '💐']);
        expect(ins[1][3]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
        expect(znajdz(db, /INSERT INTO Logi/)[1][4]).toMatch(/^Użytkownik Ola rozpoczął akcję upominkową 💐 Walentynki 2027 .* Każda klientka może dostać upominek tylko raz\.$/);
    });

    test('nowa akcja: trwa inna → odmowa z nazwą; recepcja → odmowa; pusta ikona → 🎁; za krótka nazwa → odmowa', async () => {
        expect((await post(mockDb({ rows: [{ rola: 'manager' }] }, { rows: [AKCJA] }), { action: 'up_akcja_nowa', nazwa: 'Walentynki' })).message).toBe('Trwa już akcja „Świąteczne ciasteczko 2026” — najpierw ją zakończ.');
        expect((await post(mockDb({ rows: [{ rola: 'recepcja' }] }), { action: 'up_akcja_nowa', nazwa: 'Walentynki' })).message).toBe('Akcję może założyć manager lub administrator.');
        const db = mockDb({ rows: [{ rola: 'manager' }] }, { rows: [] }, { rows: { affectedRows: 1, insertId: 10 } });
        expect((await post(db, { action: 'up_akcja_nowa', nazwa: 'Dzień Kobiet', ikona: '' })).akcja.ikona).toBe('🎁');
        const db2 = mockDb({ rows: [{ rola: 'manager' }] });
        expect((await post(db2, { action: 'up_akcja_nowa', nazwa: 'X' })).message).toMatch(/Podaj nazwę akcji/);
        expect(sqlCalls(db2)).toHaveLength(0);
    });

    test('zakończenie: UPDATE tylko aktywnej, liczba wręczeń w Dzienniku z poprawną odmianą', async () => {
        const db = mockDb({ rows: [{ rola: 'manager' }] }, { rows: [AKCJA] }, { rows: [{ n: 3 }] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const body = await post(db, { action: 'up_akcja_zakoncz' });
        expect(body).toEqual({ status: 'success', message: 'Zakończono akcję „Świąteczne ciasteczko 2026”: 3 upominki.' });
        const upd = znajdz(db, /UPDATE Akcje_Upominki SET status = 'zakonczona', zakonczono = \?, zakonczyl = \? WHERE tenant_id = \? AND id = \? AND status = 'aktywna'/);
        expect(upd[1].slice(1)).toEqual(['Ola', T, 7]);
        expect(znajdz(db, /INSERT INTO Logi/)[1][4]).toMatch(/zakończył akcję upominkową 🍪 Świąteczne ciasteczko 2026 .*: wręczono 3 upominki\. Lista zostaje w archiwum, następna akcja zaczyna od zera\.$/);
    });

    test('odmiana liczby upominków', () => {
        const { odmienUpominki } = upominkiFactory;
        expect([0, 1, 2, 5, 12, 22, 25].map(odmienUpominki)).toEqual(['0 upominków', '1 upominek', '2 upominki', '5 upominków', '12 upominków', '22 upominki', '25 upominków']);
    });
});

describe('„Ukryj kwoty” — manager chowa kolumnę Wydatki 12 mies. przed recepcją (7.12.2026)', () => {
    const AKCJA_UKRYTA = { ...AKCJA, ukryj_wydatki: 1 };
    const lista = async (db, userLog) => (await request(buildApp(db)).get('/api/upominki?action=up_lista&tenant_id=' + T + (userLog ? '&user_log=' + userLog : ''))).body;

    test('up_lista bez user_log przy ukrytych kwotach: wydatki null, pokaz_wydatki false; bez zapytania o rolę', async () => {
        const db = mockDb({ rows: [AKCJA_UKRYTA] }, { rows: PAKIETY }, { rows: KLIENCI }, { rows: WYDATKI }, { rows: WRECZENIA }, { rows: ARCHIWUM });
        const body = await lista(db);
        expect(body.pokaz_wydatki).toBe(false);
        expect(body.zarzadza).toBe(false);
        expect(body.akcja.ukryj_wydatki).toBe(true);
        expect(body.uprawnieni.map((u) => u.wydatki)).toEqual([null, null]);
        expect(body.uprawnieni.map((u) => u.id_klienta)).toEqual(['1009', '1001']);   // kolejność po wydatkach zostaje
        expect(sqlCalls(db).some((s) => /FROM Użytkownicy/.test(s))).toBe(false);
    });

    test('up_lista z user_log: recepcja nie dostaje kwot, manager dostaje (rola z Użytkownicy jako drugie zapytanie)', async () => {
        const dbR = mockDb({ rows: [AKCJA_UKRYTA] }, { rows: [{ rola: 'Recepcja' }] }, { rows: PAKIETY }, { rows: KLIENCI }, { rows: WYDATKI }, { rows: WRECZENIA }, { rows: ARCHIWUM });
        const r = await lista(dbR, 'Marta');
        expect(sqlCalls(dbR)[1]).toMatch(/SELECT rola FROM Użytkownicy/);
        expect(r.pokaz_wydatki).toBe(false);
        expect(r.uprawnieni[0].wydatki).toBeNull();
        const dbM = mockDb({ rows: [AKCJA_UKRYTA] }, { rows: [{ rola: 'manager' }] }, { rows: PAKIETY }, { rows: KLIENCI }, { rows: WYDATKI }, { rows: WRECZENIA }, { rows: ARCHIWUM });
        const m = await lista(dbM, 'Ola');
        expect(m.pokaz_wydatki).toBe(true);
        expect(m.zarzadza).toBe(true);
        expect(m.uprawnieni[0].wydatki).toBe(4800);
    });

    test('bez ukrycia kwoty widoczne dla wszystkich; up_stan zwraca ukryj_wydatki jako boolean', async () => {
        const db = mockDb({ rows: [{ ...AKCJA, ukryj_wydatki: 0 }] }, { rows: [{ rola: 'recepcja' }] }, { rows: PAKIETY }, { rows: KLIENCI }, { rows: WYDATKI }, { rows: WRECZENIA }, { rows: ARCHIWUM });
        const body = await lista(db, 'Marta');
        expect(body.pokaz_wydatki).toBe(true);
        expect(body.uprawnieni[0].wydatki).toBe(4800);
        const dbS = mockDb({ rows: [AKCJA_UKRYTA] }, { rows: [] }, { rows: [] });
        const stan = (await request(buildApp(dbS)).get('/api/upominki?action=up_stan&tenant_id=' + T)).body;
        expect(stan.akcja.ukryj_wydatki).toBe(true);
    });

    test('up_ukryj_wydatki: recepcja odbita; manager → UPDATE aktywnej akcji + pełne zdanie w Dzienniku; pokazanie z powrotem', async () => {
        const post = async (db, body) => (await request(buildApp(db)).post('/api/upominki').send({ action: 'up_ukryj_wydatki', tenant_id: T, pracownik: 'Ola', ...body })).body;
        expect((await post(mockDb({ rows: [{ rola: 'recepcja' }] }), { ukryj: 1 })).message).toBe('Kwoty może ukryć lub pokazać manager lub administrator.');
        const db = mockDb({ rows: [{ rola: 'manager' }] }, { rows: [AKCJA] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const body = await post(db, { ukryj: 1 });
        expect(body).toEqual({ status: 'success', message: 'Kwoty ukryte przed recepcją.', ukryj_wydatki: true });
        const upd = znajdz(db, /UPDATE Akcje_Upominki SET ukryj_wydatki = \? WHERE tenant_id = \? AND id = \?/);
        expect(upd[1]).toEqual([1, T, 7]);
        expect(znajdz(db, /INSERT INTO Logi/)[1][4]).toMatch(/^Użytkownik Ola ukrył kwoty wydatków klientek w akcji upominkowej 🍪 Świąteczne ciasteczko 2026 .* \(recepcja nie widzi kolumny „Wydatki 12 mies\.”\)\.$/);
        const db2 = mockDb({ rows: [{ rola: 'admin' }] }, { rows: [AKCJA_UKRYTA] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const body2 = await post(db2, { ukryj: 0 });
        expect(body2.ukryj_wydatki).toBe(false);
        expect(znajdz(db2, /UPDATE Akcje_Upominki/)[1][0]).toBe(0);
        expect(znajdz(db2, /INSERT INTO Logi/)[1][4]).toMatch(/pokazał kwoty wydatków/);
        expect((await post(mockDb({ rows: [{ rola: 'manager' }] }, { rows: [] }), { ukryj: 1 })).message).toBe('Brak trwającej akcji upominkowej.');
    });
});

describe('Wpięcie: server.js, panel, pomoc', () => {
    const KORZEN = path.join(__dirname, '..');
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');
    const SERVER = fs.readFileSync(path.join(KORZEN, 'server.js'), 'utf8');
    const ADMIN = fs.readFileSync(path.join(KORZEN, 'routes', 'admin.js'), 'utf8');
    const POMOC = JSON.parse(fs.readFileSync(path.join(KORZEN, 'public', 'pomoc-tresci.json'), 'utf8'));

    test('server.js: moduł, mapa GET, akcje POST, migracje z UNIQUE (jedna klientka, jeden upominek)', () => {
        expect(SERVER).toContain("const upominkiRoutes   = require('./routes/upominki')(db);");
        expect(SERVER).toContain("app.use('/api', upominkiRoutes);");
        expect(SERVER).toContain("'up_stan': '/api/upominki?action=up_stan&tenant_id=' + tenant_id,");
        expect(SERVER).toContain("const upominkiActions = ['up_wrecz', 'up_cofnij', 'up_akcja_nowa', 'up_akcja_zakoncz', 'up_ukryj_wydatki'];");
        expect(SERVER).toContain("'up_lista': '/api/upominki?action=up_lista&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),");
        expect(SERVER).toContain('ALTER TABLE Akcje_Upominki ADD COLUMN IF NOT EXISTS ukryj_wydatki TINYINT(1) NOT NULL DEFAULT 0');
        expect(SERVER).toContain('ukryj_wydatki TINYINT(1) NOT NULL DEFAULT 0,');
        expect(SERVER).toMatch(/upominkiActions\.includes\(action\)\) \{\s*req\.url = '\/upominki';\s*return upominkiRoutes\(req, res, \(\) => \{\}\);/);
        expect(SERVER).toContain('CREATE TABLE IF NOT EXISTS Akcje_Upominki');
        expect(SERVER).toContain('CREATE TABLE IF NOT EXISTS Upominki_Wreczone');
        expect(SERVER).toContain('UNIQUE KEY uq_upw_akcja_klient (tenant_id, akcja_id, id_klienta)');
    });

    test('panel: sekcja Upominki, pozycja menu (SVG), hero profilu, filtr i plakietka w Kartotece, przycisk w Karnetach, haki pokaz()', () => {
        expect(INDEX).toContain('<div id="upominki" class="section">');
        expect(INDEX).toMatch(/<li><button onclick="pokaz\('upominki', this\)"><span class="nav-label"><svg class="nav-icon"/);
        expect(INDEX).toContain('<span id="up-hero" style="display:none; align-items:center; gap:8px;"></span>');
        expect(INDEX).toContain("if (typeof upOdswiezHero === 'function') upOdswiezHero(idKlienta);");
        expect(INDEX).toContain('<select id="filtr-upominek" onchange="filtrujListeKlientow()"');
        expect(INDEX).toContain('let ikony = rodoIcon + oswIcon + dodIcon + pubBadge + onlineBadge + upBadge;');
        expect(INDEX).toContain("upPrzyciskWiersza(w.id_klienta, 'renderWygasajaceKarnety')");
        expect(INDEX.split("if (id === 'upominki') upOtworz();").length - 1).toBe(3);
        expect(INDEX).toContain('data-pomoc="klienci.upominki"');
        expect(INDEX).toContain('id="up-nowa-nazwa"');
        expect(INDEX).toContain('onclick="upZakonczAkcje()"');
        // „Ukryj kwoty” (7.12.2026): przycisk managera, nagłówek kolumny z dopiskiem, kolumna renderowana tylko gdy serwer daje kwoty
        expect(INDEX).toContain('id="up-btn-kwoty" onclick="upPrzelaczKwoty()"');
        expect(INDEX).toContain('function upPrzelaczKwoty(');
        expect(INDEX).toContain("fetch(API_URL + '?action=up_lista&user_log=' + encodeURIComponent(");
        expect(INDEX).toContain("const kwoty = d.pokaz_wydatki !== false;");
        expect(INDEX).toContain("(kwoty ? '<td class=\"up-kwota\">' + upKwota(u.wydatki) + '</td>' : '')");
        expect(INDEX).toContain('ukryte przed recepcją');
    });

    test('panel: blok JS upominków kompiluje się; telefon = wiersz w siatce 1fr auto, pola 16 px', () => {
        const a = INDEX.indexOf('// ══ Upominki (6.12.2026)');
        const b = INDEX.indexOf('// ── Karta osoby: zgody, ten rok');
        expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a);
        expect(() => new Function(INDEX.slice(a, b))).not.toThrow();
        for (const f of ['upWczytajStan', 'upWreczonoInfo', 'upPlakietka', 'upPrzyciskWiersza', 'upWrecz', 'upCofnij', 'upOdswiezHero', 'upNowaAkcja', 'upZakonczAkcje', 'upOtworz', 'upRenderuj']) expect(INDEX).toContain('function ' + f + '(');
        expect(INDEX).toContain('.up-table tr { display: grid; grid-template-columns: 1fr auto;');
        expect(INDEX).toContain('.up-szukaj, .up-input { min-width: 0; width: 100%; box-sizing: border-box; font-size: 16px; }');
        expect(INDEX).toContain('#upominki .up-table td { display: block; padding: 0 !important;');
    });

    test('pomoc: cztery odpowiedzi „Upominki” w admin.js (trzy o dodatku + jedna o analizie akcji, 7.12) i kontekst „?” w pomoc-tresci.json', () => {
        expect(ADMIN.split("category:'Upominki'").length - 1).toBe(4);
        expect(ADMIN).toMatch(/tylko jeden<\/b> upominek — pilnuje tego baza/);
        expect(POMOC.konteksty['klienci.upominki']).toMatchObject({ eyebrow: 'UPOMINKI', reviewStatus: 'verified' });
        expect(POMOC.konteksty['klienci.upominki'].body).toMatch(/jedna klientka dostaje upominek tylko raz/);
    });
});
