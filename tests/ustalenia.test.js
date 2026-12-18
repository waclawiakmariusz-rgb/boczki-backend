// tests/ustalenia.test.js — „Ustalenia” (routes/ustalenia.js, 14.12.2026): lista pytań od Estelio do salonu z wymaganą odpowiedzią
// na każde. Właściciel: pytania wysyłane w tickecie wracały odpowiedziane zbiorczo i tylko częściowo. Sprawdzamy: czyste funkcje
// (brakujące odpowiedzi, normalizacja pytań, szablon prowizji), akcje salonu (rola, szkic, wysyłka z brakami i bez), admina
// (token, tworzenie, lista, status), wpięcie w server.js / index.html / admin.html i szablon maila do właściciela.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const { mockDb } = require('./helpers/mockDb');
const U = require('../routes/ustalenia');

const KORZEN = path.join(__dirname, '..');
const T = 'salon-test-001';
const INIT = [{ rows: [] }];   // 1× CREATE TABLE Ustalenia zużywa wynik kolejki
const cichy = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
const mailer = () => ({ wyslij: jest.fn().mockResolvedValue({ accepted: ['admin@test.pl'], messageId: '<u>', response: '250 OK' }), tresc: (r, t) => ({ temat: 'Ustalenia #' + t.id }) });
function app(db, m) { const a = express(); a.use(express.json()); a.use('/api', U(db, { powiadomienia: m || mailer(), log: cichy })); return a; }
const post = (db, body, m) => request(app(db, m)).post('/api/ustalenia').send({ tenant_id: T, rola: 'manager', pracownik: 'Ola', ...body });
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));

const { pytania: P } = U.normalizujPytania(U.SZABLONY.prowizje.pytania);
const wiersz = (odpowiedzi, status) => ({ id: 5, tenant_id: T, nazwa_salonu: 'Demo', tytul: 'Prowizje', wstep: 'w', pytania: JSON.stringify(P), odpowiedzi: odpowiedzi ? JSON.stringify(odpowiedzi) : null, status: status || 'wyslane' });
// komplet odpowiedzi: tak/nie → „Nie” ze szczegółami, wybór → pierwsza opcja + szczegóły, potwierdzenie → „tak”
const pelne = () => { const o = {}; P.forEach((p) => { if (p.rodzaj === 'tak_nie') o[p.id] = { wybor: 'Nie', szczegoly: 'bo tak' }; else if (p.rodzaj === 'wybor') o[p.id] = { wybor: p.opcje[0], szczegoly: '10%' }; else if (p.rodzaj === 'potwierdzenie') o[p.id] = { wybor: 'tak', szczegoly: '' }; else o[p.id] = { wybor: null, szczegoly: 'tekst' }; }); return o; };
const wytnijFn = (src, naglowek) => { const s = src.indexOf(naglowek); if (s < 0) throw new Error('brak ' + naglowek); let i = src.indexOf('{', s), g = 0; for (; i < src.length; i++) { if (src[i] === '{') g++; else if (src[i] === '}') { g--; if (g === 0) return src.slice(s, i + 1); } } throw new Error('koniec ' + naglowek); };

