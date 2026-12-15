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

## Dopisek 15.12 ~15:40 (właściciel: „Ania wprowadziła voucher, ale nie widzę tego nigdzie w analizie, pracowniku”)
Odczyt produkcji: Boczki ustawiły 3% (16:26), Ania wpisała voucher 1000 zł (bon, obsługa DominikaD + Julia, sprzedał(a) Ania).
Serwer dla Dnia 15.12 i dla grudnia zwraca prawidłowo „sprzedano 1 voucher za 1000 zł” + „prowizja 3%: Ania 30 zł” (chipy w Dniu
i Miesiącu; jeśli ich nie widać — odświeżyć panel Ctrl+F5). Brakowało **Pracownika**: listę buduje ranking z utargu, a recepcja utargu nie ma.
- `get_stats`: po policzeniu statystyk `policzVouchery` dla miesiąca → `stats.vouchery`; każda osoba z `prowizje.osoby` dostaje
  `employeeDetails[osoba].vouchery = { n, suma, prowizja, procent }`; osoba bez utargu = `initEmp` + `tylkoVouchery: true`
  (poza `rankingPracownikow` i wykresem).
- Panel: lista `an_employeeSelect` dopisuje osoby „tylko vouchery” jako „Imię (vouchery)”; kafel `an_emp-vouchery-card`
  („🎁 Prowizja za vouchery”: kwota prowizji, „N voucherów za X · prowizja P%”) widoczny tylko, gdy osoba sprzedała voucher.
- Test: `get_stats` z atrapą (Ania poza rankingiem, z voucherami); próba: krok t09 w widoku Pracownik. 110/1661, próba 0 FAIL/9.

## Dopisek 15.12 ~16:30 — Panel Magdy (właściciel: „czy Magda będzie to widziała? tylko nic jej tam nie zepsuj!”)
Panel Magdy (`routes/magda.js`, `public/magda.html`, tylko tenant Boczków, własne hasło MAGDA_HASLO) pokazywał voucher jak zwykłą wpłatę
1000 zł z obsługą DominikaD i Julia. Zmiana czysto dodatkowa:
- `GET /api/magda/zadatki`: najpierw procent z `Ustawienia_Zadatki`, potem lista jak dotąd + `bon`, `sprzedal`, `prowizja` (tylko bon ze
  wskazaną osobą, procent > 0, bez USUNIĘTY i metody System) i `prowizja_procent` w odpowiedzi. Stare pola i kolejność bez zmian.
- `magda.html`: dopisek „🎁 voucher · sprzedał(a): Ania · prowizja 3%: 30,00 zł” pod celem wpłaty; w szczegółach wiersze „Voucher” i
  „Prowizja za sprzedaż”; pod kafelkami „Rozliczenia per osoba” osobny blok „Prowizje za sprzedaż voucherów (P%)” — tylko rozliczone,
  jak reszta sekcji, ukryty przy 0% i na zakładce Detal (`renderVoucherProwizje()` wołane z `renderSprzedawcy`, także przy pustej sekcji).
  Kwoty sprzedawców (podział 1000 zł po 500) nietknięte.
- Narzędzie prób: `"magdaLogin": true` (tylko test; MAGDA_HASLO z `.env.test` → `/api/magda/login` → localStorage `magda_token`).
  `.env.test` miał puste MAGDA_HASLO — ustawione lokalnie próbne hasło (plik ignorowany przez git).
- Testy `tests/magda-voucher-prowizja.test.js` (6; panel nie miał dotąd żadnych). Próba `narzedzia/proby/magda-voucher-prowizja.json`
  (zasiew `skrypty/magda-voucher-zasiew.js` wstawia do PUSTEGO salonu Boczków w bazie izolowanej 3% + voucher + zadatek, sprzątanie
  usuwa i zeruje procent): 0 FAIL, 4 zrzuty. Przegląd `proby-wyniki/PRZEGLAD_magda-voucher_2026-12-15.html`. 111/1667.
