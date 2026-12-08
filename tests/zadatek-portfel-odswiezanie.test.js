// tests/zadatek-portfel-odswiezanie.test.js
// Ticket #39 (Ambasada Urody, 8.12.2026): „chcę dodać sprzedaż i wybrać płatność jako zadatek/portfel, ale wyskakuje komunikat, że brak
// możliwości płatności w tym trybie; w karcie klienta widoczny zadatek 1700 zł”. Przyczyna: Sprzedaż liczy saldo z pamięci
// (window.aktywneZadatkiGlobalne + sessionStorage 10 min), a wpłata w profilu jej nie odświeżała (znalezisko z ticketu #33).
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

describe('Świeża wpłata zadatku widoczna w Sprzedaży (ticket #39)', () => {
    test('po zapisie wpłaty w profilu pamięć Sprzedaży jest odświeżana z serwera', () => {
        const f = wytnijFunkcje(INDEX, 'function realizujWysylkeZadatku(payload)');
        expect(f).toContain('pobierzPortfel(payloadClient);');
        expect(f).toContain("if (typeof zaladujListeKlientow === 'function') zaladujListeKlientow(true);");
    });

    test('po zwrocie / wykorzystaniu / innej operacji na zadatku pamięć Sprzedaży też jest odświeżana', () => {
        const f = wytnijFunkcje(INDEX, 'function zarzadzajZadatkiem(idZadatku, typ)');
        expect(f).toContain('pobierzPortfel(klient);');
        expect(f).toContain("if (typeof zaladujListeKlientow === 'function') zaladujListeKlientow(true);");
    });

    test('gdy pamięć nic nie ma dla rozpoznanej klientki, Sprzedaż dopytuje serwer (get_wallet), uzupełnia pamięć i liczy saldo ponownie', () => {
        const f = wytnijFunkcje(INDEX, 'function sprawdzSaldoKlienta()');
        expect(f).toContain("if (aktywneZadatkiKlienta.length === 0 && idDoSzukania && klientObj) {");
        expect(f).toContain("fetch(API_URL + '?action=get_wallet&klient=' + encodeURIComponent(JSON.stringify({ id: idDoSzukania, nazwa: klientObj.nazwa })))");
        expect(f).toContain(".filter(h => h.typ === 'WPŁATA' && String(h.status || 'AKTYWNY').toUpperCase() === 'AKTYWNY')");
        expect(f).toContain("window.aktywneZadatkiGlobalne = (window.aktywneZadatkiGlobalne || []).filter(z => z.id_klienta !== idDoSzukania).concat(swieze);");
        expect(f).toContain("if (pole && pole.value.trim() === nazwaKlienta) sprawdzSaldoKlienta();");
        // nie częściej niż raz na minutę na klientkę — bez pętli zapytań
        expect(f).toContain('if (Date.now() - ostatnio > 60000) {');
    });

    test('zaladujListeKlientow(true) pobiera świeżą listę i nadpisuje pamięć zadatków oraz sessionStorage', () => {
        const f = wytnijFunkcje(INDEX, 'function zaladujListeKlientow(wymus = false)');
        expect(f).toContain('fetch(API_URL + "?action=get_clients")');
        expect(f).toContain('window.aktywneZadatkiGlobalne = data.zadatki;');
        expect(f).toContain("sessionStorage.setItem('boczki_clients_cache', JSON.stringify(data));");
    });
});
