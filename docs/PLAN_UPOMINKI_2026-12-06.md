# Dodatek „Upominki” — świąteczne ciasteczko dla klientek (plan, 6.12.2026, NIC NIE ZBUDOWANE)

**Prośba właściciela (6.12):** gratis w formie świątecznego ciasteczka; każda klientka po jednym; zaznaczyć, kto dostał; jedna
klientka nie może dostać dwóch; widoczne w profilu i na ogólnej liście klientów; lista klientów z aktywnymi pakietami (ci powinni
dostać); wiadomo kto i kiedy wręczył; łatwy reset po świętach, żeby użyć tego do kolejnych akcji marketingowych.

## Zasada

„Akcja upominkowa” jest obiektem: ma nazwę, ikonę i grupę docelową. Wręczenia zapisują się do akcji. **Reset = zakończenie akcji**
(historia zostaje w archiwum, nic nie ginie) i założenie nowej, która startuje czysto. Jedna aktywna akcja na salon.

## Dane (dwie nowe tabele, nic w istniejących)

| tabela | kolumny |
|---|---|
| `Akcje_Upominki` | id, tenant_id, nazwa („Świąteczne ciasteczko 2026”), ikona (🍪), grupa (`aktywne_pakiety` / `wszyscy`), status (`aktywna` / `zakonczona`), utworzono, utworzyl, zakonczono, zakonczyl |
| `Upominki_Wreczone` | id, tenant_id, akcja_id, id_klienta, kiedy (czas salonu), kto (zalogowana osoba), notatka, **UNIQUE (tenant_id, akcja_id, id_klienta)** |

UNIQUE w bazie to twarda gwarancja „nie dwa razy” — niezależnie od interfejsu. Drugie kliknięcie dostaje komunikat: „Anna Kowalska
dostała już ciasteczko 12.12 od Oli”. Każde wręczenie i cofnięcie = pełne zdanie w Dzienniku Zdarzeń.

## Ekrany (w duchu „jak Apple”: jedno kliknięcie, mało kolumn)

1. **Profil klientki (hero, obok pigułek 🛍️ 💰 💄):** przycisk „🍪 Wręcz ciasteczko” → po kliknięciu pigułka „🍪 Wręczono
   12.12 · Ola”. Cofnięcie (pomyłka) tylko manager/admin, z powodem.
2. **Ogólna lista klientów:** ikona 🍪 przy nazwisku osób, które dostały; filtr „bez upominku / z upominkiem”.
3. **Zakładka Karnety (aktywne pakiety) w Klientach:** ta sama ikona + przycisk „Wręcz” w wierszu — to jest lista „kto powinien
   dostać”.
4. **Nowy widok Klienci → Upominki:** nagłówek akcji (nazwa, ikona, „wręczono 37 z 112 uprawnionych”), lista uprawnionych
   (aktywne pakiety) z przyciskiem „Wręcz”, lista wręczonych (kto, kiedy), przycisk „⬇ Excel” sam się pojawi (eksport działa
   w każdym widoku z danymi). Dla managera/admina: „Zakończ akcję” i „Nowa akcja” (nazwa, ikona, grupa). Telefon: komórki,
   cały wiersz dotykalny, bez pól formularza.
5. **Pulpit (opcjonalnie):** mały kafelek „🍪 37 z 112” tylko w czasie trwania akcji.
6. **Terminarz (opcjonalnie, do decyzji):** znacznik 🍪 w karcie wizyty, żeby recepcja widziała przy wizycie.

## Reguły

- Wręczyć można każdej klientce (także spoza listy uprawnionych — osoba bez pakietu też może dostać); wpis dostaje cichą
  adnotację „poza listą”.
- „Uprawniona” = ma dziś aktywny pakiet: sprzedaż niezakończona (`karnet_zamkniety_w IS NULL`), z ważnością ≥ dziś, wielosesyjna
  (karnet/pakiet, np. „4x”, „2 obszary 4x”) — kryterium takie samo jak zakładka Karnety, zawężone do wielosesyjnych (DO DECYZJI).
- Role: wręcza każdy zalogowany (recepcja, manager, admin); cofa i zamyka akcję manager/admin.
- Klientki usunięte/zanonimizowane nie są na liście; dublety kart = dwie osoby w systemie (nie scalamy w tym dodatku).

## Zakres pracy

`routes/upominki.js` (nowy: akcje GET `up_akcja`, `up_lista`, `up_wreczeni`; POST `up_wrecz`, `up_cofnij`, `up_akcja_nowa`,
`up_akcja_zakoncz`; rejestracja w `server.js` + migracje IF NOT EXISTS), `public/index.html` (pigułka w hero, ikona i filtr
w liście, przycisk w Karnetach, widok Upominki, pomoc „?”), testy jest (mockDb), próba ekranowa na bazie izolowanej (komputer
+ iPhone 390/375 px), raport. Szacunek: jeden dzień pracy; wdrożenie przez dev → main jak zwykle.

## Do decyzji przed „ruszaj”

1. „Aktywny pakiet” = tylko karnety wielosesyjne, czy każda ważna, niezakończona sprzedaż zabiegu (także 1x)? Propozycja: wielosesyjne.
2. Wręczać wolno każdej klientce, nie tylko z listy? Propozycja: tak, z adnotacją „poza listą”.
3. Kafelek na Pulpicie i znacznik w Terminarzu — tak czy pominąć w pierwszej wersji? Propozycja: Pulpit tak, Terminarz później.
