# Lekka rejestracja: NIP i dane do faktury dopiero po założeniu konta

Plan, nic nie zbudowane. Decyzja właściciela z 19.11.2026: pierwszy krok zamówienia ma nie pytać o NIP
ani o dane do faktury, te mają trafić później, do danych rozliczeniowych.

---

## 1. Streszczenie

Dziś formularz zamówienia pokazuje blok NIP z pobieraniem danych z GUS, ulicę z podpisem „do faktury VAT”
i miasto. Żadne z tych pól nie jest wymagane, ale razem sprawiają, że zapis wygląda na zakładanie firmy,
a nie na wypróbowanie programu.

Po zmianie krok pierwszy zostawia trzy pola i zgodę. Dane do faktury dostają własne miejsce w systemie,
uzupełniane po założeniu konta, a przed pierwszym obciążeniem karty.

Robi się to zrobić czysto, bo **przy okresie próbnym żadna faktura nie powstaje w chwili zapisu**. Pierwsza
wychodzi dopiero po zakończeniu próby, czyli jest około czternastu dni na zebranie danych.

---

## 2. Stan obecny

### Co pokazuje formularz

| Pole | Gdzie | Wymagane |
|---|---|---|
| Imię i nazwisko | `public/zamow.html:1338` | tak |
| Nazwa salonu | `:1342` | tak |
| Adres e-mail | `:1346` | tak |
| Zgoda na regulamin i politykę | `:1394` | tak |
| Zgoda na powierzenie danych | `:1398` | tak |
| NIP + przycisk „Pobierz dane” z GUS | `:1319`, `:1321`, odczyt `/api/gus` (`routes/gus.js:82`) | nie |
| Nazwa firmy | uzupełniana z GUS | nie |
| Ulica i numer, podpis „do faktury VAT” | formularz | nie |
| Miasto, telefon, wiadomość | formularz | nie |

Czyli obowiązkowe są trzy pola i dwie zgody. Reszta jest opcjonalna, ale wygląda na wymaganą.

### Co się dzieje z danymi do faktury

1. `POST /api/stripe/create-checkout` (`routes/stripe.js:146`) zapisuje zamówienie do `Zamowienia`
   razem z NIP-em, firmą, ulicą i miastem, a te same wartości wkłada w metadane sesji i subskrypcji Stripe.
2. Faktura przy zapisie powstaje **tylko wtedy, gdy realnie pobrano pieniądze**
   (`routes/onboarding-checkout.js:85`, warunek `kwota > 0`). Przy czternastodniowej próbie kwota wynosi zero,
   więc faktury nie ma.
3. Pierwsza prawdziwa faktura wychodzi z webhooka `invoice.paid` (`routes/stripe.js:428`). **NIP czytany jest
   wyłącznie z metadanych subskrypcji Stripe.** Nazwa firmy, ulica, miasto i telefon idą z `Licencje`.

### Najważniejsze ograniczenie

**NIP nie ma dziś swojego miejsca w bazie Estelio.** `Licencje` ma `nazwa_firmy`, `ulica`, `miasto`
i `telefon`, ale kolumny na NIP nie ma wcale. Numer istnieje tylko w metadanych Stripe, wpisany raz,
w formularzu zamówienia. Jeśli przestaniemy o niego pytać w kroku pierwszym i nie damy mu nowego domu,
pierwsza faktura wyjdzie bez NIP-u i nikt się o tym nie dowie.

Panel rozliczeniowy `public/billing.html` jest dziś wyłącznie do odczytu: logowanie, informacje
o subskrypcji, przejście do portalu Stripe i historia faktur. Nie ma w nim żadnego formularza.

---

## 3. Zasada docelowa

1. **Krok pierwszy to trzy pola i zgoda.** Imię, nazwa salonu, adres e-mail. Telefon zostaje jako jedyne
   pole dodatkowe i wyraźnie opcjonalne, bo w tej branży kontakt telefoniczny realnie ratuje sprzedaż.
2. **Z formularza znika NIP, pobieranie z GUS, nazwa firmy, ulica i miasto.** Nic z tego nie ginie,
   wszystko przenosi się do danych rozliczeniowych.
