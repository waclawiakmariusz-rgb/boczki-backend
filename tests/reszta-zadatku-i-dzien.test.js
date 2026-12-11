// tests/reszta-zadatku-i-dzien.test.js
// Po rozmowie właściciela z Ambasadą 11.12.2026 (voucher 1700 zł, endermologia 170 zł z Portfela):
//  1. Podsumowanie Dnia pomija zadatki z metodą „System” (reszta po częściowym użyciu, scalenie) — tak jak Miesiąc, Rok i Pracownik.
//     Wcześniej reszta 1530 zł pokazywała się jako „+ Wpłata Zadatku (System)” i „Nieprzypisane” w utargu według osób.
//  2. Reszta po częściowym użyciu dziedziczy znacznik bonu i obsługę z oryginału — voucher zostaje voucherem po pierwszym zabiegu.
const request = require('supertest');
const express = require('express');

const T = 'salon-test-001';
function atrapaBazy(odpowiedzi) {
    const zap = [];
    const wykonaj = (sql, params) => { zap.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] }); for (const [re, w] of odpowiedzi) if (re.test(sql)) return typeof w === 'function' ? w(sql, params) : w; return []; };
    const query = (sql, p, cb) => { const c = typeof p === 'function' ? p : cb; const params = typeof p === 'function' ? [] : p; let w; try { w = wykonaj(sql, params); } catch (e) { return c && c(e); } if (c) c(null, w); };
    const conn = { query, beginTransaction: (cb) => cb(null), commit: (cb) => cb(null), rollback: (cb) => cb(null), release: () => {} };
    return { query, getConnection: (cb) => cb(null, conn), zap };
}
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));

describe('2. reszta zadatku dziedziczy bon i obsługę', () => {
    const db = atrapaBazy([
        [/SELECT typ_zabiegu, waznosc_dni FROM Uslugi/, [{ typ_zabiegu: 'ciało', waznosc_dni: 90 }]],
        [/SELECT id, klient, kwota, cel, pracownicy, bon FROM Zadatki WHERE tenant_id = \? AND typ = 'WPŁATA'/, [{ id: 'DEP-V', klient: 'Anna Nowak', kwota: '1700.00', cel: 'endermologia 10 zabiegów', pracownicy: 'Ola', bon: 1 }]],
    ]);
    const app = (() => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/sprzedaz')(db)); return a; })();

    test('sprzedaż 170 zł z Portfela voucherem 1700: oryginał WYKORZYSTANY, reszta 1530 jako System z bon = 1 i tą samą obsługą', async () => {
        const { body } = await request(app).post('/api/sprzedaz').send({
            action: 'add_multi_sale', tenant_id: T, sprzedawca: ['Iza'], pracownik: 'Anna', klient: 'Anna Nowak', id_klienta: '1006',
            pozycje: [{ typ: 'Zabieg', kategoria: 'endermologia', wariant: 'pojedynczy zabieg', kwota: '170', platnosc: 'Portfel', depositId: 'DEP-V' }],
        });
        await czekaj(50);
        expect(body.status).toBe('success');
        const upd = db.zap.find((z) => /UPDATE Zadatki SET status = 'WYKORZYSTANY'/.test(z.sql));
        expect(upd.params).toEqual([T, 'DEP-V']);
        const reszta = db.zap.find((z) => /INSERT INTO Zadatki/.test(z.sql) && /'System'/.test(z.sql));
        expect(reszta).toBeDefined();
        expect(reszta.sql).toMatch(/cel, status, pracownicy, bon\) VALUES \(\?, \?, \?, NOW\(\), \?, 'WPŁATA', \?, 'System', \?, 'AKTYWNY', \?, \?\)/);
        expect(reszta.params.slice(1)).toEqual([T, '1006', 'Anna Nowak', 1530, 'Reszta z: endermologia 10 zabiegów', 'Ola', 1]);
        expect(String(reszta.params[0])).toMatch(/^DEP-REST-/);
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql) && /UŻYCIE ZADATKU/.test(z.params.join(' ')));
        expect(log.params.join(' ')).toMatch(/Wykorzystano częściowo: 170\.00 zł \(Zostało: 1530\.00 zł\)/);
        const spr = db.zap.find((z) => /INSERT INTO Sprzedaz/.test(z.sql));
        expect(spr.params).toContain('Portfel');
        expect(spr.params).toContain('DEP-V');                                   // sprzedaż pamięta, którym zadatkiem ją opłacono
    });
});

describe('1. Podsumowanie Dnia pomija zadatki „System”', () => {
    const db = atrapaBazy([
        [/FROM Zadatki WHERE tenant_id = \? AND DATE\(data_wplaty\) = \?/, [
            { id: 'DEP-REST-1', data_wplaty: '2026-12-11 12:19:51', klient: 'Anna Nowak', metoda: 'System', kwota: '1530.00', pracownicy: null, status: 'AKTYWNY' },
            { id: 'DEP-MERGE-1', data_wplaty: '2026-12-11 13:00:00', klient: 'Ewa Kot', metoda: 'system', kwota: '400.00', pracownicy: null, status: 'AKTYWNY' },
            { id: 'DEP-2', data_wplaty: '2026-12-11 10:00:00', klient: 'Ewa Kot', metoda: 'Gotówka', kwota: '300.00', pracownicy: 'Ola', status: 'AKTYWNY' },
        ]],
        [/FROM Sprzedaz WHERE tenant_id = \? AND DATE\(data_sprzedazy\) = \?/, [
            { id: '202612111119518-1', data_sprzedazy: '2026-12-11 12:19:51', klient: 'Anna Nowak', zabieg: 'endermologia', sprzedawca: 'Iza', kwota: '170.00', platnosc: 'Portfel', szczegoly: '', kategoria_produktu: null, status: 'AKTYWNY' },
            { id: '202612111400000-1', data_sprzedazy: '2026-12-11 14:00:00', klient: 'Ewa Kot', zabieg: 'Masaż', sprzedawca: 'Ola', kwota: '250.00', platnosc: 'Karta', szczegoly: '', kategoria_produktu: null, status: 'AKTYWNY' },
        ]],
    ]);
    const app = (() => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/analityka')(db)); return a; })();

    test('reszta i scalenie (System) znikają z listy dnia; zwykła wpłata i sprzedaż kartą zostają; Portfel nadal pomijany', async () => {
        const { body } = await request(app).post('/api/analityka').send({ action: 'an_get_daily_summary', tenant_id: T, date: '2026-12-11' });
        expect(Array.isArray(body)).toBe(true);
        const opisy = body.map((r) => [r.typ_rekordu, r.klient, String(r.platnosc), Number(r.kwota)]);
        expect(opisy).toEqual(expect.arrayContaining([['zadatek', 'Ewa Kot', 'Gotówka', 300], ['sprzedaz', 'Ewa Kot', 'Karta', 250]]));
        expect(body.some((r) => String(r.platnosc).toLowerCase() === 'system')).toBe(false);
        expect(body.some((r) => Number(r.kwota) === 1530 || Number(r.kwota) === 400)).toBe(false);
        expect(body.some((r) => String(r.platnosc).toLowerCase().includes('portfel'))).toBe(false);
        expect(body).toHaveLength(2);
    });
});
