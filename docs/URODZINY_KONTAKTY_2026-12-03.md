# Urodziny: kontakty z rokiem, statusem, osobą i datą (ticket #35) — raport 3.12.2026

**Zgłoszenie:** Ania (Boczki, recepcja), 3.12.2026 18:46, „Zdublowane komentarze do urodzin — widoczne komentarze z zeszłego roku,
powinny być wyzerowane”. Diagnoza: komentarz do urodzin był jednym stałym polem tekstowym bez roku i daty (dziedzictwo arkusza
z osobną zakładką na każdy miesiąc), więc zapiski z kampanii 2025 wyglądały jak tegoroczne. Pomoc w aplikacji obiecywała statusy,
których w panelu nie było.

**Decyzje właściciela (3.12):** posprzątać komentarze od stycznia do końca listopada (grudzień zostaje), statusy do wyboru + „inne”
z tekstem, zapisywać datę i osobę, podział na lata, powiązanie z kartą klientki i zgody z karty, Dziennik, filtr, skuteczność
(bez ciśnienia), rok urodzenia bez zmian, dublety do uporządkowania bez strat, bez SMS i bez e-maili.

**Stan:** NA PRODUKCJI od 6.12.2026 ~17:50 (main = dev = produkcja = dfc0726, fast-forward 3 commitów; tag powrotu `ostatnia-dobra-2026-12-06` = d73f552; sprawdzone: strona /zaloguj serwuje hash dfc0726 i nowy widok, w bazie tabela `Urodziny_Kontakty` i kolumna `id_klienta` w 12 tabelach miesięcy). Porządki u Boczków jeszcze NIE wykonane — czekają na „tak”.
Zrzuty: `proby-wyniki/PRZEGLAD_urodziny-kontakty_2026-12-03.html` (wersja 2 + dopracowany iPhone: 23 zrzuty, 17 sprawdzeń PASS, 0 FAIL, 0 błędów JS, bez poziomego scrolla na 390 i 375 px).

## Co jest w kodzie