3. **Dane do faktury mają jedno miejsce w systemie** i są widoczne dla salonu przez cały czas, nie tylko raz.
4. **Nie wystawiamy faktury bez kompletu danych po cichu.** Jeśli przed pierwszym obciążeniem brakuje NIP-u,
   salon widzi o tym komunikat w aplikacji i dostaje przypomnienie, a właściciel widzi to na liście salonów.
5. Pobieranie danych z GUS po numerze NIP zostaje, tylko przenosi się tam, gdzie teraz trafia NIP.
   Na spokojnie działa lepiej niż w trakcie zakupu.

---

## 4. Plan wdrożenia

### Paczka A — odchudzenie kroku pierwszego

| | |
|---|---|
| Cel | formularz, który wygląda na tyle lekko, na ile naprawdę jest |
| Czas | 1–2 h |
| Ryzyko | utrata danych kontaktowych, które dziś czasem przychodzą same |

1. Usunąć z `public/zamow.html` blok NIP z przyciskiem GUS, pole nazwy firmy, ulicę i miasto.
   Zostają: imię, nazwa salonu, e-mail, telefon opcjonalny, zgody.
2. Wiadomość schować pod odnośnik „chcesz coś dodać”, zamiast pokazywać puste pole tekstowe.
3. `create-checkout` musi spokojnie przyjąć brak tych pól. Dziś już je przyjmuje jako puste, ale trzeba
   przejrzeć zapis do `Zamowienia` i metadane, żeby nie wkładać pustych łańcuchów tam, gdzie ma być brak.
4. Nie ruszać kolumn w `Zamowienia`. Stare zamówienia mają tam dane i mają je zachować.

### Paczka B — dom dla danych do faktury

| | |
|---|---|
| Cel | NIP i dane firmy mają gdzie mieszkać i gdzie je wpisać |
| Czas | 3–4 h |
| Ryzyko | rozjazd między danymi w Estelio a danymi w Stripe |

1. Dołożyć do `Licencje` kolumny na NIP i kod pocztowy, migracją startową w konwencji istniejących,
   czyli idempotentnym `ALTER`. Nazwa firmy, ulica i miasto już tam są.
2. Nowy ekran „Dane do faktury” w panelu rozliczeniowym `public/billing.html`: nazwa firmy, NIP, ulica,
   kod pocztowy, miasto, plus przycisk pobierania z GUS po numerze NIP, przeniesiony z formularza zamówienia.
3. Ten sam ekran dostępny z aplikacji salonu, żeby nie trzeba było logować się osobno do rozliczeń.
4. Zapis przez nowy endpoint, z walidacją NIP po sumie kontrolnej, a nie tylko po długości.
5. Po zapisie zaktualizować też dane klienta w Stripe, żeby portal i faktury Stripe pokazywały to samo.

### Paczka C — ścieżka faktury i pilnowanie terminu

| | |
|---|---|
| Cel | pierwsza faktura wychodzi z NIP-em albo wiemy, że czegoś brakuje |
| Czas | 2–3 h |
| Ryzyko | faktura bez NIP-u wystawiona po cichu |

1. `wystawFakture` przy `invoice.paid` ma czytać dane **najpierw z `Licencje`**, a metadane Stripe
   traktować jako zapas. Dziś jest odwrotnie i NIP pochodzi wyłącznie ze Stripe.
2. Siódmego dnia okresu próbnego, przy braku NIP-u, wysyłka przypomnienia i baner w aplikacji.
   Treść mówi wprost, że bez tych danych faktura wyjdzie bez NIP-u.
3. Na liście salonów w panelu admina kolumna albo znacznik „brak danych do faktury”, żeby to było widać
   bez szukania.
4. W logu zapis przy każdej fakturze wystawionej bez NIP-u. Nic nie może się psuć po cichu.

### Paczka D — pomiar

| | |
|---|---|
| Cel | wiedzieć, czy zmiana cokolwiek dała |
| Czas | 1 h |

1. Przed wdrożeniem spisać z Google Analytics i z piksela Meta liczby za ostatnie trzy miesiące:
   wyświetlenia strony zamówienia, rozpoczęte zakupy, zamówienia zapisane w bazie.
