# Archiwalny obrót w Analizie (11.12.2026)

**Polecenie właściciela:** „chcę mieć możliwość wpisywania archiwalnego obrotu dziennego i miesięcznego dla salonów, które dopiero
wdrażają Estelio, a chcą mieć uzupełnione dane z innych miesięcy. W Analizie chip (Dodaj archiwalne): miesiąc, w nim suma z całego
miesiąca albo konkretne dni; jeżeli ktoś uzupełnia dni, ręczna suma znika i sumuje się z dni. Nie bierzemy pod uwagę metody płatności
ani czy był to kosmetyk, interesuje nas kwota. Zrób to lokalnie, pokaż screeny.”

**Stan:** zbudowane lokalnie na gałęzi `upominki`, nic nie wypchnięte. Zrzuty: `proby-wyniki/PRZEGLAD_archiwum-obrotu_2026-12-11.html`.

## Jak to działa dla salonu

Analiza → chip **„🗂 Dodaj archiwalne”** (manager, admin, megaadmin; recepcja go nie widzi). Wybór miesiąca (do bieżącego włącznie),
pole „Suma z całego miesiąca” i siatka dni tego miesiąca. Gdy choć jeden dzień ma kwotę, pole sumy robi się tylko do odczytu, zielone,
i pokazuje sumę z dni. „Wyczyść dni” wraca do jednej kwoty. Po prawej lista wpisanych miesięcy (kwota, „suma miesiąca” albo „z N dni”,
kto i kiedy) z przyciskiem „Zmień”. Puste pola przy zapisie usuwają wpis miesiąca (po potwierdzeniu).

Kwoty **doliczają się do obrotu**: w Analizie → Miesiąc do całkowitego przychodu (z dopiskiem „w tym obrót archiwalny …”) i do wykresu
dziennego (gdy wpisano dni); w Analizie → Rok do przychodu, zysku i rankingu miesięcy (dopisek „w tym archiwalne …” przy miesiącu).
**Nie wchodzą** do form płatności, zabiegów, kosmetyków ani pracowników, bo salon podał samą kwotę. Miesiące z archiwum pojawiają się
na liście w Analizie → Miesiąc nawet bez sprzedaży.

## Co jest w kodzie

| warstwa | zmiana |
|---|---|
| `routes/archiwum-obrotu.js` (nowy) | tabela `Analiza_Archiwum` (CREATE TABLE IF NOT EXISTS; `dzien` 0 = suma miesiąca, 1–31 = dni; UNIQUE tenant+miesiac+dzien); GET `arch_lista`; POST `arch_zapisz` (walidacja miesiąca RRRR-MM i „do bieżącego włącznie”, kwoty ≥ 0, dni w zakresie miesiąca; dni mają pierwszeństwo nad sumą; zapis = DELETE miesiąca + INSERT w transakcji; Dziennik `ANALIZA: ARCHIWALNY OBRÓT` pełnym zdaniem); helpery `miesiac`, `rokAsync`, `miesiace` dla analityki |
| `server.js` | rejestracja modułu, `arch_lista` w mapie GET, `archiwumActions = ['arch_zapisz']` w dyspozytorze POST |
| `routes/analityka.js` | `get_months` dołącza miesiące z archiwum; `get_monthly_details` dolicza archiwum do `total` i `daily` (klucz = numer dnia) i zwraca `report.archiwum`; `get_yearly_summary` dolicza do `months[m].rev/profit`, `totalRevenue`, `totalProfit` i daje `months[m].arch`, `archiwumTotal` |
| `public/index.html` | chip na pasku + style aktywnego chipa (jasny i ciemny), widok `an_view-archiwum`, wpięcie w `pokaz()` (listy widoków, loader, `__ANALIZA_RESTRICTED`), funkcje `an_arch*`, dopiski w Miesiącu (`#an_rep-archiwum`) i Roku (kolumna przychodu) |

**Testy:** `tests/archiwum-obrotu.test.js` (12): zapis sumy, dni z pierwszeństwem i odcięciem dni spoza miesiąca, usunięcie, walidacje
i rola, lista, Rok/Miesiąc/lista miesięcy w analityce, wpięcie serwera i panelu, logika kwot. Próba `narzedzia/proby/archiwum-obrotu.json`
(sprzątanie `skrypty/archiwum-sprzatanie.js`).

**Pułapki znalezione po drodze:** globalny styl `table { min-width: 800px }` ucinał listę w wąskiej karcie (nadpisane); `toLocaleString('pl-PL')`
wstawia twardą spację jako separator tysięcy (testy porównują bez białych znaków); `routes/analityka.js` tworzy router raz na moduł, więc
w jednym pliku testowym działa tylko pierwsza atrapa bazy (test używa jednej wspólnej).
