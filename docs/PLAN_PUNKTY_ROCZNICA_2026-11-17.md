# Punkty Klubu: wygasanie rok po dołączeniu + 30-dniowe ostrzeżenie

Plan, nic nie zbudowane. Zadanie na weekend, razem z blokadą powtórzonego e-maila.
Data sporządzenia: 17.11.2026. Wszystkie liczby z odczytu bazy produkcyjnej z tego dnia.

---

## 1. Streszczenie

Dziś punkty wszystkich kasują się 1 stycznia. Zmiana polega na tym, że każda klientka dostaje własną datę,
wyznaczoną na rok od dołączenia do Klubu, a przez ostatnie 30 dni przed tą datą widzi stałe ostrzeżenie
w aplikacji, słyszy je od recepcji i dostaje powiadomienia.

Danych do tego nie brakuje. Data dołączenia jest zapisana dla wszystkich 74 kont i nie jest nadpisywana przy
ponownej aktywacji. Zmiana jest zamknięta w jednym pliku serwera i trzech miejscach na ekranach.

**Termin nieprzekraczalny: 31 grudnia 2026.** Dzisiejsze ustawienie ma zapisany rok 2026 jako ostatni wykonany
reset, więc kasowanie całemu salonowi odpali się przy pierwszym przebiegu po północy 1 stycznia.

---

## 2. Dlaczego rocznica, a nie 1 stycznia

| Fakt z bazy, 17.11.2026 | Wartość |
|---|---|
| Konta Klubu | 74, wszystkie aktywne |
| Najstarsze konto | 10.07.2026 |
| Kont z dodatnim saldem | 73 |
| Punktów w obiegu | 14 343 |
| Mediana salda | 104 pkt |
| Najtańsza nagroda | 150 pkt, henna brwi |
| Stać już na nagrodę | 31 kont z 73 |
| Zapisanych po 1.10.2026 | 29 kont, 5696 pkt |
| Odbiory nagród | wrzesień 4, październik 4, listopad 8 |

Typowa klientka jest 46 punktów, czyli jakieś 460 zł zakupów, przed pierwszą nagrodą. Skasowanie 1 stycznia
zabiera jej cały wysiłek, zanim cokolwiek dostała. 29 kont na 74 straciłoby punkty po sześciu do trzynastu
tygodni od zapisania się. Pętla „zbieram, odbieram, wracam” dopiero się domyka, bo pierwszy odbiór był we
wrześniu, a w listopadzie było ich osiem.

Przy rocznicach terminy rozkładają się na cały rok, w tym na styczeń, luty i letni zastój, czyli tam, gdzie
salon naprawdę potrzebuje ruchu. Grudzień i tak jest pełny, a godzin w fotelu nie da się rozciągnąć.

---

## 3. Stan obecny w kodzie

| Co | Gdzie | Zachowanie dziś |
|---|---|---|
| Kasowanie | `routes/lojalnosc.js:1275` `tickResetRoczny` | raz w roku, całym salonem naraz |
| Wpis wygaśnięcia | `routes/lojalnosc.js:1296` | `WYGASNIECIE`, sygnatura `WYGAS@<rok>@<id_klienta>` |
| Ochrona przed dublem | `UNIQUE uk_ref (tenant_id, zrodlo, ref_id)` na `Lojalnosc_Punkty` | baza fizycznie nie przyjmie drugiego wpisu |
| Claim per salon | `ostatni_reset_rok` w `Lojalnosc_Ustawienia` | jedna instancja wygrywa, druga odpada |
| Data ważności dla apki | `routes/lojalnosc.js:2829` `punkty_do` | sztywno `<rok>-12-31` |
| Filtr historii | `routes/lojalnosc.js:2703` i `:2795` | ucina historię do 1 stycznia bieżącego roku |
| Zapis ustawień | `routes/lojalnosc.js:1723`, pułapka w `:1736` | przy pierwszym włączeniu ustawia rok bieżący |
| Przełącznik w panelu | `public/index.html:8773` i opis `:8776` | checkbox „Punkty kasują się na koniec roku” |
| Teksty w apce | `public/klub.html:1492` zasady, `:1503` FAQ | „ważne do 31 grudnia”, „1 stycznia naliczają się od nowa” |
| Silnik automatów | `routes/lojalnosc.js:1259` `tickAutomaty` | raz dziennie, atomowy claim `ostatni_bieg = CURDATE()` |
| Typy automatów | `routes/lojalnosc.js:1109` | URODZINY, WINBACK, ROCZNICA, PROG_NAGRODY, AWANS |
| Dziennik wysyłek | `Lojalnosc_Automaty_Log`, `UNIQUE(tenant, automat_id, id_klienta, ref)` | deduplikacja powiadomień |

