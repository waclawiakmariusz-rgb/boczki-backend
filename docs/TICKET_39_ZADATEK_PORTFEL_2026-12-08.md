# Ticket #39 — Ambasada Urody: „brak możliwości płatności w tym trybie” przy zadatku 1700 zł (8.12.2026)

**Zgłoszenie (Anna Małkus, manager, 8.12.2026 14:59, pytanie):** klientka Katarzyna Grochowska ma wykupiony pakiet endermologii;
przy dodawaniu sprzedaży z płatnością „zadatek/portfel” wyskakuje komunikat o braku możliwości płatności w tym trybie, choć w karcie
widać zadatek 1700 zł.

**Dane z produkcji (tylko odczyt):** karta ID 1052 dodana 14:49; zadatek DEP-1796737932120 z 14:52 — 1700 zł gotówką, cel „endermologia
10 zabiegów”, status AKTYWNY, nierozliczony, oznaczony jako bon. Sprzedaży jeszcze brak. Zgłoszenie 7 minut po wpłacie.

**Przyczyna (znalezisko nr 1 z ticketu #33, dotąd nienaprawione):** formularz Sprzedaży liczy saldo klientki z pamięci podręcznej
`window.aktywneZadatkiGlobalne` (ładowanej z `get_clients`, trzymanej w sessionStorage przez 10 minut). Wpłata zadatku w profilu
odświeżała tylko portfel w profilu, nie tę pamięć. Przy wyborze „Zadatek / Portfel” `weryfikujZadatek` widziało saldo 0 i pokazywało
„⚠️ Brak środków do wykorzystania w tym trybie!”. Flaga „bon” nie ma z tym związku (saldo ją liczy). Obejście do czasu wdrożenia:
odświeżyć stronę (F5) albo „🔄 Odśwież” w profilu — potem Portfel działa.

## Naprawa (lokalnie, `public/index.html`)

1. `realizujWysylkeZadatku` (zapis wpłaty) i `zarzadzajZadatkiem` (zwrot/wykorzystanie/inne) po sukcesie wołają
   `zaladujListeKlientow(true)` — świeża lista z serwera nadpisuje pamięć i sessionStorage.
2. `sprawdzSaldoKlienta`: gdy pamięć nie ma żadnego zadatku dla rozpoznanej klientki, Sprzedaż pyta serwer `get_wallet` o jej portfel,
   dopisuje aktywne wpłaty do pamięci i liczy saldo ponownie (najwyżej raz na minutę na klientkę). Łata też wpłatę z drugiego komputera
   i pamięć sprzed 10 minut.

Bez zmian na serwerze i w bazie. Testy: `tests/zadatek-portfel-odswiezanie.test.js` (4). Próba `narzedzia/proby/zadatek-portfel-39.json`
(+ `skrypty/zadatek-portfel-39-sprzatanie.js`): wpłata 300 zł w profilu Dominiki Lis → Sprzedaż → Portfel bez komunikatu → symulacja
pustej pamięci → dopytanie serwera → pasek Portfela z 300 zł. 0 FAIL, zrzuty `proby-wyniki/zadatek-portfel-39-test-2026-12-08-14-51/`.

**Dla Anny (odpowiedź pisze właściciel):** do czasu wdrożenia F5 lub „Odśwież” w profilu; zadatek 1700 zł jest poprawny i dostępny.
