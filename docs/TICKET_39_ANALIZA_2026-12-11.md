# Ticket #39 (Ambasada Urody, Anna Małkus) — analiza od początku wprowadzania danych (11.12.2026)

Wyłącznie odczyt produkcji (SELECT) + kod. Niczego nie zmieniono. Przygotowane przed spotkaniem wideo z Anną (piątek 11.12, 12:00–14:00).

## Werdykt

Komunikat „Brak środków do wykorzystania w tym trybie” brał się z **pamięci podręcznej modułu Sprzedaż**, która nie znała
świeżo wpłaconego zadatku. Dane klientki i zadatku w bazie były od początku poprawne (1700 zł, AKTYWNY, przypisany do ID 1052).
Znacznik bonu nie ma na to wpływu (saldo liczy wszystkie aktywne wpłaty). Każda kolejna próba Anny zaczynała się od **nowej
wpłaty**, więc trafiała w ten sam mechanizm. Sugerowany przycisk „Odśwież” w Sprzedaży odświeża historię sprzedaży, nie pamięć
klientów i zadatków — nie mógł pomóc. Pomagało wyłącznie przeładowanie strony po >10 min albo dodanie/edycja klienta.

## Chronologia 8.12.2026 (czas polski)

| godzina | kto | co | skutek dla pamięci Sprzedaży |
|---|---|---|---|
| 13:30, 14:35 | system | sesja wygasła (ponowne logowanie) | — |
| 14:36–14:43 | Anna | 9 klientek dodanych + 9 wpłat zadatków, **wszystkie jako bon podarunkowy** | każde dodanie klientki odświeża pamięć; wpłata NIE |
| 14:49:27 | Anna | dodanie klientki katarzyna grochowska (ID 1052) | pamięć odświeżona (klientka tak, zadatku jeszcze nie ma) |
| 14:52:12 | Anna | wpłata 1700 zł gotówką, cel „endermologia 10 zabiegów”, **bon = 1** | **pamięć bez zmian → saldo klientki w Sprzedaży = 0** |
| 14:53:45 | Anna | edycja zadatku (kwota i status bez zmian) | — |
| ~14:55 | Anna | Sprzedaż → klientka → endermologia → płatność Zadatek/Portfel → komunikat | saldo 0 → „Brak środków” |
| 14:59:21 | Anna | zgłoszenie #39 „rozliczanie sprzedazy - bon” | — |
| 15:06–15:07 | Anna | edycja zabiegu „endermologia” w cenniku (2×) | — |
| 15:47, 15:58 | właściciel | odpowiedź: F5 / „odśwież” w profilu | — |
| 17:19 | Anna | „nadal nie działa”, opis kroków | brak śladu przeładowania strony |
| 17:25 | właściciel | instrukcja z zieloną ramką Portfel i „Użyj zaznaczonych” | — |
| 17:26:49 | Anna | dodanie klientki zuzanna antoniak | **od tej chwili pamięć znała zadatek 1700 zł** |
| 17:27:40 | Anna | sprzedaż dla grochowskiej: **Manicure hybrydowy 140 zł, gotówka** (sprzedawca Iza) — nie endermologia, nie z zadatku | — |
| 17:34:47 | Anna | **test na sobie**: wpłata 3000 zł „sirion” jako bon na klientkę „Anna Małkus” | pamięć znów nie zna nowej wpłaty → ten sam komunikat |
| 20:37 | Estelio | wdrożenie łatki 0ec3f2c | — |
| 9.12–11.12 | Anna | tylko wpisy w tickecie (spotkanie); **żadnej próby sprzedaży z zadatku po wdrożeniu** | — |

Stan dziś: zadatek 1700 zł nadal AKTYWNY, sprzedaż endermologii nie została wpisana; testowy zadatek 3000 zł na „Anna Małkus” nadal AKTYWNY.

## Mechanizm (kod)

- Sprzedaż trzyma klientów i aktywne zadatki w `window.wszyscyKlienciDane` / `window.aktywneZadatkiGlobalne` (`zaladujListeKlientow`).
  Pamięć w RAM ma pierwszeństwo i **nie wygasa do przeładowania strony**; kopia w sessionStorage ma TTL 10 min i przeżywa F5.
- Odświeżenie wymuszają tylko: dodanie klienta, edycja klienta, zużycie zadatku w sprzedaży. **Wpłata zadatku nie wymuszała** (do 8.12).
- `sprawdzSaldoKlienta` sumuje zadatki z pamięci po ID klientki; `weryfikujZadatek` przy metodzie Zadatek/Portfel bez zaznaczonego
  zadatku bierze to saldo i przy 0 pokazuje „Brak środków do wykorzystania w tym trybie”.
- Łatka 0ec3f2c (na produkcji od 8.12 20:37): wpłata/zarządzanie zadatkiem wymusza odświeżenie pamięci; gdy pamięć nie zna
  zadatków rozpoznanej klientki, Sprzedaż dopytuje serwer (`get_wallet`, raz na minutę na klientkę).
- **Luka, która zostaje:** drugie stanowisko. Klientka dodana na komputerze A nie jest znana pamięci RAM komputera B, dopóki tam
  nie przeładuje się strony (a dopytanie działa tylko dla rozpoznanej klientki). Nowy zadatek dla znanej klientki już się dopyta.

## Znaleziska poboczne (do omówienia z Anną)

1. **Wszystkie 11 wpłat z 8.12 i 15 z 18 aktywnych zadatków Ambasady (11 348 zł) mają znacznik „bon podarunkowy”.** Checkbox
   w formularzie jest domyślnie odznaczony i zerowany przy każdym otwarciu, więc Anna zaznaczała go sama. Cele („makijaż
   permanentny”, „endermologia 10 zabiegów”) wskazują na zaliczki na zabiegi, nie na bony. Skutek: takie zadatki można przepisać
   na inną osobę, a raporty bonów są zafałszowane. Znacznik da się cofnąć w profilu klientki (akcja „Oznacz jako bon” działa
   w obie strony) — robi to salon.
2. Ambasada użyła płatności z Portfela **tylko raz** (20.11, 100 zł). Recepcja nie zna ścieżki zadatek → sprzedaż; stąd prośba
   o spotkanie, a nie tylko o poprawkę.
3. Sprzedaż z 17:27 (manicure 140 zł gotówką na tę klientkę) — nie wiadomo, czy to prawdziwa wizyta, czy próba. Do zapytania.
4. Testowy zadatek 3000 zł na „Anna Małkus” — do usunięcia przez salon.

## Poprawna ścieżka (na spotkanie)

Sprzedaż → wpisać nazwisko i **kliknąć klientkę z podpowiedzi** → dodać pozycję (zabieg + wariant, pojawia się cena) → w zielonej
ramce „Portfel klienta” zaznaczyć zadatek → „Użyj zaznaczonych” → pozycja dzieli się na „Zadatek/Portfel” i dopłatę (jeśli cena
jest wyższa). „Użyj zaznaczonych” kliknięte **przed** dodaniem pozycji daje inny komunikat („Najpierw uzupełnij pozycje…”).
