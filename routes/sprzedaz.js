// routes/sprzedaz.js
// Sprzedaż: sales_history, full_sales_history, sales_dictionary, add_sale, edit_sale, delete_sale,
//           add_sales_def, add_multi_sale, emergency_edit_sale, get_discounts, add_discount_def

const express = require('express');
const { parseKwota, parseIlosc, parseNumOpt, parseNum } = require('./utils');
const { randomUUID } = require('crypto');
const { makeZapiszLog } = require('./logi');
const { normalizujNazwe } = require('./nazwy');

// Imię pracownika jest KLUCZEM w wielu tabelach (tekst, nie id). Zmiana imienia przepisuje je wszędzie,
// gdzie służy do łączenia/filtrowania: zespół, PIN-login, terminarz (grafik, nieobecności, pozycje wizyt,
// zajęcia, usługi z listą wykonawców), sprzedaż (raporty per osoba), zadania, targety, konsultacje, foto.
// Dzienniki (Logi, Term_Historia, Term_Sprawy_Dziennik) zostają z historycznym brzmieniem — to zapisy zdarzeń.
const KOLUMNY_IMIENIA = [
  ['Pracownicy', 'imie'],
  ['`Użytkownicy`', 'imie_login'],
  ['Term_Pracownicy', 'pracownik'],
  ['Term_Grafik', 'pracownik'],
  ['Term_Nieobecnosci', 'pracownik'],
  ['Term_Pozycje', 'pracownik'],
  ['Term_Pozycje', 'wykonawca_fakt'],
  ['Term_Realizacje', 'wykonawca_fakt'],
  ['Term_Sprawy_Odczyt', 'pracownik'],
  ['Sprzedaz', 'sprzedawca'],
  ['Pracownicy_targety', 'pracownik'],
  ['Pracownicy_konsultacja', 'imie'],
  ['Zadania_Przypisani', 'przypisany'],
  ['Retencja', 'pracownik'],
  ['Lojalnosc_Punkty', 'pracownik'],
  ['FotoSesje', 'pracownik'],
  ['FotoZdjecia', 'pracownik'],
  ['Dokumenty_Dodatkowe_Klienta', 'pracownik'],
  // R16 (plan 16.11): kolejne cztery miejsca, w których imię jest kluczem, a zmiana je omijała
  ['Zadania', 'przypisane_do'],
  ['Wyniki_konsultacja', 'kto_wykonal'],
  ['Zadatki', 'pracownicy'],
  ['Term_Sprawy', 'wlasciciel'],
  ['Rejestr_RODO', 'pracownik'],
  ['`Rejestr_Oświadczeń`', 'pracownik'],
];
const { makeLojalnosc } = require('./lojalnosc');

