// tests/archiwum-obrotu.test.js
// Archiwalny obrót (11.12.2026, właściciel: „chcę mieć możliwość wpisywania archiwalnego obrotu dziennego i miesięcznego dla salonów,
// które dopiero wdrażają Estelio”). Analiza → chip „Dodaj archiwalne”: miesiąc → suma całego miesiąca ALBO kwoty na dni (wtedy suma
// liczy się z dni). Bez form płatności, bez zabiegów i kosmetyków. Kwoty doliczają się do obrotu w Miesiącu i Roku.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const express = require('express');
const ARCH = require('../routes/archiwum-obrotu');
const analitykaFactory = require('../routes/analityka');

const KORZEN = path.join(__dirname, '..');
const T = 'salon-test-001';

// atrapa bazy: odpowiedzi dobierane po SQL (regex), reszta []; pamięta zapytania i transakcje
function atrapaBazy(odpowiedzi) {
    const zap = []; let commity = 0, rollbacki = 0;
    const wykonaj = (sql, params) => {
        zap.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] });
        for (const [re, w] of odpowiedzi) if (re.test(sql)) return typeof w === 'function' ? w(sql, params) : w;
        return [];
    };
    const query = (sql, p, cb) => { const c = typeof p === 'function' ? p : cb; const params = typeof p === 'function' ? [] : p; let w; try { w = wykonaj(sql, params); } catch (e) { return c && c(e); } if (c) c(null, w); };
    const conn = { query, beginTransaction: (cb) => cb(null), commit: (cb) => { commity++; cb(null); }, rollback: (cb) => { rollbacki++; cb(null); }, release: () => {} };
    return { query, getConnection: (cb) => cb(null, conn), zap, stan: () => ({ commity, rollbacki }) };
}
const baza = (dodatkowe = [], rola = 'manager') => atrapaBazy([[/SELECT rola FROM Użytkownicy/, [{ rola }]], ...dodatkowe]);
const app = (db) => { const a = express(); a.use(express.json()); a.use('/api', ARCH(db)); return a; };
const post = (db, body) => request(app(db)).post('/api/archiwum').send({ tenant_id: T, user_log: 'Ola', ...body });
const get = (db, qs) => request(app(db)).get('/api/archiwum?action=arch_lista&tenant_id=' + T + '&user_log=Ola' + (qs || ''));

describe('arch_zapisz — zapis miesiąca', () => {
    test('suma całego miesiąca: jeden wiersz dzien = 0, poprzedni wpis miesiąca skasowany, zdanie w Dzienniku', async () => {
        const db = baza();
        const { body } = await post(db, { action: 'arch_zapisz', miesiac: '2026-05', suma: '12300', dni: {} });
        expect(body).toMatchObject({ status: 'success', miesiac: '2026-05', tryb: 'miesiac', suma: 12300, liczba_dni: 0 });
        const bez = (s) => String(s).replace(/\s/g, '');   // toLocaleString('pl-PL') wstawia twardą spację jako separator tysięcy
        expect(bez(body.message)).toBe(bez('Zapisano 12 300,00 zł za maj 2026 (suma miesiąca).'));
        expect(db.stan()).toEqual({ commity: 1, rollbacki: 0 });
        const del = db.zap.find((z) => /DELETE FROM Analiza_Archiwum/.test(z.sql));
        expect(del.params).toEqual([T, '2026-05']);
        const ins = db.zap.filter((z) => /INSERT INTO Analiza_Archiwum/.test(z.sql));
        expect(ins).toHaveLength(1);
        expect(ins[0].sql).toMatch(/VALUES \(\?, \?, 0, \?, \?\)/);
        expect(ins[0].params).toEqual([T, '2026-05', 12300, 'Ola']);
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.sql).toContain("'ANALIZA: ARCHIWALNY OBRÓT'");   // nazwa akcji jest w treści zapytania, nie w parametrach
        expect(bez(log.params.join(' '))).toMatch(/UżytkownikOlawpisałarchiwalnyobrótzamaj2026:12300,00złjakosumęcałegomiesiąca\./);
    });

    test('dni mają pierwszeństwo: wpisana suma znika, kwota liczy się z dni; dni spoza miesiąca i zera pominięte', async () => {
        const db = baza();
        const { body } = await post(db, { action: 'arch_zapisz', miesiac: '2026-06', suma: '99999', dni: { 1: '450', 2: '620,50', 5: 1380, 12: '0', 31: '777', 40: '5' } });
        expect(body).toMatchObject({ status: 'success', tryb: 'dni', suma: 2450.5, liczba_dni: 3 });   // czerwiec ma 30 dni → 31 odpada, 12 = 0 odpada
        const ins = db.zap.filter((z) => /INSERT INTO Analiza_Archiwum/.test(z.sql));
        expect(ins.map((z) => [z.params[2], z.params[3]])).toEqual([[1, 450], [2, 620.5], [5, 1380]]);
        expect(ins.every((z) => /VALUES \(\?, \?, \?, \?, \?\)/.test(z.sql))).toBe(true);
        const log = db.zap.find((z) => /INSERT INTO Logi/.test(z.sql));
        expect(log.params.join(' ').replace(/\s/g, '')).toMatch(/zaczerwiec2026:2450,50złrozpisanena3dni\./);
        expect(body.message.replace(/\s/g, '')).toBe('Zapisano2450,50złzaczerwiec2026(z3dni).');
    });

    test('puste dni i pusta suma = usunięcie wpisu miesiąca (sam DELETE, bez INSERT)', async () => {
        const db = baza();
        const { body } = await post(db, { action: 'arch_zapisz', miesiac: '2026-05', suma: '', dni: {} });
        expect(body).toMatchObject({ status: 'success', tryb: 'brak', suma: 0 });
        expect(body.message).toBe('Usunięto archiwalny obrót za maj 2026.');
        expect(db.zap.some((z) => /INSERT INTO Analiza_Archiwum/.test(z.sql))).toBe(false);
        expect(db.zap.some((z) => /DELETE FROM Analiza_Archiwum/.test(z.sql))).toBe(true);
    });

    test('walidacje: zły miesiąc, miesiąc z przyszłości, recepcja', async () => {
        expect((await post(baza(), { action: 'arch_zapisz', miesiac: '2026-13', suma: 1 })).body.message).toMatch(/RRRR-MM/);
        expect((await post(baza(), { action: 'arch_zapisz', miesiac: '2099-01', suma: 1 })).body.message).toMatch(/do bieżącego włącznie/);
        const r = (await post(baza([], 'recepcja'), { action: 'arch_zapisz', miesiac: '2026-05', suma: 1 })).body;
        expect(r.status).toBe('error');
        expect(r.message).toMatch(/manager lub administrator/);
    });
});

