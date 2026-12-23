# Kontrola stanu — historia ruchów każdego produktu w Magazynie (23.12.2026)

## Skąd się wzięło
Właściciel poprosił 22.12 o analizę ilości kremu „Vagheggi BALANCE Puryfing Cleanser Salicylic Acid” u Boczków. Z Dziennika, Sprzedaży
i Magazynu dało się odtworzyć pełną historię sztuk (6 weszło, 6 wyszło, w tym 2 ręcznymi zerowaniami bez sprzedaży). Właściciel:
„podoba mi się udostępnienie tej historii stanu, czy można coś takiego zrobić dla Boczków, aby widziały to w taki sam sposób dla każdego
z produktów w magazynie i kosmetyków? taki moduł kontroli stanu?” → 23.12: „dobra to zrób lokalnie taki moduł kontrolny”.

## Zasada
Nic nowego nie zapisujemy. Historia składa się przy otwarciu karty z trzech źródeł, które już są:
- **Dziennik (Logi)** — wpisy rozpoznawane po TREŚCI (starsze mają akcję SYSTEM w tych samych formatach):
  - `PRZYJĘCIE TOWARU` / SYSTEM: `<nazwa> (N szt.) [kat]` → +N (SYSTEM = „stan otwarcia w systemie”),
  - `EDYCJA PRODUKTU` / SYSTEM: `<nazwa>: Nazwa: stara -> nowa | Ilość: a -> b | Netto… | Powód: …` → zmiana nazwy (wiersz informacyjny) i ruch b−a,
  - `SPRZEDAŻ DETAL`: `<nazwa>: [ID:partia -N] …` → −N, dopasowany do wiersza Sprzedaży (ta sama ilość, do 3 minut różnicy) → klientka, kwota, płatność,
  - `PRZYWRÓCENIE STANU`: `<nazwa>: +N szt. (partia ID:…)` → +N (usunięta albo zwrócona sprzedaż),
  - `MAGAZYN UPDATE` / `MAGAZYN INWENTARYZACJA`: `<nazwa> (Stan: a -> b)` → ruch b−a,
  - `EDYCJA KOSMETYKU` / SYSTEM: `<stara> -> <nowa> (cena zł)` → wiersz informacyjny „cena w cenniku”,
  - ARCHIWIZACJA / PRZYWRÓCENIE / WYCOFANIE Z LISTY ZAMOWIEN / PRZYWROCENIE NA LISTE — wiersze informacyjne.
- **Sprzedaż** — `Kosmetyk: <nazwa>` / `Suplement: <nazwa>`; sprzedaż bez pasującego wpisu Dziennika też trafia do historii (−N, oznaczona
  „bez wpisu w Dzienniku”); sprzedaż USUNIĘTA zostaje w historii jako „później usunięta” (jej +N to osobny wpis PRZYWRÓCENIE STANU).
- **Magazyn** — stan dziś (suma partii o tej nazwie) jako kotwica. Gdy suma ruchów ≠ stan dziś, karta pokazuje czerwony wiersz
  „Stan wg Magazynu … Różnica niewyjaśniona ±X” zamiast udawać, że wszystko gra.
Zmiany nazwy śledzone po wpisie `Nazwa: stara -> nowa` (łańcuch do 10 kroków), więc „Kurkuma” i „Kurkumina” to jedna historia.
Produkt o dłuższej nazwie (np. „… MINI”) nie miesza się z krótszą, bo po odcięciu nazwy opis musi zaczynać się od spodziewanego tokenu.

## Co widać
- **Magazyn → ikona zegara przy produkcie** (w obu widokach: jedna partia i akordeon) → karta „Historia stanu”: kafle (stan dziś, minimum,
  weszło, sprzedano szt. i zł, wyszło bez sprzedaży, ostatnia sprzedaż z liczbą dni, tempo szt./mies.), tabela Data | Zdarzenie | Kto | Ruch |
  Stan po | Uwagi; ręczne zejścia na żółto z dopiskiem „bez sprzedaży w systemie”; partie w Magazynie; wcześniejsze nazwy; „Kopiuj do Excela”.
- **Analiza → chip „Kontrola stanu”** → lista zbiorcza: produkt, stan, min, ostatnia sprzedaż (dni), sprzedano 12 mies., wyszło bez sprzedaży
  12 mies., ikona historii; filtry: Wszystkie / Wyszło bez sprzedaży / Poniżej minimum / Bez sprzedaży od pół roku; szukajka.