describe('reguła brakujących odpowiedzi (ta sama na serwerze i w panelu)', () => {
    const progi = P.find((p) => p.id === 'progi'), stawki = P.find((p) => p.id === 'stawki'), u1 = P.find((p) => p.id === 'u1'), widocznosc = P.find((p) => p.id === 'widocznosc');

    test('bez odpowiedzi brakuje wszystkich 11; komplet → nic nie brakuje', () => {
        expect(U.brakujace(P, {})).toHaveLength(11);
        expect(U.brakujace(P, pelne())).toEqual([]);
    });

    test('tak/nie ze szczegółami przy „Tak”: samo „Tak” nie wystarczy, „Nie” wystarczy', () => {
        expect(U.brakujace([progi], { progi: { wybor: 'Tak', szczegoly: '' } })).toEqual(['progi']);
        expect(U.brakujace([progi], { progi: { wybor: 'Tak', szczegoly: 'od 20 000 zł: 15% tylko od nadwyżki' } })).toEqual([]);
        expect(U.brakujace([progi], { progi: { wybor: 'Nie', szczegoly: '' } })).toEqual([]);
        expect(U.brakujace([progi], { progi: { wybor: 'tak', szczegoly: 'x' } })).toEqual(['progi']);   // opcja musi być dokładnie z listy
    });

    test('wybór ze szczegółami zawsze: wybór bez stawek to brak; widoczność bez uwag jest kompletna', () => {
        expect(U.brakujace([stawki], { stawki: { wybor: stawki.opcje[0], szczegoly: '' } })).toEqual(['stawki']);
        expect(U.brakujace([stawki], { stawki: { wybor: stawki.opcje[1], szczegoly: '12% ciało, 15% twarz' } })).toEqual([]);
        expect(U.brakujace([widocznosc], { widocznosc: { wybor: widocznosc.opcje[1], szczegoly: '' } })).toEqual([]);
    });

    test('potwierdzenie: „tak” wystarczy, „inaczej” wymaga opisu', () => {
        expect(U.brakujace([u1], { u1: { wybor: 'tak', szczegoly: '' } })).toEqual([]);
        expect(U.brakujace([u1], { u1: { wybor: 'inaczej', szczegoly: '' } })).toEqual(['u1']);
        expect(U.brakujace([u1], { u1: { wybor: 'inaczej', szczegoly: 'w dniu sprzedaży pakietu' } })).toEqual([]);
    });

    test('pytanie tekstowe: odpowiedź min. 2 znaki', () => {
        const { pytania } = U.normalizujPytania([{ tytul: 'Uwagi', rodzaj: 'tekst' }]);
        expect(U.brakujace(pytania, {})).toEqual(['p1']);
        expect(U.brakujace(pytania, { p1: { szczegoly: 'x' } })).toEqual(['p1']);
        expect(U.brakujace(pytania, { p1: { szczegoly: 'ok' } })).toEqual([]);
    });

    test('oczyszczanie odpowiedzi: nieznane pytania i opcje spoza listy odpadają, tekst przycięty', () => {
        const o = U.oczyscOdpowiedzi([progi, u1], { progi: { wybor: 'Może', szczegoly: '  abc  ' }, u1: { wybor: 'tak' }, obce: { wybor: 'Tak' } });
        expect(o).toEqual({ progi: { wybor: null, szczegoly: 'abc' }, u1: { wybor: 'tak', szczegoly: '' } });
    });

    test('opis odpowiedzi do maila i kopiowania', () => {
        expect(U.opiszOdpowiedz(u1, { wybor: 'tak' })).toBe('Tak, tak ma działać');
        expect(U.opiszOdpowiedz(progi, { wybor: 'Nie', szczegoly: 'bo tak' })).toBe('Nie — bo tak');
        expect(U.opiszOdpowiedz(progi, {})).toBe('(bez odpowiedzi)');
    });
});

