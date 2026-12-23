# Ticket #36 (Boczki, Ania, 4.12.2026 17:30) — „Zbyt duży zadatek” 757,50 zł u Anny Lehmann — analiza (bez zmian)

**Zgłoszenie (kategoria: błąd, pilność: wysoka):** „U pani Anny Lehmann wisi od maja zadatek na kwotę 757.50 zł, który raczej był już
rozliczony. Czy to błąd w systemie?”

**Odpowiedź w jednym zdaniu:** zadatek BYŁ wykorzystany 11.05.2026 (sprzedaż lipolizy zapłacona „z Portfela” wskazuje dokładnie
ten zadatek), ale jego status nie przeskoczył z AKTYWNY na WYKORZYSTANY — to pozostałość po błędzie z maja, naprawionym w kodzie
25.06.2026; dziś to wymaga jednorazowej korekty statusu (NIE przycisku „Usuń”).

**WYKONANE 4.12.2026 18:03:56 (czas salonu), za zgodą właściciela „tak, jako wykorzystany”:** jeden UPDATE (DEP-1778221940872 AKTYWNY → WYKORZYSTANY, affectedRows 1, w transakcji) + jeden wpis w Logi (akcja KOREKTA ZADATKU, pracownik Admin, id 16a1a914-7fa7-4898-853c-40c9f04e31a7) pełnym zdaniem. Odczyt po: status WYKORZYSTANY; w portfelu klientki zostały tylko zasadne zadatki z 28.11. Skrypt: scratchpad prod-ticket-36-korekta.js, wynik ticket-36-korekta-wynik.txt. Zadatek Krzemińskiej (150 zł) NIE ruszany — czeka na potwierdzenie salonu.

Analiza poniżej = odczyt produkcji (SELECT) 4.12.2026 ok. 21:00 oraz historia git (stan sprzed korekty).

## 1. Co jest w bazie (salon boczki-salon-glowny-001)

**Karta klientki:** ID 1216, założona 8.05.2026 06:31 przez Anię jako „Anna uzupelnicnaziwsko” (placeholder), 11.05 14:22
Admin zmienił nazwę na „Anna Lehmann”.

**Zadatek:** `DEP-1778221940872`, wpłata 8.05.2026 06:32:20, 757,50 zł, metoda „booksy”, cel „lipoliza iniekcyjna”,
obsługa DominikaD, **status AKTYWNY**, id_klienta 1216, klient „Anna Lehmann”. Dziennik z 8.05 zapisał go pod starą nazwą
(„Klient: Anna uzupelnicnaziwsko”).

**Sprzedaż 11.05.2026 16:12:17** (multi, 4 pozycje, sprzedawca Ola, wpisała Ania):

| pozycja | zabieg | kwota | płatność | id_zadatku |
|---|---|---|---|---|
| …-1 | Lipoliza iniekcyjna 40 ml 1x | 757,50 | **Portfel** | **DEP-1778221940872** |
| …-2 | Lipoliza iniekcyjna Dopłata | 757,50 | TubaPay | — |
| …-3 | Presoterapia 1x | 109,00 | TubaPay | — |
| …-4 | Adipologie 2 obszary 4x | 3956,00 | TubaPay | — |

Czyli lipoliza za 1515 zł = 757,50 z zadatku + 757,50 dopłaty. Klientka zapłaciła w całości. W Dzienniku jest „MULTI-SPRZEDAŻ |
4 pozycji”, ale **nie ma wpisu „UŻYCIE ZADATKU”** — a 26 sekund później (16:12:43) sprzedaż Adama Obiegłego taki wpis dostała.
Zadatek nie został więc oznaczony przez system, choć sprzedaż go „zużyła”.

Później u tej klientki wszystko działało poprawnie: zadatek 230 zł (1.10) → WYKORZYSTANY 19.10 z wpisem „UŻYCIE ZADATKU”;
dwa zadatki po 109,50 zł z 28.11 są AKTYWNE zasadnie (Ergolift jeszcze nie zrobiony).