describe('arch_lista — wpisane miesiące', () => {
    test('miesiąc z sumą i miesiąc z dni, posortowane od najnowszego, z nazwą po polsku', async () => {
        const db = baza([[/FROM Analiza_Archiwum WHERE tenant_id = \? ORDER BY miesiac DESC/, [
            { miesiac: '2026-06', dzien: 1, kwota: '450.00', zmienil: 'Ola', zmieniono: '11.12.2026 10:00' },
            { miesiac: '2026-06', dzien: 5, kwota: '1380.00', zmienil: 'Ola', zmieniono: '11.12.2026 10:00' },
            { miesiac: '2026-05', dzien: 0, kwota: '12300.00', zmienil: 'Ola', zmieniono: '11.12.2026 09:58' },
        ]]]);
        const { body } = await get(db);
        expect(body.status).toBe('success');
        expect(body.biezacy).toMatch(/^\d{4}-\d{2}$/);
        expect(body.miesiace).toEqual([
            { miesiac: '2026-06', nazwa: 'czerwiec 2026', tryb: 'dni', suma: 1830, dni: { 1: 450, 5: 1380 }, liczba_dni: 2, zmienil: 'Ola', zmieniono: '11.12.2026 10:00' },
            { miesiac: '2026-05', nazwa: 'maj 2026', tryb: 'miesiac', suma: 12300, dni: {}, liczba_dni: 0, zmienil: 'Ola', zmieniono: '11.12.2026 09:58' },
        ]);
    });

    test('recepcja nie dostaje listy', async () => {
        const { body } = await get(baza([], 'recepcja'));
        expect(body.status).toBe('error');
    });
});

