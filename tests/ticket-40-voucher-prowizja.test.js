// tests/ticket-40-voucher-prowizja.test.js — ticket #40 (Boczki, 15.12.2026): „sprzedaż bonu 1000 zł… po połowie na obecne osoby
// pracujące i 3% dla Ani za sprzedaż”. Właściciel: przy voucherze osoba z recepcji, która go sprzedała, dostaje 3% — tylko Boczki.
// Rozwiązanie: procent per salon w Ustawieniach zadatków (0 = wyłączone), pole „Sprzedał(a) voucher” przy wpłacie i w edycji,
// kolumna Zadatki.sprzedal, prowizja w wierszu voucherów w Analizie (Dzień, Miesiąc). Obsługa (podział utargu) bez zmian.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const { mockDb } = require('./helpers/mockDb');

const KORZEN = path.join(__dirname, '..');
const T = 'salon-test-001';
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));

function atrapaBazy(odpowiedzi) {
    const zap = [];
    const wykonaj = (sql, params) => { zap.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] }); for (const [re, w] of odpowiedzi) if (re.test(sql)) return typeof w === 'function' ? w(sql, params) : w; return []; };
    const query = (sql, p, cb) => { const c = typeof p === 'function' ? p : cb; const params = typeof p === 'function' ? [] : p; let w; try { w = wykonaj(sql, params); } catch (e) { return c && c(e); } if (c) c(null, w); };
    const conn = { query, beginTransaction: (cb) => cb(null), commit: (cb) => cb(null), rollback: (cb) => cb(null), release: () => {} };
    return { query, getConnection: (cb) => cb(null, conn), zap };
}

describe('Ustawienia zadatków: procent prowizji za sprzedaż vouchera', () => {
    const INIT = [{ rows: [] }, { rows: [] }];   // 2× CREATE TABLE (Ustawienia_Zadatki, Progi_Zadatki); ALTER pomijany przez mockDb
    const app = (db) => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/ustawienia_zadatki')(db)); return a; };

    test('GET zwraca voucher_prowizja_procent z bazy; brak kolumny/wartości → 0', async () => {
        const db = mockDb(...INIT, { rows: [{ tenant_id: T, tryb: 'PROCENT', procent: '50.00', zaokraglenie: 0, powyzej_max: 'PROCENT', fallback_procent: '50.00', voucher_prowizja_procent: '3.00' }] }, { rows: [] });
        const r = await request(app(db)).get('/api/ustawienia/zadatki?tenant_id=' + T);
        expect(r.body.status).toBe('success');
        expect(r.body.config.voucher_prowizja_procent).toBe(3);
        const db2 = mockDb(...INIT, { rows: [{ tenant_id: T, tryb: 'PROCENT', procent: '50.00', zaokraglenie: 0, powyzej_max: 'PROCENT', fallback_procent: '50.00' }] }, { rows: [] });
        const r2 = await request(app(db2)).get('/api/ustawienia/zadatki?tenant_id=' + T);
        expect(r2.body.config.voucher_prowizja_procent).toBe(0);
    });

    test('POST zapisuje procent (0–100, obcięty), pominięty = 0', async () => {
        const db = mockDb(...INIT, { rows: { affectedRows: 1 } }, { rows: { affectedRows: 1 } });
        const a = app(db);
        const r = await request(a).post('/api/ustawienia/zadatki').send({ tenant_id: T, tryb: 'PROCENT', procent: 50, voucher_prowizja_procent: 3 });
        expect(r.body.status).toBe('success');
        const insy = () => db.query.mock.calls.filter((c) => /INSERT INTO Ustawienia_Zadatki \(tenant_id, tryb/.test(c[0]));   // ALTER też trafia do mock.calls
        const ins = insy()[0];
        expect(ins[0]).toMatch(/voucher_prowizja_procent\)\s+VALUES \(\?, \?, \?, \?, \?, \?, \?\)/);
        expect(ins[0]).toMatch(/voucher_prowizja_procent=VALUES\(voucher_prowizja_procent\)/);
        expect(ins[1]).toEqual([T, 'PROCENT', 50, 0, 'PROCENT', 0, 3]);
        await request(a).post('/api/ustawienia/zadatki').send({ tenant_id: T, tryb: 'PROCENT', procent: 50, voucher_prowizja_procent: 150 });
        expect(insy()[1][1][6]).toBe(100);
    });

    test('migracja kolumny przy starcie modułu — ALTER z IF NOT EXISTS', () => {
        const src = fs.readFileSync(path.join(KORZEN, 'routes', 'ustawienia_zadatki.js'), 'utf8');
        expect(src).toContain('ALTER TABLE Ustawienia_Zadatki ADD COLUMN IF NOT EXISTS voucher_prowizja_procent DECIMAL(5,2) NOT NULL DEFAULT 0');
    });
});

