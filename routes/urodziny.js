// routes/urodziny.js
// Urodziny: birthdays, upcoming_birthdays, birthday_contacts, birthday_summary, add_birthday, edit_birthday,
// update_birthday_status, update_birthday_comment, update_birthday_field, get_client_birthday,
// add_birthday_contact, delete_birthday_contact
//
// Od 3.12.2026 (ticket #35, Ania): zapiski z kampanii urodzinowej nie siedzą już w jednym polu „komentarz” bez roku.
// Każdy kontakt z klientką to osobny wpis w `Urodziny_Kontakty` — z rokiem, statusem ze słownika (albo „inne” + tekst),
// osobą i datą. Nowy rok zaczyna się z pustą kolumną „Ten rok” sam z siebie. Zgody na telefon i SMS czyta się z karty
// klientki (Rejestr_RODO, ten sam wpis co profil), a wiersz urodzinowy dostaje `id_klienta`, żeby nie zgadywać po nazwisku.
// Dotychczasowe pole `komentarz` zostaje jako „stała notatka”.

const express = require('express');
const { randomUUID } = require('crypto');

const NAZWY_MIESIECY = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];

/** Słownik statusów kontaktu urodzinowego: klucz w bazie → etykieta w panelu. `archiwum` zapisuje tylko skrypt porządkowy. */
const STATUSY = {
  sms: 'wysłano SMS',
  zadzwoniono: 'zadzwoniono, życzenia złożone',
  nie_odbiera: 'nie odbiera',
  follow_up: 'follow up — wrócić do niej',   // ticket #37 (Gosia, 7.12.2026): „opcja zaznaczenia follow up”
  brak_zgody: 'brak zgody na kontakt',
  brak_numeru: 'brak numeru telefonu',
  bon: 'zaproponowano bon lub rabat',
  inne: 'inne',
  archiwum: 'zapisek z archiwum',
};
const STATUSY_DO_WYBORU = ['sms', 'zadzwoniono', 'nie_odbiera', 'follow_up', 'brak_zgody', 'brak_numeru', 'bon', 'inne'];
const MAX_NOTATKA = 300;

// Zwraca dzień (liczba) z daty w dowolnym formacie: "15.04", "15.04.1985", "1985-04-15"
function parseDzien(dataStr) {
  if (!dataStr) return -1;
  const s = String(dataStr);
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/); // YYYY-MM-DD
  if (iso) return +iso[3];
  const dot = s.match(/^(\d{1,2})\./);              // DD.MM lub DD.MM.YYYY
  if (dot) return +dot[1];
  return -1;
}

// Zwraca "DD.MM" bez roku
function formatDDMM(dataStr) {
  if (!dataStr) return '';
  const s = String(dataStr);
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}.${iso[2]}`;
  return s.slice(0, 5); // DD.MM (lub DD.MM. z kropką - bierzemy 5 znaków)
}

// Mapowanie nazwy miesiąca na nazwę tabeli (MySQL nie lubi polskich znaków jako identyfikatory - korzystamy z backticks)
const getMonthTable = (miesiac) => {
  if (NAZWY_MIESIECY.includes(miesiac)) return `\`${miesiac}\``;
  return null;
};

/** Czas salonu (Europe/Warsaw) niezależnie od strefy serwera i bazy: { rok, data: 'YYYY-MM-DD HH:MM:SS', dzien: 'DD.MM.RRRR', godzina: 'HH:MM' }. */
function terazSalonu(teraz = new Date()) {
  const f = (o) => new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', ...o }).format(teraz);
  const czesci = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(teraz);
  const p = Object.fromEntries(czesci.filter((c) => c.type !== 'literal').map((c) => [c.type, c.value]));
  const hh = p.hour === '24' ? '00' : p.hour;
  return {
    rok: Number(p.year),
    data: `${p.year}-${p.month}-${p.day} ${hh}:${p.minute}:${p.second}`,
    dzien: f({ day: '2-digit', month: '2-digit', year: 'numeric' }),
    godzina: `${hh}:${p.minute}`,
  };
}

const normalizuj = (s) => String(s || '').toLowerCase().replace(/\s/g, '');
const tekst = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

