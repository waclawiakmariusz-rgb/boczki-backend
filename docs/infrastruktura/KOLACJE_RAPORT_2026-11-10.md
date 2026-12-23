# Niezgodne kolacje w bazie Estelio — raport diagnostyczny

**Data:** 10.11.2026 · **Autor:** Claude (Opus 5) na zlecenie właściciela · **Odbiorca:** recenzent zewnętrzny
**Stan kodu:** `main` = `dev` = `281c08f` · **Baza:** MariaDB, jedna instancja współdzielona przez produkcję i dev
**Zakres:** diagnoza, bez żadnej naprawy. Właściciel wstrzymał zmiany w tym obszarze („nic z tymi kolacjami nie rób”).

---

## 1. Objaw

W logu uruchomieniowym każdej instancji Node, nieprzerwanie, **dokładnie raz na minutę**, pojawia się:

```
[db-pula] błąd ER_CANT_AGGREGATE_2COLLATIONS (query) ×N od startu
```

Licznik `N` rośnie o 1 co 60 sekund, od pierwszych sekund po starcie procesu aż do jego końca. Zmierzone na oknie 9.11.2026 20:55 do 10.11.2026 16:25 (19 godzin 30 minut):

| środowisko | procesy | odmów na proces | razem w oknie |
|---|---|---|---|
| produkcja (`main`) | 3 | 1170, 1170, 1167 | 3507 |
| dev | 2 | 1176, 1176 | 2352 |
| **suma** | **5** | — | **5859** |

W przeliczeniu: **około 300 nieudanych zapytań na godzinę, około 7200 na dobę** przy obecnej liczbie procesów.

Zjawisko **nie zależy od ruchu**. W nocy, gdy na dev nie ma ani jednego żądania użytkownika, odmowy lecą w tym samym rytmie. To wyklucza obsługę żądań HTTP jako źródło i wskazuje na zadanie cykliczne.

Rytm jest stabilny co do sekundy w obrębie procesu (na przykład zawsze `:50.6`), co potwierdza pojedynczy `setInterval` o okresie 60 sekund.

---

## 2. Dlaczego to jest problem, a nie szum w logu

`ER_CANT_AGGREGATE_2COLLATIONS` (MariaDB: *Illegal mix of collations*) nie jest ostrzeżeniem. **Zapytanie nie wykonuje się w ogóle.** Serwer odrzuca je na etapie rozwiązywania typów, zanim dotknie danych.

Krytyczna okoliczność: **wszystkie zapytania w zadaniach cyklicznych mają wyciszony błąd**. Wzorzec powtarza się w całym module lojalności:

```js
const due = await q(`SELECT * FROM Lojalnosc_Kampanie WHERE ...`, []).catch(() => []);
```

Zapis `.catch(() => [])` zamienia odmowę bazy na pustą listę. Z punktu widzenia kodu „nic nie było do zrobienia”. Z punktu widzenia użytkownika funkcja po prostu nie działa, bez śladu w interfejsie i bez wpisu w dzienniku zdarzeń.

To jest dokładnie ten rodzaj awarii, który w tym projekcie ma własną regułę po incydencie z 10.10.2026 („nic nie może być zepsute po cichu” — polityka blokady treści blokowała wykresy przez wiele miesięcy, bo błąd był wyciszony).

**Czego nie wiemy:** która funkcja biznesowa nie działa. Kandydaci wynikający z zawartości zadań minutowych to zaplanowane kampanie Klubu, automaty punktowe, automatyczny push promocji w dniu startu i roczne wygaszanie punktów.

---

## 3. Mechanizm

MariaDB odmawia porównania dwóch wyrażeń tekstowych o różnych kolacjach, gdy obie strony mają równy priorytet (*coercibility*), czyli typowo gdy obie są kolumnami z różnych tabel:

```sql
WHERE a.tenant_id = b.tenant_id    -- a: utf8mb4_unicode_ci, b: utf8mb4_uca1400_ai_ci → ODMOWA
WHERE a.tenant_id = ?              -- kolumna kontra parametr → parametr ustępuje, DZIAŁA
```

