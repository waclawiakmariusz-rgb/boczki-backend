// tests/voucher-profil.test.js
// Voucher w profilu klienta (11.12.2026, właściciel: „w profilu klienta dodać opcję Voucher, zostaw tego checkboxa w zadatki,
// zwyczajnie zrób mechanizm, który działa tak samo, ale jest opisany w menu jako Voucher”).
// Ten sam formularz i ten sam zapis co wpłata zadatku (wiersz w Zadatki z bon = 1); różni się tytułem, podpisami, schowanym
// checkboxem (znacznik ustawiony z góry) oraz opisem w Dzienniku i komunikatem.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');

const KORZEN = path.join(__dirname, '..');
const T = 'salon-test-001';

function atrapaBazy(odpowiedzi) {
    const zap = [];
    const wykonaj = (sql, params) => { zap.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] }); for (const [re, w] of odpowiedzi) if (re.test(sql)) return typeof w === 'function' ? w(sql, params) : w; return []; };
    const query = (sql, p, cb) => { const c = typeof p === 'function' ? p : cb; const params = typeof p === 'function' ? [] : p; let w; try { w = wykonaj(sql, params); } catch (e) { return c && c(e); } if (c) c(null, w); };
    const conn = { query, beginTransaction: (cb) => cb(null), commit: (cb) => cb(null), rollback: (cb) => cb(null), release: () => {} };
    return { query, getConnection: (cb) => cb(null, conn), zap };
}
const db = atrapaBazy([]);
const app = (() => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/klienci')(db)); return a; })();
const wplata = (dodatkowe) => request(app).post('/api/klienci').send({ action: 'manage_deposit', tenant_id: T, typ: 'WPŁATA', klient: 'Anna Kowalska', id_klienta: '234', kwota: '300', cel: 'dowolny zabieg', metoda: 'Gotówka', sprzedawcy: ['Ola'], pracownik: 'Ola', ...dodatkowe });
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));

describe('manage_deposit — voucher to ten sam zapis co zadatek', () => {
    test('voucher: wiersz w Zadatki z bon = 1, Dziennik z dopiskiem „Voucher (bon podarunkowy)”, komunikat o voucherze', async () => {
        db.zap.length = 0;
        const { body } = await wplata({ bon: true, voucher: true });
        await czekaj(20);   // Dziennik zapisuje się po odpowiedzi
        expect(body).toEqual({ status: 'success', message: 'Voucher zapisany pomyślnie!' });
        const ins = db.zap.find((z) => /INSERT INTO Zadatki/.test(z.sql));
        expect(ins.sql).toMatch(/'WPŁATA'/);
        expect(ins.params.slice(1)).toEqual([T, '234', 'Anna Kowalska', 300, 'Gotówka', 'dowolny zabieg', 'Ola', 1, null]);   // ostatnie: sprzedal (ticket #40) — bez pola = NULL
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.params.join(' ')).toMatch(/WPŁATA ZADATKU/);
        expect(log.params.join(' ')).toMatch(/Klient: Anna Kowalska \| Kwota: 300 zł \| Metoda: Gotówka \| Obsługa: Ola \| Voucher \(bon podarunkowy\)/);
    });

    test('zwykła wpłata bez zmian: komunikat o zadatku, bez dopisku, bon według checkboxa', async () => {
        db.zap.length = 0;
        const { body } = await wplata({ bon: false });
        await czekaj(20);
        expect(body).toEqual({ status: 'success', message: 'Zadatek przyjęty pomyślnie!' });
        const ins = db.zap.find((z) => /INSERT INTO Zadatki/.test(z.sql));
        expect(ins.params[ins.params.length - 2]).toBe(0);   // bon; ostatni parametr to sprzedal (ticket #40)
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.params.join(' ')).not.toMatch(/Voucher/);
    });
});

describe('panel: opcja Voucher w profilu, formularz w trybie voucher, checkbox zostaje w zadatkach', () => {
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');

    test('menu profilu ma kafel „Voucher”, a przy portfelu są przyciski „🎁 Voucher” obok „+ Wpłać zadatek”', () => {
        expect(INDEX).toContain('<div onclick="otworzWplateZadatku(\'voucher\')" id="profil-kafel-voucher"');
        expect(INDEX).toContain('<strong style="display:block; font-size:15px; color:#1f2430;">Voucher</strong><span style="color:#8b90a1; font-size:13px;">Bon podarunkowy do portfela</span>');
        expect((INDEX.match(/onclick="otworzWplateZadatku\('voucher'\)"/g) || []).length).toBe(3);   // kafel + dwa przyciski przy portfelu
        expect((INDEX.match(/onclick="otworzWplateZadatku\(\)"/g) || []).length).toBe(3);           // zwykła wpłata zostaje w tych samych trzech miejscach
    });

    test('ten sam formularz: tytuł, podpis celu, schowany checkbox i informacja o voucherze zależą od trybu', () => {
        expect(INDEX).toContain('<h3 style="margin-top:0;" id="dep_tytul">💸 Wpłata Zadatku</h3>');
        expect(INDEX).toContain('<label id="dep_cel_label">Cel (np. Endermologia - nazwa pakietu, data):</label>');
        expect(INDEX).toContain('<div id="dep_voucher_info" style="display:none;');
        expect(INDEX).toContain('<label id="dep_bon_wrap" style="display:flex;');
        expect(INDEX).toContain('<input type="checkbox" id="dep_bon"');                       // checkbox w zadatkach zostaje
        expect(INDEX).toContain("function otworzWplateZadatku(tryb) {");
        expect(INDEX).toContain("trybWplaty = tryb === 'voucher' ? 'voucher' : 'zadatek';");
        expect(INDEX).toContain("if (depBon) depBon.checked = voucher;");
        expect(INDEX).toContain("tytul.textContent = voucher ? '🎁 Voucher' : '💸 Wpłata Zadatku';");
        expect(INDEX).toContain("bonWrap.style.display = voucher ? 'none' : 'flex';");
        expect(INDEX).toContain("vInfo.style.display = voucher ? 'block' : 'none';");
    });

    test('wysyłka: w trybie voucher bon = true niezależnie od checkboxa, a serwer dostaje znacznik voucher', () => {
        expect(INDEX).toContain("bon: trybWplaty === 'voucher' ? true : (document.getElementById('dep_bon') ? document.getElementById('dep_bon').checked : false),");
        expect(INDEX).toContain("voucher: trybWplaty === 'voucher',");
    });
});