describe('Analiza liczy archiwalne kwoty', () => {
    // routes/analityka.js tworzy router raz na moduł (poza fabryką), więc w jednym pliku testowym działa tylko PIERWSZA atrapa —
    // stąd jedna wspólna atrapa z odpowiedziami rozróżnianymi po SQL i parametrach.
    const db = atrapaBazy([
        [/FROM Sprzedaz WHERE tenant_id = \? AND YEAR\(data_sprzedazy\) = \? AND COALESCE\(status, ''\) NOT IN \('USUNIĘTY'\) AND platnosc NOT LIKE/, [{ m: '08', total: '12000' }]],
        [/FROM Koszty WHERE tenant_id = \? AND YEAR/, [{ m: '05', total: '2000' }]],
        [/FROM Sprzedaz WHERE tenant_id = \? AND YEAR\(data_sprzedazy\) = \? AND COALESCE\(status, ''\) NOT IN \('USUNIĘTY', 'SCALONY'\) GROUP BY platnosc/, [{ platnosc: 'Gotówka', total: '12000' }]],
        [/SELECT miesiac, SUM\(kwota\) AS suma FROM Analiza_Archiwum/, [{ miesiac: '2026-05', suma: '12300.00' }, { miesiac: '2026-06', suma: '2450.50' }]],
        [/SELECT dzien, kwota FROM Analiza_Archiwum WHERE tenant_id = \? AND miesiac = \?/, (sql, params) => (params[1] === '2026-06' ? [{ dzien: 1, kwota: '450.00' }, { dzien: 5, kwota: '1380.00' }] : params[1] === '2026-05' ? [{ dzien: 0, kwota: '12300.00' }] : [])],
        [/DATE_FORMAT\(data_sprzedazy, '%Y-%m'\) as m FROM Sprzedaz/, [{ m: '2026-12' }, { m: '2026-11' }, { m: '2026-06' }]],
        [/SELECT DISTINCT miesiac FROM Analiza_Archiwum/, [{ miesiac: '2026-05' }, { miesiac: '2026-06' }]],
    ]);
    const appAn = (() => { const a = express(); a.use(express.json()); a.use('/api', analitykaFactory(db)); return a; })();

    test('Rok: miesiąc z archiwum dostaje rev, profit i pole arch; archiwum nie wchodzi do form płatności', async () => {
        const { body } = await request(appAn).post('/api/analityka').send({ action: 'an_get_yearly_summary', tenant_id: T, year: 2026 });
        expect(body.status).toBe('success');
        const d = body.data;
        expect(d.months['05']).toEqual({ rev: 12300, cost: 2000, profit: 10300, arch: 12300 });
        expect(d.months['06']).toEqual({ rev: 2450.5, cost: 0, profit: 2450.5, arch: 2450.5 });
        expect(d.months['08']).toEqual({ rev: 12000, cost: 0, profit: 12000 });
        expect(d.totalRevenue).toBe(12000 + 12300 + 2450.5);
        expect(d.totalProfit).toBe(12000 + 12300 + 2450.5 - 2000);
        expect(d.archiwumTotal).toBe(12300 + 2450.5);
        expect(d.payments.Gotówka).toBe(12000);
        expect(d.paymentsTotal).toBe(12000);
        const sqlArch = db.zap.find((z) => /SUM\(kwota\) AS suma FROM Analiza_Archiwum/.test(z.sql));
        expect(sqlArch.params).toEqual([T, '2026-%']);
    });

    test('Miesiąc: dni z archiwum trafiają do obrotu i wykresu dziennego pod kluczem numeru dnia; suma miesiąca tylko do obrotu', async () => {
        const r1 = (await request(appAn).post('/api/analityka').send({ action: 'an_get_monthly_details', tenant_id: T, month: '2026-06' })).body;
        expect(r1.status).toBe('success');
        expect(r1.data.total).toBe(1830);
        expect(r1.data.archiwum).toEqual({ tryb: 'dni', suma: 1830, liczba_dni: 2 });
        expect(r1.data.daily['01'].total).toBe(450);
        expect(r1.data.daily['05'].total).toBe(1380);
        expect(r1.data.daysLabels).toEqual(['01', '05']);
        expect(r1.data.chartValues).toEqual([450, 1380]);

        const r2 = (await request(appAn).post('/api/analityka').send({ action: 'an_get_monthly_details', tenant_id: T, month: '2026-05' })).body;
        expect(r2.data.total).toBe(12300);
        expect(r2.data.archiwum).toEqual({ tryb: 'miesiac', suma: 12300, liczba_dni: 0 });
        expect(r2.data.daysLabels).toEqual([]);

        const r3 = (await request(appAn).post('/api/analityka').send({ action: 'an_get_monthly_details', tenant_id: T, month: '2026-04' })).body;
        expect(r3.data.total).toBe(0);
        expect(r3.data.archiwum).toBeUndefined();

        // porównanie z miesiącem archiwalnym (11.12.2026: grudzień 2025 wpisany, a panel mówił „Brak danych do porównania”)
        const r4 = (await request(appAn).post('/api/analityka').send({ action: 'an_get_monthly_details', tenant_id: T, month: '2026-06', compareMonth: '2026-05' })).body;
        expect(r4.data.compareTotal).toBe(12300);
        expect(r4.data.compareArchiwum).toEqual({ tryb: 'miesiac', suma: 12300, caly_miesiac_mimo_ciecia: false });
        const r5 = (await request(appAn).post('/api/analityka').send({ action: 'an_get_monthly_details', tenant_id: T, month: '2026-05', compareMonth: '2026-06' })).body;
        expect(r5.data.compareTotal).toBe(1830);
        expect(r5.data.total).toBe(12300);
    });

    test('lista miesięcy: miesiące z archiwum dołączone do miesięcy ze sprzedaży, bez dubli, od najnowszego', async () => {
        const { body } = await request(appAn).post('/api/analityka').send({ action: 'an_get_months', tenant_id: T });
        expect(body.months).toEqual(['2026-12', '2026-11', '2026-06', '2026-05']);
    });
});