Dwie rzeczy, na których cały plan się opiera, i obie są sprawdzone:

1. `Lojalnosc_Konta.created_at` jest wypełnione dla wszystkich 74 kont i **nie jest nadpisywane** przy ponownej
   aktywacji, bo zapis podmienia tylko telefon, PIN, status i zgodę.
2. `zgoda_regulamin_at` **nie nadaje się** na datę dołączenia, bo ustawia się na teraz przy każdej aktywacji.
   Sześć kont na 74 ma ją już inną niż datę założenia.

**Uwaga nazewnicza:** typ automatu `ROCZNICA` jest już zajęty i oznacza rocznicę pierwszej wizyty, a nie
dołączenia do Klubu. Nowy typ musi nazywać się inaczej, proponuję `WYGASANIE`.

---

## 4. Zasada docelowa

1. Data dołączenia to `Lojalnosc_Konta.created_at`. Rocznica to ta sama data w kolejnym roku.
2. **ROZSTRZYGNIĘTE 17.11 przez właściciela: rocznica zeruje CAŁE saldo, nie podskubuje pojedynczych punktów.**
   W dniu rocznicy saldo zebrane **przed** rocznicą schodzi do zera jednym wpisem `WYGASNIECIE`. Punkty
   naliczone tego dnia i później zostają i zaczynają nowy dwunastomiesięczny sezon.
3. Brak konta Klubu oznacza brak daty dołączenia, więc **nic nie wygasa**. Dziś dotyczy to jednej kartoteki,
   Jarosław Trawicki, numer 1295, saldo zero, punkty z pierwszego dnia Klubu wyzerowane korektą.
4. Przez ostatnie 30 dni sezonu klientka widzi stałe ostrzeżenie w aplikacji, a recepcja widzi je w kartotece.
5. Klientka nigdy nie ogląda ujemnej linii „minus 180 wygasło”. To zasada przyjęta przy obecnym resecie i
   zostaje bez zmian: historia pokazuje bieżący sezon, saldo pozostaje prawdziwe.
6. Wybór zasady należy do salonu, bo Estelio idzie do innych klientów. Przełącznik staje się trójstanowy:
   bez kasowania, 1 stycznia, rocznica dołączenia.

---

## 5. Plan wdrożenia

### Paczka A — mechanizm wygasania

| | |
|---|---|
| Cel | każde konto zeruje się w swoją rocznicę, raz |
| Czas | 2–3 h |
| Ryzyko | przedwczesne skasowanie przy włączaniu zasady — zdejmowane regułą karencji z punktu 4 |

1. `reset_roczny` jest typu TINYINT, więc trzeci stan mieści się bez migracji: `0` bez kasowania,
   `1` dotychczasowe 1 stycznia, `2` rocznica. Istniejące salony zostają na `1`, czyli zero zmian dla nich.
2. Nowy przebieg obok `tickResetRoczny`, wołany z `tickHarmonogramu`, raz dziennie na salon, z takim samym
   atomowym claimem jak `tickAutomaty`. Wyszukuje konta, w których `created_at` ma dziś lub wcześniej
   rocznicę, a w księdze nie ma jeszcze wpisu dla tego sezonu.
3. **Nie trzeba nowej kolumny na stan.** Sygnatura `WYGAS@<rok>@<id_klienta>` plus istniejący klucz unikalny
   sprawiają, że drugi wpis dla tego samego konta i roku fizycznie się nie zapisze. Serwer może się restartować,
   przebieg może ruszyć dwa razy, wynik jest ten sam.