2. Po wdrożeniu mierzyć to samo. Bez tej pary liczb nie da się odróżnić zmiany na lepsze od przypadku,
   zwłaszcza przy dzisiejszej skali około dwóch zamówień miesięcznie.
3. Zdarzenie w Analytics na odesłaniu do Stripe już jest. Dołożyć zdarzenie na wysłaniu formularza,
   żeby rozdzielić porzucenie formularza od porzucenia karty.

---

## 5. Ryzyka

| Ryzyko | Ograniczenie |
|---|---|
| Faktura bez NIP-u po cichu | paczka C: kolejność źródeł, przypomnienie, znacznik w panelu, wpis w logu |
| Voucher bez okresu próbnego, czyli obciążenie od razu | nazwana zasada, patrz decyzja 4 |
| Rozjazd danych Estelio i Stripe | zapis do Stripe przy każdej zmianie danych rozliczeniowych |
| Mniej danych kontaktowych do sprzedaży | telefon zostaje, opcjonalnie |
| Zmiana nic nie da, bo problem jest wyżej w lejku | paczka D mierzy to wprost, zamiast zgadywać |

---

## 6. Testy

1. Testy jednostkowe: zamówienie bez NIP-u, ulicy i miasta przechodzi; walidacja NIP po sumie kontrolnej;
   wybór źródła danych przy wystawianiu faktury; brak NIP-u ustawia znacznik i wpis w logu.
2. Próba integracyjna na bazie izolowanej: pełna ścieżka od odchudzonego formularza, przez założenie konta,
   uzupełnienie danych rozliczeniowych, aż po fakturę z pierwszego obciążenia.
3. Zrzuty ze środowiska izolowanego: nowy formularz zamówienia na komputerze i na telefonie, ekran danych
   do faktury pusty i wypełniony, baner przypomnienia, widok listy salonów ze znacznikiem braku danych.
4. Pełny zestaw testów ma pozostać zielony.

---

## 7. Decyzje do podjęcia

1. **Czy telefon zostaje w kroku pierwszym.** Rekomendacja: zostaje, wyraźnie opcjonalny.
2. **Czy dwie zgody można połączyć w jedną z dwoma odnośnikami.** Do potwierdzenia z prawnikiem.
   Dwa osobne pola, w tym umowa powierzenia danych, to dziś najcięższy wizualnie element formularza.
3. **Gdzie mieszka ekran danych do faktury.** Rekomendacja: panel rozliczeniowy jako dom, plus odnośnik
   z aplikacji salonu i z banera przypomnienia. Bez dokładania kroku do kreatora zakładania salonu.
4. **Voucher, który znosi okres próbny i obciąża od razu.** Wtedy faktura powstaje w chwili zakupu,
   a NIP-u jeszcze nie ma. Do ustalenia z księgową: pytać o NIP w tej jednej ścieżce, czy wystawiać
   i korygować. To jedyny przypadek, w którym okno czternastu dni nie działa.
5. **Co z danymi w już istniejących zamówieniach.** Rekomendacja: jednorazowo przepisać NIP z metadanych
   Stripe do nowych kolumn w `Licencje`, żeby obecne salony nie zaczęły od pustych danych.

---

## 8. Czas

| Paczka | Czas |
|---|---|
| A odchudzenie formularza | 1–2 h |
| B dom dla danych do faktury | 3–4 h |
| C ścieżka faktury i przypomnienia | 2–3 h |
| D pomiar | 1 h |
| Testy i próby ze zrzutami | 2–3 h |
| Razem | 9–13 h |

Paczki B i C muszą wejść razem z A albo przed nią. Sama paczka A oznaczałaby, że od dnia wdrożenia nikt
nie podaje NIP-u, a system nie ma go skąd wziąć.

---

## 9. Sprawa pokrewna, poza tym planem

Przy okresie próbnym kod wymusza pobranie karty (`routes/stripe.js:302`,
`payment_method_collection: 'always'`). Strona obiecuje czternaście dni za darmo, a następny ekran prosi
o numer karty. To osobna dźwignia od tej, o której jest ten plan, i osobna decyzja. Zmiana jest
jednolinijkowa, ale kupuje więcej prób przy niższym odsetku przejść na płatne.