## 2. Dlaczego system tego nie oznaczył (kod z 11.05.2026)

Rozliczenie robi `rozliczZadatekAutomatycznie` w `routes/sprzedaz.js`: szuka AKTYWNYCH zadatków klientki, a potem
ustawia WYKORZYSTANY tylko tym, które recepcja wskazała (`depositId`). Jeśli SELECT nic nie znajdzie, funkcja **cicho
kończy** (`if (err || !rows.length) return callback()`), bez wpisu do Dziennika.

Wersje tego dnia:
- do 16:46 (gdy robiono sprzedaż) warunek: `id_klienta = ? OR LOWER(klient) = LOWER(?)`,
- commit `82ddf26` 11.05 16:46 „Zadatki: identyfikacja klienta WYŁĄCZNIE po id_klienta gdy go znamy” — już po sprzedaży,
- commit `5cee48a` 25.06 „rozlicz jawnie wybrany depositId niezależnie od id_klienta” — po incydencie Wiśniewskiej 17.06
  (ten sam objaw: zadatek z pustym id_klienta został AKTYWNY mimo sprzedaży Portfel + Dopłata). **Od 25.06 wskazany przez
  recepcję zadatek jest rozliczany zawsze, nawet gdy id_klienta/nazwa nie pasują.**

Z danymi, jakie są dziś (id_klienta 1216, nazwa „Anna Lehmann”), kod z 11.05 by zadziałał — więc 11.05 o 16:12 rekord zadatku
musiał wyglądać inaczej: najpewniej **bez id_klienta i ze starą nazwą „Anna uzupelnicnaziwsko”** (wpłata była 46 s po założeniu
karty-placeholdera; zmiana nazwy karty NIE przepisuje nazwy w zadatkach — ani wtedy, ani dziś; w bazie 57 zadatków Boczków ma inną
nazwę niż karta). Kto i kiedy później uzupełnił id_klienta i nazwę w tym zadatku — Dziennik nie wie (brak wpisów PODPIĘCIE /
PRZEPISANIE / EDYCJA dla tego ID; prawdopodobnie ręczna poprawka w bazie w maju, gdy przy okazji powstał commit `82ddf26`).
Dokładnego mechanizmu nie da się już odtworzyć ze 100% pewnością; pewne jest, że to przypadek sprzed naprawy z 25.06 i że
dziś się nie powtarza (sprawdzone: patrz §3).

## 3. Skala — czy są inne takie przypadki

Zapytanie: sprzedaże Portfel/Zadatek (AKTYWNE), których `id_zadatku` wskazuje zadatek nadal AKTYWNY — **wszystkie salony**:

| salon | sprzedaż | klientka | kwota sprzedaży | zadatek | ocena |
|---|---|---|---|---|---|
| Boczki | 11.05.2026 Lipoliza | Anna Lehmann | 757,50 Portfel | DEP-1778221940872, 757,50, AKTYWNY | **ten ticket** |
| Boczki | 8.10.2026 Konsultacja | Małgorzata Krzemińska | **0,00** Portfel | DEP-1791379438736, 150 zł Blik 7.10, AKTYWNY | inna przyczyna: pozycja za 0 zł nie uruchamia rozliczenia (`parseFloat(p.kwota) > 0`); 150 zł wisi w portfelu, choć paragon 8.10 (konsultacja 0 + Endermologia 375 gotówka + strój 25) sugeruje, że miały być zużyte — do potwierdzenia z Gosią/Julią |

Poza tym u Boczków: 71 AKTYWNYCH zadatków (15 096,59 zł), z czego 29 starszych niż 60 dni (6 008,20 zł) — to niemal wyłącznie
„ręczne dodanie … nieobecność na wizycie … do wykorzystania” wpisywane przez Olę (celowe kredyty), 2 „Reszta z:” i kilka
zwykłych wpłat; tylko zadatek Lehmann jest użyty w sprzedaży. Zadatków bez id_klienta: 0 (dziś).