4. **Karencja przy włączaniu.** W chwili przestawienia salonu na tryb rocznicowy zapisujemy datę włączenia.
   Żadne konto nie może zostać skasowane wcześniej niż 30 dni po tej dacie. Bez tego przestawienie zasady
   w lipcu 2027 skasowałoby od ręki każdego, kto ma rocznicę za sobą, i to bez ostrzeżenia.
5. 29 lutego: rocznica w latach nieprzestępnych wypada 28 lutego. Dziś nikogo to nie dotyczy, ale zasada
   musi być nazwana, bo inaczej taka kartoteka nie zeruje się nigdy.
6. Zegar bazy chodzi w czasie UTC, godzinę do dwóch za nami. Porównujemy same daty, a przebieg dzienny
   nie może startować tuż po północy.

### Paczka B — co widzi klientka przez 30 dni

| | |
|---|---|
| Cel | nikt nie traci punktów, nie wiedząc o tym |
| Czas | 2–3 h |
| Ryzyko | zmęczenie komunikatem — ograniczone tym, że okno trwa raz w roku |

1. `punkty_do` przestaje być sztywnym 31 grudnia i w trybie rocznicowym zwraca datę tej klientki.
   Apka już renderuje to pole jako datę, więc napis zmienia się sam.
2. **Stałe ostrzeżenie na karcie punktów przez ostatnie 30 dni.** Liczone z `punkty_do`, bez żadnego zadania
   w tle, więc działa nawet przy wyłączonych powiadomieniach. Treść mówi, ile zostało dni, ile ma punktów
   i co może za nie wziąć, na przykład: „Twoje punkty wygasają za 12 dni, 10 lipca. Masz 240 pkt, bon na
   100 zł kosztuje 350 — brakuje 110.”
3. Filtr historii przestaje ciąć do 1 stycznia i tnie do początku bieżącego sezonu klientki.
4. Teksty „Jak zbierać punkty” i FAQ w `public/klub.html` przestają mówić o 1 stycznia i o końcu roku.
   Trzy zdania do przepisania w zależności od trybu.
5. Po zerowaniu apka nadal nie pokazuje wpisu `WYGASNIECIE`.

### Paczka C — powiadomienia i recepcja

| | |
|---|---|
| Cel | ostrzeżenie dociera także do tych, które nie otwierają apki |
| Czas | 1–2 h |
| Ryzyko | brak — powiadomienia są dodatkiem, nie jedynym kanałem |

1. Nowy typ automatu `WYGASANIE`, wpięty w istniejący silnik. Wysyłka na 30, 7 i 1 dzień przed rocznicą,
   deduplikowana dziennikiem po sygnaturach w rodzaju `W30@<rok>`, `W7@<rok>`, `W1@<rok>`.
   Automat wysyła wyłącznie do kont, które mają co tracić, czyli z dodatnim saldem.
2. Przełącznik dla salonu, jak przy pozostałych pięciu automatach, i możliwość wyłączenia.
3. **Kafel Klubu w kartotece klientki** w panelu, `public/index.html:8372`, dostaje linię z datą wygaśnięcia
   i liczbą dni. Recepcja mówi to przy ladzie, a to w salonie jest najmocniejszy kanał ze wszystkich.
4. Powiadomienie nie zastępuje stałego ostrzeżenia z paczki B. Push bywa zablokowany, a baner widać zawsze.

### Paczka D — przestawienie Boczków i komunikat

| | |
|---|---|
| Cel | przejść na nową zasadę przed 1 stycznia i ogłosić to jako dobrą wiadomość |
| Czas | 15 min plus treść kampanii |

1. Przestawić Boczki na tryb rocznicowy. Pierwsze wygaszenie wypada wtedy 10.07.2027, czyli jest osiem
   miesięcy spokoju i czas na to, żeby ludzie zdążyli odebrać pierwszą nagrodę.
2. Ogłosić zmianę kampanią w Klubie. To zmiana na korzyść klientki, w dodatku zanim kogokolwiek ugryzła,
   więc jest to darmowy gest i sam w sobie dobry grudniowy komunikat. Apka mówiła dotąd „ważne do 31 grudnia”,
   więc klientki to widziały i zauważą różnicę.
