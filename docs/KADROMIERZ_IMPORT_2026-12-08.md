# Import grafiku z Kadromierza do Terminarza (8.12.2026)

**Prośba właściciela:** Boczki prowadzą grafik pracowników w Kadromierzu i eksportują go do pliku; chcą, żeby Terminarz Estelio
ustalał dostępność osób w konkretne dni na podstawie tego pliku. **Decyzje:** dni bez zmiany = wolne (lub święto); osoby, których nie
ma w Estelio, dodać do zespołu i poinformować, że dla porządku trzeba im nadać dostęp; start od stycznia 2027. „Lokalnie ze screenami”.

**Stan:** zbudowane lokalnie na gałęzi `upominki`, nic nie wypchnięte. Zrzuty: `proby-wyniki/PRZEGLAD_kadromierz-import_2026-12-08.html`.

## Plik z Kadromierza

Eksport „Zmiany” ma rozszerzenie .xls, ale w środku jest xlsx (zip + XML, generator SheetJS). Kolumny: Data (YYYY-MM-DD), Pracownik
(imię i nazwisko), Stanowisko, Lokalizacja, Start (HH:MM), Koniec, Suma godzin, Typ zdarzenia („Praca”; inne typy, np. „Urlop”,
pomijamy — dzień zostaje wolny). Dni wolne nie mają wiersza. Sprawdzone na prawdziwym eksporcie Boczków (styczeń 2027: 61 zmian,
4 osoby, 23 dni) i na pliku przykładowym `tests/fixtures/kadromierz-demo.xls` (wymyślone osoby, generator `narzedzia/kadromierz-przyklad.js`).

## Co jest w kodzie

| warstwa | zmiana |
|---|---|
| `routes/kadromierz.js` (nowy) | czyste funkcje: `czytajXlsx` (własny czytnik zip: katalog centralny, deflate/stored; sharedStrings + inline strings; daty jako liczby Excela też), `parsujKadromierz` (kolumny po nazwach, jeden miesiąc na plik, błędy po polsku), `dniMiesiaca`, `planGrafiku` (każdy dzień miesiąca → przedziały, scalanie nakładających się, pusta lista = wolne), `sugerujMape` (zapamiętane > ta sama nazwa > jedyna osoba o tym imieniu > imię + inicjał nazwiska, np. „Karolina Nowak” → „KarolinaN” > nowa osoba) |
| `routes/terminarz.js` | tabela `Term_Kadromierz_Mapa` (CREATE TABLE IF NOT EXISTS, jak reszta); akcje `trm_kadromierz_podglad` (plik base64 ≤ 2 MB → zmiany, dni, propozycja dopasowania, lista zespołu) i `trm_kadromierz_zapisz` (`podglad` → dni pracy/wolne na osobę, nowe osoby, wizyty dotknięte; bez `wymus` przy dotkniętych → `wymaga_decyzji`; zapis w transakcji: nowa osoba → `INSERT INTO Pracownicy`, `DELETE` starych wyjątków miesiąca osoby, `INSERT` wyjątku na każdy dzień (wolne = 00:00–00:00), upsert mapy; Dziennik `TERMINARZ: GRAFIK Z KADROMIERZA` pełnym zdaniem; sprawa E18 `E18:kadromierz:<osoba>:<miesiąc>` przy dotkniętych wizytach). Rola manager/admin/megaadmin. Obie akcje w `AKCJE` |
| `public/terminarz.js` | karta „Import grafiku z Kadromierza” pod stałym harmonogramem w zakładce Grafik zespołu: plik → `TRM.kadWczytaj` (FileReader → base64) → tabela dopasowania (select na osobę, opcja „+ nowa osoba w zespole”) → podgląd osoba × dzień (weekendy podświetlone, „wolne”) → „Sprawdź wpływ na wizyty” / „Zapisz grafik na YYYY-MM” (`TRM.kadZapisz`, potwierdzenie przy dotkniętych wizytach) → komunikat po zapisie z listą nowych osób i prośbą o nadanie PIN-u; `trm_odswiezDane()` po zapisie |
| `public/terminarz.css` | `.trm-kad-mapa`, `.trm-kad-tabela` (przewijana w bok, pierwsza kolumna przyklejona) |
| `tests/kadromierz-import.test.js` | 11 testów: czytnik i parser (plik przykładowy, zły plik, dwa miesiące), plan grafiku (dwie zmiany jednego dnia, sobota wolna), dopasowanie nazwisk, akcje z atrapą bazy (podgląd, odmowa roli, zły plik, wymaga_decyzji, pełny zapis: 125 wyjątków, nowa osoba, mapa, Dziennik, E18, błędne dopasowania), wpięcie panelu |
| `tests/helpers/xlsx-prosty.js` | minimalny zapis xlsx (zip stored + CRC32) do testów i pliku przykładowego |
| `narzedzia/proby/kadromierz-import.json` + `skrypty/kadromierz-sprzatanie.js` | próba: karta → plik → podgląd → wpływ → zapis → obsada 11–17.01.2027 → Dziennik → telefon; sprzątanie kasuje wyjątki stycznia 2027 osób z pliku, „Karolinę Nową”, mapę, sprawy i wpis Dziennika |

