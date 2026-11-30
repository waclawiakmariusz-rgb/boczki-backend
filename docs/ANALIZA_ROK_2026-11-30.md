# Analiza → Rok: obrót wg form płatności + ranking miesięcy (30.11.2026)

**Polecenie właściciela (30.11.2026):** *„w analiza \ miesiąc mamy informacje takie jak: obrót gotówka, karta, blik, raty itd i to jest
z wybranego miesiąca. Chcę, aby takie coś było jeszcze w zakładce rok i tam ma się sumować z całego roku a nie tylko z miesiąca. Też
z oznaczeniem procentowym. Druga rzecz: … dodaj mi jeszcze taką listę posortowanych miesięcy od najlepszego do najsłabszego, jeżeli chodzi
o mój zysk … taka grywalizacja pomiędzy miesiącami. Na ten moment lokalnie, z testami i screenami.”*

Stan: ZBUDOWANE lokalnie na gałęzi `analiza-rok` (od 3079f9a = produkcja). Nic nie scalone, nic nie wypchnięte.

## Co się zmieniło

**Serwer (`routes/analityka.js`, akcja `an_get_yearly_summary`):** odpowiedź dostaje `payments` (Gotówka, Karta, Blik, Przelew, MediRaty,
TubaPay, Inne) i `paymentsTotal` — sumy z całego roku liczone tymi samymi regułami, co Podsumowanie miesiąca (inwariant MIX):
Sprzedaż bez wierszy `mix`/`portfel`/`ręczne`/`system`, splity z `Platnosci` bez portfela, zadatki WPŁATA bez `mix`/`ręczne`/`system`;
klasyfikacja `classifyPayment`. Trzy dodatkowe zapytania agregujące (GROUP BY po surowej nazwie metody). Na błędzie bazy zestawienie
wraca z zerami w formach, nie pada.

**Panel (`public/index.html`, widok `#an_view-yearly`):** dwie nowe karty między KPI a „Szczegóły Miesięczne”:
- **„💳 Obrót roku wg form płatności”** — sześć kafli jak w Miesiącu (Gotówka, Karta, BLIK, MediRaty, TubaPay, Przelew/Inne) z kwotą
  z całego roku, udziałem procentowym („21% obrotu roku”) i paskiem; w nagłówku „razem X zł”. Podstawa procentów = suma wszystkich form
  (paski sumują się do 100 %). Dla demo-test: razem 49 217 zł = dokładnie zysk roczny + koszty z KPI.
- **„🏆 Ranking miesięcy po zysku”** — miesiące z jakimkolwiek przychodem lub kosztem, posortowane od największego zysku; pozycje 1–3
  wyróżnione (złoto/srebro/brąz), pod nazwą przychód i koszty, po prawej zysk i „do lidera brakuje X” (lider: „lider roku”), pasek
  względem najlepszego, strata na czerwono; bieżący miesiąc oznaczony „(w toku)”; nad listą zdanie „Najlepszy: … · najsłabszy: … ·
  różnica: … · miesięcy z danymi: N”. Remis w zysku rozstrzyga większy przychód.
- Własne style `.anr-*` w `<style>` wewnątrz widoku (jasny + ciemny motyw, 6/3/2 kolumny kafli wg szerokości).
- Funkcje: `an_procentyPlatnosci`, `an_renderYearlyPayments`, `an_rankingMiesiecy`, `an_renderYearlyRanking`; wywołane
  z `an_renderYearlyTable`.

## Testy i próby

- `tests/analiza-rok.test.js` (7): serwer — sumowanie i wykluczenia (mix/portfel/ręczne, Platnosci bez portfela, zadatki bez mix),
  klasyfikacja (Terminal → Karta), zapytania za cały rok i salon, rok bez danych; panel — procenty (podstawa = suma, Przelew+Inne razem,
  zaokrąglenia), ranking (kolejność, puste miesiące pominięte, „do lidera”, „w toku”, remis, brak danych). Pełny zestaw: 96 zestawów, 1502 testy.
- Próba `narzedzia/proby/analiza-rok.json` (demo-test, lipiec–październik 2026): kafle i suma, udziały ≈ 100 %, ranking Październik →
  Wrzesień → Sierpień → Lipiec z „lider roku” / „do lidera brakuje”, podsumowanie; zrzuty: jasny, ciemny, telefon.
