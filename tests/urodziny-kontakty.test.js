// tests/urodziny-kontakty.test.js
// Kontakty urodzinowe (ticket #35, Ania, 3.12.2026): zamiast jednego pola „komentarz” bez roku — osobny wpis na każdy kontakt
// (rok, status ze słownika albo „inne” + tekst, osoba, data), zgody z karty klientki (Rejestr_RODO, najstarszy wpis — jak profil),
// powiązanie wiersza urodzin z kartą (id_klienta albo jednoznaczne nazwisko), podsumowanie miesiąca, Dziennik pełnym zdaniem.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const { mockDb } = require('./helpers/mockDb');
const urodzinyFactory = require('../routes/urodziny');

const buildApp = (db) => { const app = express(); app.use(express.json()); app.use('/api', urodzinyFactory(db)); return app; };
const sqlCalls = (db) => db.query.mock.calls.map((c) => c[0]);
const znajdz = (db, re) => db.query.mock.calls.find((c) => re.test(c[0]));

const WIERSZE_GRUDNIA = [
    { id: 'w-marta', c_status: null, nazwisko: 'Kowalska', imie: 'Marta', data_urodzin: '2000-12-02', nr_telefonu: '601 200 301', sms: 'tak', telefon: 'tak', komentarz: 'prosi tylko o SMS', id_klienta: '1001' },
    { id: 'w-julia', c_status: null, nazwisko: 'Wiśniewska', imie: 'Julia', data_urodzin: '1986-12-05', nr_telefonu: '601 200 302', sms: 'tak', telefon: 'nie', komentarz: '', id_klienta: null },
    { id: 'w-anna', c_status: null, nazwisko: 'Nowak', imie: 'Anna', data_urodzin: '2000-12-09', nr_telefonu: '', sms: 'tak', telefon: 'brak', komentarz: '', id_klienta: null },
    { id: 'w-obca', c_status: null, nazwisko: 'Zielona', imie: 'Ewa', data_urodzin: '2000-12-12', nr_telefonu: '', sms: 'nie', telefon: '', komentarz: '', id_klienta: null },
];
const KLIENTKI = [
    { id_klienta: '1001', imie_nazwisko: 'Marta Kowalska' }, { id_klienta: '1002', imie_nazwisko: 'Julia Wiśniewska' },
    { id_klienta: '1006', imie_nazwisko: 'Anna Nowak' }, { id_klienta: '1007', imie_nazwisko: 'Anna Nowak' },
];
// Rejestr_RODO najstarszy pierwszy: dla 1001 pierwszy wpis mówi NIE na telefon, kopia z importu (druga) TAK — liczy się pierwszy, jak w profilu
const RODO = [
    { id_klienta: '1001', kontakt_tel: 'NIE', newsletter_sms: 'TAK' }, { id_klienta: '1001', kontakt_tel: 'TAK', newsletter_sms: 'TAK' },
    { id_klienta: '1002', kontakt_tel: 'TAK', newsletter_sms: 'nie' },
];
const KONTAKTY = [
    { id: 'k3', wpis_id: 'w-marta', rok: 2026, status: 'sms', notatka: null, pracownik: 'Ola', data_zdarzenia: '2026-12-02 10:15:00' },
    { id: 'k2', wpis_id: 'w-marta', rok: 2025, status: 'zadzwoniono', notatka: 'pani dziękuje', pracownik: 'Ania', data_zdarzenia: '2025-12-02 11:00:00' },
    { id: 'k1', wpis_id: 'w-julia', rok: 2025, status: 'nie_odbiera', notatka: null, pracownik: 'Ania', data_zdarzenia: '2025-12-05 09:00:00' },
    { id: 'k0', wpis_id: 'w-anna', rok: 2026, status: 'archiwum', notatka: 'Brak zgody na tel. wysłany SMS', pracownik: 'porządki', data_zdarzenia: '2026-12-03 08:00:00' },
];

