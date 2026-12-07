// routes/upominki.js — Dodatek „Upominki” (6.12.2026, prośba właściciela: świąteczne ciasteczko dla klientek).
//
// Zasada: akcja upominkowa to obiekt (nazwa, ikona, status). Wręczenia zapisują się do akcji — jedna klientka dostaje upominek
// w danej akcji tylko raz (UNIQUE w bazie: tenant_id + akcja_id + id_klienta, więc drugie kliknięcie odbija się od bazy,
// niezależnie od panelu). Reset po świętach = „Zakończ akcję” (archiwum zostaje) i „Nowa akcja”, która zaczyna od zera.
// Lista „kto powinien dostać” = klientki z aktywnym pakietem (sprzedaż niezakończona, ważna dziś), posortowane po wydatkach
// z 12 miesięcy — żeby nie zapomnieć o osobie, która dużo wydała i jest w trakcie. Wręczyć można każdej (także spoza listy).
//
// GET  /api/upominki?action=up_stan   — bieżąca akcja + mapa wręczeń (do plakietek w profilu i Kartotece) + licznik
// GET  /api/upominki?action=up_lista  — pełne dane widoku Upominki (uprawnione, wręczeni, archiwum)
// POST up_wrecz | up_cofnij | up_akcja_nowa | up_akcja_zakoncz (rejestracja w server.js: upominkiActions)
'use strict';
const express = require('express');
const { randomUUID } = require('crypto');

const ROLE_ZARZADZANIA = new Set(['admin', 'megaadmin', 'manager']);
const SQL_AKCJA = `SELECT id, nazwa, ikona, status, DATE_FORMAT(utworzono, '%d.%m.%Y') AS od, utworzyl, ukryj_wydatki FROM Akcje_Upominki WHERE tenant_id = ? AND status = 'aktywna' ORDER BY id DESC LIMIT 1`;
// Aktywny pakiet = sprzedaż zabiegu/karnetu, której nie zakończono i której ważność jeszcze nie minęła (to samo źródło co zakładka Karnety).
const WARUNEK_AKTYWNEGO = `COALESCE(status, '') != 'USUNIĘTY' AND karnet_zamkniety_w IS NULL AND data_waznosci IS NOT NULL AND data_waznosci >= CURDATE() AND COALESCE(id_klienta, '') != ''`;

function terazSalonu(teraz = new Date()) {
  const czesci = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(teraz);
  const p = Object.fromEntries(czesci.filter((c) => c.type !== 'literal').map((c) => [c.type, c.value]));
  const hh = p.hour === '24' ? '00' : p.hour;
  return { data: `${p.year}-${p.month}-${p.day} ${hh}:${p.minute}:${p.second}`, dzien: `${p.day}.${p.month}.${p.year}`, godzina: `${hh}:${p.minute}` };
}
const tekst = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
function odmienUpominki(n) { n = Number(n) || 0; const r10 = n % 10, r100 = n % 100; if (n === 1) return '1 upominek'; if (r10 >= 2 && r10 <= 4 && (r100 < 12 || r100 > 14)) return n + ' upominki'; return n + ' upominków'; }
function ikonaZ(v) { const s = String(v || '').trim(); if (!s) return '🎁'; return Array.from(s).slice(0, 2).join('').slice(0, 8); }

