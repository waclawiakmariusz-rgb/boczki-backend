// tests/analiza-rok.test.js
// Analiza → Rok (30.11.2026, prośba właściciela): obrót roku wg form płatności z udziałem procentowym (liczony jak w Miesiącu,
// inwariant MIX) oraz ranking miesięcy od najlepszego do najsłabszego po zysku („grywalizacja między miesiącami”).
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const { mockDb } = require('./helpers/mockDb');
const analitykaFactory = require('../routes/analityka');

const buildApp = (db) => { const app = express(); app.use(express.json()); app.use('/api', analitykaFactory(db)); return app; };

describe('Zestawienie roczne — formy płatności z całego roku', () => {
    test('sumuje Sprzedaż (bez mix/portfel/ręcznych), splity z Platnosci (bez portfela) i zadatki (bez mix), klasyfikuje jak Miesiąc', async () => {
        const db = mockDb(
            { rows: [{ m: '08', total: '12000' }, { m: '10', total: '20667' }] },           // Sprzedaż po miesiącach
            { rows: [{ m: '09', total: '500' }] },                                            // Zadatki po miesiącach
            { rows: [{ m: '08', total: '7030' }, { m: '10', total: '6740' }] },              // Koszty po miesiącach
            { rows: [{ platnosc: 'Gotówka', total: '9318' }, { platnosc: 'Karta', total: '27030' }, { platnosc: 'Blik', total: '4369' }, { platnosc: 'Mix', total: '1600' }, { platnosc: 'Portfel', total: '450' }, { platnosc: 'Ręczne', total: '99' }, { platnosc: 'Przelew', total: '4450' }, { platnosc: 'Terminal', total: '100' }] },
            { rows: [{ metoda_platnosci: 'Gotówka', total: '600' }, { metoda_platnosci: 'Karta', total: '1000' }, { metoda_platnosci: 'Portfel', total: '77' }] },   // Platnosci (splity mix)
            { rows: [{ metoda: 'Blik', total: '250' }, { metoda: 'Mix', total: '300' }, { metoda: 'MediRaty', total: '1200' }, { metoda: 'TubaPay', total: '800' }, { metoda: 'ręczne', total: '5' }] },   // Zadatki wg metody
        );
        const res = await request(buildApp(db)).post('/api/analityka').send({ action: 'an_get_yearly_summary', tenant_id: 'demo-test', year: 2026 });
        expect(res.body.status).toBe('success');
        const d = res.body.data;
        expect(d.months['08']).toEqual({ rev: 12000, cost: 7030, profit: 4970 });
        expect(d.months['09']).toEqual({ rev: 500, cost: 0, profit: 500 });
        expect(d.payments).toEqual({ Gotówka: 9918, Karta: 28130, Blik: 4619, Przelew: 4450, MediRaty: 1200, TubaPay: 800, Inne: 0 });
        expect(d.paymentsTotal).toBe(9918 + 28130 + 4619 + 4450 + 1200 + 800);
        // zapytania o formy płatności dotyczą całego roku i tego salonu
        const sqlRok = db.query.mock.calls.slice(3).map((c) => c[0]);
        expect(sqlRok[0]).toMatch(/FROM Sprzedaz WHERE tenant_id = \? AND YEAR\(data_sprzedazy\) = \?.*GROUP BY platnosc/);
        expect(sqlRok[1]).toMatch(/FROM Platnosci WHERE tenant_id = \? AND YEAR\(data_platnosci\) = \?.*GROUP BY metoda_platnosci/);
        expect(sqlRok[2]).toMatch(/FROM Zadatki WHERE tenant_id = \? AND YEAR\(data_wplaty\) = \? AND typ = 'WPŁATA'.*GROUP BY metoda/);
        expect(db.query.mock.calls[3][1]).toEqual(['demo-test', '2026']);
    });

    test('rok bez danych: zera we wszystkich formach, zestawienie nadal wraca', async () => {
        const db = mockDb({ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }, { rows: [] });
        const res = await request(buildApp(db)).post('/api/analityka').send({ action: 'an_get_yearly_summary', tenant_id: 'demo-test', year: 2025 });
        expect(res.body.status).toBe('success');
        expect(res.body.data.paymentsTotal).toBe(0);
        expect(res.body.data.payments.Karta).toBe(0);
        expect(res.body.data.totalProfit).toBe(0);
    });
});