| warstwa | zmiana |
|---|---|
| `server.js` (migracje startowe) | `CREATE TABLE IF NOT EXISTS Urodziny_Kontakty` (id, tenant_id, miesiac, wpis_id, id_klienta, rok, status, notatka, pracownik, data_zdarzenia) + `ALTER TABLE <miesiąc> ADD COLUMN IF NOT EXISTS id_klienta` ×12; nowe akcje GET `birthday_contacts`, `birthday_summary`; POST `add_birthday_contact`, `delete_birthday_contact` |
| `routes/urodziny.js` | router w fabryce (jak logi.js); `birthdays` zwraca dla każdego wpisu: `id_klienta` + `powiazanie` (wpis / nazwisko / niejednoznaczne / brak), `zgody` {tel, sms, zrodlo karta|wpis} z Rejestr_RODO (NAJSTARSZY wpis, jak profil i Retencja), `kontakt` (ostatni z bieżącego roku), `kontaktow_w_roku`, `poprzednio` (ostatni z lat wcześniejszych albo zapisek z archiwum), `podsumowanie` (obsłużonych, wg statusu, wg osoby), słownik `statusy` i `do_wyboru`; `add_birthday_contact` waliduje status ze słownika (przy „inne” wymaga notatki, ≤300 znaków), zapisuje rok i czas zegara salonu (Europe/Warsaw), osobę z panelu, i pisze do Logi pełne zdanie (`URODZINY KONTAKT`); `delete_birthday_contact` z wpisem `URODZINY KONTAKT USUNIĘTY`; `birthday_summary` liczy statusy, osoby i wizyty (Sprzedaz) do 30 dni po urodzinach dla osób z kartą; `upcoming_birthdays` dostaje `obsluzony`/`status`; `add_birthday`/`edit_birthday` zapisują `id_klienta` (COALESCE przy edycji), przeniesienie między miesiącami przepina historię |
| `public/index.html` | tabela Urodziny: Data · Klientka (link do karty; pod nazwiskiem tylko wyjątki: „bez zgody: telefon, SMS”, „dwie osoby o tym nazwisku”) · Ten rok (RRRR) (plakietka statusu z datą i osobą albo przycisk „Zapisz kontakt”) · strzałka do karty osoby; bez pól formularza w wierszach; pasek nad tabelą: jedno zdanie z podsumowaniem, filtr „tylko bez wpisu w tym roku”, link „Skuteczność kampanii”; karta osoby (`#bd-karta-overlay`): nagłówek z urodzinami, telefonem i zgodami z karty, sekcja „Ten rok”, siedem przycisków statusu — kliknięcie zapisuje od razu (notatka opcjonalna; „inne” najpierw prosi o tekst), historia wszystkich lat z „Usuń” (confirm), stała notatka; iPhone (≤ 760 px): wiersz = data, nazwisko i strzałka w jednej linii, status pod spodem, dotknięcie całego wiersza otwiera kartę (`bdWierszKlik`), karta jako arkusz od dołu; „Najbliższe 5 dni” ze znacznikiem „✓ status”; profil → zapis urodzin wysyła `id_klienta`; kafelek urodzin na Pulpicie dostaje „z wpisem w tym roku: x z y” (uśpione: `DS_UWAGA_ENABLED=false`) |
| `routes/admin.js` | pomoc opisuje prawdziwe statusy, kolumnę „Ten rok” i kartę osoby ze „Stałą notatką” |
| `narzedzia/urodziny-porzadki.js` | skrypt porządkowy: podgląd (domyślnie) / `--wykonaj`; powiązanie po jednoznacznym nazwisku, scalanie dubletów (zostaje wiersz z id/numerem/najstarszy; komentarze kopii do archiwum; kontakty przepięte; numer przepisany), usunięcie pustych i „nan nan”, komentarze → `Urodziny_Kontakty` jako status `archiwum` (notatka = tekst, pracownik „porządki”), pole komentarz puste; wpis `URODZINY PORZĄDKI` w Dzienniku; na produkcji zapis tylko z `--env .env.produkcja --wykonaj --produkcja-tak` |
| `tests/urodziny-kontakty.test.js` | 22 testów (lista, zgody, powiązania, archiwum, zapis/usunięcie kontaktu i Dziennik, walidacje, historia, skuteczność, najbliższe, add/edit z id_klienta, panel i pomoc); pełny zestaw 97 zestawów / 1524 testy zielone (3.12 wieczór, po wersji iPhone) |
| `narzedzia/proby/urodziny-kontakty.json` + `skrypty/urodziny-film-{zasiew,sprzatanie}.js` | próba ekranowa na bazie izolowanej (demo-test), pełne przejścia, sprzątanie przywraca stan |

Słownik statusów (klucz → etykieta): `sms` wysłano SMS · `zadzwoniono` zadzwoniono, życzenia złożone · `nie_odbiera` nie odbiera ·
`brak_zgody` brak zgody na kontakt · `brak_numeru` brak numeru telefonu · `bon` zaproponowano bon lub rabat · `inne` inne (wymaga tekstu) ·
`archiwum` zapisek z archiwum (tylko skrypt porządkowy; nigdy nie liczy się jako kontakt bieżącego roku).

## Wersja 2 — spokojniejszy widok (3.12 wieczór)

Po pierwszej wersji właściciel ocenił: „brzydko to wygląda, formularze wychodzą poza ramkę i jest wrażenie zbyt dużej ilości
informacji rodem z systemów eksperckich, bądź jak Apple”. Widok przebudowany:

- tabela ma trzy kolumny (Data · Klientka · Ten rok) i strzałkę; żadnych pól formularza w wierszach; pod nazwiskiem tylko wyjątki
  („bez zgody: telefon, SMS”, „dwie osoby o tym nazwisku”); kolumny Zgody / Poprzednio / Stała notatka zniknęły z tabeli;
- wszystko inne jest w karcie osoby (`#bd-karta-overlay`): nagłówek (urodziny, telefon, zgody z karty), „Ten rok”, siedem przycisków
  statusu — jedno kliknięcie zapisuje (notatka opcjonalna, „inne” najpierw prosi o tekst), historia wszystkich lat z „Usuń”, stała notatka;
