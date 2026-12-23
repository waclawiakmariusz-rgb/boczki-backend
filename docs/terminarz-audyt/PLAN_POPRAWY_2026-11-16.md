# Plan poprawy terminarza — 16.11.2026

Podstawa: `RETEST_2026-11-14.md` (ponowny test po paczkach A–E; numery R1–R18 stamtąd), `AUDYT_2026-11-10.md` (punkty #9, #18, #19, #24).
Stan wyjściowy: `dev` = `main` = `c3e182f` (produkcja). Każda paczka ruszała osobno, na dosłowne „ruszaj”.

## STAN WYKONANIA — 22.11.2026: WSZYSTKIE PIĘĆ PACZEK ZROBIONYCH, LOKALNIE

| paczka | commit | gdzie leży |
|---|---|---|
| F | `4c73bb1` → merge `536a8d3` | lokalny `dev` **i `origin/dev`** |
| G | `41e87bd` | tylko lokalny `dev` |
| H | `a9c33c4` | tylko lokalny `dev` |
| I | `33ba7d3` | tylko lokalny `dev` |
| J | `e391aab` | tylko lokalny `dev` |
| próby paczek G–J | `34a615f` | tylko lokalny `dev` |

`origin/main` i PRODUKCJA stoją na `62ef461` — **nic z paczek G–J tam nie poszło.**

Odbiór: `npm test` 89 zestawów / 1393 zielone. Na serwerze testowym 3999 (baza izolowana 3307):
`narzedzia/testy-integracyjne/terminarz-paczki-g-j.js` 12/12, `terminarz-r4-hold.js` 11/11,
próby ekranowe `retest-odcisk-konfiguracji` (A02 — wcześniej oczekiwany FAIL — teraz PASS), `terminarz-paczka-f` 4/4,
`terminarz-paczki-g-h-j` 17/17 z 8 zrzutami, zero błędów JS. Dane próbne posprzątane, serwer zatrzymany.

Decyzje właściciela (#9, #18, #19, R16-rola) nie weszły — pilnują tego osobne testy w `tests/terminarz-paczka-i.test.js`
i `tests/terminarz-paczka-j.test.js`. Z listy „niskie" część świadomie została — spis na końcu rozdziału paczki J.

## Zasady wspólne dla każdej paczki

1. Gałąź od `dev`, commit per paczka, zero zmian w schemacie bazy (żadna pozycja planu ich nie wymaga).
2. Odbiór: pełny zestaw testów zielony + próby ekranowe na bazie izolowanej (`narzedzia/proba-ekranu.js`) + test API
   `narzedzia/proby/skrypty/retest-terminarz-api.js` (i `-dogrywka.js`), sprzątanie `retest-terminarz-sprzatanie.js`; zrzuty przed „gotowe”.
3. Próby uruchamiać w dzień roboczy albo z zasiewem omijającym weekend (poprawka w paczce J) — w sobotę/niedzielę część scenariuszy pada bez winy aplikacji.
4. Wdrożenie: przed `push dev` poprosić o runtime log z produkcji i dev; `push dev` → sprawdzenie na dev.estelio → osobno „push na main”, poza godzinami pracy recepcji.
   Powrót: `git revert -m 1 <commit scalenia>`.
5. Testy frontu dopisywać tak, żeby **wykonywały** kod (jsdom albo próba ekranowa), nie tylko dopasowywały tekst pliku — to przez to R1 przeszedł niezauważony.

## Paczka F — pięć poprawek jednolinijkowych (pilna, najpierw)

| # | co | gdzie | zmiana | odbiór |
|---|---|---|---|---|
| R1 | odświeżenie po zmianie konfiguracji wywala render Dnia | `public/terminarz.js:323` | `renderFiltry(TRM.dane.pracownicy)` zamiast `renderFiltry(d)` (albo usunąć wywołanie — `renderDzien` i tak je robi); **poprawić `tests/terminarz-audyt-d.test.js:73`**, który utrwala błędną linię | próba `narzedzia/proby/retest-odcisk-konfiguracji.json`: A02 ma przejść (0 błędów JS), siatka przemalowana po toaście |
| R2 | `edit_employee` pomija 4 tabele na produkcji | `routes/sprzedaz.js:26–28,33` i `:1264` | nazwy: `Pracownicy_targety`, `Pracownicy_konsultacja` (kolumna `imie`), `Zadania_Przypisani`, `Dokumenty_Dodatkowe_Klienta`; `ER_NO_SUCH_TABLE`/`ER_BAD_FIELD_ERROR` logować z nazwą tabeli zamiast połykać; opcjonalnie sprawdzać listę przy starcie przez `information_schema` i wypisać braki do logu | test z atrapą, która odrzuca nieznane tabele (`tests/nazwy-definicje.test.js` dziś akceptuje wszystko); na dev.estelio (Linux) „Zmień” musi zgłosić pełną liczbę miejsc |
| R6 | „Zmień” odrzuca poprawkę samej spacji | `public/index.html:18737` | porównywać z surowym `imie`, nie `imie.trim()` (serwer obsługuje „tylko pisownia”) | próba `audyt-a-nazwy` rozszerzona o pracownika ze spacją → „Zmień” → zapis przechodzi |
| R4 | „Skasuj wizytę” na holdzie nie gasi linku do zadatku | `routes/terminarz.js:2102–2143` (`trm_usun`) | dla `status = 'do_wplaty'` iść przez `zakonczHold` (jak `trm_anuluj:2149–2156`), potem oznaczyć `usunieta` | test jednostkowy w `terminarz-usuwanie` + próba `terminarz-szybka-rezerwacja-a` z krokiem „Skasuj” → `trm_hold_link` ma odmówić |
| R7 | odmowa dubla pracownika/usługi pokazuje się jako zielony sukces | `public/index.html:18872` (`dodajDefinicje`) | pokazywać toast po `d.status` (`pokazPowiadomienie('error'…)` dla `status !== 'success'`), nie przez nakładkę `alert`; nie czyścić pola przy odmowie | próba `audyt-a-nazwy`: dubel → czerwony toast 15 s, pole z wpisaną wartością |

Rozmiar: ~5 linii kodu + 3 testy. Ryzyko: minimalne. Po tej paczce lista „co powiedzieć Ambasadzie” z raportu napraw znów jest prawdziwa.

## Paczka G — nieobecność klientki do końca

| # | co | gdzie | zmiana |
|---|---|---|---|
| R3 | brak przycisku cofnięcia „Nieobecnej” | `public/terminarz.js:2201–2239`, chmurka `:727` | przy `r.obecnosc === 'nieobecny'` przycisk „Jednak przybyła (cofnij nieobecność)” → `TRM.obecnosc('przybyl')`; komunikat serwera „Cofnięto nieobecność: N zabiegów wróciło do planu” w toaście; dopisać do `tests/terminarz-akcje-wizyty.test.js:38` (dziś zamyka listę na pięciu działaniach) |
| R8 | cofnięcie nie wznawia spraw E13 | `routes/terminarz.js:2219–2231` vs `:2239` | przy cofnięciu wznowić `E13:poz:<id>` dla przywróconych pozycji (ten sam mechanizm co `trm_sprawa_wznow`), żeby poller „tylko brakujące” nie pominął wizyty |
| R9 | cofnięcie przywraca też pozycje odpuszczone ręcznie | `routes/terminarz.js:2222` | przywracać tylko pozycje, które nieobecność zmieniła — znacznik w `Term_Historia` (wpis `obecnosc` z listą id) albo warunek `wykonawca_fakt IS NULL AND koniec_fakt IS NULL` + porównanie z historią |
| R10 | sloty „po grafiku” leżą w nieobecności | `public/terminarz.js:1871–1891` (`slotyPoGrafiku`) | koniec grafiku liczyć z `TRM.dzien.grafik` (nie z dostępności po odjęciu), a w `koliduje()` odejmować `TRM.dzien.nieobecnosci` i blokady „cały salon” |
| niskie | `trm_nieobecnosc_zapisz` bez osoby i zasobu = blokada całego salonu przez API | `routes/terminarz.js:1309–1321` | strażnik jak w `trm_blokada_zapisz:1371` |

Odbiór: nowa próba „nieobecna → cofnij → rozpocznij → rozlicz” + scenariusz z pozycją ręcznie „nie wykonano”; test API T05–T07 rozszerzony o sprawy E13.

## Paczka H — szkic wizyty (paczka D dokończona)

| # | co | gdzie | zmiana |
|---|---|---|---|
| R5 | szkic ginie przy wygaśnięciu sesji | `public/index.html:13104–13109` (`wylogujGlowne`) | przed `sessionStorage.clear()` zachować `trm_szkic_wizyty` (odczytać → wyczyścić → zapisać z powrotem) albo trzymać szkic w `localStorage` pod kluczem z `tenant_id` i kasować go osobno |
| R12a | przywrócenie daje półpodłączony formularz | `public/terminarz.js:1718` (`TRM.szkicPrzywroc`) | ustawić `TRM.panel='nowa'`, zawołać `nowaLadujSloty()`, zsynchronizować `#trm-data` i `odswiez()` na dzień szkicu |
| R12b | szkic nie zapisuje się z kreatora „+ Nowa wizyta” | `:1667`, `:1671`, `:1618–1619` | wołać `zapiszSzkic()` po wyborze klientki, dodaniu pozycji, zmianie notatki i kanału (nie tylko z `nowaZmiana` w kroku 3) |
| R12c | zamknięcie dowolnego panelu kasuje szkic, pasek zostaje martwy | `:1371` (`TRM.panelZamknij`) | kasować szkic tylko przy zamknięciu panelu `nowa`; w `szkicPrzywroc` przy braku szkicu najpierw `p.remove()` |
| R17 | `resize` bez opóźnienia; ponowne wejście w sekcję gubi formularz | `:3184`, `:170` (`szkielet`) | debounce 300 ms; `szkielet()` nie nadpisuje `#trm-root`, gdy `TRM.panel==='nowa'` (albo zapisuje szkic przed nadpisaniem i pokazuje pasek) |

Odbiór: próba `audyt-de-terminarz` rozszerzona: formularz z kreatora → symulacja wygaśnięcia sesji (`obsluzWygasnieciaSesji`) → pasek → „Przywróć” → sloty widoczne, kafelek-szkic na siatce, Escape działa.

## Paczka I — nazwy jako klucze, ciąg dalszy (paczka A dokończona)

| # | co | gdzie | zmiana |
|---|---|---|---|
| R11 | nieobecności i zajęcia porównywane bez normalizacji | `routes/terminarz.js:640–646`, `routes/terminarz-silnik.js:90` | `normalizujNazwe` przy mapowaniu `nieob` i `zajete` w `kontekstDnia`; w `konflikty()` porównywać klucze znormalizowane dla `typ_zasobu='pracownik'` |
| R15 | `pracownicy_json` bez normalizacji, `REPLACE` po dokładnym łańcuchu | `routes/terminarz.js:1211`, `routes/sprzedaz.js:1275–1279`, `routes/terminarz-silnik.js:141` | normalizować listę przy zapisie usługi; w `edit_employee` podmieniać po sparsowaniu JSON (nie `REPLACE`); gdy po zmianie lista wykonawców jest pusta, traktować jak „wszyscy” **jawnie** (ostrzeżenie w odpowiedzi), a nie po cichu |
| R16 | brakujące kolumny i brak kontroli roli | `routes/sprzedaz.js:15–36`, `:1239`, `:1249–1257` | dopisać `Zadania.przypisane_do`, `Wyniki_konsultacja.kto_wykonal`, `Zadatki.pracownicy`, `Term_Sprawy.wlasciciel`; `edit_employee` tylko dla managera/admina (rola z sesji PIN); kontrolę dubla przenieść do transakcji |
| raport | imiona niezgodne z normalizacją | nowe, tylko SELECT | jednorazowe zestawienie dla właścicielki (per salon: `Pracownicy`, `Term_Nieobecnosci`, `Term_Zajecia`, `Term_Pozycje`, `pracownicy_json`) — bez automatycznego poprawiania na produkcji (decyzja z 9.11: „same ogarną”) |

Odbiór: test API T31–T37 rozszerzony o nieobecność zapisaną wprost w bazie ze spacją na końcu → `trm_sprawdz` ma odmówić `NIEOBECNOSC`.

## Paczka J — porządki, diagnostyka, testy

- R13: `code: WERSJA` z `trm_pozycja_stan` → `przeladujSzczegoly()` jak w odwołaniu/skasowaniu (`public/terminarz.js:2294`, `:748`).
- R14: `zakonczHold` (`routes/terminarz.js:918`) — `catch` tylko dla `ER_NO_SUCH_TABLE`, każdy inny błąd wycofuje transakcję i zwraca błąd.
- R18 (#24): bufor „po” A i „przed” B — w `konflikty()` nie liczyć kolizji bufor×bufor (tylko bufor×wizyta), komunikat „bufor”, nie „inna wizyta”; test w `terminarz-silnik`.
- Niskie z raportu: scalanie sąsiadujących przedziałów grafiku (09–13 + 13–17); wizyta przez północ (kontekst dnia +1); `czas_min` nieliczbowy → odmowa zamiast 5 min; wzorce „8:00” bez zera → normalizować do „08:00” albo odmówić z komunikatem; `brak_grafiku` w wyszukiwarce i alternatywach (powód zamiast pustej listy); `BRAK_URZADZENIA` z instrukcją jak `BRAK_GABINETU`; `ustPakietyZaladuj` na `TRM.`; etykiety „do jutra” z czasu lokalnego; `GET_LOCK` z nazwą ≤ 64 znaków (skrót `tenant_id`); `trm_obecnosc` ze strażnikiem poprzedniego stanu; kontrola „jeden hold na telefon” pod `GET_LOCK`; klucz idempotencji dla zasobu i blokady; `trm_zmien` — operacje po `commit` poza `try`; `.catch(() => [])` w pollerze → logować `e.code`; strona pomocy: „Odwołaj / rozpatrz” → „Odwołaj wizytę”, dopisać cofnięcie nieobecności i pasek „Przywróć”.
- Testy i próby: testy frontu wykonujące kod (jsdom) dla `odswiez`, `szkicPrzywroc`, `slotyPoGrafiku`; atrapa bazy w `nazwy-definicje` odrzucająca nieznane tabele; `zasiew-dzien.js` i próba umawiania omijają weekend; oczekiwanie A10 w `terminarz-zgloszenia-19-21.json` zgodne z zasiewem („30 → 90 min”).

## Decyzje właściciela (nie wchodzą do żadnej paczki bez słowa)

1. **#9** — czy nadpisanie grafiku ma przebijać godziny salonu (dziś wizyta 19:00 przy salonie do 17:00 przechodzi bez ostrzeżenia, a przy usłudze z gabinetem jest odmowa).
2. **#19** — `tolerancja_min`, `horyzont_dni`, `wyprzedzenie_min`: wdrożyć (odmowa/ostrzeżenie przy zapisie) czy schować pola; siatka przy zapisie ręcznej godziny (10:07) — wymuszać czy zostawić.
3. **#18** — test obciążeniowy puli przy 9 równoległych zapisach w jednym salonie (dziś nierealne przy jednej recepcji).
4. **R16** — czy zmianę imienia ograniczyć do managera (dziś każda osoba z PIN-em).

## Kolejność i co po każdej paczce powiedzieć Ambasadzie

F → G → H → I → J. Po F: „Zmień” naprawia spację w „Aleksandra Cabaj ”, komunikaty o dublach są czerwone, odświeżanie po zmianie grafiku działa.
Po G: pomyłkowe „Nieobecna” da się cofnąć. Po H: niedokończona wizyta wraca po wygaśnięciu sesji. Po I: stare wpisy ze spacjami przestają być wyjątkiem.
