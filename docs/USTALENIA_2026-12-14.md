# Ustalenia z Estelio — lista pytań z wymaganą odpowiedzią na każde (14.12.2026)

## Powód
Właściciel chciał wysłać Ambasadzie 7 pytań o prowizje (plus 4 założenia do potwierdzenia). Z doświadczenia: pytania wysłane jako
dopisek w tickecie wracają odpowiedziane zbiorczo i tylko częściowo. Potrzebna była „ankieta”, która zapisuje każdą odpowiedź
osobno i nie pozwala wysłać, dopóki czegoś brakuje.

## Jak działa
**Admin (admin.html → Ustalenia):** „➕ Nowa lista pytań” → salon (z listy licencji), tytuł, wstęp, pytania. Przycisk „Wczytaj szablon:
Prowizje” wypełnia wszystko tekstem właściciela. Rodzaje pytań: `tak_nie` (szczegóły wymagane przy „Tak”, przy „Nie”, zawsze albo
nigdy), `wybor` (opcje po średniku, szczegóły zawsze/nigdy), `tekst`, `potwierdzenie` („Tak, tak ma działać” / „Inaczej” + opis
obowiązkowy). Lista trafia do salonu ze statusem `wyslane`. Panel pokazuje: filtr statusów, salon, „uzupełniono X z N” (szkic),
podgląd pytanie–odpowiedź, „Kopiuj jako tekst”, „Zamknij”. Odznaka w menu = liczba list odpowiedzianych, jeszcze niezamkniętych.

**Salon (manager/admin, recepcja nie):** pasek na Pulpicie „📋 Ustalenia z Estelio: N list pytań czeka” → klik otwiera Zgłoszenia
i pierwszą czekającą listę. Karta „Ustalenia z Estelio” nad formularzem zgłoszenia. Okno: wstęp, pytania z pastylkami odpowiedzi
i polem szczegółów (pokazywanym, gdy wymagane albo opcjonalne „nigdy”), licznik „Uzupełniono X z N”, pasek postępu, oznaczenie
„do uzupełnienia / ✓ gotowe” przy każdym pytaniu. Szkic zapisuje się sam 1,5 s po zmianie (serwer, status `w_toku`, kto i kiedy),
przycisk „💾 Zapisz szkic” dodatkowo. „📨 Wyślij odpowiedzi (brakuje N)” nieaktywny do kompletu; serwer i tak odrzuca braki
(kod `BRAKI` z listą). Po wysyłce okno tylko do odczytu, status `odpowiedziane`, wpis w Dzienniku „USTALENIA — ODPOWIEDŹ DLA
ESTELIO”, mail do właściciela kanałem powiadomień admina (rodzaj `ustalenia`, dowód nadania w `Maile_admin_log`).

## Pliki
- `routes/ustalenia.js` — tabela `Ustalenia` (CREATE IF NOT EXISTS), czyste funkcje `normalizujPytania`, `brakujace`,
  `oczyscOdpowiedzi`, `opiszOdpowiedz`, `SZABLONY.prowizje`; akcje salonu `us_lista/us_licznik/us_szkic/us_wyslij`
  (rola sprawdzana po stronie serwera: admin/megaadmin/manager/właściciel); admin `GET/POST /api/admin/ustalenia`,
  `GET /api/admin/ustalenia/szablony`, `POST /api/admin/ustalenia/status` (X-Admin-Token jak tickety).
- `routes/powiadomienia-admina.js` — nowy rodzaj `ustalenia` (temat, nagłówek, wiersz na każde pytanie); tickety bez zmian.
- `server.js` — montaż modułu, `ustaleniaActions` w dyspozytorze POST /api.
- `public/index.html` — pasek `ds-ustalenia-bar` (Pulpit), karta `us-karta` (sekcja Zgłoszenia), okno `us-okno`, funkcje `us_*`
  (ta sama reguła braków co na serwerze — test porównuje wyniki), hook w `pokaz('tickety')`.
- `public/admin.html` — zakładka `tab-ustalenia`, funkcje `zaladujUstalenia/renderUstalenia/usAdm*`, odznaka `badge-ustalenia`.
- `narzedzia/proba-ekranu.js` — `"adminLogin": true` (tylko test): logowanie hasłem ADMIN_TOKEN z `.env.test`, token do sessionStorage.
- Testy `tests/ustalenia.test.js` (25). Próby `narzedzia/proby/ustalenia-salon.json` (9 zrzutów, w tym iPhone 390 i rola recepcja)
  i `ustalenia-admin.json` (5 zrzutów); zasiew `skrypty/ustalenia-zasiew.js [admin]`, sprzątanie `ustalenia-sprzatanie.js`
  (tytuły „PRÓBA: …”). Przegląd `proby-wyniki/PRZEGLAD_ustalenia_2026-12-14.html`.

## Założenia (domyślne, do zmiany na polecenie)
- Po wysyłce salon nie edytuje odpowiedzi; zmiany przez zgłoszenie albo nową listę.
- Ustalenia to osobny wątek, nie dopisek do ticketu #39.
- Pierwszą listę dla Ambasady tworzy właściciel w panelu admina po wdrożeniu (produkcja tylko do odczytu dla mnie).
- Wdrożenie = 1 nowa tabela tworzona przy starcie; bez migracji ręcznych.

## Dopisek 18.12 — drugi szablon „Prowizje, druga runda”
Ambasada odpowiedziała na pierwszą listę 17.12 18:47 (mail wysłany). Progi i stawki odłożone na później. Zostały dwie decyzje blokujące
tryb „za wykonanie” i jedno pytanie pomocnicze → szablon `SZABLONY.prowizje_runda2` w `routes/ustalenia.js`: „Odhaczanie zabiegów z pakietu”
(wybór: przycisk w karcie klientki / wizyta w Terminarzu / jedno i drugie, szczegóły zawsze), „Konto dla Karoliny” (tak/nie, szczegóły
zawsze), „Rozliczenie miesięczne dla Karoliny” (tekst). Bez liczb; tekst właściciela, ton półoficjalny. Test w `tests/ustalenia.test.js`,
krok a06 w próbie `ustalenia-admin.json`. Właściciel wczytuje szablon w panelu admina i wysyła do Ambasady sam.