- **Edycja produktu → „Powód zmiany ilości”** — pole pokazuje się tylko, gdy ilość różni się od stanu; opcje: zużycie w gabinecie, sprzedaż poza
  systemem, liczenie / inwentaryzacja, uszkodzenie / przeterminowanie, pomyłka przy przyjęciu, prezent / próbka, inny powód. Serwer dokleja
  `| Powód: …` na końcu wpisu EDYCJA PRODUKTU (routes/magazyn.js, pole opcjonalne, stare panele go nie wysyłają), karta pokazuje go przy ruchu.
- **Widoczność:** każda zalogowana osoba salonu, TAKŻE RECEPCJA — właściciel 23.12 (po pierwszym pushu na dev): „do tego ma też mieć dostęp
  recepcja”. Serwer nie sprawdza roli (sesję i tenant sprawdza server.js); w panelu `KS_ROLE = []` = wszyscy (mechanizm ograniczenia zostaje
  na przyszłość). Dla każdego salonu, bez dodatku.

## Pliki
- `routes/kontrola-stanu.js` — czyste funkcje `nazwyProduktu`, `ruchZWpisu`, `zbudujHistorie`, `zbudujListe`; router POST `/kontrola-stanu`:
  akcje `ks_historia` (nazwa → ruchy, podsumowanie, partie, nazwy) i `ks_lista`. Żadnej nowej tabeli.
- `server.js` — montaż + `kontrolaStanuActions`.
- `routes/magazyn.js` — `edit_product`: `d.powod` → `| Powód: …` w opisie wpisu, tylko gdy ilość się zmieniła.
- `public/index.html` — blok `KS_ROLE … ks_*` (przed blokiem rozliczeń), `ks-overlay`, `an_view-kontrola-stanu` + chip `an_tab-kontrola-stanu`,
  `ks_przycisk(g.nazwa)` w obu gałęziach renderMagazyn, `ep_powod` w formularzu edycji produktu, hak `id === 'kontrola_stanu'` w trzech
  wersjach `pokaz`, `ks_aktualizujWidocznosc()` z `aktualizujMenuFeatures`.
- `tests/kontrola-stanu.test.js` — funkcje czyste (łańcuch nazw, każdy format wpisu, historia ze stanem po, różnica niewyjaśniona, lista),
  router (ROLA, ks_historia z filtrem po dokładnej nazwie, ks_lista), powód w Magazynie, wpięcie.
- `narzedzia/proby/kontrola-stanu.json` + `skrypty/kontrola-stanu-zasiew.js` / `-sprzatanie.js` — próba na serwerze testowym (demo-test):
  produkt „PRÓBA-KS Krem kontrolny” z historią 2 → 2 → 1 → 4 → 3, telefon, lista z filtrem, edycja z powodem (3 → 2) i jej ślad, recepcja.

## Stan 23.12.2026 ~09:10 — ZBUDOWANE LOKALNIE (gałąź upominki, nie wypchnięte)
Testy: 14 nowych w `tests/kontrola-stanu.test.js`, pełny zestaw 113 zestawów / 1698 testów zielony (test archiwum obrotu pilnuje dokładnej
kolejności `'an_view-akcje-upominkowe', 'an_view-archiwum'` w listach analizaViews — nowy widok wpięty ZA archiwum). Próba
`narzedzia/proby/kontrola-stanu.json`: 0 FAIL, 6 zrzutów (`proby-wyniki/kontrola-stanu-test-2026-12-23-09-07`). Przegląd w stylu dla salonu:
`proby-wyniki/PRZEGLAD_kontrola-stanu_2026-12-23.html` + PDF. Dni od ostatniej sprzedaży liczone od DATY (bez godziny) w karcie i w liście,
żeby obie mówiły to samo. Wcześniejsze nazwy produktu zwracane w oryginalnej pisowni (`nazwy_wczesniejsze`).

## Granice pierwszej wersji
- Lista zbiorcza liczy sprzedaż i ręczne zejścia po nazwie BIEŻĄCEJ (bez łańcucha zmian nazw) — karta produktu idzie za zmianami nazwy.
- Wpisy sprzed wiosny 2026 (SYSTEM) bywają uboższe; różnice pokazuje czerwony wiersz, nie są „naprawiane”.
- Historia liczy się przy otwarciu (zapytania LIKE po Dzienniku salonu); dla dużych salonów karta otwiera się po 1–2 s. Nic nie jest cache'owane.
- Produkty gabinetowe (kategoria inna niż Detal) mają tę samą kartę; sprzedaży dla nich nie ma, więc liczą się przyjęcia i ręczne zmiany.
