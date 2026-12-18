// routes/ustalenia.js — „Ustalenia”: lista pytań od twórcy Estelio do salonu, każde z własną, wymaganą odpowiedzią (14.12.2026).
//
// Powód (właściciel): pytania wysyłane jako dopisek w tickecie wracały odpowiedziane zbiorczo i tylko częściowo. Tu każde pytanie
// ma własne pole, „Wyślij” działa dopiero, gdy wszystko jest uzupełnione, a szkic zapisuje się na serwerze (można wrócić później,
// także z innego komputera). Odpowiedzi czyta właściciel w panelu admina (admin.html → Ustalenia) i dostaje mail kanałem
// powiadomień admina (routes/powiadomienia-admina.js, rodzaj 'ustalenia').
//
// IZOLACJA jak przy ticketach: własna tabela (CREATE IF NOT EXISTS, nic w istniejących), akcje us_* w dyspozytorze POST /api
// (sesja i tenant sprawdzane w server.js), admin przez X-Admin-Token (tabela admin_sessions z routes/admin.js), mail nigdy
// nie blokuje zapisu. Ustalenia widzi tylko manager/administrator salonu — recepcja nie (także po stronie serwera).
'use strict';
const express = require('express');
const { makeZapiszLog } = require('./logi');

const RODZAJE = ['tak_nie', 'wybor', 'tekst', 'potwierdzenie'];
const SZCZEGOLY_GDY = ['tak', 'nie', 'inaczej', 'zawsze', 'nigdy'];
const STATUSY = ['wyslane', 'w_toku', 'odpowiedziane', 'zamkniete'];
const ROLE_SALONU = ['admin', 'megaadmin', 'manager', 'właściciel', 'wlasciciel'];
const MAX_PYTAN = 40;
const OPCJE_STALE = { tak_nie: ['Tak', 'Nie'], potwierdzenie: ['tak', 'inaczej'] };
const ETYKIETY_POTWIERDZENIA = { tak: 'Tak, tak ma działać', inaczej: 'Inaczej' };

const s = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const odmianaOdp = (n) => `${n} ${n === 1 ? 'odpowiedź' : 'odpowiedzi'}`;

// Pytania z panelu admina → czysta struktura zapisywana w bazie (JSON). Zwraca { pytania } albo { blad }.
function normalizujPytania(wejscie) {
  if (!Array.isArray(wejscie) || !wejscie.length) return { blad: 'Dodaj przynajmniej jedno pytanie.' };
  if (wejscie.length > MAX_PYTAN) return { blad: `Najwyżej ${MAX_PYTAN} pytań w jednej liście.` };
  const pytania = [];
  const idki = new Set();
  for (let i = 0; i < wejscie.length; i++) {
    const w = wejscie[i] && typeof wejscie[i] === 'object' ? wejscie[i] : {};
    const nr = i + 1;
    const tytul = s(w.tytul, 120);
    if (tytul.length < 2) return { blad: `Pytanie ${nr}: podaj krótki tytuł.` };
    const rodzaj = RODZAJE.includes(w.rodzaj) ? w.rodzaj : 'tekst';
    let opcje = [];
    if (rodzaj === 'wybor') {
      opcje = (Array.isArray(w.opcje) ? w.opcje : String(w.opcje || '').split(/[;\n]/)).map((o) => s(o, 120)).filter(Boolean);
      if (opcje.length < 2) return { blad: `Pytanie ${nr}: wybór potrzebuje co najmniej dwóch opcji (rozdziel średnikiem).` };
      if (opcje.length > 8) return { blad: `Pytanie ${nr}: najwyżej 8 opcji.` };
    } else if (OPCJE_STALE[rodzaj]) opcje = OPCJE_STALE[rodzaj].slice();
    let gdy = SZCZEGOLY_GDY.includes(w.szczegoly_gdy) ? w.szczegoly_gdy : null;
    if (rodzaj === 'tekst') gdy = 'zawsze';
    else if (rodzaj === 'potwierdzenie') gdy = 'inaczej';
    else if (!gdy) gdy = rodzaj === 'tak_nie' ? 'tak' : 'nigdy';
    else if (rodzaj === 'tak_nie' && gdy === 'inaczej') gdy = 'tak';
    else if (rodzaj === 'wybor' && ['tak', 'nie', 'inaczej'].includes(gdy)) gdy = 'zawsze';
    const id = s(w.id, 20).replace(/[^a-z0-9_-]/gi, '') || ('p' + nr);
    if (idki.has(id)) return { blad: `Pytanie ${nr}: powtórzony identyfikator „${id}”.` };
    idki.add(id);
    pytania.push({
      id, nr, tytul, tresc: s(w.tresc, 2000), rodzaj, opcje,
      szczegoly_etykieta: s(w.szczegoly_etykieta, 300) || (rodzaj === 'tekst' ? 'Odpowiedź' : 'Szczegóły'),
      szczegoly_gdy: gdy,
    });
  }
  return { pytania };
}