describe('manage_deposit: kto sprzedał voucher (Zadatki.sprzedal)', () => {
    const db = atrapaBazy([[/SELECT typ_zabiegu, waznosc_dni FROM Uslugi/, []]]);
    const app = (() => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/klienci')(db)); return a; })();
    const post = (body) => request(app).post('/api/klienci').send({ tenant_id: T, action: 'manage_deposit', pracownik: 'Ania', ...body });

    test('WPŁATA vouchera z polem sprzedal → kolumna w INSERT i Dziennik; bez pola → NULL', async () => {
        db.zap.length = 0;
        const r = await post({ typ: 'WPŁATA', klient: 'Monika Testowa', id_klienta: '777', kwota: '1000', metoda: 'Karta', cel: 'dowolny zabieg', sprzedawcy: ['DominikaD', 'Julia'], bon: true, voucher: true, sprzedal: ' Ania ' });
        await czekaj(30);
        expect(r.body.status).toBe('success');
        const ins = db.zap.find((z) => /INSERT INTO Zadatki/.test(z.sql));
        expect(ins.sql).toMatch(/pracownicy, bon, sprzedal\) VALUES \(\?, \?, \?, NOW\(\), \?, 'WPŁATA', \?, \?, \?, 'AKTYWNY', \?, \?, \?\)/);
        expect(ins.params.slice(1)).toEqual([T, '777', 'Monika Testowa', 1000, 'Karta', 'dowolny zabieg', 'DominikaD, Julia', 1, 'Ania']);   // obsługa po połowie, sprzedała Ania
        db.zap.length = 0;
        await post({ typ: 'WPŁATA', klient: 'Ewa Kot', id_klienta: '778', kwota: '300', metoda: 'Gotówka', cel: 'zaliczka', sprzedawcy: ['Julia'] });
        await czekaj(30);
        const ins2 = db.zap.find((z) => /INSERT INTO Zadatki/.test(z.sql));
        expect(ins2.params.slice(-2)).toEqual([0, null]);
    });

    test('EDIT_FULL: nowy_sprzedal pominięty = bez zmian, pusty = wyczyść, podany = nowa osoba', async () => {
        db.zap.length = 0;
        await post({ typ: 'EDIT_FULL', id_zadatku: 'DEP-1', nowa_kwota: '1000', nowa_metoda: 'Karta', nowy_cel: 'x', nowi_pracownicy: 'Julia' });
        await czekaj(20);
        let upd = db.zap.find((z) => /UPDATE Zadatki SET kwota/.test(z.sql));
        expect(upd.sql).toMatch(/sprzedal = CASE WHEN \? = 1 THEN \? ELSE sprzedal END/);
        expect(upd.params.slice(6, 8)).toEqual([0, null]);
        db.zap.length = 0;
        await post({ typ: 'EDIT_FULL', id_zadatku: 'DEP-1', nowa_kwota: '1000', nowy_sprzedal: 'Gosia' });
        await czekaj(20);
        upd = db.zap.find((z) => /UPDATE Zadatki SET kwota/.test(z.sql));
        expect(upd.params.slice(6, 8)).toEqual([1, 'Gosia']);
        db.zap.length = 0;
        await post({ typ: 'EDIT_FULL', id_zadatku: 'DEP-1', nowa_kwota: '1000', nowy_sprzedal: '' });
        await czekaj(20);
        upd = db.zap.find((z) => /UPDATE Zadatki SET kwota/.test(z.sql));
        expect(upd.params.slice(6, 8)).toEqual([1, null]);
    });

    test('portfel klientki zwraca sprzedal (SELECT w obu wariantach)', () => {
        const src = fs.readFileSync(path.join(KORZEN, 'routes', 'klienci.js'), 'utf8');
        expect((src.match(/pracownicy, bon, sprzedal FROM Zadatki WHERE tenant_id = \?/g) || []).length).toBe(2);
        expect(src).toContain("sprzedal: r.sprzedal || null");
        expect(src).toContain('ALTER TABLE Zadatki ADD COLUMN IF NOT EXISTS sprzedal VARCHAR(100) NULL');
    });
});