describe('GET birthdays — lista miesiąca z kontaktami, zgodami z karty i powiązaniem', () => {
    const zapytaj = async () => {
        const db = mockDb({ rows: [] }, { rows: WIERSZE_GRUDNIA }, { rows: KLIENTKI }, { rows: RODO }, { rows: KONTAKTY });
        const res = await request(buildApp(db)).get('/api/urodziny?action=birthdays&tenant_id=demo-test&miesiac=Grudzień&rok=2026');
        return { db, body: res.body };
    };

    test('kolejność zapytań: zablokowane → tabela miesiąca → Klienci → Rejestr_RODO (najstarszy pierwszy) → Urodziny_Kontakty', async () => {
        const { db } = await zapytaj();
        const sql = sqlCalls(db);
        expect(sql[0]).toMatch(/FROM Klienci WHERE tenant_id = \? AND \(status IN/);
        expect(sql[1]).toMatch(/FROM `Grudzień` WHERE tenant_id = \? ORDER BY data_urodzin/);
        expect(sql[1]).toMatch(/komentarz, id_klienta FROM/);
        expect(sql[2]).toMatch(/SELECT id_klienta, imie_nazwisko FROM Klienci/);
        expect(sql[3]).toMatch(/FROM Rejestr_RODO WHERE tenant_id = \? ORDER BY utworzono_w ASC, id ASC/);
        expect(sql[4]).toMatch(/FROM Urodziny_Kontakty WHERE tenant_id = \? AND miesiac = \? ORDER BY data_zdarzenia DESC/);
        expect(db.query.mock.calls[4][1]).toEqual(['demo-test', 'Grudzień']);
    });

    test('wiersz z id_klienta: zgody z karty (pierwszy wpis RODO), kontakt z tego roku, poprzedni rok osobno', async () => {
        const { body } = await zapytaj();
        const marta = body.klienci.find((k) => k.id === 'w-marta');
        expect(marta.id_klienta).toBe('1001');
        expect(marta.powiazanie).toBe('wpis');
        expect(marta.zgody).toEqual({ tel: 'NIE', sms: 'TAK', zrodlo: 'karta' });
        expect(marta.kontakt).toMatchObject({ id: 'k3', rok: 2026, status: 'sms', etykieta: 'wysłano SMS', pracownik: 'Ola', kiedy: '02.12.2026 10:15', notatka: '' });
        expect(marta.kontaktow_w_roku).toBe(1);
        expect(marta.kontakty).toEqual([marta.kontakt]);   // ticket #37 (Gosia 7.12): lista dostaje wszystkie tegoroczne wpisy
        expect(marta.poprzednio).toMatchObject({ rok: 2025, status: 'zadzwoniono', etykieta: 'zadzwoniono, życzenia złożone', notatka: 'pani dziękuje' });
        expect(marta.komentarz).toBe('prosi tylko o SMS');
        expect(marta.data_ur).toBe('02.12');
    });

    test('bez id_klienta: jednoznaczne nazwisko wiąże z kartą, dwie osoby o tym nazwisku = niejednoznaczne, brak karty = zgody z wpisu', async () => {
        const { body } = await zapytaj();
        const julia = body.klienci.find((k) => k.id === 'w-julia');
        expect(julia.id_klienta).toBe('1002');
        expect(julia.powiazanie).toBe('nazwisko');
        expect(julia.zgody).toEqual({ tel: 'TAK', sms: 'NIE', zrodlo: 'karta' });
        expect(julia.kontakt).toBeNull();
        expect(julia.poprzednio).toMatchObject({ rok: 2025, status: 'nie_odbiera' });
        const anna = body.klienci.find((k) => k.id === 'w-anna');
        expect(anna.id_klienta).toBeNull();
        expect(anna.powiazanie).toBe('niejednoznaczne');
        expect(anna.zgody).toEqual({ tel: 'BRAK', sms: 'TAK', zrodlo: 'wpis' });
        // zapisek z archiwum (rok bieżący) nie jest kontaktem tego roku — ląduje w „poprzednio”
        expect(anna.kontakt).toBeNull();
        expect(anna.poprzednio).toMatchObject({ status: 'archiwum', etykieta: 'zapisek z archiwum', notatka: 'Brak zgody na tel. wysłany SMS' });
        const ewa = body.klienci.find((k) => k.id === 'w-obca');
        expect(ewa.powiazanie).toBe('brak');
        expect(ewa.zgody).toEqual({ tel: 'BRAK', sms: 'NIE', zrodlo: 'wpis' });
    });

    test('podsumowanie roku, słownik statusów i lista do wyboru bez „archiwum”', async () => {
        const { body } = await zapytaj();
        expect(body.rok).toBe(2026);
        expect(body.podsumowanie).toEqual({ rok: 2026, osob: 4, obsluzonych: 1, wg_statusu: { sms: 1 }, wg_osoby: { Ola: 1 } });
        expect(body.statusy.inne).toBe('inne');
        expect(body.statusy.archiwum).toBe('zapisek z archiwum');
        expect(body.do_wyboru).toEqual(['sms', 'zadzwoniono', 'nie_odbiera', 'follow_up', 'brak_zgody', 'brak_numeru', 'bon', 'inne']);
        expect(body.statusy.follow_up).toBe('follow up — wrócić do niej');   // ticket #37
        expect(body.klienci.map((k) => k.data_ur)).toEqual(['02.12', '05.12', '09.12', '12.12']);
    });

    test('nieznany miesiąc → błąd bez zapytań do tabel', async () => {
        const db = mockDb();
        const res = await request(buildApp(db)).get('/api/urodziny?action=birthdays&tenant_id=demo-test&miesiac=Smarzec');
        expect(res.body.error).toMatch(/Nieznany miesiąc/);
        expect(db.query).not.toHaveBeenCalled();
    });
});

describe('POST add_birthday_contact — wpis kontaktu + Dziennik pełnym zdaniem', () => {
    const WIERSZ = { id: 'w-marta', imie: 'Marta', nazwisko: 'Kowalska', data_urodzin: '2000-12-02', id_klienta: '1001' };
    const wyslij = (db, dane) => request(buildApp(db)).post('/api/urodziny').send({ action: 'add_birthday_contact', tenant_id: 'demo-test', miesiac: 'Grudzień', id: 'w-marta', pracownik: 'Ola', ...dane });

    test('status ze słownika: INSERT do Urodziny_Kontakty z rokiem i czasem salonu, wpis URODZINY KONTAKT w Logi, odpowiedź z kontaktem', async () => {
        const db = mockDb({ rows: [WIERSZ] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const res = await wyslij(db, { status: 'sms', notatka: '' });
        expect(res.body.status).toBe('success');
        expect(res.body.message).toBe('Zapisano: wysłano SMS');
        expect(res.body.kontakt).toMatchObject({ status: 'sms', etykieta: 'wysłano SMS', pracownik: 'Ola', notatka: '' });
        expect(res.body.kontakt.rok).toBe(new Date().getFullYear());
        const ins = znajdz(db, /INSERT INTO Urodziny_Kontakty/);
        expect(ins[0]).toMatch(/\(id, tenant_id, miesiac, wpis_id, id_klienta, rok, status, notatka, pracownik, data_zdarzenia\)/);
        const p = ins[1];
        expect(p.slice(1, 5)).toEqual(['demo-test', 'Grudzień', 'w-marta', '1001']);
        expect(p[5]).toBe(new Date().getFullYear());
        expect(p[6]).toBe('sms');
        expect(p[7]).toBeNull();
        expect(p[8]).toBe('Ola');
        expect(p[9]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
        const log = znajdz(db, /INSERT INTO Logi/);
        expect(log[0]).toMatch(/'URODZINY KONTAKT'/);
        expect(log[1][1]).toBe('demo-test');
        expect(log[1][2]).toBe('Ola');
        expect(log[1][3]).toMatch(/^Użytkownik Ola zapisał kontakt urodzinowy dla Marta Kowalska \(urodziny 02\.12\) \d{2}\.\d{2}\.\d{4} o \d{2}:\d{2}: wysłano SMS\.$/);
        expect(res.body.opis).toBe(log[1][3]);
    });

    test('„inne” wymaga notatki; z notatką trafia do wpisu i do zdania w Dzienniku', async () => {
        const bez = mockDb({ rows: [WIERSZ] });
        const r1 = await wyslij(bez, { status: 'inne', notatka: '   ' });
        expect(r1.body.status).toBe('error');
        expect(r1.body.message).toMatch(/„inne” wpisz, co zrobiono/);
        expect(bez.query).not.toHaveBeenCalled();

        const z = mockDb({ rows: [WIERSZ] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const r2 = await wyslij(z, { status: 'inne', notatka: 'życzenia na Messengerze' });
        expect(r2.body.status).toBe('success');
        expect(znajdz(z, /INSERT INTO Urodziny_Kontakty/)[1][7]).toBe('życzenia na Messengerze');
        expect(znajdz(z, /INSERT INTO Logi/)[1][3]).toMatch(/: inne\. Notatka: życzenia na Messengerze\.$/);
    });

    test('nieznany status, nieznany miesiąc, brak wpisu i „archiwum” z panelu → błąd, nic nie zapisane', async () => {
        const a = mockDb({ rows: [WIERSZ] });
        expect((await wyslij(a, { status: 'telepatia' })).body.message).toMatch(/Nieznany status kontaktu: telepatia/);
        expect(a.query).not.toHaveBeenCalled();
        const b = mockDb({ rows: [WIERSZ] });
        expect((await wyslij(b, { status: 'archiwum' })).body.message).toMatch(/Nieznany status kontaktu: archiwum/);
        const c = mockDb();
        expect((await wyslij(c, { status: 'sms', miesiac: 'Smarzec' })).body.message).toBe('Nieznany miesiąc');
        const d = mockDb({ rows: [] });
        const r = await wyslij(d, { status: 'sms' });
        expect(r.body.message).toMatch(/Nie ma takiego wpisu urodzinowego w miesiącu Grudzień/);
        expect(znajdz(d, /INSERT/)).toBeUndefined();
    });

    test('notatka przycięta do 300 znaków, osoba z user_log gdy brak pracownika', async () => {
        const db = mockDb({ rows: [WIERSZ] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const res = await request(buildApp(db)).post('/api/urodziny').send({ action: 'add_birthday_contact', tenant_id: 'demo-test', miesiac: 'Grudzień', id: 'w-marta', user_log: 'Ania', status: 'bon', notatka: 'x'.repeat(400) });
        expect(res.body.status).toBe('success');
        const p = znajdz(db, /INSERT INTO Urodziny_Kontakty/)[1];
        expect(p[7]).toHaveLength(300);
        expect(p[8]).toBe('Ania');
    });
});

describe('POST delete_birthday_contact', () => {
    test('usuwa wpis i zostawia w Dzienniku zdanie, co zostało usunięte', async () => {
        const db = mockDb({ rows: [{ id: 'k3', miesiac: 'Grudzień', wpis_id: 'w-marta', rok: 2026, status: 'sms', notatka: 'pomyłka', pracownik: 'Ola', data_zdarzenia: '2026-12-02 10:15:00' }] }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const res = await request(buildApp(db)).post('/api/urodziny').send({ action: 'delete_birthday_contact', tenant_id: 'demo-test', id: 'k3', pracownik: 'Ania' });
        expect(res.body.status).toBe('success');
        const del = znajdz(db, /DELETE FROM Urodziny_Kontakty/);
        expect(del[1]).toEqual(['demo-test', 'k3']);
        const log = znajdz(db, /INSERT INTO Logi/);
        expect(log[0]).toMatch(/'URODZINY KONTAKT USUNIĘTY'/);
        expect(log[1][3]).toMatch(/^Użytkownik Ania usunął kontakt urodzinowy z 02\.12\.2026 10:15 \(wysłano SMS, notatka: pomyłka, zapisał Ola\) \d{2}\.\d{2}\.\d{4} o \d{2}:\d{2}\.$/);
    });

    test('brak takiego kontaktu → błąd bez DELETE', async () => {
        const db = mockDb({ rows: [] });
        const res = await request(buildApp(db)).post('/api/urodziny').send({ action: 'delete_birthday_contact', tenant_id: 'demo-test', id: 'nie-ma' });
        expect(res.body.message).toBe('Nie ma takiego kontaktu');
        expect(znajdz(db, /DELETE/)).toBeUndefined();
    });
});

describe('GET birthday_contacts, birthday_summary, upcoming_birthdays', () => {
    test('birthday_contacts: historia jednego wpisu, najnowszy pierwszy, z etykietami', async () => {
        const db = mockDb({ rows: KONTAKTY.filter((k) => k.wpis_id === 'w-marta') });
        const res = await request(buildApp(db)).get('/api/urodziny?action=birthday_contacts&tenant_id=demo-test&miesiac=Grudzień&id=w-marta');
        expect(res.body.status).toBe('success');
        expect(res.body.kontakty.map((k) => [k.rok, k.etykieta, k.kiedy])).toEqual([[2026, 'wysłano SMS', '02.12.2026 10:15'], [2025, 'zadzwoniono, życzenia złożone', '02.12.2025 11:00']]);
        expect(db.query.mock.calls[0][1]).toEqual(['demo-test', 'Grudzień', 'w-marta']);
    });

    test('birthday_summary: statusy, osoby i wizyty do 30 dni po urodzinach (tylko osoby z kartą, których urodziny już były)', async () => {
        const wiersze = [
            { id: 'w-marta', imie: 'Marta', nazwisko: 'Kowalska', data_urodzin: '2000-12-02', id_klienta: '1001' },
            { id: 'w-julia', imie: 'Julia', nazwisko: 'Wiśniewska', data_urodzin: '1986-12-01', id_klienta: null },
            { id: 'w-obca', imie: 'Ewa', nazwisko: 'Zielona', data_urodzin: '2000-12-01', id_klienta: null },
        ];
        const kontakty = [
            { id: 'k3', wpis_id: 'w-marta', rok: 2026, status: 'sms', notatka: null, pracownik: 'Ola', data_zdarzenia: '2026-12-02 10:15:00' },
            { id: 'k5', wpis_id: 'w-julia', rok: 2026, status: 'zadzwoniono', notatka: null, pracownik: 'Ania', data_zdarzenia: '2026-12-05 10:15:00' },
            { id: 'k6', wpis_id: 'w-obca', rok: 2026, status: 'brak_numeru', notatka: null, pracownik: 'Ania', data_zdarzenia: '2026-12-01 10:15:00' },
        ];
        const db = mockDb({ rows: wiersze }, { rows: KLIENTKI }, { rows: kontakty }, { rows: [{ id_klienta: '1001', d: '2026-12-10' }, { id_klienta: '1002', d: '2026-11-01' }] });
        const res = await request(buildApp(db)).get('/api/urodziny?action=birthday_summary&tenant_id=demo-test&miesiac=Grudzień&rok=2026');
        expect(res.body.status).toBe('success');
        expect(res.body).toMatchObject({ osob: 3, obsluzonych: 3, wg_statusu: { sms: 1, zadzwoniono: 1, brak_numeru: 1 }, wg_osoby: { Ola: 1, Ania: 2 } });
        // Marta (karta 1001, urodziny 2.12) wróciła 10.12 — w oknie 30 dni; Julia (karta po nazwisku 1002, urodziny 1.12) miała wizytę 1.11 — przed urodzinami; Ewa bez karty — nie liczona
        expect(res.body.wizyty_po_urodzinach).toEqual({ sprawdzono: 2, wrocilo: 1 });
        const w = znajdz(db, /FROM Sprzedaz/);
        expect(w[1][0]).toBe('demo-test');
        expect(w[1][1].sort()).toEqual(['1001', '1002']);
        expect(w[1][2]).toBe('2026-12-01');
        expect(w[1][3]).toBe('2027-01-01');
    });

    test('upcoming_birthdays: osoba z urodzinami dziś dostaje obsluzony=true, gdy ma kontakt w tym roku', async () => {
        const dzis = new Date();
        const MIESIACE = urodzinyFactory.NAZWY_MIESIECY;
        const iso = `${dzis.getFullYear()}-${String(dzis.getMonth() + 1).padStart(2, '0')}-${String(dzis.getDate()).padStart(2, '0')}`;
        const wiersz = { id: 'w-dzis', imie: 'Lena', nazwisko: 'Dąbrowska', data_urodzin: iso };
        const kontakt = { id: 'k9', wpis_id: 'w-dzis', rok: dzis.getFullYear(), status: 'zadzwoniono', notatka: null, pracownik: 'Ola', data_zdarzenia: iso + ' 09:00:00' };
        const wyniki = [{ rows: [] }, { rows: [wiersz] }, { rows: [kontakt] }];
        if (dzis.getDate() > 20) wyniki.push({ rows: [] }, { rows: [] }); // drugi sprawdzany miesiąc
        const db = mockDb(...wyniki);
        const res = await request(buildApp(db)).get('/api/urodziny?action=upcoming_birthdays&tenant_id=demo-test');
        expect(res.body.lista).toHaveLength(1);
        expect(res.body.lista[0]).toMatchObject({ id: 'w-dzis', imie: 'Lena', ile_dni: 0, miesiac: MIESIACE[dzis.getMonth()], obsluzony: true, status: 'zadzwoniono', etykieta: 'zadzwoniono, życzenia złożone' });
    });
});

describe('add_birthday / edit_birthday — id_klienta z karty', () => {
    test('add_birthday zapisuje id_klienta (null, gdy nie podano)', async () => {
        const db = mockDb({ rows: { affectedRows: 1 } });
        await request(buildApp(db)).post('/api/urodziny').send({ action: 'add_birthday', tenant_id: 'demo-test', data_ur: '1990-12-24', imie: 'Lena', nazwisko: 'Dąbrowska', id_klienta: 1008 });
        const ins = db.query.mock.calls[0];
        expect(ins[0]).toMatch(/INSERT INTO `Grudzień` \(id, tenant_id, nazwisko, imie, data_urodzin, nr_telefonu, sms, telefon, komentarz, id_klienta\)/);
        expect(ins[1].slice(-1)).toEqual(['1008']);
        const db2 = mockDb({ rows: { affectedRows: 1 } });
        await request(buildApp(db2)).post('/api/urodziny').send({ action: 'add_birthday', tenant_id: 'demo-test', data_ur: '1990-12-24', imie: 'Lena', nazwisko: 'Dąbrowska' });
        expect(db2.query.mock.calls[0][1].slice(-1)).toEqual([null]);
    });

    test('edit_birthday w tym samym miesiącu dopisuje id_klienta bez kasowania istniejącego (COALESCE)', async () => {
        const db = mockDb({ rows: { affectedRows: 1 } });
        const res = await request(buildApp(db)).post('/api/urodziny').send({ action: 'edit_birthday', tenant_id: 'demo-test', id: 'w-marta', stary_miesiac: 'Grudzień', data_ur: '2000-12-02', imie: 'Marta', nazwisko: 'Kowalska', id_klienta: '1001' });
        expect(res.body.status).toBe('success');
        const up = db.query.mock.calls[0];
        expect(up[0]).toMatch(/id_klienta = COALESCE\(\?, id_klienta\)/);
        expect(up[1][7]).toBe('1001');
    });

    test('edit_birthday ze zmianą miesiąca przenosi też historię kontaktów', async () => {
        const db = mockDb({ rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 2 } });
        const res = await request(buildApp(db)).post('/api/urodziny').send({ action: 'edit_birthday', tenant_id: 'demo-test', id: 'w-marta', stary_miesiac: 'Grudzień', data_ur: '2000-11-02', imie: 'Marta', nazwisko: 'Kowalska' });
        expect(res.body.message).toBe('Przeniesiono z Grudzień do Listopad.');
        const sql = sqlCalls(db);
        expect(sql[0]).toMatch(/INSERT INTO `Listopad`/);
        expect(sql[1]).toMatch(/DELETE FROM `Grudzień`/);
        expect(sql[2]).toMatch(/UPDATE Urodziny_Kontakty SET miesiac = \? WHERE tenant_id = \? AND wpis_id = \?/);
        expect(db.query.mock.calls[2][1]).toEqual(['Listopad', 'demo-test', 'w-marta']);
    });
});

describe('Panel (index.html) i pomoc', () => {
    const INDEX = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const ADMIN = fs.readFileSync(path.join(__dirname, '..', 'routes', 'admin.js'), 'utf8');
    function wytnijFunkcje(zrodlo, naglowek) {
        const start = zrodlo.indexOf(naglowek);
        if (start < 0) throw new Error('nie znaleziono: ' + naglowek);
        let i = zrodlo.indexOf('{', start), glebokosc = 0;
        for (; i < zrodlo.length; i++) {
            if (zrodlo[i] === '{') glebokosc++;
            else if (zrodlo[i] === '}') { glebokosc--; if (glebokosc === 0) return zrodlo.slice(start, i + 1); }
        }
        throw new Error('brak końca funkcji: ' + naglowek);
    }

    test('tabela Urodziny ma trzy kolumny (Data, Klientka, Ten rok) bez pól formularza, filtr, Skuteczność i kartę osoby', () => {
        expect(INDEX).toMatch(/<th[^>]*>Data<\/th>\s*<th>Klientka<\/th>\s*<th id="bd-th-rok"[^>]*>Ten rok<\/th>\s*<th[^>]*><\/th>/);
        expect(INDEX).not.toMatch(/<th>Zgody<\/th>|<th>Poprzednio<\/th>|<th>Stała notatka<\/th>/);
        expect(INDEX).toMatch(/id="bd-filtr-bez" onchange="bdPrzelaczFiltr\(this\)"/);
        expect(INDEX).toMatch(/onclick="bdSkutecznosc\(\)"/);
        expect(INDEX).toMatch(/id="bd-karta-overlay"/);
        // ticket #37 (7.12.2026): numer telefonu dużą czcionką pod nazwiskiem jako link tel:, czytelny w trybie ciemnym; status „follow up”
        expect(INDEX).toContain('<div id="bd-k-tel" class="bd-k-tel"></div>');
        expect(INDEX).toMatch(/\.bd-k-tel \{ font-size: 2\dpx; font-weight: 800;/);
        expect(INDEX).toContain('body.dark-mode .bd-k-tel { color: #ffb3d1; }');
        expect(INDEX).toContain(".bd-status.st-follow_up {");
        const renderKarte = INDEX.slice(INDEX.indexOf('function bdRenderKarte()'), INDEX.indexOf('function bdWybierzStatus('));
        expect(renderKarte).toContain("'tel:' + (telCyfry.length === 9 ? '+48' + telCyfry");
        expect(renderKarte).toContain("elTel.innerHTML = telTekst ? `<a href=\"${telHref}\">${bdEsc(telTekst)}</a>` : 'brak numeru telefonu'");
        expect(renderKarte).not.toContain("k.telefon ? ' · ' + bdEsc(k.telefon)");
        expect(INDEX).toMatch(/id="bd-k-statusy"/);
        expect(INDEX).toMatch(/id_klienta: window\.aktualnyProfilKlientId \|\| null,/);
    });

    test('ticket #37: w wierszu listy numer jako link tel: i chipy „Telefon tak” / „SMS nie” przy każdej osobie', () => {
        const kod = wytnijFunkcje(INDEX, 'function bdEsc(s)') + '\n' + wytnijFunkcje(INDEX, 'function bdTelefonLink(telefon, klasa)') + '\n'
            + wytnijFunkcje(INDEX, 'function bdChipZgody(etykieta, v)') + '\n' + wytnijFunkcje(INDEX, 'function bdInfoWiersza(k)');
        const f = new Function(kod + '; return { bdTelefonLink, bdChipZgody, bdInfoWiersza };')();
        expect(f.bdTelefonLink('601 200 301', 'bd-tel-lista')).toBe('<a class="bd-tel-lista" href="tel:+48601200301" title="Zadzwoń">601 200 301</a>');
        expect(f.bdTelefonLink('+48 601 200 301', 'bd-tel-lista')).toContain('href="tel:+48601200301"');
        expect(f.bdTelefonLink('', 'bd-tel-lista')).toBe('<span class="bd-tel-lista brak">brak numeru</span>');
        expect(f.bdChipZgody('Telefon', 'TAK')).toBe('<span class="bd-zgoda tak">Telefon tak</span>');
        expect(f.bdChipZgody('SMS', 'NIE')).toBe('<span class="bd-zgoda nie">SMS nie</span>');
        expect(f.bdChipZgody('SMS', '')).toBe('<span class="bd-zgoda brak">SMS ?</span>');
        const w = f.bdInfoWiersza({ telefon: '601 200 301', zgody: { tel: 'TAK', sms: 'NIE' } });
        expect(w).toContain('tel:+48601200301');
        expect(w).toContain('Telefon tak');
        expect(w).toContain('SMS nie');
        expect(f.bdInfoWiersza({})).toContain('brak numeru');
        expect(INDEX).toContain('const dopiski = [bdInfoWiersza(k)];');
        expect(INDEX).toContain('<td>${klient}<div class="bd-info">${dopiski.join(');
        expect(INDEX).not.toContain('function bdWyjatkiZgod');
    });

    test('komentarz Gosi (ticket #37, 7.12 19:54): wszystkie tegoroczne wpisy obok siebie w wierszu, stała notatka pod nazwiskiem, karta „Ten rok” z każdym wpisem', () => {
        const lista = wytnijFunkcje(INDEX, 'function renderBirthdayPage(p)');
        expect(lista).toContain("const wpisyRoku = (k.kontakty && k.kontakty.length) ? k.kontakty : (k.kontakt ? [k.kontakt] : []);");
        expect(lista).toContain('<div class="bd-rok-wpisy">${wpisyRoku.slice(0, 3).map(w => `<span class="bd-rok-wpis"><span class="bd-status st-${bdEsc(w.status)}"');
        expect(lista).toContain("${w.notatka ? ' · <i>' + bdEsc(w.notatka) + '</i>' : ''}");
        expect(lista).toContain('<span class="bd-rok-wiecej" onclick="bdKarta(\'${k.id}\')">+${wpisyRoku.length - 3}</span>');
        expect(lista).toContain('if (k.komentarz) dopiski.push(`<span class="bd-stala" title="Stała notatka">„${bdEsc(k.komentarz)}”</span>`);');
        const karta = wytnijFunkcje(INDEX, 'function bdRenderKarte()');
        expect(karta).toContain('wpisyRokuK.map(w => `<div class="bd-k-rok-wiersz"><span class="bd-k-status-duzy bd-status st-${bdEsc(w.status)}">');
        expect(karta).not.toContain('wpisów: ');
        expect(INDEX).toContain('.bd-rok-wpisy { display: flex; flex-wrap: wrap;');
        expect(INDEX).toContain('.bd-stala { color: #8c8fa1; font-style: italic; }');
    });

    test('bdZgoda i bdEsc: plakietki zgód i ucieczka HTML', () => {
        const kod = wytnijFunkcje(INDEX, 'function bdEsc(s)') + '\n' + wytnijFunkcje(INDEX, 'function bdZgoda(v)');
        const f = new Function(kod + '; return { bdEsc, bdZgoda };')();
        expect(f.bdZgoda('TAK')).toBe('<span class="bd-zgoda tak">tak</span>');
        expect(f.bdZgoda('NIE')).toBe('<span class="bd-zgoda nie">nie</span>');
        expect(f.bdZgoda('')).toBe('<span class="bd-zgoda brak">brak</span>');
        expect(f.bdEsc('<b>"x"</b> & y')).toBe('&lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; y');
    });

    test('telefon: cały wiersz otwiera kartę, karta jest arkuszem od dołu, pola 16 px (iPhone nie przybliża)', () => {
        expect(INDEX).toContain('function bdWierszKlik(e, id)');
        expect(INDEX).toContain('class="bd-wiersz" onclick="bdWierszKlik(event, ');
        expect(INDEX).toContain('.bd-overlay { align-items: flex-end; }');
        expect(INDEX).toContain('body.bd-karta-otwarta { overflow: hidden; }');
        expect(INDEX).toContain('.bd-k-input { font-size: 16px;');
        expect(INDEX).toContain('text-transform: none; letter-spacing: 0; font-weight: 500; }');
    });

    test('pomoc w aplikacji opisuje prawdziwe statusy i stałą notatkę', () => {
        expect(ADMIN).toMatch(/kolumnie <b>Ten rok<\/b>.*zadzwoniono, życzenia złożone.*kolumna zaczyna się pusta/);
        expect(ADMIN).toMatch(/<b>Stała notatka<\/b>/);
        expect(ADMIN).not.toMatch(/<b>Zaproponowano bon<\/b> lub <b>Brak kontaktu<\/b>/);
    });
});