Statusy zadatków Boczków: WYKORZYSTANY 963 (246 740 zł), PRZEPADŁ 85, USUNIĘTY 22, ZWRÓCONY 11, AKTYWNY 71.

## 4. Wpływ na raporty i ryzyko

- **Utarg nie jest zawyżony ani zaniżony.** Raporty liczą wpłaty zadatków po `status NOT IN (USUNIĘTY, SCALONY)`, więc
  AKTYWNY i WYKORZYSTANY dają ten sam przychód (757,50 w maju, przy wpłacie). Pozycja Portfel w sprzedaży jest pomijana.
- **Ryzyko:** portfel klientki pokazuje 757,50 zł „dostępne”, a ekran Sprzedaży zaproponuje je przy następnym rachunku
  („UŻYJ ZAZNACZONYCH”) — czyli zabieg za darmo, jeśli nikt nie zauważy. Suma „aktywnych zadatków” salonu jest o 757,50 zł za duża.

## 5. Co zrobić (po decyzji właściciela)

1. **Jedna korekta statusu:** `DEP-1778221940872` → `WYKORZYSTANY` + wpis w Dzienniku pełnym zdaniem (np. „Zadatek 757,50 zł
   Anny Lehmann z 8.05.2026 oznaczono jako wykorzystany: zużyty w sprzedaży 202605111612171-1 z 11.05.2026 (lipoliza), status
   nie zapisał się przez błąd naprawiony 25.06.2026”). Zapis na produkcji — wyłącznie po „tak”:
   ```sql
   UPDATE Zadatki SET status = 'WYKORZYSTANY' WHERE tenant_id = 'boczki-salon-glowny-001' AND id = 'DEP-1778221940872' AND status = 'AKTYWNY';
   ```
   Recepcja NIE ma w profilu przycisku na WYKORZYSTANY (edycja zadatku zmienia kwotę/cel/metodę/datę; „Rozlicz” daje tylko
   Kara / Zwrot / Usuń). **Nie wolno** użyć „Usuń” — USUNIĘTY wypadłby z przychodu maja (−757,50 zł), a „Kara” zakłamałaby
   statystykę przepadków.
2. **Krzemińska 150 zł:** zapytać salon, czy 150 zł z 7.10 zostało zużyte na wizycie 8.10; jeśli tak — ta sama korekta.
3. Odpowiedź w tickecie pisze właściciel.

## 6. Zabezpieczenia na przyszłość (propozycje, nic nie zbudowane)

- **Kontrola „Do sprawdzenia”:** zadatek AKTYWNY, na który wskazuje AKTYWNA sprzedaż z Portfela — dokładnie zapytanie z §3;
  dziś wyłapałoby oba przypadki automatycznie.
- **Pozycja Portfel za 0 zł z podpiętym zadatkiem** — ostrzeżenie przy zapisie („zadatek nie zostanie rozliczony, bo pozycja ma 0 zł”).
- **Ręczne „Oznacz jako wykorzystany”** dla managera (z powodem, wpis w Dzienniku) — dziś brak takiej ścieżki.
- (Poboczne, poza ticketem) anonimizacja RODO robi `UPDATE Zadatki SET … uwagi = CONCAT(…)`, a kolumny `uwagi` w Zadatki nie
  ma — ta gałąź padnie przy pierwszej anonimizacji klientki z aktywnym zadatkiem; sprawdzić osobno.

## Pliki
Odczyty z produkcji: scratchpad `prod-ticket-36-lehmann.js`, `prod-ticket-36-skala.js`, `prod-ticket-36-logi.js` i ich wyniki
`ticket-36-*.txt` (katalog sesji). Kod: `routes/sprzedaz.js` (`rozliczZadatekAutomatycznie`, ~336–400), `routes/klienci.js`
(`manage_deposit` EDIT_FULL/KARA/ZWROT/USUN ~800–870, `ds_przypisz_zadatek` ~1362).