- pasek nad tabelą to jedno zdanie („wpis w tym roku ma 2 z 7 osób”), filtr i link „Skuteczność kampanii” (wynik jedną linią);
- iPhone (≤ 760 px; dopracowane po „zdecydowanie lepiej! dopracuj jeszcze wersję na iPhone”): wybór miesiąca na całą szerokość, „Najbliższe
  5 dni” w komórkach (dzień · nazwisko i data · znacznik), pasek w trzech liniach bez wersalików; wiersz = data, nazwisko i strzałka w jednej
  linii, status pod nazwiskiem, dotknięcie całego wiersza otwiera kartę (`bdWierszKlik`, pomija link nazwiska, status i przyciski); karta jako
  arkusz od dołu z uchwytem (`.bd-overlay { align-items: flex-end }`, animacja `bdWjazd`), przyciski 46 px, pola 16 px (iOS Safari nie
  przybliża), `body.bd-karta-otwarta` blokuje przewijanie tła, zapas 88 px nad dymkiem czatu; `#urodziny .bd-table td { padding: 0 !important }`
  bije globalne `.main-content td` z 480 px; tryb ciemny ma własne kolory. Sprawdzone na 390 px i 375 px (iPhone SE).

Zrzuty: `proby-wyniki/urodziny-kontakty-test-2026-12-03-20-25/` (u01–u23; u18–u23 = iPhone).

## Podgląd porządków u Boczków (produkcja, tylko odczyt, 3.12 20:10)

| miesiąc | wierszy | do powiązania z kartą | dublety | śmieci | komentarze do archiwum |
|---|---|---|---|---|---|
| Styczeń | 84 | 21 | 0 | 0 | 66 |
| Luty | 86 | 23 | 1 (Marta Filipiak) | 0 | 59 |
| Marzec | 90 | 23 | 1 (Zuzanna Stępczyńska) | 3 („nan nan” ×2, „null”) | 66 |
| Kwiecień | 98 | 15 | 1 (Katarzyna Tomczyk) | 0 | 16 |
| Maj | 76 | 20 | 0 | 0 | 30 |
| Czerwiec | 80 | 14 | 0 | 0 | 69 |
| Lipiec | 86 | 20 | 0 | 0 | 81 |
| Sierpień | 78 | 22 | 0 | 0 | 71 |
| Wrzesień | 82 | 13 | 0 | 1 („nan nan”) | 76 |
| Październik | 84 | 19 | 0 | 0 | 78 |
| Listopad | 73 | 15 | 0 | 0 | 67 |
| **razem** | **917** | **205** | **3** | **4** | **679** |

Tylko 205 z 917 wpisów pasuje po imieniu i nazwisku do dokładnie jednej aktywnej karty — reszta to inne brzmienie nazwiska, osoby
bez karty albo karty zablokowane. Te wpisy zostają bez powiązania i dalej działają (zgody z wpisu, kontakty normalnie); powiązanie
dopisze się, gdy ktoś zapisze datę urodzin z profilu. Grudzień (86 wierszy, 73 komentarze) nie jest ruszany.

## Wdrożenie (kolejność)

1. „scal” do dev i „push na main” — tylko na wyraźne polecenie; migracja startowa dodaje tabelę i kolumny przy starcie (3 procesy Hostingera: `IF NOT EXISTS` jest idempotentne).
2. Po starcie nowego kodu na produkcji: `node narzedzia/urodziny-porzadki.js --env .env.produkcja --tenant boczki-salon-glowny-001` (podgląd), a po „tak”: `… --wykonaj --produkcja-tak`. Zapis na produkcji WYŁĄCZNIE po zgodzie właściciela. Inne salony (Ambasada) nie mają komentarzy do porządków.
3. Odpowiedź w tickecie #35 pisze właściciel.

## Uwagi

- Grudniowe komentarze zostają w polu „Stała notatka” w karcie osoby; recepcja może je skasować ręcznie po kampanii albo zostawić — w styczniu kolumna „Ten rok” i tak zaczyna się pusta.
- „Najbliższe 5 dni” i lista biorą zgody z karty (kontakt telefoniczny = `kontakt_tel`, SMS = `newsletter_sms`), więc dawne kolumny SMS/Tel we wpisie urodzin mają znaczenie tylko dla osób bez karty.
- Przy starcie serwera testowego log pokazuje stare błędy `ER_DUP_FIELDNAME` / `ER_DUP_KEYNAME` z innych migracji (bez `IF NOT EXISTS`) — nie z tej zmiany; moje migracje logują się jako `[migration] Urodziny_Kontakty OK` i milczą przy kolumnach.
- Test `tests/dokumenty.test.js` raz padł w pełnym zestawie (port/wyścig) i przeszedł osobno — niestabilność znana wcześniej.
