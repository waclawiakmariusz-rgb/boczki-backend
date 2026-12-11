// tests/vouchery-podsumowanie.test.js
// Vouchery w Podsumowaniu Dnia i w Miesiącu (11.12.2026, właściciel: „chcę mieć podpis w podsumowaniu, ile kasy wydali kupując
// voucher, ile wykorzystano z vouchera”). Voucher = wpłata zadatku ze znacznikiem bonu; wykorzystanie = sprzedaż opłacona
// z Portfela/Zadatku, w której choć jeden użyty zadatek jest bonem (id_zadatku to lista po przecinku).
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const analitykaFactory = require('../routes/analityka');

const KORZEN = path.join(__dirname, '..');
const T = 'salon-test-001';

function atrapaBazy(odpowiedzi) {
    const zap = [];
    const wykonaj = (sql, params) => { zap.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] }); for (const [re, w] of odpowiedzi) if (re.test(sql)) return typeof w === 'function' ? w(sql, params) : w; return []; };
    const query = (sql, p, cb) => { const c = typeof p === 'function' ? p : cb; const params = typeof p === 'function' ? [] : p; let w; try { w = wykonaj(sql, params); } catch (e) { return c && c(e); } if (c) c(null, w); };
    return { query, zap };
}
// routes/analityka.js tworzy router raz na moduł — jedna atrapa na cały plik
const db = atrapaBazy([
    [/FROM Zadatki WHERE tenant_id = \? AND typ = 'WPŁATA' AND bon = 1 AND data_wplaty BETWEEN/, [{ n: 2, suma: '600.00' }]],
    [/FIND_IN_SET\(z\.id COLLATE utf8mb4_unicode_ci, REPLACE\(s\.id_zadatku/, [{ n: 1, suma: '300.00' }]],
]);
const app = (() => { const a = express(); a.use(express.json()); a.use('/api', analitykaFactory(db)); return a; })();

describe('an_get_vouchery — sprzedane i wykorzystane w zakresie dat', () => {
    test('jeden dzień: dwa zapytania z pełnym zakresem doby; tylko wpłaty z bonem; wykorzystanie po id_zadatku z listy', async () => {
        db.zap.length = 0;
        const { body } = await request(app).post('/api/analityka').send({ action: 'an_get_vouchery', tenant_id: T, od: '2026-12-11', do: '2026-12-11' });
        expect(body).toEqual({ status: 'success', od: '2026-12-11', do: '2026-12-11', sprzedane: { n: 2, suma: 600 }, wykorzystane: { n: 1, suma: 300 } });
        const q1 = db.zap.find((z) => /bon = 1 AND data_wplaty BETWEEN/.test(z.sql));
        expect(q1.params).toEqual([T, '2026-12-11 00:00:00', '2026-12-11 23:59:59']);
        expect(q1.sql).toMatch(/COALESCE\(status, ''\) NOT IN \('USUNIĘTY', 'SCALONY'\)/);
        expect(q1.sql).toMatch(/LOWER\(COALESCE\(metoda, ''\)\) NOT LIKE '%system%'/);   // reszta po częściowym użyciu to nie sprzedaż vouchera
        const q2 = db.zap.find((z) => /FIND_IN_SET/.test(z.sql));
        expect(q2.params).toEqual([T, '2026-12-11 00:00:00', '2026-12-11 23:59:59']);
        expect(q2.sql).toMatch(/LOWER\(s\.platnosc\) LIKE '%portfel%' OR LOWER\(s\.platnosc\) LIKE '%zadatek%'/);
        expect(q2.sql).toMatch(/z\.bon = 1/);
        expect(q2.sql).toMatch(/COALESCE\(s\.id_zadatku, ''\) != ''/);
    });

    test('zakres kilku dni i brak dat', async () => {
        const r1 = (await request(app).post('/api/analityka').send({ action: 'an_get_vouchery', tenant_id: T, od: '2026-12-01', do: '2026-12-31' })).body;
        expect(r1.od).toBe('2026-12-01'); expect(r1.do).toBe('2026-12-31');
        const r2 = (await request(app).post('/api/analityka').send({ action: 'an_get_vouchery', tenant_id: T })).body;
        expect(r2.status).toBe('error');
    });

    test('Miesiąc: raport dostaje report.vouchery policzone dla całego miesiąca', async () => {
        db.zap.length = 0;
        const { body } = await request(app).post('/api/analityka').send({ action: 'an_get_monthly_details', tenant_id: T, month: '2026-02' });
        expect(body.status).toBe('success');
        expect(body.data.vouchery).toEqual({ sprzedane: { n: 2, suma: 600 }, wykorzystane: { n: 1, suma: 300 } });
        const q1 = db.zap.find((z) => /bon = 1 AND data_wplaty BETWEEN/.test(z.sql));
        expect(q1.params).toEqual([T, '2026-02-01 00:00:00', '2026-02-28 23:59:59']);
    });
});

describe('wpięcie: serwer i panel', () => {
    const SERVER = fs.readFileSync(path.join(KORZEN, 'server.js'), 'utf8');
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');

    test('akcja zarejestrowana w dyspozytorze POST; Dzień i Miesiąc rysują wiersz o voucherach', () => {
        expect(SERVER).toContain("'get_full_audit', 'an_get_full_audit', 'get_vouchery', 'an_get_vouchery', 'get_portfel_dnia', 'an_get_portfel_dnia'];");
        expect(INDEX).toContain('<div id="an_sum-vouchery" class="an-vouchery-wiersz"></div>');
        expect(INDEX).toContain("action: 'an_get_vouchery', od: data, do: data");
        expect(INDEX).toContain('an_zaladujVoucheryDnia(selectedDate);');
        expect(INDEX).toContain('<div id="an_rep-vouchery"></div>');
        expect(INDEX).toContain("vEl.innerHTML = data.vouchery ? an_voucheryHtml(data.vouchery, 'w tym miesiącu') : '';");
    });

    test('tekst wiersza: liczby i kwoty, odmiana, stan pusty (funkcja wycięta z index.html)', () => {
        const wytnij = (naglowek) => { const s = INDEX.indexOf(naglowek); if (s < 0) throw new Error('brak ' + naglowek); let i = INDEX.indexOf('{', s), g = 0; for (; i < INDEX.length; i++) { if (INDEX[i] === '{') g++; else if (INDEX[i] === '}') { g--; if (g === 0) return INDEX.slice(s, i + 1); } } throw new Error('koniec ' + naglowek); };
        const f = new Function('an_formatPLN', wytnij('function an_voucheryHtml(v, okres) {') + '; return an_voucheryHtml;')((n) => Number(n).toFixed(2).replace('.', ',') + ' zł');
        const h = f({ sprzedane: { n: 2, suma: 600 }, wykorzystane: { n: 1, suma: 300 } }, 'tego dnia');
        expect(h).toContain('Vouchery tego dnia');
        expect(h).toContain('sprzedano <b>2</b> vouchery za <b>600,00 zł</b>');
        expect(h).toContain('wykorzystano z voucherów <b>300,00 zł</b> (1 płatność)');
        expect(f({ sprzedane: { n: 5, suma: 1500 }, wykorzystane: { n: 0, suma: 0 } }, 'w tym miesiącu')).toContain('sprzedano <b>5</b> voucherów');
        expect(f({ sprzedane: { n: 0, suma: 0 }, wykorzystane: { n: 0, suma: 0 } }, 'tego dnia')).toContain('nie sprzedano ani nie wykorzystano żadnego');
    });
});
