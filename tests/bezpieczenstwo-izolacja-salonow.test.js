// tests/bezpieczenstwo-izolacja-salonow.test.js — audyt bezpieczeństwa 26.10.2026 (docs/AUDYT_BEZPIECZENSTWA_ESTELIO.md).
// Testy IZOLOWANE: sztuczne salony A/B, sesje w pamięci modułu sessions (bez bazy), zapytania SQL udawane (mockDb).
// Każdy test dokumentuje ustalenie z raportu: część „potwierdza zabezpieczenie”, część „potwierdza lukę” (opisane w nazwie).
const request = require('supertest');
const express = require('express');
const bcrypt = require('bcrypt');
const { mockDb } = require('./helpers/mockDb');

const { createSession, validateTenantAccess } = require('../routes/sessions');
const { sesjaMiddleware } = require('../routes/sesja-middleware');

const SALON_A = 'audyt-salon-a-0001', SALON_B = 'audyt-salon-b-0002';
const TOKEN_A = createSession(SALON_A, 'test-a');
const cichy = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
// mock bazy odpowiadający WEDŁUG TREŚCI zapytania (moduły robią CREATE/ALTER przy ładowaniu — kolejność nie ma znaczenia)
function dbWg(odpowiedzi) {
    const query = jest.fn((sql, params, cb) => {
        const callback = typeof params === "function" ? params : cb;
        const traf = odpowiedzi.find(o => o.re.test(String(sql)));
        if (callback) callback(null, traf ? traf.rows : { affectedRows: 0 });
    });
    return { query };
}

function appZeStraznikiem(enforceRoutery = true) {
    const app = express();
    app.use(express.json());
    app.use('/api', sesjaMiddleware({ validateTenantAccess: async (t, tid) => validateTenantAccess(t, tid), touchSession: async () => {}, enforceRoutery, log: cichy }));
    app.get('/api/klienci', (req, res) => res.json({ status: 'success', tenant: req.query.tenant_id || null }));
    app.post('/api/cokolwiek', (req, res) => res.json({ status: 'success', tenant: req.body.tenant_id || null }));
    app.post('/api/login', (req, res) => res.json({ status: 'success', publiczna: true }));
    return app;
}

describe('IZOLACJA SALONÓW — strażnik sesji dla tras /api (routes/sesja-middleware.js)', () => {
    test('token salonu A + tenant_id salonu B → 403 (brak dostępu do cudzego salonu)', async () => {
        const res = await request(appZeStraznikiem()).get('/api/klienci?tenant_id=' + SALON_B).set('x-session-token', TOKEN_A);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('SESJA');
    });
    test('bez tokenu + tenant_id → 403; nieznany token → 403', async () => {
        expect((await request(appZeStraznikiem()).get('/api/klienci?tenant_id=' + SALON_A)).status).toBe(403);
        expect((await request(appZeStraznikiem()).post('/api/cokolwiek').send({ tenant_id: SALON_A }).set('x-session-token', 'nie-ma-takiego')).status).toBe(401);   // nieznany token = „wygasły” (401), a nie 403 — oba blokują
    });
    test('token salonu A + tenant_id salonu A → przechodzi (GET i POST)', async () => {
        expect((await request(appZeStraznikiem()).get('/api/klienci?tenant_id=' + SALON_A).set('x-session-token', TOKEN_A)).body.tenant).toBe(SALON_A);
        expect((await request(appZeStraznikiem()).post('/api/cokolwiek').send({ tenant_id: SALON_A }).set('x-session-token', TOKEN_A)).body.tenant).toBe(SALON_A);
    });
    test('ścieżka publiczna (/login) przechodzi bez tokenu', async () => {
        expect((await request(appZeStraznikiem()).post('/api/login').send({ login: 'x' })).body.publiczna).toBe(true);
    });
    test('USTALENIE (projektowe): żądanie BEZ tenant_id w body/query nie jest sprawdzane przez strażnika — trasa musi sprawdzić dostęp sama', async () => {
        const res = await request(appZeStraznikiem()).get('/api/klienci');
        expect(res.status).toBe(200);   // brak tenant_id = strażnik przepuszcza (routes/sesja-middleware.js, komentarz „trasy z tenant w ścieżce sprawdzają same”)
    });
    test('USTALENIE (konfiguracja): ENFORCE_SESSION_ROUTERY=false wyłącza blokadę — cudzy salon przechodzi z samym logiem', async () => {
        const res = await request(appZeStraznikiem(false)).get('/api/klienci?tenant_id=' + SALON_B).set('x-session-token', TOKEN_A);
        expect(res.status).toBe(200);
        expect(cichy.warn).toHaveBeenCalled();
    });
});