// Czy przy tej odpowiedzi pole szczegółów jest wymagane. Ta sama reguła w panelu salonu (us_wymaganeSzczegoly w index.html).
function wymaganeSzczegoly(p, wybor) {
  const gdy = p.szczegoly_gdy || 'nigdy';
  if (gdy === 'zawsze') return true;
  if (gdy === 'nigdy') return false;
  return String(wybor == null ? '' : wybor).trim().toLowerCase() === gdy;
}

// Które pytania nie mają kompletnej odpowiedzi — pusta lista = można wysłać. Czysta funkcja, ta sama logika w panelu salonu.
function brakujace(pytania, odpowiedzi) {
  const o = odpowiedzi && typeof odpowiedzi === 'object' ? odpowiedzi : {};
  return (pytania || []).filter((p) => {
    const a = o[p.id] && typeof o[p.id] === 'object' ? o[p.id] : {};
    if (p.rodzaj !== 'tekst' && !(p.opcje || []).includes(a.wybor)) return true;
    return wymaganeSzczegoly(p, a.wybor) && s(a.szczegoly, 5000).length < 2;
  }).map((p) => p.id);
}

// Odpowiedzi z panelu → tylko znane pytania, znane opcje, przycięty tekst.
function oczyscOdpowiedzi(pytania, wejscie) {
  const w = wejscie && typeof wejscie === 'object' ? wejscie : {};
  const wynik = {};
  for (const p of pytania || []) {
    const a = w[p.id] && typeof w[p.id] === 'object' ? w[p.id] : {};
    const wybor = p.rodzaj !== 'tekst' && (p.opcje || []).includes(a.wybor) ? a.wybor : null;
    const szczegoly = s(a.szczegoly, 5000);
    if (wybor !== null || szczegoly) wynik[p.id] = { wybor, szczegoly };
  }
  return wynik;
}

// Jedna linia odpowiedzi do maila i do kopiowania w panelu admina.
function opiszOdpowiedz(p, a) {
  const o = a && typeof a === 'object' ? a : {};
  const wybor = o.wybor == null ? '' : String(o.wybor);
  const etykieta = p.rodzaj === 'potwierdzenie' ? (ETYKIETY_POTWIERDZENIA[wybor] || wybor) : wybor;
  const szczegoly = s(o.szczegoly, 5000);
  if (!etykieta && !szczegoly) return '(bez odpowiedzi)';
  if (!etykieta) return szczegoly;
  return szczegoly ? `${etykieta} — ${szczegoly}` : etykieta;
}