## Zasady działania (dla salonu)

- Jeden plik = jeden miesiąc. Ponowny import tego samego miesiąca nadpisuje poprzedni. Stały harmonogram tygodniowy zostaje; plik
  działa przez wyjątki dzienne, więc po miesiącu objętym plikiem Terminarz wraca do stałego harmonogramu.
- Osoba z pliku bez odpowiednika w Estelio: import dodaje ją do zespołu pod nazwą z pliku (np. „Karolina Nowa”) i prosi o nadanie
  dostępu (PIN) w Administracja → Dostępy. Manager może zamiast tego wskazać istniejącą osobę w tabeli dopasowania.
- Wizyty umówione poza nowymi godzinami nie są odwoływane: import pyta o potwierdzenie, a po zapisie są w Sprawach (E18).

## Uwagi do wdrożenia

- Migracja tylko dodająca (nowa tabela), idempotentna; bez zmian istniejących tabel.
- Na prawdziwym pliku Boczków: dwie osoby dopasowują się same (po imieniu i po imieniu z inicjałem), dwie nie mają odpowiednika w zespole (manager wskazuje istniejącą osobę albo zostawia „nowa osoba”). Prawdziwego pliku NIE trzymamy w repo (nazwiska pracowników).

---

## Poprawka z 8.12.2026 wieczorem (po pierwszym imporcie u Boczków)

**Zgłoszenie właściciela:** „dodałem grafik na styczeń i okazuje się, że osoba, której już nie ma w grafiku, nadal jest w terminarzu
Estelio”. Dotyczyło osoby, której nie było w pliku z Kadromierza. **Druga prośba:** „zrób też lepszy widok tego grafiku, niech będzie
widać cały miesiąc, a nie tylko tygodnie”.

**Przyczyna (potwierdzona odczytem na produkcji):** import zapisywał wyjątki dzienne wyłącznie osobom obecnym w pliku (cztery osoby,
po 31 wpisów). Osoba spoza pliku zostawała na swoim stałym harmonogramie tygodniowym, więc terminarz dalej pokazywał ją jako
pracującą. Komunikat po imporcie wymieniał tylko osoby z pliku i to było zgodne z tym, co faktycznie zrobił.

**Zmiana w imporcie:**

| warstwa | zmiana |
|---|---|
| `routes/terminarz.js` | `trm_kadromierz_zapisz` przyjmuje `poza_plikiem` (lista osób z zespołu). Każda dostaje wyjątek `00:00–00:00` na każdy dzień miesiąca, jest liczona przy sprawdzaniu wpływu na wizyty (sprawa E18 jak u pozostałych) i opisana w Dzienniku jako „nieobecna w pliku — cały miesiąc wolny”. Nie trafia do `Term_Kadromierz_Mapa` (nie ma nazwy z pliku) i nie jest zakładana w `Pracownicy`. Osoba obecna w pliku pod inną nazwą jest pomijana — plik ma pierwszeństwo. Nieznane nazwisko = odmowa przed zapisem |
| `public/terminarz.js` | w karcie importu sekcja „W zespole są osoby, których nie ma w tym pliku” z zaznaczeniem na każdej osobie (domyślnie zaznaczone), `TRM.kadPoza`; podpowiedź, że osobę, która odeszła, lepiej wyłączyć w zakładce Zespół; oznaczenia w podglądzie i w komunikacie po zapisie |

**Widok miesiąca w obsadzie zespołu:** przełącznik Tydzień / Miesiąc (`TRM.ustObsadaTryb`), nawigacja po miesiącach (`TRM.ustMiesiac`),
siatka osoba × dni miesiąca z godziną wejścia i wyjścia, pustą komórką na dzień wolny, wyróżnionymi weekendami, przyklejoną kolumną
nazwisk i sumą „N dni · M h” pod nazwiskiem. Klik w komórkę otwiera ten sam edytor jednego dnia co w tygodniu. Wspólna funkcja
`przedzialyDnia(p, dz)` liczy przedziały dla obu trybów, więc tydzień i miesiąc nie mogą się rozjechać.

