# Ticket #37 — Urodziny: widoczny numer telefonu i status „follow up” (7.12.2026)

**Zgłoszenie (Gosia, Boczki, recepcja, 7.12.2026 11:57, kategoria prośba):** w Klienci → Urodziny numer telefonu widać dopiero po
kliknięciu akcji, małą czcionką, a przy dzwonieniu i SMS-ie z życzeniami to najważniejsza informacja. Komentarze: „numer może być
dopiero po kliknięciu na konkretną osobę, ale proszę, aby był dużo bardziej widoczny, szczególnie przy dark mode”; „dodatkowo proszę
o dodanie opcji wyboru zaznaczenia »follow up«”. Bez załączników.

**Przyczyna:** w karcie osoby (wersja 2 z ticketu #35) numer był doklejony do szarej linijki 13 px pod nazwiskiem
(`urodziny 02.12 · 601 200 301 · Tel tak SMS tak`), w trybie ciemnym kolor #94a3b8 na #232838.

## Co zmieniono

| warstwa | zmiana |
|---|---|
| `public/index.html` | w nagłówku karty osoby nowy element `#bd-k-tel`: numer **22 px, pogrubiony, różowy (#c54f7f)**, jako link `tel:+48…` (na telefonie dotknięcie wybiera numer; 9 cyfr → `+48`, inne → cyfry jak są); bez numeru — „brak numeru telefonu” szarym 14 px. Szara linijka pod spodem już bez numeru (zostają urodziny, zgody, źródło). Tryb ciemny: `#ffb3d1`. Plakietka statusu `.st-follow_up` bursztynowa (#fef3c7 / #92400e) |
| `routes/urodziny.js` | słownik statusów: `follow_up: 'follow up — wrócić do niej'`; lista do wyboru: sms, zadzwoniono, nie_odbiera, **follow_up**, brak_zgody, brak_numeru, bon, inne (8 chipów, 4 wiersze po 2). Zapis, Dziennik, historia i skuteczność działają jak dla pozostałych statusów (follow up liczy się jako kontakt obsłużony — ktoś już dzwonił) |
| `routes/admin.js` | odpowiedź pomocy „Urodziny”: numer dużą czcionką pod nazwiskiem + status follow up |
| `tests/urodziny-kontakty.test.js` | lista statusów z `follow_up`, etykieta; panel: `#bd-k-tel`, 22 px, kolor w trybie ciemnym, link `tel:`, numer zniknął z szarej linijki (44 testy zielone) |
| `narzedzia/proby/urodziny-kontakty.json` | sprawdzenia: numer Marty `tel:+48601200301` ≥ 20 px i chip „follow up” (u03); w trybie ciemnym numer Beaty w kolorze #ffb3d1, kliknięcie „follow up” → plakietka w „Ten rok” (u17b); 8 chipów zamiast 7; sprawdzenie skuteczności uodpornione na datę próby („1 z [1-3]”, bo liczba jubilatek po urodzinach rośnie w grudniu) |

Zrzuty: `proby-wyniki/urodziny-kontakty-test-2026-12-07-*/` — u03 (karta Marty, numer 601 200 301), u17 i u17b (tryb ciemny,
Beata 601 200 313, follow up zapisany), u19 (arkusz na telefonie 390 px).

## Uzupełnienie po uwadze właściciela (7.12, 13:30, zrzut z produkcji)

„Numer telefonu powinien być obok nazwiska z tej listy, tak samo jak wyraźne chipsy Telefon tak, SMS nie.” Zrobione: w każdym
wierszu listy pod nazwiskiem jest numer (różowy link `tel:`, 15 px; „brak numeru” gdy pusto) i dwa chipy zgód
(`Telefon tak/nie/?`, `SMS tak/nie/?`) — te same kolory co w karcie klientki; „dwie osoby o tym nazwisku” zostaje jako dopisek.
Dotychczasowe „bez zgody: telefon” (same wyjątki) usunięte. Kliknięcie numeru dzwoni i nie otwiera karty. Tryb ciemny #ffb3d1.
Funkcje `bdTelefonLink`, `bdChipZgody`, `bdInfoWiersza`; test w `tests/urodziny-kontakty.test.js`; próba: sprawdzenie listy (Marta
601 200 301 + „Telefon tak”, Dominika „Telefon nie”). Zrzuty `proby-wyniki/urodziny-kontakty-test-2026-12-07-12-33/` u01, u16, u18.

**Nie zmieniono:** układ 3 kolumn listy (Data · Klientka · Ten rok).

## Komentarz Gosi z 19:54 (po wdrożeniu) — oba wpisy widoczne w wierszu

„Czcionka super. Follow up to przypomnienie o promocji tydzień przed końcem. Czy obok siebie może widnieć oznaczenie SMS i follow up?
Wcześniej było to pisane ręcznie przez nas.” Właściciel: „widziały własne komentarze już na pasku, nie trzeba było klikać”.

Zrobione (lokalnie, czeka na „push”):
- `routes/urodziny.js` (`birthdays`): obok `kontakt` (ostatni) pole `kontakty` — wszystkie tegoroczne wpisy, od najnowszego.
- Lista, kolumna „Ten rok”: każdy tegoroczny wpis jako plakietka z datą, osobą i notatką (do trzech, dalej „+N” otwierające kartę).
  Przykład: „follow up — wrócić do niej · 07.12 · Ola” nad „wysłano SMS · 01.12 · Ania”.
- Pod nazwiskiem, obok numeru i zgód, stała notatka w cudzysłowie (dawny komentarz z arkusza, np. „prosi tylko o SMS”) — widoczna
  bez klikania, jak w starym arkuszu.
- Karta osoby, sekcja „Ten rok”: każdy tegoroczny wpis w osobnej linii (zamiast ostatniego + „wpisów: N”).
- Próba `urodziny-kontakty.json`: nowe przebiegi u08b (Marta: bon + zadzwoniono w wierszu), u08c (Karolina: SMS 1.12 + follow up
  dziś), u08d (karta z oboma wpisami); 0 FAIL, 27 zrzutów. Pełny zestaw testów 99/1560. Żadnych migracji w bazie
(status to tekst w `Urodziny_Kontakty.status`). Odpowiedź w tickecie pisze właściciel.