describe('normalizacja pytań z panelu admina', () => {
    test('błędy: brak pytań, brak tytułu, wybór z jedną opcją, powtórzony identyfikator', () => {
        expect(U.normalizujPytania([]).blad).toMatch(/przynajmniej jedno/);
        expect(U.normalizujPytania([{ tytul: 'A' }]).blad).toMatch(/Pytanie 1: podaj/);
        expect(U.normalizujPytania([{ tytul: 'Stawki', rodzaj: 'wybor', opcje: 'jedna' }]).blad).toMatch(/co najmniej dwóch opcji/);
        expect(U.normalizujPytania([{ id: 'x', tytul: 'Aa' }, { id: 'x', tytul: 'Bb' }]).blad).toMatch(/powtórzony identyfikator/);
    });

    test('rodzaje: tak/nie domyślnie szczegóły przy „Tak”; potwierdzenie zawsze „inaczej”; tekst zawsze; opcje po średniku', () => {
        const { pytania } = U.normalizujPytania([
            { tytul: 'Progi', rodzaj: 'tak_nie' },
            { tytul: 'Kto', rodzaj: 'potwierdzenie', szczegoly_gdy: 'zawsze' },
            { tytul: 'Uwagi', rodzaj: 'tekst', szczegoly_gdy: 'nigdy' },
            { tytul: 'Stawki', rodzaj: 'wybor', opcje: 'Jeden procent; Różne procenty', szczegoly_gdy: 'tak' },
        ]);
        expect(pytania.map((p) => [p.id, p.nr, p.rodzaj, p.szczegoly_gdy])).toEqual([['p1', 1, 'tak_nie', 'tak'], ['p2', 2, 'potwierdzenie', 'inaczej'], ['p3', 3, 'tekst', 'zawsze'], ['p4', 4, 'wybor', 'zawsze']]);
        expect(pytania[0].opcje).toEqual(['Tak', 'Nie']);
        expect(pytania[1].opcje).toEqual(['tak', 'inaczej']);
        expect(pytania[3].opcje).toEqual(['Jeden procent', 'Różne procenty']);
    });

    test('szablon „Prowizje, druga runda” (18.12): 3 pytania bez liczb — wybór, tak/nie ze szczegółami zawsze, tekst', () => {
        const sz = U.SZABLONY.prowizje_runda2;
        const { pytania, blad } = U.normalizujPytania(sz.pytania);
        expect(blad).toBeUndefined();
        expect(pytania.map((p) => [p.id, p.rodzaj, p.szczegoly_gdy])).toEqual([['odhaczanie', 'wybor', 'zawsze'], ['konto', 'tak_nie', 'zawsze'], ['zestawienie', 'tekst', 'zawsze']]);
        expect(pytania[0].opcje).toHaveLength(3);
        expect(pytania[1].opcje).toEqual(['Tak', 'Nie']);
        expect(sz.tytul).toMatch(/druga runda/);
        expect(sz.wstep).not.toMatch(/\d/);                                       // żadnych liczb — stawki i progi później w kreatorze
        expect(U.brakujace(pytania, { odhaczanie: { wybor: pytania[0].opcje[0], szczegoly: 'recepcja, na koniec dnia' }, konto: { wybor: 'Nie', szczegoly: 'na razie moje konto' }, zestawienie: { szczegoly: 'pokaż propozycję' } })).toEqual([]);
        expect(U.brakujace(pytania, { konto: { wybor: 'Tak', szczegoly: '' } })).toEqual(['odhaczanie', 'konto', 'zestawienie']);
    });

    test('szablon „Prowizje”: 7 pytań + 4 potwierdzenia z tekstu właściciela, identyfikatory unikalne', () => {
        expect(P).toHaveLength(11);
        expect(P.filter((p) => p.rodzaj === 'potwierdzenie')).toHaveLength(4);
        expect(new Set(P.map((p) => p.id)).size).toBe(11);
        expect(P.map((p) => p.tytul).slice(0, 7)).toEqual(['Progi', 'Stawki', 'Kosmetyki i suplementy', 'Zadatek i portfel', 'Zwrot za pakiet', 'Zabieg poprawkowy lub reklamacyjny za 0 zł', 'Widoczność']);
        expect(P.find((p) => p.id === 'zadatek').szczegoly_gdy).toBe('nie');
        expect(U.SZABLONY.prowizje.wstep).toMatch(/7 pytań/);
    });
});

