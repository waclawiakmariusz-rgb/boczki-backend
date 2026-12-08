# Ticket #38 — Magazyn → Zadania na dziś: kończące się daty do 3 miesięcy (8.12.2026)

**Zgłoszenie (Ania, Boczki, recepcja, 8.12.2026 11:29, prośba):** „Prosimy, aby w krótkich datach w magazynie zabiegowym były widoczne
produkty z datą kończącą się 3 miesiące wprzód, obecnie jest to nieco krócej.” Komentarz: „chodzi o daty widoczne w: magazyn > zadania na dziś”.

**Przyczyna:** raport „Zadania na dziś” (rozbudowany magazyn, `rap_renderReport` w `public/index.html`) brał produkty z datą ważności
do **60 dni** (`warningDays`). Reszta modułu używa 90 dni: status „krótko” i filtr „< 3 m-ce” (`df <= 90`). Próg był więc niespójny.

**Zmiana:** `warningDays = 90` (jedna linia; filtrowanie dzieje się w przeglądarce, bez zmian serwera i bazy). Nagłówek karty
„Kończące się daty ważności” nie podaje liczby dni, pomoc też nie — bez innych zmian.

**Sprawdzenie:** `tests/raport-krotkie-daty.test.js` (3 testy; pełny zestaw 100/1564); próba `narzedzia/proby/raport-krotkie-daty.json`
z zasiewem dwóch produktów testowych w `Raport_Magazyn` demo-test (data za 75 dni — jest w karcie; za 120 dni — nie ma), 0 FAIL,
zrzuty `proby-wyniki/raport-krotkie-daty-test-2026-12-08-11-40/`. Sprzątanie usuwa oba produkty. Odpowiedź w tickecie pisze właściciel.
