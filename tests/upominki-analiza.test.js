// tests/upominki-analiza.test.js
// Analiza → Akcje upominkowe (7.12.2026, właściciel): „zrób analizę, ale nic nie dodawaj w obecnym widoku upominków, który widzi
// recepcja; moduł w Analizie, dostępny dla managera, admina, megaadmina”. Serwer: up_analiza (rola z Użytkownicy); panel: osobny
// widok an_view-akcje-upominkowe w Analizie, menu + zakładka, strażnik RBAC w pokaz(); czysta funkcja an_upHtml.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const { mockDb } = require('./helpers/mockDb');
const upominkiFactory = require('../routes/upominki');

const buildApp = (db) => { const app = express(); app.use(express.json()); app.use('/api', upominkiFactory(db)); return app; };
const AKCJE = [
    { id: 2, nazwa: 'Świąteczne ciasteczko 2026', ikona: '🍪', status: 'aktywna', utworzono: '2026-11-27 10:00:00', od: '27.11.2026', do_kiedy: null, dni: 11 },
    { id: 1, nazwa: 'Dzień Kobiet 2026', ikona: '🌹', status: 'zakonczona', utworzono: '2026-03-01 09:00:00', od: '01.03.2026', do_kiedy: '12.03.2026', dni: 12 },
];
const WRECZENIA = [
    { id: 'w1', akcja_id: 1, id_klienta: '1005', kto: 'Ola', poza_lista: 0, dzien: '05.03', okno_minelo: 1, zakupow: 1, przychod: '150.00' },
    { id: 'w2', akcja_id: 1, id_klienta: '1013', kto: 'Anna', poza_lista: 0, dzien: '08.03', okno_minelo: 1, zakupow: 0, przychod: '0' },
    { id: 'w3', akcja_id: 2, id_klienta: '1009', kto: 'Ola', poza_lista: 0, dzien: '29.11', okno_minelo: 0, zakupow: 1, przychod: '250.00' },
    { id: 'w4', akcja_id: 2, id_klienta: '1001', kto: 'Anna', poza_lista: 0, dzien: '01.12', okno_minelo: 0, zakupow: 0, przychod: '0' },
    { id: 'w5', akcja_id: 2, id_klienta: '1016', kto: 'Marta', poza_lista: 1, dzien: '02.12', okno_minelo: 0, zakupow: 0, przychod: '0' },
];

