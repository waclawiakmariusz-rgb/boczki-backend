# Ticket #40 (Boczki, 15.12.2026) — prowizja dla osoby, która sprzedała voucher

## Zgłoszenie
Ania (recepcja), 15.12 14:46: „Była dzisiaj sprzedaż na bon na 1000 zł na klientkę, której nie ma w bazie (…) i trzeba go wprowadzić
tak, żeby sprzedaż była normalnie po połowie na obecne osoby pracujące i 3% dla Ani za sprzedaż”.
Właściciel: „w przypadku vouchera w Boczki na bok 3% dostaje osoba z recepcji, która to obsłużyła. To dotyczy tylko Boczki na bok.”

## Stan zastany (odczyt produkcji, tylko SELECT)
- Boczki nigdy nie oznaczyły vouchera jako bon (0 wpłat z `bon = 1`); wpłaty mają obsługę z 1–3 kosmetologów (DominikaD, Julia, Ola…),
  recepcja (Ania, Gosia) nie występuje w obsłudze. Voucher z ticketu nie był jeszcze wpisany.
- W kodzie nie było żadnej logiki prowizji. Podział „po połowie na obecne osoby” już działa: obsługa (pole „Pracownicy”) dzieli
  kwotę wpłaty po równo w Utargu według osób, w Miesiącu i w Pracowniku.

## Rozwiązanie
1. **Ustawienia zadatków (per salon):** nowe pole „🎁 Prowizja za sprzedaż vouchera (%)”, kolumna
   `Ustawienia_Zadatki.voucher_prowizja_procent` (ALTER … ADD COLUMN IF NOT EXISTS, domyślnie 0). 0 = wyłączone: nic nigdzie się nie
   pokazuje, więc inne salony nie widzą zmiany. Boczki ustawiają 3.
2. **Wpłata vouchera:** gdy procent > 0, w oknie 🎁 Voucher pojawia się pole „Sprzedał(a) voucher (prowizja 3%)” — lista osób jak
   przy obsłudze + zalogowana osoba, domyślnie zalogowana (recepcja wpisuje sama siebie). Zapis do `Zadatki.sprzedal` (nowa kolumna,
   ALTER IF NOT EXISTS). Obsługa (podział utargu) bez zmian — wpisuje się obie kosmetolożki.
3. **Profil:** wpis vouchera ma dopisek „🎁 sprzedał(a): Ania”. **Edycja zadatku:** to samo pole (tylko dla bonu i tylko przy
   procencie > 0), z opcją „nie wskazano”; `nowy_sprzedal` pominięty = bez zmian, pusty = wyczyść.
4. **Analiza:** `policzVouchery` (Dzień i Miesiąc) czyta procent salonu; gdy > 0 dolicza `prowizje: { procent, osoby: [{ osoba, n,
   suma, prowizja }] }` z voucherów (bon = 1, bez System/usuniętych/scalonych) pogrupowanych po `sprzedal`. Wiersz voucherów dostaje
   chip „prowizja 3% za sprzedaż: Ania 30,00 zł (1 voucher za 1 000,00 zł)”; vouchery bez wskazanej osoby mają chip „bez wskazanej
   osoby”, żeby było widać, że ktoś zapomniał wybrać. Utarg, kafle i Pracownik bez zmian.

## Pliki
- `routes/ustawienia_zadatki.js` (kolumna, GET/POST), `routes/klienci.js` (kolumna `sprzedal`, INSERT, EDIT_FULL, portfel),
  `routes/analityka.js` (`policzVouchery`), `public/index.html` (ustawienia, formularz wpłaty, edycja, profil, `an_voucheryHtml`,
  pomocnicze `uz_voucherProwizja/uz_listaOsobDoVouchera/wypelnijSprzedalSelect/dep_ustawSprzedal/de_ustawSprzedal`).
- Testy `tests/ticket-40-voucher-prowizja.test.js` (11) + 4 asercje zaktualizowane (ostatni parametr INSERT to teraz `sprzedal`).
- Próba `narzedzia/proby/ticket-40-voucher-prowizja.json` (zasiew `skrypty/ticket-40-zasiew.js` włącza 3% w demo-test, sprzątanie
  wyłącza i usuwa vouchery „PRÓBA40 …”). Przegląd `proby-wyniki/PRZEGLAD_ticket-40_2026-12-15.html`.

## Po wdrożeniu (do zrobienia przez salon / właściciela)
- Boczki: Administracja → Ustawienia zadatków → „Prowizja za sprzedaż vouchera” = 3 → Zapisz (ja nie zapisuję na produkcji).
- Voucher z ticketu: dodać klientkę do bazy (Klienci → Dodaj), w jej profilu „🎁 Voucher” 1000 zł, obsługa = obie obecne
  kosmetolożki, „Sprzedał(a)” = Ania. Prowizja pokaże się w Analiza → Dzień i Miesiąc.
- Wdrożenie: 2 kolumny dodawane przy starcie (IF NOT EXISTS), bez migracji ręcznych.
