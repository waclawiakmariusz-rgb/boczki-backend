// tests/magda-voucher-prowizja.test.js — ticket #40, dopisek do Panelu Magdy (routes/magda.js, public/magda.html; 15.12.2026).
// Właściciel: „czy Magda w Panel Magda będzie to widziała? (…) tylko nic jej tam nie zepsuj!”. Lista wpłat dostaje dodatkowo bon,
// sprzedal, prowizja i prowizja_procent — dotychczasowe pola, kolejność i rozliczanie bez zmian.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const { mockDb } = require('./helpers/mockDb');

const KORZEN = path.join(__dirname, '..');
process.env.MAGDA_HASLO = 'haslo-testowe-magdy';

function app(db) { const a = express(); a.use(express.json()); a.use('/api', require('../routes/magda')(db)); return a; }
async function token(a) { const r = await request(a).post('/api/magda/login').send({ haslo: 'haslo-testowe-magdy' }); return r.body.token; }
const WIERSZE = [
    { id: 'DEP-V', id_klienta: '1484', data_wplaty: '2026-12-15 16:27:39', klient: 'Klientka Testowa', typ: 'WPŁATA', kwota: '1000.00', metoda: 'Karta', cel: 'dowolny zabieg', status: 'AKTYWNY', pracownicy: 'DominikaD, Julia', czy_rozliczone: 0, bon: 1, sprzedal: 'Ania' },
    { id: 'DEP-Z', id_klienta: '1474', data_wplaty: '2026-12-15 15:57:12', klient: 'Klient Testowy', typ: 'WPŁATA', kwota: '136.00', metoda: 'Karta', cel: 'Oczyszczanie', status: 'AKTYWNY', pracownicy: 'DominikaD, Julia', czy_rozliczone: 1, bon: 0, sprzedal: null },
    { id: 'DEP-REST-1', id_klienta: '1484', data_wplaty: '2026-12-15 17:00:00', klient: 'Klientka Testowa', typ: 'WPŁATA', kwota: '830.00', metoda: 'System', cel: 'Reszta z: dowolny zabieg', status: 'AKTYWNY', pracownicy: 'DominikaD, Julia', czy_rozliczone: 0, bon: 1, sprzedal: null },
];

describe('GET /api/magda/zadatki — voucher z osobą i prowizją', () => {
    test('procent 3: voucher ze sprzedającą dostaje prowizję, zwykły zadatek i reszta „System” nie; stare pola bez zmian', async () => {
        const db = mockDb({ rows: [{ p: '3.00' }] }, { rows: WIERSZE });   // 2× ALTER przy starcie pomijane przez mockDb
        const a = app(db);
        const t = await token(a);
        const r = await request(a).get('/api/magda/zadatki?od=2026-12-15&do=2026-12-15').set('x-magda-token', t);
        expect(r.body.status).toBe('success');
        expect(r.body.prowizja_procent).toBe(3);
        expect(r.body.rows.map((w) => [w.id, w.bon, w.sprzedal, w.prowizja])).toEqual([['DEP-V', 1, 'Ania', 30], ['DEP-Z', 0, null, 0], ['DEP-REST-1', 1, null, 0]]);
        expect(r.body.rows[0]).toEqual(expect.objectContaining({ klient: 'Klientka Testowa', kwota: '1000.00', metoda: 'Karta', pracownicy: 'DominikaD, Julia', czy_rozliczone: 0 }));
        const sel = db.query.mock.calls.find((c) => /FROM Zadatki/.test(c[0]));
        expect(sel[0]).toMatch(/pracownicy, czy_rozliczone, bon, sprzedal/);
        expect(sel[1]).toEqual(['boczki-salon-glowny-001', '2026-12-15', '2026-12-15']);
    });

    test('procent 0 albo brak ustawień: prowizja 0, prowizja_procent 0, lista jak dotąd', async () => {
        const db = mockDb({ rows: [] }, { rows: WIERSZE });
        const a = app(db);
        const t = await token(a);
        const r = await request(a).get('/api/magda/zadatki?od=2026-12-15&do=2026-12-15').set('x-magda-token', t);
        expect(r.body.prowizja_procent).toBe(0);
        expect(r.body.rows.every((w) => w.prowizja === 0)).toBe(true);
        expect(r.body.rows).toHaveLength(3);
    });

    test('bez tokenu 401; brak zakresu dat → błąd', async () => {
        const a = app(mockDb({ rows: [] }, { rows: [] }));
        const r = await request(a).get('/api/magda/zadatki?od=2026-12-15&do=2026-12-15');
        expect(r.status).toBe(401);
        const t = await token(a);
        const r2 = await request(a).get('/api/magda/zadatki').set('x-magda-token', t);
        expect(r2.body.status).toBe('error');
    });
});