describe('up_analiza — Analiza → Akcje upominkowe', () => {
    test('manager: przebieg trwającej akcji, powroty w 30 dni, porównanie z osobami bez upominku, tabela wszystkich akcji', async () => {
        const db = mockDb(
            { rows: [{ rola: 'manager' }] },
            { rows: AKCJE },
            { rows: WRECZENIA },
            { rows: [{ id_klienta: '1009' }, { id_klienta: '1001' }, { id_klienta: '1002' }, { id_klienta: '1003' }] },   // lista „kto powinien dostać”
            { rows: [{ n: 1 }] },                                                                                            // bez upominku, a kupiły od startu
        );
        const res = await request(buildApp(db)).get('/api/upominki?action=up_analiza&tenant_id=demo-test&user_log=Ola');
        expect(res.body.status).toBe('success');
        expect(res.body.okno_dni).toBe(30);
        expect(res.body.aktywna_id).toBe(2);
        const [akt, stara] = res.body.akcje;
        expect(akt).toMatchObject({ nazwa: 'Świąteczne ciasteczko 2026', status: 'aktywna', wreczono: 3, z_listy: 2, poza_lista: 1, uprawnionych: 4, dni: 11, od: '27.11.2026', do_kiedy: null });
        expect(akt.wg_osoby).toEqual({ Ola: 1, Anna: 1, Marta: 1 });
        expect(akt.dziennie).toEqual([{ dzien: '29.11', ile: 1 }, { dzien: '01.12', ile: 1 }, { dzien: '02.12', ile: 1 }]);
        expect(akt.powroty).toEqual({ obdarowanych: 3, wrocilo: 1, okno_trwa: 2, przychod: 250 });
        expect(akt.porownanie).toEqual({ bez_upominku: 2, z_zakupem_od_startu: 1 });
        expect(stara).toMatchObject({ status: 'zakonczona', wreczono: 2, z_listy: 2, poza_lista: 0, uprawnionych: null, porownanie: null, do_kiedy: '12.03.2026' });
        expect(stara.powroty).toEqual({ obdarowanych: 2, wrocilo: 1, okno_trwa: 0, przychod: 150 });
        // zapytania: rola → akcje → wręczenia z oknem 30 dni → lista (aktywny pakiet + aktywna karta) → zakupy osób bez upominku od startu akcji
        const sql = db.query.mock.calls.map((c) => c[0]);
        expect(sql[0]).toMatch(/SELECT rola FROM Użytkownicy/);
        expect(sql[1]).toMatch(/FROM Akcje_Upominki WHERE tenant_id = \? ORDER BY utworzono DESC/);
        expect(sql[2]).toMatch(/DATE_ADD\(w\.kiedy, INTERVAL \? DAY\)/);
        expect(sql[2]).toMatch(/COALESCE\(s\.status, ''\) != 'USUNIĘTY'/);
        expect(db.query.mock.calls[2][1]).toEqual([30, 30, 30, 'demo-test']);
        expect(sql[3]).toMatch(/SELECT DISTINCT id_klienta FROM Sprzedaz WHERE tenant_id = \? AND .*data_waznosci >= CURDATE\(\).* AND id_klienta IN \(SELECT id_klienta FROM Klienci WHERE tenant_id = \? AND \(status = 'AKTYWNY' OR status IS NULL\)\)/);
        expect(db.query.mock.calls[3][1]).toEqual(['demo-test', 'demo-test']);
        expect(sql[4]).toMatch(/COUNT\(DISTINCT id_klienta\) AS n FROM Sprzedaz WHERE tenant_id = \? AND id_klienta IN \(\?\) AND data_sprzedazy > \?/);
        expect(db.query.mock.calls[4][1]).toEqual(['demo-test', ['1002', '1003'], '2026-11-27 10:00:00']);
    });

    test('wszyscy z listy obdarowani: nie pyta o zakupy osób bez upominku', async () => {
        const db = mockDb({ rows: [{ rola: 'admin' }] }, { rows: [AKCJE[0]] }, { rows: WRECZENIA.filter((w) => w.akcja_id === 2) }, { rows: [{ id_klienta: '1009' }, { id_klienta: '1001' }] });
        const res = await request(buildApp(db)).get('/api/upominki?action=up_analiza&tenant_id=demo-test&user_log=Ola');
        expect(res.body.status).toBe('success');
        expect(res.body.akcje[0].porownanie).toEqual({ bez_upominku: 0, z_zakupem_od_startu: 0 });
        expect(db.query.mock.calls).toHaveLength(4);
    });

    test('bez żadnej akcji: pusta lista, trzy zapytania', async () => {
        const db = mockDb({ rows: [{ rola: 'megaadmin' }] }, { rows: [] }, { rows: [] });
        const res = await request(buildApp(db)).get('/api/upominki?action=up_analiza&tenant_id=demo-test&user_log=Ola');
        expect(res.body).toEqual({ status: 'success', okno_dni: 30, akcje: [], aktywna_id: null });
        expect(db.query.mock.calls).toHaveLength(3);
    });

    test('recepcja i brak user_log: odmowa na serwerze, bez czytania danych akcji', async () => {
        const db = mockDb({ rows: [{ rola: 'recepcja' }] });
        const res = await request(buildApp(db)).get('/api/upominki?action=up_analiza&tenant_id=demo-test&user_log=Marta');
        expect(res.body).toEqual({ status: 'error', message: 'Analiza akcji upominkowych jest dostępna dla managera i administratora.' });
        expect(db.query.mock.calls).toHaveLength(1);
        const db2 = mockDb();
        const res2 = await request(buildApp(db2)).get('/api/upominki?action=up_analiza&tenant_id=demo-test');
        expect(res2.body.status).toBe('error');
        expect(db2.query.mock.calls).toHaveLength(0);
    });
});

