# Rozliczenia za wykonanie — drugi model rozliczeń (plan i decyzje, 21.12.2026)

## Po co
Boczki rozliczają **za sprzedaż**: utarg idzie do osoby wpisanej jako sprzedawca w dniu sprzedaży (plus 3% recepcji za voucher).
Ambasada chce rozliczać **za wykonanie**: prowizja dla osoby, która wykonała zabieg, w dniu wykonania, od ceny faktycznie
zapłaconej; pakiet dzielony równo na zabiegi; kosmetyki osobno, w dniu sprzedaży. Docelowo (właściciel): każdy salon wybiera jeden
z dwóch modeli. **Boczki mają zostać dokładnie takie, jakie są.**

## Co ustaliła Ambasada (listy #1 i #2, 17 i 21.12)
- Prowizja za wykonanie, w dniu zdjęcia z pakietu, od ceny po promocjach, pakiet po równo; starsze pakiety tak samo; zwrot nie
  odbiera prowizji za wykonane; poprawka za 0 zł bez prowizji; pakiety u nich nie przepadają (przedłużają).
- Progi i stawki: „zostawmy na dalszy etap” — kreator bez liczb na start, stawki opcjonalne.
- Kosmetyki: prowizja w dniu sprzedaży; Dermotechnika 15%, reszta różnie (w Magazynie Ambasady 22 produkty, wszystkie Dermotechnika).
- Widoczność: manager i właściciel; Anna (manager) chce widzieć **tylko utarg miesięczny każdej osoby, bez progów i kwoty do wypłaty**;
  obawa o podgląd z komputera recepcji. Konto dla Karoliny: tak.
- Odhaczanie pakietu: **wystarczy przycisk w karcie klientki „zdejmij zabieg z pakietu”**.
- Rozliczenie miesięczne różne dla osób: Karolina D. — osobno „Manicure hybrydowy” i „Utwardzenie żelem” od reszty; Ola — osobno
  przedłużanie rzęs, uzupełnienie rzęs i masaż kobido; Patrycja S., Karola L., Martyna — wszystko łącznie; dla każdego osobno utarg
  z zabiegów i osobno łączna sprzedaż kosmetyków.

## Co pokazują dane Ambasady (odczyt 21.12)
- Cennik: 103 pozycje, `typ_zabiegu` twarz/ciało/stylizacja paznokci/podologia; serie w cenie **za jeden zabieg** („Radiofrekwencja
  seria 3 zabiegów 500” vs pojedynczy 560) obok pakietów w cenie **za całość** („endermologia pakiet 10 zabiegów 2050”).
- Wizyty wpisują jako osobne sprzedaże (także z Portfela), sprzedawca = osoba wykonująca → większość „wykonań” już jest w Sprzedaży.
- Terminarz włączony, ale od 30 dni bez wizyt; dodatek „Rozliczanie pakietów” (Term_Zakupy) pusty u wszystkich → nie opieram się na nim.
- Jedno konto w Estelio (Anna, Manager). Właściciel = rola admin/megaadmin (konto dla Karoliny zakłada salon w Administracja → Użytkownicy).

## Model
**Włączenie:** dodatek `rozliczenia_wykonanie` w Administracja → Dodatki (0 zł, status AKTYWNY). Domyślnie wyłączony — salon bez dodatku
(Boczki) nie widzi żadnej nowej pozycji menu, zakładki, chipa ani przycisku, a istniejące akcje serwera nie zmieniają odpowiedzi.

**Wykonanie zabiegu** liczone z dwóch źródeł, w miesiącu raportu:
1. **Sprzedaż zabiegu** (wiersz Sprzedaz, nie kosmetyk, nie zwrot, nie „Ręczne”/„System”, nie wiersz-nagłówek Mix): osoba = sprzedawca
   (kilka osób → po równo), data = data sprzedaży, kwota = kwota wiersza (po rabacie; z Portfela/Zadatku też). To obejmuje praktykę
   Ambasady: każda wizyta = sprzedaż, także z opłaconego wcześniej zadatku.