describe('PLIKI — dokumenty i zdjęcia tylko dla sesji TEGO salonu (routes/dokumenty.js, routes/foto.js)', () => {
    const appDok = () => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/dokumenty')({})); return a; };
    const appFoto = () => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/foto')(dbWg([]))); return a; };
    test('sesja salonu A nie otworzy dokumentu salonu B (403), bez tokenu 403', async () => {
        expect((await request(appDok()).get(`/api/dokumenty/${SALON_B}/0a1b2c.pdf`).set('x-session-token', TOKEN_A)).status).toBe(403);
        expect((await request(appDok()).get(`/api/dokumenty/${SALON_A}/0a1b2c.pdf`)).status).toBe(403);
    });
    test('sesja salonu A nie otworzy zdjęcia salonu B (403)', async () => {
        expect((await request(appFoto()).get(`/api/foto/plik/${SALON_B}/0a1b2c.jpg`).set('x-session-token', TOKEN_A)).status).toBe(403);
    });
    test('nazwa pliku poza wzorcem (próba wyjścia z katalogu) → 400, nie 404', async () => {
        expect((await request(appDok()).get(`/api/dokumenty/${SALON_A}/..%2F..%2Fserver.pdf`).set('x-session-token', TOKEN_A)).status).toBe(400);
        expect((await request(appDok()).get(`/api/dokumenty/${SALON_A}/plik.html`).set('x-session-token', TOKEN_A)).status).toBe(400);
        expect((await request(appFoto()).get(`/api/foto/plik/${SALON_A}/x.svg`).set('x-session-token', TOKEN_A)).status).toBe(400);
    });
    test('USTALENIE: token sesji jest przyjmowany także w adresie URL (?session_token=) — trafia do historii przeglądarki i logów proxy', async () => {
        const res = await request(appDok()).get(`/api/dokumenty/${SALON_A}/0a1b2c.pdf?session_token=${TOKEN_A}`);
        expect(res.status).toBe(404);   // autoryzacja przeszła (plik po prostu nie istnieje) — token z URL zadziałał
    });
});

describe('LOGOWANIE I PIN-Y (routes/auth.js, routes/users.js)', () => {
    const appAuth = (db) => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/auth')(db)); return a; };
    const appUsers = (db) => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/users')(db)); return a; };

    test('hasło salonu: bcrypt — poprawne wpuszcza, błędne odrzuca', async () => {
        const hash = await bcrypt.hash('Prawidlowe#1', 4);
        const wiersz = { login: 'salon-a', haslo: hash, rola: 'salon', id_bazy: SALON_A, status: 'aktywny', nazwa_salonu: 'A', email: 'a@x.pl', data_grace_until: null };
        const dbA = dbWg([{ re: /SELECT login, haslo, rola, id_bazy, status/, rows: [wiersz] }]);
        let res = await request(appAuth(dbA)).post('/api/login').send({ login: 'salon-a', haslo: 'Prawidlowe#1' });
        expect(res.body.status).toBe('success');
        expect(res.body.session_token).toBeTruthy();
        res = await request(appAuth(dbA)).post('/api/login').send({ login: 'salon-a', haslo: 'zle' });
        expect(res.body.status).toBe('error');
    });

    test('USTALENIE (luka): klucz główny MEGA_ADMIN_SECRET otwiera KAŻDY salon bez jego hasła i bez wpisu w logach', async () => {
        const poprzedni = process.env.MEGA_ADMIN_SECRET;
        process.env.MEGA_ADMIN_SECRET = 'klucz-glowny-audyt';
        try {
            const hash = await bcrypt.hash('HasloSalonu', 4);
            const wiersz = { login: 'salon-b', haslo: hash, rola: 'salon', id_bazy: SALON_B, status: 'aktywny', nazwa_salonu: 'B', email: 'b@x.pl', data_grace_until: null };
            const db = dbWg([{ re: /SELECT login, haslo, rola, id_bazy, status/, rows: [wiersz] }]);
            const res = await request(appAuth(db)).post('/api/login').send({ login: 'salon-b', haslo: 'klucz-glowny-audyt' });
            expect(res.body.status).toBe('success');
            expect(res.body.role).toBe('admin');
            expect(res.body.tenant_id).toBe(SALON_B);
            expect(db.query.mock.calls.some(c => /INSERT INTO Logi/.test(String(c[0])))).toBe(false);   // bez śladu w Logi
        } finally { if (poprzedni === undefined) delete process.env.MEGA_ADMIN_SECRET; else process.env.MEGA_ADMIN_SECRET = poprzedni; }
    });

    test('USTALENIE (luka): PIN pracownika przechowywany jawnie — serwer porównuje tekst z bazy z tekstem z żądania', async () => {
        const tokenSalonu = createSession(SALON_A, 'salon-a');
        const db = mockDb({ rows: [{ imie_login: 'Ola', haslo_pin: '1111', rola: 'Recepcja' }] }, { rows: [] });
        const res = await request(appUsers(db)).post('/api/users').set('x-session-token', tokenSalonu).send({ action: 'verify_pin', tenant_id: SALON_A, imie: 'Ola', pin: '1111' });
        expect(res.body.status).toBe('success');
        expect(res.body.rola).toBe('Recepcja');
        expect(db.query.mock.calls[0][0]).toMatch(/SELECT imie_login, haslo_pin, rola FROM/);   // PIN czytany wprost z kolumny, bez bcrypt
    });

    test('zabezpieczenie: lista kont (get_admin_users) wymaga sesji PIN managera — sesja samego salonu dostaje odmowę', async () => {
        const tokenSalonu = createSession(SALON_A, 'salon-a');
        const db = mockDb({ rows: [] });   // SELECT rola dla loginu sesji → brak wiersza → brak uprawnień
        const res = await request(appUsers(db)).post('/api/users').set('x-session-token', tokenSalonu).send({ action: 'get_admin_users', tenant_id: SALON_A });
        expect(res.body.code).toBe('UPRAWNIENIA');
    });
});