// Gotowe listy do wczytania w panelu admina. Pierwsza = pytania o prowizje (tekst właściciela z 14.12.2026).
const SZABLONY = {
  prowizje: {
    tytul: 'Prowizje od wykonanych zabiegów — ustalenia',
    wstep: 'Konfigurujemy w Estelio prowizje liczone od zabiegów wykonanych. Żeby wszystko wyliczało się u Was poprawnie, potrzebujemy odpowiedzi na 7 pytań i potwierdzenia 4 założeń. Wystarczą krótkie odpowiedzi. Szkic zapisuje się sam, można wrócić do listy później.',
    pytania: [
      { id: 'progi', tytul: 'Progi', tresc: 'Czy macie progi prowizji liczone miesięcznie od wartości wykonanych zabiegów?', rodzaj: 'tak_nie', szczegoly_etykieta: 'Jeśli tak: jakie progi oraz czy po przekroczeniu progu wyższy procent liczy się od całości, czy tylko od kwoty ponad próg?', szczegoly_gdy: 'tak' },
      { id: 'stawki', tytul: 'Stawki', tresc: 'Każda osoba ma jeden procent od wszystkich zabiegów, czy różne procenty dla różnych kategorii zabiegów?', rodzaj: 'wybor', opcje: ['Jeden procent od wszystkich zabiegów', 'Różne procenty dla różnych kategorii'], szczegoly_etykieta: 'Proszę podać stawki (dla każdej osoby albo kategorii)', szczegoly_gdy: 'zawsze' },
      { id: 'kosmetyki', tytul: 'Kosmetyki i suplementy', tresc: 'Czy jest od nich prowizja?', rodzaj: 'tak_nie', szczegoly_etykieta: 'Jeśli tak: jaka i czy naliczana w dniu sprzedaży?', szczegoly_gdy: 'tak' },
      { id: 'zadatek', tytul: 'Zadatek i portfel', tresc: 'Klientka płaci za zabieg z wcześniej wpłaconego zadatku. Czy prowizja należy się w dniu wykonania, od ceny zabiegu?', rodzaj: 'tak_nie', szczegoly_etykieta: 'Jeśli nie: kiedy i od jakiej kwoty?', szczegoly_gdy: 'nie' },
      { id: 'zwrot', tytul: 'Zwrot za pakiet', tresc: 'Klientka wykonała 2 z 4 zabiegów i dostaje zwrot za resztę. Czy prowizja za 2 wykonane zabiegi zostaje u pracownika?', rodzaj: 'tak_nie', szczegoly_etykieta: 'Jeśli nie: jak to rozliczyć?', szczegoly_gdy: 'nie' },
      { id: 'poprawka', tytul: 'Zabieg poprawkowy lub reklamacyjny za 0 zł', tresc: 'Czy jest bez prowizji?', rodzaj: 'tak_nie', szczegoly_etykieta: 'Jeśli nie: od jakiej kwoty liczyć prowizję?', szczegoly_gdy: 'nie' },
      { id: 'widocznosc', tytul: 'Widoczność', tresc: 'Czy pracownik ma widzieć w systemie swoją prowizję, czy tylko manager i właściciel?', rodzaj: 'wybor', opcje: ['Pracownik widzi swoją prowizję', 'Tylko manager i właściciel'], szczegoly_etykieta: 'Uwagi', szczegoly_gdy: 'nigdy' },
      { id: 'u1', tytul: 'Do potwierdzenia: kto i kiedy', tresc: 'Prowizję dostaje osoba, która wykonała zabieg, w dniu zdjęcia wizyty z pakietu.', rodzaj: 'potwierdzenie', szczegoly_etykieta: 'Jeśli inaczej: jak ma być?' },
      { id: 'u2', tytul: 'Do potwierdzenia: od jakiej kwoty', tresc: 'Liczymy od ceny faktycznie zapłaconej (z promocjami), pakiet dzielony równo na zabiegi.', rodzaj: 'potwierdzenie', szczegoly_etykieta: 'Jeśli inaczej: jak ma być?' },
      { id: 'u3', tytul: 'Do potwierdzenia: pakiet wygasły', tresc: 'Za zabiegi z pakietu, który wygasł, prowizji nie ma.', rodzaj: 'potwierdzenie', szczegoly_etykieta: 'Jeśli inaczej: jak ma być?' },
      { id: 'u4', tytul: 'Do potwierdzenia: starsze pakiety', tresc: 'Pakiety sprzedane wcześniej rozliczamy tak samo, od wykonania.', rodzaj: 'potwierdzenie', szczegoly_etykieta: 'Jeśli inaczej: jak ma być?' },
    ],
  },
  // Druga runda (18.12.2026): po odpowiedziach Ambasady zostały dwie decyzje blokujące budowę trybu „za wykonanie” i jedno pytanie
  // pomocnicze. Bez liczb — stawki i progi salon wpisze później w kreatorze. Ton półoficjalny, tekst właściciela.
  prowizje_runda2: {
    tytul: 'Prowizje, druga runda: trzy pytania i jesteśmy w domu',
    wstep: 'Aniu, dzięki za odpowiedzi i zdrowia przede wszystkim. Progi i stawki zostawiamy na później, tak jak napisałaś, więc tu nie ma ani jednej liczby. Zostały mi trzy rzeczy, bez których nie ruszę z budową. Każda to raczej „jak Wam wygodniej” niż „jak ma być”, więc pisz śmiało po swojemu.',
    pytania: [
      { id: 'odhaczanie', tytul: 'Odhaczanie zabiegów z pakietu', tresc: 'Żeby zabieg z opłaconego pakietu policzył się do prowizji, ktoś musi go odhaczyć w systemie. Co będzie dla Was najwygodniejsze na co dzień?', rodzaj: 'wybor', opcje: ['Przycisk w karcie klientki „zdejmij zabieg z pakietu”', 'Wizyta w Terminarzu oznaczona jako wykonana', 'Jedno i drugie, zależnie od sytuacji'], szczegoly_etykieta: 'Kto by to klikał i kiedy: od razu po zabiegu czy na koniec dnia?', szczegoly_gdy: 'zawsze' },
      { id: 'konto', tytul: 'Konto dla Karoliny', tresc: 'Dziś Ambasada ma w Estelio jedno konto, Twoje. Jeśli stawki i progi ma widzieć tylko Karolina, założę jej osobne konto z własnym PIN-em. Ty widziałabyś wtedy gotowe wyliczenia prowizji, bez ustawień.', rodzaj: 'tak_nie', szczegoly_etykieta: 'Jeśli tak: czy Ty masz widzieć prowizje każdej osoby, czy tylko sumy miesięczne? Jeśli nie: czy na razie wszystko ma być na Twoim koncie?', szczegoly_gdy: 'zawsze' },
      { id: 'zestawienie', tytul: 'Rozliczenie miesięczne dla Karoliny', tresc: 'Zaczęłaś o tym pisać w poprzedniej liście i tekst się urwał. Jak ma wyglądać miesięczne zestawienie, które przygotowujesz dla Karoliny? Lista zabiegów na osobę, sumy, prowizja, plik do Excela, coś jeszcze? Jeśli nie masz tego w głowie, napisz „pokaż propozycję” i przygotuję ekran do obejrzenia.', rodzaj: 'tekst', szczegoly_etykieta: 'Twoja odpowiedź' },
    ],
  },
};