Źródłem rozjazdu jest **zmiana domyślnej kolacji w MariaDB**. Nowsze wydania domyślnie zakładają tabele z `utf8mb4_uca1400_ai_ci`, starsze używały `utf8mb4_unicode_ci`. W tej bazie skutek jest taki:

- tabela utworzona **przed** aktualizacją serwera, bez jawnej klauzuli `COLLATE`, ma `utf8mb4_unicode_ci`;
- tabela utworzona **po** aktualizacji, również bez jawnej klauzuli, ma `utf8mb4_uca1400_ai_ci`;
- obie wyglądają w kodzie identycznie, a różnica ujawnia się dopiero przy pierwszym złączeniu.

Jest to zatem **bomba z opóźnionym zapłonem**: każda nowa tabela dodana bez jawnej kolacji działa poprawnie w izolacji i psuje się dopiero wtedy, gdy ktoś napisze złączenie ze starszą tabelą.

---

## 4. Dowody w kodzie

### 4.1. Ten sam błąd został już raz znaleziony i naprawiony punktowo

`routes/przypomnienia.js`, zapytanie o salony bez pierwszego logowania:

```sql
AND NOT EXISTS (SELECT 1 FROM Sesje s WHERE s.tenant_id COLLATE utf8mb4_unicode_ci = l.id_bazy)
```

z komentarzem autora:

> `Sesje.tenant_id` ma inną kolację (`utf8mb4_uca1400_ai_ci` — nowy domyślny MariaDB) niż `Licencje.id_bazy` (`utf8mb4_unicode_ci`); bez jawnego `COLLATE` MariaDB odrzuca porównanie („Illegal mix of collations") — wyszło w trybie próbnym na prawdziwej bazie 2026-10-10.

To **potwierdza mechanizm na tej konkretnej bazie** i daje gotowy wzorzec obejścia.

### 4.2. Moduł lojalności zna problem i broni się konwersją przy starcie

`routes/lojalnosc.js` przy każdym starcie sprawdza kolację swoich tabel i konwertuje te niezgodne:

```js
// Collation MUSI zgadzać się z rdzeniem Estelio (Klienci = utf8mb4_unicode_ci),
// inaczej JOIN-y padają na "Illegal mix of collations".
const LOJ_TABELE = ['Lojalnosc_Punkty', 'Lojalnosc_Ustawienia', ... 16 tabel];
```

Obrona obejmuje **wyłącznie 16 tabel z przedrostkiem `Lojalnosc_`**. Nie obejmuje tabel rdzenia, z którymi moduł się łączy (`Klienci`, `Sprzedaz`), ani żadnego innego modułu.

### 4.3. Moduł terminarza jest odporny z konstrukcji

`routes/terminarz.js` definiuje jedną stałą i dokleja ją do **wszystkich 19** swoich instrukcji `CREATE TABLE`:

```js
const KOL = ' DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
```

Sprawdzone: 19 deklaracji `CREATE TABLE`, 19 użyć stałej `KOL`. Dlatego złączenia wewnątrz terminarza, w tym nowy poller spraw wdrożony 10.11.2026, są bezpieczne.

---

## 5. Skala w całym repozytorium

Automatyczny przegląd katalogu `routes/` z 10.11.2026:

| miara | liczba |
|---|---|
| instrukcji `CREATE TABLE` | 111 |
| z jawną kolacją | 71 |
| bez jawnej kolacji | 40 (w tym kilka artefaktów parsowania, realnie około 30 tabel) |

Tabele bez jawnej kolacji, między innymi: `admin_sessions`, `Kody_rabatowe`, `Tokeny_reset_hasla`, `billing_sessions`, `blog_posts`, `WizytyBooksy`, `BooksyMeta`, `Typy_Dodatkowych_Dokumentow`, `Dokumenty_Dodatkowe_Klienta`, `Retail_Sugestie_Zaproponowane`, `DoSprawdzeniaPominiete`, `Ustawienia_Konsultacje`, `Leady`, `Lead_Importy`, `Lead_Komentarze`, `Magazyn_Wycofane_Zamowienia`, `Predef_kategorie`, `Predef_zabiegi`, `Predef_logi`, `Raport_Wycofane_Zamowienia`, `Stripe_zdarzenia`, `Progi_Zadatki`, `Zadania`, `Zadania_Historia`, `Zadania_Komentarze`, `Zadania_Klienci`, `Zadania_Kategorie`, `Zadania_Przypisani`, `Zadania_Magazyn`.

Każda z nich ma kolację zależną od tego, **kiedy powstała**, a nie od decyzji projektowej.

---

## 6. Czego nie udało się ustalić i dlaczego

**Nie wskazano zapytania, które pada.** Przegląd statyczny wszystkich zadań cyklicznych dał tylko dwa o okresie 60 sekund:

| moduł | pierwszy przebieg | okres | co robi |
|---|---|---|---|
| `routes/lojalnosc.js`, funkcja `tickHarmonogramu` | 5 s po starcie | 60 s | reset roczny, automaty, kampanie, push promocji |
| `routes/terminarz.js`, funkcja `tickSprawy` | 8 s po starcie | 60 s | eskalacje spraw, sprawy E13 i E19, wygaszanie trzymanych terminów |

Pozostałe cykle są rzadsze: sprzątanie sesji 30 minut, limiter żądań 15 minut, panel admina i import leadów 1 godzina, maile 1 godzina, uzgadnianie zakupów 5 minut, rozliczenia 6 godzin, przypomnienia raz na dobę.

Sprawdzono wszystkie zapytania obu kandydatów. **Żadne nie porównuje wprost dwóch kolumn tekstowych z różnych tabel.** Złączenia terminarza są w obrębie tabel z przedrostkiem `Term_`, które mają jednolitą kolację, a zapytania lojalności są jednotabelowe albo używają parametrów. To znaczy, że winowajca jest w gałęzi warunkowej, która w statycznym przeglądzie wygląda na nieaktywną, albo w kodzie wywoływanym pośrednio.

**Przyczyna, dla której nie da się tego domknąć z logu:** licznik puli rejestruje wyłącznie kod błędu, bez treści zapytania. Odpowiada za to `db-licznik-polaczen.js`:

```js
log.error(`[db-pula] błąd ${kod} (${gdzie}) ×${l.kody[kod]} od startu`);
```

Obiekt błędu z biblioteki `mysql2` zawiera pole `sql` z pełną treścią odrzuconego zapytania. **Nie jest ono nigdzie logowane.**

---

## 7. Proponowana kolejność diagnozy

Kroki 1 i 2 są czysto odczytowe. Krok 3 to jedna linia kodu o charakterze diagnostycznym.

**Krok 1. Zinwentaryzować kolacje (czysty odczyt, bezpieczny na produkcji).**

```sql
SELECT TABLE_NAME, TABLE_COLLATION
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = DATABASE()
 ORDER BY TABLE_COLLATION, TABLE_NAME;

SELECT TABLE_COLLATION, COUNT(*) AS ile
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = DATABASE()
 GROUP BY TABLE_COLLATION;
```

Wynik pokaże, ile tabel jest po której stronie i czy rozjazd dotyczy pojedynczych tabel, czy całych modułów.

**Krok 2. Znaleźć kolumny, po których kod się złącza, a które mają różne kolacje.**

```sql
SELECT TABLE_NAME, COLUMN_NAME, COLLATION_NAME
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE()
   AND COLUMN_NAME IN ('tenant_id', 'id_klienta', 'id_bazy', 'token', 'klucz_dedup')
 ORDER BY COLUMN_NAME, COLLATION_NAME;
```

Kolumna `tenant_id` jest kluczem złączeniowym w praktycznie każdym module, więc jej rozjazd jest najgroźniejszy.

**Krok 3. Ujawnić zapytanie, które pada.**

W `db-licznik-polaczen.js`, przy pierwszym wystąpieniu danego kodu błędu, dopisać treść zapytania:

```js
log.error(`[db-pula] błąd ${kod} (${gdzie}) ×${l.kody[kod]} od startu`,
          l.kody[kod] === 1 && e.sql ? `· SQL: ${String(e.sql).slice(0, 300)}` : '');
```

Jedna linia, bez wpływu na zachowanie aplikacji, a daje odpowiedź w pierwszej minucie po restarcie. **To jest rekomendowany pierwszy ruch**, bo bez niego każda naprawa jest zgadywaniem.

---

## 8. Opcje naprawy

| wariant | na czym polega | zalety | ryzyko |
|---|---|---|---|
| **A. Punktowy `COLLATE` w zapytaniu** | dopisać `COLLATE utf8mb4_unicode_ci` po jednej stronie porównania, tak jak w `przypomnienia.js` | najmniejsza zmiana, zero ruchu na danych, odwracalne | leczy objaw, nie przyczynę; każde nowe złączenie to nowa pułapka; wyłącza użycie indeksu na tej kolumnie, więc może pogorszyć plan zapytania |
| **B. Konwersja tabel do jednej kolacji** | `ALTER TABLE ... CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` dla rozjechanych tabel | usuwa przyczynę w istniejących danych | przepisuje tabelę i **blokuje ją na czas operacji**; na wspólnej bazie produkcyjnej wymaga okna serwisowego; przy dużych tabelach czas trudny do przewidzenia; wymaga kopii zapasowej |
| **C. Jawna kolacja w każdym `CREATE TABLE`** | dopisać stałą analogiczną do `KOL` z terminarza do pozostałych około 30 deklaracji | zabezpiecza przyszłość, zero ryzyka dla danych | nie naprawia tabel już istniejących, bo `CREATE TABLE IF NOT EXISTS` nie zmienia istniejącej tabeli |

**Sugerowana kolejność:** krok 3 z punktu 7, następnie wariant A dla zapytania, które faktycznie pada, następnie wariant C jako zabezpieczenie przed nawrotem, a wariant B tylko dla tabel realnie uczestniczących w złączeniach, w oknie serwisowym i z kopią zapasową.

Oddzielna rekomendacja, niezależna od kolacji: **przestać wyciszać błędy bazy w zadaniach cyklicznych**. Wzorzec `.catch(() => [])` powinien przynajmniej logować kod błędu i nazwę zadania, inaczej kolejna awaria tego typu również przejdzie niezauważona.

---

## 9. Stan na dziś

- **Nie wykonano żadnej zmiany** związanej z kolacjami, zgodnie z decyzją właściciela.
- Wdrożenie z 10.11.2026 (`281c08f`, naprawy z audytu terminarza) **nie dotyka tego obszaru** i nie zmienia schematu bazy. Nowy poller spraw porównuje wyłącznie tabele z przedrostkiem `Term_`, które mają wymuszoną jednolitą kolację, co sprawdzono przed wdrożeniem.
- Potwierdzenie pośrednie przyjdzie samo: gdyby nowy poller trafił na ten błąd, liczba odmów wzrosłaby do dwóch na minutę. Wystarczy spojrzeć w log po restarcie.

---

## 10. Materiał źródłowy

- Logi uruchomieniowe produkcji i dev z okna 9.11.2026 20:49 do 10.11.2026 18:00 (w posiadaniu właściciela, znikają przy każdym wdrożeniu).
- `routes/przypomnienia.js` — obejście z 10.10.2026 wraz z komentarzem o kolacji tabeli `Sesje`.
- `routes/lojalnosc.js` — konwersja 16 tabel przy starcie oraz wzorzec `.catch(() => [])`.
- `routes/terminarz.js` — stała `KOL` i 19 zgodnych deklaracji tabel.
- `db-licznik-polaczen.js` — miejsce, w którym ginie treść odrzuconego zapytania.