describe('Analiza: prowizja za sprzedaż vouchera w wierszu voucherów', () => {
    let procent = 3;   // router analityki powstaje raz na moduł — jedna atrapa na plik, procent sterowany zmienną
    const db = atrapaBazy([
        [/GROUP BY COALESCE\(sprzedal, ''\)/, [{ osoba: 'Ania', n: 1, suma: '1000.00' }, { osoba: '', n: 1, suma: '200.00' }]],   // przed ogólnym wzorcem „bon = 1”
        [/FROM Zadatki WHERE tenant_id = \? AND typ = 'WPŁATA' AND bon = 1 AND data_wplaty BETWEEN/, [{ n: 2, suma: '1200.00' }]],
        [/FIND_IN_SET\(z\.id COLLATE utf8mb4_unicode_ci, REPLACE\(s\.id_zadatku/, [{ n: 0, suma: '0' }]],
        [/SELECT voucher_prowizja_procent AS p FROM Ustawienia_Zadatki/, () => [{ p: String(procent) }]],
    ]);
    const app = (() => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/analityka')(db)); return a; })();

    test('procent > 0: osoby z liczbą, sumą i prowizją (zaokrąglenie do grosza), bez wskazanej osoby jako pusty napis', async () => {
        db.zap.length = 0;
        const { body } = await request(app).post('/api/analityka').send({ action: 'an_get_vouchery', tenant_id: T, od: '2026-12-15', do: '2026-12-15' });
        expect(body.status).toBe('success');
        expect(body.sprzedane).toEqual({ n: 2, suma: 1200 });
        expect(body.prowizje).toEqual({ procent: 3, osoby: [{ osoba: 'Ania', n: 1, suma: 1000, prowizja: 30 }, { osoba: '', n: 1, suma: 200, prowizja: 6 }] });
        const q = db.zap.find((z) => /GROUP BY COALESCE\(sprzedal, ''\)/.test(z.sql));
        expect(q.params).toEqual([T, '2026-12-15 00:00:00', '2026-12-15 23:59:59']);
        expect(q.sql).toMatch(/bon = 1/);
        expect(q.sql).toMatch(/NOT LIKE '%system%'/);
        expect(q.sql).toMatch(/NOT IN \('USUNIĘTY', 'SCALONY'\)/);
    });

    test('Pracownik (get_stats): osoba, która tylko sprzedała vouchery, dostaje wpis z prowizją poza rankingiem; stats.vouchery dla miesiąca', async () => {
        db.zap.length = 0;
        const { body } = await request(app).post('/api/analityka').send({ action: 'an_get_stats', tenant_id: T, month: '2026-12' });
        expect(body.status).toBe('success');
        expect(body.data.vouchery.prowizje.procent).toBe(3);
        const ania = body.data.employeeDetails.Ania;
        expect(ania).toEqual(expect.objectContaining({ name: 'Ania', total: 0, tylkoVouchery: true, vouchery: { n: 1, suma: 1000, prowizja: 30, procent: 3 } }));
        expect(ania.virtualReceipts).toBeUndefined();
        expect(body.data.rankingPracownikow.some((e) => e.name === 'Ania')).toBe(false);   // bez utargu = poza rankingiem i wykresem
        const q = db.zap.find((z) => /GROUP BY COALESCE\(sprzedal, ''\)/.test(z.sql));
        expect(q.params).toEqual([T, '2026-12-01 00:00:00', '2026-12-31 23:59:59']);
    });

    test('procent 0 (inne salony): odpowiedź bez pola prowizje, jak dotąd', async () => {
        procent = 0;
        db.zap.length = 0;
        const { body } = await request(app).post('/api/analityka').send({ action: 'an_get_vouchery', tenant_id: T, od: '2026-12-15', do: '2026-12-15' });
        expect(body.prowizje).toBeUndefined();
        expect(db.zap.some((z) => /GROUP BY COALESCE\(sprzedal/.test(z.sql))).toBe(false);
        procent = 3;
    });
});

describe('panel: pole „Sprzedał(a)”, ustawienie, wiersz w Analizie', () => {
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');
    const wytnij = (naglowek) => { const s = INDEX.indexOf(naglowek); if (s < 0) throw new Error('brak ' + naglowek); let i = INDEX.indexOf('{', s), g = 0; for (; i < INDEX.length; i++) { if (INDEX[i] === '{') g++; else if (INDEX[i] === '}') { g--; if (g === 0) return INDEX.slice(s, i + 1); } } throw new Error('koniec ' + naglowek); };

    test('wpięcia: ustawienie, formularz wpłaty, edycja, profil, wysyłka tylko gdy pole widoczne', () => {
        expect(INDEX).toContain('id="uz-voucher-prowizja"');
        expect(INDEX).toContain("voucher_prowizja_procent: parseFloat((document.getElementById('uz-voucher-prowizja') || {}).value) || 0");
        expect(INDEX).toContain('id="dep_sprzedal_wrap"');
        expect(INDEX).toContain('dep_ustawSprzedal(voucher);');
        expect(INDEX).toContain("sprzedal: (trybWplaty === 'voucher' && document.getElementById('dep_sprzedal_wrap') && document.getElementById('dep_sprzedal_wrap').style.display !== 'none') ? (document.getElementById('dep_sprzedal').value || '') : undefined");
        expect(INDEX).toContain('id="de_sprzedal_wrap"');
        expect(INDEX).toContain('de_ustawSprzedal(h);');
        expect(INDEX).toContain("nowy_sprzedal: (document.getElementById('de_sprzedal_wrap') && document.getElementById('de_sprzedal_wrap').style.display !== 'none') ? document.getElementById('de_sprzedal').value : undefined");
        expect(INDEX).toContain('🎁 sprzedał(a): ${escHtml(h.sprzedal)}');
        // Pracownik: osoby „tylko vouchery” na liście z dopiskiem, kafel prowizji
        expect(INDEX).toContain("opt.innerText = n + ' (vouchery)';");
        expect(INDEX).toContain('id="an_emp-vouchery-card"');
        expect(INDEX).toContain("document.getElementById('an_emp-vouchery').innerText = an_formatPLN(v.prowizja);");
        const blok = INDEX.slice(INDEX.indexOf('let uzVoucherProwizjaCache = null;'), INDEX.indexOf('function otworzWplateZadatku(tryb) {'));
        expect(() => new Function(blok)).not.toThrow();
    });

    test('lista osób do wyboru: obsługa zadatku + zalogowana osoba; domyślnie zalogowana, w edycji opcja „nie wskazano”', () => {
        const kod = wytnij('function uz_listaOsobDoVouchera(biezaca) {') + ';' + wytnij('function wypelnijSprzedalSelect(select, wybrana, zPustym) {') + '; return wypelnijSprzedalSelect;';
        const f = new Function('salesDictCache', 'currentUser', 'localStorage', 'escHtml', kod)({ pracownicy: ['DominikaD', 'Julia', 'Ola'] }, 'Ania', { getItem: () => '' }, (x) => String(x));
        const sel = { innerHTML: '', value: '' };
        f(sel, '', false);
        expect(sel.innerHTML).toContain('<option value="Ania">Ania</option>');
        expect(sel.innerHTML).not.toContain('nie wskazano');
        expect(sel.value).toBe('Ania');
        const sel2 = { innerHTML: '', value: '' };
        f(sel2, 'Gosia', true);
        expect(sel2.innerHTML).toContain('— nie wskazano —');
        expect(sel2.innerHTML).toContain('<option value="Gosia">Gosia</option>');
        expect(sel2.value).toBe('Gosia');
    });

    test('an_voucheryHtml: chip z prowizją na osobę; bez pola prowizje jak dotąd', () => {
        const f = new Function('an_formatPLN', 'escHtml', wytnij('function an_voucheryHtml(v, okres) {') + '; return an_voucheryHtml;')((n) => Number(n).toFixed(2).replace('.', ',') + ' zł', (x) => String(x));
        const h = f({ sprzedane: { n: 2, suma: 1200 }, wykorzystane: { n: 0, suma: 0 }, prowizje: { procent: 3, osoby: [{ osoba: 'Ania', n: 1, suma: 1000, prowizja: 30 }, { osoba: '', n: 1, suma: 200, prowizja: 6 }] } }, 'tego dnia');
        expect(h).toContain('prowizja 3% za sprzedaż: <b>Ania</b> <b>30,00 zł</b> (1 voucher za 1000,00 zł)');
        expect(h).toContain('<b>bez wskazanej osoby</b> <b>6,00 zł</b>');
        const h2 = f({ sprzedane: { n: 2, suma: 1200 }, wykorzystane: { n: 0, suma: 0 } }, 'tego dnia');
        expect(h2).not.toContain('prowizja');
        expect(h2).toContain('sprzedano <b>2</b> vouchery');
    });
});