describe('Panel — udziały procentowe i ranking miesięcy (funkcje z index.html)', () => {
    const INDEX = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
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
    const FORMY = (INDEX.match(/const AN_ROK_FORMY = \[[\s\S]*?\n\s*\];/) || [''])[0];
    if (!FORMY) throw new Error('brak AN_ROK_FORMY w index.html');
    const kod = FORMY + '\n' + wytnijFunkcje(INDEX, 'function an_procentyPlatnosci(payments) {') + '\n' + wytnijFunkcje(INDEX, 'function an_rankingMiesiecy(months, year, teraz) {');
    const f = new Function(kod + '; return { an_procentyPlatnosci, an_rankingMiesiecy };')();

    test('procenty: podstawa = suma form, Przelew i Inne razem, zaokrąglenie do całych', () => {
        const w = f.an_procentyPlatnosci({ Gotówka: 9918, Karta: 28130, Blik: 4619, Przelew: 4450, MediRaty: 1200, TubaPay: 800, Inne: 83 });
        expect(w.total).toBe(49200);
        expect(w.lista.map((x) => [x.id, x.kwota, x.pct])).toEqual([
            ['cash', 9918, 20], ['card', 28130, 57], ['blik', 4619, 9], ['medi', 1200, 2], ['tubapay', 800, 2], ['transfer', 4533, 9],
        ]);
    });

    test('procenty: brak danych → 0% i suma 0, bez dzielenia przez zero', () => {
        const w = f.an_procentyPlatnosci({});
        expect(w.total).toBe(0);
        expect(w.lista.every((x) => x.pct === 0 && x.kwota === 0)).toBe(true);
    });

    test('ranking: od najlepszego do najsłabszego po zysku, puste miesiące pominięte, „do lidera” policzone, bieżący miesiąc „w toku”', () => {
        const months = {
            '01': { rev: 0, cost: 0, profit: 0 }, '07': { rev: 1700, cost: 0, profit: 1700 }, '08': { rev: 12000, cost: 7030, profit: 4970 },
            '09': { rev: 12850, cost: 7800, profit: 5050 }, '10': { rev: 20667, cost: 6740, profit: 13927 }, '11': { rev: 3000, cost: 4000, profit: -1000 },
        };
        const r = f.an_rankingMiesiecy(months, 2026, new Date(2026, 10, 30));
        expect(r.map((x) => [x.pozycja, x.nazwa, x.profit, x.doLidera, x.wToku])).toEqual([
            [1, 'Październik', 13927, 0, false], [2, 'Wrzesień', 5050, 8877, false], [3, 'Sierpień', 4970, 8957, false], [4, 'Lipiec', 1700, 12227, false], [5, 'Listopad', -1000, 14927, true],
        ]);
    });

    test('ranking: remis w zysku rozstrzyga większy przychód; inny rok → nic nie jest „w toku”', () => {
        const months = { '03': { rev: 5000, cost: 1000, profit: 4000 }, '05': { rev: 9000, cost: 5000, profit: 4000 } };
        const r = f.an_rankingMiesiecy(months, 2025, new Date(2026, 4, 15));
        expect(r.map((x) => x.nazwa)).toEqual(['Maj', 'Marzec']);
        expect(r.every((x) => !x.wToku)).toBe(true);
    });

    test('ranking: brak miesięcy z danymi → pusta lista', () => {
        expect(f.an_rankingMiesiecy({ '01': { rev: 0, cost: 0, profit: 0 } }, 2026)).toEqual([]);
        expect(f.an_rankingMiesiecy(null, 2026)).toEqual([]);
    });
});
