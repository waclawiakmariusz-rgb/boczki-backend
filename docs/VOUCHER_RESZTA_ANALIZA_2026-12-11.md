# Voucher 1700 zł u Ambasady — co system pokazuje po pierwszym użyciu (analiza 11.12.2026, tylko odczyt)

Rozmowa właściciela z Anną (Ambasada) 11.12 od 12:00; przypadek z ticketu #39. Niczego nie zmieniono.

## Co się stało (produkcja, czas polski)

| godzina | kto | co |
|---|---|---|
| 12:18:45 | Anna | dodała do cennika „endermologia — pojedynczy zabieg” za **1 zł** (cena-zaślepka) |
| 12:19:51 | Iza (sprzedawca), wpisała Anna | sprzedaż **endermologia 170 zł, płatność Portfel**, użyty zadatek DEP-1796737932120 (voucher 1700 zł, bon = 1) |
| 12:19:51 | system | voucher 1700 → **status WYKORZYSTANY**; nowy zadatek **DEP-REST-… 1530 zł**: `metoda = 'System'`, `cel = 'Reszta z: endermologia 10 zabiegów'`, **`data_wplaty = 11.12 12:19`, `pracownicy = NULL`, `bon = 0`** |

Mechanizm: `routes/sprzedaz.js` → `rozliczZadatek()`: przy częściowym użyciu oryginał jest zamykany, a reszta zapisywana jako NOWA wpłata
z datą „teraz”, metodą „System”, bez pracownika i bez znacznika bonu (INSERT nie przenosi `bon` ani `pracownicy`).

## Dlaczego Podsumowanie Dnia 11.12 jest niezrozumiałe

1. **Sprzedaż 170 zł z Portfela jest pomijana** (`pobierzTransakcjeZDnia`: `if (platnosc.includes('portfel')) return`). Iza nie ma
   endermologii ani w liście transakcji, ani w „Utargu według osób”. To zamierzone: pieniądze policzono 8.12 przy wpłacie (zasada MIX).
2. **Reszta 1530 zł jest pokazywana jako „+ Wpłata Zadatku (System)” tego dnia** — wiersz na liście, chip „wpłat zadatków”, w „Utargu
   według osób” jako **„Nieprzypisane” 1530 zł** (brak pracownika), w `total` dnia (metoda „system” nie wpada do żadnego kafla, ale
   liczy się do sumy i do procentów udziału osób). Nikt tego dnia nie wpłacił 1530 zł. Miesiąc, Rok i Pracownik pomijają metodę
   „system”; **Dzień nie** — jedyny widok z tą niespójnością.
3. **Reszta vouchera przestaje być voucherem**: `bon = 0` → nie ma plakietki BON w profilu, nie da się jej przepisać na inną osobę,
   kolejne użycia nie policzą się w „wykorzystano z voucherów” (nowy wiersz w Dniu/Miesiącu). Traci też osobę, która sprzedała voucher.

## Prośba Anny: przypisać do kosmetologa, który wykonuje

W bazie jest już poprawnie: `sprzedawca = Iza Izdebska`. Problem jest tylko w prezentacji: Dzień pomija Portfel, Miesiąc/Pracownik
wyłączają Portfel z przychodu (żeby nie liczyć tych samych pieniędzy dwa razy). Czyli praca wykonana z vouchera nie jest dziś widoczna
jako praca tej osoby nigdzie w Analizie.

## Propozycja (do decyzji właściciela, nic nie zrobione)

A. **Dzień pomija zadatki „System”** tak jak Miesiąc i Rok — jedna linia; znika fałszywa „wpłata 1530 zł” i „Nieprzypisane”.
B. **Reszta zadatku dziedziczy `bon` i `pracownicy`** z oryginału — voucher zostaje voucherem po pierwszym użyciu; czysta naprawa błędu.
C. **Dzień pokazuje zabiegi opłacone z Portfela** w liście (szarym, „Portfel · z vouchera”) i w „Utargu według osób” jako osobną
   pozycję „wykonane z portfela”, **poza** utargiem kasowym osoby i poza kaflami — pieniądze już były. To daje Annie przypisanie do
   kosmetologa bez podwójnego liczenia. Czy ma wchodzić do „razem” osoby — decyzja właściciela (księgowo nie powinno).
D. Opcjonalnie: cena „1 zł” w cenniku endermologii pojedynczej — do uporządkowania przez salon.

---

## Zrobione lokalnie 11.12 (punkty 1 i 2, polecenie właściciela „zrób 1 i 2 bo to porządkuje”)

- `routes/analityka.js` → `pobierzTransakcjeZDnia`: zadatki z metodą zawierającą „system” są pomijane (reszta po częściowym użyciu,
  scalenie). Dzień przestaje pokazywać fałszywą „+ Wpłata Zadatku (System)” i „Nieprzypisane” w utargu według osób.
- `routes/sprzedaz.js` → `rozliczZadatekAutomatycznie`: SELECT pobiera `pracownicy, bon`, a INSERT reszty je przenosi. Reszta vouchera
  zostaje voucherem (plakietka BON, przepisanie na inną osobę, liczenie w „wykorzystano z voucherów”) i zachowuje obsługę.
- Nie ruszone: scalanie zadatków (`merge_deposits` w `routes/klienci.js`) nadal zakłada wpis „System” bez bonu — scalenie kilku
  zadatków nie ma jednoznacznej odpowiedzi, czy wynik jest bonem. Punkt 3 (zabiegi z Portfela w Dniu przy kosmetologu) czeka na decyzję.
- Istniejące wpisy na produkcji (np. reszta 1530 zł u Ambasady, `bon = 0`, bez obsługi) nie zmieniają się same — salon może oznaczyć
  resztę jako bon w profilu klientki.

Testy: `tests/reszta-zadatku-i-dzien.test.js` (2). Próba: `narzedzia/proby/reszta-zadatku-dzien.json` (zasiew/sprzątanie
`skrypty/reszta-zadatku-*.js`; sprzedaż z Portfela robiona przez API serwera testowego). Przegląd: `proby-wyniki/PRZEGLAD_reszta-zadatku_2026-12-11.html`.
- Dopisek po pierwszej próbie: skoro reszta ma teraz `bon = 1` i dzisiejszą datę, liczenie voucherów (`policzVouchery`, wiersz w Dniu
  i Miesiącu) musi pomijać wpisy z metodą „System” w „sprzedano” — reszta to nie sprzedaż vouchera. Dodane do zapytania i testu.
