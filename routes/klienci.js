// routes/klienci.js
// Klienci: get_clients, get_client_profile_data, get_wallet, get_all_deposits, manage_deposit, merge_deposits,
//          add_client, add_client_fast_sales, edit_client_data, get_client_memo, save_client_memo,
//          get_suggestion_rules, add_suggestion_rule, delete_suggestion_rule

const express = require('express');
const { randomUUID } = require('crypto');
const { makeZapiszLog } = require('./logi');
const { makeLojalnosc, normalizujTelefon } = require('./lojalnosc');
const { parseKwota, parseNumOpt } = require('./utils');

module.exports = (db) => {
  const router = express.Router();
  const zapiszLog = makeZapiszLog(db);
  // Hook Klubu — punkty za zadatki (fire-and-forget, NIGDY nie blokuje operacji).
  const lojalnosc = makeLojalnosc(db);

  function q(sql, params) {
    return new Promise((res, rej) => db.query(sql, params, (e, r) => e ? rej(e) : res(r)));
  }

  // Adres e-mail klientki — jedno miejsce decydujące o tym, co w ogóle wolno uznać za adres.
  // W Rejestrze RODO pole bywa wypełnione słowami („nie dotyczy", „brak"), więc sam niepusty
  // tekst to za mało: wiadomość o wizycie ma trafić do właściwej osoby albo do nikogo.
  const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
  const czystyEmail = (v) => {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    return RE_EMAIL.test(s) ? s : null;
  };

  // Idempotentna migracja: znacznik bonu podarunkowego na zadatku.
  // W salonie bon podarunkowy jest zapisywany jako zadatek — bez tej kolumny nie da się
  // go odróżnić od zwykłej zaliczki na zabieg. Znacznik decyduje, czy wolno przepisać
  // wpłatę na innego klienta (bon kupuje się często dla kogoś innego; zaliczka nie).
  db.query(
    `ALTER TABLE Zadatki ADD COLUMN bon TINYINT(1) NOT NULL DEFAULT 0`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[klienci] ALTER Zadatki.bon:', err.message);
      }
    }
  );
  // Ticket #40 (Boczki, 15.12.2026): kto sprzedał voucher — od tej osoby liczy się prowizja za sprzedaż (procent w Ustawieniach zadatków).
  db.query(
    `ALTER TABLE Zadatki ADD COLUMN IF NOT EXISTS sprzedal VARCHAR(100) NULL`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[klienci] ALTER Zadatki.sprzedal:', err.message);
      }
    }
  );

  // Idempotentna migracja (21.10.2026): adres e-mail klientki w kartotece.
  // Dotąd adresów w kartotece NIE BYŁO — leżały wyłącznie w Rejestrze RODO (pole „e-mail
  // kontaktowy"), czyli w rejestrze zgód, do którego recepcja nie zagląda przy zwykłej pracy.
  // Powiadomienia o wizytach muszą mieć jedno, pewne źródło adresu, które da się poprawić
  // w karcie klientki — stąd te dwie kolumny:
  //   email      — adres do potwierdzeń i przypomnień o wizycie,
  //   bez_maili  — „nie chcę wiadomości o wizytach"; ma pierwszeństwo przed wszystkim innym.
  db.query(
    `ALTER TABLE Klienci ADD COLUMN email VARCHAR(255) NULL`,
    (err) => { if (err && !/Duplicate column/i.test(err.message)) console.error('[klienci] ALTER Klienci.email:', err.message); }
  );
  db.query(
    `ALTER TABLE Klienci ADD COLUMN bez_maili TINYINT(1) NOT NULL DEFAULT 0`,
    (err) => { if (err && !/Duplicate column/i.test(err.message)) console.error('[klienci] ALTER Klienci.bez_maili:', err.message); }
  );

  // Idempotentna migracja: jednorazowa "ulga" na odwołanie zabiegu po czasie regulaminowym
  // (poniżej 24h przed wizytą) — prośba recepcji. Pierwsze takie odwołanie bez potrącenia
  // zadatku, kolejne już z potrąceniem — flaga + data muszą być edytowalne (recepcja mogła
  // omyłkowo zaznaczyć nie tego klienta).
  db.query(
    `ALTER TABLE Klienci ADD COLUMN odwolanie_ulga TINYINT(1) NOT NULL DEFAULT 0`,
    (err) => { if (err && !/Duplicate column/i.test(err.message)) console.error('[klienci] ALTER Klienci.odwolanie_ulga:', err.message); }
  );
  db.query(
    `ALTER TABLE Klienci ADD COLUMN odwolanie_ulga_data DATE DEFAULT NULL`,
    (err) => { if (err && !/Duplicate column/i.test(err.message)) console.error('[klienci] ALTER Klienci.odwolanie_ulga_data:', err.message); }
  );

  // Idempotentna migracja: tabela na "zaproponowane" sugestie retail (kosmetyki).
  // Wpis = user kliknął "✓ Zaproponowane" przy danej sugestii — sugestia znika
  // dla TEJ konkretnej transakcji (klient + kosmetyk + data_zakupu). Wraca przy
  // następnym zakupie tego samego kosmetyku (bo nowa data_zakupu — UNIQUE KEY).
  db.query(
    `CREATE TABLE IF NOT EXISTS Retail_Sugestie_Zaproponowane (
       id VARCHAR(50) PRIMARY KEY,
       tenant_id VARCHAR(50) NOT NULL,
       id_klienta VARCHAR(50) NOT NULL,
       kosmetyk VARCHAR(255) NOT NULL,
       data_zakupu DATE NOT NULL,
       data_zaproponowania DATETIME NOT NULL,
       kto VARCHAR(100),
       UNIQUE KEY uniq_retail (tenant_id, id_klienta, kosmetyk, data_zakupu),
       INDEX idx_klient (tenant_id, id_klienta)
     )`,
    (err) => {
      if (err) console.error('[klienci] CREATE Retail_Sugestie_Zaproponowane:', err.message);
    }
  );

  // Idempotentna migracja: pozycje "pominięte" w panelu "Do sprawdzenia" (Pulpit).
  // Recepcja oznacza martwy/nieaktualny wpis -> znika z panelu dla całego salonu.
  // klucz = identyfikator źródłowy (id zadatku albo id sprzedaży); rodzaj rozróżnia typ.
  db.query(
    `CREATE TABLE IF NOT EXISTS DoSprawdzeniaPominiete (
       id INT AUTO_INCREMENT PRIMARY KEY,
       tenant_id VARCHAR(50) NOT NULL,
       klucz VARCHAR(100) NOT NULL,
       rodzaj VARCHAR(20),
       pominiete_przez VARCHAR(120),
       data DATETIME NOT NULL,
       UNIQUE KEY uniq_pominiete (tenant_id, klucz),
       INDEX idx_tenant (tenant_id)
     )`,
    (err) => {
      if (err) console.error('[klienci] CREATE DoSprawdzeniaPominiete:', err.message);
    }
  );

  // Helper: generuj nowe ID klienta (numeryczne, max+1)
  function generujNoweIdKlienta(tenant_id, callback) {
    db.query(`SELECT MAX(CAST(id_klienta AS UNSIGNED)) as maxId FROM Klienci WHERE tenant_id = ?`, [tenant_id], (err, rows) => {
      const max = rows && rows[0] && rows[0].maxId ? parseInt(rows[0].maxId) : 1000;
      callback(max + 1);
    });
  }

  // ==========================================
  // GET /klienci
  // ==========================================
  router.get('/klienci', (req, res) => {
    const tenant_id = req.query.tenant_id;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    const action = req.query.action;

    if (action === 'get_clients') {
      // Klienci + aktywne zadatki — bez USUNIETY/ZANONIMIZOWANY (NULL = stare rekordy = aktywne)
      const showDeleted = String(req.query.showDeleted || '') === 'true';
      const filtrStatus = showDeleted ? '' : `AND (K.status = 'AKTYWNY' OR K.status IS NULL)`;
      // wizerunek = zgoda na publikację z Rejestru RODO (najnowszy wpis klienta; kilka
      // klientek ma >1 wpis). Podzapytanie w tym samym SELECT — kolejność zapytań bez
      // zmian (testy mockują sekwencyjnie). NULL = brak wpisu RODO; wpis bez wartości
      // = 'NIE'. Filtr „Zgoda na publikację" w Kartotece (prośba recepcji 2026-09-30).
      db.query(
        `SELECT K.id_klienta, K.imie_nazwisko, K.telefon, K.email, K.bez_maili, K.rodo, K.osw, K.status, K.ostrzezenie, K.zmarly, K.data_zgonu, K.data_usuniecia, K.kto_usunal, K.powod_usuniecia, K.odwolanie_ulga, K.odwolanie_ulga_data, K.zgody_rodo_reg,
                (SELECT COALESCE(R.wizerunek, 'NIE') FROM Rejestr_RODO R WHERE R.tenant_id = K.tenant_id AND R.id_klienta = K.id_klienta ORDER BY R.data_podpisu DESC LIMIT 1) AS wizerunek
           FROM Klienci K WHERE K.tenant_id = ? ${filtrStatus} ORDER BY K.imie_nazwisko`,
        [tenant_id],
        (err, klienci) => {
          if (err) return res.json({ klienci: [], zadatki: [] });

          // Zlicz dodatkowe dokumenty per klient (osobne zapytanie żeby nie psuć istniejącego SELECT)
          db.query(
            `SELECT id_klienta, COUNT(*) AS liczba FROM Dokumenty_Dodatkowe_Klienta WHERE tenant_id = ? GROUP BY id_klienta`,
            [tenant_id],
            (errDod, dodRows) => {
              if (errDod) console.error('[get_clients dod count]', errDod.message);
              const dodMap = new Map((dodRows || []).map(r => [String(r.id_klienta), Number(r.liczba) || 0]));

              const clients = (klienci || []).map(r => ({
                id: r.id_klienta,
                nazwa: r.imie_nazwisko,
                telefon: r.telefon || '',
                email: r.email || '',                       // 21.10.2026: adres do powiadomień o wizytach
                bez_maili: Number(r.bez_maili || 0),        // „nie chcę wiadomości o wizytach"
                rodo: r.rodo && (r.rodo.toUpperCase() === 'TAK' || r.rodo === '1' || r.rodo === 'TRUE'),
                osw: r.osw && (r.osw.toUpperCase() === 'TAK' || r.osw === '1' || r.osw === 'TRUE'),
                dodatkowe: dodMap.get(String(r.id_klienta)) || 0,
                // szybka rezerwacja (terminarz): skąd wziął się profil — 'link' = regulamin zaakceptowany online przy zadatku,
                // 'hold' = założony przy wpłacie bez wejścia w link (regulamin do podpisania w salonie); null = zwykła kartoteka
                rezerwacja_online: r.zgody_rodo_reg === 'Regulamin (online przy płatności)' ? 'link' : /szybka rezerwacja/i.test(String(r.zgody_rodo_reg || '')) ? 'hold' : null,
                status: r.status || 'AKTYWNY',
                ostrzezenie: r.ostrzezenie || null,
                zmarly: r.zmarly ? 1 : 0,
                data_zgonu: r.data_zgonu || null,
                data_usuniecia: r.data_usuniecia || null,
                kto_usunal: r.kto_usunal || null,
                powod_usuniecia: r.powod_usuniecia || null,
                odwolanie_ulga: r.odwolanie_ulga ? 1 : 0,
                odwolanie_ulga_data: r.odwolanie_ulga_data || null,
                // null = brak wpisu RODO; 'TAK' / 'NIE' / tekst zastrzeżenia (np. "bez twarzy")
                wizerunek: (r.wizerunek === undefined || r.wizerunek === null) ? null : String(r.wizerunek).trim()
              }));

              db.query(
                `SELECT id, id_klienta, data_wplaty, klient, kwota, metoda, cel FROM Zadatki WHERE tenant_id = ? AND typ = 'WPŁATA' AND (status = 'AKTYWNY' OR status IS NULL)`,
                [tenant_id],
                (err2, zadatki) => {
                  const aktywne = (zadatki || []).map(r => ({
                    id: r.id, id_klienta: String(r.id_klienta || ''),
                    data: r.data_wplaty, klient: String(r.klient || '').toLowerCase(),
                    kwota: parseFloat(r.kwota), metoda: r.metoda, cel: r.cel
                  }));
                  return res.json({ klienci: clients, zadatki: aktywne });
                }
              );
            }
          );
        }
      );

    } else if (action === 'get_ranking_zabiegi') {
      // Lista zabiegów/pakietów do chipa filtra w Rankingu — normalizacja jak w Analizie
      // Zabiegu (routes/analityka.js normalizeName): "Botoks" i "Botoks Dopłata" to jedno.
      (async () => {
        try {
          const od = req.query.od, doD = req.query.do;
          let where = `WHERE tenant_id = ? AND COALESCE(status,'') != 'USUNIĘTY' AND kwota > 0 AND zabieg IS NOT NULL AND zabieg != ''`;
          const paramy = [tenant_id];
          if (od) { where += ' AND data_sprzedazy >= ?'; paramy.push(od); }
          if (doD) { where += ' AND data_sprzedazy < DATE_ADD(?, INTERVAL 1 DAY)'; paramy.push(doD); }
          const rows = await q(`SELECT zabieg FROM Sprzedaz ${where}`, paramy);
          const mapa = new Map();
          rows.forEach(r => {
            const nazwa = String(r.zabieg || '').trim().replace(/(?:\s|-)*dopłata$/i, '').trim();
            if (!nazwa) return;
            mapa.set(nazwa, (mapa.get(nazwa) || 0) + 1);
          });
          const data = Array.from(mapa.entries())
            .map(([nazwa, liczba]) => ({ nazwa, liczba }))
            .sort((a, b) => b.liczba - a.liczba)
            .slice(0, 150);
          return res.json({ status: 'success', data });
        } catch (e) { return res.json({ status: 'error', message: e.message }); }
      })();

    } else if (action === 'get_client_ranking') {
      // Ranking klientów wg wydanych kwot (Klienci → Ranking) — prośba recepcji.
      // Celowo osobny endpoint/widok, nie dołożone do get_clients, żeby nie spowalniać
      // głównej listy klientów. Kwota liczona bezpośrednio z Sprzedaz.kwota (bez łączenia
      // z Platnosci) — ten sam wzorzec co roczne wydatki w Klubie (routes/lojalnosc.js),
      // więc inwariant "pomijaj metoda=mix" tu nie ma zastosowania.
      (async () => {
        try {
          const od = req.query.od, doD = req.query.do;
          if (!od || !doD) return res.json({ status: 'error', message: 'Podaj zakres dat (od, do).' });
          const zabiegFiltr = String(req.query.zabieg || '').trim();
          const kierunek = req.query.sortuj === 'rosnaco' ? 1 : -1;
          const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 200);
          const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

          const rows = await q(
            `SELECT id_klienta, kwota, zabieg FROM Sprzedaz
              WHERE tenant_id = ? AND COALESCE(status,'') != 'USUNIĘTY' AND kwota > 0
                AND id_klienta IS NOT NULL AND id_klienta != ''
                AND data_sprzedazy >= ? AND data_sprzedazy < DATE_ADD(?, INTERVAL 1 DAY)`,
            [tenant_id, od, doD]);

          const suma = new Map(); // id_klienta -> { suma, liczba }
          rows.forEach(r => {
            if (zabiegFiltr) {
              const nazwa = String(r.zabieg || '').trim().replace(/(?:\s|-)*dopłata$/i, '').trim();
              if (nazwa !== zabiegFiltr) return;
            }
            const id = String(r.id_klienta);
            const wpis = suma.get(id) || { suma: 0, liczba: 0 };
            wpis.suma += Number(r.kwota) || 0;
            wpis.liczba += 1;
            suma.set(id, wpis);
          });

          const klienciRows = await q(
            `SELECT id_klienta, imie_nazwisko, telefon FROM Klienci WHERE tenant_id = ? AND (status = 'AKTYWNY' OR status IS NULL)`,
            [tenant_id]);
          const klienciMap = new Map(klienciRows.map(k => [String(k.id_klienta), k]));

          const lista = Array.from(suma.entries())
            .filter(([id]) => klienciMap.has(id))
            .map(([id, w]) => ({
              id, nazwa: klienciMap.get(id).imie_nazwisko, telefon: klienciMap.get(id).telefon || '',
              suma: Math.round(w.suma * 100) / 100, liczba: w.liczba
            }))
            .sort((a, b) => kierunek * (a.suma - b.suma));

          const razem = lista.length;
          const strona = lista.slice(offset, offset + limit);
          return res.json({ status: 'success', data: strona, razem });
        } catch (e) { return res.json({ status: 'error', message: e.message }); }
      })();

    } else if (action === 'get_pakiety_z_aktywnymi_lista') {
      // Lista do rozwijanego filtra w trybie "Aktywne pakiety" — TYLKO nazwy, które mają
      // dziś co najmniej jeden niezakończony karnet (nie cała historia sprzedaży, jak w
      // get_ranking_zabiegi) — inaczej lista byłaby zaśmiecona dawno zamkniętymi tematami.
      // Sortowanie alfabetyczne przez localeCompare (nie zwykłe .sort() — psuje polskie znaki).
      (async () => {
        try {
          const rows = await q(
            `SELECT zabieg FROM Sprzedaz
              WHERE tenant_id = ? AND COALESCE(status, '') != 'USUNIĘTY'
                AND karnet_zamkniety_w IS NULL AND data_waznosci IS NOT NULL
                AND zabieg IS NOT NULL AND zabieg != ''`,
            [tenant_id]);
          const mapa = new Map();
          rows.forEach(r => {
            const nazwa = String(r.zabieg || '').trim().replace(/(?:\s|-)*dopłata$/i, '').trim();
            if (!nazwa) return;
            mapa.set(nazwa, (mapa.get(nazwa) || 0) + 1);
          });
          const data = Array.from(mapa.entries())
            .map(([nazwa, liczba]) => ({ nazwa, liczba }))
            .sort((a, b) => a.nazwa.localeCompare(b.nazwa));
          return res.json({ status: 'success', data });
        } catch (e) { return res.json({ status: 'error', message: e.message }); }
      })();

    } else if (action === 'get_aktywne_pakiety') {
      // "Aktywne pakiety" (Klienci → Ranking) — prośba recepcji, 2026-09-19: przy sprzedaży
      // urządzenia (np. Alma) trzeba znaleźć WSZYSTKICH klientów z niezakończonym karnetem
      // danego typu, niezależnie od tego, czy termin ważności już minął — inaczej niż
      // "Wygasające karnety" (tam liczy się tylko okno ≤14 dni do wygaśnięcia). Dopasowanie
      // po ZNORMALIZOWANEJ nazwie (jak get_client_ranking), nie LIKE — user wybiera z listy
      // rozwijanej, więc nazwa jest zawsze dokładna, bez literówek.
      (async () => {
        try {
          const zabiegFiltr = String(req.query.zabieg || '').trim();
          if (!zabiegFiltr) return res.json({ status: 'error', message: 'Wybierz zabieg/pakiet z listy.' });

          const rows = await q(
            `SELECT s.id, s.id_klienta, s.klient, s.zabieg, s.szczegoly,
                    DATE_FORMAT(s.data_waznosci, '%Y-%m-%d') AS data_waznosci,
                    DATEDIFF(s.data_waznosci, CURDATE()) AS diff,
                    s.zawieszenia_liczba, s.zawieszenia_dni_lacznie
               FROM Sprzedaz s
              WHERE s.tenant_id = ? AND COALESCE(s.status, '') != 'USUNIĘTY'
                AND s.karnet_zamkniety_w IS NULL AND s.data_waznosci IS NOT NULL
              ORDER BY diff ASC`,
            [tenant_id]);

          const pasujace = rows.filter(r =>
            String(r.zabieg || '').trim().replace(/(?:\s|-)*dopłata$/i, '').trim() === zabiegFiltr);

          const klienciRows = await q(
            `SELECT id_klienta, imie_nazwisko, telefon FROM Klienci WHERE tenant_id = ? AND (status = 'AKTYWNY' OR status IS NULL)`,
            [tenant_id]);
          const klienciMap = new Map(klienciRows.map(k => [String(k.id_klienta), k]));

          // Ten sam klient bywa w wynikach kilka razy (np. dwa osobne zakupy tego samego
          // pakietu z różnym rabatem) — recepcja zgłosiła, że dublowanie się myli. Grupujemy
          // po id_klienta (albo po nazwie, gdy brak karty), jeden wiersz = jedna osoba,
          // wszystkie jej pakiety w środku.
          const grupy = new Map(); // klucz -> { id_klienta, klient, telefon, pakiety: [] }
          pasujace.forEach(r => {
            const idK = String(r.id_klienta || '').trim();
            const klucz = idK || ('nazwa:' + String(r.klient || '').toLowerCase().trim());
            if (!grupy.has(klucz)) {
              const karta = idK ? klienciMap.get(idK) : null;
              grupy.set(klucz, {
                id_klienta: idK, klient: (karta && karta.imie_nazwisko) || r.klient || '',
                telefon: (karta && karta.telefon) || '', pakiety: []
              });
            }
            grupy.get(klucz).pakiety.push({
              id: r.id, zabieg: r.zabieg || '', szczegoly: r.szczegoly || '',
              data_waznosci: r.data_waznosci, diff: r.diff === null ? null : Number(r.diff),
              zawieszenia_liczba: Number(r.zawieszenia_liczba) || 0,
              zawieszenia_dni_lacznie: Number(r.zawieszenia_dni_lacznie) || 0
            });
          });
          // Najpilniejsi (najdawniej wygasło / najmniej dni zostało) na górze listy.
          const data = Array.from(grupy.values())
            .sort((a, b) => Math.min(...a.pakiety.map(p => p.diff ?? Infinity)) - Math.min(...b.pakiety.map(p => p.diff ?? Infinity)));

          return res.json({ status: 'success', data, razem: data.length });
        } catch (e) { return res.json({ status: 'error', message: e.message }); }
      })();

    } else if (action === 'get_client_profile_data') {
      const parametr = req.query.klient;
      let id = '', nazwa = '';
      try { const p = JSON.parse(parametr); id = String(p.id); nazwa = String(p.nazwa); } catch (e) { nazwa = String(parametr); }

      // Portfel — gdy znamy id_klienta, identyfikujemy WYŁĄCZNIE po ID
      // (zmiana imienia/nazwiska klientki nie rozłącza zadatków od profilu).
      const portfelQ = id
        ? `SELECT id, data_wplaty, typ, kwota, metoda, cel, status, pracownicy FROM Zadatki WHERE tenant_id = ? AND id_klienta = ? ORDER BY data_wplaty DESC`
        : `SELECT id, data_wplaty, typ, kwota, metoda, cel, status, pracownicy FROM Zadatki WHERE tenant_id = ? AND LOWER(klient) = LOWER(?) ORDER BY data_wplaty DESC`;
      const portfelParams = id ? [tenant_id, id] : [tenant_id, nazwa];

      db.query(portfelQ, portfelParams, (err1, zadatki) => {
        let saldo = 0;
        const historia = (zadatki || []).map(r => {
          const row = { id: r.id, data: r.data_wplaty, typ: r.typ, kwota: parseFloat(r.kwota), metoda: r.metoda, cel: r.cel, status: r.status, pracownicy: r.pracownicy || '' };
          if (row.typ === 'WPŁATA' && row.status === 'AKTYWNY') saldo += row.kwota;
          return row;
        });

        // Memo
        const memoQ = id
          ? `SELECT notatka FROM Memo WHERE tenant_id = ? AND id_klienta = ? LIMIT 1`
          : `SELECT notatka FROM Memo WHERE tenant_id = ? AND klient = ? LIMIT 1`;
        db.query(memoQ, [tenant_id, id || nazwa], (err2, memoRows) => {
          const memo = memoRows && memoRows.length > 0 ? { znaleziona: true, tresc: memoRows[0].notatka } : { znaleziona: false };

          // Retencja
          const retQ = id
            ? `SELECT data_kontaktu, id_klienta, klient, kategoria_filtr, status, notatka, pracownik FROM Retencja WHERE tenant_id = ? AND id_klienta = ? ORDER BY data_kontaktu DESC`
            : `SELECT data_kontaktu, id_klienta, klient, kategoria_filtr, status, notatka, pracownik FROM Retencja WHERE tenant_id = ? AND LOWER(klient) = LOWER(?) ORDER BY data_kontaktu DESC`;
          db.query(retQ, [tenant_id, id || nazwa], (err3, retRows) => {
            const retencjaData = (retRows || []).map(r => ({
              data: r.data_kontaktu, id_klienta: r.id_klienta, klient: r.klient,
              kampania: r.kategoria_filtr, status: r.status, notatka: r.notatka, pracownik: r.pracownik
            }));

            // Retail proposed — kosmetyki które user kliknął "✓ Zaproponowane"
            // (filtrowane we frontend, żeby nie pokazywać już dismissed sugestii)
            const retailQ = id
              ? `SELECT kosmetyk, data_zakupu, data_zaproponowania, kto FROM Retail_Sugestie_Zaproponowane WHERE tenant_id = ? AND id_klienta = ? ORDER BY data_zaproponowania DESC`
              : `SELECT kosmetyk, data_zakupu, data_zaproponowania, kto FROM Retail_Sugestie_Zaproponowane WHERE tenant_id = ? AND id_klienta = '' AND 1=0`;
            db.query(retailQ, id ? [tenant_id, id] : [tenant_id], (errR, rRows) => {
              const retailProposed = (rRows || []).map(r => ({
                kosmetyk: r.kosmetyk,
                data_zakupu: r.data_zakupu ? String(r.data_zakupu).slice(0, 10) : '',
                data_zaproponowania: r.data_zaproponowania,
                kto: r.kto || ''
              }));

            // Szukaj urodzin w tabelach miesięcznych
            const MIESIACE = ['Styczeń','Luty','Marzec','Kwiecień','Maj','Czerwiec','Lipiec','Sierpień','Wrzesień','Październik','Listopad','Grudzień'];
            const szukany = nazwa.toLowerCase().replace(/\s/g, '');
            let bdFound = false, bdPending = MIESIACE.length;
            const formatDDMM = (s) => {
              if (!s) return '';
              const str = String(s);
              const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
              if (iso) return `${iso[3]}.${iso[2]}`;
              return str.slice(0, 5);
            };
            MIESIACE.forEach(miesiac => {
              if (bdFound) { bdPending--; return; }
              // Pobieramy też id + telefon/sms/zgoda/komentarz — potrzebne do edycji daty urodzin z profilu klienta
              db.query(`SELECT id, imie, nazwisko, data_urodzin, nr_telefonu, sms, telefon, komentarz FROM \`${miesiac}\` WHERE tenant_id = ?`, [tenant_id], (bdErr, bdRows) => {
                if (!bdFound && !bdErr && bdRows) {
                  for (const r of bdRows) {
                    const n = String(r.nazwisko || ''), im = String(r.imie || '');
                    if ((n + im).toLowerCase().replace(/\s/g, '') === szukany ||
                        (im + n).toLowerCase().replace(/\s/g, '') === szukany) {
                      bdFound = true;
                      return res.json({
                        portfel: { saldo, historia },
                        memo,
                        retencja: retencjaData,
                        retail_proposed: retailProposed,
                        urodziny: {
                          znaleziona: true,
                          id: r.id,
                          miesiac,
                          data: formatDDMM(r.data_urodzin),
                          imie: r.imie,
                          nazwisko: r.nazwisko,
                          telefon: r.nr_telefonu || '',
                          sms: r.sms || '',
                          zgoda_tel: r.telefon || '',
                          komentarz: r.komentarz || ''
                        }
                      });
                    }
                  }
                }
                bdPending--;
                if (bdPending === 0 && !bdFound) {
                  return res.json({ portfel: { saldo, historia }, memo, retencja: retencjaData, retail_proposed: retailProposed, urodziny: { znaleziona: false } });
                }
              });
            });
            }); // close retailQ callback
          });
        });
      });

    } else if (action === 'get_wallet') {
      const parametr = req.query.klient;
      let id = '', nazwa = '';
      try { const p = JSON.parse(parametr); id = String(p.id); nazwa = String(p.nazwa); } catch (e) { nazwa = String(parametr); }

      // Gdy znamy id_klienta, identyfikujemy WYŁĄCZNIE po ID
      // (zmiana imienia/nazwiska klientki nie rozłącza zadatków od profilu).
      const sql = id
        ? `SELECT id, data_wplaty, typ, kwota, metoda, cel, status, pracownicy, bon, sprzedal FROM Zadatki WHERE tenant_id = ? AND id_klienta = ? ORDER BY data_wplaty DESC`
        : `SELECT id, data_wplaty, typ, kwota, metoda, cel, status, pracownicy, bon, sprzedal FROM Zadatki WHERE tenant_id = ? AND LOWER(klient) = LOWER(?)ORDER BY data_wplaty DESC`;
      const params = id ? [tenant_id, id] : [tenant_id, nazwa];

      db.query(sql, params, (err, rows) => {
        if (err) return res.json({ saldo: 0, historia: [] });
        let saldo = 0;
        const historia = (rows || []).map(r => {
          const row = { id: r.id, data: r.data_wplaty, typ: r.typ, kwota: parseFloat(r.kwota), metoda: r.metoda, cel: r.cel, status: r.status, pracownicy: r.pracownicy || '', bon: r.bon ? 1 : 0, sprzedal: r.sprzedal || null };
          if (row.typ === 'WPŁATA' && row.status === 'AKTYWNY') saldo += row.kwota;
          return row;
        });
        return res.json({ saldo, historia });
      });

    } else if (action === 'get_all_deposits') {
      db.query(
        `SELECT id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status FROM Zadatki WHERE tenant_id = ? ORDER BY data_wplaty DESC`,
        [tenant_id],
        (err, rows) => {
          if (err) return res.json([]);
          return res.json((rows || []).map(r => ({ id: r.id, id_klienta: r.id_klienta, data: r.data_wplaty, klient: r.klient, typ: r.typ, kwota: r.kwota, metoda: r.metoda, cel: r.cel, status: r.status })));
        }
      );

    } else if (action === 'ds_get_pominiete') {
      db.query(
        `SELECT klucz, rodzaj, pominiete_przez, DATE_FORMAT(data, '%Y-%m-%d %H:%i') AS data FROM DoSprawdzeniaPominiete WHERE tenant_id = ?`,
        [tenant_id],
        (err, rows) => {
          if (err) return res.json([]);
          return res.json((rows || []).map(r => ({ klucz: r.klucz, rodzaj: r.rodzaj, pominiete_przez: r.pominiete_przez || '', data: r.data })));
        }
      );

    } else if (action === 'ds_przeglad') {
      // Panel "Do sprawdzenia" — 3 lekkie zapytania w SQL zamiast pobierania
      // całej historii sprzedaży i wszystkich zadatków na front.
      // id_dopasowane = karta klienta znaleziona po nazwisku (backfill pustego id_klienta).
      const qZadatki = `
        SELECT z.id, z.id_klienta, z.klient, z.kwota, z.cel,
               DATEDIFF(CURDATE(), z.data_wplaty) AS dni,
               (SELECT k.id_klienta FROM Klienci k
                 WHERE k.tenant_id = z.tenant_id AND LOWER(k.imie_nazwisko) = LOWER(z.klient)
                   AND (k.status = 'AKTYWNY' OR k.status IS NULL) LIMIT 1) AS id_dopasowane
        FROM Zadatki z
        WHERE z.tenant_id = ? AND z.typ = 'WPŁATA' AND (z.status = 'AKTYWNY' OR z.status IS NULL OR z.status = '')
          AND (DATEDIFF(CURDATE(), z.data_wplaty) >= 45 OR COALESCE(z.id_klienta, '') = '')
        ORDER BY z.data_wplaty ASC`;
      const qKarnety = `
        SELECT s.id, s.klient, s.id_klienta, s.zabieg, s.szczegoly, s.grupa_id,
               s.zawieszenia_liczba, s.zawieszenia_dni_lacznie,
               DATE_FORMAT(s.data_sprzedazy, '%Y-%m-%d') AS data_zakupu,
               DATE_FORMAT(s.data_waznosci, '%Y-%m-%d') AS data_waznosci,
               DATEDIFF(s.data_waznosci, CURDATE()) AS diff,
               (SELECT k.id_klienta FROM Klienci k
                 WHERE k.tenant_id = s.tenant_id AND LOWER(k.imie_nazwisko) = LOWER(s.klient)
                   AND (k.status = 'AKTYWNY' OR k.status IS NULL) LIMIT 1) AS id_dopasowane
        FROM Sprzedaz s
        WHERE s.tenant_id = ? AND COALESCE(s.status, '') != 'USUNIĘTY'
          AND s.data_waznosci IS NOT NULL AND s.karnet_zamkniety_w IS NULL
          AND DATEDIFF(s.data_waznosci, CURDATE()) <= 14
        ORDER BY diff ASC`;
      const qPominiete = `SELECT klucz, rodzaj, pominiete_przez, DATE_FORMAT(data, '%Y-%m-%d %H:%i') AS data FROM DoSprawdzeniaPominiete WHERE tenant_id = ?`;
      db.query(qZadatki, [tenant_id], (e1, zadatki) => {
        if (e1) return res.json({ status: 'error', message: e1.message });
        db.query(qKarnety, [tenant_id], (e2, karnety) => {
          if (e2) return res.json({ status: 'error', message: e2.message });
          db.query(qPominiete, [tenant_id], (e3, pominiete) => {
            if (e3) return res.json({ status: 'error', message: e3.message });
            return res.json({
              status: 'success',
              zadatki: (zadatki || []).map(r => ({
                id: r.id, id_klienta: String(r.id_klienta || ''), klient: r.klient || '',
                kwota: parseFloat(r.kwota) || 0, cel: r.cel || '', dni: Number(r.dni) || 0,
                id_dopasowane: String(r.id_dopasowane || '')
              })),
              karnety: (karnety || []).map(r => ({
                id: r.id, id_klienta: String(r.id_klienta || ''), klient: r.klient || '',
                zabieg: r.zabieg || '', szczegoly: r.szczegoly || '', grupa_id: r.grupa_id || null,
                data_zakupu: r.data_zakupu, data_waznosci: r.data_waznosci, diff: Number(r.diff),
                id_dopasowane: String(r.id_dopasowane || ''),
                zawieszenia_liczba: Number(r.zawieszenia_liczba) || 0,
                zawieszenia_dni_lacznie: Number(r.zawieszenia_dni_lacznie) || 0
              })),
              pominiete: (pominiete || []).map(r => ({
                klucz: r.klucz, rodzaj: r.rodzaj, pominiete_przez: r.pominiete_przez || '', data: r.data
              }))
            });
          });
        });
      });

    } else if (action === 'get_client_memo') {
      const parametr = req.query.klient;
      let id = '', nazwa = '';
      try { const p = JSON.parse(parametr); id = String(p.id); nazwa = String(p.nazwa); } catch (e) { nazwa = String(parametr); }
      const sql = id
        ? `SELECT notatka FROM Memo WHERE tenant_id = ? AND id_klienta = ? LIMIT 1`
        : `SELECT notatka FROM Memo WHERE tenant_id = ? AND klient = ? LIMIT 1`;
      db.query(sql, [tenant_id, id || nazwa], (err, rows) => {
        if (err || !rows.length) return res.json({ znaleziona: false });
        return res.json({ znaleziona: true, tresc: rows[0].notatka });
      });

    } else if (action === 'get_suggestion_rules') {
      db.query(
        `SELECT matka, dziecko, argumentacja FROM Sugestie WHERE tenant_id = ?`,
        [tenant_id],
        (err, rows) => {
          if (err) return res.json([]);
          return res.json((rows || []).map(r => ({ matka: r.matka, dziecko: r.dziecko, opis: r.argumentacja })));
        }
      );

    } else {
      return res.json({ status: 'error', message: 'Nieznana akcja GET klienci: ' + action });
    }
  });

  // ==========================================
  // POST /klienci
  // ==========================================
  router.post('/klienci', (req, res) => {
    const d = req.body;
    const tenant_id = d.tenant_id;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    const action = d.action;

    if (action === 'add_client') {
      generujNoweIdKlienta(tenant_id, (noweId) => {
        const id = randomUUID();
        const tekstZgody = d.zgoda_regulamin ? 'Regulamin + RODO' : 'BRAK (Do uzupełnienia)';
        // Telefon zawsze przez normalizujTelefon (ten sam wzorzec co Klub) — telefony
        // komórkowe potrafią same podstawić prefiks kraju (+48) przy autouzupełnianiu,
        // a zapisany z prefiksem numer później nie zgadza się z tym, który klientka
        // podaje sama w apce Klubu. Kartoteka ma być zawsze "gołym" numerem.
        const telefonCzysty = normalizujTelefon(d.telefon);
        const emailCzysty = czystyEmail(d.email);
        db.query(
          `INSERT INTO Klienci (id, tenant_id, id_klienta, imie_nazwisko, telefon, email, data_rejestracji, zgody_rodo_reg, notatki) VALUES (?, ?, ?, ?, ?, ?, NOW(), ?, ?)`,
          [id, tenant_id, String(noweId), d.klient, telefonCzysty, emailCzysty, tekstZgody, 'Dodano przez: ' + (d.pracownik || '')],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });

            // Rejestr_Oświadczeń → Rejestr_RODO → odpowiedź (sekwencyjnie)
            const idOsw = randomUUID();
            const czyZgoda = d.zgoda_regulamin ? 'TAK' : 'NIE';
            db.query(
              `INSERT INTO \`Rejestr_Oświadczeń\` (id, tenant_id, id_klienta, data_podpisu, klient, zapoznanie_z_regulaminem, przekazano_wyciag, pracownik) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [idOsw, tenant_id, String(noweId), d.data_podpisu || null, d.klient, czyZgoda, czyZgoda, d.pracownik || ''],
              (errOsw) => {
                if (errOsw) console.error('[add_client] Rejestr_Oświadczeń INSERT failed:', errOsw.message);

                const idRodo = randomUUID();
                db.query(
                  `INSERT INTO Rejestr_RODO (id, tenant_id, klient, data_podpisu, wizerunek, newsletter_sms, kontakt_tel, newsletter_email, booksy_sms, email_adres, id_klienta, pracownik) VALUES (?, ?, ?, ?, 'NIE', 'NIE', 'NIE', 'NIE', 'Nie dotyczy', 'nie dotyczy', ?, ?)`,
                  [idRodo, tenant_id, d.klient, d.data_podpisu || null, String(noweId), d.pracownik || ''],
                  (errRodo) => {
                    if (errRodo) console.error('[add_client] Rejestr_RODO INSERT failed:', errRodo.message);

                    let opisLogu = `Nowy klient: ${d.klient} (ID: ${noweId}) [Tel: ${telefonCzysty || 'brak'}]`;
                    if (d.info_duplikat && d.info_duplikat !== '') opisLogu += ` UWAGA: ${d.info_duplikat}`;
                    zapiszLog(tenant_id, 'DODANIE KLIENTA', d.pracownik, opisLogu);
                    return res.json({ status: 'success', message: `Dodano klienta: ${d.klient} (ID: ${noweId})`, new_id: noweId, new_name: d.klient });
                  }
                );
              }
            );
          }
        );
      });

    } else if (action === 'add_client_fast_sales') {
      generujNoweIdKlienta(tenant_id, (noweId) => {
        const id = randomUUID();
        db.query(
          `INSERT INTO Klienci (id, tenant_id, id_klienta, imie_nazwisko, telefon, data_rejestracji, zgody_rodo_reg, notatki) VALUES (?, ?, ?, ?, '', NOW(), 'BRAK', ?)`,
          [id, tenant_id, String(noweId), d.klient, 'Szybka rejestracja przy sprzedaży (' + (d.pracownik || '') + ')'],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            const idOsw = randomUUID();
            db.query(
              `INSERT INTO \`Rejestr_Oświadczeń\` (id, tenant_id, id_klienta, klient, zapoznanie_z_regulaminem, przekazano_wyciag, pracownik) VALUES (?, ?, ?, ?, 'NIE', 'NIE', ?)`,
              [idOsw, tenant_id, String(noweId), d.klient, d.pracownik || ''],
              (errOsw) => {
                if (errOsw) console.error('[add_client_fast] Rejestr_Oświadczeń INSERT failed:', errOsw.message);
                return res.json({ status: 'success', message: `Utworzono konto: ${d.klient} (ID: ${noweId})`, new_id: noweId, new_name: d.klient });
              }
            );
          }
        );
      });

    } else if (action === 'edit_client_data') {
      db.query(
        `SELECT id_klienta, imie_nazwisko, telefon, email, bez_maili, notatki FROM Klienci WHERE tenant_id = ? AND id_klienta = ?`,
        [tenant_id, d.id],
        (err, rows) => {
          if (err || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta o ID: ' + d.id });
          const row = rows[0];
          let zmianyOpis = [];
          const teraz = new Date().toISOString().slice(0, 16);

          let noweNotatki = row.notatki || '';
          if (row.imie_nazwisko !== d.nowa_nazwa) {
            const wpisLogu = `[SYSTEM]: zmiana z "${row.imie_nazwisko}" na "${d.nowa_nazwa}" (${teraz})`;
            noweNotatki = noweNotatki ? noweNotatki + '\n' + wpisLogu : wpisLogu;
            zmianyOpis.push(`Nazwa: "${row.imie_nazwisko}" -> "${d.nowa_nazwa}"`);
          }
          // Telefon zawsze przez normalizujTelefon (patrz komentarz w add_client) — inaczej
          // prefiks kraju podstawiony automatycznie przez telefon staje się częścią kartoteki.
          const nowyTelefonCzysty = d.nowy_telefon ? normalizujTelefon(d.nowy_telefon) : '';
          if (nowyTelefonCzysty && String(row.telefon) !== nowyTelefonCzysty) {
            zmianyOpis.push(`Tel: "${row.telefon}" -> "${nowyTelefonCzysty}"`);
          }
          // E-mail: puste pole = świadome skasowanie adresu, wpis niebędący adresem odrzucamy
          // (inaczej do kartoteki wróciłoby „nie dotyczy" z Rejestru RODO). Zmiana adresu idzie
          // do notatek i do Dziennika — to dane kontaktowe klientki, nie drobiazg.
          const podanoEmail = Object.prototype.hasOwnProperty.call(d, 'nowy_email');
          const nowyEmail = podanoEmail ? czystyEmail(d.nowy_email) : (row.email || null);
          const pusteEmailem = podanoEmail && !String(d.nowy_email || '').trim();
          if (podanoEmail && !pusteEmailem && !nowyEmail) {
            return res.json({ status: 'error', message: 'To nie wygląda na adres e-mail. Popraw albo zostaw pole puste.' });
          }
          const emailDoZapisu = pusteEmailem ? null : nowyEmail;
          if (podanoEmail && String(row.email || '') !== String(emailDoZapisu || '')) {
            zmianyOpis.push(`E-mail: "${row.email || '—'}" -> "${emailDoZapisu || '—'}"`);
            const wpis = `[SYSTEM]: zmiana adresu e-mail (${teraz})`;
            noweNotatki = noweNotatki ? noweNotatki + '\n' + wpis : wpis;
          }
          const bezMaili = Object.prototype.hasOwnProperty.call(d, 'bez_maili') ? (d.bez_maili ? 1 : 0) : (row.bez_maili ? 1 : 0);
          if (Number(row.bez_maili || 0) !== bezMaili) zmianyOpis.push(bezMaili ? 'Wiadomości o wizytach: WYŁĄCZONE' : 'Wiadomości o wizytach: włączone');

          db.query(
            `UPDATE Klienci SET imie_nazwisko = ?, telefon = ?, email = ?, bez_maili = ?, notatki = ? WHERE tenant_id = ? AND id_klienta = ?`,
            [d.nowa_nazwa, nowyTelefonCzysty || row.telefon, emailDoZapisu, bezMaili, noweNotatki, tenant_id, d.id],
            (err2) => {
              if (err2) return res.json({ status: 'error', message: err2.message });
              if (zmianyOpis.length > 0) zapiszLog(tenant_id, 'EDYCJA DANYCH KLIENTA', d.pracownik || 'Admin', `ID ${d.id}: ${zmianyOpis.join(' | ')}`);
              return res.json({ status: 'success', message: 'Dane klienta zaktualizowane pomyślnie!' });
            }
          );
        }
      );

    } else if (action === 'save_client_memo') {
      // Sprawdź czy jest wpis
      const checkQ = d.id_klienta
        ? `SELECT id FROM Memo WHERE tenant_id = ? AND id_klienta = ? LIMIT 1`
        : `SELECT id FROM Memo WHERE tenant_id = ? AND klient = ? AND id_klienta IS NULL LIMIT 1`;
      db.query(checkQ, [tenant_id, d.id_klienta || d.klient], (err, rows) => {
        if (rows && rows.length > 0) {
          db.query(`UPDATE Memo SET notatka = ? WHERE tenant_id = ? AND id = ?`, [d.tresc, tenant_id, rows[0].id], () => {
            return res.json({ status: 'success', message: 'Zaktualizowano notatkę!' });
          });
        } else {
          // Sprawdź po nazwie klienta
          db.query(`SELECT id FROM Memo WHERE tenant_id = ? AND klient = ? LIMIT 1`, [tenant_id, d.klient], (err2, rows2) => {
            if (rows2 && rows2.length > 0) {
              db.query(
                `UPDATE Memo SET notatka = ?, id_klienta = ? WHERE tenant_id = ? AND id = ?`,
                [d.tresc, d.id_klienta || '', tenant_id, rows2[0].id],
                () => res.json({ status: 'success', message: 'Zaktualizowano notatkę (Nazwa)!' })
              );
            } else {
              const id = randomUUID();
              db.query(
                `INSERT INTO Memo (id, tenant_id, id_klienta, klient, notatka) VALUES (?, ?, ?, ?, ?)`,
                [id, tenant_id, d.id_klienta || '', d.klient, d.tresc],
                () => res.json({ status: 'success', message: 'Dodano nową notatkę!' })
              );
            }
          });
        }
      });

    } else if (action === 'manage_deposit') {
      const pracownik = d.pracownik || 'System';

      if (d.typ === 'WPŁATA') {
        const id = 'DEP-' + Date.now();
        const sprzedawcyStr = Array.isArray(d.sprzedawcy) ? d.sprzedawcy.join(', ') : (d.sprzedawcy || '');
        let kwota;
        try { kwota = parseKwota(d.kwota, 'kwota zadatku'); } catch (e) { return res.json({ status: 'error', message: e.message }); }

        // Walidacja sumy split przed jakimkolwiek zapisem
        if (d.metoda === 'Mix' && d.split_breakdown && Array.isArray(d.split_breakdown)) {
          const sumaSplit = d.split_breakdown.reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
          if (Math.abs(sumaSplit - kwota) > 0.01) {
            return res.json({ status: 'error', message: `Suma płatności Mix (${sumaSplit.toFixed(2)} zł) nie zgadza się z kwotą zadatku (${kwota.toFixed(2)} zł).` });
          }
        }

        // ticket #40: kto sprzedał voucher (pole w formularzu widoczne tylko, gdy salon ma prowizję za vouchery)
        const sprzedal = d.sprzedal ? String(d.sprzedal).trim().slice(0, 100) : null;
        db.query(
          `INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon, sprzedal) VALUES (?, ?, ?, NOW(), ?, 'WPŁATA', ?, ?, ?, 'AKTYWNY', ?, ?, ?)`,
          [id, tenant_id, d.id_klienta || '', d.klient, kwota, d.metoda || '', d.cel || '', sprzedawcyStr, d.bon ? 1 : 0, sprzedal],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            // Klub: wpłata zadatku = przekazanie środków → punkty (tylko członkom)
            setImmediate(() => lojalnosc.naliczZaZadatek(tenant_id, {
              zadatekId: id, id_klienta: d.id_klienta, kwota, opis: d.cel || 'Zadatek', pracownik: sprzedawcyStr
            }));

            const zakoncz = () => {
              // Voucher (11.12.2026): ten sam zapis co zadatek (wiersz w Zadatki z bon = 1); różni się tylko opisem w Dzienniku i komunikatem
              const voucher = !!d.voucher;
              zapiszLog(tenant_id, 'WPŁATA ZADATKU', pracownik, `Klient: ${d.klient} | Kwota: ${d.kwota} zł | Metoda: ${d.metoda} | Obsługa: ${sprzedawcyStr}${voucher ? ' | Voucher (bon podarunkowy)' : ''}`);
              return res.json({ status: 'success', message: voucher ? 'Voucher zapisany pomyślnie!' : 'Zadatek przyjęty pomyślnie!' });
            };

            // Mix split — sekwencyjnie, żeby nie tracić wpisów przy przerwaniu połączenia
            if (d.metoda === 'Mix' && d.split_breakdown && Array.isArray(d.split_breakdown)) {
              let si = 0;
              function nextSplit() {
                if (si >= d.split_breakdown.length) return zakoncz();
                const part = d.split_breakdown[si];
                const splitId = id + '-SPLIT-' + si;
                si++;
                db.query(
                  `INSERT INTO Platnosci (id, tenant_id, data_platnosci, klient, metoda_platnosci, kwota, status) VALUES (?, ?, NOW(), ?, ?, ?, 'AKTYWNY')`,
                  [splitId, tenant_id, d.klient || '', part.method || '', parseNumOpt(part.amount) || 0],
                  (splitErr) => {
                    if (splitErr) console.error('[split wpłata] INSERT Platnosci failed:', splitErr.message);
                    nextSplit();
                  }
                );
              }
              nextSplit();
            } else {
              zakoncz();
            }
          }
        );

      } else if (d.typ === 'EDIT_GOAL') {
        db.query(
          `UPDATE Zadatki SET cel = ? WHERE tenant_id = ? AND id = ?`,
          [d.nowy_cel, tenant_id, d.id_zadatku],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'EDYCJA ZADATKU', pracownik, `Zmiana celu na: ${d.nowy_cel}`);
            return res.json({ status: 'success', message: 'Zmieniono opis zadatku!' });
          }
        );

      } else if (d.typ === 'KARA' || d.typ === 'ZWROT') {
        const nowyStatus = d.typ === 'KARA' ? 'PRZEPADŁ (KARA)' : 'ZWRÓCONY';
        db.query(
          `UPDATE Zadatki SET status = ? WHERE tenant_id = ? AND id = ?`,
          [nowyStatus, tenant_id, d.id_zadatku],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'ROZLICZENIE ZADATKU', pracownik, `Akcja: ${d.typ} | ID: ${d.id_zadatku}`);
            // Klub: zwrot / przepadnięcie zadatku → cofnięcie punktów za wpłatę
            setImmediate(() => lojalnosc.resyncZadatek(tenant_id, d.id_zadatku));
            return res.json({ status: 'success', message: 'Status zmieniony na: ' + d.typ });
          }
        );

      } else if (d.typ === 'USUN') {
        if (!d.powod || String(d.powod).trim().length < 3) {
          return res.json({ status: 'error', message: 'Podaj powód usunięcia (min. 3 znaki).' });
        }
        db.query(
          `UPDATE Zadatki SET status = 'USUNIĘTY' WHERE tenant_id = ? AND id = ? AND status = 'AKTYWNY'`,
          [tenant_id, d.id_zadatku],
          (err, result) => {
            if (err) return res.json({ status: 'error', message: err.message });
            if (result.affectedRows === 0) return res.json({ status: 'error', message: 'Nie znaleziono aktywnego zadatku o podanym ID.' });
            zapiszLog(tenant_id, 'USUNIĘCIE ZADATKU (BŁĄD WPISU)', pracownik, `ID: ${d.id_zadatku} | Powód: ${String(d.powod).trim()}`);
            setImmediate(() => lojalnosc.resyncZadatek(tenant_id, d.id_zadatku));   // Klub: cofnij punkty
            return res.json({ status: 'success', message: 'Zadatek oznaczony jako USUNIĘTY.' });
          }
        );

      } else if (d.typ === 'EDIT_AMOUNT') {
        let kwota;
        try { kwota = parseKwota(d.nowa_kwota, 'nowa kwota'); } catch (e) { return res.json({ status: 'error', message: e.message }); }
        db.query(
          `UPDATE Zadatki SET kwota = ? WHERE tenant_id = ? AND id = ?`,
          [kwota, tenant_id, d.id_zadatku],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'KOREKTA ZADATKU', pracownik, `Zmiana kwoty: ${d.nowa_kwota} zł`);
            setImmediate(() => lojalnosc.resyncZadatek(tenant_id, d.id_zadatku));   // Klub: dostrój punkty
            return res.json({ status: 'success', message: 'Zaktualizowano kwotę zadatku!' });
          }
        );

      } else if (d.typ === 'EDIT_FULL') {
        let kwota;
        try { kwota = parseKwota(d.nowa_kwota, 'nowa kwota'); } catch (e) { return res.json({ status: 'error', message: e.message }); }
        // ticket #40: `nowy_sprzedal` pominięty = bez zmian; pusty napis = wyczyść; inaczej nowa osoba
        const zmienSprzedal = d.nowy_sprzedal !== undefined && d.nowy_sprzedal !== null;
        const nowySprzedal = zmienSprzedal ? (String(d.nowy_sprzedal).trim().slice(0, 100) || null) : null;
        db.query(
          `UPDATE Zadatki SET kwota = ?, metoda = ?, cel = ?, pracownicy = ?, status = COALESCE(?, status), data_wplaty = COALESCE(?, data_wplaty), sprzedal = CASE WHEN ? = 1 THEN ? ELSE sprzedal END WHERE tenant_id = ? AND id = ?`,
          [kwota, d.nowa_metoda || '', d.nowy_cel || '', d.nowi_pracownicy || '', d.nowy_status || null, d.nowa_data ? new Date(d.nowa_data) : null, zmienSprzedal ? 1 : 0, nowySprzedal, tenant_id, d.id_zadatku],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'EDYCJA ZADATKU', pracownik, `Kwota: ${d.nowa_kwota} zł | Status: ${d.nowy_status || 'bez zmian'}`);
            setImmediate(() => lojalnosc.resyncZadatek(tenant_id, d.id_zadatku));   // Klub: dostrój/cofnij punkty wg nowej kwoty i statusu
            return res.json({ status: 'success', message: 'Zaktualizowano dane zadatku!' });
          }
        );

      } else if (d.typ === 'OZNACZ_BON') {
        // Oznaczenie istniejącego zadatku jako bon podarunkowy (lub cofnięcie oznaczenia).
        // Potrzebne dla wpłat sprzed wprowadzenia znacznika — inaczej starego bonu
        // (np. kupionego 3.07) nie dałoby się przepisać.
        const czyBon = d.bon ? 1 : 0;
        db.query(
          `UPDATE Zadatki SET bon = ? WHERE tenant_id = ? AND id = ?`,
          [czyBon, tenant_id, d.id_zadatku],
          (err, result) => {
            if (err) return res.json({ status: 'error', message: err.message });
            if (result.affectedRows === 0) return res.json({ status: 'error', message: 'Nie znaleziono zadatku o podanym ID.' });
            zapiszLog(tenant_id, 'OZNACZENIE BONU', pracownik,
              `ID: ${d.id_zadatku} | ${czyBon ? 'oznaczono jako BON PODARUNKOWY' : 'cofnięto oznaczenie bonu'}`);
            return res.json({ status: 'success', message: czyBon ? 'Oznaczono jako bon podarunkowy.' : 'Cofnięto oznaczenie bonu.' });
          }
        );

      } else if (d.typ === 'PRZEPISZ') {
        // Przepisanie zadatku na innego klienta — np. bon kupiony na siebie i wręczony
        // komuś innemu. Zmieniamy WYŁĄCZNIE właściciela; kwota, data i metoda zostają
        // nietknięte, więc raport utargu z dnia wpłaty w ogóle się nie zmienia (inaczej
        // niż przy obejściu „usuń u jednego, dodaj u drugiego", które zabiera wpis
        // z raportu — wszystkie raporty pomijają status USUNIĘTY).
        const nowyId = String(d.nowy_id_klienta || '').trim();
        const nowyKlient = String(d.nowy_klient || '').trim();
        if (!nowyId || !nowyKlient) {
          return res.json({ status: 'error', message: 'Wskaż klienta, na którego przepisujemy zadatek.' });
        }
        if (!d.powod || String(d.powod).trim().length < 3) {
          return res.json({ status: 'error', message: 'Podaj powód przepisania (min. 3 znaki).' });
        }
        // Zadatek musi istnieć i być AKTYWNY — rozliczonego/zwróconego nie przepisujemy.
        db.query(
          `SELECT id_klienta, klient, kwota, status, bon FROM Zadatki WHERE tenant_id = ? AND id = ? LIMIT 1`,
          [tenant_id, d.id_zadatku],
          (errSel, rowsSel) => {
            if (errSel) return res.json({ status: 'error', message: errSel.message });
            if (!rowsSel || !rowsSel.length) return res.json({ status: 'error', message: 'Nie znaleziono zadatku o podanym ID.' });
            const z = rowsSel[0];
            // Przepisywać wolno WYŁĄCZNIE bony podarunkowe. Zwykła zaliczka należy do
            // konkretnej osoby i nie ma powodu, by wędrowała między kontami.
            if (!z.bon) {
              return res.json({ status: 'error', message: 'Przepisać można tylko bon podarunkowy. Ten wpis to zwykły zadatek — jeśli to bon, najpierw oznacz go jako bon.' });
            }
            if (String(z.status || '').toUpperCase() !== 'AKTYWNY') {
              return res.json({ status: 'error', message: `Przepisać można tylko AKTYWNY zadatek (ten ma status: ${z.status || 'brak'}).` });
            }
            const staryId = String(z.id_klienta || '').trim();
            if (staryId && staryId === nowyId) {
              return res.json({ status: 'error', message: 'Zadatek już należy do tego klienta.' });
            }
            // Aktualizujemy OBA pola — rozliczanie zadatków dopasowuje klienta raz po
            // id_klienta, a raz po nazwisku (sprzedaz.js), więc sama zmiana ID zostawiłaby
            // wpis w niespójnym stanie.
            db.query(
              `UPDATE Zadatki SET id_klienta = ?, klient = ? WHERE tenant_id = ? AND id = ? AND status = 'AKTYWNY'`,
              [nowyId, nowyKlient, tenant_id, d.id_zadatku],
              (err, result) => {
                if (err) return res.json({ status: 'error', message: err.message });
                if (result.affectedRows === 0) return res.json({ status: 'error', message: 'Nie udało się przepisać — zadatek zmienił status.' });
                zapiszLog(tenant_id, 'PRZEPISANIE ZADATKU', pracownik,
                  `ID: ${d.id_zadatku} | Kwota: ${z.kwota} zł | Z: ${z.klient || '—'} (${staryId || 'brak ID'}) → Na: ${nowyKlient} (${nowyId}) | Powód: ${String(d.powod).trim()}`);
                // Klub: punkty idą za środkami (decyzja usera 2026-07-28)
                setImmediate(() => lojalnosc.przepiszZadatek(tenant_id, d.id_zadatku, staryId, nowyId, pracownik));
                return res.json({ status: 'success', message: `Zadatek przepisany na: ${nowyKlient}.` });
              }
            );
          }
        );

      } else {
        return res.json({ status: 'error', message: 'Nieznana operacja: ' + d.typ });
      }

    } else if (action === 'merge_deposits') {
      const ids = d.ids;
      if (!ids || !ids.length) return res.json({ status: 'error', message: 'Brak IDs do scalenia' });

      db.query(
        `SELECT id, id_klienta, kwota FROM Zadatki WHERE tenant_id = ? AND id IN (?) AND (status = 'AKTYWNY' OR status IS NULL)`,
        [tenant_id, ids],
        (err, rows) => {
          if (err || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono aktywnych zadatków do scalenia.' });
          const suma = rows.reduce((s, r) => s + parseFloat(r.kwota), 0);
          const idKlientaDb = rows[0].id_klienta;
          const idsFound = rows.map(r => r.id);

          db.query(`UPDATE Zadatki SET status = 'SCALONY' WHERE tenant_id = ? AND id IN (?)`, [tenant_id, idsFound], (errUpd) => {
            if (errUpd) return res.json({ status: 'error', message: errUpd.message });
            const mergeId = 'DEP-MERGE-' + Date.now() + '-' + randomUUID().slice(0, 6);
            db.query(
              `INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status) VALUES (?, ?, ?, NOW(), ?, 'WPŁATA', ?, 'System', ?, 'AKTYWNY')`,
              [mergeId, tenant_id, idKlientaDb, d.klient, suma, d.nowy_cel],
              (err2) => {
                if (err2) {
                  // Cofnij — przywróć oryginalne zadatki jako aktywne
                  db.query(`UPDATE Zadatki SET status = 'AKTYWNY' WHERE tenant_id = ? AND id IN (?)`, [tenant_id, idsFound], () => {});
                  return res.json({ status: 'error', message: err2.message });
                }
                zapiszLog(tenant_id, 'SCALENIE ZADATKÓW', d.pracownik, `Scalono ${idsFound.length} wpłat na sumę ${suma.toFixed(2)} zł dla ${d.klient}`);
                // Klub: punkty przenoszą się ze scalonych zadatków na nowy (saldo bez zmian)
                setImmediate(() => {
                  idsFound.forEach(oid => lojalnosc.resyncZadatek(tenant_id, oid));
                  lojalnosc.naliczZaZadatek(tenant_id, { zadatekId: mergeId, id_klienta: idKlientaDb, kwota: suma, opis: d.nowy_cel || 'Zadatek (scalony)', pracownik: d.pracownik });
                });
                return res.json({ status: 'success', message: `Pomyślnie scalono ${idsFound.length} pozycji w jedną kwotę: ${suma.toFixed(2)} zł` });
              }
            );
          });
        }
      );

    } else if (action === 'soft_delete_client') {
      // 🗑️ Usuń duplikat — status=USUNIETY, przywracalne z logu
      const id_klienta = d.id_klienta;
      const powod = String(d.powod || 'Duplikat').slice(0, 250);
      const kto = d.user_log || '';
      if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });

      db.query(`SELECT imie_nazwisko, status FROM Klienci WHERE tenant_id=? AND id_klienta=? LIMIT 1`, [tenant_id, id_klienta], (e0, rows0) => {
        if (e0 || !rows0.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta' });
        const st = String(rows0[0].status || 'AKTYWNY').toUpperCase();
        if (st === 'USUNIETY' || st === 'ZANONIMIZOWANY') return res.json({ status: 'error', message: 'Klient już oznaczony: ' + st });

        db.query(
          `UPDATE Klienci SET status='USUNIETY', data_usuniecia=NOW(), kto_usunal=?, powod_usuniecia=? WHERE tenant_id=? AND id_klienta=?`,
          [kto, powod, tenant_id, id_klienta],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'USUNIECIE_KLIENTA', kto, JSON.stringify({ id_klienta, imie: rows0[0].imie_nazwisko, powod }));
            return res.json({ status: 'success' });
          }
        );
      });

    } else if (action === 'anonymize_client') {
      // 🔒 RODO anonimizacja — nieodwracalna. A3: Klienci + Rejestr_RODO + Rejestr_Oświadczeń + Memo
      const id_klienta = d.id_klienta;
      const powod = String(d.powod || '').slice(0, 250);
      const zadatek_action = String(d.zadatek_action || '').toLowerCase(); // 'zwroc' / 'przepadl' / 'zostaw' / ''
      const kto = d.user_log || '';
      if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });

      // Sprawdź saldo aktywnych zadatków
      db.query(
        `SELECT COALESCE(SUM(CASE WHEN typ='WPŁATA' AND (status='AKTYWNY' OR status IS NULL) THEN kwota ELSE 0 END), 0) AS saldo FROM Zadatki WHERE tenant_id=? AND id_klienta=?`,
        [tenant_id, id_klienta],
        (eS, sumRows) => {
          const saldo = Math.round(parseFloat((sumRows && sumRows[0] && sumRows[0].saldo) || 0) * 100) / 100;

          if (saldo > 0.01 && !['zwroc', 'przepadl', 'zostaw'].includes(zadatek_action)) {
            return res.json({ status: 'need_decision', saldo, message: 'Aktywny zadatek wymaga decyzji' });
          }

          db.query(`SELECT imie_nazwisko FROM Klienci WHERE tenant_id=? AND id_klienta=? LIMIT 1`, [tenant_id, id_klienta], (e1, kRows) => {
            if (e1 || !kRows.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta' });
            const stareImie = kRows[0].imie_nazwisko;
            const noweImie = `Klient #${id_klienta}`;

            // 1) Anonimizuj Klienci
            db.query(
              `UPDATE Klienci SET imie_nazwisko=?, telefon=NULL, notatki=NULL, status='ZANONIMIZOWANY', data_usuniecia=NOW(), kto_usunal=?, powod_usuniecia=? WHERE tenant_id=? AND id_klienta=?`,
              [noweImie, kto, powod, tenant_id, id_klienta],
              (eU) => {
                if (eU) return res.json({ status: 'error', message: eU.message });

                // 2) Anonimizuj Rejestr_RODO
                db.query(`UPDATE Rejestr_RODO SET klient=?, email_adres=NULL, email_kontaktowy=NULL WHERE tenant_id=? AND id_klienta=?`, [noweImie, tenant_id, id_klienta], () => {
                  // 3) Anonimizuj Rejestr_Oświadczeń
                  db.query("UPDATE `Rejestr_Oświadczeń` SET klient=? WHERE tenant_id=? AND id_klienta=?", [noweImie, tenant_id, id_klienta], () => {
                    // 4) Usuń Memo
                    db.query(`DELETE FROM Memo WHERE tenant_id=? AND id_klienta=?`, [tenant_id, id_klienta], () => {

                      // 5) Obsłuż zadatek (saldo > 0)
                      const finalize = () => {
                        zapiszLog(tenant_id, 'ANONIMIZACJA_KLIENTA', kto, JSON.stringify({ id_klienta, stareImie, powod, saldo, zadatek_action: zadatek_action || 'brak' }));
                        return res.json({ status: 'success', saldo, zadatek_action: zadatek_action || null });
                      };

                      if (saldo <= 0.01) return finalize();

                      const newZadatekId = randomUUID();

                      if (zadatek_action === 'zwroc') {
                        // Dopisz WYPŁATĘ równą saldu — zeruje saldo. data_wplaty przez SQL NOW()
                        // (obiekt Date z Node wszedłby ze złą godziną — mysql2 serializuje go
                        // wg strefy PROCESU Node, z pominięciem `SET time_zone` z db-strefa.js).
                        db.query(
                          `INSERT INTO Zadatki (id, tenant_id, data_wplaty, klient, id_klienta, typ, kwota, metoda, cel, status, pracownicy) VALUES (?, ?, NOW(), ?, ?, 'WYPŁATA', ?, 'System', 'Zwrot przy anonimizacji RODO', 'AKTYWNY', ?)`,
                          [newZadatekId, tenant_id, noweImie, id_klienta, saldo, kto],
                          () => finalize()
                        );
                      } else if (zadatek_action === 'przepadl') {
                        // Oznacz wszystkie aktywne wpłaty jako USUNIĘTE z powodem
                        db.query(
                          `UPDATE Zadatki SET status='USUNIĘTY', uwagi=CONCAT(COALESCE(uwagi,''),' [Przepadł przy anonimizacji RODO]') WHERE tenant_id=? AND id_klienta=? AND typ='WPŁATA' AND (status='AKTYWNY' OR status IS NULL)`,
                          [tenant_id, id_klienta],
                          () => finalize()
                        );
                      } else {
                        // 'zostaw' — anonimowy profil zachowuje saldo (zaktualizuj imię w klient)
                        db.query(`UPDATE Zadatki SET klient=? WHERE tenant_id=? AND id_klienta=?`, [noweImie, tenant_id, id_klienta], () => finalize());
                      }
                    });
                  });
                });
              }
            );
          });
        }
      );

    } else if (action === 'mark_deceased') {
      // ⚰️ Zmarły — soft-delete + flaga
      const id_klienta = d.id_klienta;
      const dataZgonu = d.data_zgonu || null;
      const kto = d.user_log || '';
      if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });

      db.query(`SELECT imie_nazwisko, status FROM Klienci WHERE tenant_id=? AND id_klienta=? LIMIT 1`, [tenant_id, id_klienta], (e, rows) => {
        if (e || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta' });
        if (String(rows[0].status || '').toUpperCase() === 'ZANONIMIZOWANY') return res.json({ status: 'error', message: 'Klient jest już zanonimizowany' });

        db.query(
          `UPDATE Klienci SET status='USUNIETY', zmarly=1, data_zgonu=?, data_usuniecia=NOW(), kto_usunal=?, powod_usuniecia='Zmarły' WHERE tenant_id=? AND id_klienta=?`,
          [dataZgonu, kto, tenant_id, id_klienta],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'OZNACZENIE_ZMARLY', kto, JSON.stringify({ id_klienta, imie: rows[0].imie_nazwisko, data_zgonu: dataZgonu }));
            return res.json({ status: 'success' });
          }
        );
      });

    } else if (action === 'klienci_migruj_maile') {
      // Jednorazowe przeniesienie adresów z Rejestru RODO do kartoteki (21.10.2026).
      // Adresy klientek istniały tylko w rejestrze zgód — wysyłka powiadomień o wizytach
      // potrzebuje ich w karcie klientki, gdzie recepcja może je poprawić.
      //
      // Zasady, bo to dane kontaktowe prawdziwych osób:
      //  • bierzemy wyłącznie wpisy wyglądające na adres (w rejestrze bywa „nie dotyczy"),
      //  • NIE nadpisujemy adresu już wpisanego w kartotece — ręczna poprawka jest ważniejsza,
      //  • przy kilku wpisach RODO jednej klientki bierzemy najnowszy podpis,
      //  • domyślnie tylko LICZYMY (podgląd); zapis dopiero przy wykonaj=true.
      const wykonaj = d.wykonaj === true || d.wykonaj === 'true';
      const kto = d.pracownik || d.user_log || '';
      db.query(
        `SELECT K.id_klienta, K.imie_nazwisko, K.email AS obecny,
                (SELECT R.email_kontaktowy FROM Rejestr_RODO R
                  WHERE R.tenant_id = K.tenant_id AND R.id_klienta = K.id_klienta AND R.email_kontaktowy LIKE '%@%.%'
                  ORDER BY R.data_podpisu DESC LIMIT 1) AS z_rodo
           FROM Klienci K
          WHERE K.tenant_id = ? AND (K.status = 'AKTYWNY' OR K.status IS NULL)`,
        [tenant_id],
        (err, rows) => {
          if (err) return res.json({ status: 'error', message: err.message });
          const doPrzeniesienia = (rows || []).filter(r => {
            const nowy = czystyEmail(r.z_rodo);
            return nowy && !String(r.obecny || '').trim();
          });
          const podglad = doPrzeniesienia.slice(0, 5).map(r => ({ klient: r.imie_nazwisko, email: czystyEmail(r.z_rodo) }));
          if (!wykonaj) {
            return res.json({ status: 'success', tryb: 'podglad', sprawdzonych: (rows || []).length, do_przeniesienia: doPrzeniesienia.length, przyklady: podglad,
              message: `Do przeniesienia: ${doPrzeniesienia.length} ${doPrzeniesienia.length === 1 ? 'adres' : 'adresów'}. Nic jeszcze nie zapisano.` });
          }
          if (!doPrzeniesienia.length) return res.json({ status: 'success', tryb: 'zapis', przeniesiono: 0, message: 'Nie ma czego przenosić.' });
          let zrobione = 0, bledy = 0, zostalo = doPrzeniesienia.length;
          doPrzeniesienia.forEach(r => {
            db.query(
              `UPDATE Klienci SET email = ? WHERE tenant_id = ? AND id_klienta = ? AND (email IS NULL OR TRIM(email) = '')`,
              [czystyEmail(r.z_rodo), tenant_id, r.id_klienta],
              (e2, wynik) => {
                if (e2) bledy++; else zrobione += (wynik && wynik.affectedRows) ? 1 : 0;
                if (--zostalo === 0) {
                  zapiszLog(tenant_id, 'MIGRACJA ADRESÓW', kto, `Przeniesiono z Rejestru RODO do kartoteki: ${zrobione}${bledy ? `, błędów: ${bledy}` : ''}`);
                  return res.json({ status: 'success', tryb: 'zapis', przeniesiono: zrobione, bledy,
                    message: `Przeniesiono ${zrobione} ${zrobione === 1 ? 'adres' : 'adresów'} do kartoteki.` });
                }
              }
            );
          });
        }
      );

    } else if (action === 'set_warning') {
      // ⚠️ Klient problematyczny (BAN) — flaga ostrzeżenia, NIE soft-delete
      const id_klienta = d.id_klienta;
      const opis = String(d.opis || '').trim();
      const kto = d.user_log || '';
      if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });
      if (!opis) return res.json({ status: 'error', message: 'Opis powodu jest wymagany' });

      db.query(`SELECT imie_nazwisko FROM Klienci WHERE tenant_id=? AND id_klienta=? LIMIT 1`, [tenant_id, id_klienta], (e, rows) => {
        if (e || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta' });
        const tekst = `BAN: ${opis}`.slice(0, 500);

        db.query(
          `UPDATE Klienci SET ostrzezenie=? WHERE tenant_id=? AND id_klienta=?`,
          [tekst, tenant_id, id_klienta],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'OZNACZENIE_BAN', kto, JSON.stringify({ id_klienta, imie: rows[0].imie_nazwisko, opis }));
            return res.json({ status: 'success' });
          }
        );
      });

    } else if (action === 'clear_warning') {
      // Anuluj BAN
      const id_klienta = d.id_klienta;
      const kto = d.user_log || '';
      if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });

      db.query(`SELECT imie_nazwisko, ostrzezenie FROM Klienci WHERE tenant_id=? AND id_klienta=? LIMIT 1`, [tenant_id, id_klienta], (e, rows) => {
        if (e || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta' });
        const stareOstrz = rows[0].ostrzezenie || '';

        db.query(
          `UPDATE Klienci SET ostrzezenie=NULL WHERE tenant_id=? AND id_klienta=?`,
          [tenant_id, id_klienta],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'ANULOWANIE_BAN', kto, JSON.stringify({ id_klienta, imie: rows[0].imie_nazwisko, stareOstrz }));
            return res.json({ status: 'success' });
          }
        );
      });

    } else if (action === 'set_odwolanie_ulga') {
      // ⏳ Jednorazowa "ulga" na odwołanie zabiegu po czasie regulaminowym wykorzystana
      const id_klienta = d.id_klienta;
      const data = d.data || null;
      const kto = d.user_log || '';
      if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });
      if (!data) return res.json({ status: 'error', message: 'Podaj datę wykorzystania' });

      db.query(`SELECT imie_nazwisko FROM Klienci WHERE tenant_id=? AND id_klienta=? LIMIT 1`, [tenant_id, id_klienta], (e, rows) => {
        if (e || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta' });

        db.query(
          `UPDATE Klienci SET odwolanie_ulga=1, odwolanie_ulga_data=? WHERE tenant_id=? AND id_klienta=?`,
          [data, tenant_id, id_klienta],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'ODWOLANIE_ULGA_USTAWIONA', kto, JSON.stringify({ id_klienta, imie: rows[0].imie_nazwisko, data }));
            return res.json({ status: 'success' });
          }
        );
      });

    } else if (action === 'clear_odwolanie_ulga') {
      // Cofnij flagę — np. omyłkowo zaznaczono innego klienta
      const id_klienta = d.id_klienta;
      const kto = d.user_log || '';
      if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });

      db.query(`SELECT imie_nazwisko, odwolanie_ulga_data FROM Klienci WHERE tenant_id=? AND id_klienta=? LIMIT 1`, [tenant_id, id_klienta], (e, rows) => {
        if (e || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta' });

        db.query(
          `UPDATE Klienci SET odwolanie_ulga=0, odwolanie_ulga_data=NULL WHERE tenant_id=? AND id_klienta=?`,
          [tenant_id, id_klienta],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'ODWOLANIE_ULGA_COFNIETA', kto, JSON.stringify({ id_klienta, imie: rows[0].imie_nazwisko, staraData: rows[0].odwolanie_ulga_data }));
            return res.json({ status: 'success' });
          }
        );
      });

    } else if (action === 'restore_client') {
      // ↩️ Przywróć (tylko USUNIETY — ZANONIMIZOWANY jest nieodwracalny)
      const id_klienta = d.id_klienta;
      const kto = d.user_log || '';
      if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });

      db.query(`SELECT imie_nazwisko, status FROM Klienci WHERE tenant_id=? AND id_klienta=? LIMIT 1`, [tenant_id, id_klienta], (e, rows) => {
        if (e || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono klienta' });
        const st = String(rows[0].status || 'AKTYWNY').toUpperCase();
        if (st === 'ZANONIMIZOWANY') return res.json({ status: 'error', message: 'Anonimizacja jest nieodwracalna (RODO)' });
        if (st === 'AKTYWNY') return res.json({ status: 'error', message: 'Klient już jest aktywny' });

        db.query(
          `UPDATE Klienci SET status='AKTYWNY', data_usuniecia=NULL, kto_usunal=NULL, powod_usuniecia=NULL, zmarly=0, data_zgonu=NULL WHERE tenant_id=? AND id_klienta=?`,
          [tenant_id, id_klienta],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'PRZYWROCENIE_KLIENTA', kto, JSON.stringify({ id_klienta, imie: rows[0].imie_nazwisko }));
            return res.json({ status: 'success' });
          }
        );
      });

    } else if (action === 'mark_retail_proposed') {
      // ✓ Zaproponowane — sugestia "Czas na zakupy" znika dla tej konkretnej
      // transakcji (id_klienta + kosmetyk + data_zakupu). Wraca przy następnym zakupie.
      const id_klienta = String(d.id_klienta || '').trim();
      const kosmetyk = String(d.kosmetyk || '').trim();
      const dataZakupu = String(d.data_zakupu || '').slice(0, 10); // YYYY-MM-DD
      const kto = String(d.user_log || d.pracownik || '').trim();
      if (!id_klienta || !kosmetyk || !dataZakupu) {
        return res.json({ status: 'error', message: 'Brak wymaganych pól (id_klienta, kosmetyk, data_zakupu)' });
      }
      const id = randomUUID();
      db.query(
        `INSERT INTO Retail_Sugestie_Zaproponowane (id, tenant_id, id_klienta, kosmetyk, data_zakupu, data_zaproponowania, kto)
         VALUES (?, ?, ?, ?, ?, NOW(), ?)
         ON DUPLICATE KEY UPDATE data_zaproponowania = NOW(), kto = VALUES(kto)`,
        [id, tenant_id, id_klienta, kosmetyk, dataZakupu, kto],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          zapiszLog(tenant_id, 'RETAIL ZAPROPONOWANY', kto, `Klient ID ${id_klienta}: ${kosmetyk} (zakup ${dataZakupu})`);
          return res.json({ status: 'success' });
        }
      );

    } else if (action === 'unmark_retail_proposed') {
      // ↩️ Cofnij zaproponowanie — sugestia wraca na listę
      const id_klienta = String(d.id_klienta || '').trim();
      const kosmetyk = String(d.kosmetyk || '').trim();
      const dataZakupu = String(d.data_zakupu || '').slice(0, 10);
      const kto = String(d.user_log || d.pracownik || '').trim();
      if (!id_klienta || !kosmetyk || !dataZakupu) {
        return res.json({ status: 'error', message: 'Brak wymaganych pól' });
      }
      db.query(
        `DELETE FROM Retail_Sugestie_Zaproponowane WHERE tenant_id = ? AND id_klienta = ? AND kosmetyk = ? AND data_zakupu = ? LIMIT 1`,
        [tenant_id, id_klienta, kosmetyk, dataZakupu],
        (err, result) => {
          if (err) return res.json({ status: 'error', message: err.message });
          if (!result.affectedRows) return res.json({ status: 'error', message: 'Nie znaleziono wpisu do cofnięcia' });
          zapiszLog(tenant_id, 'RETAIL COFNIĘCIE', kto, `Klient ID ${id_klienta}: ${kosmetyk} (zakup ${dataZakupu})`);
          return res.json({ status: 'success' });
        }
      );

    } else if (action === 'add_suggestion_rule') {
      const id = randomUUID();
      db.query(
        `INSERT INTO Sugestie (id, tenant_id, matka, dziecko, argumentacja, kto_dodal) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, tenant_id, d.matka, d.dziecko, d.opis || '', d.pracownik || ''],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          return res.json({ status: 'success', message: 'Dodano nową regułę sugestii!' });
        }
      );

    } else if (action === 'delete_suggestion_rule') {
      db.query(
        `DELETE FROM Sugestie WHERE tenant_id = ? AND matka = ? AND dziecko = ? LIMIT 1`,
        [tenant_id, d.matka, d.dziecko],
        (err, result) => {
          if (err) return res.json({ status: 'error', message: err.message });
          if (!result.affectedRows) return res.json({ status: 'error', message: 'Nie znaleziono reguły.' });
          return res.json({ status: 'success', message: 'Usunięto regułę.' });
        }
      );

    } else if (action === 'ds_pomin') {
      const klucz = String(d.klucz || '').trim();
      if (!klucz) return res.json({ status: 'error', message: 'Brak identyfikatora pozycji.' });
      db.query(
        `INSERT INTO DoSprawdzeniaPominiete (tenant_id, klucz, rodzaj, pominiete_przez, data)
         VALUES (?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE pominiete_przez = VALUES(pominiete_przez), data = NOW()`,
        [tenant_id, klucz, String(d.rodzaj || '').slice(0, 20), String(d.pracownik || '').slice(0, 120)],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          return res.json({ status: 'success', message: 'Pominięto pozycję.' });
        }
      );

    } else if (action === 'ds_przywroc') {
      // klucz pojedynczy lub 'ALL' = przywróć wszystkie pominięte w salonie
      if (String(d.klucz || '').toUpperCase() === 'ALL') {
        db.query(`DELETE FROM DoSprawdzeniaPominiete WHERE tenant_id = ?`, [tenant_id], (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          return res.json({ status: 'success', message: 'Przywrócono wszystkie pominięte pozycje.' });
        });
      } else {
        const klucz = String(d.klucz || '').trim();
        if (!klucz) return res.json({ status: 'error', message: 'Brak identyfikatora pozycji.' });
        db.query(`DELETE FROM DoSprawdzeniaPominiete WHERE tenant_id = ? AND klucz = ?`, [tenant_id, klucz], (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          return res.json({ status: 'success', message: 'Przywrócono pozycję.' });
        });
      }

    } else if (action === 'ds_przypisz_zadatek') {
      // Podpięcie zadatku bez id_klienta do istniejącej karty (panel "Do sprawdzenia").
      const idZadatku = String(d.id || '').trim();
      const idKlienta = String(d.id_klienta || '').trim();
      if (!idZadatku || !idKlienta) return res.json({ status: 'error', message: 'Brak id zadatku lub id klienta.' });
      db.query(`SELECT imie_nazwisko FROM Klienci WHERE tenant_id = ? AND id_klienta = ? LIMIT 1`, [tenant_id, idKlienta], (err, rows) => {
        if (err) return res.json({ status: 'error', message: err.message });
        if (!rows.length) return res.json({ status: 'error', message: 'Nie znaleziono karty klienta.' });
        db.query(
          `UPDATE Zadatki SET id_klienta = ? WHERE tenant_id = ? AND id = ? AND COALESCE(id_klienta, '') = ''`,
          [idKlienta, tenant_id, idZadatku],
          (err2, result) => {
            if (err2) return res.json({ status: 'error', message: err2.message });
            if (!result.affectedRows) return res.json({ status: 'error', message: 'Zadatek ma już podpiętą kartę albo nie istnieje.' });
            zapiszLog(tenant_id, 'PODPIĘCIE ZADATKU DO KARTY', d.pracownik || 'Admin', `Zadatek ${idZadatku} → klient ${rows[0].imie_nazwisko} (ID ${idKlienta})`);
            return res.json({ status: 'success', message: 'Podpięto zadatek do karty klienta.' });
          }
        );
      });

    } else {
      return res.json({ status: 'error', message: 'Nieznana akcja klienci POST: ' + action });
    }
  });

  return router;
};