2. **Zdjęcie zabiegu z pakietu** (tabela `Rozliczenia_Wykonania`): dla sprzedaży, która jest **pakietem sprzedanym w całości**
   (definicja w kreatorze: kategoria + wariant + liczba zabiegów; podpowiedź z nazwy wariantu „pakiet 10 zabiegów”, „seria 4”, „15x”),
   przycisk w karcie klientki tworzy wpis: wykonawca, data (można wstecz), uwagi, „bez prowizji” (poprawka). Kwota = kwota sprzedaży
   pakietu ÷ liczba zabiegów. Wiersz sprzedaży pakietu **nie** liczy się jako wykonanie dla sprzedającego.
   Zabieg po terminie ważności pakietu: domyślnie liczy się (Ambasada przedłuża), przełącznik w ustawieniach.

**Kosmetyki:** osobna kwota na osobę = sprzedaż kosmetyków/suplementów po sprzedawcy w miesiącu (jak w Pracowniku); opcjonalna stawka.

**Grupy zabiegów per osoba (kreator):** każda osoba ma listę grup (nazwa + kategorie z cennika, opcjonalnie fragment wariantu) i grupę
domyślną „Pozostałe zabiegi”. Stawka procentowa przy grupie, przy „pozostałych” i przy kosmetykach — opcjonalna (puste = tylko utarg).
Progi — poza zakresem pierwszej wersji (struktura pozwala dodać później).

**Widoczność (serwer odcina, nie tylko ukrywa):** manager/admin/megaadmin widzą raport; stawki i kwoty prowizji widzi admin/megaadmin
(„właściciel”), manager tylko gdy w ustawieniach włączono „manager widzi prowizje”. Recepcja i kosmetolog: nic (kod ROLA).

**Raport (Analiza → Rozliczenia, miesiąc):** karta na osobę: grupy (utarg, liczba), pozostałe zabiegi, kosmetyki, razem; dla właściciela
także prowizja na grupę i suma; rozwinięcie: lista wykonań (data, klientka, zabieg, źródło sprzedaż/pakiet, kwota); osobno „pakiety
sprzedane w miesiącu” (bez prowizji). Eksport do Excela — w drugim kroku.

## Pliki (plan)
- `routes/rozliczenia.js` — dodatek w Features_Catalog; tabele `Rozliczenia_Ustawienia`, `Rozliczenia_Pracownicy`, `Rozliczenia_Grupy`,
  `Rozliczenia_Pakiety`, `Rozliczenia_Wykonania` (CREATE IF NOT EXISTS); akcje `roz_konfig_get`, `roz_konfig_zapisz`, `roz_pakiety_klienta`,
  `roz_wykonanie_dodaj`, `roz_wykonanie_usun`, `roz_raport`; czyste funkcje: `czyPakiet`, `jednostkiZNazwy`, `dopasujGrupe`, `policzRaport`.
- `server.js` — montaż + `rozliczeniaActions`.
- `public/index.html` — FEATURE_MENU_CONFIG (pozycja menu tylko gdy dodatek włączony, role zarządzające), sekcja kreatora
  `rozliczenia-kreator`, zakładka „Pakiety” w profilu (ukryta bez dodatku), chip i widok `an_view-rozliczenia`.
- Testy `tests/rozliczenia.test.js`; próba `narzedzia/proby/rozliczenia-wykonanie.json` (demo-test z włączonym dodatkiem, zasiew sprzedaży
  i pakietu, zrzuty: kreator, karta klientki, raport managera i właściciela, iPhone); test „Boczki bez zmian”: przy wyłączonym dodatku
  stare akcje zwracają to samo, menu/zakładki/chipy niewidoczne.

## Poza pierwszą wersją
Progi miesięczne, stawki wg marki kosmetyków, eksport Excela raportu, automatyczne wykonanie z wizyty w Terminarzu, skrót „zdejmij
z zadatku” (dziś: Sprzedaż z Portfela), udziały przy dwóch osobach (po równo jak dziś).