describe('salon: akcje us_*', () => {
    test('recepcja nie widzi ustaleń — odmowa bez zapytania do bazy', async () => {
        const db = mockDb(...INIT);
        const r = await post(db, { action: 'us_lista', rola: 'Recepcja' });
        expect(r.body).toEqual(expect.objectContaining({ status: 'error', code: 'ROLA' }));
        expect(db._callIndex()).toBe(1);   // tylko CREATE TABLE
    });

    test('us_licznik: COUNT po tenant_id, tylko czekające i szkice', async () => {
        const db = mockDb(...INIT, { rows: [{ n: 2 }] });
        const r = await post(db, { action: 'us_licznik', rola: 'Manager' });
        expect(r.body).toEqual({ status: 'success', liczba: 2 });
        const q = db.query.mock.calls[1];
        expect(q[0]).toMatch(/status IN \('wyslane', 'w_toku'\)/);
        expect(q[1]).toEqual([T]);
    });

    test('us_lista: pytania i odpowiedzi z JSON, do każdej listy dopisane brakujące', async () => {
        const db = mockDb(...INIT, { rows: [wiersz({ progi: { wybor: 'Nie', szczegoly: '' } }, 'w_toku')] });
        const r = await post(db, { action: 'us_lista' });
        expect(r.body.status).toBe('success');
        expect(r.body.data[0].pytania).toHaveLength(11);
        expect(r.body.data[0].brakujace).toHaveLength(10);
        expect(db.query.mock.calls[1][1]).toEqual([T]);
    });

    test('us_szkic: zapis odpowiedzi, status w_toku, zwraca ile uzupełniono', async () => {
        const db = mockDb(...INIT, { rows: [wiersz()] }, { rows: { affectedRows: 1 } });
        const r = await post(db, { action: 'us_szkic', id: 5, odpowiedzi: { progi: { wybor: 'Tak', szczegoly: 'próg 20 000 zł' }, stawki: { wybor: 'Zła opcja', szczegoly: '' } } });
        expect(r.body).toEqual({ status: 'success', brakujace: expect.arrayContaining(['stawki', 'u1']), uzupelnione: 1, razem: 11 });
        const upd = db.query.mock.calls[2];
        expect(upd[0]).toMatch(/UPDATE Ustalenia SET odpowiedzi = \?, status = 'w_toku', szkic_kto = \?, data_szkicu = NOW\(\) WHERE id = \? AND tenant_id = \?/);
        expect(JSON.parse(upd[1][0])).toEqual({ progi: { wybor: 'Tak', szczegoly: 'próg 20 000 zł' } });   // zła opcja odpadła
        expect(upd[1].slice(1)).toEqual(['Ola', 5, T]);
    });

    test('us_wyslij z brakami: błąd BRAKI z listą, bez UPDATE i bez maila', async () => {
        const m = mailer();
        const db = mockDb(...INIT, { rows: [wiersz()] });
        const odp = pelne(); delete odp.u3; odp.progi = { wybor: 'Tak', szczegoly: '' };
        const r = await post(db, { action: 'us_wyslij', id: 5, odpowiedzi: odp }, m);
        expect(r.body).toEqual(expect.objectContaining({ status: 'error', code: 'BRAKI', brakujace: ['progi', 'u3'] }));
        expect(r.body.message).toMatch(/Uzupełnij jeszcze 2 odpowiedzi/);
        expect(db._callIndex()).toBe(2);
        expect(m.wyslij).not.toHaveBeenCalled();
    });

    test('us_wyslij komplet: status odpowiedziane, Dziennik, mail do właściciela z 11 pozycjami i dowód nadania', async () => {
        const m = mailer();
        const db = mockDb(...INIT, { rows: [wiersz()] }, { rows: { affectedRows: 1 } }, { rows: {} }, { rows: {} });
        const r = await post(db, { action: 'us_wyslij', id: 5, odpowiedzi: pelne(), rola: 'manager', pracownik: 'Ola' }, m);
        await czekaj(30);
        expect(r.body.status).toBe('success');
        const upd = db.query.mock.calls[2];
        expect(upd[0]).toMatch(/status = 'odpowiedziane', odpowiedzial = \?, odpowiedzial_rola = \?, data_odpowiedzi = NOW\(\)/);
        expect(upd[1].slice(1)).toEqual(['Ola', 'manager', 5, T]);
        const log = db.query.mock.calls.find((c) => /INSERT INTO Logi/.test(c[0]));
        expect(log[1]).toEqual(expect.arrayContaining([T, 'Ola', 'USTALENIA — ODPOWIEDŹ DLA ESTELIO']));
        expect(m.wyslij).toHaveBeenCalledWith('ustalenia', expect.objectContaining({ id: 5, tenant_id: T, pracownik: 'Ola', tytul: 'Prowizje' }));
        const dane = m.wyslij.mock.calls[0][1];
        expect(dane.pozycje).toHaveLength(11);
        expect(dane.pozycje[0]).toEqual({ nr: 1, tytul: 'Progi', odpowiedz: 'Nie — bo tak' });
        expect(dane.pozycje[7].odpowiedz).toBe('Tak, tak ma działać');
        const mailLog = db.query.mock.calls.find((c) => /INSERT INTO Maile_admin_log/.test(c[0]));
        expect(mailLog[0]).toMatch(/'ustalenia'/);
        expect(mailLog[0]).toMatch(/'wyslany'/);
    });

    test('lista już wysłana nie przyjmuje szkicu ani ponownej wysyłki; nieznany numer → błąd', async () => {
        const db = mockDb(...INIT, { rows: [wiersz(pelne(), 'odpowiedziane')] }, { rows: [] });
        const r1 = await post(db, { action: 'us_szkic', id: 5, odpowiedzi: {} });
        expect(r1.body).toEqual(expect.objectContaining({ status: 'error', code: 'ZAMKNIETE' }));
        const r2 = await post(db, { action: 'us_wyslij', id: 77, odpowiedzi: {} });
        expect(r2.body.status).toBe('error');
    });
});