3. Gdyby weekend nie wystarczył, jest bezpiecznik: odznaczenie przełącznika w ustawieniach Klubu wstrzymuje
   kasowanie 1 stycznia bez żadnego kodu. **Uwaga na pułapkę:** włączenie go z powrotem już w 2027 roku
   nie cofa licznika i kasowanie ruszy tego samego dnia, a nie w kolejny Nowy Rok. Tak jest dziś napisane
   w `routes/lojalnosc.js:1736` i przy okazji tej pracy należy to naprawić.

---

## 6. Ryzyka

| Ryzyko | Ograniczenie |
|---|---|
| Podwójne skasowanie salda | klucz unikalny na księdze, drugi wpis się nie zapisze |
| Skasowanie bez ostrzeżenia przy włączaniu zasady | karencja 30 dni od przestawienia trybu |
| Klientka nie zauważy ostrzeżenia | trzy kanały: stały baner w apce, powiadomienia, recepcja w kartotece |
| Rozjazd dev i produkcji na wspólnej bazie | atomowy claim dzienny, jak w automatach |
| Przesunięcie o dzień przez czas UTC | porównanie po dacie, przebieg nie startuje o północy |
| Punkty bez konta Klubu | nazwana zasada: brak konta to brak wygasania, plus kontrola, czy takie kartoteki nie przybywają |
| Niespójność z poziomami | poziomy liczą się z wydatków w roku kalendarzowym i zostają bez zmian; do świadomej akceptacji |

---

## 7. Testy

1. Testy jednostkowe z podstawionym zegarem: trafienie w rocznicę, powtórny przebieg tego samego dnia,
   przebieg po restarcie, konto bez punktów, konto bez konta Klubu, 29 lutego, granice okna 30 i 7 dni,
   przestawienie trybu z karencją, saldo ujemne i zerowe.
2. Próba integracyjna na bazie izolowanej, na wzór `narzedzia/testy-integracyjne/email-unikalny.js`,
   z kontami zasianymi na różne daty dołączenia i przesuwanym zegarem.
3. Zrzuty ekranu z izolowanego: karta punktów na 30, 7 i 1 dzień przed, dzień po wygaszeniu, kafel w kartotece,
   ustawienia Klubu z trójstanowym przełącznikiem.
4. Pełny `npm test` musi zostać zielony. Dziś 1294 testy.

---

## 8. Decyzje do podjęcia

1. ~~Czy rocznica zeruje saldo, czy każdy punkt wygasa 12 miesięcy po naliczeniu.~~
   **ROZSTRZYGNIĘTE 17.11: zeruje całe saldo.** Właściciel: *„w przeciwnym przypadku byłby raban że
   podskubujemy punkty”*. Wygasanie pojedynczych punktów po 12 miesiącach od naliczenia jest tym samym
   odrzucone — saldo zmieniałoby się wtedy bez wizyty i bez powodu widocznego dla klientki.
2. **Wariant wciąż otwarty: rok od ostatniego zakupu, a nie od dołączenia.** Wygasza tylko te klientki, które
   przestały przychodzić, i nie karze stałych. Mocniejszy retencyjnie, ale trudniejszy do zakomunikowania.
   Decyzja z punktu 1 go nie wyklucza, bo tu też zerowane jest całe saldo — zmienia się tylko data odniesienia.
3. **Czy powiadomienia na 30, 7 i 1 dzień, czy tylko 30 i 7.** Rekomendacja: trzy, ostatnie jest najskuteczniejsze.
4. **Czy inne salony dostają wybór zasady.** Rekomendacja: tak, trójstanowy przełącznik.
5. **Czy przy okazji naprawiamy pułapkę z licznika roku** opisaną w paczce D. Rekomendacja: tak, to jedna linia.

---

## 9. Czas

| Paczka | Czas |
|---|---|
| A mechanizm | 2–3 h |
| B apka i 30 dni | 2–3 h |
| C powiadomienia i recepcja | 1–2 h |
| D przestawienie i komunikat | 15 min plus treść |
| Testy i próby ze zrzutami | 2–3 h |
| Razem | 8–11 h, jeden solidny dzień |

Paczki A i B można oddać osobno. Sama paczka A bez B byłaby jednak kasowaniem bez ostrzeżenia, więc na
produkcję wchodzą razem.