## Stan 21.12 ~15:00 — pierwsza wersja ZBUDOWANA LOKALNIE (gałąź upominki, nie wypchnięta)
Zrobione zgodnie z planem wyżej: `routes/rozliczenia.js` (tabele Rozliczenia_Ustawienia/Pracownicy/Grupy/Pakiety/Wykonania, dodatek
`rozliczenia_wykonanie` w Features_Catalog, akcje roz_konfig_get/zapisz, roz_pakiety_klienta, roz_wykonanie_dodaj/usun, roz_raport,
czyste funkcje jednostkiZNazwy/czyPakiet/czyKosmetyk/dopasujGrupe/policzRaport), `server.js` (montaż + rozliczeniaActions),
`public/index.html` (FEATURE_MENU_CONFIG z flagą `zarzadzanie`, sekcja `rozliczenia-kreator`, zakładka `pakiety` w profilu, chip i widok
`an_view-rozliczenia`, blok funkcji roz_*). Testy `tests/rozliczenia.test.js` (15, w tym „BOCZKI BEZ ZMIAN: bez dodatku każda akcja
odmawia”, role, stawki odcinane dla managera). Próba `narzedzia/proby/rozliczenia-wykonanie.json` (zasiew `skrypty/rozliczenia-zasiew.js`
włącza dodatek w demo-test, dodaje cennik i sprzedaże „PROBA-ROZ-…”; sprzątanie wyłącza dodatek i usuwa wszystko): 0 FAIL, 8 zrzutów.
Przegląd `proby-wyniki/PRZEGLAD_rozliczenia-wykonanie_2026-12-21.html`.
Pułapki prób: etykiety checkboxów w panelu są uppercase z CSS (sprawdzać /…/i); w kartach raportu między nazwą a kwotą stoi podpis
„2 zab.” (sprawdzać regexem); zasiew musi podmienić `boczki_features` w localStorage, bo sesja próby startuje przed włączeniem dodatku.

## Dopisek 21.12 ~15:15 — zdejmowanie zabiegu z vouchera i zadatku (uwaga właściciela)
Uwaga: „trzeba podobnie zrobić z voucherami dla Ambasady, że się tak zdejmują, ale też żeby to jednocześnie było widać w sprzedaży”.
Rozwiązanie bez nowej tabeli i bez nowej akcji serwera: zakładka „Pakiety” w profilu (nagłówek „Pakiety i vouchery”) pobiera dodatkowo
`get_wallet` klientki i pokazuje blok „Vouchery i zadatki w portfelu” — każda aktywna WPŁATA (status AKTYWNY, kwota > 0; voucher = bon)
z formularzem: zabieg z cennika (kwota podpowiada się z ceny, nie więcej niż reszta w portfelu), kwota, wykonawca, przycisk
„Zdejmij z vouchera/zadatku”. Kliknięcie wysyła DOKŁADNIE to, co ekran Sprzedaży przy płatności zadatkiem: `add_multi_sale` z pozycją
`{ typ: 'Zabieg', kategoria, wariant, kwota, platnosc: 'Portfel', depositId }` i `sprzedawca: [wykonawca]`. Serwer rozlicza zadatek jak
zwykle (reszta jako nowy wpis DEP-REST w portfelu), sprzedaż ma dzisiejszą datę (NOW()), `id_zadatku` = voucher, więc jest w Sprzedaży,
w Analizie → Dzień (lista z Portfela, „z vouchera”) i w raporcie rozliczeń jako zwykła sprzedaż wykonawcy. Kwota większa niż reszta =
odmowa z podpowiedzią, żeby rozliczyć w Sprzedaży z dopłatą. Inną datę niż dzisiejsza też ustawia się w Sprzedaży (jak dotąd).
Funkcje w index.html: `roz_voucheryZPortfela(historia)` (filtr wpłat), `roz_sprzedazZVouchera(p)` (czysta treść żądania, testowana),
`roz_zdejmijZVouchera(i)`. Test 16. w `tests/rozliczenia.test.js`. Próba: zasiew dodaje voucher 'PROBA-ROZ-V' 600 zł (bon, obsługa Ola)
dla Anny Nowak; krok zdejmuje manicure 130 zł na Martę, sprawdza resztę 470 zł, wpis w `an_get_portfel_dnia` (z_vouchera = true) i raport
Marty 420/920 zł, prowizja 126/216 zł; sprzątanie kasuje sprzedaż po `id_zadatku`, voucher i resztę po celu. 112 zestawów / 1684 testy,
próba 0 FAIL / 9 zrzutów. Przegląd i plik dla Ambasady uzupełnione (zrzut p02b).