describe('wpięcie: serwer, panel', () => {
    const SERVER = fs.readFileSync(path.join(KORZEN, 'server.js'), 'utf8');
    const INDEX = fs.readFileSync(path.join(KORZEN, 'public', 'index.html'), 'utf8');

    test('server.js: moduł zarejestrowany, GET arch_lista w mapie, POST arch_zapisz w dyspozytorze', () => {
        expect(SERVER).toContain("const archiwumRoutes   = require('./routes/archiwum-obrotu')(db);");
        expect(SERVER).toContain("app.use('/api', archiwumRoutes);");
        expect(SERVER).toContain("'arch_lista': '/api/archiwum?action=arch_lista&tenant_id=' + tenant_id");
        expect(SERVER).toContain("const archiwumActions = ['arch_zapisz'];");
        expect(SERVER).toMatch(/archiwumActions\.includes\(action\)\) \{\s*req\.url = '\/archiwum';/);
    });

    test('panel: chip „Dodaj archiwalne”, widok, blokada dla recepcji, loader, pole sumy tylko do odczytu przy dniach', () => {
        expect(INDEX).toContain('onclick="an_goTo(\'archiwum\')"           data-view="archiwum">🗂 Dodaj archiwalne</button>');
        expect(INDEX).toContain('<div id="an_view-archiwum" style="display:none; padding-bottom:50px;">');
        expect(INDEX).toContain('<input type="month" id="an_arch-miesiac" onchange="an_archWybierzMiesiac()">');
        expect(INDEX).toContain("'bi', 'zadania', 'akcje_upominkowe', 'archiwum',");          // __ANALIZA_RESTRICTED: recepcja nie wejdzie
        expect(INDEX).toContain("if (id === 'archiwum') an_archZaladuj();");
        expect(INDEX).toContain("'an_view-yearly', 'an_view-akcje-upominkowe', 'an_view-archiwum',");
        expect(INDEX).toContain('body:has(#an_view-archiwum[style*="display: block"]) #an_tabs,');
        expect(INDEX).toContain("suma.value = s.toFixed(2); suma.readOnly = true; suma.classList.add('z-dni');");
        expect(INDEX).toContain("suma.readOnly = false; suma.classList.remove('z-dni');");
        expect(INDEX).toContain("action: 'arch_zapisz', user_log:");
        expect(INDEX).toContain('w tym obrót archiwalny ${an_formatPLN(data.archiwum.suma)}');
        expect(INDEX).toContain('w tym archiwalne ${an_formatPLN(mData.arch)}');
    });

    test('logika panelu: dni wygrywają z sumą, puste dni odblokowują pole (funkcje wycięte z index.html)', () => {
        const wytnij = (naglowek) => { const s = INDEX.indexOf(naglowek); if (s < 0) throw new Error('brak ' + naglowek); let i = INDEX.indexOf('{', s), g = 0; for (; i < INDEX.length; i++) { if (INDEX[i] === '{') g++; else if (INDEX[i] === '}') { g--; if (g === 0) return INDEX.slice(s, i + 1); } } throw new Error('koniec ' + naglowek); };
        const kod = wytnij('function an_archKwota(v) {') + '\n' + wytnij('function an_archDniWMiesiacu(mc) {');
        const f = new Function(kod + '; return { an_archKwota, an_archDniWMiesiacu };')();
        expect(f.an_archKwota('1 234,50')).toBe(1234.5);
        expect(f.an_archKwota('-5')).toBe(0);
        expect(f.an_archKwota('abc')).toBe(0);
        expect(f.an_archDniWMiesiacu('2026-02')).toBe(28);
        expect(f.an_archDniWMiesiacu('2028-02')).toBe(29);
        expect(f.an_archDniWMiesiacu('2026-05')).toBe(31);
    });
});