module.exports = (db) => {
  const router = express.Router();
  const q = (sql, params = []) => new Promise((resolve, reject) => db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));
  const log = (tenant_id, akcja, kto, opis) => q(`INSERT INTO Logi (id, tenant_id, data_zdarzenia, pracownik, akcja, modul, opis) VALUES (?, ?, NOW(), ?, ?, 'SYSTEM', ?)`, [randomUUID(), tenant_id, kto || 'System', akcja, String(opis || '').slice(0, 500)]).catch(() => {});
  const akcjaAktywna = async (tenant_id) => { const rows = await q(SQL_AKCJA, [tenant_id]); if (!rows || !rows[0]) return null; const a = rows[0]; a.ukryj_wydatki = !!Number(a.ukryj_wydatki || 0); return a; };
  const rolaOsoby = async (tenant_id, kto) => { const rows = await q(`SELECT rola FROM Użytkownicy WHERE tenant_id = ? AND TRIM(imie_login) = TRIM(?) LIMIT 1`, [tenant_id, kto]); return rows && rows[0] ? String(rows[0].rola || '').toLowerCase().trim() : ''; };
  const wpisDlaPanelu = (w) => ({ id: w.id, id_klienta: String(w.id_klienta), kiedy: w.kiedy_fmt || w.kiedy, kto: w.kto || '', notatka: w.notatka || '', poza_lista: !!Number(w.poza_lista || 0) });

  router.get('/upominki', (req, res) => {
    const tenant_id = req.query.tenant_id;
    const action = req.query.action;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });

    if (action === 'up_stan') {
      (async () => {
        const akcja = await akcjaAktywna(tenant_id);
        if (!akcja) return res.json({ status: 'success', akcja: null, wreczone: {}, licznik: { wreczono: 0, uprawnionych: 0, uprawnionych_z_upominkiem: 0 } });
        const wreczenia = await q(`SELECT id_klienta, DATE_FORMAT(kiedy, '%d.%m.%Y %H:%i') AS kiedy_fmt, kto, poza_lista FROM Upominki_Wreczone WHERE tenant_id = ? AND akcja_id = ?`, [tenant_id, akcja.id]);
        const uprawnione = await q(`SELECT DISTINCT id_klienta FROM Sprzedaz WHERE tenant_id = ? AND ${WARUNEK_AKTYWNEGO}`, [tenant_id]);
        const wreczone = {};
        (wreczenia || []).forEach((w) => { wreczone[String(w.id_klienta)] = { kiedy: w.kiedy_fmt, kto: w.kto || '', poza_lista: !!Number(w.poza_lista || 0) }; });
        const idUpr = new Set((uprawnione || []).map((r) => String(r.id_klienta)));
        let zUpominkiem = 0; idUpr.forEach((id) => { if (wreczone[id]) zUpominkiem++; });
        return res.json({ status: 'success', akcja, wreczone, licznik: { wreczono: Object.keys(wreczone).length, uprawnionych: idUpr.size, uprawnionych_z_upominkiem: zUpominkiem } });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'up_lista') {
      (async () => {
        const akcja = await akcjaAktywna(tenant_id);
        // „Ukryj kwoty”: manager/admin widzi wydatki zawsze; recepcja nie dostaje ich wcale, gdy akcja ma ukryj_wydatki (zwykłe zakrycie,
        // serwer decyduje po roli z Użytkownicy — nie tylko ekran).
        const kto = tekst(req.query.user_log, 100);
        const zarzadza = kto ? ROLE_ZARZADZANIA.has(await rolaOsoby(tenant_id, kto)) : false;
        const pokazWydatki = !(akcja && akcja.ukryj_wydatki) || zarzadza;
        const pakiety = await q(`SELECT id_klienta, klient, zabieg, szczegoly, DATE_FORMAT(data_waznosci, '%d.%m.%Y') AS do_kiedy FROM Sprzedaz WHERE tenant_id = ? AND ${WARUNEK_AKTYWNEGO} ORDER BY data_waznosci ASC`, [tenant_id]);
        const klienci = await q(`SELECT id_klienta, imie_nazwisko, telefon FROM Klienci WHERE tenant_id = ? AND (status = 'AKTYWNY' OR status IS NULL)`, [tenant_id]);
        const wydatki = await q(`SELECT id_klienta, SUM(kwota) AS suma FROM Sprzedaz WHERE tenant_id = ? AND COALESCE(status, '') != 'USUNIĘTY' AND data_sprzedazy >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH) AND COALESCE(id_klienta, '') != '' GROUP BY id_klienta`, [tenant_id]);
        const wreczenia = akcja ? await q(`SELECT id, id_klienta, DATE_FORMAT(kiedy, '%d.%m.%Y %H:%i') AS kiedy_fmt, kiedy, kto, notatka, poza_lista FROM Upominki_Wreczone WHERE tenant_id = ? AND akcja_id = ? ORDER BY kiedy DESC, id DESC`, [tenant_id, akcja.id]) : [];
        const archiwum = await q(`SELECT a.id, a.nazwa, a.ikona, DATE_FORMAT(a.utworzono, '%d.%m.%Y') AS od, DATE_FORMAT(a.zakonczono, '%d.%m.%Y') AS do_kiedy, a.zakonczyl, (SELECT COUNT(*) FROM Upominki_Wreczone w WHERE w.tenant_id = a.tenant_id AND w.akcja_id = a.id) AS wreczono FROM Akcje_Upominki a WHERE a.tenant_id = ? AND a.status = 'zakonczona' ORDER BY a.id DESC LIMIT 20`, [tenant_id]);

        const karty = new Map((klienci || []).map((k) => [String(k.id_klienta), k]));
        const sumy = new Map((wydatki || []).map((r) => [String(r.id_klienta), Number(r.suma) || 0]));
        const wreczoneMapa = new Map((wreczenia || []).map((w) => [String(w.id_klienta), wpisDlaPanelu(w)]));
        const grupy = new Map();
        (pakiety || []).forEach((p) => {
          const id = String(p.id_klienta);
          if (!karty.has(id)) return; // karta usunięta/zanonimizowana — nie pokazujemy
          if (!grupy.has(id)) grupy.set(id, { id_klienta: id, nazwa: karty.get(id).imie_nazwisko || p.klient || '', telefon: karty.get(id).telefon || '', pakiety: [], wydatki: sumy.get(id) || 0, wreczono: wreczoneMapa.get(id) || null });
          grupy.get(id).pakiety.push({ zabieg: p.zabieg || '', szczegoly: p.szczegoly || '', do_kiedy: p.do_kiedy });
        });
        const uprawnieni = Array.from(grupy.values()).sort((a, b) => (b.wydatki - a.wydatki) || a.nazwa.localeCompare(b.nazwa, 'pl'))
          .map((u) => (pokazWydatki ? u : { ...u, wydatki: null }));
        const wreczeni = (wreczenia || []).map((w) => ({ ...wpisDlaPanelu(w), nazwa: karty.has(String(w.id_klienta)) ? karty.get(String(w.id_klienta)).imie_nazwisko : '(karta ID ' + w.id_klienta + ')' }));
        const licznik = { wreczono: wreczeni.length, uprawnionych: uprawnieni.length, uprawnionych_z_upominkiem: uprawnieni.filter((u) => u.wreczono).length };
        return res.json({ status: 'success', akcja, uprawnieni, wreczeni, archiwum: (archiwum || []).map((a) => ({ ...a, wreczono: Number(a.wreczono) || 0 })), licznik, pokaz_wydatki: pokazWydatki, zarzadza });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'up_analiza') {
      // Analiza akcji upominkowych (7.12.2026, właściciel: „moduł w Analizie, dostępny dla managera, admina, megaadmina; nic nie dodawaj
      // w widoku Upominki, który widzi recepcja”). Rola sprawdzana na serwerze. Tylko odczyt. Powrót = sprzedaż zapisana w OKNO_DNI po wręczeniu.
      (async () => {
        const kto = tekst(req.query.user_log, 100);
        const rola = kto ? await rolaOsoby(tenant_id, kto) : '';
        if (!ROLE_ZARZADZANIA.has(rola)) return res.json({ status: 'error', message: 'Analiza akcji upominkowych jest dostępna dla managera i administratora.' });
        const OKNO_DNI = 30;
        const akcje = await q(`SELECT id, nazwa, ikona, status, utworzono, DATE_FORMAT(utworzono, '%d.%m.%Y') AS od, DATE_FORMAT(zakonczono, '%d.%m.%Y') AS do_kiedy, DATEDIFF(COALESCE(zakonczono, NOW()), utworzono) + 1 AS dni FROM Akcje_Upominki WHERE tenant_id = ? ORDER BY utworzono DESC`, [tenant_id]);
        // COLLATE: tabele Upominki_* powstały z kolacją domyślną bazy (uca1400), Sprzedaz jest utf8mb4_unicode_ci — bez jawnej kolacji
        // porównanie kończy się „Illegal mix of collations” (ten sam rozjazd, co przy holdach Terminarza, 22.11.2026).
        const wreczenia = await q(
          `SELECT w.id, w.akcja_id, w.id_klienta, w.kto, w.poza_lista, DATE_FORMAT(w.kiedy, '%d.%m') AS dzien,
                  (DATE_ADD(w.kiedy, INTERVAL ? DAY) <= NOW()) AS okno_minelo,
                  (SELECT COUNT(*) FROM Sprzedaz s WHERE s.tenant_id = w.tenant_id COLLATE utf8mb4_unicode_ci AND s.id_klienta = w.id_klienta COLLATE utf8mb4_unicode_ci AND s.data_sprzedazy > w.kiedy AND s.data_sprzedazy <= DATE_ADD(w.kiedy, INTERVAL ? DAY) AND COALESCE(s.status, '') != 'USUNIĘTY') AS zakupow,
                  (SELECT COALESCE(SUM(s.kwota), 0) FROM Sprzedaz s WHERE s.tenant_id = w.tenant_id COLLATE utf8mb4_unicode_ci AND s.id_klienta = w.id_klienta COLLATE utf8mb4_unicode_ci AND s.data_sprzedazy > w.kiedy AND s.data_sprzedazy <= DATE_ADD(w.kiedy, INTERVAL ? DAY) AND COALESCE(s.status, '') != 'USUNIĘTY') AS przychod
             FROM Upominki_Wreczone w WHERE w.tenant_id = ? ORDER BY w.kiedy`,
          [OKNO_DNI, OKNO_DNI, OKNO_DNI, tenant_id]);
        const aktywna = (akcje || []).find((a) => a.status === 'aktywna') || null;
        let uprawnionych = null, porownanie = null;
        if (aktywna) {
          // Lista „kto powinien dostać” liczona jak w up_lista (aktywny pakiet + aktywna karta); porównanie: osoby z listy BEZ upominku,
          // które i tak coś kupiły od startu akcji — żeby było widać, czy prezent coś zmienia.
          const upr = await q(`SELECT DISTINCT id_klienta FROM Sprzedaz WHERE tenant_id = ? AND ${WARUNEK_AKTYWNEGO} AND id_klienta IN (SELECT id_klienta FROM Klienci WHERE tenant_id = ? AND (status = 'AKTYWNY' OR status IS NULL))`, [tenant_id, tenant_id]);
          const idUpr = (upr || []).map((r) => String(r.id_klienta));
          const obdarowane = new Set((wreczenia || []).filter((w) => w.akcja_id === aktywna.id).map((w) => String(w.id_klienta)));
          const bez = idUpr.filter((id) => !obdarowane.has(id));
          let zZakupem = 0;
          if (bez.length) {
            const r = await q(`SELECT COUNT(DISTINCT id_klienta) AS n FROM Sprzedaz WHERE tenant_id = ? AND id_klienta IN (?) AND data_sprzedazy > ? AND COALESCE(status, '') != 'USUNIĘTY'`, [tenant_id, bez, aktywna.utworzono]);
            zZakupem = Number(r && r[0] && r[0].n) || 0;
          }
          uprawnionych = idUpr.length;
          porownanie = { bez_upominku: bez.length, z_zakupem_od_startu: zZakupem };
        }
        const lista = (akcje || []).map((a) => {
          const w = (wreczenia || []).filter((x) => x.akcja_id === a.id);
          const wg_osoby = {}; w.forEach((x) => { const k = x.kto || '—'; wg_osoby[k] = (wg_osoby[k] || 0) + 1; });
          const dni = {}; w.forEach((x) => { dni[x.dzien] = (dni[x.dzien] || 0) + 1; });
          const wrocilo = w.filter((x) => Number(x.zakupow) > 0).length;
          const przychod = w.reduce((s, x) => s + (Number(x.przychod) || 0), 0);
          const oknoTrwa = w.filter((x) => !Number(x.okno_minelo) && !(Number(x.zakupow) > 0)).length;
          const pozaLista = w.filter((x) => Number(x.poza_lista)).length;
          return {
            id: a.id, nazwa: a.nazwa, ikona: a.ikona || '', status: a.status, od: a.od, do_kiedy: a.do_kiedy || null, dni: Number(a.dni) || 1,
            wreczono: w.length, z_listy: w.length - pozaLista, poza_lista: pozaLista,
            uprawnionych: a.status === 'aktywna' ? uprawnionych : null,
            wg_osoby, dziennie: Object.entries(dni).map(([dzien, ile]) => ({ dzien, ile })),
            powroty: { obdarowanych: w.length, wrocilo, okno_trwa: oknoTrwa, przychod: Math.round(przychod * 100) / 100 },
            porownanie: a.status === 'aktywna' ? porownanie : null,
          };
        });
        return res.json({ status: 'success', okno_dni: OKNO_DNI, akcje: lista, aktywna_id: aktywna ? aktywna.id : null });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else {
      return res.json({ status: 'error', message: 'Nieznana akcja: ' + action });
    }
  });

  router.post('/upominki', (req, res) => {
    const d = req.body || {};
    const tenant_id = d.tenant_id || req.query.tenant_id;
    const action = d.action;
    const kto = tekst(d.pracownik || d.user_log, 100);
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    if (!kto) return res.json({ status: 'error', message: 'Brak identyfikacji pracownika — zaloguj się ponownie.' });

    if (action === 'up_wrecz') {
      (async () => {
        const idKlienta = tekst(d.id_klienta, 50);
        if (!idKlienta) return res.json({ status: 'error', message: 'Brak id klientki.' });
        const akcja = await akcjaAktywna(tenant_id);
        if (!akcja) return res.json({ status: 'error', message: 'Brak trwającej akcji upominkowej. Załóż ją w Klienci → Upominki.' });
        const karty = await q(`SELECT id_klienta, imie_nazwisko FROM Klienci WHERE tenant_id = ? AND id_klienta = ? AND (status = 'AKTYWNY' OR status IS NULL) LIMIT 1`, [tenant_id, idKlienta]);
        if (!karty || !karty[0]) return res.json({ status: 'error', message: 'Nie znaleziono aktywnej karty klientki.' });
        const nazwa = karty[0].imie_nazwisko || ('ID ' + idKlienta);
        const aktywne = await q(`SELECT COUNT(*) AS n FROM Sprzedaz WHERE tenant_id = ? AND id_klienta = ? AND ${WARUNEK_AKTYWNEGO}`, [tenant_id, idKlienta]);
        const pozaLista = !(aktywne && aktywne[0] && Number(aktywne[0].n) > 0);
        const notatka = tekst(d.notatka, 200);
        const teraz = terazSalonu();
        const id = randomUUID();
        try {
          await q(`INSERT INTO Upominki_Wreczone (id, tenant_id, akcja_id, id_klienta, kiedy, kto, notatka, poza_lista) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [id, tenant_id, akcja.id, idKlienta, teraz.data, kto, notatka || null, pozaLista ? 1 : 0]);
        } catch (e) {
          if (e && e.code === 'ER_DUP_ENTRY') {
            const juz = await q(`SELECT DATE_FORMAT(kiedy, '%d.%m.%Y %H:%i') AS kiedy_fmt, kto FROM Upominki_Wreczone WHERE tenant_id = ? AND akcja_id = ? AND id_klienta = ? LIMIT 1`, [tenant_id, akcja.id, idKlienta]);
            const j = juz && juz[0] ? juz[0] : {};
            return res.json({ status: 'error', kod: 'JUZ_WRECZONO', message: `${nazwa} dostała już ${akcja.ikona} ${akcja.nazwa}: ${j.kiedy_fmt || '—'} · ${j.kto || '—'}. Jedna osoba, jeden upominek.` });
          }
          throw e;
        }
        const opis = `Użytkownik ${kto} wręczył ${akcja.ikona} ${akcja.nazwa} dla ${nazwa} (ID ${idKlienta}) ${teraz.dzien} o ${teraz.godzina}${pozaLista ? '; osoba spoza listy z aktywnymi pakietami' : ''}${notatka ? '. Notatka: ' + notatka : ''}.`;
        await log(tenant_id, 'UPOMINEK WRĘCZONY', kto, opis);
        return res.json({ status: 'success', message: `Wręczono: ${nazwa}`, wreczenie: { id, id_klienta: idKlienta, kiedy: `${teraz.dzien} ${teraz.godzina}`, kto, notatka, poza_lista: pozaLista }, opis });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'up_cofnij') {
      (async () => {
        const idKlienta = tekst(d.id_klienta, 50);
        const powod = tekst(d.powod, 200);
        if (!idKlienta) return res.json({ status: 'error', message: 'Brak id klientki.' });
        if (!powod) return res.json({ status: 'error', message: 'Podaj powód cofnięcia — trafi do Dziennika Zdarzeń.' });
        const rola = await rolaOsoby(tenant_id, kto);
        if (!ROLE_ZARZADZANIA.has(rola)) return res.json({ status: 'error', message: 'Cofnąć wręczenie może manager lub administrator.' });
        const akcja = await akcjaAktywna(tenant_id);
        if (!akcja) return res.json({ status: 'error', message: 'Brak trwającej akcji upominkowej.' });
        const wpisy = await q(`SELECT id, DATE_FORMAT(kiedy, '%d.%m.%Y %H:%i') AS kiedy_fmt, kto FROM Upominki_Wreczone WHERE tenant_id = ? AND akcja_id = ? AND id_klienta = ? LIMIT 1`, [tenant_id, akcja.id, idKlienta]);
        if (!wpisy || !wpisy[0]) return res.json({ status: 'error', message: 'Ta osoba nie ma wręczonego upominku w tej akcji.' });
        const karty = await q(`SELECT imie_nazwisko FROM Klienci WHERE tenant_id = ? AND id_klienta = ? LIMIT 1`, [tenant_id, idKlienta]);
        const nazwa = karty && karty[0] ? karty[0].imie_nazwisko : ('ID ' + idKlienta);
        await q(`DELETE FROM Upominki_Wreczone WHERE tenant_id = ? AND id = ?`, [tenant_id, wpisy[0].id]);
        const teraz = terazSalonu();
        await log(tenant_id, 'UPOMINEK COFNIĘTY', kto, `Użytkownik ${kto} cofnął wręczenie ${akcja.ikona} ${akcja.nazwa} dla ${nazwa} (ID ${idKlienta}) ${teraz.dzien} o ${teraz.godzina}. Powód: ${powod}. Pierwotnie wręczono ${wpisy[0].kiedy_fmt} (${wpisy[0].kto || '—'}).`);
        return res.json({ status: 'success', message: `Cofnięto wręczenie: ${nazwa}` });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'up_akcja_nowa') {
      (async () => {
        const nazwa = tekst(d.nazwa, 80);
        const ikona = ikonaZ(d.ikona);
        if (nazwa.length < 2) return res.json({ status: 'error', message: 'Podaj nazwę akcji, np. „Świąteczne ciasteczko 2026”.' });
        const rola = await rolaOsoby(tenant_id, kto);
        if (!ROLE_ZARZADZANIA.has(rola)) return res.json({ status: 'error', message: 'Akcję może założyć manager lub administrator.' });
        const trwa = await akcjaAktywna(tenant_id);
        if (trwa) return res.json({ status: 'error', message: `Trwa już akcja „${trwa.nazwa}” — najpierw ją zakończ.` });
        const teraz = terazSalonu();
        const wynik = await q(`INSERT INTO Akcje_Upominki (tenant_id, nazwa, ikona, status, utworzono, utworzyl) VALUES (?, ?, ?, 'aktywna', ?, ?)`, [tenant_id, nazwa, ikona, teraz.data, kto]);
        await log(tenant_id, 'AKCJA UPOMINKOWA', kto, `Użytkownik ${kto} rozpoczął akcję upominkową ${ikona} ${nazwa} ${teraz.dzien} o ${teraz.godzina}. Każda klientka może dostać upominek tylko raz.`);
        return res.json({ status: 'success', message: `Rozpoczęto akcję: ${ikona} ${nazwa}`, akcja: { id: wynik && wynik.insertId, nazwa, ikona, status: 'aktywna', od: teraz.dzien, utworzyl: kto } });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'up_ukryj_wydatki') {
      (async () => {
        const ukryj = String(d.ukryj) === '1' || d.ukryj === true;
        const rola = await rolaOsoby(tenant_id, kto);
        if (!ROLE_ZARZADZANIA.has(rola)) return res.json({ status: 'error', message: 'Kwoty może ukryć lub pokazać manager lub administrator.' });
        const akcja = await akcjaAktywna(tenant_id);
        if (!akcja) return res.json({ status: 'error', message: 'Brak trwającej akcji upominkowej.' });
        await q(`UPDATE Akcje_Upominki SET ukryj_wydatki = ? WHERE tenant_id = ? AND id = ?`, [ukryj ? 1 : 0, tenant_id, akcja.id]);
        const teraz = terazSalonu();
        await log(tenant_id, 'AKCJA UPOMINKOWA', kto, `Użytkownik ${kto} ${ukryj ? 'ukrył' : 'pokazał'} kwoty wydatków klientek w akcji upominkowej ${akcja.ikona} ${akcja.nazwa} ${teraz.dzien} o ${teraz.godzina}${ukryj ? ' (recepcja nie widzi kolumny „Wydatki 12 mies.”)' : ''}.`);
        return res.json({ status: 'success', message: ukryj ? 'Kwoty ukryte przed recepcją.' : 'Kwoty znów widoczne.', ukryj_wydatki: ukryj });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else if (action === 'up_akcja_zakoncz') {
      (async () => {
        const rola = await rolaOsoby(tenant_id, kto);
        if (!ROLE_ZARZADZANIA.has(rola)) return res.json({ status: 'error', message: 'Akcję może zakończyć manager lub administrator.' });
        const akcja = await akcjaAktywna(tenant_id);
        if (!akcja) return res.json({ status: 'error', message: 'Brak trwającej akcji upominkowej.' });
        const ile = await q(`SELECT COUNT(*) AS n FROM Upominki_Wreczone WHERE tenant_id = ? AND akcja_id = ?`, [tenant_id, akcja.id]);
        const n = ile && ile[0] ? Number(ile[0].n) || 0 : 0;
        const teraz = terazSalonu();
        await q(`UPDATE Akcje_Upominki SET status = 'zakonczona', zakonczono = ?, zakonczyl = ? WHERE tenant_id = ? AND id = ? AND status = 'aktywna'`, [teraz.data, kto, tenant_id, akcja.id]);
        await log(tenant_id, 'AKCJA UPOMINKOWA', kto, `Użytkownik ${kto} zakończył akcję upominkową ${akcja.ikona} ${akcja.nazwa} ${teraz.dzien} o ${teraz.godzina}: wręczono ${odmienUpominki(n)}. Lista zostaje w archiwum, następna akcja zaczyna od zera.`);
        return res.json({ status: 'success', message: `Zakończono akcję „${akcja.nazwa}”: ${odmienUpominki(n)}.` });
      })().catch((err) => res.json({ status: 'error', message: err.message }));

    } else {
      return res.json({ status: 'error', message: 'Nieznana akcja: ' + action });
    }
  });

  return router;
};
module.exports.terazSalonu = terazSalonu;
module.exports.odmienUpominki = odmienUpominki;
module.exports.WARUNEK_AKTYWNEGO = WARUNEK_AKTYWNEGO;