**Testy:** `tests/kadromierz-osoby-poza-plikiem.test.js` (6 testów: podgląd, zapis 31 dni wolnych bez wpisu w mapie, wizyty i sprawa
E18, brak zaznaczenia = brak zmian, osoba spoza zespołu odrzucona, pierwszeństwo pliku; dodatkowo wpięcie panelu i style).
Próba `narzedzia/proby/kadromierz-poza-plikiem.json` + zasiew `skrypty/kadromierz-zasiew.js` (dodaje do demo-test osobę „Nina”
ze stałym harmonogramem, czyli odpowiednik sytuacji z salonu). Przegląd: `proby-wyniki/PRZEGLAD_kadromierz-poza-plikiem_2026-12-08.html`.

**Do zapamiętania dla salonu:** import działa na jeden miesiąc. Po tym miesiącu wraca stały harmonogram tygodniowy, więc osoba, która
odeszła z salonu, pojawi się znów w następnym miesiącu, dopóki nie zostanie wyłączona w Terminarz → Ustawienia → Zespół.

---

## Pięć zmian z 9.12.2026 (lista zaakceptowana przez właściciela)

Po przeglądzie planów właściciel wybrał pięć rzeczy, wszystkie „lokalnie ze screenami”.

| # | zamówienie | co zrobione |
|---|---|---|
| 1 | „ten plik z Kadromierza z innymi miesiącami to dobry pomysł, myślałem że już tak to działa” | parser przyjmuje plik obejmujący do 12 miesięcy (`parsujKadromierz` zwraca `miesiace`, nowa `dniMiesiecy`); akcje przyjmują `miesiace`, liczą plan dla wszystkich dni, kasują poprzedni import **osobno dla każdego miesiąca**, a miesiące nie muszą następować po sobie (`dniSet` zamiast zakresu — wizyta w miesiącu pominiętym nie jest liczona jako zagrożona); podgląd pokazuje osobną tabelę na każdy miesiąc |
| 2 | „przypominajka ok, jeżeli ktoś korzysta z terminarza” | pasek nad kalendarzem (tylko manager): od 20. dnia miesiąca, tylko gdy bieżący miesiąc ma komplet dni z importu (≥ 25 wyjątków u jednej osoby), a kolejny jest pusty; przycisk prowadzi do karty importu. Salon, który nie wczytuje grafiku z pliku, nie zobaczy go nigdy |
| 3 | „eksporty zawsze dobre” | `TRM.obsadaEksport()` + wpis `terminarz` w `public/eksport-excel.js`: arkusz **Obsada** (osoba, data, dzień, od, do, godziny, status, uwagi) i arkusz **Podsumowanie** (dni pracy, godziny). Eksport bierze to, co widać: ten sam zakres i ta sama lista osób; wpis w Dzienniku jak przy każdym eksporcie |
| 4 | „ok, sprytne” | podgląd zwraca `wolni_poprzednio` — osoby, które w poprzednim miesiącu dostały z importu komplet dni wolnych. W liście osób spoza pliku dostają napis „drugi miesiąc bez grafiku” i przycisk „Wyłącz w zespole” (akcja `trm_zespol_zapisz`, z potwierdzeniem) |
| 5 | „urlopy też w miesiącu powinny być” | komórka miesiąca pokazuje powód nieobecności zamiast godzin i jest żółta; **suma dni i godzin pod nazwiskiem nie liczy dni urlopu** — tak samo jak eksport, żeby obie liczby zawsze się zgadzały |

Przy okazji: nazwy miesięcy w nagłówkach są teraz w mianowniku („styczeń 2027”), bo `MIES` trzyma dopełniacz do dat dziennych.

**Testy:** `tests/kadromierz-wiele-miesiecy.test.js` (12 testów). Próba: `narzedzia/proby/kadromierz-2mce.json` z zasiewem
`skrypty/kadromierz-2mce-zasiew.js` i sprzątaniem `skrypty/kadromierz-2mce-sprzatanie.js`. Plik przykładowy na dwa miesiące:
`node narzedzia/kadromierz-przyklad.js 2027-01 2027-02` → `tests/fixtures/kadromierz-demo-2mce.xls`.
Przegląd: `proby-wyniki/PRZEGLAD_kadromierz-piec-rzeczy_2026-12-09.html`.
