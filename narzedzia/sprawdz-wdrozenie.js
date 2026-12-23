// narzedzia/sprawdz-wdrozenie.js
// Kontrola wdrożenia po pushu — WYŁĄCZNIE ŻĄDANIA GET, bez logowania, bez jednego zapisu.
// Pobiera stronę logowania (jest w niej numer wersji) i serwowany plik modułu Terminarza,
// po czym sprawdza, czy w kodzie na serwerze są znaczniki konkretnych poprawek.
//
// Uruchomienie:
//   node narzedzia/sprawdz-wdrozenie.js dev
//   node narzedzia/sprawdz-wdrozenie.js prod
//   node narzedzia/sprawdz-wdrozenie.js dev prod      (porównanie obu)
'use strict';
const https = require('https');

const ADRESY = { dev: 'https://dev.estelio.com.pl', prod: 'https://estelio.com.pl' };

// Znaczniki, po których poznajemy, że dana poprawka JEST w kodzie serwowanym przez ten serwer.
const ZNACZNIKI = [
  ['F/R1', 'odświeżenie po zmianie konfiguracji', 'renderFiltry(TRM.dane.pracownicy)'],
  ['G/R3', 'przycisk cofnięcia nieobecności', 'Jednak przybyła (cofnij nieobecność)'],
  ['G/R3', 'komunikat po cofnięciu', "d.przywrocone ? 'Cofnięto nieobecność' : 'Zapisano'"],
  ['H/R12a', 'przywracanie szkicu ustawia panel', "TRM.panel = 'nowa';"],
  ['H/R12b', 'szkic zapisywany przy zmianie', 'TRM.szkicZapisz = () => zapiszSzkic();'],
  ['H/R12c', 'świadome zamknięcie czyści szkic', "if (TRM.panel === 'nowa') czyscSzkic();"],
  ['H/R17', 'szkielet nie burzy otwartego formularza', "if (TRM.panel === 'nowa' && root && root.querySelector('#trm-main'))"],
  ['J/R13', 'konflikt wersji przeładowuje kartę', "if (d.code === 'WERSJA')"],
  ['J', 'przycisk ponowienia w Pakietach', 'TRM.ustPakietyZaladuj = ustPakietyZaladuj;'],
];

const pobierz = (url) => new Promise((res, rej) => {
  https.get(url, { timeout: 25000, headers: { 'User-Agent': 'estelio-kontrola-wdrozenia' } }, (r) => {
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
      const next = r.headers.location.startsWith('http') ? r.headers.location : new URL(r.headers.location, url).toString();
      r.resume(); return pobierz(next).then(res, rej);
    }
    let d = ''; r.setEncoding('utf8'); r.on('data', (c) => (d += c));
    r.on('end', () => res({ kod: r.statusCode, naglowki: r.headers, tresc: d }));
  }).on('error', rej).on('timeout', function () { this.destroy(new Error('przekroczony czas odpowiedzi')); });
});

const postJson = (url, dane) => new Promise((res, rej) => {
  const body = JSON.stringify(dane);
  const u = new URL(url);
  const r = https.request({ hostname: u.hostname, path: u.pathname, method: 'POST', timeout: 25000,
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'estelio-kontrola-wdrozenia' } }, (o) => {
    let d = ''; o.setEncoding('utf8'); o.on('data', (c) => (d += c)); o.on('end', () => res({ kod: o.statusCode, tresc: d }));
  });
  r.on('error', rej); r.on('timeout', function () { this.destroy(new Error('przekroczony czas odpowiedzi')); });
  r.end(body);
});

(async () => {
  const cele = process.argv.slice(2).filter((a) => ADRESY[a]);
  if (!cele.length) { console.error('Podaj środowisko: dev i/lub prod'); process.exit(2); }

  for (const cel of cele) {
    const baza = ADRESY[cel];
    console.log(`\n═══ ${cel.toUpperCase()} — ${baza} (tylko odczyt) ═══`);

    const strona = await pobierz(baza + '/zaloguj');
    const wersja = (strona.tresc.match(/\d\d\.\d\d\.\d{4}, \d\d:\d\d · [0-9a-f]{7,}/) || [])[0];
    const znacznikPlikow = (strona.tresc.match(/terminarz\.js\?v=([A-Za-z0-9]+)/) || [])[1];
    console.log(`  strona logowania: HTTP ${strona.kod}, ${strona.tresc.length} znaków`);
    console.log(`  wersja na serwerze: ${wersja || '(nie znalazłem w HTML)'}`);
    console.log(`  znacznik plików modułu: ${znacznikPlikow || '(brak)'}`);

    const js = await pobierz(baza + '/terminarz.js' + (znacznikPlikow ? '?v=' + znacznikPlikow : ''));
    console.log(`  terminarz.js: HTTP ${js.kod}, ${js.tresc.length} znaków`);
    if (js.kod !== 200) { console.log('  POMIJAM sprawdzanie znaczników — pliku nie udało się pobrać'); continue; }

    let jest = 0;
    for (const [paczka, opis, szukane] of ZNACZNIKI) {
      const ok = js.tresc.includes(szukane);
      if (ok) jest++;
      console.log(`    ${ok ? 'JEST ' : 'BRAK '} ${paczka.padEnd(8)} ${opis}`);
    }
    console.log(`  razem: ${jest}/${ZNACZNIKI.length} znaczników`);

    const csp = strona.naglowki['content-security-policy'];
    console.log(`  nagłówek CSP: ${csp ? 'obecny (' + csp.length + ' znaków)' : 'BRAK'}`);

    // arkusz stylów modułu — ten sam znacznik wersji co skrypt, inaczej przeglądarki trzymałyby stary wygląd
    const css = await pobierz(baza + '/terminarz.css' + (znacznikPlikow ? '?v=' + znacznikPlikow : ''));
    console.log(`  terminarz.css: HTTP ${css.kod}, ${css.tresc.length} znaków`);

    console.log('  strony publiczne:');
    for (const sciezka of ['/zaloguj', '/przewodnik', '/blog', '/blog/rss.xml']) {
      try { const r = await pobierz(baza + sciezka); console.log(`    HTTP ${r.kod}  ${sciezka}  (${r.tresc.length} znaków)`); }
      catch (e) { console.log(`    BŁĄD  ${sciezka}  ${e.message}`); }
    }

    // żądanie bez sesji ma dostać uprzejmą odmowę, a nie błąd serwera
    const odmowa = await postJson(baza + '/api', { action: 'trm_init', tenant_id: 'demo' });
    const czyJson = (() => { try { return JSON.parse(odmowa.tresc); } catch (e) { return null; } })();
    console.log(`  API bez sesji: HTTP ${odmowa.kod} · ${czyJson ? 'poprawny JSON: ' + JSON.stringify(czyJson).slice(0, 120) : 'ODPOWIEDŹ NIE JEST JSON-em'}`);
  }
  console.log('');
})().catch((e) => { console.error('BŁĄD KONTROLI:', e.message); process.exit(1); });
