// tests/raport-krotkie-daty.test.js
// Ticket #38 (Ania, Boczki, 8.12.2026): w Magazyn → Zadania na dziś karta „Kończące się daty ważności” ma obejmować produkty z datą
// do 3 miesięcy naprzód. Dotąd próg był 60 dni, niespójnie ze statusem „krótko” (< 3 m-ce = 90 dni) w liście rozbudowanego magazynu.
const fs = require('fs');
const path = require('path');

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

describe('Magazyn → Zadania na dziś: kończące się daty ważności (ticket #38)', () => {
    test('raport bierze produkty z datą do 90 dni (3 miesiące), nie 60', () => {
        const f = wytnijFunkcje(INDEX, 'function rap_renderReport()');
        expect(f).toMatch(/const warningDays = 90;/);
        expect(f).not.toMatch(/warningDays = 60/);
        expect(f).toContain('return diff <= warningDays;');
    });

    test('próg jest spójny ze statusem „krótko” (< 3 m-ce) w liście magazynu', () => {
        expect(INDEX).toContain("return (df !== null && df <= 90) ? 'krotko' : 'ok';");
        expect(INDEX).toContain("{ id: 'krotko', label: '< 3 m-ce', color: '#f59e0b' }");
    });

    test('filtr dat liczy dni od dzisiaj (północ) i pokazuje też przeterminowane (diff ujemny)', () => {
        const f = wytnijFunkcje(INDEX, 'function rap_renderReport()');
        expect(f).toContain('const today = new Date(); today.setHours(0,0,0,0);');
        expect(f).toContain("const color = i.diffDays < 0 ? '#b91c1c' : '#d97706';");
    });
});