module.exports = (db) => {
  const router = express.Router();
  const zapiszLog = makeZapiszLog(db);

  function q(sql, params) {
    return new Promise((res, rej) => db.query(sql, params, (e, r) => e ? rej(e) : res(r)));
  }

  // --- Czytelny opis karnetu do Dziennika Zdarzeń (2026-08-11) ---
  // Dziennik czyta recepcja, nie programista, a wpisy przy karnetach wyglądały tak:
  // "KARNET ZAKOŃCZONY — ID:202608061754188-3". Taki identyfikator nikomu nic nie mówi;
  // żeby sprawdzić, czyj to karnet, trzeba było szukać w bazie. Dobieramy więc nazwisko
  // klientki, nazwę zabiegu i daty. Identyfikator zostaje na końcu — bywa potrzebny
  // przy reklamacjach i przy szukaniu konkretnej pozycji sprzedaży.

  const dataPL = (v) => {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  };

  /**
   * Buduje opis w stylu:
   *   "Karolina B. — Endermologia Alliance · sprzedaż 06.08.2026 · ważność do 13.08.2026 (ID:...)"
   * Wołane PO wykonaniu UPDATE (rekord nadal istnieje), więc przy przedłużeniu pokazuje
   * już nową datę ważności. Nie blokuje odpowiedzi dla recepcji — log leci obok.
   */
  function opisKarnetu(tenant_id, grupowe, warKol, warVal, sztuk, gotowe) {
    const technicznie = grupowe ? `GRUPA:${warVal} (${sztuk} szt.)` : `ID:${warVal}`;
    db.query(
      `SELECT klient, zabieg, data_sprzedazy, data_waznosci FROM Sprzedaz
        WHERE tenant_id = ? AND ${warKol} = ? ORDER BY data_sprzedazy LIMIT 1`,
      [tenant_id, warVal],
      (err, rows) => {
        const r = Array.isArray(rows) ? rows[0] : null;
        // Gdy czegoś zabraknie, zapisujemy log w starej formie — brak opisu nie może
        // sprawić, że zdarzenie w ogóle nie trafi do Dziennika.
        if (err || !r) return gotowe(technicznie);

        const czesci = [`${r.klient || 'klient nieznany'} — ${r.zabieg || 'zabieg nieznany'}`];
        if (grupowe) czesci.push(`${sztuk} szt.`);
        if (dataPL(r.data_sprzedazy)) czesci.push(`sprzedaż ${dataPL(r.data_sprzedazy)}`);
        if (dataPL(r.data_waznosci)) czesci.push(`ważność do ${dataPL(r.data_waznosci)}`);

        gotowe(`${czesci.join(' · ')} (${technicznie})`);
      }
    );
  }

  // Hook Klubu (dodatek lojalnosc) — fire-and-forget, NIGDY nie blokuje sprzedaży.
  // Wołany przez setImmediate PO wysłaniu odpowiedzi, żeby nie opóźniać paragonu.
  const lojalnosc = makeLojalnosc(db);

  // Idempotentna migracja — kolumna rozróżniająca Kosmetyk vs Suplement.
  // Wartości: 'Kosmetyk' (default dla sprzedaży typu kosmetyk), 'Suplement' (typ='Witaminy'
  // w tabeli Magazyn). Pole NULL dla starszych wpisów i sprzedaży zabiegów.
  db.query(
    `ALTER TABLE Sprzedaz ADD COLUMN kategoria_produktu ENUM('Kosmetyk','Suplement') NULL`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER kategoria_produktu:', err.message);
      }
    }
  );

  // --- Ważność zabiegów/karnetów (2026-06) ---
  // Uslugi.waznosc_dni — ile dni ważny jest zabieg/pakiet od daty zakupu
  // (domyślnie 7; NULL = bezterminowo). Ustawiane w Administracja → Zabiegi.
  db.query(
    `ALTER TABLE Uslugi ADD COLUMN waznosc_dni INT NULL DEFAULT 7`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER Uslugi.waznosc_dni:', err.message);
      }
    }
  );
  // Sprzedaz.data_waznosci — konkretna data wygaśnięcia tego zakupu, zapisana
  // na sztywno przy sprzedaży (= data_sprzedazy + waznosc_dni). Edytowalna na
  // profilu klienta ("Przedłuż"). NULL = bezterminowo lub sprzedaż produktu.
  db.query(
    `ALTER TABLE Sprzedaz ADD COLUMN data_waznosci DATE NULL`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER Sprzedaz.data_waznosci:', err.message);
      }
    }
  );
  // Sprzedaz.karnet_zamkniety_w / _przez — ręczne oznaczenie "karnet zakończony"
  // (znika z alertów wygasania, żeby przeterminowane nie wisiały wiecznie).
  db.query(
    `ALTER TABLE Sprzedaz ADD COLUMN karnet_zamkniety_w DATETIME NULL`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER Sprzedaz.karnet_zamkniety_w:', err.message);
      }
    }
  );
  db.query(
    `ALTER TABLE Sprzedaz ADD COLUMN karnet_zamkniety_przez VARCHAR(100) NULL`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER Sprzedaz.karnet_zamkniety_przez:', err.message);
      }
    }
  );
  // Sprzedaz.grupa_id — wspólny identyfikator pozycji powielonych przyciskiem
  // "Duplikuj" w koszyku. Pozwala w profilu klienta scalić N identycznych
  // rekordów w jeden wiersz "N × cena". NULL = pojedyncza sprzedaż (nie grupa).
  db.query(
    `ALTER TABLE Sprzedaz ADD COLUMN grupa_id VARCHAR(40) NULL`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER Sprzedaz.grupa_id:', err.message);
      }
    }
  );
  // Sprzedaz.zawieszenia_liczba / _dni_lacznie — regulamin salonu pozwala zawiesić
  // ważność karnetu (np. wyjazd, choroba); do tej pory jedynym obejściem było ręczne
  // "Przedłuż", bez śladu ile razy i na ile dni to robiono (prośba recepcji, 2026-09-17).
  db.query(
    `ALTER TABLE Sprzedaz ADD COLUMN zawieszenia_liczba INT NOT NULL DEFAULT 0`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER Sprzedaz.zawieszenia_liczba:', err.message);
      }
    }
  );
  db.query(
    `ALTER TABLE Sprzedaz ADD COLUMN zawieszenia_dni_lacznie INT NOT NULL DEFAULT 0`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER Sprzedaz.zawieszenia_dni_lacznie:', err.message);
      }
    }
  );
  // Sprzedaz.zwrot_do_id — ID oryginalnej sprzedaży, której dotyczy zwrot.
  // Wpis zwrotu ma ujemną kwotę i dzisiejszą datę (stare raporty nietknięte).
  // NULL = zwykła sprzedaż. Suma zwrotów do jednego ID nie może przekroczyć
  // kwoty oryginału (walidacja w add_zwrot).
  db.query(
    `ALTER TABLE Sprzedaz ADD COLUMN zwrot_do_id VARCHAR(50) NULL`,
    (err) => {
      if (err && !/Duplicate column/i.test(err.message)) {
        console.error('[sprzedaz] ALTER Sprzedaz.zwrot_do_id:', err.message);
      }
    }
  );

  // Normalizuje ważność z formularza: '' / null / undefined / 0 / nie-liczba → null
  // (bezterminowo). Inaczej dodatnia liczba całkowita dni.
  function parseWaznoscDni(v) {
    if (v === '' || v === null || v === undefined) return null;
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n;
  }

  // Wariant/nazwa bez doklejonego sufiksu rabatu — front dokleja np. " [Rabat: -20%]"
  // albo " [🎂 Urodziny: -15%]". Ten sufiks psuł dopasowanie do katalogu Uslugi, przez co
  // ważność (waznosc_dni) nie była liczona i data_waznosci zostawała NULL. Obcinamy TYLKO
  // do dopasowania w Uslugi — zapisywana nazwa/szczegóły zostają pełne (z rabatem, do wyświetlania).
  function bezSufiksuRabatu(w) {
    return String(w == null ? '' : w).replace(/\s*\[[^\]]*\]\s*$/, '').trim();
  }

  // Formatuje wartość kolumny DATE do 'YYYY-MM-DD' (sterownik bywa zwraca Date albo string).
  function toDateStr(v) {
    if (!v) return null;
    if (v instanceof Date) {
      const y = v.getFullYear();
      const m = String(v.getMonth() + 1).padStart(2, '0');
      const dd = String(v.getDate()).padStart(2, '0');
      return `${y}-${m}-${dd}`;
    }
    return String(v).slice(0, 10);
  }

  // Snapshot daty wygaśnięcia zakupu = data sprzedaży + waznosc_dni dni.
  // Zwraca 'YYYY-MM-DD' albo null (bezterminowo / produkt / brak ważności).
  function obliczDataWaznosci(baseDate, waznoscDni) {
    const n = parseWaznoscDni(waznoscDni);
    if (n === null) return null;
    const d2 = new Date(baseDate.getTime());
    d2.setDate(d2.getDate() + n);
    const y = d2.getFullYear();
    const m = String(d2.getMonth() + 1).padStart(2, '0');
    const dd = String(d2.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  }

  // Sprawdza w Magazyn czy produkt o danej nazwie ma typ='Witaminy' → 'Suplement'.
  // Inaczej (Kremy/Olejek/Inne/NULL) → 'Kosmetyk'. Używa LIMIT 1 (różne partie tego
  // samego produktu mają zwykle ten sam typ).
  function rozpoznajKategorieProduktu(tenant_id, nazwa, cb) {
    if (!nazwa) return cb('Kosmetyk');
    db.query(
      `SELECT typ FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu = ? LIMIT 1`,
      [tenant_id, nazwa],
      (err, rows) => {
        if (err || !rows || !rows.length) return cb('Kosmetyk');
        const typ = String(rows[0].typ || '').trim();
        cb(typ === 'Witaminy' ? 'Suplement' : 'Kosmetyk');
      }
    );
  }

  // ==========================================
  // Helper: pobierz FIFO i zdejmij ze stanu
  // ==========================================
  function zdejmijZeStanuFIFO(tenant_id, nazwa, ilosc, pracownik, callback) {
    db.query(
      `SELECT id, ilosc, data_waznosci FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu = ? AND kategoria = 'Detal' AND ilosc > 0 ORDER BY data_waznosci ASC`,
      [tenant_id, nazwa],
      (err, rows) => {
        if (err) return callback(err);
        const totalDost = rows.reduce((s, r) => s + parseFloat(r.ilosc), 0);
        if (totalDost < parseFloat(ilosc)) return callback(new Error('Za mało towaru!'));
        let rem = parseFloat(ilosc);
        let logParts = '';
        let idx = 0;
        function next() {
          if (rem <= 0 || idx >= rows.length) {
            zapiszLog(tenant_id, 'SPRZEDAŻ DETAL', Array.isArray(pracownik) ? pracownik.join(',') : pracownik, `${nazwa}: ${logParts}`);
            return callback(null);
          }
          const row = rows[idx++];
          const stara = parseFloat(row.ilosc);
          const v = Math.min(stara, rem);
          rem -= v;
          logParts += `[ID:${row.id} -${v}] `;
          db.query(`UPDATE Magazyn SET ilosc = ? WHERE tenant_id = ? AND id = ?`, [stara - v, tenant_id, row.id], (updErr) => {
            if (updErr) return callback(updErr);
            next();
          });
        }
        next();
      }
    );
  }

  // ==========================================
  // Helper: parsuj pozycję sprzedaży kosmetyku
  // Format: zabieg = "Kosmetyk: NAZWA", szczegoly = "X szt." (lub "X,5 szt.")
  // Zwraca {nazwa, ilosc} lub null jeśli to nie kosmetyk.
  // ==========================================
  function parsujKosmetyk(zabieg, szczegoly) {
    const z = String(zabieg || '');
    const s = String(szczegoly || '');
    if (!z.toLowerCase().startsWith('kosmetyk:')) return null;
    const nazwa = z.replace(/^[Kk]osmetyk:\s*/, '').trim();
    const m = s.match(/(\d+(?:[.,]\d+)?)\s*szt/i);
    const il = m ? parseFloat(m[1].replace(',', '.')) : 0;
    if (!nazwa || !(il > 0)) return null;
    return { nazwa, ilosc: il };
  }

  // ==========================================
  // Helper: przywróć ilość kosmetyku do magazynu (dodaje do najstarszej partii FIFO)
  // Używany przy delete_sale i edit_sale gdy zmniejsza się ilość lub zmienia produkt.
  // ==========================================
  function przywrocDoMagazynu(tenant_id, nazwa, ilosc, pracownik, callback) {
    const il = parseFloat(String(ilosc).replace(',', '.'));
    if (!nazwa || !(il > 0)) return callback(null);
    db.query(
      `SELECT id, ilosc FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu = ? AND kategoria = 'Detal' ORDER BY data_waznosci ASC LIMIT 1`,
      [tenant_id, nazwa],
      (err, rows) => {
        if (err) return callback(err);
        if (rows.length === 0) {
          // Brak partii — nie tworzymy nowej (wymagałoby data_waznosci, cen, typu).
          // Logujemy ostrzeżenie żeby admin mógł ręcznie utworzyć partię.
          zapiszLog(tenant_id, 'OSTRZEŻENIE STANU', pracownik || 'System',
            `Nie udało się przywrócić ${il} szt. produktu "${nazwa}" — brak partii w magazynie. Dodaj partię ręcznie.`);
          return callback(null);
        }
        const r = rows[0];
        const nowa = parseFloat(r.ilosc) + il;
        db.query(
          `UPDATE Magazyn SET ilosc = ? WHERE tenant_id = ? AND id = ?`,
          [nowa, tenant_id, r.id],
          (uErr) => {
            if (uErr) return callback(uErr);
            zapiszLog(tenant_id, 'PRZYWRÓCENIE STANU', pracownik || 'System',
              `${nazwa}: +${il} szt. (partia ID:${r.id}, było ${r.ilosc} → ${nowa})`);
            callback(null);
          }
        );
      }
    );
  }

  // Helper: rozlicz zadatek automatycznie
  // Gdy znamy klientId, identyfikujemy WYŁĄCZNIE po ID (zmiana nazwiska nie rozłącza zadatków).
  function rozliczZadatekAutomatycznie(tenant_id, klientId, klientNazwa, kwotaDoPobrania, konkretneIdZadatku, pracownik, callback) {
    // Jawnie wybrane zadatki (recepcja wskazała konkretny depositId) dopuszczamy
    // NIEZALEŻNIE od dopasowania klienta — inaczej zadatek z pustym/rozjechanym
    // id_klienta nie zostałby rozliczony mimo że pieniądze pobrano. Incydent
    // Wiśniewska 17.06: DEP z pustym id_klienta nie wpadał do SELECT-u po id_klienta,
    // więc został AKTYWNY mimo sprzedaży Portfel+Dopłata. Nadal ograniczamy do tenant_id.
    const dozwoloneId = konkretneIdZadatku
      ? String(konkretneIdZadatku).split(',').map(s => s.trim()).filter(Boolean)
      : [];
    const params = [tenant_id];
    let whereKlient;
    if (klientId) { whereKlient = 'id_klienta = ?'; params.push(klientId); }
    else { whereKlient = 'LOWER(klient) = LOWER(?)'; params.push(klientNazwa || ''); }
    let whereIdJawne = '';
    if (dozwoloneId.length) {
      whereIdJawne = ` OR id IN (${dozwoloneId.map(() => '?').join(',')})`;
      params.push(...dozwoloneId);
    }
    // 11.12.2026: reszta po częściowym użyciu ma dziedziczyć znacznik bonu i obsługę — inaczej voucher po pierwszym zabiegu przestawał być voucherem
    const zadatekQ = `SELECT id, klient, kwota, cel, pracownicy, bon FROM Zadatki WHERE tenant_id = ? AND typ = 'WPŁATA' AND (status = 'AKTYWNY' OR status IS NULL) AND (${whereKlient}${whereIdJawne}) ORDER BY data_wplaty ASC`;
    db.query(
      zadatekQ,
      params,
      (err, rows) => {
        if (err || !rows.length) return callback && callback();
        let pozostalo = parseFloat(kwotaDoPobrania);
        let idx = 0;
        function next() {
          if (pozostalo <= 0 || idx >= rows.length) return callback && callback();
          const row = rows[idx++];
          if (dozwoloneId.length > 0 && !dozwoloneId.includes(String(row.id))) return next();
          const dostepne = parseFloat(row.kwota);
          if (dostepne <= pozostalo) {
            db.query(`UPDATE Zadatki SET status = 'WYKORZYSTANY' WHERE tenant_id = ? AND id = ?`, [tenant_id, row.id], () => {
              zapiszLog(tenant_id, 'UŻYCIE ZADATKU', pracownik, `Wykorzystano całość: ${dostepne.toFixed(2)} zł | Klient: ${row.klient} | Cel: ${row.cel} | ID: ${row.id}`);
              pozostalo -= dostepne;
              next();
            });
          } else {
            const reszta = dostepne - pozostalo;
            const idReszty = 'DEP-REST-' + Date.now() + '-' + randomUUID().slice(0, 6);
            db.query(`UPDATE Zadatki SET status = 'WYKORZYSTANY' WHERE tenant_id = ? AND id = ?`, [tenant_id, row.id], (errUpd) => {
              if (errUpd) {
                console.error('[rozliczZadatek] UPDATE failed:', errUpd.message);
                return callback && callback();
              }
              db.query(
                `INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES (?, ?, ?, NOW(), ?, 'WPŁATA', ?, 'System', ?, 'AKTYWNY', ?, ?)`,
                [idReszty, tenant_id, klientId || '', klientNazwa, reszta, 'Reszta z: ' + row.cel, row.pracownicy || null, row.bon ? 1 : 0],
                (errIns) => {
                  if (errIns) {
                    console.error('[rozliczZadatek] INSERT reszta failed:', errIns.message);
                    // Cofnij oznaczenie jako WYKORZYSTANY — zadatek wraca jako aktywny
                    db.query(`UPDATE Zadatki SET status = 'AKTYWNY' WHERE tenant_id = ? AND id = ?`, [tenant_id, row.id], () => {});
                    return callback && callback();
                  }
                  zapiszLog(tenant_id, 'UŻYCIE ZADATKU', pracownik, `Wykorzystano częściowo: ${pozostalo.toFixed(2)} zł (Zostało: ${reszta.toFixed(2)} zł) | Klient: ${row.klient}`);
                  pozostalo = 0;
                  next();
                }
              );
            });
          }
        }
        next();
      }
    );
  }

  // ==========================================
  // GET /sprzedaz
  // ==========================================
  router.get('/sprzedaz', (req, res) => {
    const tenant_id = req.query.tenant_id;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    const action = req.query.action;

    if (action === 'sales_history') {
      const today = new Date().toISOString().slice(0, 10);
      db.query(
        `SELECT id, data_sprzedazy, TIME_FORMAT(data_sprzedazy, '%H:%i') as czas_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, platnosc, id_klienta, typ_zabiegu, kategoria_produktu FROM Sprzedaz WHERE tenant_id = ? AND DATE(data_sprzedazy) = ? AND COALESCE(status, '') != 'USUNIĘTY' ORDER BY data_sprzedazy DESC LIMIT 50`,
        [tenant_id, today],
        (err, rows) => {
          if (err) return res.json([]);
          return res.json(rows.map(r => ({
            id: r.id, data: r.data_sprzedazy, czas: r.czas_sprzedazy, klient: r.klient, zabieg: r.zabieg,
            sprzedawca: r.sprzedawca, kwota: r.kwota, komentarz: r.komentarz,
            szczegoly: r.szczegoly, platnosc: r.platnosc, id_klienta: r.id_klienta,
            typ_zabiegu: r.typ_zabiegu || null
          })));
        }
      );

    } else if (action === 'full_sales_history') {
      db.query(
        `SELECT id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, platnosc, id_klienta, typ_zabiegu, kategoria_produktu, data_waznosci, karnet_zamkniety_w, karnet_zamkniety_przez, grupa_id, zwrot_do_id, zawieszenia_liczba, zawieszenia_dni_lacznie FROM Sprzedaz WHERE tenant_id = ? AND COALESCE(status, '') != 'USUNIĘTY' ORDER BY data_sprzedazy DESC`,
        [tenant_id],
        (err, rows) => {
          if (err) return res.json([]);
          return res.json(rows.map(r => ({
            data: r.data_sprzedazy, id: r.id, klient: r.klient, zabieg: r.zabieg,
            sprzedawca: r.sprzedawca, kwota: r.kwota, komentarz: r.komentarz,
            szczegoly: r.szczegoly, platnosc: r.platnosc, id_klienta: r.id_klienta,
            typ_zabiegu: r.typ_zabiegu || null,
            data_waznosci: r.data_waznosci ? toDateStr(r.data_waznosci) : null,
            karnet_zamkniety_w: r.karnet_zamkniety_w || null,
            karnet_zamkniety_przez: r.karnet_zamkniety_przez || null,
            grupa_id: r.grupa_id || null,
            zwrot_do_id: r.zwrot_do_id || null,
            zawieszenia_liczba: Number(r.zawieszenia_liczba) || 0,
            zawieszenia_dni_lacznie: Number(r.zawieszenia_dni_lacznie) || 0
          })));
        }
      );

    } else if (action === 'sales_dictionary') {
      // Pracownicy + Uslugi
      db.query(`SELECT imie FROM Pracownicy WHERE tenant_id = ? ORDER BY imie`, [tenant_id], (err1, pracownicy) => {
        db.query(`SELECT kategoria, wariant, cena, typ_zabiegu, waznosc_dni FROM Uslugi WHERE tenant_id = ? ORDER BY kategoria, wariant`, [tenant_id], (err2, uslugi) => {
          const pr = (pracownicy || []).map(r => r.imie).filter(Boolean);
          const zb = (uslugi || []).map(r => ({ kategoria: r.kategoria, wariant: r.wariant, cena: r.cena, typ_zabiegu: r.typ_zabiegu || null, waznosc_dni: (r.waznosc_dni === null || r.waznosc_dni === undefined) ? null : r.waznosc_dni }));
          return res.json({ pracownicy: pr.sort(), zabiegi: zb });
        });
      });

    } else if (action === 'get_discounts') {
      db.query(
        `SELECT id, nazwa, typ, wartosc FROM Rabaty WHERE tenant_id = ? AND UPPER(aktywny) = 'TAK'`,
        [tenant_id],
        (err, rows) => {
          if (err) return res.json([]);
          // `id` dodane 24.10.2026 (usuwanie rabatów z panelu); pozostałe pola bez zmian — sprzedaż czyta nazwa/typ/wartosc.
          return res.json(rows.map(r => ({ id: r.id, nazwa: r.nazwa, typ: r.typ, wartosc: parseFloat(r.wartosc) })));
        }
      );

    } else if (action === 'emergency_history') {
      const limit35 = new Date();
      limit35.setDate(limit35.getDate() - 35);
      db.query(
        `SELECT id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, platnosc, id_klienta, pracownik_dodajacy, czy_rozliczone, typ_zabiegu FROM Sprzedaz WHERE tenant_id = ? AND COALESCE(status, '') != 'USUNIĘTY' AND data_sprzedazy >= ? ORDER BY data_sprzedazy DESC`,
        [tenant_id, limit35.toISOString().slice(0, 10)],
        (err, rows) => {
          if (err) return res.json([]);
          return res.json(rows.map(r => ({
            id: r.id, data: r.data_sprzedazy, klient: r.klient, zabieg: r.zabieg,
            sprzedawca: r.sprzedawca, kwota: r.kwota, komentarz: r.komentarz,
            szczegoly: r.szczegoly, platnosc: r.platnosc, id_klienta: r.id_klienta,
            kto_dodal: r.pracownik_dodajacy, rozliczone: r.czy_rozliczone ? true : false,
            typ_zabiegu: r.typ_zabiegu || null
          })));
        }
      );

    } else {
      return res.json({ status: 'error', message: 'Nieznana akcja GET sprzedaz: ' + action });
    }
  });

  // ==========================================
  // POST /sprzedaz
  // ==========================================
  router.post('/sprzedaz', (req, res) => {
    const d = req.body;
    const tenant_id = d.tenant_id;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    const action = d.action;

    // --- ADD_SALE ---
    if (action === 'add_sale') {
      const now = new Date();
      const sprzedawca = Array.isArray(d.sprzedawca) ? d.sprzedawca.join(', ') : d.sprzedawca;
      const uniqueId = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 15);

      let _kwotaAdd;
      try { _kwotaAdd = parseKwota(d.kwota, 'kwota'); } catch (e) { return res.json({ status: 'error', message: e.message }); }

      // kategoria_produktu — wypełnia się tylko dla typu Kosmetyk po rozpoznaniu
      // typu w Magazyn (Witaminy → Suplement, inaczej → Kosmetyk). Zabiegi → NULL.
      let kategoriaProduktuAdd = null;
      let zabiegNazwaFinal = d.zabieg_nazwa;
      const doInsert = () => {
        // Snapshot typu zabiegu — best-effort lookup w Uslugi.
        // Próby (kolejno): exact CONCAT(kategoria,' ',wariant), exact kategoria, prefix.
        // Dla Kosmetyków NULL (osobny box w profilu).
        const insertWithTyp = (typZab, dataWaznosci) => {
          db.query(
            // data_sprzedazy przez SQL NOW() (nie przez zmienną `now` z Node) — mysql2 serializuje
            // obiekty Date wg strefy czasowej PROCESU Node (na serwerze: UTC), z pominięciem
            // `SET time_zone` ustawionego na połączeniu (db-strefa.js) — sprzedaż wchodziła
            // z godziną ~2h za wcześnie, mimo że ten sam fix już dawno działa dla Zadatków (NOW()).
            `INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, typ_zabiegu, kategoria_produktu, data_waznosci) VALUES (?, ?, NOW(), ?, ?, ?, ?, ?, ?, 'AKTYWNY', ?, ?, ?, ?, ?, ?)`,
            [uniqueId, tenant_id, d.klient, zabiegNazwaFinal, sprzedawca, _kwotaAdd, d.komentarz || '', d.szczegoly || '', d.platnosc || '', d.id_klienta || '', d.pracownik || '', typZab, kategoriaProduktuAdd, dataWaznosci || null],
            (err) => {
              if (err) return res.json({ status: 'error', message: err.message });
              zapiszLog(tenant_id, 'SPRZEDAŻ', sprzedawca, `${d.klient} | ${zabiegNazwaFinal} | ${d.kwota} zł`);
              const lojOpis = zabiegNazwaFinal;
              setImmediate(() => lojalnosc.naliczZaSprzedaz(tenant_id, {
                saleId: uniqueId, id_klienta: d.id_klienta, kwota: _kwotaAdd, opis: lojOpis, pracownik: sprzedawca, platnosc: d.platnosc
              }));
              return res.json({ status: 'success', message: 'Sprzedaż zarejestrowana!' });
            }
          );
        };
        if (d.typ_transakcji === 'Kosmetyk') {
          return insertWithTyp(null, null);
        }
        const nazwa = String(d.zabieg_nazwa || '').trim();
        // Wariant siedzi w `szczegoly` — frontend wysyła nazwa=kategoria, szczegoly=wariant.
        // '-' to placeholder selecta dla kategorii, która nie ma wariantów.
        const wariantRaw = String(d.szczegoly || '').trim();
        const wariant = wariantRaw === '-' ? '' : wariantRaw;

        // Dopasowanie po samej nazwie — fallback dla wywołań bez szczegółów
        // i nazw spoza cennika (np. "X Dopłata").
        const lookupPoNazwie = () => db.query(
          `SELECT typ_zabiegu, waznosc_dni FROM Uslugi
             WHERE tenant_id = ?
               AND (TRIM(CONCAT(kategoria,' ',COALESCE(wariant,''))) = TRIM(?)
                    OR TRIM(kategoria) = TRIM(?))
             ORDER BY (TRIM(CONCAT(kategoria,' ',COALESCE(wariant,''))) = TRIM(?)) DESC
             LIMIT 1`,
          [tenant_id, bezSufiksuRabatu(nazwa), bezSufiksuRabatu(nazwa), bezSufiksuRabatu(nazwa)],
          (errL, rowsL) => {
            const typZab = (rowsL && rowsL[0] && rowsL[0].typ_zabiegu) || null;
            const wazDni = (rowsL && rowsL[0]) ? rowsL[0].waznosc_dni : null;
            insertWithTyp(typZab, obliczDataWaznosci(now, wazDni));
          }
        );

        // NAJPIERW dokładne dopasowanie kategoria + wariant (jak add_multi_sale).
        // Bez wariantu kategoria mająca warianty o różnych typach (np. Adipologia
        // twarz/ciało) trafiała przez LIMIT 1 w losowy wiersz — stąd zabiegi
        // wpadające do przypadkowych zakładek w profilu klienta.
        db.query(
          `SELECT typ_zabiegu, waznosc_dni FROM Uslugi
             WHERE tenant_id = ? AND TRIM(kategoria) = TRIM(?) AND TRIM(COALESCE(wariant,'')) = TRIM(?)
             LIMIT 1`,
          [tenant_id, bezSufiksuRabatu(nazwa), bezSufiksuRabatu(wariant)],
          (errE, rowsE) => {
            if (rowsE && rowsE[0]) {
              return insertWithTyp(rowsE[0].typ_zabiegu || null, obliczDataWaznosci(now, rowsE[0].waznosc_dni));
            }
            lookupPoNazwie();
          }
        );
      };

      if (d.typ_transakcji === 'Kosmetyk') {
        // Rozpoznaj kategorię (Kosmetyk lub Suplement) po typie produktu w Magazyn —
        // i podmień prefix w zabieg_nazwa ("Kosmetyk: X" → "Suplement: X" jeśli Suplement).
        rozpoznajKategorieProduktu(tenant_id, d.produkt_nazwa, (kat) => {
          kategoriaProduktuAdd = kat;
          if (typeof zabiegNazwaFinal === 'string' && zabiegNazwaFinal.startsWith('Kosmetyk:')) {
            zabiegNazwaFinal = kat + ': ' + zabiegNazwaFinal.slice('Kosmetyk:'.length).trim();
          }
          zdejmijZeStanuFIFO(tenant_id, d.produkt_nazwa, d.ilosc_sztuk, d.sprzedawca, (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            doInsert();
          });
        });
      } else {
        doInsert();
      }

    // --- ADD_MULTI_SALE ---
    } else if (action === 'add_multi_sale') {
      const now = new Date();
      const sprzedawcyStr = Array.isArray(d.sprzedawca) ? d.sprzedawca.join(', ') : d.sprzedawca;
      const uniqueIdBase = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 15);

      // Rozlicz zadatki portfela — grupuj po depositId żeby uniknąć podwójnego rozliczenia
      // (frontend dzieli jeden zadatek na wiele pozycji, co przy sekwencyjnych wywołaniach
      //  powoduje że drugi call nie może znaleźć już WYKORZYSTANEGO oryginału)
      const depositSumy = {};
      (d.pozycje || []).forEach(p => {
        if ((p.platnosc === 'Portfel' || p.platnosc === 'Zadatek') && parseFloat(p.kwota) > 0) {
          const key = p.depositId || '__bez_id__';
          depositSumy[key] = (depositSumy[key] || 0) + parseFloat(p.kwota);
        }
      });
      const pozycjePortfel = Object.entries(depositSumy).map(([depositId, kwota]) => ({
        depositId: depositId === '__bez_id__' ? null : depositId,
        kwota
      }));
      let portfelIdx = 0;
      function rozliczPortfele() {
        if (portfelIdx >= pozycjePortfel.length) return zapiszPozycje();
        const p = pozycjePortfel[portfelIdx++];
        rozliczZadatekAutomatycznie(tenant_id, d.id_klienta, d.klient, p.kwota, p.depositId, sprzedawcyStr, rozliczPortfele);
      }

      function zapiszSplit(callback) {
        if (!d.split_breakdown || !Array.isArray(d.split_breakdown)) return callback();
        let si = 0;
        function nextSplit() {
          if (si >= d.split_breakdown.length) return callback();
          const part = d.split_breakdown[si++];
          const splitId = uniqueIdBase + '-SPLIT-' + si;
          db.query(
            // data_platnosci przez NOW() — patrz komentarz przy INSERT INTO Sprzedaz wyżej
            `INSERT INTO Platnosci (id, tenant_id, data_platnosci, klient, metoda_platnosci, kwota, status) VALUES (?, ?, NOW(), ?, ?, ?, 'AKTYWNY')`,
            [splitId, tenant_id, d.klient || '', part.method || '', parseFloat(part.amount) || 0],
            nextSplit
          );
        }
        nextSplit();
      }

      function zapiszPozycje() {
        const pozycje = d.pozycje || [];
        let idx = 0;
        function nextPoz() {
          if (idx >= pozycje.length) {
            zapiszLog(tenant_id, 'MULTI-SPRZEDAŻ', sprzedawcyStr, `Klient: ${d.klient} | ${pozycje.length} pozycji`);
            return res.json({ status: 'success', message: 'Zarejestrowano sprzedaż!' });
          }
          const poz = pozycje[idx++];
          const uniqueId = uniqueIdBase + '-' + idx;
          let zapisKategoria = poz.kategoria;
          let zapisSzczegoly = poz.wariant || '';
          // kategoria_produktu — pole nowe (2026-06-07). Tylko dla typu Kosmetyk
          // (rozróżnia Kosmetyk vs Suplement po typ w Magazyn). Dla Zabiegu/Zadatku NULL.
          let kategoriaProduktu = null;
          if (poz.typ === 'Kosmetyk') {
            zapisSzczegoly = poz.ilosc + ' szt.';
            // zapisKategoria zostanie ustawiona po rozpoznaniu typu (asynchronicznie)
          }
          let idZadatkuLog = '';
          if (poz.platnosc === 'Portfel' || poz.platnosc === 'Zadatek') idZadatkuLog = poz.depositId || '';

          let _kwotaPoz;
          try { _kwotaPoz = parseKwota(poz.kwota, 'kwota pozycji'); } catch (e) { return res.json({ status: 'error', message: e.message }); }

          // ── Typ Zadatek: zapis do tabeli Zadatki, nie Sprzedaz ──
          // Powstaje przy multisprzedaży — recepcja przyjmuje wpłatę na przyszły zabieg.
          // Nie wpływa na Sprzedaz, nie zmienia istniejącej logiki Portfel/Zadatek.
          if (poz.typ === 'Zadatek') {
            const opisCel = (poz.kategoria || '') + (poz.wariant ? ' — ' + poz.wariant : '');
            const cel = (opisCel || 'Zadatek').slice(0, 250);
            const komentarzDodatkowy = (poz.komentarz || '').trim();
            const finalCel = komentarzDodatkowy
              ? `${cel} | ${komentarzDodatkowy}`.slice(0, 250)
              : cel;
            db.query(
              `INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy)
               VALUES (?, ?, ?, NOW(), ?, 'WPŁATA', ?, ?, ?, 'AKTYWNY', ?)`,
              [uniqueId, tenant_id, d.id_klienta || '', d.klient || '', _kwotaPoz, poz.platnosc || '', finalCel, sprzedawcyStr],
              (errZ) => {
                if (errZ) {
                  console.error('[add_multi_sale] INSERT Zadatki failed:', errZ.message, '| poz:', poz);
                  return res.json({ status: 'error', message: 'Błąd zapisu zadatku: ' + errZ.message });
                }
                zapiszLog(tenant_id, 'ZADATEK WPŁATA (multi)', sprzedawcyStr, `Klient: ${d.klient} | ${finalCel} | ${_kwotaPoz.toFixed(2)} zł | ${poz.platnosc || ''}`);
                setImmediate(() => lojalnosc.naliczZaZadatek(tenant_id, {
                  zadatekId: uniqueId, id_klienta: d.id_klienta, kwota: _kwotaPoz, opis: finalCel, pracownik: sprzedawcyStr
                }));
                nextPoz();
              }
            );
            return; // ważne: nie wpadamy w INSERT Sprzedaz poniżej
          }

          // Snapshot typu zabiegu — lookup w Uslugi po (kategoria, wariant).
          // Dla Kosmetyków typ_zabiegu pozostaje NULL (mają osobny box w profilu klienta).
          const doInsertPoz = () => {
            const insertWithTyp = (typZab, dataWaznosci) => {
              db.query(
                // data_sprzedazy przez NOW() — patrz komentarz przy pierwszym INSERT INTO Sprzedaz w tym pliku
                `INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, id_zadatku, typ_zabiegu, kategoria_produktu, data_waznosci, grupa_id) VALUES (?, ?, NOW(), ?, ?, ?, ?, ?, ?, 'AKTYWNY', ?, ?, ?, ?, ?, ?, ?, ?)`,
                [uniqueId, tenant_id, d.klient, zapisKategoria, sprzedawcyStr, _kwotaPoz, poz.komentarz || '', zapisSzczegoly, poz.platnosc || '', d.id_klienta || '', d.pracownik || '', idZadatkuLog, typZab, kategoriaProduktu, dataWaznosci || null, poz.grupaId || null],
                (errIns) => {
                  if (!errIns) {
                    const lojOpis = zapisKategoria;
                    setImmediate(() => lojalnosc.naliczZaSprzedaz(tenant_id, {
                      saleId: uniqueId, id_klienta: d.id_klienta, kwota: _kwotaPoz, opis: lojOpis, pracownik: sprzedawcyStr, platnosc: poz.platnosc
                    }));
                  }
                  nextPoz();
                }
              );
            };
            if (poz.typ === 'Kosmetyk') {
              return insertWithTyp(null, null);
            }
            db.query(
              `SELECT typ_zabiegu, waznosc_dni FROM Uslugi WHERE tenant_id = ? AND TRIM(kategoria) = TRIM(?) AND TRIM(COALESCE(wariant,'')) = TRIM(?) LIMIT 1`,
              [tenant_id, poz.kategoria || '', bezSufiksuRabatu(poz.wariant)],
              (errL, rowsL) => {
                const typZab = (rowsL && rowsL[0] && rowsL[0].typ_zabiegu) || null;
                if (rowsL && rowsL[0]) return insertWithTyp(typZab, obliczDataWaznosci(now, rowsL[0].waznosc_dni));
                // Dopłata (portfel/zadatek): kategoria "X Dopłata" nie istnieje w Uslugi —
                // dziedziczymy typ_zabiegu, żeby snapshot nie był NULL.
                // Dopłata nie tworzy własnej ważności (data_waznosci = NULL).
                const m = String(poz.kategoria || '').match(/^(.+)\s+Dopłata$/);
                if (!m) return insertWithTyp(null, null);
                const bazowa = m[1];
                const fallbackKategoria = () => db.query(
                  `SELECT typ_zabiegu FROM Uslugi WHERE tenant_id = ? AND TRIM(kategoria) = TRIM(?) AND typ_zabiegu IS NOT NULL LIMIT 1`,
                  [tenant_id, bazowa],
                  (errB, rowsB) => insertWithTyp((rowsB && rowsB[0] && rowsB[0].typ_zabiegu) || null, null)
                );
                // Najpierw pozycja zabiegu głównego z TEGO SAMEGO paragonu — kategorie
                // z mieszanymi typami (np. Adipologie twarz/ciało) wymagają dokładnego wariantu.
                const siostrzana = pozycje.find(p2 => p2 !== poz && String(p2.kategoria || '').trim() === bazowa.trim());
                if (!siostrzana) return fallbackKategoria();
                db.query(
                  `SELECT typ_zabiegu FROM Uslugi WHERE tenant_id = ? AND TRIM(kategoria) = TRIM(?) AND TRIM(COALESCE(wariant,'')) = TRIM(?) AND typ_zabiegu IS NOT NULL LIMIT 1`,
                  [tenant_id, bazowa, siostrzana.wariant || ''],
                  (errS, rowsS) => {
                    if (rowsS && rowsS[0]) return insertWithTyp(rowsS[0].typ_zabiegu, null);
                    fallbackKategoria();
                  }
                );
              }
            );
          };

          if (poz.typ === 'Kosmetyk') {
            // Rozpoznaj kategorię (Kosmetyk lub Suplement) po typie w Magazyn —
            // typ='Witaminy' → Suplement, inaczej → Kosmetyk. Ustawiamy prefix
            // w "zabieg" zgodnie z kategorią żeby raporty rozumiały je oddzielnie.
            rozpoznajKategorieProduktu(tenant_id, poz.nazwa_produktu, (kat) => {
              kategoriaProduktu = kat;
              zapisKategoria = kat + ': ' + poz.nazwa_produktu;
              zdejmijZeStanuFIFO(tenant_id, poz.nazwa_produktu, poz.ilosc, sprzedawcyStr, (err) => {
                if (err) return res.json({ status: 'error', message: 'Błąd magazynu: ' + err.message });
                doInsertPoz();
              });
            });
          } else {
            doInsertPoz();
          }
        }
        nextPoz();
      }

      zapiszSplit(() => rozliczPortfele());

    // --- EDIT_SALE ---
    } else if (action === 'get_sale_mix') {
      // Zwraca rozbicie mixu dla danej sprzedaży.
      // Strategia:
      //  1) Prefix bazowego id sprzedaży → Platnosci.id LIKE 'BASE-SPLIT-%'.
      //  2) Fallback gdy prefix nie znajduje (stara sprzedaż / inny format ID):
      //     po klient + DATE(data_sprzedazy) = DATE(data_platnosci).
      const saleId = String(d.id || '').trim();
      if (!saleId) return res.json({ status: 'error', message: 'Brak id' });
      const baseMatch = saleId.match(/^(.+?)-\d+$/);
      const baseId = baseMatch ? baseMatch[1] : (saleId.length >= 15 ? saleId.substring(0, 15) : saleId);

      const zwroc = (matchedBy, rows, kwotaSprzedazy) => {
        const breakdown = (rows || []).map(r => ({ method: r.method, amount: parseFloat(r.amount) || 0 }));
        res.json({
          status: 'success',
          baseId,
          matched_by: matchedBy,
          kwota_sprzedazy: kwotaSprzedazy != null ? Number(kwotaSprzedazy) : null,
          breakdown
        });
      };

      // 1) prefix
      db.query(
        `SELECT id, metoda_platnosci AS method, kwota AS amount FROM Platnosci
         WHERE tenant_id = ? AND id LIKE ? AND COALESCE(status, '') != 'USUNIĘTY'
         ORDER BY id`,
        [tenant_id, baseId + '-SPLIT-%'],
        (err, rows) => {
          if (err) return res.json({ status: 'error', message: err.message });
          if (rows && rows.length > 0) return zwroc('prefix', rows, null);

          // 2) fallback: pobierz klient+data_sprzedazy ze Sprzedazy, potem szukaj Platnosci po nich
          db.query(
            `SELECT klient, kwota, DATE(data_sprzedazy) AS data_dnia FROM Sprzedaz WHERE tenant_id = ? AND id = ? LIMIT 1`,
            [tenant_id, saleId],
            (err2, sRows) => {
              if (err2 || !sRows || !sRows.length) return zwroc('none', [], null);
              const old = sRows[0];
              db.query(
                `SELECT id, metoda_platnosci AS method, kwota AS amount FROM Platnosci
                 WHERE tenant_id = ? AND klient = ? AND DATE(data_platnosci) = ?
                   AND COALESCE(status, '') != 'USUNIĘTY'
                 ORDER BY id`,
                [tenant_id, old.klient, old.data_dnia],
                (err3, fbRows) => {
                  if (err3) return zwroc('none', [], old.kwota);
                  if (fbRows && fbRows.length > 0) return zwroc('klient_data', fbRows, old.kwota);
                  return zwroc('none', [], old.kwota);
                }
              );
            }
          );
        }
      );

    } else if (action === 'edit_sale') {
      let _kwotaEdit;
      try { _kwotaEdit = parseKwota(d.kwota, 'kwota'); } catch (e) { return res.json({ status: 'error', message: e.message }); }

      db.query(
        `SELECT klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, platnosc, id_klienta, czy_rozliczone, data_sprzedazy FROM Sprzedaz WHERE tenant_id = ? AND id = ?`,
        [tenant_id, d.id],
        (err, rows) => {
          if (err || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono transakcji o ID: ' + d.id });
          if (tenant_id === 'boczki-salon-glowny-001' && rows[0].czy_rozliczone) {
            return res.json({ status: 'error', message: 'Transakcja jest już rozliczona przez Magdę. Cofnij rozliczenie przed edycją.' });
          }
          const old = rows[0];
          const newSprzedawca = Array.isArray(d.sprzedawca) ? d.sprzedawca.join(', ') : d.sprzedawca;
          let zmiany = [];
          if (String(old.sprzedawca) !== String(newSprzedawca)) zmiany.push(`Sprzedawca: ${old.sprzedawca} -> ${newSprzedawca}`);
          if (String(old.klient) !== String(d.klient)) zmiany.push(`Klient: ${old.klient} -> ${d.klient}`);
          if (d.id_klienta && String(old.id_klienta) !== String(d.id_klienta)) zmiany.push(`ID Klienta: ${old.id_klienta} -> ${d.id_klienta}`);
          if (String(old.zabieg) !== String(d.zabieg_nazwa)) zmiany.push(`Usługa: ${old.zabieg} -> ${d.zabieg_nazwa}`);
          if (Number(old.kwota).toFixed(2) !== Number(d.kwota).toFixed(2)) zmiany.push(`Kwota: ${old.kwota} -> ${d.kwota}`);
          if (String(old.szczegoly) !== String(d.szczegoly)) zmiany.push(`Szczegóły: ${old.szczegoly} -> ${d.szczegoly}`);
          if (String(old.platnosc) !== String(d.platnosc)) zmiany.push(`Płatność: ${old.platnosc} -> ${d.platnosc}`);

          // Magazyn — różnicowa korekta gdy edycja dotyczy kosmetyku
          const stary = parsujKosmetyk(old.zabieg, old.szczegoly);
          const nowy = parsujKosmetyk(d.zabieg_nazwa, d.szczegoly);

          // Pre-check: czy nowa pozycja kosmetyku ma pokrycie w magazynie
          const sprawdzDostepnoscNowego = (cb) => {
            if (!nowy) return cb(null);
            // Ten sam produkt, mniejsza/równa ilość — bez sprawdzania (zwracamy nadmiar)
            if (stary && stary.nazwa === nowy.nazwa && nowy.ilosc <= stary.ilosc) return cb(null);
            // Inaczej musimy zdjąć dodatkową ilość (różnicę lub całość nowego produktu)
            const doZdjecia = (stary && stary.nazwa === nowy.nazwa)
              ? (nowy.ilosc - stary.ilosc)   // ten sam produkt, większa ilość
              : nowy.ilosc;                  // inny produkt → cała nowa ilość
            db.query(
              `SELECT SUM(ilosc) AS total FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu = ? AND kategoria = 'Detal' AND ilosc > 0`,
              [tenant_id, nowy.nazwa],
              (sErr, sRows) => {
                if (sErr) return cb(sErr);
                const totalDost = parseFloat((sRows[0] || {}).total || 0);
                if (totalDost < doZdjecia) {
                  return cb(new Error(`Za mało towaru "${nowy.nazwa}" w magazynie (dostępne: ${totalDost}, potrzeba: ${doZdjecia})`));
                }
                cb(null);
              }
            );
          };

          sprawdzDostepnoscNowego((checkErr) => {
            if (checkErr) return res.json({ status: 'error', message: checkErr.message });

            // Re-lookup typu zabiegu jeśli zmieniła się nazwa zabiegu (snapshot)
            const updateSale = (typZab) => {
              const fields = ['klient = ?', 'zabieg = ?', 'sprzedawca = ?', 'kwota = ?', 'komentarz = ?', 'szczegoly = ?', 'platnosc = ?', 'id_klienta = ?'];
              const vals = [d.klient, d.zabieg_nazwa, newSprzedawca, _kwotaEdit, d.komentarz || '', d.szczegoly || '', d.platnosc || '', d.id_klienta || ''];
              if (typZab !== undefined) { fields.push('typ_zabiegu = ?'); vals.push(typZab); }
              vals.push(tenant_id, d.id);
              db.query(
                `UPDATE Sprzedaz SET ${fields.join(', ')} WHERE tenant_id = ? AND id = ?`,
                vals,
                (err2) => {
                  if (err2) return res.json({ status: 'error', message: err2.message });
                  zapiszLog(tenant_id, 'EDYCJA SPRZEDAŻY', d.pracownik, zmiany.length > 0 ? zmiany.join(' | ') : 'Edycja danych (bez kluczowych zmian)');
                  setImmediate(() => lojalnosc.skorygujEdycje(tenant_id, d.id, _kwotaEdit, d.pracownik));

                // Korekta magazynu + ewentualna aktualizacja mixu — po pomyślnym UPDATE
                const aktualizujMix = (cb) => {
                  // Tylko jeśli frontend przesłał świeży split_breakdown (user edytował składowe).
                  if (!Array.isArray(d.split_breakdown) || d.platnosc !== 'Mix') return cb();
                  const baseMatch = String(d.id).match(/^(.+?)-\d+$/);
                  const baseId = baseMatch ? baseMatch[1] : (String(d.id).length >= 15 ? String(d.id).substring(0, 15) : String(d.id));
                  // 1. DELETE stare split rows dla tego baseId
                  db.query(
                    `DELETE FROM Platnosci WHERE tenant_id = ? AND id LIKE ?`,
                    [tenant_id, baseId + '-SPLIT-%'],
                    (delErr) => {
                      if (delErr) { console.error('[edit_sale split DELETE]', delErr.message); return cb(); }
                      // 2. INSERT nowe split rows. Data = oryginalna data_sprzedazy (zachowuje raporty).
                      const dataPl = old.data_sprzedazy ? new Date(old.data_sprzedazy) : new Date();
                      let i = 0;
                      const next = () => {
                        if (i >= d.split_breakdown.length) return cb();
                        const part = d.split_breakdown[i++];
                        const splitId = `${baseId}-SPLIT-${i}`;
                        db.query(
                          `INSERT INTO Platnosci (id, tenant_id, data_platnosci, klient, metoda_platnosci, kwota, status) VALUES (?, ?, ?, ?, ?, ?, 'AKTYWNY')`,
                          [splitId, tenant_id, dataPl, d.klient || '', part.method || '', parseFloat(part.amount) || 0],
                          (insErr) => {
                            if (insErr) console.error('[edit_sale split INSERT]', insErr.message);
                            next();
                          }
                        );
                      };
                      next();
                    }
                  );
                };
                const finish = () => aktualizujMix(() => res.json({ status: 'success', message: 'Zaktualizowano transakcję!' }));

                if (stary && nowy && stary.nazwa === nowy.nazwa) {
                  // Ten sam produkt, różnica ilości
                  const diff = nowy.ilosc - stary.ilosc;
                  if (diff > 0) {
                    zdejmijZeStanuFIFO(tenant_id, nowy.nazwa, diff, d.pracownik, () => finish());
                  } else if (diff < 0) {
                    przywrocDoMagazynu(tenant_id, nowy.nazwa, -diff, d.pracownik, () => finish());
                  } else {
                    finish();
                  }
                } else {
                  // Zmiana produktu / typu — zwróć stary, zdejmij nowy (oba mogą być null)
                  const krok2 = () => {
                    if (nowy) {
                      zdejmijZeStanuFIFO(tenant_id, nowy.nazwa, nowy.ilosc, d.pracownik, () => finish());
                    } else {
                      finish();
                    }
                  };
                  if (stary) {
                    przywrocDoMagazynu(tenant_id, stary.nazwa, stary.ilosc, d.pracownik, () => krok2());
                  } else {
                    krok2();
                  }
                }
              }
            );
            };

            // Wywołanie updateSale: jeśli zmieniła się nazwa zabiegu — re-lookup typu, inaczej zostaw bez zmian
            if (String(old.zabieg) !== String(d.zabieg_nazwa)) {
              if (nowy !== null) {
                // Kosmetyk → typ_zabiegu = NULL (osobny box w profilu klienta)
                updateSale(null);
              } else {
                const nazwa = String(d.zabieg_nazwa || '').trim();
                // Wariant z `szczegoly` — bez niego kategoria z wariantami o różnych
                // typach trafiała przez LIMIT 1 w losowy wiersz (ten sam bug co w add_sale).
                const wariantRawE = String(d.szczegoly || '').trim();
                const wariantE = wariantRawE === '-' ? '' : wariantRawE;

                const lookupPoNazwieE = () => db.query(
                  `SELECT typ_zabiegu FROM Uslugi
                     WHERE tenant_id = ?
                       AND (TRIM(CONCAT(kategoria,' ',COALESCE(wariant,''))) = TRIM(?)
                            OR TRIM(kategoria) = TRIM(?))
                     ORDER BY (TRIM(CONCAT(kategoria,' ',COALESCE(wariant,''))) = TRIM(?)) DESC
                     LIMIT 1`,
                  [tenant_id, bezSufiksuRabatu(nazwa), bezSufiksuRabatu(nazwa), bezSufiksuRabatu(nazwa)],
                  (errL, rowsL) => {
                    const typZab = (rowsL && rowsL[0] && rowsL[0].typ_zabiegu) || null;
                    updateSale(typZab);
                  }
                );

                db.query(
                  `SELECT typ_zabiegu FROM Uslugi
                     WHERE tenant_id = ? AND TRIM(kategoria) = TRIM(?) AND TRIM(COALESCE(wariant,'')) = TRIM(?)
                     LIMIT 1`,
                  [tenant_id, bezSufiksuRabatu(nazwa), bezSufiksuRabatu(wariantE)],
                  (errE, rowsE) => {
                    if (rowsE && rowsE[0]) return updateSale(rowsE[0].typ_zabiegu || null);
                    lookupPoNazwieE();
                  }
                );
              }
            } else {
              updateSale(undefined); // typ_zabiegu nie zmieniany
            }
          });
        }
      );

    // --- DELETE_SALE ---
    } else if (action === 'delete_sale') {
      const pracownik = d.pracownik || 'Admin';
      db.query(
        `SELECT klient, zabieg, kwota, id_zadatku, czy_rozliczone, szczegoly FROM Sprzedaz WHERE tenant_id = ? AND id = ?`,
        [tenant_id, d.id],
        (err, rows) => {
          if (err || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono transakcji o takim ID.' });
          if (tenant_id === 'boczki-salon-glowny-001' && rows[0].czy_rozliczone) {
            return res.json({ status: 'error', message: 'Transakcja jest już rozliczona przez Magdę. Cofnij rozliczenie przed usunięciem.' });
          }
          const row = rows[0];
          db.query(
            `UPDATE Sprzedaz SET status = 'USUNIĘTY' WHERE tenant_id = ? AND id = ?`,
            [tenant_id, d.id],
            (err2) => {
              if (err2) return res.json({ status: 'error', message: err2.message });
              zapiszLog(tenant_id, 'USUNIĘCIE SPRZEDAŻY', pracownik, `Klient: ${row.klient} | Usługa: ${row.zabieg} | Kwota: ${row.kwota} zł | ID: ${d.id}`);
              setImmediate(() => lojalnosc.kompensujUsuniecie(tenant_id, d.id, pracownik));

              // Przywrócenie stanu magazynu, jeśli to była sprzedaż kosmetyku
              const kosm = parsujKosmetyk(row.zabieg, row.szczegoly);
              if (kosm) {
                przywrocDoMagazynu(tenant_id, kosm.nazwa, kosm.ilosc, pracownik, () => {});
              }

              // Auto-zwrot zadatku
              let restoreMsg = '';
              if (row.id_zadatku) {
                const idsToRestore = String(row.id_zadatku).split(',').filter(Boolean);
                if (idsToRestore.length > 0) {
                  db.query(
                    `UPDATE Zadatki SET status = 'AKTYWNY' WHERE tenant_id = ? AND id IN (?)`,
                    [tenant_id, idsToRestore],
                    (err3, result3) => {
                      if (!err3 && result3.affectedRows > 0) {
                        zapiszLog(tenant_id, 'AUTO-ZWROT ZADATKU', 'System', `Przywrócono zadatek po usunięciu sprzedaży ${d.id}`);
                        restoreMsg = '\n Zadatek wrócił na konto klienta!';
                      }
                    }
                  );
                }
              }

              // Oznacz platnosci mix
              let parts = String(d.id).split('-');
              if (parts.length >= 2) {
                parts.pop();
                const baseId = parts.join('-');
                db.query(
                  `UPDATE Platnosci SET status = 'USUNIĘTY' WHERE tenant_id = ? AND id LIKE ?`,
                  [tenant_id, '%' + baseId + '%'],
                  () => {}
                );
              }

              return res.json({ status: 'success', message: 'Transakcja pomyślnie usunięta.' + restoreMsg });
            }
          );
        }
      );

    // --- ADD_ZWROT ---
    // Zwrot (pełny lub częściowy) do istniejącej sprzedaży. NIE modyfikuje
    // oryginału — tworzy NOWY wpis z ujemną kwotą i dzisiejszą datą, więc
    // historyczne raporty pozostają nietknięte, a utarg dnia zwrotu maleje.
    } else if (action === 'add_zwrot') {
      const pracownik = d.pracownik || 'Admin';
      const metoda = String(d.metoda || '').trim();
      const powod = String(d.powod || '').trim();

      let _kwotaZwrotu;
      try { _kwotaZwrotu = parseKwota(d.kwota, 'kwota zwrotu'); } catch (e) { return res.json({ status: 'error', message: e.message }); }
      if (!(_kwotaZwrotu > 0)) return res.json({ status: 'error', message: 'Kwota zwrotu musi być większa od zera.' });
      if (!['Gotówka', 'Karta', 'Przelew'].includes(metoda)) return res.json({ status: 'error', message: 'Wybierz sposób zwrotu: Gotówka, Karta lub Przelew.' });
      if (!powod) return res.json({ status: 'error', message: 'Podaj powód zwrotu (notatka będzie widoczna w historii klienta).' });

      db.query(
        `SELECT id, klient, id_klienta, zabieg, kwota, szczegoly, typ_zabiegu, kategoria_produktu, data_sprzedazy, zwrot_do_id FROM Sprzedaz WHERE tenant_id = ? AND id = ? AND COALESCE(status, '') != 'USUNIĘTY'`,
        [tenant_id, d.id],
        (err, rows) => {
          if (err || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono transakcji o takim ID.' });
          const orig = rows[0];
          if (orig.zwrot_do_id || String(orig.zabieg || '').startsWith('ZWROT')) {
            return res.json({ status: 'error', message: 'Nie można zrobić zwrotu do zwrotu.' });
          }
          const kwotaOryg = parseFloat(orig.kwota) || 0;
          if (!(kwotaOryg > 0)) return res.json({ status: 'error', message: 'Ta pozycja nie ma dodatniej kwoty — zwrot niemożliwy.' });

          // Suma dotychczasowych zwrotów do tej sprzedaży (kwoty ujemne)
          db.query(
            `SELECT COALESCE(SUM(kwota), 0) AS suma FROM Sprzedaz WHERE tenant_id = ? AND zwrot_do_id = ? AND COALESCE(status, '') != 'USUNIĘTY'`,
            [tenant_id, orig.id],
            (err2, rows2) => {
              if (err2) return res.json({ status: 'error', message: err2.message });
              const juzZwrocono = Math.abs(parseFloat(rows2[0].suma) || 0);
              const doZwrotu = Math.round((kwotaOryg - juzZwrocono) * 100) / 100;
              if (_kwotaZwrotu > doZwrotu + 0.001) {
                return res.json({ status: 'error', message: `Kwota zwrotu za wysoka. Zakup: ${kwotaOryg.toFixed(2)} zł, już zwrócono: ${juzZwrocono.toFixed(2)} zł, pozostało do zwrotu: ${doZwrotu.toFixed(2)} zł.` });
              }

              // Produkt (Kosmetyk:/Suplement:) — opcjonalny przywrót na stan magazynu
              const zab = String(orig.zabieg || '');
              const mProd = zab.match(/^(Kosmetyk|Suplement):\s*(.+)$/i);
              const mIl = String(orig.szczegoly || '').match(/(\d+(?:[.,]\d+)?)\s*szt/i);
              const iloscOryg = mIl ? parseFloat(mIl[1].replace(',', '.')) : 0;
              const jestProdukt = !!(mProd && iloscOryg > 0);
              const przywrocStan = jestProdukt && !!d.przywroc_stan;
              let iloscZwrotu = 0;
              if (przywrocStan) {
                iloscZwrotu = d.ilosc_zwrotu !== undefined && d.ilosc_zwrotu !== null && d.ilosc_zwrotu !== ''
                  ? parseFloat(String(d.ilosc_zwrotu).replace(',', '.'))
                  : iloscOryg;
                if (!(iloscZwrotu > 0) || iloscZwrotu > iloscOryg) {
                  return res.json({ status: 'error', message: `Nieprawidłowa ilość do przywrócenia na stan (zakup: ${iloscOryg} szt).` });
                }
              }

              const dataOryg = orig.data_sprzedazy instanceof Date
                ? orig.data_sprzedazy.toISOString().slice(0, 10)
                : String(orig.data_sprzedazy).slice(0, 10);
              let szczegolyZwrotu = `Zwrot ${_kwotaZwrotu >= doZwrotu - 0.001 && juzZwrocono === 0 ? 'całości' : 'częściowy'} do zakupu z ${dataOryg}`;
              if (jestProdukt) {
                szczegolyZwrotu += przywrocStan ? ` • ${iloscZwrotu} szt wraca na stan` : ' • produkt NIE wraca na stan (0 szt)';
              }

              const now = new Date();
              const uniqueId = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 15);
              db.query(
                // data_sprzedazy przez NOW() — patrz komentarz przy pierwszym INSERT INTO Sprzedaz w tym pliku
                `INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, typ_zabiegu, kategoria_produktu, zwrot_do_id) VALUES (?, ?, NOW(), ?, ?, ?, ?, ?, ?, 'AKTYWNY', ?, ?, ?, ?, ?, ?)`,
                [uniqueId, tenant_id, orig.klient, 'ZWROT: ' + orig.zabieg, pracownik, -_kwotaZwrotu, powod, szczegolyZwrotu, metoda, orig.id_klienta || '', pracownik, orig.typ_zabiegu || null, orig.kategoria_produktu || null, orig.id],
                (err3) => {
                  if (err3) return res.json({ status: 'error', message: err3.message });
                  zapiszLog(tenant_id, 'ZWROT SPRZEDAŻY', pracownik, `Klient: ${orig.klient} | ${orig.zabieg} | Zwrot: ${_kwotaZwrotu.toFixed(2)} zł (${metoda}) | Powód: ${powod} | Do zakupu ID: ${orig.id}${przywrocStan ? ` | +${iloscZwrotu} szt na stan` : ''}`);
                  setImmediate(() => lojalnosc.naliczZaZwrot(tenant_id, {
                    zwrotId: uniqueId, saleId: orig.id, id_klienta: orig.id_klienta,
                    kwotaZwrotu: _kwotaZwrotu, opis: 'ZWROT: ' + orig.zabieg, pracownik
                  }));

                  const finish = (stanMsg) => res.json({ status: 'success', message: `Zwrot ${_kwotaZwrotu.toFixed(2)} zł zarejestrowany.` + (stanMsg || '') });
                  if (przywrocStan) {
                    przywrocDoMagazynu(tenant_id, mProd[2].trim(), iloscZwrotu, pracownik, (errM) => {
                      finish(errM ? ' UWAGA: nie udało się przywrócić stanu magazynu — sprawdź partie ręcznie.' : ` Produkt wrócił na stan (+${iloscZwrotu} szt).`);
                    });
                  } else {
                    finish();
                  }
                }
              );
            }
          );
        }
      );

    // --- EMERGENCY_EDIT_SALE ---
    } else if (action === 'emergency_edit_sale') {
      let _kwotaEmerg;
      try { _kwotaEmerg = parseKwota(d.kwota, 'kwota'); } catch (e) { return res.json({ status: 'error', message: e.message }); }

      db.query(
        `SELECT klient, zabieg, sprzedawca, kwota, platnosc, czy_rozliczone FROM Sprzedaz WHERE tenant_id = ? AND id = ?`,
        [tenant_id, d.id],
        (err, rows) => {
          if (err || !rows.length) return res.json({ status: 'error', message: 'Nie znaleziono ID' });
          if (tenant_id === 'boczki-salon-glowny-001' && rows[0].czy_rozliczone) {
            return res.json({ status: 'error', message: 'Transakcja jest już rozliczona przez Magdę. Cofnij rozliczenie przed edycją.' });
          }
          const row = rows[0];
          const nowySprzedawca = Array.isArray(d.sprzedawca) ? d.sprzedawca.join(', ') : d.sprzedawca;
          let logSzczegoly = [];
          const snapshot = `[PRZED]: Klient: ${row.klient}, Usługa: ${row.zabieg}, Kwota: ${row.kwota}, Sprzedawca: ${row.sprzedawca}, Płatność: ${row.platnosc}`;
          if (String(row.klient) !== String(d.klient)) logSzczegoly.push(`KLIENT: ${row.klient} >> ${d.klient}`);
          if (String(row.zabieg) !== String(d.zabieg_nazwa)) logSzczegoly.push(`USŁUGA: ${row.zabieg} >> ${d.zabieg_nazwa}`);
          if (String(row.sprzedawca) !== String(nowySprzedawca)) logSzczegoly.push(`SPRZEDAWCA: ${row.sprzedawca} >> ${nowySprzedawca}`);
          if (Number(row.kwota) !== Number(d.kwota)) logSzczegoly.push(`KWOTA: ${row.kwota} >> ${d.kwota}`);
          if (String(row.platnosc) !== String(d.platnosc)) logSzczegoly.push(`PŁATNOŚĆ: ${row.platnosc} >> ${d.platnosc}`);

          db.query(
            `UPDATE Sprzedaz SET klient = ?, zabieg = ?, sprzedawca = ?, kwota = ?, komentarz = ?, szczegoly = ?, platnosc = ?, id_klienta = ? WHERE tenant_id = ? AND id = ?`,
            [d.klient, d.zabieg_nazwa, nowySprzedawca, _kwotaEmerg, d.komentarz || '', d.szczegoly || '', d.platnosc || '', d.id_klienta || '', tenant_id, d.id],
            (err2) => {
              if (err2) return res.json({ status: 'error', message: err2.message });
              zapiszLog(tenant_id, 'AWARIA EDYCJA', d.pracownik, `ALARMOWA MODYFIKACJA ID:${d.id} | ZMIANY: ${logSzczegoly.join(' || ')} | ${snapshot}`);
              setImmediate(() => lojalnosc.skorygujEdycje(tenant_id, d.id, _kwotaEmerg, d.pracownik));
              return res.json({ status: 'success', message: 'KOREKTA ZAPISANA. ZDARZENIE ZALOGOWANE.' });
            }
          );
        }
      );

    // --- ADD_SALES_DEF ---
    } else if (action === 'add_sales_def') {
      if (d.typ === 'Pracownik') {
        // Audyt 10.11.2026: imię bez spacji na końcach (było „Aleksandra Cabaj ” → „Nieznany pracownik” w terminarzu),
        // bez dubli (ta sama osoba dwa razy = dwie „osoby” w grafiku i raportach).
        const imie = normalizujNazwe(d.wartosc);
        if (!imie) return res.json({ status: 'error', message: 'Podaj imię i nazwisko pracownika — pole jest puste.' });
        if (imie.length > 100) return res.json({ status: 'error', message: 'Imię i nazwisko może mieć najwyżej 100 znaków.' });
        db.query(`SELECT imie FROM Pracownicy WHERE tenant_id = ? AND LOWER(TRIM(imie)) = LOWER(?) LIMIT 1`, [tenant_id, imie], (errD, rowsD) => {
          if (errD) return res.json({ status: 'error', message: errD.message });
          if (rowsD && rowsD.length) return res.json({ status: 'error', message: `Pracownik „${rowsD[0].imie.trim()}” już jest na liście. Nie dodano drugi raz.` });
          const id = randomUUID();
          db.query(`INSERT INTO Pracownicy (id, tenant_id, imie) VALUES (?, ?, ?)`, [id, tenant_id, imie], (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            zapiszLog(tenant_id, 'DODANO PRACOWNIKA', d.pracownik, imie);
            return res.json({ status: 'success', message: `Dodano pomyślnie: ${imie}` });
          });
        });
      } else {
        // Audyt 10.11.2026: cennik nie przyjmuje pustej nazwy ani usługi bez ceny (u Ambasady 2 puste usługi
        // zapisane pustym formularzem); spacje na końcach obcinane (22 usługi ze spacjami → podwójne kategorie).
        const kategoria = normalizujNazwe(d.kategoria);
        const wariant = normalizujNazwe(d.wariant);
        if (!kategoria) return res.json({ status: 'error', message: 'Podaj nazwę usługi (kategorię) — pole jest puste. Usługa bez nazwy nie zostanie dodana.' });
        let cena;
        try { cena = parseNum(d.cena, { wymagana: true, pole: 'cena' }); } catch (e) {
          return res.json({ status: 'error', message: String(d.cena || '').trim() === '' ? 'Podaj cenę usługi (może być 0 zł). Usługa bez ceny nie zostanie dodana.' : e.message });
        }
        if (cena < 0) return res.json({ status: 'error', message: 'Cena nie może być ujemna.' });
        const typZabiegu = d.typ_zabiegu ? String(d.typ_zabiegu).trim().toLowerCase().slice(0, 80) : null;
        // waznosc_dni: '' / brak = bezterminowo (NULL); inaczej liczba dni
        const waznoscDni = parseWaznoscDni(d.waznosc_dni);
        db.query(`SELECT kategoria, wariant FROM Uslugi WHERE tenant_id = ? AND LOWER(TRIM(kategoria)) = LOWER(?) AND LOWER(TRIM(COALESCE(wariant, ''))) = LOWER(?) LIMIT 1`, [tenant_id, kategoria, wariant], (errD, rowsD) => {
          if (errD) return res.json({ status: 'error', message: errD.message });
          if (rowsD && rowsD.length) return res.json({ status: 'error', message: `Usługa „${kategoria}${wariant ? ' / ' + wariant : ''}” już jest w cenniku. Nie dodano drugi raz — jeśli chcesz zmienić cenę, użyj edycji.` });
          const id = randomUUID();
          db.query(`INSERT INTO Uslugi (id, tenant_id, kategoria, wariant, cena, typ_zabiegu, waznosc_dni) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [id, tenant_id, kategoria, wariant, cena, typZabiegu, waznoscDni],
            (err) => {
              if (err) return res.json({ status: 'error', message: err.message });
              zapiszLog(tenant_id, 'DODANO ZABIEG', d.pracownik, `${kategoria} ${wariant} (${cena} zł)${typZabiegu ? ' [typ: ' + typZabiegu + ']' : ''}${waznoscDni === null ? ' [bezterminowo]' : ' [ważność: ' + waznoscDni + ' dni]'}`);
              return res.json({ status: 'success', message: `Dodano pomyślnie: ${kategoria}${wariant ? ' / ' + wariant : ''}` });
            }
          );
        });
      }

    // --- EDIT_EMPLOYEE (zmiana imienia z przepisaniem wszędzie, gdzie imię jest kluczem) ---
    } else if (action === 'edit_employee') {
      const stare = normalizujNazwe(d.stare_imie);
      const nowe = normalizujNazwe(d.nowe_imie);
      if (!stare) return res.json({ status: 'error', message: 'Nie wiadomo, którą osobę zmienić (brak dotychczasowego imienia).' });
      if (!nowe) return res.json({ status: 'error', message: 'Podaj nowe imię i nazwisko — pole jest puste.' });
      if (nowe.length > 100) return res.json({ status: 'error', message: 'Imię i nazwisko może mieć najwyżej 100 znaków.' });
      db.getConnection((errC, conn) => {
        if (errC) return res.json({ status: 'error', message: errC.message });
        const koniec = (odp) => { conn.release(); return res.json(odp); };
        const wycofaj = (msg) => conn.rollback(() => koniec({ status: 'error', message: msg }));
        conn.query(`SELECT imie FROM Pracownicy WHERE tenant_id = ? AND TRIM(imie) = ? LIMIT 1`, [tenant_id, stare], (e1, r1) => {
          if (e1) return koniec({ status: 'error', message: e1.message });
          if (!r1 || !r1.length) return koniec({ status: 'error', message: `Nie ma pracownika „${stare}” na liście — odśwież stronę i spróbuj ponownie.` });
          const stareWBazie = r1[0].imie; // dokładne brzmienie z bazy (może mieć spację na końcu)
          const tylkoPisownia = stareWBazie.trim().toLowerCase() === nowe.toLowerCase();
          conn.query(`SELECT imie FROM Pracownicy WHERE tenant_id = ? AND LOWER(TRIM(imie)) = LOWER(?) AND TRIM(imie) <> ? LIMIT 1`, [tenant_id, nowe, stare], (e2, r2) => {
            if (e2) return koniec({ status: 'error', message: e2.message });
            if (r2 && r2.length) return koniec({ status: 'error', message: `Pracownik „${r2[0].imie.trim()}” już jest na liście — nie można nadać dwóm osobom tego samego imienia.` });
            if (stareWBazie === nowe) return koniec({ status: 'success', message: 'Bez zmian — imię jest już zapisane w tej postaci.', zmieniono: {} });
            conn.beginTransaction((e3) => {
              if (e3) return koniec({ status: 'error', message: e3.message });
              const zmieniono = {};
              // R16 (plan 16.11): dubla sprawdzamy JESZCZE RAZ w transakcji, z blokadą wiersza.
              // Pierwsze sprawdzenie jest poza nią, więc między nim a zapisem ktoś mógł dodać tę samą osobę.
              const kroki = [(dalej) => conn.query(
                `SELECT imie FROM Pracownicy WHERE tenant_id = ? AND LOWER(TRIM(imie)) = LOWER(?) AND TRIM(imie) <> ? LIMIT 1 FOR UPDATE`,
                [tenant_id, nowe, stare], (eD, rD) => {
                  if (eD) return dalej(eD);
                  if (rD && rD.length) return dalej(new Error(`Pracownik „${String(rD[0].imie).trim()}" już jest na liście — nie można nadać dwóm osobom tego samego imienia.`));
                  dalej(null);
                })].concat(KOLUMNY_IMIENIA.map(([tabela, kolumna]) => (dalej) => {
                // TRIM po obu stronach: wartość w bazie mogła zostać zapisana ze spacją na końcu (stare formularze)
                conn.query(`UPDATE ${tabela} SET ${kolumna} = ? WHERE tenant_id = ? AND TRIM(${kolumna}) = ?`, [nowe, tenant_id, stare], (e, r) => {
                  if (e) {
                    // R2 (16.11): brak tabeli albo kolumny NIE może przejść bez śladu — tak właśnie cztery
                    // tabele latami nie dostawały nowego imienia na produkcji. Pomijamy, ale głośno.
                    if (e.code === 'ER_NO_SUCH_TABLE' || e.code === 'ER_BAD_FIELD_ERROR') {
                      console.warn(`[edit_employee] pominięto ${tabela}.${kolumna}: ${e.code} — sprawdź nazwę tabeli/kolumny w kodzie`);
                      return dalej(null);
                    }
                    return dalej(e);
                  }
                  if (r && r.affectedRows) zmieniono[tabela.replace(/`/g, '') + '.' + kolumna] = r.affectedRows;
                  dalej(null);
                });
              }));
              // zajęcia pracownika w terminarzu: klucz = imię tylko dla typu 'pracownik'
              kroki.push((dalej) => conn.query(`UPDATE Term_Zajecia SET klucz = ? WHERE tenant_id = ? AND typ_zasobu = 'pracownik' AND TRIM(klucz) = ?`, [nowe, tenant_id, stare], (e, r) => {
                if (e) return dalej(e.code === 'ER_NO_SUCH_TABLE' || e.code === 'ER_BAD_FIELD_ERROR' ? null : e);
                if (r && r.affectedRows) zmieniono['Term_Zajecia.klucz'] = r.affectedRows; dalej(null);
              }));
              // R15 (plan 16.11): lista wykonawców to JSON ["Anna","Ola"]. REPLACE po dokładnym łańcuchu
              // gubił wpisy zapisane inną pisownią i potrafił trafić w środek innego imienia. Teraz parsujemy,
              // podmieniamy element i zapisujemy z powrotem. Gdy po zmianie lista zostałaby PUSTA, zapisujemy
              // NULL (czyli „wszyscy") i mówimy o tym wprost w odpowiedzi — po cichu byłoby to ukryte otwarcie usługi.
              const pustePoZmianie = [];
              kroki.push((dalej) => conn.query(`SELECT usluga_id, pracownicy_json FROM Term_Uslugi WHERE tenant_id = ? AND pracownicy_json IS NOT NULL`, [tenant_id], (e, rows) => {
                if (e) return dalej(e.code === 'ER_NO_SUCH_TABLE' || e.code === 'ER_BAD_FIELD_ERROR' ? null : e);
                const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
                const cel = norm(stareWBazie);
                const doZmiany = [];
                for (const row of (Array.isArray(rows) ? rows : [])) {
                  let lista; try { lista = JSON.parse(row.pracownicy_json); } catch (x) { continue; }
                  if (!Array.isArray(lista) || !lista.some(x => norm(x) === cel)) continue;
                  const nowa = [...new Set(lista.map(x => (norm(x) === cel ? nowe : norm(x))).filter(Boolean))];
                  if (!nowa.length) pustePoZmianie.push(row.usluga_id);
                  doZmiany.push([row.usluga_id, nowa.length ? JSON.stringify(nowa) : null]);
                }
                if (!doZmiany.length) return dalej(null);
                let i = 0;
                const kolejny = (err) => {
                  if (err) return dalej(err);
                  if (i >= doZmiany.length) { zmieniono['Term_Uslugi.pracownicy_json'] = doZmiany.length; return dalej(null); }
                  const [uid, json] = doZmiany[i++];
                  conn.query(`UPDATE Term_Uslugi SET pracownicy_json = ?, wersja = wersja + 1, zmieniono = NOW() WHERE tenant_id = ? AND usluga_id = ?`, [json, tenant_id, uid], (e2) => kolejny(e2 || null));
                };
                kolejny(null);
              }));
              let i = 0;
              const nastepny = (e) => {
                if (e) return wycofaj(e.message);
                if (i >= kroki.length) {
                  return conn.commit((e4) => {
                    if (e4) return wycofaj(e4.message);
                    const gdzie = Object.entries(zmieniono).map(([k, v]) => `${k}: ${v}`).join(', ');
                    zapiszLog(tenant_id, 'ZMIANA IMIENIA PRACOWNIKA', d.pracownik, `„${stareWBazie}” → „${nowe}”${gdzie ? ' (' + gdzie + ')' : ''}`);
                    const ileTabel = Object.keys(zmieniono).length;
                    return koniec({ status: 'success', zmieniono, message: tylkoPisownia
                      ? `Poprawiono pisownię: „${nowe}”. Zaktualizowano ${ileTabel} ${ileTabel === 1 ? 'miejsce' : 'miejsc'} w danych salonu.`
                      : `Zmieniono imię: „${stareWBazie.trim()}” → „${nowe}”. Zaktualizowano ${ileTabel} ${ileTabel === 1 ? 'miejsce' : 'miejsc'} w danych salonu (zespół, terminarz, sprzedaż).` });
                  });
                }
                kroki[i++](nastepny);
              };
              nastepny(null);
            });
          });
        });
      });

    // --- ADD_DISCOUNT_DEF ---
    } else if (action === 'add_discount_def') {
      const id = randomUUID();
      db.query(
        `INSERT INTO Rabaty (id, tenant_id, nazwa, typ, wartosc, aktywny, data_dodania, kto_dodal) VALUES (?, ?, ?, ?, ?, 'TAK', NOW(), ?)`,
        [id, tenant_id, d.nazwa || '', d.typ || '', parseNumOpt(d.wartosc) || 0, d.pracownik || ''],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          zapiszLog(tenant_id, 'DODANO RABAT', d.pracownik, `${d.nazwa} (${d.wartosc} ${d.typ})`);
          return res.json({ status: 'success', message: 'Dodano nowy rabat!' });
        }
      );

    // --- DELETE_DISCOUNT_DEF (24.10.2026) --- wyłączenie definicji rabatu: aktywny='NIE', bez kasowania wiersza
    // (dziennik i wcześniejsze sprzedaże zostają; get_discounts filtruje po aktywny='TAK', więc rabat znika z listy).
    } else if (action === 'delete_discount_def') {
      if (!d.id) return res.json({ status: 'error', message: 'Nie wskazano rabatu.' });
      db.query(
        `UPDATE Rabaty SET aktywny = 'NIE' WHERE tenant_id = ? AND id = ? AND UPPER(aktywny) = 'TAK' LIMIT 1`,
        [tenant_id, String(d.id)],
        (err, result) => {
          if (err) return res.json({ status: 'error', message: err.message });
          if (!result || !result.affectedRows) return res.json({ status: 'error', message: 'Nie znaleziono aktywnego rabatu.' });
          zapiszLog(tenant_id, 'USUNIĘCIE RABATU', d.pracownik, String(d.id));
          return res.json({ status: 'success', message: 'Usunięto rabat.' });
        }
      );

    // --- DELETE_EMPLOYEE ---
    } else if (action === 'delete_employee') {
      db.query(`DELETE FROM Pracownicy WHERE tenant_id = ? AND imie = ? LIMIT 1`, [tenant_id, d.imie], (err) => {
        if (err) return res.json({ status: 'error', message: err.message });
        zapiszLog(tenant_id, 'USUNIĘCIE PRACOWNIKA', d.pracownik, d.imie);
        return res.json({ status: 'success', message: 'Usunięto' });
      });

    // --- DELETE_SERVICE ---
    } else if (action === 'delete_service') {
      db.query(
        `DELETE FROM Uslugi WHERE tenant_id = ? AND TRIM(kategoria) = ? AND TRIM(wariant) = ? LIMIT 1`,
        [tenant_id, d.kategoria, d.wariant],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          zapiszLog(tenant_id, 'USUNIĘCIE ZABIEGU', d.pracownik, d.kategoria);
          return res.json({ status: 'success', message: 'Usunięto' });
        }
      );

    // --- EDIT_SERVICE ---
    } else if (action === 'edit_service') {
      // Audyt 10.11.2026: te same reguły co przy dodawaniu — nazwa bez spacji na końcach, nie pusta, cena wymagana.
      const nowaKategoria = normalizujNazwe(d.new_kategoria);
      const nowyWariant = normalizujNazwe(d.new_wariant);
      if (!nowaKategoria) return res.json({ status: 'error', message: 'Podaj nazwę usługi (kategorię) — pole jest puste.' });
      let nowaCena;
      try { nowaCena = parseNum(d.new_cena, { wymagana: true, pole: 'cena' }); } catch (e) {
        return res.json({ status: 'error', message: String(d.new_cena || '').trim() === '' ? 'Podaj cenę usługi (może być 0 zł).' : e.message });
      }
      if (nowaCena < 0) return res.json({ status: 'error', message: 'Cena nie może być ujemna.' });
      // typ_zabiegu opcjonalny — jeśli klient go nie wysłał, zostaw bez zmian
      const fields = ['kategoria = ?', 'wariant = ?', 'cena = ?'];
      const vals = [nowaKategoria, nowyWariant, nowaCena];
      if (d.typ_zabiegu !== undefined) {
        fields.push('typ_zabiegu = ?');
        vals.push(d.typ_zabiegu ? String(d.typ_zabiegu).trim().toLowerCase().slice(0, 80) : null);
      }
      // waznosc_dni: '' / brak wartości = bezterminowo (NULL); inaczej liczba dni
      if (d.waznosc_dni !== undefined) {
        fields.push('waznosc_dni = ?');
        vals.push(parseWaznoscDni(d.waznosc_dni));
      }
      vals.push(tenant_id, normalizujNazwe(d.old_kategoria), normalizujNazwe(d.old_wariant));
      db.query(
        `UPDATE Uslugi SET ${fields.join(', ')} WHERE tenant_id = ? AND TRIM(kategoria) = ? AND TRIM(COALESCE(wariant, '')) = ? LIMIT 1`,
        vals,
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          zapiszLog(tenant_id, 'EDYCJA ZABIEGU', d.pracownik, d.new_kategoria);
          return res.json({ status: 'success', message: 'Zaktualizowano' });
        }
      );

    // --- EXTEND_KARNET (Przedłuż ważność / ustaw nową datę) ---
    // Data może być też WCZEŚNIEJSZA niż obecna — przycisk "✎ Ustaw datę" w UI (prośba
    // recepcji 2026-09-21: przedłużono omyłkowo nie ten karnet i nie było jak cofnąć).
    // Frontend przesyła opcjonalnie `poprzednia_data` (tę, którą właśnie wyświetlał);
    // gdy nowa data jest od niej wcześniejsza, wpis w Dzienniku to KOREKTA, nie przedłużenie.
    // Porównujemy z danymi od klienta zamiast robić dodatkowy SELECT, żeby nie zmieniać
    // kolejności zapytań (testy mockują je sekwencyjnie).
    } else if (action === 'extend_karnet') {
      const nowaData = toDateStr(d.data_waznosci);
      if (!nowaData || !/^\d{4}-\d{2}-\d{2}$/.test(nowaData)) {
        return res.json({ status: 'error', message: 'Nieprawidłowa data ważności (YYYY-MM-DD).' });
      }
      const poprzednia = toDateStr(d.poprzednia_data);
      const skrocenie = !!(poprzednia && /^\d{4}-\d{2}-\d{2}$/.test(poprzednia) && nowaData < poprzednia);
      // grupa_id → akcja obejmuje wszystkie powielone pozycje grupy; inaczej pojedyncze id.
      const grupowe = !!d.grupa_id;
      const warKol = grupowe ? 'grupa_id' : 'id';
      const warVal = grupowe ? d.grupa_id : d.id;
      // Przedłużenie znosi ewentualne oznaczenie "karnet zakończony".
      db.query(
        `UPDATE Sprzedaz SET data_waznosci = ?, karnet_zamkniety_w = NULL, karnet_zamkniety_przez = NULL WHERE tenant_id = ? AND ${warKol} = ?`,
        [nowaData, tenant_id, warVal],
        (err, result) => {
          if (err) return res.json({ status: 'error', message: err.message });
          if (!result || !result.affectedRows) return res.json({ status: 'error', message: 'Nie znaleziono sprzedaży o tym ID.' });
          // opisKarnetu czyta rekord PO update, więc "ważność do" pokazuje już nową datę.
          opisKarnetu(tenant_id, grupowe, warKol, warVal, result.affectedRows,
            (opis) => skrocenie
              ? zapiszLog(tenant_id, 'KOREKTA DATY KARNETU', d.pracownik, `${opis} · skrócono z ${dataPL(poprzednia)}`)
              : zapiszLog(tenant_id, 'PRZEDŁUŻ KARNET', d.pracownik, opis));
          const sztuk = grupowe ? ` (${result.affectedRows} szt.)` : '';
          return res.json({ status: 'success', message: (skrocenie ? 'Ważność skrócona do ' : 'Ważność zaktualizowana do ') + nowaData + sztuk });
        }
      );

    // --- SUSPEND_KARNET (Zawieś ważność — regulamin salonu to dopuszcza) ---
    // Mechanicznie jak "Przedłuż" (przesuwa data_waznosci), ale dodatkowo liczy ile razy
    // i na ile dni łącznie karnet był zawieszany — recepcja tego potrzebowała, "Przedłuż"
    // było dotąd jedynym (nieśledzonym) obejściem.
    } else if (action === 'suspend_karnet') {
      const dni = parseInt(d.dni, 10);
      if (!Number.isFinite(dni) || dni <= 0) {
        return res.json({ status: 'error', message: 'Podaj liczbę dni zawieszenia.' });
      }
      const nowaData = toDateStr(d.data_waznosci);
      if (!nowaData || !/^\d{4}-\d{2}-\d{2}$/.test(nowaData)) {
        return res.json({ status: 'error', message: 'Nieprawidłowa data ważności (YYYY-MM-DD).' });
      }
      const grupowe = !!d.grupa_id;
      const warKol = grupowe ? 'grupa_id' : 'id';
      const warVal = grupowe ? d.grupa_id : d.id;
      db.query(
        `UPDATE Sprzedaz SET data_waznosci = ?, karnet_zamkniety_w = NULL, karnet_zamkniety_przez = NULL,
                zawieszenia_liczba = zawieszenia_liczba + 1, zawieszenia_dni_lacznie = zawieszenia_dni_lacznie + ?
          WHERE tenant_id = ? AND ${warKol} = ?`,
        [nowaData, dni, tenant_id, warVal],
        (err, result) => {
          if (err) return res.json({ status: 'error', message: err.message });
          if (!result || !result.affectedRows) return res.json({ status: 'error', message: 'Nie znaleziono sprzedaży o tym ID.' });
          opisKarnetu(tenant_id, grupowe, warKol, warVal, result.affectedRows,
            (opis) => zapiszLog(tenant_id, 'ZAWIESZENIE KARNETU', d.pracownik, `${opis} · zawieszono na ${dni} dni`));
          return res.json({ status: 'success', message: `Zawieszono na ${dni} dni — ważność przesunięta do ${nowaData}` + (grupowe ? ` (${result.affectedRows} szt.)` : '') });
        }
      );

    // --- SUSPEND_ALL_KARNETY (Zawieś JEDNOCZEŚNIE wszystkie aktywne karnety klienta) ---
    // Prośba recepcji, 2026-09-17: klientka z kilkoma różnymi karnetami (np. 6 typów
    // zabiegów) wyjeżdża na tydzień — klikanie "Zawieś" osobno przy każdym groziło
    // pominięciem któregoś. Każdy karnet liczy własną nową datę (własna dotychczasowa
    // ważność + dni), nie jedną wspólną datę dla wszystkich.
    } else if (action === 'suspend_all_karnety') {
      (async () => {
        try {
          const id_klienta = String(d.id_klienta || '').trim();
          const dni = parseInt(d.dni, 10);
          if (!id_klienta) return res.json({ status: 'error', message: 'Brak id_klienta' });
          if (!Number.isFinite(dni) || dni <= 0) return res.json({ status: 'error', message: 'Podaj liczbę dni zawieszenia.' });

          const rows = await q(
            `SELECT id, klient, zabieg, data_waznosci FROM Sprzedaz
              WHERE tenant_id = ? AND id_klienta = ? AND COALESCE(status, '') != 'USUNIĘTY'
                AND data_waznosci IS NOT NULL AND karnet_zamkniety_w IS NULL`,
            [tenant_id, id_klienta]);

          if (!rows.length) return res.json({ status: 'error', message: 'Brak aktywnych karnetów do zawieszenia.' });

          const dzis = new Date(); dzis.setHours(0, 0, 0, 0);
          for (const r of rows) {
            let baza = r.data_waznosci ? new Date(r.data_waznosci) : new Date(dzis);
            baza.setHours(0, 0, 0, 0);
            if (baza < dzis) baza = new Date(dzis);
            baza.setDate(baza.getDate() + dni);
            await q(
              `UPDATE Sprzedaz SET data_waznosci = ?, karnet_zamkniety_w = NULL, karnet_zamkniety_przez = NULL,
                      zawieszenia_liczba = zawieszenia_liczba + 1, zawieszenia_dni_lacznie = zawieszenia_dni_lacznie + ?
                WHERE tenant_id = ? AND id = ?`,
              [toDateStr(baza), dni, tenant_id, r.id]);
          }

          const nazwaKlienta = rows[0].klient || id_klienta;
          const listaZabiegow = rows.map(r => r.zabieg).filter(Boolean).join(', ');
          zapiszLog(tenant_id, 'ZAWIESZENIE WSZYSTKICH KARNETÓW', d.pracownik,
            `${nazwaKlienta} — ${rows.length} karnet(y) zawieszone na ${dni} dni (${listaZabiegow})`);

          return res.json({ status: 'success', message: `Zawieszono ${rows.length} karnet(y) klientki ${nazwaKlienta} na ${dni} dni.` });
        } catch (e) {
          return res.json({ status: 'error', message: e.message });
        }
      })();

    // --- CLOSE_KARNET (Oznacz jako zakończony) ---
    } else if (action === 'close_karnet') {
      const grupowe = !!d.grupa_id;
      const warKol = grupowe ? 'grupa_id' : 'id';
      const warVal = grupowe ? d.grupa_id : d.id;
      db.query(
        `UPDATE Sprzedaz SET karnet_zamkniety_w = NOW(), karnet_zamkniety_przez = ? WHERE tenant_id = ? AND ${warKol} = ?`,
        [String(d.pracownik || '').slice(0, 100), tenant_id, warVal],
        (err, result) => {
          if (err) return res.json({ status: 'error', message: err.message });
          if (!result || !result.affectedRows) return res.json({ status: 'error', message: 'Nie znaleziono sprzedaży o tym ID.' });
          opisKarnetu(tenant_id, grupowe, warKol, warVal, result.affectedRows,
            (opis) => zapiszLog(tenant_id, 'KARNET ZAKOŃCZONY', d.pracownik, opis));
          return res.json({ status: 'success', message: 'Oznaczono karnet jako zakończony.' + (grupowe ? ` (${result.affectedRows} szt.)` : '') });
        }
      );

    // --- REOPEN_KARNET (Cofnij oznaczenie zakończenia) ---
    } else if (action === 'reopen_karnet') {
      const grupowe = !!d.grupa_id;
      const warKol = grupowe ? 'grupa_id' : 'id';
      const warVal = grupowe ? d.grupa_id : d.id;
      db.query(
        `UPDATE Sprzedaz SET karnet_zamkniety_w = NULL, karnet_zamkniety_przez = NULL WHERE tenant_id = ? AND ${warKol} = ?`,
        [tenant_id, warVal],
        (err, result) => {
          if (err) return res.json({ status: 'error', message: err.message });
          if (!result || !result.affectedRows) return res.json({ status: 'error', message: 'Nie znaleziono sprzedaży o tym ID.' });
          opisKarnetu(tenant_id, grupowe, warKol, warVal, result.affectedRows,
            (opis) => zapiszLog(tenant_id, 'KARNET PRZYWRÓCONY', d.pracownik, opis));
          return res.json({ status: 'success', message: 'Cofnięto oznaczenie zakończenia.' + (grupowe ? ` (${result.affectedRows} szt.)` : '') });
        }
      );

    } else {
      return res.json({ status: 'error', message: 'Nieznana akcja sprzedaz POST: ' + action });
    }
  });

  return router;
};