describe('admin: tworzenie, lista, status', () => {
    const TOKEN = [{ rows: [{ expires: Date.now() + 60000 }] }];
    const nowa = { tenant_id: 'demo-test', nazwa_salonu: 'Demo Test', tytul: 'Prowizje — ustalenia', wstep: 'Wstęp', pytania: U.SZABLONY.prowizje.pytania };

    test('bez tokenu → 403, bez zapisu', async () => {
        const db = mockDb(...INIT);
        const r = await request(app(db)).post('/api/admin/ustalenia').send(nowa);
        expect(r.status).toBe(403);
        expect(db._callIndex()).toBe(1);
    });

    test('z tokenem: INSERT z pytaniami po normalizacji, Dziennik salonu, zwraca numer', async () => {
        const db = mockDb(...INIT, ...TOKEN, { rows: { insertId: 9 } }, { rows: {} });
        const r = await request(app(db)).post('/api/admin/ustalenia').set('X-Admin-Token', 'tok').send(nowa);
        expect(r.body).toEqual({ status: 'success', id: 9, liczba_pytan: 11 });
        const ins = db.query.mock.calls[2];
        expect(ins[0]).toMatch(/INSERT INTO Ustalenia/);
        expect(ins[1].slice(0, 4)).toEqual(['demo-test', 'Demo Test', 'Prowizje — ustalenia', 'Wstęp']);
        expect(JSON.parse(ins[1][4]).map((p) => p.id)).toEqual(P.map((p) => p.id));
        const log = db.query.mock.calls.find((c) => /INSERT INTO Logi/.test(c[0]));
        expect(log[1]).toEqual(expect.arrayContaining(['demo-test', 'Estelio', 'USTALENIA OD ESTELIO']));
    });

    test('błędne pytania → komunikat normalizacji; brak salonu → błąd', async () => {
        const db = mockDb(...INIT, ...TOKEN, ...TOKEN);
        const a = app(db);   // jedna aplikacja — każde zbudowanie routera zużywa z kolejki wynik dla CREATE TABLE
        const r1 = await request(a).post('/api/admin/ustalenia').set('X-Admin-Token', 'tok').send({ ...nowa, pytania: [{ tytul: 'A' }] });
        expect(r1.body.message).toMatch(/Pytanie 1: podaj/);
        const r2 = await request(a).post('/api/admin/ustalenia').set('X-Admin-Token', 'tok').send({ ...nowa, tenant_id: '' });
        expect(r2.body.message).toMatch(/Wybierz salon/);
    });

    test('lista i szablony; status zamknięte ustawia datę zamknięcia', async () => {
        const db = mockDb(...INIT, ...TOKEN, { rows: [wiersz(pelne(), 'odpowiedziane')] }, ...TOKEN, ...TOKEN, { rows: [{ id: 5, tenant_id: T, tytul: 'Prowizje' }] }, { rows: { affectedRows: 1 } }, { rows: {} });
        const a = app(db);
        const l = await request(a).get('/api/admin/ustalenia').set('X-Admin-Token', 'tok');
        expect(l.body.data[0]).toEqual(expect.objectContaining({ id: 5, status: 'odpowiedziane', brakujace: [] }));
        const sz = await request(a).get('/api/admin/ustalenia/szablony').set('X-Admin-Token', 'tok');
        expect(sz.body.data.prowizje.pytania).toHaveLength(11);
        const st = await request(a).post('/api/admin/ustalenia/status').set('X-Admin-Token', 'tok').send({ id: 5, status: 'zamkniete' });
        expect(st.body.status).toBe('success');
        const upd = db.query.mock.calls.find((c) => /UPDATE Ustalenia SET status/.test(c[0]));
        expect(upd[0]).toMatch(/data_zamkniecia = NOW\(\)/);
        expect(upd[1]).toEqual(['zamkniete', 5]);
    });
});