/** Wpis kontaktu w postaci dla panelu. */
function kontaktDlaPanelu(k) {
  const d = String(k.data_zdarzenia || '');
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return {
    id: k.id,
    rok: Number(k.rok),
    status: k.status,
    etykieta: STATUSY[k.status] || k.status,
    notatka: k.notatka || '',
    pracownik: k.pracownik || '',
    kiedy: m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : d,
    data: m ? `${m[1]}-${m[2]}-${m[3]}` : d.slice(0, 10),
  };
}

module.exports = (db) => {
  // Router wewnątrz fabryki: każdy egzemplarz (serwer, testy z atrapą bazy) ma własne handlery i własną bazę.
  const router = express.Router();
  const q = (sql, params = []) => new Promise((resolve, reject) => db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

  // Helper: zwraca Set kluczy "imie+nazwisko" (lowercase, bez spacji) klientów
  // którzy są USUNIETY / ZANONIMIZOWANY / ZMARŁY. Tabele miesięczne urodzin nie
  // mają id_klienta, więc dopasowujemy po imieniu+nazwisku.
  function pobierzZablokowanychKlientow(tenant_id, callback) {
    db.query(
      `SELECT imie_nazwisko FROM Klienci WHERE tenant_id = ? AND (status IN ('USUNIETY','ZANONIMIZOWANY') OR zmarly = 1)`,
      [tenant_id],
      (err, rows) => {
        const set = new Set();
        if (!err && rows) {
          rows.forEach(r => {
            if (!r.imie_nazwisko) return;
            const norm = normalizuj(r.imie_nazwisko);
            if (norm) set.add(norm);
          });
        }
        callback(set);
      }
    );
  }
  const zablokowani = (tenant_id) => new Promise((resolve) => pobierzZablokowanychKlientow(tenant_id, resolve));

  // Helper: czy wpis urodzinowy (imie+nazwisko) jest w secie zablokowanych
  function jestZablokowany(blockSet, imie, nazwisko) {
    if (!blockSet || blockSet.size === 0) return false;
    const im = normalizuj(imie);
    const nz = normalizuj(nazwisko);
    return blockSet.has(im + nz) || blockSet.has(nz + im);
  }

  /** Mapa znormalizowane „imięnazwisko” → lista id klientek (aktywnych) — do dopasowania wpisów bez id_klienta. */
  async function mapaKlientek(tenant_id) {
    const rows = await q(`SELECT id_klienta, imie_nazwisko FROM Klienci WHERE tenant_id = ? AND (status = 'AKTYWNY' OR status IS NULL)`, [tenant_id]).catch(() => []);
    const mapa = new Map();
    for (const r of rows || []) {
      const klucz = normalizuj(r.imie_nazwisko);
      if (!klucz) continue;
      if (!mapa.has(klucz)) mapa.set(klucz, []);
      mapa.get(klucz).push(String(r.id_klienta));
    }
    return mapa;
  }

  /** Dopasowanie wiersza urodzinowego do klientki: zapisane id > jednoznaczne nazwisko > nic. */
  function powiazanie(r, mapa) {
    if (r.id_klienta) return { id_klienta: String(r.id_klienta), zrodlo: 'wpis' };
    const a = mapa.get(normalizuj(r.imie) + normalizuj(r.nazwisko)) || mapa.get(normalizuj(r.nazwisko) + normalizuj(r.imie)) || [];
    if (a.length === 1) return { id_klienta: a[0], zrodlo: 'nazwisko' };
    if (a.length > 1) return { id_klienta: null, zrodlo: 'niejednoznaczne' };
    return { id_klienta: null, zrodlo: 'brak' };
  }

  /**
   * Zgody z karty klientki — ten sam wpis Rejestr_RODO, który pokazuje i edytuje profil (NAJSTARSZY pierwszy,
   * jak w get_all_rodo dla Retencji; „najnowszy pierwszy” brał kopie z importu z TAK mimo wycofanych zgód).
   */
  async function mapaZgod(tenant_id) {
    const rows = await q(`SELECT id_klienta, kontakt_tel, newsletter_sms FROM Rejestr_RODO WHERE tenant_id = ? ORDER BY utworzono_w ASC, id ASC`, [tenant_id]).catch(() => []);
    const mapa = new Map();
    for (const r of rows || []) {
      const id = String(r.id_klienta || '');
      if (!id || mapa.has(id)) continue;
      mapa.set(id, { tel: String(r.kontakt_tel || '').trim().toUpperCase(), sms: String(r.newsletter_sms || '').trim().toUpperCase() });
    }
    return mapa;
  }

  const zgodaZWpisu = (v) => { const s = String(v || '').trim().toLowerCase(); return s === 'tak' ? 'TAK' : s === 'nie' ? 'NIE' : 'BRAK'; };

  /** Kontakty wszystkich wpisów z miesiąca, pogrupowane po wpis_id (najnowszy pierwszy). */
  async function kontaktyMiesiaca(tenant_id, miesiac) {
    const rows = await q(`SELECT id, wpis_id, rok, status, notatka, pracownik, data_zdarzenia FROM Urodziny_Kontakty WHERE tenant_id = ? AND miesiac = ? ORDER BY data_zdarzenia DESC, id DESC`, [tenant_id, miesiac]).catch(() => []);
    const mapa = new Map();
    for (const k of rows || []) {
      if (!mapa.has(k.wpis_id)) mapa.set(k.wpis_id, []);
      mapa.get(k.wpis_id).push(kontaktDlaPanelu(k));
    }
    return mapa;
  }

  // ==========================================
  // GET /urodziny
  // ==========================================
  router.get('/urodziny', (req, res) => {
    const tenant_id = req.query.tenant_id;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    const action = req.query.action;

    if (action === 'birthdays') {
      const miesiac = req.query.miesiac || NAZWY_MIESIECY[new Date().getMonth()];
      const tbl = getMonthTable(miesiac);
      if (!tbl) return res.json({ error: 'Nieznany miesiąc: ' + miesiac });
      const rok = Number(req.query.rok) || terazSalonu().rok;

      (async () => {
        const blockSet = await zablokowani(tenant_id);
        const rows = await q(`SELECT id, c_status, nazwisko, imie, data_urodzin, nr_telefonu, sms, telefon, komentarz, id_klienta FROM ${tbl} WHERE tenant_id = ? ORDER BY data_urodzin`, [tenant_id]);
        const mapa = await mapaKlientek(tenant_id);
        const zgody = await mapaZgod(tenant_id);
        const kontakty = await kontaktyMiesiaca(tenant_id, miesiac);

        const podsumowanie = { rok, osob: 0, obsluzonych: 0, wg_statusu: {}, wg_osoby: {} };
        const klienci = (rows || [])
          .filter(r => r.nazwisko || r.imie)
          .filter(r => !jestZablokowany(blockSet, r.imie, r.nazwisko))
          .map((r, i) => {
            const pow = powiazanie(r, mapa);
            const zRodo = pow.id_klienta ? zgody.get(pow.id_klienta) : null;
            const lista = kontakty.get(r.id) || [];
            // „zapisek z archiwum” (dawny komentarz przeniesiony skryptem porządkowym) nigdy nie liczy się jako kontakt bieżącego roku
            const wTymRoku = lista.filter(k => k.rok === rok && k.status !== 'archiwum');
            const poprzednie = lista.filter(k => k.rok < rok || k.status === 'archiwum');
            podsumowanie.osob += 1;
            if (wTymRoku.length) {
              podsumowanie.obsluzonych += 1;
              const s = wTymRoku[0].status;
              podsumowanie.wg_statusu[s] = (podsumowanie.wg_statusu[s] || 0) + 1;
              const kto = wTymRoku[0].pracownik || '—';
              podsumowanie.wg_osoby[kto] = (podsumowanie.wg_osoby[kto] || 0) + 1;
            }
            const dzienSort = parseDzien(r.data_urodzin);
            return {
              wiersz: i + 2,
              id: r.id,
              c_status: r.c_status,
              nazwisko: r.nazwisko,
              imie: r.imie,
              data_ur: formatDDMM(r.data_urodzin),       // zawsze "DD.MM"
              dzien_sort: dzienSort < 0 ? 99 : dzienSort,
              telefon: r.nr_telefonu,
              sms: r.sms,
              zgoda_tel: r.telefon,
              komentarz: r.komentarz,
              id_klienta: pow.id_klienta,
              powiazanie: pow.zrodlo,
              zgody: zRodo
                ? { tel: zRodo.tel || 'BRAK', sms: zRodo.sms || 'BRAK', zrodlo: 'karta' }
                : { tel: zgodaZWpisu(r.telefon), sms: zgodaZWpisu(r.sms), zrodlo: 'wpis' },
              kontakt: wTymRoku[0] || null,
              kontakty: wTymRoku,                    // wszystkie tegoroczne wpisy, od najnowszego — lista pokazuje je obok siebie (ticket #37, Gosia 7.12)
              kontaktow_w_roku: wTymRoku.length,
              poprzednio: poprzednie[0] || null,
            };
          })
          .sort((a, b) => a.dzien_sort - b.dzien_sort);
        return res.json({ miesiac, rok, klienci, statusy: STATUSY, do_wyboru: STATUSY_DO_WYBORU, podsumowanie });
      })().catch((err) => res.json({ error: err.message }));

    } else if (action === 'birthday_contacts') {
      // Historia kontaktów jednego wpisu (wszystkie lata, najnowszy pierwszy).
      const miesiac = req.query.miesiac;
      if (!getMonthTable(miesiac)) return res.json({ status: 'error', message: 'Nieznany miesiąc: ' + miesiac });
      const id = req.query.id;
      if (!id) return res.json({ status: 'error', message: 'Brak id wpisu' });
      q(`SELECT id, wpis_id, rok, status, notatka, pracownik, data_zdarzenia FROM Urodziny_Kontakty WHERE tenant_id = ? AND miesiac = ? AND wpis_id = ? ORDER BY data_zdarzenia DESC, id DESC`, [tenant_id, miesiac, id])
        .then((rows) => res.json({ status: 'success', kontakty: (rows || []).map(kontaktDlaPanelu), statusy: STATUSY }))
        .catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'birthday_summary') {
      // Skuteczność kampanii w miesiącu: statusy, osoby, i ile obsłużonych klientek wróciło na wizytę do 30 dni po urodzinach.
      const miesiac = req.query.miesiac;
      const tbl = getMonthTable(miesiac);
      if (!tbl) return res.json({ status: 'error', message: 'Nieznany miesiąc: ' + miesiac });
      const rok = Number(req.query.rok) || terazSalonu().rok;
      const mi = NAZWY_MIESIECY.indexOf(miesiac);
      (async () => {
        const rows = await q(`SELECT id, imie, nazwisko, data_urodzin, id_klienta FROM ${tbl} WHERE tenant_id = ?`, [tenant_id]);
        const mapa = await mapaKlientek(tenant_id);
        const kontakty = await kontaktyMiesiaca(tenant_id, miesiac);
        const dzisIso = terazSalonu().data.slice(0, 10);
        const wg_statusu = {}, wg_osoby = {};
        const doSprawdzenia = []; // { id_klienta, od, do } — obsłużone, powiązane, urodziny już były
        let obsluzonych = 0;
        for (const r of rows || []) {
          const lista = (kontakty.get(r.id) || []).filter(k => k.rok === rok && k.status !== 'archiwum');
          if (!lista.length) continue;
          obsluzonych += 1;
          wg_statusu[lista[0].status] = (wg_statusu[lista[0].status] || 0) + 1;
          const kto = lista[0].pracownik || '—';
          wg_osoby[kto] = (wg_osoby[kto] || 0) + 1;
          const pow = powiazanie(r, mapa);
          const dzien = parseDzien(r.data_urodzin);
          if (!pow.id_klienta || dzien < 1 || mi < 0) continue;
          const od = new Date(Date.UTC(rok, mi, dzien));
          const doD = new Date(od.getTime() + 30 * 86400000);
          const odIso = od.toISOString().slice(0, 10), doIso = doD.toISOString().slice(0, 10);
          if (odIso > dzisIso) continue; // urodziny dopiero będą
          doSprawdzenia.push({ id_klienta: pow.id_klienta, od: odIso, do: doIso });
        }
        let wrocilo = 0;
        if (doSprawdzenia.length) {
          const ids = [...new Set(doSprawdzenia.map(x => x.id_klienta))];
          const odMin = doSprawdzenia.map(x => x.od).sort()[0];
          const doMax = doSprawdzenia.map(x => x.do).sort().slice(-1)[0];
          const wizyty = await q(`SELECT id_klienta, DATE(data_sprzedazy) d FROM Sprzedaz WHERE tenant_id = ? AND id_klienta IN (?) AND data_sprzedazy >= ? AND data_sprzedazy < DATE_ADD(?, INTERVAL 1 DAY) AND COALESCE(status,'') <> 'USUNIĘTY'`, [tenant_id, ids, odMin, doMax]).catch(() => []);
          const dni = new Map();
          for (const w of wizyty || []) { const k = String(w.id_klienta); if (!dni.has(k)) dni.set(k, []); dni.get(k).push(String(w.d).slice(0, 10)); }
          for (const x of doSprawdzenia) if ((dni.get(x.id_klienta) || []).some(d => d >= x.od && d <= x.do)) wrocilo += 1;
        }
        return res.json({ status: 'success', miesiac, rok, osob: (rows || []).length, obsluzonych, wg_statusu, wg_osoby, wizyty_po_urodzinach: { sprawdzono: doSprawdzenia.length, wrocilo }, statusy: STATUSY });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'upcoming_birthdays') {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const year = today.getFullYear();
      const RANGE_DAYS = 5;
      const results = [];

      // Sprawdzamy bieżący miesiąc i następny jeśli po 20
      const monthsToCheck = [today.getMonth()];
      if (today.getDate() > 20) monthsToCheck.push((today.getMonth() + 1) % 12);

      (async () => {
        const blockSet = await zablokowani(tenant_id);
        for (const mi of monthsToCheck) {
          const miesiac = NAZWY_MIESIECY[mi];
          const tbl = getMonthTable(miesiac);
          const rows = await q(`SELECT id, imie, nazwisko, data_urodzin FROM ${tbl} WHERE tenant_id = ?`, [tenant_id]).catch(() => []);
          const kontakty = await kontaktyMiesiaca(tenant_id, miesiac);
          for (const r of rows || []) {
            if (jestZablokowany(blockSet, r.imie, r.nazwisko)) continue;
            const dzien = parseDzien(r.data_urodzin);
            if (dzien > 0) {
              const by = new Date(year, mi, dzien);
              by.setHours(0, 0, 0, 0);
              const diff = Math.ceil((by - today) / 86400000);
              if (diff >= 0 && diff <= RANGE_DAYS) {
                const wTymRoku = (kontakty.get(r.id) || []).filter(k => k.rok === year && k.status !== 'archiwum');
                results.push({ id: r.id, imie: r.imie, nazwisko: r.nazwisko, dzien, miesiac, ile_dni: diff, obsluzony: wTymRoku.length > 0, status: wTymRoku[0] ? wTymRoku[0].status : null, etykieta: wTymRoku[0] ? wTymRoku[0].etykieta : null });
              }
            }
          }
        }
        results.sort((a, b) => a.ile_dni - b.ile_dni);
        return res.json({ lista: results });
      })().catch(() => res.json({ lista: results }));

    } else if (action === 'get_client_birthday') {
      const klientFull = req.query.klient || '';
      const szukany = normalizuj(klientFull);
      let found = false;
      let pending = NAZWY_MIESIECY.length;

      NAZWY_MIESIECY.forEach((miesiac, mi) => {
        if (found) { pending--; return; }
        const tbl = getMonthTable(miesiac);
        db.query(
          `SELECT id, imie, nazwisko, data_urodzin, nr_telefonu, sms, telefon, komentarz FROM ${tbl} WHERE tenant_id = ?`,
          [tenant_id],
          (err, rows) => {
            if (!found && !err && rows) {
              for (const r of rows) {
                const nazw = String(r.nazwisko || ''), imie = String(r.imie || '');
                const wBazie1 = normalizuj(nazw + imie);
                const wBazie2 = normalizuj(imie + nazw);
                if (wBazie1 === szukany || wBazie2 === szukany) {
                  found = true;
                  return res.json({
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
                  });
                }
              }
            }
            pending--;
            if (pending === 0 && !found) return res.json({ znaleziona: false });
          }
        );
      });

    } else {
      return res.json({ status: 'error', message: 'Nieznana akcja GET urodziny: ' + action });
    }
  });

  // ==========================================
  // POST /urodziny
  // ==========================================
  router.post('/urodziny', (req, res) => {
    const d = req.body;
    const tenant_id = d.tenant_id;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    const action = d.action;

    if (action === 'add_birthday') {
      const parts = String(d.data_ur || '').split('-');
      if (parts.length !== 3) return res.json({ status: 'error', message: 'Błędny format daty (wymagany: RRRR-MM-DD)' });
      const dzien = parseInt(parts[2], 10);
      if (dzien < 1 || dzien > 31) return res.json({ status: 'error', message: 'Nieprawidłowy dzień — wybierz pełną datę (dzień, miesiąc, rok).' });
      const miesiacIndex = parseInt(parts[1], 10) - 1;
      const miesiac = NAZWY_MIESIECY[miesiacIndex];
      if (!miesiac) return res.json({ status: 'error', message: 'Nieprawidłowy miesiąc' });
      const tbl = getMonthTable(miesiac);
      // Kolumna data_urodzin jest typu DATE — zapisujemy pełne YYYY-MM-DD,
      // inaczej MySQL parsuje "DD.MM" jako 0000-00-00 (bug widoczny dopiero przy odczycie).
      const dataIso = parts.join('-');
      const id = randomUUID();
      db.query(
        `INSERT INTO ${tbl} (id, tenant_id, nazwisko, imie, data_urodzin, nr_telefonu, sms, telefon, komentarz, id_klienta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, tenant_id, d.nazwisko, d.imie, dataIso, d.telefon || '', d.sms || '', d.zgoda_tel || '', d.komentarz || '', d.id_klienta ? String(d.id_klienta) : null],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          return res.json({ status: 'success', message: 'Dodano klienta do miesiąca: ' + miesiac, id });
        }
      );

    } else if (action === 'edit_birthday') {
      // Edycja istniejącego wpisu urodzinowego (z poziomu profilu klienta).
      // Trudność: jeśli zmieniono MIESIĄC daty, trzeba przenieść wpis do innej tabeli.
      // body: { tenant_id, id, stary_miesiac, data_ur (YYYY-MM-DD), imie, nazwisko, telefon, sms, zgoda_tel, komentarz, id_klienta }
      const id = d.id;
      const staryMiesiac = d.stary_miesiac;
      if (!id || !staryMiesiac) return res.json({ status: 'error', message: 'Brak id lub stary_miesiac' });

      const parts = String(d.data_ur || '').split('-');
      if (parts.length !== 3) return res.json({ status: 'error', message: 'Błędny format daty (oczekiwane YYYY-MM-DD)' });
      const nowyMiesiacIndex = parseInt(parts[1], 10) - 1;
      const nowyMiesiac = NAZWY_MIESIECY[nowyMiesiacIndex];
      if (!nowyMiesiac) return res.json({ status: 'error', message: 'Nieprawidłowy miesiąc nowej daty' });

      const tblStary = getMonthTable(staryMiesiac);
      const tblNowy  = getMonthTable(nowyMiesiac);
      if (!tblStary || !tblNowy) return res.json({ status: 'error', message: 'Nieznana tabela miesiąca' });

      // Kolumna data_urodzin jest typu DATE — zapisujemy ISO (YYYY-MM-DD), nie DD.MM
      const dataIso = parts.join('-');
      const idKlienta = d.id_klienta ? String(d.id_klienta) : null;

      if (staryMiesiac === nowyMiesiac) {
        // Ten sam miesiąc — UPDATE (id_klienta dopisujemy, gdy profil je zna; nie kasujemy istniejącego)
        db.query(
          `UPDATE ${tblStary} SET nazwisko = ?, imie = ?, data_urodzin = ?, nr_telefonu = ?, sms = ?, telefon = ?, komentarz = ?, id_klienta = COALESCE(?, id_klienta)
           WHERE tenant_id = ? AND id = ?`,
          [d.nazwisko || '', d.imie || '', dataIso, d.telefon || '', d.sms || '', d.zgoda_tel || '', d.komentarz || '', idKlienta, tenant_id, id],
          (err) => {
            if (err) return res.json({ status: 'error', message: err.message });
            return res.json({ status: 'success', message: 'Zaktualizowano datę urodzin.' });
          }
        );
      } else {
        // Zmiana miesiąca — INSERT do nowej + DELETE ze starej (zachowaj id); historia kontaktów idzie za wpisem.
        db.query(
          `INSERT INTO ${tblNowy} (id, tenant_id, nazwisko, imie, data_urodzin, nr_telefonu, sms, telefon, komentarz, id_klienta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, tenant_id, d.nazwisko || '', d.imie || '', dataIso, d.telefon || '', d.sms || '', d.zgoda_tel || '', d.komentarz || '', idKlienta],
          (errIns) => {
            if (errIns) return res.json({ status: 'error', message: 'Błąd INSERT do ' + nowyMiesiac + ': ' + errIns.message });
            db.query(
              `DELETE FROM ${tblStary} WHERE tenant_id = ? AND id = ?`,
              [tenant_id, id],
              (errDel) => {
                if (errDel) {
                  // Nie udało się usunąć ze starej — duplikat. Lepiej zwrócić błąd niż zostawić w 2 miesiącach.
                  return res.json({ status: 'error', message: 'Wpis dodany do ' + nowyMiesiac + ' ale nie usunięto z ' + staryMiesiac + ' — sprawdź ręcznie. Błąd: ' + errDel.message });
                }
                db.query(`UPDATE Urodziny_Kontakty SET miesiac = ? WHERE tenant_id = ? AND wpis_id = ?`, [nowyMiesiac, tenant_id, id], () => {
                  return res.json({ status: 'success', message: 'Przeniesiono z ' + staryMiesiac + ' do ' + nowyMiesiac + '.' });
                });
              }
            );
          }
        );
      }

    } else if (action === 'add_birthday_contact') {
      // Wpis kontaktu urodzinowego: rok i czas z zegara salonu, osoba z panelu, status ze słownika (albo „inne” + tekst).
      const miesiac = d.miesiac;
      const tbl = getMonthTable(miesiac);
      if (!tbl) return res.json({ status: 'error', message: 'Nieznany miesiąc' });
      const wpisId = tekst(d.id, 36);
      if (!wpisId) return res.json({ status: 'error', message: 'Brak id wpisu urodzinowego' });
      const status = tekst(d.status, 40);
      if (!STATUSY_DO_WYBORU.includes(status)) return res.json({ status: 'error', message: 'Nieznany status kontaktu: ' + status });
      const notatka = tekst(d.notatka, MAX_NOTATKA);
      if (status === 'inne' && !notatka) return res.json({ status: 'error', message: 'Przy statusie „inne” wpisz, co zrobiono.' });
      const kto = tekst(d.pracownik || d.user_log, 100) || 'nieznany';
      const teraz = terazSalonu();

      (async () => {
        const rows = await q(`SELECT id, imie, nazwisko, data_urodzin, id_klienta FROM ${tbl} WHERE tenant_id = ? AND id = ?`, [tenant_id, wpisId]);
        const w = (rows || [])[0];
        if (!w) return res.json({ status: 'error', message: 'Nie ma takiego wpisu urodzinowego w miesiącu ' + miesiac });
        const idKontaktu = randomUUID();
        await q(
          `INSERT INTO Urodziny_Kontakty (id, tenant_id, miesiac, wpis_id, id_klienta, rok, status, notatka, pracownik, data_zdarzenia) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [idKontaktu, tenant_id, miesiac, wpisId, w.id_klienta ? String(w.id_klienta) : null, teraz.rok, status, notatka || null, kto, teraz.data]
        );
        const etykieta = STATUSY[status];
        const opis = `Użytkownik ${kto} zapisał kontakt urodzinowy dla ${w.imie || ''} ${w.nazwisko || ''} (urodziny ${formatDDMM(w.data_urodzin) || '?'}) ${teraz.dzien} o ${teraz.godzina}: ${etykieta}${notatka ? '. Notatka: ' + notatka : ''}.`;
        await q(`INSERT INTO Logi (id, tenant_id, data_zdarzenia, pracownik, akcja, modul, opis) VALUES (?, ?, NOW(), ?, 'URODZINY KONTAKT', 'SYSTEM', ?)`, [randomUUID(), tenant_id, kto, opis.slice(0, 500)]).catch(() => {});
        return res.json({ status: 'success', message: 'Zapisano: ' + etykieta, kontakt: kontaktDlaPanelu({ id: idKontaktu, rok: teraz.rok, status, notatka, pracownik: kto, data_zdarzenia: teraz.data }), opis });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'delete_birthday_contact') {
      const idKontaktu = tekst(d.id, 36);
      if (!idKontaktu) return res.json({ status: 'error', message: 'Brak id kontaktu' });
      const kto = tekst(d.pracownik || d.user_log, 100) || 'nieznany';
      (async () => {
        const rows = await q(`SELECT id, miesiac, wpis_id, rok, status, notatka, pracownik, data_zdarzenia FROM Urodziny_Kontakty WHERE tenant_id = ? AND id = ?`, [tenant_id, idKontaktu]);
        const k = (rows || [])[0];
        if (!k) return res.json({ status: 'error', message: 'Nie ma takiego kontaktu' });
        await q(`DELETE FROM Urodziny_Kontakty WHERE tenant_id = ? AND id = ?`, [tenant_id, idKontaktu]);
        const kp = kontaktDlaPanelu(k);
        const teraz = terazSalonu();
        const opis = `Użytkownik ${kto} usunął kontakt urodzinowy z ${kp.kiedy} (${kp.etykieta}${kp.notatka ? ', notatka: ' + kp.notatka : ''}, zapisał ${kp.pracownik || '—'}) ${teraz.dzien} o ${teraz.godzina}.`;
        await q(`INSERT INTO Logi (id, tenant_id, data_zdarzenia, pracownik, akcja, modul, opis) VALUES (?, ?, NOW(), ?, 'URODZINY KONTAKT USUNIĘTY', 'SYSTEM', ?)`, [randomUUID(), tenant_id, kto, opis.slice(0, 500)]).catch(() => {});
        return res.json({ status: 'success', message: 'Kontakt usunięty', opis });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'update_birthday_status') {
      const tbl = getMonthTable(d.miesiac);
      if (!tbl) return res.json({ status: 'error', message: 'Nieznany miesiąc' });
      db.query(
        `UPDATE ${tbl} SET sms = ? WHERE tenant_id = ? AND id = ?`,
        [d.status, tenant_id, d.id],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          return res.json({ status: 'success', message: 'OK' });
        }
      );

    } else if (action === 'update_birthday_comment') {
      const tbl = getMonthTable(d.miesiac);
      if (!tbl) return res.json({ status: 'error', message: 'Nieznany miesiąc' });
      db.query(
        `UPDATE ${tbl} SET komentarz = ? WHERE tenant_id = ? AND id = ?`,
        [d.komentarz, tenant_id, d.id],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          return res.json({ status: 'success', message: 'OK' });
        }
      );

    } else if (action === 'update_birthday_field') {
      const tbl = getMonthTable(d.miesiac);
      if (!tbl) return res.json({ status: 'error', message: 'Nieznany miesiąc' });
      // ZABEZPIECZENIE: pozwala edytować tylko pola które NIE wpływają na wybór
      // tabeli miesięcznej. Zmiana data_urodzin/imie/nazwisko/c_status odbywa się
      // wyłącznie przez 'edit_birthday' (który prawidłowo przenosi rekord między
      // tabelami miesięcy + parsuje YYYY-MM-DD).
      //
      // Historia: gdy mapping zawierał 4: 'data_urodzin' i 2/3: nazwisko/imie,
      // można było UPDATE'ować datę bez parsowania i bez przenoszenia rekordu —
      // skutkowało to wpisami typu "tabela=Lipiec, data_urodzin=2026-05-07"
      // (rekord widoczny w lipcu ale data wskazywała maj, frontend pokazywał błędnie).
      const kolMapping = {
        5: 'nr_telefonu', 6: 'sms', 7: 'telefon', 8: 'komentarz'
      };
      const kolName = kolMapping[d.kolumna];
      if (!kolName) return res.json({
        status: 'error',
        message: 'Niedozwolona kolumna: ' + d.kolumna + '. Datę/imię/nazwisko edytuj przez edit_birthday.'
      });
      db.query(
        `UPDATE ${tbl} SET ${kolName} = ? WHERE tenant_id = ? AND id = ?`,
        [d.wartosc, tenant_id, d.id],
        (err) => {
          if (err) return res.json({ status: 'error', message: err.message });
          return res.json({ status: 'success', message: 'OK' });
        }
      );

    } else {
      return res.json({ status: 'error', message: 'Nieznana akcja urodziny POST: ' + action });
    }
  });

  return router;
};

module.exports.STATUSY = STATUSY;
module.exports.STATUSY_DO_WYBORU = STATUSY_DO_WYBORU;
module.exports.NAZWY_MIESIECY = NAZWY_MIESIECY;
module.exports.terazSalonu = terazSalonu;
