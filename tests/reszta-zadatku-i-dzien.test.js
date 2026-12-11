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
        // osobna akcja dla Dnia: zabiegi opłacone z Portfela (z_vouchera liczone w SQL przez EXISTS po id_zadatku)
        [/FROM Sprzedaz s WHERE s\.tenant_id = \? AND DATE\(s\.data_sprzedazy\) = \?/, [
            { id: '202612111119518-1', data_sprzedazy: '2026-12-11 12:19:51', klient: 'Anna Nowak', zabieg: 'endermologia', sprzedawca: 'Iza', kwota: '170.00', szczegoly: 'pojedynczy zabieg', kategoria_produktu: null, id_zadatku: 'DEP-V', z_vouchera: 1 },
            { id: '202612111500000-1', data_sprzedazy: '2026-12-11 15:00:00', klient: 'Ewa Kot', zabieg: 'Masaż', sprzedawca: 'Ola', kwota: '100.00', szczegoly: '', kategoria_produktu: null, id_zadatku: 'DEP-Z', z_vouchera: 0 },
        ]],
    ]);
    const app = (() => { const a = express(); a.use(express.json()); a.use('/api', require('../routes/analityka')(db)); return a; })();

    test('3. an_get_portfel_dnia: zabiegi z Portfela z osobą wykonującą i znacznikiem, czy to voucher — osobno od listy dnia', async () => {
        db.zap.length = 0;
        const { body } = await request(app).post('/api/analityka').send({ action: 'an_get_portfel_dnia', tenant_id: T, date: '2026-12-11' });
        expect(body.status).toBe('success');
        expect(body.pozycje.map((p) => [p.godzina, p.klient, p.zabieg, p.sprzedawca, p.kwota, p.z_vouchera])).toEqual([
            ['12:19', 'Anna Nowak', 'endermologia', 'Iza', 170, true],
            ['15:00', 'Ewa Kot', 'Masaż', 'Ola', 100, false],
        ]);
        const q = db.zap.find((z) => /FROM Sprzedaz s WHERE/.test(z.sql));
        expect(q.sql).toMatch(/LOWER\(s\.platnosc\) LIKE '%portfel%'/);
        expect(q.sql).toMatch(/z\.bon = 1 AND FIND_IN_SET/);
        expect(q.params).toEqual([T, '2026-12-11']);
        const zly = (await request(app).post('/api/analityka').send({ action: 'an_get_portfel_dnia', tenant_id: T, date: 'dziś' })).body;
        expect(zly.status).toBe('error');
    });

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

describe('panel: zabiegi z Portfela widoczne w Dniu, ale poza sumą utargu', () => {
    const fs = require('fs');
    const path = require('path');
    const INDEX = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const SERVER = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

    test('serwer rejestruje akcję; Dzień pobiera ją obok listy; wiersze poza utargiem; osoba dostaje pozycję „z portfela” poza „razem”', () => {
        expect(SERVER).toContain("'get_portfel_dnia', 'an_get_portfel_dnia'];");
        expect(INDEX).toContain("fetch(API_URL, { method: \"POST\", body: JSON.stringify({ action: 'an_get_portfel_dnia', date: selectedDate }) })");
        expect(INDEX).toContain('function an_generujNowaTabele(lista, portfel) {');
        expect(INDEX).toContain("tr.className = 'portfel-row';");
        expect(INDEX).toContain('poza utargiem</span></td>');
        expect(INDEX).toContain("const zrodlo = p.z_vouchera ? 'z vouchera' : 'z zadatku';");
        expect(INDEX).toContain('an_utargWedlugOsob(lista, total, portfel);');
        expect(INDEX).toContain('function an_utargWedlugOsob(lista, utargDnia, portfel) {');
        expect(INDEX).toContain("osoby[imie][p.z_vouchera ? 'zVouchera' : 'zZadatku'] += czescP;");
        expect(INDEX).toContain('💼 z zadatku <span style="font-size:10px; color:#94a3b8;">poza utargiem</span>');
        expect(INDEX).toContain('🎁 z vouchera <span style="font-size:10px; color:#94a3b8;">poza utargiem</span>');
        expect(INDEX).not.toContain('z portfela / vouchera');
        // suma utargu i kafle liczone wyłącznie z listy dnia — portfel nigdy nie trafia do total
        expect(INDEX).toMatch(/if \(czyLiczyc\) \{\s*total \+= kwota;/);
        expect(INDEX).not.toMatch(/total \+= kwotaP/);
    });

    // 11.12.2026, właściciel: „z zadatku (czyli wcześniej z portfela) x zł, z vouchera y zł” — dwie osobne pozycje zamiast jednej
    test('karta osoby: „z zadatku” i „z vouchera” osobno, obie poza „razem” i poza procentem utargu (funkcja wycięta z index.html)', () => {
        const wytnij = (naglowek) => { const s = INDEX.indexOf(naglowek); if (s < 0) throw new Error('brak ' + naglowek); let i = INDEX.indexOf('{', s), g = 0; for (; i < INDEX.length; i++) { if (INDEX[i] === '{') g++; else if (INDEX[i] === '}') { g--; if (g === 0) return INDEX.slice(s, i + 1); } } throw new Error('koniec ' + naglowek); };
        const box = { innerHTML: '' };
        const dokument = { getElementById: (id) => (id === 'an_utarg-osoby' ? box : null) };
        const f = new Function('document', 'escHtml', wytnij('function an_utargWedlugOsob(lista, utargDnia, portfel) {') + '; return an_utargWedlugOsob;')(dokument, (x) => String(x));
        f([{ typ_rekordu: 'sprzedaz', baseId: 'P1', sprzedawca: 'Ola', kwota: '250', platnosc: 'Karta', zabieg: 'Masaż', kategoria_produktu: null }], 250,
          [{ kwota: '170', sprzedawca: 'Iza', z_vouchera: true }, { kwota: '100', sprzedawca: 'Ola', z_vouchera: false }, { kwota: '50', sprzedawca: 'Ola', z_vouchera: true }]);
        const karty = box.innerHTML.split('<strong style="font-size:15px; color:#0f172a;">').slice(1).map((k) => k.replace(/\s/g, ''));
        const ola = karty.find((k) => k.startsWith('Ola')), iza = karty.find((k) => k.startsWith('Iza'));
        expect(ola).toContain('razem</span><span>250,00zł');                        // 100 z zadatku i 50 z vouchera nie weszły do „razem”
        expect(ola).toContain('💼zzadatku<spanstyle="font-size:10px;color:#94a3b8;">pozautargiem</span></span><span>100,00zł');
        expect(ola).toContain('🎁zvouchera<spanstyle="font-size:10px;color:#94a3b8;">pozautargiem</span></span><span>50,00zł');
        expect(ola).toContain('100%utargu');
        expect(ola).toContain('1paragon');
        expect(iza).toContain('razem</span><span>0,00zł');
        expect(iza).toContain('🎁zvouchera<spanstyle="font-size:10px;color:#94a3b8;">pozautargiem</span></span><span>170,00zł');
        expect(iza).not.toContain('💼zzadatku');                                    // podpis „tylko zabiegi z zadatku lub vouchera” to nie pozycja
        expect(iza).toContain('0%utargu');
        expect(iza).toContain('tylkozabiegizzadatkulubvouchera');
        expect(box.innerHTML).not.toContain('Uwaga: suma osób');                   // suma osób = utarg dnia, bo portfel nie liczy się do „razem”
        expect(box.innerHTML).not.toContain('z portfela / vouchera');
    });
});
