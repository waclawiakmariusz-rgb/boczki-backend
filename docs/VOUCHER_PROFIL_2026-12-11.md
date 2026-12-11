# Voucher w profilu klienta (11.12.2026)

**Polecenie właściciela:** „potrzebuję w profilu klienta dodać opcję Voucher, zostaw tego checkboxa w zadatki; zwyczajnie zrób
mechanizm, który działa tak samo, ale jest to już opisane w menu jako Voucher”.

**Stan:** zbudowane lokalnie na gałęzi `upominki`, nic nie wypchnięte. Zrzuty: `proby-wyniki/PRZEGLAD_voucher-profil_2026-12-11.html`.

## Jak to działa

W profilu klienta są trzy wejścia: kafel **„Voucher — bon podarunkowy do portfela”** w szybkich akcjach oraz przycisk **„🎁 Voucher”**
obok „+ Wpłać zadatek” (przy dostępnych środkach i w zakładce Zadatki). Każde otwiera **ten sam formularz co wpłata zadatku**
(`otworzWplateZadatku('voucher')`): tytuł „🎁 Voucher”, podpis pola „Na co voucher…”, zamiast checkboxa informacja, że voucher to bon
podarunkowy (znacznik `bon` ustawiony z góry). Zapis idzie tą samą akcją `manage_deposit` → wiersz w `Zadatki` z `bon = 1`, te same
metody płatności (także Mix), ta sama obsługa pracowników, te same punkty Klubu. Serwer dostaje dodatkowo `voucher: true` i tylko
inaczej opisuje wpis w Dzienniku (`WPŁATA ZADATKU … | Voucher (bon podarunkowy)`) oraz komunikat („Voucher zapisany pomyślnie!”).

Zwykła „Wpłata zadatku” jest bez zmian: checkbox „To jest bon podarunkowy” zostaje, domyślnie pusty.

## Zmiany

| plik | co |
|---|---|
| `public/index.html` | `otworzWplateZadatku(tryb)` + `trybWplaty`; id `dep_tytul`, `dep_cel_label`, `dep_bon_wrap`, `dep_voucher_info` w modalu; kafel `#profil-kafel-voucher` i dwa przyciski „🎁 Voucher”; `wyslijZadatek` wysyła `voucher` i wymusza `bon = true` w trybie voucher |
| `routes/klienci.js` | `manage_deposit` WPŁATA: dopisek w Dzienniku i komunikat zależne od `d.voucher`; zapis bez zmian |
| `tests/voucher-profil.test.js` | 5 testów: zapis vouchera (bon = 1, Dziennik, komunikat), zwykła wpłata bez zmian, wpięcie panelu |
| `narzedzia/proby/voucher-profil.json` + `skrypty/voucher-sprzatanie.js` | próba: profil → kafel → formularz → zapis 300 zł → portfel → zwykła wpłata → Dziennik → telefon |

**Bez migracji.** Żadnej nowej tabeli ani kolumny.

---

## Vouchery w Podsumowaniu Dnia i w Miesiącu (11.12.2026, po południu)

**Polecenie:** „chcę mieć podpis w podsumowaniu, ile kasy wydali kupując voucher, ile wykorzystano z vouchera”.

Nowa akcja `an_get_vouchery` (POST, zakres `od`–`do`) w `routes/analityka.js` → `policzVouchery(tenant, od, do, cb)`:
- **sprzedane** = `Zadatki` typ WPŁATA, `bon = 1`, data w zakresie, status nie USUNIĘTY/SCALONY (liczba i suma);
- **wykorzystane** = `Sprzedaz` z płatnością Portfel/Zadatek w zakresie, gdzie w `id_zadatku` (lista po przecinku) jest choć jeden zadatek
  z `bon = 1` (`FIND_IN_SET` z jawną kolacją, bo tabele mogą mieć różne); liczy się kwota tej płatności. Dopłaty Mix z portfela nie
  mają id zadatku, więc nie wchodzą.

Panel: w Dniu wiersz chipów `#an_sum-vouchery` pod licznikami płatności (osobne zapytanie, bo lista dnia pomija Portfel);
w Miesiącu `report.vouchery` z `get_monthly_details` i wiersz `#an_rep-vouchery` pod całkowitym przychodem. Wspólny `an_voucheryHtml`
z odmianą („1 voucher”, „2 vouchery”, „5 voucherów”). Rejestracja akcji w `analitykaActions` w `server.js`. Bez zmian w bazie.

Testy: `tests/vouchery-podsumowanie.test.js` (5). Próba: `narzedzia/proby/vouchery-dzien.json` + zasiew/sprzątanie `skrypty/vouchery-dzien-*.js`
(zasiew na dziś: voucher 300 zł, zaliczka 100 zł bez bonu, sprzedaż 200 zł z Portfela voucherem). Przegląd:
`proby-wyniki/PRZEGLAD_vouchery-dzien_2026-12-11.html`.