describe('Panel, pomoc i wpięcie', () => {
    const KORZEN = path.join(__dirname, '..');
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');
    const SERVER = fs.readFileSync(path.join(KORZEN, 'server.js'), 'utf8');
    const POMOC = JSON.parse(fs.readFileSync(path.join(KORZEN, 'public', 'pomoc-tresci.json'), 'utf8'));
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

    test('menu Analiza → Zaawansowane ma „Akcje upominkowe” (SVG), pasek zakładek ma „Upominki”, widok jest na listach Analizy i w strażniku RBAC', () => {
        expect(INDEX).toContain(`onclick="pokaz('akcje_upominkowe', this)"`);
        expect(INDEX).toMatch(/<svg class="nav-icon"[^>]*>[\s\S]*?<\/svg>Akcje upominkowe<\/span>/);
        expect(INDEX).toContain(`<button class="an_tab" onclick="an_goTo('akcje_upominkowe')"   data-view="akcje_upominkowe">🎁 Upominki</button>`);
        expect(INDEX).toContain('<div id="an_view-akcje-upominkowe" style="display:none; padding-bottom:50px;">');
        expect(INDEX).toContain('body:has(#an_view-akcje-upominkowe[style*="display: block"]) #an_tabs,');
        expect((INDEX.match(/'an_view-yearly', 'an_view-akcje-upominkowe', /g) || []).length).toBe(3);
        expect((INDEX.match(/'treatment_analysis', 'bi', 'zadania', 'akcje_upominkowe',/g) || []).length).toBe(2);
        expect((INDEX.match(/if \(id === 'akcje_upominkowe'\) an_upZaladuj\(\);/g) || []).length).toBe(3);
        expect(INDEX).toContain('<span class="pk-slot" data-pomoc="analiza.upominki" data-pomoc-nazwa="Akcje upominkowe"></span>');
    });

    test('widok Upominki (recepcja) nie dostał niczego nowego: nagłówek akcji ma nadal tylko „Ukryj kwoty” i „Zakończ akcję”', () => {
        const start = INDEX.indexOf('<div id="upominki"');
        const sekcja = INDEX.slice(start, INDEX.indexOf('class="section"', start + 60));   // sama sekcja #upominki, do początku następnej
        expect(sekcja.length).toBeGreaterThan(2000);
        expect(sekcja).not.toMatch(/an-up-|an_upZaladuj|akcje_upominkowe/);
        const js = INDEX.slice(INDEX.indexOf('// ══ Upominki (6.12.2026)'), INDEX.indexOf('// ── Karta osoby:'));
        expect(js.length).toBeGreaterThan(2000);
        expect(js).not.toMatch(/an-up-|an_upZaladuj|akcje_upominkowe|up_analiza/);
        expect(INDEX).toContain('<div id="up-akcje-mgr" class="up-akcje-mgr"><button type="button" class="up-cofnij" id="up-btn-kwoty" onclick="upPrzelaczKwoty()">Ukryj kwoty</button><button type="button" class="bd-link" onclick="upZakonczAkcje()">Zakończ akcję</button></div>');
    });

    test('server.js: up_analiza w mapie GET z user_log; pomoc kontekstowa analiza.upominki tylko dla ról zarządzających', () => {
        expect(SERVER).toContain(`'up_analiza': '/api/upominki?action=up_analiza&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),`);
        const k = POMOC.konteksty['analiza.upominki'];
        expect(k).toBeTruthy();
        expect(k.availability.rola.sort()).toEqual(['admin', 'manager', 'megaadmin']);
        expect(k.article).toEqual({ label: 'Upominki dla klientek', href: '/pomoc/', anchor: 'upominki' });
    });

    test('an_upHtml: kafle trwającej akcji, kto wręczał, porównanie, dzień po dniu i tabela akcji; pusto bez akcji', () => {
        const kod = ['function an_upEsc(s)', 'function an_upKwota(n)', 'function an_upProcent(a, b)', 'function an_upDni(n)', 'function an_upHtml(d)'].map((n) => wytnijFunkcje(INDEX, n)).join('\n');
        const f = new Function(kod + '; return an_upHtml;')();
        const d = {
            okno_dni: 30, aktywna_id: 2,
            akcje: [
                { id: 2, nazwa: 'Świąteczne ciasteczko 2026', ikona: '🍪', status: 'aktywna', od: '27.11.2026', do_kiedy: null, dni: 11, wreczono: 3, z_listy: 2, poza_lista: 1, uprawnionych: 8,
                  wg_osoby: { Ola: 2, Anna: 1 }, dziennie: [{ dzien: '29.11', ile: 2 }, { dzien: '02.12', ile: 1 }], powroty: { obdarowanych: 3, wrocilo: 1, okno_trwa: 2, przychod: 250 }, porownanie: { bez_upominku: 6, z_zakupem_od_startu: 2 } },
                { id: 1, nazwa: 'Dzień Kobiet 2026', ikona: '🌹', status: 'zakonczona', od: '01.03.2026', do_kiedy: '12.03.2026', dni: 12, wreczono: 2, z_listy: 2, poza_lista: 0, uprawnionych: null, wg_osoby: { Ola: 2 }, dziennie: [], powroty: { obdarowanych: 2, wrocilo: 1, okno_trwa: 0, przychod: 150 }, porownanie: null },
            ],
        };
        const h = f(d);
        expect(h).toContain('trwa od 27.11.2026 · 11 dni');
        expect(h).toContain('<div class="an-up-k-wart">3</div><div class="an-up-k-sub">0,3 dziennie</div>');
        expect(h).toContain('<div class="an-up-k-wart">2 z 8</div><div class="an-up-pasek"><span style="width:25%"></span></div>');
        expect(h).toContain('Wróciło w 30 dni</div><div class="an-up-k-wart">1 z 3</div>');
        expect(h).toMatch(/250,00 zł przychodu po wręczeniu · u 2 okno trwa/);
        expect(h).toContain('<li><span>Ola</span><b>2</b></li><li><span>Anna</span><b>1</b></li>');
        expect(h).toContain('Obdarowane, które wróciły w 30 dni: <b>33%</b>. Osoby z listy bez upominku: <b>6</b>, z zakupem od startu akcji: <b>2</b> (33%).');
        expect(h).toContain('<span><b>2</b>29.11</span><span><b>1</b>02.12</span>');
        expect(h).toMatch(/<tr class="an-up-aktywna"><td>🍪 Świąteczne ciasteczko 2026<span class="an-up-trwa">trwa<\/span><\/td><td>27\.11\.2026 – dziś<\/td><td>11<\/td><td><b>3<\/b><\/td><td>2 \/ 1<\/td><td>1 z 3 <span class="an-up-mala">\(okno trwa: 2\)<\/span><\/td>/);
        expect(h).toMatch(/<tr><td>🌹 Dzień Kobiet 2026<\/td><td>01\.03\.2026 – 12\.03\.2026<\/td><td>12<\/td><td><b>2<\/b><\/td><td>2 \/ 0<\/td><td>1 z 2<\/td><td>150,00 zł<\/td><\/tr>/);
        expect(f({ okno_dni: 30, aktywna_id: null, akcje: [] })).toContain('Jeszcze żadnej akcji upominkowej');
        expect(f({ okno_dni: 30, aktywna_id: null, akcje: [d.akcje[1]] })).toContain('Nie trwa żadna akcja');
        expect(f({ okno_dni: 30, aktywna_id: 2, akcje: [{ ...d.akcje[0], nazwa: '<b>x</b>' }] })).toContain('&lt;b&gt;x&lt;/b&gt;');
    });
});