describe('wpięcie: server.js, panel salonu, panel admina, mail', () => {
    const SERVER = fs.readFileSync(path.join(KORZEN, 'server.js'), 'utf8');
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');
    const ADMIN = fs.readFileSync(path.join(KORZEN, 'public', 'admin.html'), 'utf8');

    test('server.js: moduł zamontowany, akcje us_* w dyspozytorze', () => {
        expect(SERVER).toContain("const ustaleniaRoutes  = require('./routes/ustalenia')(db);");
        expect(SERVER).toContain("app.use('/api', ustaleniaRoutes);");
        expect(SERVER).toContain("const ustaleniaActions = ['us_lista', 'us_licznik', 'us_szkic', 'us_wyslij'];");
        expect(SERVER).toMatch(/ustaleniaActions\.includes\(action\)\) \{\s*req\.url = '\/ustalenia';\s*return ustaleniaRoutes\(req, res/);
    });

    test('panel salonu: pasek na Pulpicie, karta w Zgłoszeniach, okno, ta sama reguła braków co na serwerze', () => {
        expect(INDEX).toContain('id="ds-ustalenia-bar"');
        expect(INDEX).toContain("action: 'us_licznik'");
        expect(INDEX).toContain('id="us-karta"');
        expect(INDEX).toContain('id="us-okno"');
        expect(INDEX).toContain('id="us-btn-wyslij"');
        expect((INDEX.match(/if \(id === 'tickety' && typeof us_init === 'function'\) us_init\(\);/g) || []).length).toBeGreaterThanOrEqual(2);
        const blok = INDEX.slice(INDEX.indexOf('let us_dane = [];'), INDEX.indexOf('let tk_dane = [];'));
        expect(() => new Function(blok)).not.toThrow();
        const f = new Function(wytnijFn(blok, 'function us_wymaganeSzczegoly(p, wybor) {') + ';' + wytnijFn(blok, 'function us_brakujace(pytania, odp) {') + '; return us_brakujace;')();
        const przypadki = [{}, pelne(), { progi: { wybor: 'Tak', szczegoly: '' } }, { u1: { wybor: 'inaczej', szczegoly: 'x' }, stawki: { wybor: P[1].opcje[0], szczegoly: 'ok' } }];
        for (const o of przypadki) expect(f(P, o)).toEqual(U.brakujace(P, o));
    });

    test('panel admina: zakładka, opis, ładowanie licznika po zalogowaniu, ten sam opis odpowiedzi co na serwerze', () => {
        expect(ADMIN).toContain('data-tab="tab-ustalenia"');
        expect(ADMIN).toContain('<div id="tab-ustalenia" class="tab-panel">');
        expect(ADMIN).toContain("'tab-ustalenia':     ['Ustalenia',");
        expect(ADMIN).toContain("if (id === 'tab-ustalenia') zaladujUstalenia();");
        expect((ADMIN.match(/zaladujUstalenia\(true\);/g) || []).length).toBe(2);
        const blok = ADMIN.slice(ADMIN.indexOf('let _ustaleniaAll = [];'), ADMIN.indexOf('function toggleMiesiacePole() {'));
        expect(() => new Function(blok)).not.toThrow();
        const f = new Function('US_POTW', wytnijFn(blok, 'function usOdpTekst(p, a) {') + '; return usOdpTekst;')(U.ETYKIETY_POTWIERDZENIA);
        const o = pelne();
        for (const p of P) expect(f(p, o[p.id])).toBe(U.opiszOdpowiedz(p, o[p.id]));
        expect(f(P[0], {})).toBe('(bez odpowiedzi)');
    });

    test('mail do właściciela: temat, każde pytanie z odpowiedzią w osobnym wierszu; zwykły ticket bez zmian', () => {
        const pow = require('../routes/powiadomienia-admina');
        const env = { SMTP_HOST: 'h', SMTP_USER: 'u@x', SMTP_PASS: 'p', TICKETY_EMAIL: 'wlasciciel@x', APP_URL: 'https://estelio.com.pl' };
        const m = pow.tresc('ustalenia', { id: 7, tenant_id: 'demo-test', nazwa_salonu: 'Demo Test', pracownik: 'Ola', rola: 'manager', tytul: 'Prowizje', pozycje: [{ nr: 1, tytul: 'Progi', odpowiedz: 'Nie — bo tak' }, { nr: 2, tytul: 'Stawki', odpowiedz: 'Jeden procent — 10%' }] }, env);
        expect(m.temat).toBe('[Estelio] Ustalenia #7 wypełnione: Prowizje — Demo Test');
        expect(m.adresat).toBe('wlasciciel@x');
        expect(m.html).toContain('Ustalenia wypełnione');
        expect(m.html).toContain('1. Progi');
        expect(m.html).toContain('Nie — bo tak');
        expect(m.text).toContain('2. Stawki: Jeden procent — 10%');
        expect(m.text).not.toContain('Kategoria');
        const t = pow.tresc('ticket', { id: 1, tenant_id: 'x', tytul: 'Błąd', pilnosc: 'wysoka', kategoria: 'blad', opis: 'o' }, env);
        expect(t.temat).toBe('[Estelio] Nowe zgłoszenie #1 [wysoka]: Błąd — x');
        expect(t.html).toContain('Nowe zgłoszenie #1');
    });
});