describe('magda.html — dopisek przy wpłacie, szczegóły, blok prowizji pod sprzedawcami', () => {
    const HTML = fs.readFileSync(path.join(KORZEN, 'public', 'magda.html'), 'utf8');
    const wytnij = (naglowek) => { const s = HTML.indexOf(naglowek); if (s < 0) throw new Error('brak ' + naglowek); let i = HTML.indexOf('{', s), g = 0; for (; i < HTML.length; i++) { if (HTML[i] === '{') g++; else if (HTML[i] === '}') { g--; if (g === 0) return HTML.slice(s, i + 1); } } throw new Error('koniec ' + naglowek); };
    const escH = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const fmtKwota = (v) => Number(v).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' zł';

    test('wpięcia: procent z odpowiedzi, dopisek w wierszu, szczegóły, blok pod kafelkami', () => {
        expect(HTML).toContain("prowizjaProcent = Number(d.prowizja_procent) || 0;");
        expect(HTML).toContain('<div id="sprzedawcyVouchery" style="display:none"></div>');
        expect(HTML).toContain('renderVoucherProwizje();');
        expect(HTML).toContain("mr('Prowizja za sprzedaż'");
    });

    test('wiersz wpłaty: voucher ze sprzedającą i prowizją; zwykła wpłata bez dopisku', () => {
        const f = new Function('escH', 'fmtKwota', 'prowizjaProcent', 'toggleIcon', wytnij('function rowHtmlZadatek(r) {') + '; return rowHtmlZadatek;')(escH, fmtKwota, 3, () => '○');
        const v = f({ id: 'DEP-V', data_wplaty: '2026-12-15 16:27:39', klient: 'Klientka Testowa', cel: 'dowolny zabieg', pracownicy: 'DominikaD, Julia', metoda: 'Karta', kwota: '1000.00', czy_rozliczone: 0, bon: 1, sprzedal: 'Ania', prowizja: 30 }).replace(/\s+/g, ' ');
        expect(v).toContain('🎁 voucher · sprzedał(a): Ania · prowizja 3%: 30,00 zł');
        expect(v).toContain('DominikaD, Julia');
        const z = f({ id: 'DEP-Z', data_wplaty: '2026-12-15', klient: 'Klient Testowy', cel: 'Oczyszczanie', pracownicy: 'Julia', metoda: 'Karta', kwota: '136.00', czy_rozliczone: 1, bon: 0, sprzedal: null, prowizja: 0 });
        expect(z).not.toContain('voucher');
    });

    test('blok prowizji: tylko rozliczone vouchery, per osoba; przy 0% i w zakładce Detal ukryty', () => {
        const kod = wytnij('function renderVoucherProwizje() {') + '; return renderVoucherProwizje;';
        const el = { style: { display: 'none' }, innerHTML: '' };
        const uruchom = (rows, procent, tab) => { const f = new Function('$', 'escH', 'fmtKwota', 'rowsZadatki', 'prowizjaProcent', 'activeTab', kod)(() => el, escH, fmtKwota, rows, procent, tab); f(); return el; };
        const rows = [
            { bon: 1, sprzedal: 'Ania', prowizja: 30, kwota: '1000.00', czy_rozliczone: 1 },
            { bon: 1, sprzedal: 'Ania', prowizja: 15, kwota: '500.00', czy_rozliczone: 0 },      // nierozliczony — pominięty
            { bon: 1, sprzedal: 'Gosia', prowizja: 6, kwota: '200.00', czy_rozliczone: 1 },
            { bon: 0, sprzedal: null, prowizja: 0, kwota: '136.00', czy_rozliczone: 1 },
        ];
        uruchom(rows, 3, 'zadatki');
        expect(el.style.display).toBe('block');
        const t = el.innerHTML.replace(/\s+/g, ' ');
        expect(t).toContain('Prowizje za sprzedaż voucherów (3%)');
        expect(t).toContain('Ania <span style="color:var(--gray-600)">· 1 voucher za 1000,00 zł</span></span><strong>30,00 zł</strong>');
        expect(t).toContain('Gosia <span style="color:var(--gray-600)">· 1 voucher za 200,00 zł</span></span><strong>6,00 zł</strong>');
        uruchom(rows, 0, 'zadatki');
        expect(el.style.display).toBe('none');
        uruchom(rows, 3, 'kosmetyki');
        expect(el.style.display).toBe('none');
    });
});