describe('UPRAWNIENIA NA SERWERZE — akcje kasujące nie sprawdzają roli (routes/sprzedaz.js)', () => {
    test('USTALENIE (luka): delete_sale wykona się dla KAŻDEJ ważnej sesji salonu — rola z PIN-u nie jest znana serwerowi', async () => {
        const app = express(); app.use(express.json());
        const db = dbWg([{ re: /SELECT klient, zabieg, kwota, id_zadatku, czy_rozliczone, szczegoly FROM Sprzedaz/, rows: [{ klient: 'K', zabieg: 'Z', kwota: 100, id_zadatku: null, czy_rozliczone: 0, szczegoly: null }] }]);
        app.use('/api', require('../routes/sprzedaz')(db));
        const res = await request(app).post('/api/sprzedaz').send({ action: 'delete_sale', tenant_id: SALON_A, id: 'sprz-1', pracownik: 'Praktykantka' });
        expect(res.body.status).toBe('success');
        const update = db.query.mock.calls.find(c => /UPDATE Sprzedaz SET status = 'USUNIĘTY'/.test(String(c[0])));
        expect(update).toBeTruthy();
        expect(update[1]).toEqual([SALON_A, 'sprz-1']);   // izolacja po tenant_id jest; brak jakiejkolwiek kontroli roli
    });
});

describe('ŚLAD AUDYTOWY — tożsamość w Logi pochodzi z treści żądania (routes/logi.js makeZapiszLog)', () => {
    test('USTALENIE: pole „pracownik” w logu można podać dowolne — zapis tk_add z pracownik="Ktoś inny"', async () => {
        const app = express(); app.use(express.json());
        const db = mockDb({ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }, { rows: { insertId: 1 } });
        app.use('/api', require('../routes/tickety')(db, { powiadomienia: { wyslij: jest.fn().mockResolvedValue({}), tresc: () => ({ temat: 't' }), konfiguracja: () => ({}) }, sessions: { validateTenantAccess: () => ({ valid: true }) }, log: cichy }));
        await request(app).post('/api/tickety').send({ action: 'tk_add', tenant_id: SALON_A, tytul: 'Próba audytu', opis: 'Opis do testu śladu.', pracownik: 'Ktoś inny' });
        const logi = db.query.mock.calls.find(c => /INSERT INTO Logi/.test(String(c[0])));
        expect(logi).toBeTruthy();
        expect(logi[1][2]).toBe('Ktoś inny');
    });
});

describe('PANEL ADMINA — hasło domyślne w kodzie (routes/admin.js)', () => {
    test('USTALENIE (luka): bez ADMIN_TOKEN w środowisku panel admina przyjmuje hasło wpisane w kodzie', async () => {
        const poprzedni = process.env.ADMIN_TOKEN;
        delete process.env.ADMIN_TOKEN;
        jest.resetModules();
        try {
            const app = express(); app.use(express.json());
            const db = mockDb({ rows: [] }, { rows: {} });
            app.use('/api', require('../routes/admin')(db));
            const res = await request(app).post('/api/admin/login').send({ haslo: 'boczki-admin-2026' });
            expect(res.body.status).toBe('success');
            expect(res.body.token).toBeTruthy();
        } finally { if (poprzedni !== undefined) process.env.ADMIN_TOKEN = poprzedni; }
    });
});
