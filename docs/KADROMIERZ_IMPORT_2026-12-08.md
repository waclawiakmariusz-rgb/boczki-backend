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