module.exports = (db, opts = {}) => {
  const router = express.Router();
  const powiadomienia = opts.powiadomienia || require('./powiadomienia-admina');
  const log = opts.log || console;
  const zapiszLog = makeZapiszLog(db);
  const q = (sql, params = []) => new Promise((resolve, reject) => db.query(sql, params, (e, r) => (e ? reject(e) : resolve(r))));

  db.query(`CREATE TABLE IF NOT EXISTS Ustalenia (
      id INT AUTO_INCREMENT PRIMARY KEY,
      tenant_id VARCHAR(100) NOT NULL,
      nazwa_salonu VARCHAR(255) NULL,
      tytul VARCHAR(200) NOT NULL,
      wstep TEXT NULL,
      pytania LONGTEXT NOT NULL,
      odpowiedzi LONGTEXT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'wyslane',
      utworzyl VARCHAR(100) NULL,
      data_utworzenia DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      szkic_kto VARCHAR(100) NULL,
      data_szkicu DATETIME NULL,
      odpowiedzial VARCHAR(100) NULL,
      odpowiedzial_rola VARCHAR(50) NULL,
      data_odpowiedzi DATETIME NULL,
      data_zamkniecia DATETIME NULL,
      INDEX idx_ustalenia_tenant (tenant_id, status)
    ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`, (e) => { if (e) log.error('[ustalenia] CREATE Ustalenia:', e.message); });

  const KOL = `id, tenant_id, nazwa_salonu, tytul, wstep, pytania, odpowiedzi, status, utworzyl, data_utworzenia, szkic_kto, data_szkicu,
      odpowiedzial, odpowiedzial_rola, data_odpowiedzi, data_zamkniecia`;

  function parsuj(r) {
    let pytania = []; let odpowiedzi = {};
    try { pytania = JSON.parse(r.pytania || '[]'); } catch (e) { pytania = []; }
    try { odpowiedzi = r.odpowiedzi ? JSON.parse(r.odpowiedzi) : {}; } catch (e) { odpowiedzi = {}; }
    if (!Array.isArray(pytania)) pytania = [];
    if (!odpowiedzi || typeof odpowiedzi !== 'object') odpowiedzi = {};
    return { ...r, pytania, odpowiedzi, brakujace: brakujace(pytania, odpowiedzi) };
  }

  // Mail do właściciela z dowodem nadania w Maile_admin_log (tabela z routes/tickety.js). Nigdy nie rzuca.
  async function wyslijPowiadomienie(dane, kto) {
    let temat = s(dane.tytul, 255);
    try {
      try { temat = s(powiadomienia.tresc('ustalenia', dane).temat, 255) || temat; } catch (e) { /* temat pomocniczy */ }
      const info = (await powiadomienia.wyslij('ustalenia', dane)) || {};
      const adresat = s(Array.isArray(info.accepted) && info.accepted.length ? info.accepted.join(', ')
        : (info.envelope && Array.isArray(info.envelope.to) ? info.envelope.to.join(', ') : ''), 255) || null;
      db.query(`INSERT INTO Maile_admin_log (rodzaj, ticket_id, tenant_id, adresat, temat, status, smtp_id, smtp_odpowiedz, kto) VALUES ('ustalenia', ?, ?, ?, ?, 'wyslany', ?, ?, ?)`,
        [dane.id || null, dane.tenant_id || null, adresat, temat, s(info.messageId, 255) || null, s(info.response, 500) || null, s(kto, 100) || null],
        (e) => { if (e) log.error('[ustalenia] dziennik powiadomień:', e.message); });
      return { ok: true };
    } catch (e) {
      const blad = s(e && e.message, 500) || 'nieznany błąd';
      log.error(`[ustalenia] powiadomienie admina (#${dane.id}):`, blad);
      db.query(`INSERT INTO Maile_admin_log (rodzaj, ticket_id, tenant_id, temat, status, blad, kto) VALUES ('ustalenia', ?, ?, ?, 'blad', ?, ?)`,
        [dane.id || null, dane.tenant_id || null, temat, blad, s(kto, 100) || null],
        (e2) => { if (e2) log.error('[ustalenia] dziennik powiadomień:', e2.message); });
      if (dane.tenant_id) zapiszLog(dane.tenant_id, 'BŁĄD MAILA DO ESTELIO', 'System', `ustalenia #${dane.id} — ${blad}`);
      return { ok: false, blad };
    }
  }

  // ── admin: ten sam token co reszta panelu (tabela admin_sessions z routes/admin.js) ──
  function wymagajAdmina(req, res, next) {
    const token = req.headers['x-admin-token'] || (req.query && req.query.admin_token);
    if (!token) return res.status(403).json({ status: 'error', message: 'Brak dostępu.' });
    db.query('SELECT expires FROM admin_sessions WHERE token = ?', [token], (err, rows) => {
      if (err || !rows || !rows.length || Date.now() > Number(rows[0].expires)) {
        return res.status(403).json({ status: 'error', message: 'Sesja wygasła — zaloguj się ponownie.' });
      }
      next();
    });
  }

  // ════════════════ Salon: dyspozytor POST /api (action us_*) — sesja i tenant sprawdzone w server.js ════════════════
  router.post('/ustalenia', async (req, res) => {
    const d = req.body || {};
    const { action, tenant_id } = d;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id.' });
    const rola = s(d.rola, 50).toLowerCase();
    if (!ROLE_SALONU.includes(rola)) return res.json({ status: 'error', code: 'ROLA', message: 'Ustalenia z Estelio widzi manager albo administrator salonu.' });
    const kto = s(d.pracownik || d.user_log, 100) || 'nieznany';
    try {
      if (action === 'us_licznik') {
        const rows = await q(`SELECT COUNT(*) AS n FROM Ustalenia WHERE tenant_id = ? AND status IN ('wyslane', 'w_toku')`, [tenant_id]);
        return res.json({ status: 'success', liczba: (rows && rows[0] && Number(rows[0].n)) || 0 });
      }

      if (action === 'us_lista') {
        const rows = await q(`SELECT ${KOL} FROM Ustalenia WHERE tenant_id = ? ORDER BY (status IN ('wyslane', 'w_toku')) DESC, id DESC LIMIT 100`, [tenant_id]);
        return res.json({ status: 'success', data: (rows || []).map(parsuj) });
      }

      if (action === 'us_szkic' || action === 'us_wyslij') {
        const id = parseInt(d.id, 10);
        if (!id) return res.json({ status: 'error', message: 'Brak numeru listy pytań.' });
        const rows = await q(`SELECT ${KOL} FROM Ustalenia WHERE id = ? AND tenant_id = ?`, [id, tenant_id]);
        if (!rows || !rows.length) return res.json({ status: 'error', message: 'Nie ma takiej listy pytań w tym salonie.' });
        const u = parsuj(rows[0]);
        if (!['wyslane', 'w_toku'].includes(u.status)) return res.json({ status: 'error', code: 'ZAMKNIETE', message: 'Te odpowiedzi są już wysłane do Estelio. Zmiany prosimy dopisać w zgłoszeniu.' });
        const odp = oczyscOdpowiedzi(u.pytania, d.odpowiedzi);
        const brak = brakujace(u.pytania, odp);

        if (action === 'us_szkic') {
          await q(`UPDATE Ustalenia SET odpowiedzi = ?, status = 'w_toku', szkic_kto = ?, data_szkicu = NOW() WHERE id = ? AND tenant_id = ?`, [JSON.stringify(odp), kto, id, tenant_id]);
          return res.json({ status: 'success', brakujace: brak, uzupelnione: u.pytania.length - brak.length, razem: u.pytania.length });
        }

        if (brak.length) return res.json({ status: 'error', code: 'BRAKI', brakujace: brak, message: `Uzupełnij jeszcze ${odmianaOdp(brak.length)}, zanim wyślesz.` });
        await q(`UPDATE Ustalenia SET odpowiedzi = ?, status = 'odpowiedziane', odpowiedzial = ?, odpowiedzial_rola = ?, data_odpowiedzi = NOW() WHERE id = ? AND tenant_id = ?`,
          [JSON.stringify(odp), kto, s(d.rola, 50), id, tenant_id]);
        zapiszLog(tenant_id, 'USTALENIA — ODPOWIEDŹ DLA ESTELIO', kto, `#${id} ${u.tytul} (${u.pytania.length} pytań)`);
        // mail do właściciela — nie czekamy (błąd poczty nie psuje zapisu), wynik idzie do dziennika
        wyslijPowiadomienie({
          id, tenant_id, nazwa_salonu: u.nazwa_salonu || s(d.nazwa_salonu, 255) || null, pracownik: kto, rola: s(d.rola, 50), tytul: u.tytul,
          pozycje: u.pytania.map((p) => ({ nr: p.nr, tytul: p.tytul, odpowiedz: opiszOdpowiedz(p, odp[p.id]) })),
        }, kto);
        return res.json({ status: 'success', message: 'Dziękujemy, odpowiedzi dotarły do Estelio.' });
      }

      return res.json({ status: 'error', message: 'Nieznana akcja ustaleń: ' + action });
    } catch (e) {
      log.error('[ustalenia]', action, e.message);
      return res.json({ status: 'error', message: 'Nie udało się zapisać. Spróbuj ponownie.' });
    }
  });

  // ════════════════ Admin (admin.html → Ustalenia) ════════════════
  router.get('/admin/ustalenia/szablony', wymagajAdmina, (req, res) => res.json({ status: 'success', data: SZABLONY }));

  router.get('/admin/ustalenia', wymagajAdmina, async (req, res) => {
    try {
      const rows = await q(`SELECT ${KOL} FROM Ustalenia ORDER BY id DESC LIMIT 300`);
      return res.json({ status: 'success', data: (rows || []).map(parsuj) });
    } catch (e) { return res.json({ status: 'error', message: e.message }); }
  });

  router.post('/admin/ustalenia', wymagajAdmina, async (req, res) => {
    const d = req.body || {};
    const tenant_id = s(d.tenant_id, 100);
    const tytul = s(d.tytul, 200);
    if (!tenant_id) return res.json({ status: 'error', message: 'Wybierz salon.' });
    if (tytul.length < 3) return res.json({ status: 'error', message: 'Podaj tytuł listy (min. 3 znaki).' });
    const n = normalizujPytania(d.pytania);
    if (n.blad) return res.json({ status: 'error', message: n.blad });
    try {
      const r = await q(`INSERT INTO Ustalenia (tenant_id, nazwa_salonu, tytul, wstep, pytania, status, utworzyl) VALUES (?, ?, ?, ?, ?, 'wyslane', ?)`,
        [tenant_id, s(d.nazwa_salonu, 255) || null, tytul, s(d.wstep, 3000) || null, JSON.stringify(n.pytania), s(d.utworzyl, 100) || 'Estelio']);
      const id = r.insertId;
      zapiszLog(tenant_id, 'USTALENIA OD ESTELIO', 'Estelio', `#${id} ${tytul} (${n.pytania.length} pytań)`);
      return res.json({ status: 'success', id, liczba_pytan: n.pytania.length });
    } catch (e) { return res.json({ status: 'error', message: e.message }); }
  });

  router.post('/admin/ustalenia/status', wymagajAdmina, async (req, res) => {
    const d = req.body || {};
    const id = parseInt(d.id, 10);
    const status = STATUSY.includes(d.status) ? d.status : null;
    if (!id || !status) return res.json({ status: 'error', message: 'Podaj numer listy i nowy status.' });
    try {
      const rows = await q(`SELECT id, tenant_id, tytul FROM Ustalenia WHERE id = ?`, [id]);
      if (!rows || !rows.length) return res.json({ status: 'error', message: 'Nie ma takiej listy pytań.' });
      await q(`UPDATE Ustalenia SET status = ?, data_zamkniecia = ${status === 'zamkniete' ? 'NOW()' : 'NULL'} WHERE id = ?`, [status, id]);
      zapiszLog(rows[0].tenant_id, 'USTALENIA OD ESTELIO', 'Estelio', `#${id} ${rows[0].tytul} — status: ${status}`);
      return res.json({ status: 'success' });
    } catch (e) { return res.json({ status: 'error', message: e.message }); }
  });

  router._const = { RODZAJE, STATUSY, ROLE_SALONU, MAX_PYTAN };
  return router;
};

module.exports.normalizujPytania = normalizujPytania;
module.exports.wymaganeSzczegoly = wymaganeSzczegoly;
module.exports.brakujace = brakujace;
module.exports.oczyscOdpowiedzi = oczyscOdpowiedzi;
module.exports.opiszOdpowiedz = opiszOdpowiedz;
module.exports.SZABLONY = SZABLONY;
module.exports.ETYKIETY_POTWIERDZENIA = ETYKIETY_POTWIERDZENIA;
