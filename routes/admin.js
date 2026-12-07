// routes/admin.js
// Panel Administratora - zarządzanie salonami/tenantami

const express = require('express');
const { randomUUID } = require('crypto');
const bcrypt = require('bcrypt');
const { rateLimitLogin, recordFailedLogin, recordSuccessLogin, makePublicLimiter } = require('./sessions');
const { zalozSalon } = require('./rejestracja-zaloz');
const { KOMUNIKAT_ZAJETY, normalizujEmail, poprawnyFormatEmail, emailZajety, czyDuplikatEmail } = require('./email-unikalny');
const { cloneBoczkiToDemo } = require('../scripts/clone_to_demo_lib');
const { migracjaTenanta: migracjaTypyZabiegow, listaTenantow: listaTenantowDoMigracji } = require('../scripts/migrate_typy_lib');

const BCRYPT_ROUNDS = 10;

let wyslijLinkRejestracji, powiadomAdmina, wyslijWitamy, wyslijPotwierdzeniZgloszenia, powiadomAdminaORejestracji;
try {
  const mailer = require('./mailer');
  wyslijLinkRejestracji = mailer.wyslijLinkRejestracji;
  powiadomAdmina = mailer.powiadomAdmina;
  wyslijWitamy = mailer.wyslijWitamy;
  wyslijPotwierdzeniZgloszenia = mailer.wyslijPotwierdzeniZgloszenia;
  powiadomAdminaORejestracji = mailer.powiadomAdminaORejestracji;
} catch (e) {
  console.warn('[admin] Mailer niedostępny:', e.message);
  wyslijLinkRejestracji = async () => { throw new Error('Mailer nie skonfigurowany na serwerze.'); };
  powiadomAdmina = async () => {};
  wyslijWitamy = async () => {};
  wyslijPotwierdzeniZgloszenia = async () => {};
  powiadomAdminaORejestracji = async () => {};
}

// ─── Pomocnicze ──────────────────────────────────────────────
function slugify(text) {
  return text
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // usuń akcenty
    .replace(/ł/g, 'l').replace(/ą/g, 'a').replace(/ę/g, 'e')
    .replace(/ó/g, 'o').replace(/ś/g, 's').replace(/ź/g, 'z')
    .replace(/ż/g, 'z').replace(/ć/g, 'c').replace(/ń/g, 'n')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ─── Middleware: weryfikacja tokenu admina ────────────────────
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || 'boczki-admin-2026').replace(/^['"]|['"]$/g, '');

// ─── Sesje admina w MySQL — przeżywają restart serwera ───────
// Sliding expiry 7 dni: każde kliknięcie przedłuża sesję od nowa.
const ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 dni

module.exports = (db) => {
  const router = express.Router();

  // Utwórz tabelę sesji jeśli nie istnieje
  db.query(`
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token VARCHAR(36) PRIMARY KEY,
      expires BIGINT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `, err => { if (err) console.error('[admin_sessions] Błąd CREATE TABLE:', err.message); });

  // Migracja: kolumna zrodlo w Uslugi
  db.query(`ALTER TABLE Uslugi ADD COLUMN zrodlo VARCHAR(10) NOT NULL DEFAULT 'reczne'`, (err) => {
    if (err && err.code !== 'ER_DUP_FIELDNAME') console.error('[admin] ALTER Uslugi zrodlo:', err.message);
  });

  // Czyść stare sesje co godzinę
  setInterval(() => {
    db.query('DELETE FROM admin_sessions WHERE expires < ?', [Date.now()]);
  }, 60 * 60 * 1000).unref(); /* nie trzyma procesu przy życiu (jest/skrypty); serwer HTTP i tak go utrzymuje */

  // Middleware weryfikacji tokenu admina (async, sliding expiry)
  function requireAdmin(req, res, next) {
    const token = req.headers['x-admin-token'] || req.body?.admin_token || req.query?.admin_token;
    if (!token) return res.status(403).json({ status: 'error', message: 'Brak dostępu.' });
    db.query('SELECT expires FROM admin_sessions WHERE token = ?', [token], (err, rows) => {
      if (err || !rows || !rows.length || Date.now() > rows[0].expires) {
        return res.status(403).json({ status: 'error', message: 'Sesja wygasła — zaloguj się ponownie.' });
      }
      // Sliding expiry — przedłuż sesję przy każdym żądaniu
      const newExpires = Date.now() + ADMIN_SESSION_TTL_MS;
      db.query('UPDATE admin_sessions SET expires = ? WHERE token = ?', [newExpires, token]);
      next();
    });
  }

  // POST /api/admin/login — weryfikacja hasła admina
  router.post('/admin/login', rateLimitLogin, (req, res) => {
    const { haslo } = req.body;
    if (!haslo) return res.json({ status: 'error', message: 'Podaj hasło.' });
    if (haslo !== ADMIN_TOKEN) {
      recordFailedLogin(req);
      return res.json({ status: 'error', message: 'Błędne hasło administratora.' });
    }
    recordSuccessLogin(req);
    const sessionToken = randomUUID();
    const expires = Date.now() + ADMIN_SESSION_TTL_MS;
    db.query('INSERT INTO admin_sessions (token, expires) VALUES (?, ?)', [sessionToken, expires], (err) => {
      if (err) return res.json({ status: 'error', message: 'Błąd zapisu sesji.' });
      return res.json({ status: 'success', token: sessionToken });
    });
  });

  // POST /api/admin/clone_demo — klonowanie Boczków do tenant 'demo-estelio'
  // Bezpieczna funkcja: tylko SELECT z Boczków + INSERT do demo. Boczki nietknięte.
  // E05: kontrolowane unieważnienie sesji PIN/salonu przez właściciela (panel admina / curl z x-admin-token).
  // body: { tenant_id, login? } — bez login: wszystkie sesje salonu. Zwraca liczbę usuniętych z cache (DB czyszczona równolegle).
  router.post('/admin/sesje/uniewaznij', requireAdmin, (req, res) => {
    const { deleteSessionsFor } = require('./sessions');
    const tenant_id = String(req.body?.tenant_id || '').trim(), login = req.body?.login ? String(req.body.login).trim() : null;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    const n = deleteSessionsFor(tenant_id, login);
    console.log(`[admin] unieważniono sesje: tenant=${tenant_id} login=${login || '(wszystkie)'} n=${n}`);
    return res.json({ status: 'success', usunieto: n, tenant_id, login });
  });
  router.post('/admin/clone_demo', requireAdmin, async (req, res) => {
    // Wyłącz timeout żądania — klonowanie może potrwać kilka minut
    if (req.setTimeout) req.setTimeout(0);
    if (res.setTimeout) res.setTimeout(0);
    try {
      const force = !!req.body?.force;
      console.log(`[admin/clone_demo] start (force=${force})`);
      const result = await cloneBoczkiToDemo(db, { force });
      console.log(`[admin/clone_demo] done: ${result.status}`);
      return res.json(result);
    } catch (err) {
      console.error('[admin/clone_demo] EXCEPTION:', err.message);
      return res.json({ status: 'error', message: err.message, log: [err.stack] });
    }
  });

  // ── Migracja typów zabiegów (panel admina) ──────────────────────
  // GET /api/admin/typy-zabiegow/tenanty — lista tenantów do dropdown'a
  router.get('/admin/typy-zabiegow/tenanty', requireAdmin, async (req, res) => {
    try {
      const tenanty = await listaTenantowDoMigracji(db);
      return res.json({ status: 'ok', tenanty });
    } catch (err) {
      return res.json({ status: 'error', message: err.message });
    }
  });

  // POST /api/admin/typy-zabiegow/migracja — uruchomienie migracji per tenant
  // body: { tenant_id (lub 'all'), apply: bool }
  router.post('/admin/typy-zabiegow/migracja', requireAdmin, async (req, res) => {
    if (req.setTimeout) req.setTimeout(0);
    if (res.setTimeout) res.setTimeout(0);
    try {
      const tenant = String(req.body?.tenant_id || '').trim();
      const apply  = !!req.body?.apply;
      if (!tenant) return res.json({ status: 'error', message: 'Wybierz tenant_id lub "all".' });

      const lista = (tenant === 'all') ? await listaTenantowDoMigracji(db) : [tenant];
      const raporty = [];
      for (const tid of lista) {
        try {
          const r = await migracjaTypyZabiegow(db, tid, { apply });
          raporty.push(r);
        } catch (e) {
          raporty.push({ tenant_id: tid, error: e.message });
        }
      }
      return res.json({ status: 'ok', apply, raporty });
    } catch (err) {
      console.error('[admin/typy-zabiegow/migracja] EXCEPTION:', err.message);
      return res.json({ status: 'error', message: err.message });
    }
  });

  // GET /api/admin/salony — lista wszystkich salonów
  router.get('/admin/salony', requireAdmin, (req, res) => {
    db.query(
      `SELECT id, login, rola, id_bazy, status, data_waznosci, nazwa_salonu, miasto, telefon, email, data_utworzenia,
              nazwa_firmy, ulica, data_grace_until, stripe_customer_id, stripe_subscription_id
       FROM Licencje ORDER BY data_utworzenia DESC`,
      (err, rows) => {
        if (err) return res.json({ status: 'error', message: err.message });
        return res.json(rows || []);
      }
    );
  });

  // GET /api/admin/pulpit — zagregowane statystyki dla pulpitu (czysty odczyt z bazy)
  router.get('/admin/pulpit', requireAdmin, (req, res) => {
    const cenaBazowaZl = (parseInt(process.env.STRIPE_CENA_GROSZE) || 7900) / 100;
    const sql = `
      SELECT
        (SELECT COUNT(*) FROM Licencje WHERE LOWER(status)='aktywny' AND (data_waznosci IS NULL OR data_waznosci >= CURDATE())) AS aktywne,
        (SELECT COUNT(*) FROM Licencje WHERE LOWER(status)<>'aktywny') AS zablokowane,
        (SELECT COUNT(*) FROM Licencje WHERE stripe_subscription_id IS NOT NULL AND stripe_subscription_id<>'') AS z_subskrypcja,
        (SELECT COUNT(*) FROM Licencje WHERE data_utworzenia >= DATE_FORMAT(CURDATE(),'%Y-%m-01')) AS nowi_miesiac,
        (SELECT COUNT(*) FROM Licencje WHERE data_waznosci IS NOT NULL AND data_waznosci >= CURDATE() AND data_waznosci <= DATE_ADD(CURDATE(), INTERVAL 7 DAY) AND LOWER(status)='aktywny') AS wygasa_7dni,
        (SELECT COUNT(*) FROM Licencje WHERE data_waznosci IS NOT NULL AND data_waznosci < CURDATE()) AS wygasle,
        (SELECT COUNT(*) FROM Zamowienia WHERE status='nowe') AS zgloszenia_nowe,
        (SELECT COUNT(*) FROM Licencje) AS wszystkie
    `;
    db.query(sql, (err, rows) => {
      if (err) return res.json({ status: 'error', message: err.message });
      const s = rows[0] || {};
      const num = (v) => Number(v) || 0;
      const mrr = num(s.z_subskrypcja) * cenaBazowaZl;
      db.query(
        `SELECT kod, typ, wartosc, ilosc_uzyc, max_uzyc, aktywny FROM Kody_rabatowe ORDER BY ilosc_uzyc DESC, created_at DESC`,
        (e2, vouchery) => {
          return res.json({
            status: 'success',
            cena_bazowa_zl: cenaBazowaZl,
            statystyki: {
              aktywne: num(s.aktywne),
              zablokowane: num(s.zablokowane),
              z_subskrypcja: num(s.z_subskrypcja),
              nowi_miesiac: num(s.nowi_miesiac),
              wygasa_7dni: num(s.wygasa_7dni),
              wygasle: num(s.wygasle),
              zgloszenia_nowe: num(s.zgloszenia_nowe),
              wszystkie: num(s.wszystkie),
              mrr_szac: mrr
            },
            vouchery: e2 ? [] : (vouchery || [])
          });
        }
      );
    });
  });

  // GET /api/admin/aktywnosc — statystyki aktywnosci kazdego salonu (GROUP BY per tenant)
  // Dopasowanie tenant_id -> id_bazy robione w JS, wiec brak problemu z kolacja kolumn.
  router.get('/admin/aktywnosc', requireAdmin, (req, res) => {
    const queries = {
      klienci: `SELECT tenant_id AS t, COUNT(*) AS n FROM Klienci WHERE data_usuniecia IS NULL GROUP BY tenant_id`,
      pracownicy: `SELECT tenant_id AS t, COUNT(*) AS n FROM Pracownicy GROUP BY tenant_id`,
      sprzedaz: `SELECT tenant_id AS t, COUNT(*) AS n, SUM(data_sprzedazy >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)) AS n30, MAX(data_sprzedazy) AS mx FROM Sprzedaz GROUP BY tenant_id`,
      logi: `SELECT tenant_id AS t, MAX(data_zdarzenia) AS mx FROM Logi GROUP BY tenant_id`
    };

    const wynik = {};
    const ensure = (t) => {
      if (!t) return null;
      if (!wynik[t]) wynik[t] = { klienci: 0, pracownicy: 0, sprzedaze: 0, sprzedaze_30d: 0, ostatnia_sprzedaz: null, ostatnia_aktywnosc: null };
      return wynik[t];
    };

    db.query(queries.klienci, (e1, rKli) => {
      if (e1) return res.json({ status: 'error', message: e1.message });
      (rKli || []).forEach(r => { const o = ensure(r.t); if (o) o.klienci = Number(r.n) || 0; });
      db.query(queries.pracownicy, (e2, rPrac) => {
        if (e2) return res.json({ status: 'error', message: e2.message });
        (rPrac || []).forEach(r => { const o = ensure(r.t); if (o) o.pracownicy = Number(r.n) || 0; });
        db.query(queries.sprzedaz, (e3, rSprz) => {
          if (e3) return res.json({ status: 'error', message: e3.message });
          (rSprz || []).forEach(r => { const o = ensure(r.t); if (o) { o.sprzedaze = Number(r.n) || 0; o.sprzedaze_30d = Number(r.n30) || 0; o.ostatnia_sprzedaz = r.mx; } });
          db.query(queries.logi, (e4, rLogi) => {
            if (e4) return res.json({ status: 'error', message: e4.message });
            (rLogi || []).forEach(r => { const o = ensure(r.t); if (o) o.ostatnia_aktywnosc = r.mx; });
            return res.json({ status: 'success', aktywnosc: wynik });
          });
        });
      });
    });
  });

  // GET /api/admin/export_tenant?tenant_id=X&typ=Y — eksport danych jednego salonu do CSV
  // typ: klienci | sprzedaz | zabiegi | magazyn | inne. Nazwy tabel z bialej listy, tenant_id parametryzowany.
  const EXPORT_TABELE = {
    klienci:  ['Klienci'],
    sprzedaz: ['Sprzedaz', 'Zadatki'],
    zabiegi:  ['Uslugi', 'Typy_Zabiegow'],
    magazyn:  ['Magazyn'],
    inne:     ['Pracownicy', 'Platnosci', 'Koszty', 'Koszty_Szczegoly', 'Memo', 'Wyniki_konsultacja', 'Rejestr_RODO', 'Rejestr_Oświadczeń']
  };

  router.get('/admin/export_tenant', requireAdmin, (req, res) => {
    const tenantId = String(req.query.tenant_id || '').trim();
    const typ = String(req.query.typ || '').trim();
    if (!tenantId) return res.json({ status: 'error', message: 'Brak tenant_id.' });
    const tabele = EXPORT_TABELE[typ];
    if (!tabele) return res.json({ status: 'error', message: 'Nieznany typ eksportu.' });

    const csvEsc = (v) => {
      const str = (v === null || v === undefined) ? '' : (v instanceof Date ? v.toISOString() : String(v));
      return /[",\n;\r]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
    };
    const tableToCsv = (fields, rows) => {
      const cols = fields.map(f => f.name).filter(n => n !== 'tenant_id');
      const lines = [cols.map(csvEsc).join(';')];
      for (const r of rows) lines.push(cols.map(c => csvEsc(r[c])).join(';'));
      return lines.join('\r\n');
    };

    const wieleTabel = tabele.length > 1;
    const sekcje = [];
    let i = 0;
    const dalej = () => {
      if (i >= tabele.length) {
        const csv = '﻿' + sekcje.join('\r\n\r\n');
        const safeTenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, '');
        const data = new Date().toISOString().slice(0, 10);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeTenant}_${typ}_${data}.csv"`);
        return res.send(csv);
      }
      const nazwa = tabele[i++];
      db.query('SELECT * FROM `' + nazwa + '` WHERE tenant_id = ?', [tenantId], (err, rows, fields) => {
        if (err) return res.json({ status: 'error', message: `Błąd tabeli ${nazwa}: ${err.message}` });
        const blok = tableToCsv(fields, rows || []);
        sekcje.push(wieleTabel ? `### ${nazwa} (${(rows || []).length})\r\n${blok}` : blok);
        dalej();
      });
    };
    dalej();
  });

  // POST /api/admin/create_tenant — tworzenie nowego salonu
  router.post('/admin/create_tenant', requireAdmin, async (req, res) => {
    const d = req.body;
    const { nazwa_salonu, miasto, telefon, email, login, haslo, data_waznosci, pracownicy, uslugi } = d;

    if (!nazwa_salonu || !login || !haslo) {
      return res.json({ status: 'error', message: 'Podaj nazwę salonu, login i hasło.' });
    }
    // 2026-11-17 (jeden e-mail = jedna licencja): brak adresu = NULL (nigdy ''), zajęty adres = odmowa przed zapisem
    const emailNorm = normalizujEmail(email);
    if (emailNorm && !poprawnyFormatEmail(emailNorm)) return res.json({ status: 'error', message: 'Podaj poprawny adres e-mail.' });
    try {
      if (await emailZajety(db, emailNorm)) return res.json({ status: 'error', code: 'EMAIL_ZAJETY', message: KOMUNIKAT_ZAJETY });
    } catch (e) {
      return res.json({ status: 'error', message: 'Błąd kontroli e-maila: ' + e.message });
    }

    // Generuj unikalny tenant_id
    const slug = slugify(nazwa_salonu);
    const suffix = Date.now().toString().slice(-4);
    const tenant_id = `${slug}-${suffix}`;
    const licId = randomUUID();
    const hasloHash = await bcrypt.hash(haslo.trim(), BCRYPT_ROUNDS);

    // 1. Utwórz licencję
    db.query(
      `INSERT INTO Licencje (id, login, haslo, rola, id_bazy, status, data_waznosci, nazwa_salonu, miasto, telefon, email, data_utworzenia)
       VALUES (?, ?, ?, 'salon', ?, 'aktywny', ?, ?, ?, ?, ?, NOW())`,
      [licId, login.trim(), hasloHash, tenant_id, data_waznosci || null, nazwa_salonu, miasto || '', telefon || '', emailNorm],
      (err) => {
        if (err) {
          if (err.code === 'ER_DUP_ENTRY') return res.json({ status: 'error', code: czyDuplikatEmail(err) ? 'EMAIL_ZAJETY' : undefined, message: czyDuplikatEmail(err) ? KOMUNIKAT_ZAJETY : 'Login już istnieje!' });
          return res.json({ status: 'error', message: 'Błąd tworzenia licencji: ' + err.message });
        }

        // 2. Dodaj pracowników i PIN-y do Użytkownicy
        const pracList = Array.isArray(pracownicy) ? pracownicy : [];
        const pObietnice = pracList
          .filter(p => p.imie && p.imie.trim())
          .map(p => new Promise((resolve) => {
            const pid = randomUUID();
            db.query(
              `INSERT INTO Użytkownicy (id, tenant_id, imie_login, haslo_pin, rola) VALUES (?, ?, ?, ?, ?)`,
              [pid, tenant_id, p.imie.trim(), p.pin || '0000', p.rola || 'pracownik'],
              () => {
                // Też do Pracownicy (dla sprzedaży)
                const prid = randomUUID();
                db.query(
                  `INSERT INTO Pracownicy (id, tenant_id, imie) VALUES (?, ?, ?)`,
                  [prid, tenant_id, p.imie.trim()],
                  () => resolve()
                );
              }
            );
          }));

        // 3. Dodaj usługi
        const uslugiList = Array.isArray(uslugi) ? uslugi : [];
        const uObietnice = uslugiList
          .filter(u => u.kategoria && u.wariant)
          .map(u => new Promise((resolve) => {
            const uid = randomUUID();
            db.query(
              `INSERT INTO Uslugi (id, tenant_id, kategoria, wariant, cena, zrodlo) VALUES (?, ?, ?, ?, ?, ?)`,
              [uid, tenant_id, u.kategoria.trim(), u.wariant.trim(), parseFloat(u.cena) || 0, u.zrodlo || 'reczne'],
              () => resolve()
            );
          }));

        Promise.all([...pObietnice, ...uObietnice]).then(() => {
          return res.json({
            status: 'success',
            message: `Salon "${nazwa_salonu}" został utworzony!`,
            tenant_id
          });
        });
      }
    );
  });

  // POST /api/admin/update_tenant — edycja salonu
  router.post('/admin/update_tenant', requireAdmin, async (req, res) => {
    const d = req.body;
    if (!d.id_bazy) return res.json({ status: 'error', message: 'Brak tenant_id' });

    // 2026-11-17 (jeden e-mail = jedna licencja): adres innego salonu = odmowa; własny adres salonu przechodzi
    // (to jest też ścieżka awaryjna admina do ZWOLNIENIA adresu zajętego przez stary salon). Brak adresu = NULL.
    const emailNorm = normalizujEmail(d.email);
    if (emailNorm && !poprawnyFormatEmail(emailNorm)) return res.json({ status: 'error', message: 'Podaj poprawny adres e-mail.' });
    try {
      if (await emailZajety(db, emailNorm, d.id_bazy)) return res.json({ status: 'error', code: 'EMAIL_ZAJETY', message: KOMUNIKAT_ZAJETY });
    } catch (e) {
      return res.json({ status: 'error', message: 'Błąd kontroli e-maila: ' + e.message });
    }

    db.query(
      `UPDATE Licencje SET nazwa_salonu=?, miasto=?, telefon=?, email=?, data_waznosci=?, status=?
       WHERE id_bazy=? LIMIT 1`,
      [d.nazwa_salonu, d.miasto || '', d.telefon || '', emailNorm, d.data_waznosci || null, d.status || 'aktywny', d.id_bazy],
      (err) => {
        if (err) return res.json({ status: 'error', code: czyDuplikatEmail(err) ? 'EMAIL_ZAJETY' : undefined, message: czyDuplikatEmail(err) ? KOMUNIKAT_ZAJETY : err.message });
        return res.json({ status: 'success', message: 'Zaktualizowano dane salonu.' });
      }
    );
  });

  // POST /api/admin/toggle_tenant — blokowanie/odblokowywanie
  router.post('/admin/toggle_tenant', requireAdmin, (req, res) => {
    const { id_bazy, status } = req.body;
    if (!id_bazy) return res.json({ status: 'error', message: 'Brak tenant_id' });

    db.query(
      `UPDATE Licencje SET status=? WHERE id_bazy=? LIMIT 1`,
      [status, id_bazy],
      (err) => {
        if (err) return res.json({ status: 'error', message: err.message });
        return res.json({ status: 'success' });
      }
    );
  });

  // POST /api/admin/reset_haslo — nadaj nowe hasło dostępu (gdy klient nie może się zalogować)
  // Generuje czytelne hasło tymczasowe, hashuje bcryptem, zwraca jednorazowo do podyktowania.
  // NIE zmienia statusu salonu (zablokowany zostaje zablokowany).
  router.post('/admin/reset_haslo', requireAdmin, async (req, res) => {
    const { id_bazy } = req.body;
    if (!id_bazy) return res.json({ status: 'error', message: 'Brak tenant_id' });

    // Hasło bez mylących znaków (0/O/1/l/I), format slowo-cyfry: np. "kawa-7392"
    const slowa = ['kawa', 'sloma', 'mleko', 'czas', 'kotek', 'ptak', 'rzeka', 'gora', 'pole', 'most', 'sok', 'lato'];
    const slowo = slowa[Math.floor(Math.random() * slowa.length)];
    const cyfry = String(Math.floor(1000 + Math.random() * 9000));
    const noweHaslo = `${slowo}-${cyfry}`;
    const hash = await bcrypt.hash(noweHaslo, BCRYPT_ROUNDS);

    db.query(
      `UPDATE Licencje SET haslo=? WHERE id_bazy=? LIMIT 1`,
      [hash, id_bazy],
      (err, result) => {
        if (err) return res.json({ status: 'error', message: err.message });
        if (!result || !result.affectedRows) return res.json({ status: 'error', message: 'Nie znaleziono salonu.' });
        return res.json({ status: 'success', haslo: noweHaslo, message: 'Nadano nowe hasło dostępu.' });
      }
    );
  });

  // ─── TOKENY REJESTRACJI ───────────────────────────────────────

  // POST /api/admin/generate_token — wygeneruj link rejestracyjny (opcjonalnie wyślij email)
  router.post('/admin/generate_token', requireAdmin, (req, res) => {
    const { notatka, dni_waznosci, email_klienta, imie_klienta, nazwa_salonu } = req.body;
    const token = randomUUID();
    const dni = parseInt(dni_waznosci) || 7;
    const wygasa = new Date(Date.now() + dni * 24 * 60 * 60 * 1000);

    db.query(
      `INSERT INTO Tokeny_rejestracji (token, status, data_wygasniecia, notatka) VALUES (?, 'nowy', ?, ?)`,
      [token, wygasa, notatka || null],
      async (err) => {
        if (err) return res.json({ status: 'error', message: err.message });

        // Jeśli podano email — wyślij automatycznie
        if (email_klienta) {
          try {
            await wyslijLinkRejestracji({ email: email_klienta, imie: imie_klienta, token, nazwa_salonu, dniWaznosci: dni });
            return res.json({ status: 'success', token, wyslano_email: true });
          } catch (mailErr) {
            console.error('[mailer] Błąd wysyłki:', mailErr.message);
            return res.json({ status: 'success', token, wyslano_email: false, mail_error: mailErr.message });
          }
        }

        return res.json({ status: 'success', token, wyslano_email: false });
      }
    );
  });

  // POST /api/admin/wyslij_link — wyślij link do istniejącego tokenu lub zamówienia
  router.post('/admin/wyslij_link', requireAdmin, async (req, res) => {
    const { token, email, imie, nazwa_salonu, zamowienie_id } = req.body;
    if (!token || !email) return res.json({ status: 'error', message: 'Brak tokenu lub emaila.' });

    try {
      // 2026-10-10: ważność w treści maila = REALNA ważność tokenu (webhook daje 30+ dni, a mail
      // bez tego parametru mówił „7 dni" — klient mógł uznać link za martwy). Gdy nie da się
      // odczytać, mail idzie bez liczby dni (domyślne 7 w mailerze) — wysyłka nigdy nie jest blokowana.
      let dniWaznosci;
      try {
        const rows = await new Promise((resolve, reject) =>
          db.query(`SELECT data_wygasniecia FROM Tokeny_rejestracji WHERE token=? LIMIT 1`, [token], (e, r) => (e ? reject(e) : resolve(r))));
        const wygasa = rows && rows[0] && rows[0].data_wygasniecia ? new Date(rows[0].data_wygasniecia) : null;
        if (wygasa && !isNaN(wygasa)) dniWaznosci = Math.max(1, Math.ceil((wygasa - Date.now()) / (24 * 60 * 60 * 1000)));
      } catch (e) {
        console.warn('[admin] wyslij_link: nie odczytano ważności tokenu —', e.message);
      }
      await wyslijLinkRejestracji({ email, imie, token, nazwa_salonu, dniWaznosci });

      // Jeśli to zgłoszenie — aktualizuj status
      if (zamowienie_id) {
        db.query(
          `UPDATE Zamowienia SET status='wyslano_link', token_wyslany=? WHERE id=?`,
          [token, zamowienie_id]
        );
      }

      return res.json({ status: 'success', message: 'Link wysłany!' });
    } catch (err) {
      return res.json({ status: 'error', message: 'Błąd wysyłki maila: ' + err.message });
    }
  });

  // GET /api/admin/tokeny — lista tokenów
  router.get('/admin/tokeny', requireAdmin, (req, res) => {
    // Najpierw wygaś przestarzałe tokeny
    db.query(
      `UPDATE Tokeny_rejestracji SET status='wygasly' WHERE status='nowy' AND data_wygasniecia < NOW()`,
      () => {
        db.query(
          `SELECT token, status, data_wygasniecia, data_utworzenia, data_wykorzystania, notatka, tenant_id_utworzony
           FROM Tokeny_rejestracji ORDER BY data_utworzenia DESC LIMIT 50`,
          (err, rows) => {
            if (err) return res.json({ status: 'error', message: err.message });
            return res.json(rows || []);
          }
        );
      }
    );
  });

  // POST /api/admin/delete_token — usuń token
  router.post('/admin/delete_token', requireAdmin, (req, res) => {
    const { token } = req.body;
    db.query(`DELETE FROM Tokeny_rejestracji WHERE token = ? LIMIT 1`, [token], (err) => {
      if (err) return res.json({ status: 'error', message: err.message });
      return res.json({ status: 'success' });
    });
  });

  // ─── ZAMÓWIENIA (formularz publiczny) ────────────────────────

  // POST /api/zamowienie — nowe zgłoszenie od klienta
  const limiterZamowienie = makePublicLimiter({ max: 5, message: 'Za dużo zgłoszeń z tego adresu.' });
  router.post('/zamowienie', limiterZamowienie, async (req, res) => {
    const { imie, nazwa_salonu, email, telefon, miasto, wiadomosc } = req.body;
    if (!imie || !nazwa_salonu || !email) {
      return res.json({ status: 'error', message: 'Podaj imię, nazwę salonu i email.' });
    }
    if (!/^\S+@\S+\.\S+$/.test(String(email).trim())) {
      return res.json({ status: 'error', message: 'Podaj poprawny adres email.' });
    }
    // 2026-11-17 (jeden e-mail = jedna licencja): ta sama kontrola co przy zakupie przez Stripe
    const emailNorm = normalizujEmail(email);
    try {
      if (await emailZajety(db, emailNorm)) return res.json({ status: 'error', code: 'EMAIL_ZAJETY', message: KOMUNIKAT_ZAJETY });
    } catch (e) {
      console.error('[admin] /zamowienie: kontrola e-maila:', e.message);
      return res.json({ status: 'error', message: 'Chwilowy problem z bazą danych. Spróbuj ponownie za chwilę.' });
    }

    const id = randomUUID();
    db.query(
      `INSERT INTO Zamowienia (id, imie, nazwa_salonu, email, telefon, miasto, wiadomosc) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, imie.trim(), nazwa_salonu.trim(), emailNorm, telefon || null, miasto || null, wiadomosc || null],
      async (err) => {
        if (err) return res.json({ status: 'error', message: 'Błąd zapisu: ' + err.message });

        // Powiadom admina emailem
        try {
          await powiadomAdmina({ imie, nazwa_salonu, email, telefon, miasto, wiadomosc });
        } catch (mailErr) {
          console.error('[mailer] Powiadomienie admina nie wysłane:', mailErr.message);
        }

        // Potwierdź klientowi przyjęcie zgłoszenia
        try {
          await wyslijPotwierdzeniZgloszenia({ email, imie, nazwa_salonu });
        } catch (mailErr) {
          console.error('[mailer] Potwierdzenie zgłoszenia nie wysłane:', mailErr.message);
        }

        return res.json({ status: 'success', message: 'Zgłoszenie zostało przyjęte!' });
      }
    );
  });

  // GET /api/admin/zamowienia — lista zgłoszeń
  router.get('/admin/zamowienia', requireAdmin, (req, res) => {
    db.query(
      `SELECT * FROM Zamowienia ORDER BY data_zgloszenia DESC`,
      (err, rows) => {
        if (err) return res.json({ status: 'error', message: err.message });
        return res.json(rows || []);
      }
    );
  });

  // POST /api/admin/zamowienie_status — zmień status
  router.post('/admin/zamowienie_status', requireAdmin, (req, res) => {
    const { id, status } = req.body;
    db.query(`UPDATE Zamowienia SET status=? WHERE id=?`, [status, id], (err) => {
      if (err) return res.json({ status: 'error', message: err.message });
      return res.json({ status: 'success' });
    });
  });

  // ─── REJESTRACJA PRZEZ TOKEN (publiczne, bez requireAdmin) ───

  // GET /api/rejestracja/weryfikuj?token=... — sprawdź ważność tokenu
  // Zwraca też dane z zakupu (Zamowienia) do prefillu formularza rejestracji.
  // POST /api/admin/zamowienie_email — poprawa adresu e-mail zamówienia (2026-10-09, etap 1 audytu).
  // Literówka w mailu przy zakupie = klient nie dostaje linku, faktur ani odnowień (invoice.paid
  // dopasowuje licencję po e-mailu). Dotąd nie było jak tego poprawić. Aktualizujemy:
  // Zamowienia.email, klienta w Stripe (żeby odnowienia szły na dobry adres) i — jeśli salon już
  // powstał z tego zamówienia — Licencje.email. Potem admin klika „Wyślij ponownie ten sam link".
  router.post('/admin/zamowienie_email', requireAdmin, async (req, res) => {
    const id = String(req.body.id || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!id) return res.json({ status: 'error', message: 'Brak id zamówienia.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.json({ status: 'error', message: 'Podaj poprawny adres e-mail.' });
    const q = (sql, p) => new Promise((resolve, reject) => db.query(sql, p, (e, r) => (e ? reject(e) : resolve(r))));
    try {
      const rows = await q(`SELECT z.email, z.stripe_customer_id, z.token_wyslany,
                                   (SELECT t.tenant_id_utworzony FROM Tokeny_rejestracji t WHERE t.token = z.token_wyslany LIMIT 1) AS tenant_id
                              FROM Zamowienia z WHERE z.id = ? LIMIT 1`, [id]);
      const z = rows && rows[0];
      if (!z) return res.json({ status: 'error', message: 'Nie znaleziono zamówienia.' });
      const stary = String(z.email || '').trim().toLowerCase();
      // 2026-11-17 (jeden e-mail = jedna licencja): adres innego salonu = odmowa; salon z TEGO zamówienia jest wykluczony,
      // żeby poprawka na ten sam adres przechodziła. Odmowa zanim cokolwiek pójdzie do Stripe.
      if (await emailZajety(db, email, z.tenant_id || null)) return res.json({ status: 'error', code: 'EMAIL_ZAJETY', message: KOMUNIKAT_ZAJETY });
      await q(`UPDATE Zamowienia SET email = ? WHERE id = ?`, [email, id]);
      const zmiany = ['zamówienie'];
      if (z.tenant_id) {
        const r = await q(`UPDATE Licencje SET email = ? WHERE id_bazy = ? LIMIT 1`, [email, z.tenant_id]);
        if (r && r.affectedRows) zmiany.push('licencja');
      }
      if (z.stripe_customer_id && process.env.STRIPE_SECRET_KEY) {
        try {
          const stripe = require('stripe')(String(process.env.STRIPE_SECRET_KEY).replace(/^['"]|['"]$/g, ''));
          await stripe.customers.update(z.stripe_customer_id, { email });
          zmiany.push('Stripe');
        } catch (e) {
          console.error('[admin] zamowienie_email: Stripe update:', e.message);
          zmiany.push('Stripe: NIE (popraw ręcznie w dashboardzie)');
        }
      }
      console.log(`[admin] zamowienie_email ${id}: ${stary} → ${email} (${zmiany.join(', ')})`);
      return res.json({ status: 'success', message: `Adres zmieniony (${zmiany.join(', ')}). Teraz wyślij ponownie ten sam link.`, zmiany });
    } catch (e) {
      return res.json({ status: 'error', message: 'Błąd zapisu: ' + e.message });
    }
  });

  router.get('/rejestracja/weryfikuj', (req, res) => {
    const { token } = req.query;
    if (!token) return res.json({ status: 'error', message: 'Brak tokenu.' });

    db.query(
      `SELECT t.token, t.status, t.data_wygasniecia, t.tenant_id_utworzony,
              (SELECT l.nazwa_salonu FROM Licencje l WHERE l.id_bazy = t.tenant_id_utworzony LIMIT 1) AS salon_nazwa,
              z.imie AS z_imie, z.nazwa_salonu AS z_nazwa, z.email AS z_email,
              z.telefon AS z_telefon, z.ulica AS z_ulica, z.miasto AS z_miasto
       FROM Tokeny_rejestracji t
       LEFT JOIN Zamowienia z ON z.token_wyslany = t.token
       WHERE t.token = ? LIMIT 1`,
      [token],
      (err, rows) => {
        if (err || !rows.length) return res.json({ status: 'error', message: 'Nieprawidłowy link rejestracyjny.' });
        const t = rows[0];
        if (t.status === 'wykorzystany') {
          // 2026-10-09: klientka klika link drugi raz (F5, zerwane połączenie po założeniu salonu,
          // drugie urządzenie) — ma usłyszeć, że salon JUŻ JEST i gdzie się zalogować, a nie
          // „skontaktuj się z administratorem".
          const salon = t.salon_nazwa ? `Salon „${t.salon_nazwa}" jest już założony.` : 'Salon został już założony.';
          return res.json({
            status: 'error',
            juz_zalozony: true,
            message: `Ten link został już wykorzystany. ${salon} Zaloguj się na ${String(process.env.APP_URL || 'https://estelio.com.pl').replace(/^['"]|['"]$/g, '').replace(/\/$/, '')}/zaloguj loginem podanym w kreatorze. Nie pamiętasz hasła? Na ekranie logowania kliknij „Nie pamiętam hasła".`
          });
        }
        if (t.status === 'wygasly' || new Date(t.data_wygasniecia) < new Date()) {
          return res.json({ status: 'error', message: 'Ten link rejestracyjny wygasł.' });
        }
        return res.json({
          status: 'ok',
          wygasa: t.data_wygasniecia,
          zakup: t.z_email ? {
            imie:         t.z_imie    || '',
            nazwa_salonu: t.z_nazwa   || '',
            email:        t.z_email   || '',
            telefon:      t.z_telefon || '',
            ulica:        t.z_ulica   || '',
            miasto:       t.z_miasto  || '',
          } : null,
        });
      }
    );
  });

  // GET /api/rejestracja/check-login?login=... — czy login jest wolny (krok 2 wizarda)
  const limiterCheckLogin = makePublicLimiter({ max: 30, message: 'Za dużo zapytań.' });
  router.get('/rejestracja/check-login', limiterCheckLogin, (req, res) => {
    const login = String(req.query.login || '').trim().toLowerCase();
    if (!/^[a-z0-9-]{3,40}$/.test(login)) {
      return res.json({ status: 'success', dostepny: false, message: 'Login: 3-40 znaków — małe litery, cyfry i myślniki.' });
    }
    db.query(`SELECT 1 FROM Licencje WHERE login = ? LIMIT 1`, [login], (err, rows) => {
      if (err) return res.json({ status: 'error', dostepny: false, message: 'Błąd serwera. Spróbuj ponownie.' });
      return res.json({
        status: 'success',
        dostepny: !rows.length,
        message: rows.length ? 'Ten login jest już zajęty. Wybierz inny.' : '',
      });
    });
  });

  // GET /api/rejestracja/check-email?email= — sprawdzenie na żywo w formularzach (2026-11-17, jeden e-mail = jedna licencja).
  // Odpowiedź NIGDY nie zdradza, który salon ma adres (ochrona przed wyliczaniem klientów): tylko dostepny + komunikat.
  const limiterCheckEmail = makePublicLimiter({ max: 30, message: 'Za dużo zapytań.' });
  router.get('/rejestracja/check-email', limiterCheckEmail, async (req, res) => {
    const email = normalizujEmail(req.query.email);
    if (!email || !poprawnyFormatEmail(email)) return res.json({ status: 'success', dostepny: false, code: 'FORMAT', message: 'Podaj poprawny adres e-mail.' });
    try {
      const zajety = await emailZajety(db, email);
      return res.json({ status: 'success', dostepny: !zajety, code: zajety ? 'EMAIL_ZAJETY' : 'WOLNY', message: zajety ? KOMUNIKAT_ZAJETY : '' });
    } catch (e) {
      return res.json({ status: 'error', dostepny: false, message: 'Błąd serwera. Spróbuj ponownie.' });
    }
  });
  // Wersja dla panelu admina: 'pomin' = id_bazy edytowanego salonu (jego własny adres nie jest kolizją).
  // Tylko za tokenem admina — publiczny wariant z 'pomin' zdradzałby, do którego salonu należy adres.
  router.get('/admin/check-email', requireAdmin, async (req, res) => {
    const email = normalizujEmail(req.query.email);
    const pomin = String(req.query.pomin || '').trim().slice(0, 100) || null;
    if (!email || !poprawnyFormatEmail(email)) return res.json({ status: 'success', dostepny: false, code: 'FORMAT', message: 'Podaj poprawny adres e-mail.' });
    try {
      const zajety = await emailZajety(db, email, pomin);
      return res.json({ status: 'success', dostepny: !zajety, code: zajety ? 'EMAIL_ZAJETY' : 'WOLNY', message: zajety ? KOMUNIKAT_ZAJETY : '' });
    } catch (e) {
      return res.json({ status: 'error', dostepny: false, message: 'Błąd serwera. Spróbuj ponownie.' });
    }
  });

  // POST /api/rejestracja/zaloz — utwórz salon przez token (publiczne)
  // 2026-10-09 (etap 1 audytu): UNIQUE na Licencje.id_bazy — dotąd zwykły indeks; dwa salony
  // mogły dostać ten sam id_bazy (sufiks z ms powtarzalny co 10 s) i widzieć nawzajem swoje dane.
  // Idempotentnie: ER_DUP_KEYNAME (1061) = indeks już jest.
  db.query(`ALTER TABLE Licencje ADD UNIQUE INDEX uq_licencje_id_bazy (id_bazy)`, (err) => {
    if (err && err.code !== 'ER_DUP_KEYNAME') console.error('[admin] ALTER Licencje UNIQUE id_bazy:', err.message);
  });
  // 2026-11-17 (jeden e-mail = jedna licencja, paczka C): puste adresy → NULL, potem UNIQUE na email — ale TYLKO gdy nie ma
  // powtórzonych adresów. Przy duplikatach: głośne ostrzeżenie z listą i brak indeksu (start serwera nigdy nie pada przez dane).
  // Kolacja kolumny utf8mb4_unicode_ci = indeks nieczuły na wielkość liter. Idempotentnie: ER_DUP_KEYNAME = indeks już jest.
  db.query(`UPDATE Licencje SET email = NULL WHERE email IS NOT NULL AND TRIM(email) = ''`, (e1) => {
    if (e1) return console.error('[admin] Licencje: puste e-maile → NULL:', e1.message);
    db.query(`SELECT LOWER(TRIM(email)) AS e, COUNT(*) AS n FROM Licencje WHERE email IS NOT NULL GROUP BY LOWER(TRIM(email)) HAVING n > 1`, (e2, dup) => {
      if (e2) return console.error('[admin] Licencje: kontrola duplikatów e-maila:', e2.message);
      if (dup && dup.length) {
        return console.warn(`[admin] UWAGA: indeks UNIQUE na Licencje.email NIE założony — powtórzone adresy: ${dup.map(d => d.e + ' ×' + d.n).join(', ')}. Rozdziel adresy (docs/PLAN_UNIKALNY_EMAIL_2026-11-16.md, paczka A); blokady w kodzie działają niezależnie.`);
      }
      db.query(`ALTER TABLE Licencje ADD UNIQUE INDEX uq_licencje_email (email)`, (e3) => {
        if (e3 && e3.code !== 'ER_DUP_KEYNAME') console.error('[admin] ALTER Licencje UNIQUE email:', e3.message);
        else if (!e3) console.log('[admin] Licencje: założono indeks UNIQUE uq_licencje_email');
      });
    });
  });

  const limiterRejestracja = makePublicLimiter({ max: 10, message: 'Za dużo prób rejestracji.' });
  router.post('/rejestracja/zaloz', limiterRejestracja, async (req, res) => {
    const d = req.body;
    const { token, imie, nazwa_salonu, ulica, miasto, telefon, email, login, haslo, pracownicy, uslugi } = d;

    if (!token) return res.json({ status: 'error', message: 'Brak tokenu.' });
    if (!nazwa_salonu || !login || !haslo) return res.json({ status: 'error', message: 'Uzupełnij wszystkie wymagane pola.' });

    // Walidacja serwerowa — frontend pilnuje tego samego, ale API nie może ufać klientowi
    const loginNorm = String(login).trim().toLowerCase();
    if (!/^[a-z0-9-]{3,40}$/.test(loginNorm)) {
      return res.json({ status: 'error', message: 'Login: 3-40 znaków, tylko małe litery, cyfry i myślniki.' });
    }
    if (String(haslo).trim().length < 6) {
      return res.json({ status: 'error', message: 'Hasło musi mieć minimum 6 znaków.' });
    }
    const pracWalidni = (Array.isArray(pracownicy) ? pracownicy : []).filter(p => p && p.imie && String(p.imie).trim());
    if (!pracWalidni.some(p => String(p.rola || '').toLowerCase() === 'manager')) {
      return res.json({ status: 'error', message: 'Wymagany jest co najmniej jeden pracownik z rolą Manager — bez niego nie zalogujesz się do salonu.' });
    }
    const zlyPin = pracWalidni.find(p => !/^\d{4}$/.test(String(p.pin || '').trim()));
    if (zlyPin) {
      return res.json({ status: 'error', message: `Pracownik „${String(zlyPin.imie).trim()}" musi mieć 4-cyfrowy PIN.` });
    }

    // Email rozliczeniowy MUSI być tym z zakupu — webhook invoice.paid przedłuża
    // licencję po emailu klienta Stripe. Inny email w formularzu rejestracji
    // = licencja przestałaby się przedłużać mimo opłacanej subskrypcji.
    const zakup = await new Promise(resolve => {
      db.query(`SELECT email, nazwa_firmy, stripe_customer_id, stripe_subscription_id FROM Zamowienia WHERE token_wyslany = ? LIMIT 1`, [token],
        (e, rows) => resolve((rows && rows[0]) || null));
    });
    const emailLicencji = normalizujEmail((zakup && zakup.email) || email); // null gdy brak — nigdy ''
    const nazwaFirmy = ((zakup && zakup.nazwa_firmy) || '').trim() || null; // nabywca faktur recurring
    // Stripe IDs z zakupu — wpisane od razu do Licencje, niezależnie od wyścigu z invoice.paid
    const stripeCustomerId = (zakup && zakup.stripe_customer_id) || null;
    const stripeSubscriptionId = (zakup && zakup.stripe_subscription_id) || null;

    const hasloHash = await bcrypt.hash(haslo.trim(), BCRYPT_ROUNDS);

    // 2026-10-09 (etap 1 audytu): token + licencja + użytkownicy + pracownicy + usługi w JEDNEJ
    // transakcji (routes/rejestracja-zaloz.js). Wcześniej padnięty INSERT użytkownika dawał
    // „pół-salon" (licencja bez osoby na ekranie PIN) i zużyty token — klient bez wyjścia.
    const pracDoZapisu = pracWalidni.map(p => ({ imie: String(p.imie).trim().slice(0, 100), pin: String(p.pin).trim(), rola: String(p.rola || 'pracownik').trim().slice(0, 50) }));
    const uslugiDoZapisu = (Array.isArray(uslugi) ? uslugi : [])
      .filter(u => u && u.kategoria && u.wariant && String(u.kategoria).trim() && String(u.wariant).trim())
      .map(u => ({ kategoria: String(u.kategoria).trim().slice(0, 255), wariant: String(u.wariant).trim().slice(0, 255), cena: parseFloat(u.cena) || 0, zrodlo: u.zrodlo || 'reczne' }));

    const wynik = await zalozSalon({
      db,
      dane: {
        token, nazwa_salonu: String(nazwa_salonu).trim().slice(0, 255), ulica, miasto, telefon,
        loginNorm, hasloHash, nazwaFirmy, emailLicencji, stripeCustomerId, stripeSubscriptionId,
        pracownicy: pracDoZapisu, uslugi: uslugiDoZapisu,
      },
    });

    if (wynik.wynik === 'token') return res.json({ status: 'error', message: 'Link jest nieważny, wygasł lub został już użyty.' });
    if (wynik.wynik === 'login_zajety') return res.json({ status: 'error', message: 'Ten login jest już zajęty. Wybierz inny.' });
    if (wynik.wynik === 'email_zajety') return res.json({ status: 'error', code: 'EMAIL_ZAJETY', message: KOMUNIKAT_ZAJETY + ' Jeśli ten adres podałeś przy zakupie, napisz do nas — poprawimy go w zamówieniu i wyślemy link ponownie. Twój link pozostaje ważny.' });
    if (wynik.wynik !== 'ok') return res.json({ status: 'error', message: wynik.message || 'Nie udało się założyć salonu. Spróbuj ponownie.' });

    const tenant_id = wynik.tenant_id;
    // Odpowiedź NAJPIERW, maile potem (fire-and-forget) — salon już istnieje, mail to dodatek.
    res.json({ status: 'success', message: 'Salon został zarejestrowany!', tenant_id, login: loginNorm });

    // Welcome email (na email z zakupu — autorytatywny); bez hasła — patrz mailer.wyslijWitamy
    if (emailLicencji) {
      wyslijWitamy({ email: emailLicencji, imie: imie || '', nazwa_salonu, login: loginNorm })
        .then(() => console.log('[admin] Welcome email wysłany:', tenant_id))
        .catch(mailErr => console.error('[admin] Błąd wysyłki welcome email (salon istnieje):', mailErr.message));
    }
    powiadomAdminaORejestracji({ nazwa_salonu, email: emailLicencji, login: loginNorm, tenant_id })
      .then(() => console.log('[admin] Powiadomienie admina o rejestracji wysłane'))
      .catch(err => console.error('[admin] Powiadomienie admina o rejestracji error:', err.message));
  });

  // ─── VOUCHERY ────────────────────────────────────────────────

  // Auto-create tabeli jeśli nie istnieje
  db.query(`CREATE TABLE IF NOT EXISTS Kody_rabatowe (
    id INT AUTO_INCREMENT PRIMARY KEY,
    kod VARCHAR(50) UNIQUE NOT NULL,
    typ ENUM('procent','zlotowki') NOT NULL,
    wartosc DECIMAL(10,2) NOT NULL,
    czas_trwania ENUM('zawsze','miesiecy') NOT NULL DEFAULT 'zawsze',
    czas_trwania_miesiecy INT NULL,
    max_uzyc INT NULL,
    ilosc_uzyc INT DEFAULT 0,
    aktywny TINYINT DEFAULT 1,
    notatka VARCHAR(255) NULL,
    data_wygasniecia DATE NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`, (err) => {
    if (err) console.error('[admin] Błąd tworzenia tabeli Kody_rabatowe:', err.message);
  });
  // Kod typu „okres próbny": trial_dni = liczba dni darmowego korzystania, potem pełna cena.
  // Gdy ustawione (>0) — kod NIE jest rabatem, tylko trialem (Stripe trial_period_days).
  db.query(`ALTER TABLE Kody_rabatowe ADD COLUMN trial_dni INT NULL`, (e) => {
    if (e && e.code !== 'ER_DUP_FIELDNAME') console.error('[admin] ALTER Kody_rabatowe.trial_dni:', e.message);
  });

  // GET /api/admin/vouchery — lista voucherów
  router.get('/admin/vouchery', requireAdmin, (req, res) => {
    db.query(`SELECT * FROM Kody_rabatowe ORDER BY created_at DESC`, (err, rows) => {
      if (err) return res.json({ status: 'error', message: err.message });
      return res.json(rows || []);
    });
  });

  // POST /api/admin/voucher — utwórz voucher (rabatowy albo okres próbny/trial)
  router.post('/admin/voucher', requireAdmin, (req, res) => {
    const { kod, typ, wartosc, czas_trwania, czas_trwania_miesiecy, max_uzyc, notatka, data_wygasniecia, trial_dni } = req.body;
    if (!kod) return res.json({ status: 'error', message: 'Podaj kod.' });

    const trialDni = parseInt(trial_dni, 10);
    const jestTrial = Number.isFinite(trialDni) && trialDni > 0;

    // Wartości do zapisu — dla triala rabat jest zerowy (typ/wartosc to placeholdery, ignorowane przy checkout).
    let insTyp, insWartosc, insCt, insCtMies, insTrial;
    if (jestTrial) {
      if (trialDni > 365) return res.json({ status: 'error', message: 'Okres próbny: 1–365 dni.' });
      insTyp = 'procent'; insWartosc = 0; insCt = 'zawsze'; insCtMies = null; insTrial = trialDni;
    } else {
      if (!typ || wartosc === undefined) return res.json({ status: 'error', message: 'Podaj kod, typ i wartość.' });
      if (!['procent', 'zlotowki'].includes(typ)) return res.json({ status: 'error', message: 'Nieprawidłowy typ.' });
      insTyp = typ; insWartosc = parseFloat(wartosc);
      insCt = czas_trwania === 'miesiecy' ? 'miesiecy' : 'zawsze';
      insCtMies = insCt === 'miesiecy' ? (parseInt(czas_trwania_miesiecy) || 12) : null;
      insTrial = null;
    }

    db.query(
      `INSERT INTO Kody_rabatowe (kod, typ, wartosc, czas_trwania, czas_trwania_miesiecy, max_uzyc, notatka, data_wygasniecia, trial_dni)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        kod.trim().toUpperCase(), insTyp, insWartosc, insCt, insCtMies,
        max_uzyc ? parseInt(max_uzyc) : null,
        notatka || null,
        data_wygasniecia || null,
        insTrial
      ],
      (err) => {
        if (err) {
          if (err.code === 'ER_DUP_ENTRY') return res.json({ status: 'error', message: 'Kod już istnieje.' });
          return res.json({ status: 'error', message: err.message });
        }
        return res.json({ status: 'success', message: jestTrial ? `Kod z okresem próbnym (${trialDni} dni) utworzony.` : 'Voucher utworzony.' });
      }
    );
  });

  // POST /api/admin/voucher/toggle — aktywuj/deaktywuj
  router.post('/admin/voucher/toggle', requireAdmin, (req, res) => {
    const { id, aktywny } = req.body;
    db.query(`UPDATE Kody_rabatowe SET aktywny=? WHERE id=? LIMIT 1`, [aktywny ? 1 : 0, id], (err) => {
      if (err) return res.json({ status: 'error', message: err.message });
      return res.json({ status: 'success' });
    });
  });

  // POST /api/admin/voucher/delete — usuń voucher
  router.post('/admin/voucher/delete', requireAdmin, (req, res) => {
    const { id } = req.body;
    db.query(`DELETE FROM Kody_rabatowe WHERE id=? LIMIT 1`, [id], (err) => {
      if (err) return res.json({ status: 'error', message: err.message });
      return res.json({ status: 'success' });
    });
  });

  // GET /api/voucher/weryfikuj?kod=... — publiczne, sprawdź voucher i zwróć rabat
  router.get('/voucher/weryfikuj', (req, res) => {
    const { kod } = req.query;
    if (!kod) return res.json({ status: 'error', message: 'Brak kodu.' });

    const cena = parseInt(process.env.STRIPE_CENA_GROSZE) || 19900;

    db.query(
      `SELECT * FROM Kody_rabatowe WHERE kod=? AND aktywny=1 LIMIT 1`,
      [kod.trim().toUpperCase()],
      (err, rows) => {
        if (err || !rows.length) return res.json({ status: 'error', message: 'Nieprawidłowy kod rabatowy.' });
        const v = rows[0];

        if (v.data_wygasniecia && new Date(v.data_wygasniecia) < new Date()) {
          return res.json({ status: 'error', message: 'Ten kod rabatowy wygasł.' });
        }
        if (v.max_uzyc !== null && v.ilosc_uzyc >= v.max_uzyc) {
          return res.json({ status: 'error', message: 'Kod rabatowy został już w pełni wykorzystany.' });
        }

        // Kod z okresem próbnym — nie rabat, tylko trial: darmowe N dni, potem pełna cena.
        if (v.trial_dni && v.trial_dni > 0) {
          const dni = parseInt(v.trial_dni, 10);
          return res.json({
            status: 'ok',
            kod: v.kod,
            trial: 1,
            trial_dni: dni,
            cena_oryginalna_grosze: cena,
            cena_po_rabacie_grosze: cena,   // po trialu płaci pełną cenę
            cena_po_rabacie_display: (cena / 100).toFixed(0) + ' zł',
            opis_rabatu: `${dni} dni za darmo, potem ${(cena / 100).toFixed(0)} zł/mies.`
          });
        }

        let cenaPoRabacie;
        if (v.typ === 'procent') {
          cenaPoRabacie = Math.round(cena * (1 - v.wartosc / 100));
        } else {
          cenaPoRabacie = Math.max(0, cena - Math.round(v.wartosc * 100));
        }

        const czasOpis = v.czas_trwania === 'zawsze'
          ? 'na zawsze'
          : `przez ${v.czas_trwania_miesiecy} mies.`;

        return res.json({
          status: 'ok',
          kod: v.kod,
          typ: v.typ,
          wartosc: parseFloat(v.wartosc),
          czas_trwania: v.czas_trwania,
          czas_trwania_miesiecy: v.czas_trwania_miesiecy,
          cena_oryginalna_grosze: cena,
          cena_po_rabacie_grosze: cenaPoRabacie,
          cena_po_rabacie_display: (cenaPoRabacie / 100).toFixed(0) + ' zł',
          opis_rabatu: v.typ === 'procent'
            ? `-${v.wartosc}% ${czasOpis}`
            : `-${v.wartosc} zł ${czasOpis}`,
        });
      }
    );
  });

  // ─── BAZA WIEDZY CHATU (GLOBALNA) ────────────────────────────
  const GLOBAL_TENANT = '__global__';
  const VALID_KB_CATEGORIES = ['Ogólne','Magazyn','Klienci','Sprzedaż','Pracownicy','Usługi','Analityka','Vouchery','Ustawienia'];
  const safeKbCat = (c) => VALID_KB_CATEGORIES.includes(c) ? c : 'Ogólne';

  function ensureKbTable(cb) {
    db.query(
      `CREATE TABLE IF NOT EXISTS help_kb (
        id         INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id  VARCHAR(100) NOT NULL,
        keywords   TEXT NOT NULL,
        answer     TEXT NOT NULL,
        category   VARCHAR(50) NOT NULL DEFAULT 'Ogólne',
        active     TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      () => {
        db.query(`ALTER TABLE help_kb ADD COLUMN IF NOT EXISTS category VARCHAR(50) NOT NULL DEFAULT 'Ogólne'`, () => cb && cb());
      }
    );
  }

  // GET /api/admin/help-kb
  router.get('/admin/help-kb', requireAdmin, (req, res) => {
    ensureKbTable(() => {
      db.query(
        `SELECT id, keywords, answer, category, active, created_at FROM help_kb WHERE tenant_id = ? ORDER BY category, id DESC`,
        [GLOBAL_TENANT],
        (err, rows) => {
          if (err) return res.json({ status: 'error', message: 'Błąd bazy.' });
          res.json(rows || []);
        }
      );
    });
  });

  // POST /api/admin/help-kb
  router.post('/admin/help-kb', requireAdmin, (req, res) => {
    const { keywords, answer, category } = req.body;
    if (!keywords || !answer) return res.json({ status: 'error', message: 'Uzupełnij słowa kluczowe i odpowiedź.' });
    ensureKbTable(() => {
      db.query(
        `INSERT INTO help_kb (tenant_id, keywords, answer, category) VALUES (?, ?, ?, ?)`,
        [GLOBAL_TENANT, String(keywords).trim(), String(answer).trim(), safeKbCat(category)],
        (err, result) => {
          if (err) return res.json({ status: 'error', message: 'Błąd zapisu.' });
          res.json({ status: 'ok', id: result.insertId });
        }
      );
    });
  });

  // PUT /api/admin/help-kb/:id
  router.put('/admin/help-kb/:id', requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    const { keywords, answer, category } = req.body;
    if (!id) return res.json({ status: 'error', message: 'Nieprawidłowe id.' });
    const fields = [], vals = [];
    if (keywords !== undefined) { fields.push('keywords = ?');  vals.push(String(keywords).trim()); }
    if (answer   !== undefined) { fields.push('answer = ?');    vals.push(String(answer).trim()); }
    if (category !== undefined) { fields.push('category = ?');  vals.push(safeKbCat(category)); }
    if (!fields.length) return res.json({ status: 'error', message: 'Brak danych.' });
    vals.push(id, GLOBAL_TENANT);
    db.query(
      `UPDATE help_kb SET ${fields.join(', ')} WHERE id = ? AND tenant_id = ?`,
      vals,
      (err, result) => {
        if (err) return res.json({ status: 'error', message: 'Błąd zapisu.' });
        if (result.affectedRows === 0) return res.json({ status: 'error', message: 'Nie znaleziono wpisu.' });
        res.json({ status: 'ok' });
      }
    );
  });

  // POST /api/admin/help-kb/seed — wstaw domyślne wpisy (tylko gdy tabela pusta)
  router.post('/admin/help-kb/seed', requireAdmin, (req, res) => {
    const force = req.body?.force === true; // force=true nadpisuje istniejące

    const SEED = [
      // ── MAGAZYN ──────────────────────────────────────────────
      { category:'Magazyn', keywords:'stan magazynowy, ile zostało, ilość produktu, sprawdź stan', answer:'Stan magazynowy sprawdzisz w sekcji <b>Magazyn</b>. Każdy produkt ma widoczną aktualną ilość. Czerwony kolor oznacza przekroczenie minimum — czas uzupełnić.' },
      { category:'Magazyn', keywords:'przyjęcie towaru, dostawa, nowy towar, dodaj towar', answer:'Aby przyjąć dostawę, przejdź do <b>Magazyn → Przyjęcie towaru</b>. Wybierz produkt i wpisz liczbę sztuk. Stan zaktualizuje się automatycznie.' },
      { category:'Magazyn', keywords:'inwentaryzacja, spis z natury, liczenie produktów', answer:'Inwentaryzację znajdziesz w sekcji <b>Inwentaryzacja</b>. Możesz tam zweryfikować rzeczywiste stany i wprowadzić korekty. System zapamięta datę spisu.' },
      { category:'Magazyn', keywords:'co zamówić, brakujące produkty, lista zamówień, niski stan', answer:'Sekcja <b>Co zamówić?</b> w menu automatycznie wylicza produkty poniżej minimalnego stanu. To Twoja lista zakupów — gotowa od razu.' },
      { category:'Magazyn', keywords:'usuń produkt, archiwum produktu, dezaktywuj produkt', answer:'Aby usunąć lub zarchiwizować produkt, wejdź w <b>Magazyn → Inwentaryzacja</b>, kliknij produkt i wybierz opcję <b>Archiwizuj</b>. Produkt zniknie z aktywnego widoku.' },
      { category:'Magazyn', keywords:'minimalny stan, alert magazynowy, próg, minimum', answer:'Minimalne stany magazynowe ustawiasz edytując dany produkt — pole <b>Min. ilość</b>. Gdy stan spadnie poniżej, produkt automatycznie pojawi się w raporcie "Co zamówić?".' },

      // ── KLIENCI ───────────────────────────────────────────────
      { category:'Klienci', keywords:'wyszukaj klienta, znajdź klienta, szukaj, wyszukiwanie klientów', answer:'Klientów wyszukujesz za pomocą pola wyszukiwania w górnej części sekcji <b>Klienci</b>. Możesz szukać po imieniu, nazwisku lub numerze telefonu.' },
      { category:'Klienci', keywords:'edytuj klienta, zmień dane klienta, aktualizuj telefon, zmień email', answer:'Wejdź w sekcję <b>Klienci</b>, kliknij wybranego klienta i wybierz <b>Edytuj</b>. Zmień potrzebne dane i zatwierdź przyciskiem <b>Zapisz</b>.' },
      { category:'Klienci', keywords:'historia wizyt klienta, poprzednie wizyty, karta klienta', answer:'Po kliknięciu na klienta widzisz jego <b>kartę</b> z pełną historią wizyt, wydanymi kwotami i notatkami. Świetne do analizy lojalności.' },
      { category:'Klienci', keywords:'notatka do klienta, uwagi, informacje o kliencie, special', answer:'W karcie klienta znajdziesz pole <b>Notatki</b>. Wpisz tam alergię, preferencje zabiegu, ulubiony produkt — widoczne przy każdej wizycie.' },
      { category:'Klienci', keywords:'urodziny klienta, przypomnienie urodziny, życzenia', answer:'System automatycznie oznacza klientów z urodzinami w bieżącym tygodniu. Sprawdź sekcję <b>Urodziny</b> lub filtr w widoku klientów.' },
      { category:'Klienci', keywords:'duplikat klienta, połącz klientów, ten sam klient dwa razy', answer:'Jeśli klient pojawia się dwa razy, skontaktuj się z pomocą techniczną: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a> — ręcznie połączymy profile.' },

      // ── SPRZEDAŻ ──────────────────────────────────────────────
      { category:'Sprzedaż', keywords:'wizyty na dziś, harmonogram dnia, dzisiaj, plan dnia', answer:'Plan dnia znajdziesz w sekcji <b>Wizyty</b> lub <b>Kalendarz</b>. Widok domyślny pokazuje dzisiejsze wizyty wszystkich pracowników.' },
      { category:'Sprzedaż', keywords:'zmień godzinę wizyty, przesuń wizytę, inny termin, reschedule', answer:'Otwórz wizytę z kalendarza i kliknij <b>Edytuj</b>. Zmień datę i godzinę, wybierz pracownika i zapisz. Możesz też przeciągnąć wizytę w widoku kalendarza.' },
      { category:'Sprzedaż', keywords:'rabat, zniżka, promocja, kod rabatowy, discount', answer:'Rabat możesz dodać podczas kasowania wizyty — pole <b>Rabat</b> (kwotowy lub procentowy). Stałe rabaty dla grup klientów konfigurujesz w <b>Administracja → Rabaty</b>.' },
      { category:'Sprzedaż', keywords:'podziel płatność, split, część gotówka część karta, dwa sposoby płatności', answer:'Przy kasowaniu wizyty kliknij <b>Podziel płatność</b>. Możesz dowolnie podzielić kwotę między gotówkę, kartę i voucher.' },
      { category:'Sprzedaż', keywords:'dodaj usługę do wizyty, dopisz zabieg, więcej usług', answer:'Otwórz aktywną wizytę i kliknij <b>+ Dodaj usługę</b>. Wybierz usługę z listy — cena zostanie zsumowana automatycznie.' },
      { category:'Sprzedaż', keywords:'anuluj wizytę, odwołaj wizytę, klient rezygnuje', answer:'Otwórz wizytę i kliknij <b>Anuluj wizytę</b>. Możesz wybrać powód (klient odwołał / brak czasu / choroba). Wizyty anulowane nie trafiają do przychodów.' },

      // ── PRACOWNICY ────────────────────────────────────────────
      { category:'Pracownicy', keywords:'zmień rolę pracownika, uprawnienia, dostęp pracownika', answer:'Wejdź w <b>Administracja → Pracownicy</b>, kliknij pracownika i zmień pole <b>Rola</b>. Role: <em>pracownik</em> (ograniczony dostęp), <em>recepcja</em>, <em>manager</em>, <em>właściciel</em>.' },
      { category:'Pracownicy', keywords:'wyniki pracownika, statystyki pracownika, efektywność, ile zarobił', answer:'Statystyki każdego pracownika znajdziesz w <b>Analityka → Pracownik</b>. Widać tam przychody, liczbę wizyt i topowe usługi w wybranym okresie.' },
      { category:'Pracownicy', keywords:'targety pracownika, cel, plan sprzedażowy, KPI pracownika', answer:'Targety konfigurujesz w <b>Analityka → Konfigurator Targetów</b>. Możesz ustawić miesięczny cel przychodów lub liczby wizyt dla każdego pracownika.' },
      { category:'Pracownicy', keywords:'dezaktywuj pracownika, usuń pracownika, pracownik odszedł', answer:'W sekcji <b>Pracownicy</b> kliknij pracownika i wybierz <b>Dezaktywuj</b>. Pracownik zniknie z listy aktywnych, ale jego historia zostanie zachowana.' },
      { category:'Pracownicy', keywords:'pracownik nie może się zalogować, błąd logowania pracownika, pin nie działa', answer:'Sprawdź PIN pracownika w <b>Administracja → Pracownicy → Edytuj</b>. Możesz też nadać nowy PIN. Jeśli problem pozostaje — napisz: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a>' },
      { category:'Pracownicy', keywords:'dodaj pracownika do usługi, przypisz pracownika, kto wykonuje zabieg', answer:'W sekcji <b>Usługi</b> edytuj wybraną usługę i w polu <b>Wykonujący</b> wskaż pracowników. Tylko oni będą propozowani przy tworzeniu wizyty na tę usługę.' },

      // ── USŁUGI ────────────────────────────────────────────────
      { category:'Usługi', keywords:'zmień cenę usługi, aktualizuj cennik, nowa cena zabiegu', answer:'Wejdź w <b>Administracja → Zabiegi</b>, kliknij usługę i zmień pole <b>Cena</b>. Nowa cena obowiązuje od razu przy kolejnych wizytach.' },
      { category:'Usługi', keywords:'ukryj usługę, dezaktywuj zabieg, przestaliśmy oferować', answer:'W <b>Administracja → Zabiegi</b> kliknij usługę i wybierz <b>Dezaktywuj</b>. Usługa zniknie z listy przy tworzeniu wizyty, ale stare wizyty pozostaną nienaruszone.' },
      { category:'Usługi', keywords:'czas trwania usługi, jak długo trwa zabieg, długość wizyty', answer:'Czas trwania ustawiasz w <b>Administracja → Zabiegi → Edytuj</b>, pole <b>Czas (min)</b>. System blokuje odpowiedni slot w kalendarzu automatycznie.' },
      { category:'Usługi', keywords:'opis usługi, informacje o zabiegu, co zawiera usługa', answer:'Opis usługi dodajesz w <b>Administracja → Zabiegi → Edytuj</b>, pole <b>Opis</b>. Pojawi się na karcie wizyty i może być widoczny dla pracowników.' },
      { category:'Usługi', keywords:'kategorie usług, grupy zabiegów, typ usługi', answer:'Usługi możesz grupować według kategorii (np. Paznokcie, Rzęsy, Masaż). Kategorię ustawiasz przy dodawaniu lub edycji usługi w polu <b>Kategoria</b>.' },
      { category:'Usługi', keywords:'kopiuj usługę, duplikuj zabieg, podobna usługa', answer:'Przy edycji usługi użyj przycisku <b>Duplikuj</b> — skopiuje wszystkie ustawienia. Zmień tylko co potrzebujesz (np. cenę lub czas) i zapisz jako nową usługę.' },

      // ── ANALITYKA ─────────────────────────────────────────────
      { category:'Analityka', keywords:'przychody za miesiąc, obrót miesięczny, wyniki miesiąca', answer:'Miesięczne przychody znajdziesz w <b>Analityka → Podsumowanie M-c</b>. Widać tam łączny obrót, podział na pracowników i porównanie z poprzednim miesiącem.' },
      { category:'Analityka', keywords:'najlepszy pracownik, ranking pracowników, top sprzedaż', answer:'Ranking pracowników jest w <b>Analityka → Pracownik</b>. Możesz sortować według przychodów, liczby wizyt lub ilości sprzedanych produktów.' },
      { category:'Analityka', keywords:'najpopularniejsze usługi, bestseller, top zabiegi, najczęściej wykonywane', answer:'Statystyki usług znajdziesz w <b>Analityka → Analiza Zabiegu</b>. Widać top usługi według liczby wykonań i generowanego przychodu.' },
      { category:'Analityka', keywords:'filtr dat, zakres czasu, od do, konkretny okres', answer:'W każdym widoku analitycznym znajdziesz selektor dat w górnym rogu. Wybierz zakres "od–do" i zatwierdź — wszystkie wykresy zaktualizują się automatycznie.' },
      { category:'Analityka', keywords:'retencja klientów, powracający klienci, lojalność, ilu wraca', answer:'Wskaźnik retencji znajdziesz w <b>Moduł Retencji</b> w menu. System wylicza odsetek klientów, którzy wrócili w ciągu 30/60/90 dni od ostatniej wizyty.' },
      { category:'Analityka', keywords:'roczne zestawienie, wyniki roczne, podsumowanie roku', answer:'Roczne zestawienie znajdziesz w <b>Analityka → Zestawienie Roczne</b>. Pokazuje przychody miesiąc po miesiącu z wykresem trendu.' },

      // ── VOUCHERY ──────────────────────────────────────────────
      { category:'Vouchery', keywords:'stwórz voucher, nowy bon, utwórz voucher, wygeneruj bon', answer:'Wejdź do sekcji <b>Vouchery</b> i kliknij <b>+ Nowy voucher</b>. Podaj wartość, opcjonalnie datę ważności i dane klienta. System wygeneruje unikalny kod.' },
      { category:'Vouchery', keywords:'saldo vouchera, wartość bonu, ile zostało na voucherze, sprawdź', answer:'W sekcji <b>Vouchery</b> wyszukaj voucher po kodzie lub nazwisku klienta. Zobaczysz pierwotną wartość, wykorzystaną kwotę i aktualne saldo.' },
      { category:'Vouchery', keywords:'zrealizuj voucher, zapłać voucherem, użyj bonu przy kasowaniu', answer:'Przy kasowaniu wizyty wybierz formę płatności <b>Voucher</b> i wpisz kod. System automatycznie odejmie kwotę od salda bonu.' },
      { category:'Vouchery', keywords:'voucher wygasł, nieważny bon, przedłuż voucher', answer:'Jeśli voucher wygasł a klient chce go zrealizować — wejdź w szczegóły vouchera i zmień datę ważności. Możesz też skontaktować się z pomocą: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a>' },
      { category:'Vouchery', keywords:'drukuj voucher, PDF voucher, wyślij bon, wydruk', answer:'Po stworzeniu vouchera kliknij ikonę drukarki lub <b>Pobierz PDF</b>. Gotowy dokument możesz wydrukować lub przesłać klientowi mailem.' },
      { category:'Vouchery', keywords:'voucher dla pracownika, voucher prezent, bon podarunkowy dla klienta VIP', answer:'Vouchery tworzysz ręcznie — możesz wystawić bon na dowolną kwotę dla wybranego klienta. Świetne jako prezent urodzinowy dla lojalnych klientów!' },

      // ── USTAWIENIA ────────────────────────────────────────────
      { category:'Ustawienia', keywords:'zmień nazwę salonu, edytuj profil salonu, dane salonu', answer:'Dane salonu (nazwa, adres, telefon) edytujesz w <b>Ustawienia → Profil salonu</b>. Pamiętaj by zapisać zmiany przyciskiem na dole strony.' },
      { category:'Ustawienia', keywords:'godziny otwarcia, harmonogram pracy, kiedy otwarty salon', answer:'Godziny pracy ustawiasz w <b>Ustawienia → Godziny otwarcia</b>. Możesz ustawić różne godziny dla każdego dnia tygodnia i zaznaczyć dni wolne.' },
      { category:'Ustawienia', keywords:'zarządzaj dostępami, uprawnienia użytkowników, kto może co widzieć', answer:'Dostępami zarządzasz w <b>Administracja → Dostępy</b>. Możesz precyzyjnie określić jakie sekcje widzi każda rola (pracownik, recepcja, manager).' },
      { category:'Ustawienia', keywords:'backup danych, kopia zapasowa, przywróć dane', answer:'Automatyczne kopie zapasowe wykonuje Hostinger codziennie. W razie potrzeby przywrócenia danych skontaktuj się z nami: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a>' },
      { category:'Ustawienia', keywords:'zmień hasło właściciela, hasło do systemu, nowe hasło', answer:'Hasło zmienisz klikając <b>Zapomniałem hasła</b> na stronie logowania. Na Twój email zostanie wysłany jednorazowy link (ważny 1 godzinę).' },
      { category:'Ustawienia', keywords:'integracje, połącz z systemem, API, stripe', answer:'Integracje (Stripe, SMS, email) konfigurowane są przez nasz zespół przy onboardingu. W razie zmian lub nowych potrzeb: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a>' },

      // ── OGÓLNE ────────────────────────────────────────────────
      { category:'Ogólne', keywords:'czym jest estelio, opis systemu, co oferuje, system do salonu', answer:'Estelio to system zarządzania salonem beauty — obejmuje magazyn, klientów, wizyty, sprzedaż, vouchery i analitykę. Wszystko w jednym miejscu, dostępne z przeglądarki.' },
      { category:'Ogólne', keywords:'pierwsze kroki, jak zacząć, onboarding, start, nowy użytkownik', answer:'Zacznij od: 1) Dodania pracowników (<b>Pracownicy</b>), 2) Dodania usług (<b>Zabiegi</b>), 3) Wprowadzenia pierwszych klientów (<b>Klienci</b>). Resztą zajmiesz się w trakcie!' },
      { category:'Ogólne', keywords:'na jakich urządzeniach działa, mobile, tablet, telefon, przeglądarka', answer:'Estelio działa w przeglądarce internetowej na komputerze, tablecie i smartfonie. Nie wymaga instalacji — wystarczy adres <b>estelio.com.pl</b>.' },
      { category:'Ogólne', keywords:'bezpieczeństwo danych, RODO, ochrona danych, prywatność', answer:'Dane przechowywane są na serwerach w UE (Hostinger). System posiada szyfrowanie SSL, kontrolę dostępu i izolację danych między salonami. Pełna polityka prywatności dostępna na stronie.' },
      { category:'Ogólne', keywords:'zgłoś błąd, problem techniczny, coś nie działa, bug', answer:'Opisz problem i wyślij na <a href="mailto:kontakt@estelio.com.pl"><b>kontakt@estelio.com.pl</b></a>. Podaj co dokładnie się stało i na jakim widoku — to bardzo przyspiesza rozwiązanie.' },
      { category:'Ogólne', keywords:'aktualizacje systemu, nowe funkcje, co nowego, changelog', answer:'Aktualizacje wdrażamy automatycznie — nie musisz nic robić. O ważnych zmianach informujemy emailem. Masz pomysł na nową funkcję? Napisz do nas! 🌸' },

      // ── URODZINY ──────────────────────────────────────────────
      { category:'Urodziny', keywords:'kampania urodzinowa, lista urodzin, urodziny klientów, urodziny w systemie', answer:'Sekcja <b>Urodziny</b> w menu pokazuje klientów pogrupowanych według miesiąca urodzin. Masz 12 zakładek — jedną na każdy miesiąc. Widać imię, datę i status kampanii.' },
      { category:'Urodziny', keywords:'kto ma urodziny w tym tygodniu, najbliższe urodziny, okno 5 dni, jutro urodziny', answer:'Dashboard Urodziny automatycznie wyświetla klientów z urodzinami w ciągu <b>najbliższych 5 dni</b>. Gotowa lista do działania — wiesz kogo dziś zadzwonić lub wysłać SMS.' },

      // ── UPOMINKI (6.12.2026) ──────────────────────────────
      { category:'Upominki', keywords:'upominki, prezent dla klientki, świąteczne ciasteczko, akcja marketingowa, kto dostał prezent', answer:'<b>Klienci → Upominki</b>: manager zakłada akcję (nazwa i ikona, np. „Świąteczne ciasteczko 2026”). Lista pokazuje klientki z <b>aktywnymi pakietami</b> — od tych, które wydały najwięcej w 12 miesięcy — żeby o nikim nie zapomnieć. Przycisk <b>Wręcz</b> zapisuje, kto i kiedy wręczył. Upominek można też wręczyć z profilu klientki i z zakładki Karnety. Manager może kliknąć <b>Ukryj kwoty przed recepcją</b> — wtedy recepcja nie widzi kolumny „Wydatki 12 mies.”, a kolejność listy zostaje.' },
      { category:'Upominki', keywords:'klientka dostała dwa upominki, podwójny prezent, już wręczono, jeden upominek na osobę', answer:'Jedna klientka dostaje w akcji <b>tylko jeden</b> upominek — pilnuje tego baza, nie tylko ekran. Drugie kliknięcie pokaże, kiedy i kto już wręczył. W Kartotece i w profilu widać plakietkę „wręczono”, a filtr <b>Upominek</b> w Kartotece pokazuje osoby bez upominku. Pomyłkę cofa manager (z powodem, zapis w Dzienniku).' },
      { category:'Upominki', keywords:'reset upominków po świętach, zakończ akcję, nowa akcja, walentynki, kolejna akcja marketingowa', answer:'Po świętach manager klika <b>Zakończ akcję</b> — lista wręczeń zostaje w archiwum („Poprzednie akcje”), a kolejna akcja (np. Walentynki) zaczyna od zera. Nic nie ginie, każda akcja ma własną listę.' },
      { category:'Upominki', keywords:'analiza akcji upominkowej, czy upominek coś zmienia, powroty po upominku, skuteczność upominków, akcje upominkowe w analizie', answer:'<b>Analiza → Akcje upominkowe</b> (manager, administrator). Trwająca akcja: wręczono z listy i poza listą, kto wręczał, tempo dzień po dniu. <b>Powroty</b>: ile obdarowanych klientek zapisało sprzedaż w 30 dni po wręczeniu i jaki przychód od nich przyszedł; u osób obdarowanych niedawno okno jeszcze trwa. Dla porównania: ile osób z listy bez upominku i tak coś kupiło od startu akcji. Na dole tabela wszystkich akcji, także zakończonych. Widok Upominki, który widzi recepcja, nie zmienił się.' },
      { category:'Urodziny', keywords:'status kampanii urodzinowej, oznaczyć urodziny, wysłano sms, zadzwoniono, zaproponowano bon, follow up, numer telefonu jubilatki', answer:'W kolumnie <b>Ten rok</b> widzisz, czy osoba ma już wpis w tym roku (status, data i kto). Strzałka przy wierszu otwiera kartę osoby — numer telefonu jest tam dużą czcionką pod nazwiskiem (na telefonie dotknięcie wybiera numer), a jednym kliknięciem zapisujesz kontakt: <b>wysłano SMS</b>, <b>zadzwoniono, życzenia złożone</b>, <b>nie odbiera</b>, <b>follow up — wrócić do niej</b>, <b>brak zgody na kontakt</b>, <b>brak numeru</b>, <b>zaproponowano bon lub rabat</b> albo <b>inne</b> z własnym opisem. System dopisuje datę, godzinę i osobę, a w nowym roku kolumna zaczyna się pusta. Karta pokazuje też historię z poprzednich lat.' },
      { category:'Urodziny', keywords:'dodaj datę urodzin, urodziny klienta, kiedy urodziny, pole urodziny', answer:'Datę urodzin wpisujesz w <b>karcie klienta</b> — pole <b>Data urodzin</b>. Wpisz raz — system będzie przypominał co roku i automatycznie umieści klienta na liście urodzin.' },
      { category:'Urodziny', keywords:'urodziny według miesiąca, lista styczeń, filtr miesiąc, urodziny luty marzec', answer:'W sekcji Urodziny kliknij zakładkę miesiąca (np. Marzec). Zobaczysz posortowaną listę klientów z urodzinami w tym miesiącu — imię, dzień, status kampanii.' },
      { category:'Urodziny', keywords:'komentarz do urodzin, notatka urodzinowa, klient prosił o sms nie dzwonienie', answer:'Informacje stałe (np. „prosi tylko o SMS, bez telefonów”) wpisujesz w polu <b>Stała notatka</b> w karcie osoby (strzałka przy wierszu) — zostaje przy osobie na kolejne lata. To, co zrobiono w danym roku, zapisujesz w tej samej karcie jako kontakt, a zgody na telefon i SMS widzisz z karty klientki.' },

      // ── RETENCJA ──────────────────────────────────────────────
      { category:'Retencja', keywords:'retencja klientów, klienci którzy zniknęli, dawno nie przyszli, reaktywacja klientów', answer:'Moduł <b>Retencja</b> pomaga odzyskać klientów, którzy dawno nie odwiedzili salonu. Filtruj np. "brak wizyty 60+ dni" — dostajesz gotową listę do kontaktu.' },
      { category:'Retencja', keywords:'jak prowadzić retencję, kampania reaktywacji, dzwonienie do klientów, oddzwoń', answer:'Retencja krok po kroku: 1) Wybierz filtr kampanii (np. 90 dni), 2) Zadzwoń lub napisz SMS, 3) Zapisz status rozmowy i notatkę. System śledzi kto wrócił po kontakcie.' },
      { category:'Retencja', keywords:'status retencji, wynik rozmowy retencja, umówił wizytę, brak odpowiedzi, nie wraca', answer:'Po kontakcie z klientem zapisujesz status: <b>Umówił wizytę</b>, <b>Brak odpowiedzi</b> lub <b>Nie wraca</b>. System zapamiętuje datę, kto przeprowadził kontakt i notatkę z rozmowy.' },
      { category:'Retencja', keywords:'klienci 60 dni, klienci 90 dni, nieaktywni klienci, kto nie był od miesiąca', answer:'Filtry w module Retencji: "60+ dni" to klienci po 2 miesiącach bez wizyty, "90+ dni" to 3 miesiące. Te grupy są priorytetem do reaktywacji — są blisko rezygnacji.' },
      { category:'Retencja', keywords:'kampania retencji, typ kampanii retencji, utwórz kampanię retencja', answer:'W Retencji definiujesz własne typy kampanii (np. "klienci po zabiegu Cera+"). Każda kampania ma własną listę kontaktów i pełną historię działań.' },

      // ── KONSULTACJE ───────────────────────────────────────────
      { category:'Konsultacje', keywords:'konsultacje, moduł konsultacji, co to konsultacje, wyniki reklamy facebook', answer:'Moduł <b>Konsultacje</b> śledzi wyniki kampanii sprzedażowych (np. reklama na FB). Rejestrujesz każdą rozmowę z potencjalnym klientem i sprawdzasz czy przyniosła zysk powyżej progu.' },
      { category:'Konsultacje', keywords:'dodaj konsultację, nowa konsultacja, zapis konsultacji, wynik konsultacji, wpisz konsultację', answer:'W sekcji <b>Konsultacje</b> kliknij <b>+ Nowa konsultacja</b>. Wpisz imię klienta, typ kampanii, zabiegi, kwotę zakupu i kwotę upsell. System automatycznie oceni czy to sukces.' },
      { category:'Konsultacje', keywords:'próg sukcesu konsultacji, czy konsultacja jest sukcesem, opłacalność reklamy, zielona czerwona', answer:'Dla każdej kampanii ustawiasz <b>próg sukcesu</b> (np. 500 zł). Zakup powyżej progu → konsultacja zielona (sukces). Poniżej progu → czerwona. Widzisz od razu czy reklama się opłaca.' },
      { category:'Konsultacje', keywords:'typ kampanii konsultacji, utwórz kampanię konsultacje, fb cera, pakiet zabiegowy', answer:'Typy kampanii tworzysz w <b>Konsultacje → Kampanie</b>. Każda ma własną nazwę (np. "FB Cera+") i próg kwotowy. Możesz mieć kilka aktywnych kampanii jednocześnie.' },
      { category:'Konsultacje', keywords:'konsultanci, lista konsultantów, kto prowadzi konsultacje, aktywni konsultanci', answer:'W <b>Konsultacje → Konsultanci</b> zarządzasz listą pracowników przeprowadzających konsultacje. Możesz aktywować lub dezaktywować poszczególne osoby.' },

      // ── TARGETY ───────────────────────────────────────────────
      { category:'Targety', keywords:'dodaj target, nowy target, cel pracownika, plan sprzedażowy na miesiąc, KPI', answer:'Targety ustawiasz w <b>Analityka → Konfigurator Targetów</b>. Wybierz pracownika, miesiąc, typ celu (kwota / liczba wizyt / liczba produktów) i wartość docelową.' },
      { category:'Targety', keywords:'realizacja targetu, postęp celu, ile zrobił pracownik, procent planu, jak daleko do targetu', answer:'W <b>Analityka → Pracownik</b> widać aktualny postęp realizacji targetów — ile pracownik osiągnął z planowanego celu w bieżącym miesiącu.' },
      { category:'Targety', keywords:'aov, średni paragon, średnia wartość koszyka, wartość transakcji', answer:'AOV (Average Order Value) to średnia wartość jednej transakcji. Wyliczana jako suma sprzedaży ÷ liczba transakcji. Widoczna w <b>Analityka → Pracownik</b> — ważny wskaźnik przy ustawianiu targetów.' },
      { category:'Targety', keywords:'dashboard pracownika, panel pracownika analityka, wyniki pracownika, co widać w analityce pracownika', answer:'Dashboard pracownika w Analityce pokazuje: łączny utarg, podział usługi/kosmetyki %, liczbę transakcji, AOV, konsultacje i % sukcesu. Wszystko z filtrem dat.' },
      { category:'Targety', keywords:'zmień target, edytuj cel, nowy plan na następny miesiąc, zaktualizuj target', answer:'Target edytujesz w <b>Analityka → Konfigurator Targetów</b> — kliknij istniejący wpis i zmień wartość. Każdy pracownik i każdy miesiąc to oddzielny rekord.' },

      // ── RODO ──────────────────────────────────────────────────
      { category:'RODO', keywords:'rodo klient, zgoda na dane, klauzula rodo, ochrona danych klienta, rejestr rodo', answer:'Moduł <b>RODO</b> to rejestr wszystkich zgód klientów. Dla każdego klienta odnotujesz: zgodę na wizerunek, SMS marketing, newsletter, kontakt telefoniczny i Booksy.' },
      { category:'RODO', keywords:'dodaj zgodę rodo, klient podpisał rodo, zaznaczyć rodo, flaga rodo', answer:'W karcie klienta otwórz zakładkę <b>RODO</b>. Zaznacz odpowiednie zgody, wpisz datę podpisu i kto przyjął. Klient z kompletem zgód dostaje zieloną flagę na liście.' },
      { category:'RODO', keywords:'oświadczenie klienta, regulamin osw, podpisał regulamin, wyciąg z cennika, osw co to', answer:'Oświadczenia (OSW) to osobny rejestr — czy klient zapoznał się z regulaminem i czy przekazano wyciąg. Obowiązkowe przy pierwszej wizycie. Zakładka <b>OSW</b> w karcie klienta.' },
      { category:'RODO', keywords:'wgraj dokument rodo, skan zgody, zdjęcie formularza, pdf rodo, upload dokumentu', answer:'Podpisany formularz fotografujesz (do 6 zdjęć) i wgrywasz z karty klienta. System konwertuje zdjęcia do PDF, optymalizuje i zapisuje link w kartotece klienta.' },
      { category:'RODO', keywords:'kto nie podpisał rodo, brakujące zgody, filtr rodo, lista bez rodo', answer:'W liście klientów ikonki RODO i OSW sygnalizują status zgód. Brak ikony = brakujące zgody. Użyj filtru "bez RODO" aby wyświetlić tylko klientów bez podpisanych dokumentów.' },
      { category:'RODO', keywords:'jakie zgody zbiera estelio, kategorie zgód, co zawiera rodo, wizerunek sms newsletter', answer:'System rejestruje zgody na: <b>wizerunek</b>, <b>SMS marketing</b>, <b>newsletter</b>, <b>kontakt telefoniczny</b> i <b>Booksy</b>. Każda ma datę podpisu i wskazanie osoby przyjmującej.' },

      // ── LOGI ──────────────────────────────────────────────────
      { category:'Logi', keywords:'logi systemu, historia zmian, dziennik zdarzeń, co się dzieje w systemie', answer:'Sekcja <b>Logi</b> w menu pokazuje ostatnie 300 akcji w systemie — kto co zrobił i kiedy. Widoczne: dodania klientów, zmiany magazynowe, sprzedaże, logowania.' },
      { category:'Logi', keywords:'kto dodał klienta, kto zmienił stan magazynowy, kto przeprowadził akcję, historia operacji', answer:'Każdy wpis w logach zawiera: typ zdarzenia, datę i godzinę oraz szczegóły akcji. Znajdziesz w menu sekcja <b>Logi</b>. Możesz przewijać do 300 ostatnich zdarzeń.' },
      { category:'Logi', keywords:'log sprzedaży, historia sprzedaży w logach, kiedy dodano wizytę, sprawdź transakcję', answer:'Akcje sprzedażowe pojawiają się w logach jako <b>SPRZEDAŻ ADD</b>. Widać dokładnie kiedy i jakie wizyty były rejestrowane — przydatne przy weryfikacji rozbieżności w raportach.' },
      { category:'Logi', keywords:'historia logowań, kto się logował, nieautoryzowany dostęp, sprawdź logowania', answer:'Logi rejestrują każde udane logowanie właściciela i pracownika. Jeśli widzisz podejrzane logowanie — natychmiast zmień hasło i napisz: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a>' },

      // ── PORTFEL / ZADATKI ─────────────────────────────────────
      { category:'Klienci', keywords:'portfel klienta, zadatek, zadatki, przedpłata klienta, saldo klienta, konto klienta, sprawdz zadatki, ile zadatku', answer:'Portfel klienta to wbudowane konto z saldem. Klient wpłaca pieniądze z góry (np. zaliczkę) — przy kolejnych wizytach kwota może zostać pobrana z portfela zamiast gotówki.' },
      { category:'Klienci', keywords:'wpłata na portfel, dodaj zadatek, wpisz zadatek klienta, zasilij portfel, wpłacił zadatek, przyjmij zadatek', answer:'W karcie klienta kliknij <b>Portfel → + Wpłata</b>. Podaj kwotę i formę płatności. Każda operacja jest odnotowana w historii portfela.' },
      { category:'Klienci', keywords:'pobierz z portfela, użyj zadatku, płatność z portfela klienta, użyj zadatki, rozlicz zadatek', answer:'Przy kasowaniu wizyty wybierz formę płatności <b>Portfel</b>. System sprawdzi saldo i automatycznie pobierze odpowiednią kwotę. Możesz połączyć z gotówką (podziel płatność).' },
      { category:'Klienci', keywords:'historia portfela, operacje portfel, skąd to saldo, wszystkie wpłaty klienta, historia zadatków', answer:'Historia wszystkich wpłat i pobrań z portfela dostępna jest w zakładce <b>Portfel</b> w karcie klienta. Widać daty, kwoty i kto wykonał każdą operację.' },

      // ── CROSS-SELL ────────────────────────────────────────────
      { category:'Klienci', keywords:'cross-sell, sugestia sprzedaży, co zaproponować klientowi, upsell przy wizycie', answer:'Moduł <b>Cross-sell</b> tworzy reguły sprzedażowe (np. "po strzyżeniu zaproponuj odżywkę"). Pracownik widzi sugestię automatycznie w karcie klienta podczas wizyty.' },
      { category:'Klienci', keywords:'reguła cross-sell, dodaj sugestię sprzedażową, po zabiegu zaproponuj produkt', answer:'Reguły cross-sell konfigurujesz w <b>Administracja → Cross-sell</b>. Wybierz usługę wyzwalającą i produkt/usługę do zaproponowania. Pracownik zobaczy podpowiedź automatycznie.' },

      // ── SPRZEDAŻ — dodatkowe warianty ────────────────────────
      { category:'Sprzedaż', keywords:'fifo kosmetyki, kolejność sprzedaży towaru, który towar sprzedać, rotacja stocku', answer:'Przy sprzedaży kosmetyku system używa metody <b>FIFO</b> — zdejmuje towar z najstarszego przyjęcia. Stare partie nie zalegają, a rotacja stocku jest zawsze poprawna.' },
      { category:'Sprzedaż', keywords:'kilku pracowników na wizycie, dwóch pracowników przy zabiegu, współpraca, podział usługi', answer:'Przy tworzeniu wizyty możesz przypisać kilku pracowników do jednego zabiegu. Każdy dostanie zaliczony udział w przychodach według ustawionego podziału.' },
      { category:'Sprzedaż', keywords:'widok dzienny wizyty, wizyty na dany dzień, plan dnia pracownika, dzisiaj w kalendarzu', answer:'W sekcji <b>Wizyty</b> lub <b>Kalendarz</b> przełącz na <b>Widok dzienny</b>. Kolumny to pracownicy, wiersze to godziny — wszystkie wizyty na dziś jednym rzutem oka.' },
      { category:'Sprzedaż', keywords:'raport dzienny, kasa koniec dnia, wyniki za dzisiaj, dzienny utarg, podsumowanie dnia', answer:'Raport dzienny znajdziesz w <b>Analityka → Raport Dzienny</b>. Pokazuje wszystkie transakcje z wybranego dnia, formy płatności (gotówka/karta/voucher) i sumę do rozliczenia.' },

      // ── MAGAZYN — dodatkowe warianty ─────────────────────────
      { category:'Magazyn', keywords:'słownik produktów, baza kosmetyków, dodaj markę, firma kosmetyczna, autocomplete produktów', answer:'<b>Słownik produktów</b> to biblioteka firm i modeli z cenami detalicznymi. Przy dodawaniu nowego produktu zacznij wpisywać nazwę — system podpowie z bazy, zamiast wpisywać ręcznie.' },
      { category:'Magazyn', keywords:'przywróć produkt z archiwum, reaktywuj produkt, wyciągnij z archiwum magazyn', answer:'Zarchiwizowany produkt przywrócisz w <b>Magazyn → Archiwum</b>. Kliknij produkt i wybierz <b>Przywróć</b>. Pojawi się na aktywnej liście z poprzednim stanem.' },
      { category:'Magazyn', keywords:'korekta stanu magazynowego, ręczna zmiana ilości, błąd w stanie, pomyłka w magazynie', answer:'Korekty stanu robisz przez <b>Inwentaryzację</b>. Wpisz rzeczywistą ilość — system wyliczy różnicę i zaloguje zmianę. Każda korekta jest odnotowana datą i osobą.' },

      // ── ANALITYKA — dodatkowe warianty ───────────────────────
      { category:'Analityka', keywords:'koszty operacyjne, wpisz koszty miesiąca, czynsz, media, kosmetyki zużycie', answer:'Koszty wpisujesz w <b>Analityka → Koszty</b>. Dodaj pozycje (czynsz, kosmetyki, media) — system automatycznie wyliczy przychód netto po odjęciu kosztów od przychodów.' },
      { category:'Analityka', keywords:'przychód netto, zysk po kosztach, ile zarobił salon netto, wynik finansowy', answer:'Przychód netto = przychody − koszty operacyjne. Obliczany automatycznie w <b>Analityka → Podsumowanie M-c</b> po uzupełnieniu sekcji Koszty o wydatki miesiąca.' },
      { category:'Analityka', keywords:'sezonowość, trendy roczne, kiedy najlepszy miesiąc salon, wykres rok, wykres trend', answer:'W <b>Analityka → Zestawienie Roczne</b> zobaczysz wykres miesięcznych przychodów z trendem. Sezonowość salonu natychmiast widoczna — które miesiące są najlepsze.' },

      // ── USTAWIENIA — dodatkowe warianty ──────────────────────
      { category:'Ustawienia', keywords:'sesja wygasła, zostałem wylogowany, muszę zalogować ponownie, koniec sesji', answer:'Sesja logowania wygasa po <b>8 godzinach</b>. Wylogowanie to normalne zachowanie systemu — po prostu zaloguj się ponownie. Wszystkie dane są bezpieczne.' },
      { category:'Ustawienia', keywords:'dark mode tryb nocny, zmień motyw, jasny ciemny tryb, wygląd systemu', answer:'Tryb ciemny (dark mode) włączysz klikając ikonę 🌙 w pasku bocznym. Kliknij ponownie żeby wrócić do jasnego motywu. Ustawienie zapamiętane w przeglądarce.' },

      // ── OGÓLNE — dodatkowe warianty ───────────────────────────
      { category:'Ogólne', keywords:'cena estelio, ile kosztuje, abonament miesięczny, 79 zł, opłata miesięczna', answer:'Estelio kosztuje <b>79 zł miesięcznie</b>. Płatność kartą przez Stripe — odnawiana automatycznie. Pytania o fakturę lub anulowanie: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a>' },
      { category:'Ogólne', keywords:'esti jak działa, skąd esti odpowiedzi, baza wiedzy esti, algorytm chatbota', answer:'Esti szuka odpowiedzi w bazie wiedzy — liczy punkty za pasujące słowa kluczowe. Wygrywa karta z najwyższym wynikiem. Nie używa AI — działa offline, bez internetu.' },
      { category:'Ogólne', keywords:'dodaj pytania do esti, własna baza wiedzy esti, panel admina esti, niestandardowe odpowiedzi', answer:'Własne pytania do Esti dodajesz w <b>Administracja → Baza wiedzy</b>. Twoje wpisy mają wyższy priorytet (+3) niż domyślne. Możesz opisać własne procedury i produkty salonu.' },
      { category:'Ogólne', keywords:'restart serwera, wylogowani wszyscy, straciłem sesję, serwer się uruchomił ponownie', answer:'Jeśli wszyscy w salonie zostali nagle wylogowani — prawdopodobnie serwer się zrestartował. Zaloguj się ponownie — wszystkie dane są bezpieczne w bazie danych.' },
      { category:'Ogólne', keywords:'rejestracja salonu, jak założyć konto estelio, nowe konto, link aktywacyjny, token rejestracyjny', answer:'Rejestrację salonu przeprowadzasz przez jednorazowy link aktywacyjny — otrzymujesz go emailem po zakupie lub od admina. Link ważny jest <b>7 dni</b>.' },
      { category:'Ogólne', keywords:'link rejestracyjny wygasł, token wygasł, link nie działa, prześlij nowy link', answer:'Jeśli link aktywacyjny wygasł lub nie doszedł — napisz do nas: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a>. Wygenerujemy nowy link natychmiast.' },
      { category:'Ogólne', keywords:'nie dostałem emaila, email nie doszedł, brak potwierdzenia email, sprawdź spam', answer:'Jeśli email nie doszedł: 1) sprawdź folder <b>Spam</b>, 2) odczekaj do 5 minut, 3) napisz do nas: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a> podając adres email i nazwę salonu.' },
      { category:'Ogólne', keywords:'jak działa stripe, płatność za estelio, kartą za estelio, blik za estelio', answer:'Płatność za Estelio odbywa się przez <b>Stripe Checkout</b> — bezpieczną stronę płatności. Akceptuje kartę, BLIK i inne metody. Po płatności system automatycznie wysyła link aktywacyjny.' },

      // ── PRACOWNICY — logowanie i role ─────────────────────────
      { category:'Pracownicy', keywords:'logowanie pracownika pin, jak pracownik się loguje, wejdź jako pracownik, pin pracowniczy, ekran wyboru imienia', answer:'Pracownik <b>nie używa loginu ani hasła</b> — na ekranie logowania wybiera swoje <b>imię z listy</b>, a następnie wpisuje <b>PIN (4–6 cyfr)</b>. Każdy pracownik ma swój własny PIN przypisany przez właściciela.' },
      { category:'Pracownicy', keywords:'co widzi każda rola, dostęp recepcja, uprawnienia manager, role systemu, jakie sekcje widzi pracownik, różnica ról', answer:'Role w systemie: <b>pracownik</b> — tylko sprzedaż i podgląd klientów, bez finansów; <b>recepcja</b> — klienci, wizyty, kasowanie; <b>manager</b> — sprzedaż, magazyn, raporty; <b>właściciel</b> — pełny dostęp do wszystkiego.' },
      { category:'Pracownicy', keywords:'zmień pin pracownika, nowy pin, zapomniał pin, resetuj pin pracownika, ustaw pin', answer:'PIN pracownika zmienisz w <b>Administracja → Pracownicy → Edytuj</b>. Wpisz nowy PIN w polu <b>PIN</b> i zapisz. Pracownik od razu może się zalogować nowym PINem. Minimalna długość to 4 cyfry.' },
      { category:'Pracownicy', keywords:'ilu pracowników można dodać, limit pracowników, ile osób w systemie, maksymalnie pracownicy', answer:'System nie narzuca limitu liczby pracowników. Możesz dodać tyle osób ile potrzebujesz — każda ma własne imię, PIN i rolę określającą dostęp do modułów.' },

      // ── KLIENCI — dodawanie i flagi ───────────────────────────
      { category:'Klienci', keywords:'dodaj nowego klienta, nowa klientka, nowa osoba, rejestracja klienta, jak dodać klienta, pierwszy raz', answer:'Nowego klienta dodajesz klikając <b>+ Nowy klient</b> w sekcji Klienci. Minimum to imię i numer telefonu. Resztę (email, urodziny, notatki, RODO) możesz uzupełnić później przy pierwszej wizycie.' },
      { category:'Klienci', keywords:'flagi klientów, ikona rodo przy kliencie, co oznacza ikona osw, ikonka portfela lista, znaczki przy kliencie, symbole lista', answer:'W liście klientów trzy flagi: 🛡️ <b>RODO</b> — zgoda na przetwarzanie danych podpisana; 📋 <b>OSW</b> — regulamin/oświadczenie podpisane; 💰 <b>Portfel</b> — klient ma aktywne saldo zadatków. Brak ikony = do uzupełnienia.' },
      { category:'Klienci', keywords:'usuń klienta, skasuj klientkę, wymaż dane klienta, RODO usunięcie danych', answer:'Usunięcia danych klienta (na wniosek RODO) dokonuje się z karty klienta opcją <b>Usuń klienta</b>. Jeśli opcja jest niedostępna dla Twojej roli — skontaktuj się z właścicielem salonu.' },

      // ── SPRZEDAŻ — kasowanie kosmetyków i no-show ────────────
      { category:'Sprzedaż', keywords:'sprzedaj kosmetyk, sprzedaż produktu ze sklepu, kasuj kosmetyk, klient kupuje produkt, zakup kosmetyku przy wizycie', answer:'Przy kasowaniu dodaj pozycję <b>Kosmetyk</b> — wybierz produkt z magazynu i wpisz ilość. System automatycznie odejmie stan (metoda FIFO) i doda sprzedaż produktu do raportu.' },
      { category:'Sprzedaż', keywords:'no show, klient nie przyszedł, absent, klient nie stawił się na wizycie, nieobecny klient', answer:'Wizytę klienta, który nie przyszedł, oznacz jako <b>No-show</b> przy edycji wizyty. Wizyty no-show nie trafiają do przychodów, ale pozostają w historii — ważne dla statystyk.' },
      { category:'Sprzedaż', keywords:'usuń sprzedaż, cofnij wizytę, anuluj transakcję, błąd przy kasowaniu, korekta sprzedaży', answer:'Sprzedaż możesz anulować wchodząc w szczegóły wizyty i klikając <b>Anuluj wizytę</b>. Anulowana wizyta nie wlicza się do przychodów. Jeśli nie możesz anulować — sprawdź uprawnienia swojej roli.' },

      // ── MAGAZYN — dodawanie produktów ────────────────────────
      { category:'Magazyn', keywords:'dodaj nowy produkt magazyn, nowa pozycja magazynowa, nowy kosmetyk w systemie, utwórz produkt, nie ma produktu na liście', answer:'Nowy produkt dodajesz w <b>Magazyn → Dodaj produkt</b>. Podaj nazwę, markę i jednostkę. Zacznij wpisywać — system podpowiada z <b>Słownika produktów</b>. Po dodaniu możesz od razu przyjąć pierwszą dostawę.' },
      { category:'Magazyn', keywords:'ile mam produktów łącznie, wartość magazynu, suma stanów, całkowity stan magazynowy', answer:'Łączny widok stanów masz w sekcji <b>Magazyn</b> — lista wszystkich aktywnych produktów z aktualnymi ilościami. Produkty poniżej minimum oznaczone są czerwonym kolorem.' },

      // ── ANALITYKA — koszty i wydruki ─────────────────────────
      { category:'Analityka', keywords:'wydrukuj raport, drukuj zestawienie, eksport pdf analityka, pdf z raportu, drukowanie danych', answer:'W widoku analitycznym kliknij ikonę 🖨️ lub przycisk <b>Drukuj</b>. Otworzy się podgląd wydruku — możesz drukować lub zapisać jako PDF. Działa w każdej przeglądarce.' },
      { category:'Analityka', keywords:'porównaj miesiące, porównanie z poprzednim miesiącem, czy wzrosły przychody, różnica miesiąc do miesiąca', answer:'W <b>Analityka → Podsumowanie M-c</b> widoczne jest porównanie z poprzednim miesiącem — wzrost lub spadek przychodów zaznaczony kolorem. Świetne do śledzenia trendu wzrostu.' },

      // ── USTAWIENIA — sesja, dostęp ───────────────────────────
      { category:'Ustawienia', keywords:'wyloguj się, wyjdź z systemu, zmień użytkownika, zakończ sesję, jak się wylogować', answer:'Aby się wylogować, kliknij swoje <b>imię lub ikonę użytkownika</b> w górnym rogu i wybierz <b>Wyloguj</b>. Sesja wygasa też automatycznie po <b>8 godzinach</b> nieaktywności — dla bezpieczeństwa.' },
      { category:'Ustawienia', keywords:'domena salonu, adres url systemu, jak wejść do systemu, link do estelio, adres strony', answer:'System Estelio dostępny jest pod adresem <b>estelio.com.pl</b>. Zaloguj się używając loginu i hasła właściciela. Działa w każdej przeglądarce — bez instalacji, na komputerze, tablecie i telefonie.' },
      { category:'Ustawienia', keywords:'powiadomienia w systemie, alerty, czy estelio wysyła sms, przypomnienie o wizycie', answer:'Estelio nie wysyła automatycznych SMS-ów do klientów — to moduł planowany. Emaile wysyłane są tylko przy zdarzeniach systemowych (rejestracja, reset hasła). SMS-y wysyłasz ręcznie z modułu Retencji/Urodzin.' },

      // ── OGÓLNE — pomoc i kontakt ──────────────────────────────
      { category:'Ogólne', keywords:'pomoc techniczna, kontakt estelio, mail wsparcie, napisz do estelio, helpdesk, support', answer:'Pomoc techniczna: <a href="mailto:kontakt@estelio.com.pl"><b>kontakt@estelio.com.pl</b></a>. Opisz dokładnie co się stało i na jakim widoku. Podaj nazwę salonu. Odpowiadamy jak najszybciej. 🌸' },
      { category:'Ogólne', keywords:'jakie emaile wysyła system, automatyczne powiadomienia email, kiedy dostanę email, wiadomości od estelio', answer:'System wysyła emaile automatycznie przy: zakupie (link aktywacyjny), rejestracji salonu (dane logowania), resecie hasła (jednorazowy link). Nadawca zawsze: <b>kontakt@estelio.com.pl</b>.' },
      { category:'Ogólne', keywords:'czy dane są bezpieczne, gdzie są moje dane, serwer polska, przechowywanie danych klientów', answer:'Dane przechowywane są na serwerach <b>w UE</b> (Hostinger). Połączenie chronione certyfikatem SSL. Codzienne automatyczne kopie zapasowe. Każdy salon widzi wyłącznie swoje dane.' },
      { category:'Ogólne', keywords:'nie pamiętam loginu, zapomniałem login, jaki jest mój login, jak się nazywa moje konto', answer:'Login właściciela ustalany jest podczas rejestracji salonu. Jeśli nie pamiętasz loginu — napisz do nas: <a href="mailto:kontakt@estelio.com.pl">kontakt@estelio.com.pl</a>, potwierdzimy go na podstawie adresu email rejestracji.' },
    ];

    ensureKbTable(() => {
      // Sprawdź ile jest już wpisów globalnych
      db.query(`SELECT COUNT(*) AS cnt FROM help_kb WHERE tenant_id = ?`, [GLOBAL_TENANT], (err, rows) => {
        if (err) return res.json({ status: 'error', message: 'Błąd bazy.' });
        const existing = rows[0].cnt;
        if (existing > 0 && !force) {
          return res.json({ status: 'error', message: `Baza już zawiera ${existing} wpisów. Użyj force:true aby nadpisać.` });
        }

        // Jeśli force — wyczyść istniejące globalne
        const doInsert = () => {
          const values = SEED.map(e => [GLOBAL_TENANT, e.keywords, e.answer, e.category]);
          db.query(
            `INSERT INTO help_kb (tenant_id, keywords, answer, category) VALUES ?`,
            [values],
            (err, result) => {
              if (err) return res.json({ status: 'error', message: 'Błąd zapisu: ' + err.message });
              res.json({ status: 'ok', inserted: result.affectedRows });
            }
          );
        };

        if (force && existing > 0) {
          db.query(`DELETE FROM help_kb WHERE tenant_id = ?`, [GLOBAL_TENANT], (err) => {
            if (err) return res.json({ status: 'error', message: 'Błąd czyszczenia.' });
            doInsert();
          });
        } else {
          doInsert();
        }
      });
    });
  });

  // DELETE /api/admin/help-kb/:id
  router.delete('/admin/help-kb/:id', requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.json({ status: 'error', message: 'Nieprawidłowe id.' });
    db.query(
      `DELETE FROM help_kb WHERE id = ? AND tenant_id = ?`,
      [id, GLOBAL_TENANT],
      (err, result) => {
        if (err) return res.json({ status: 'error', message: 'Błąd usunięcia.' });
        if (result.affectedRows === 0) return res.json({ status: 'error', message: 'Nie znaleziono wpisu.' });
        res.json({ status: 'ok' });
      }
    );
  });

  // ─── STATYSTYKI PREDEF ───────────────────────────────────────────────────
  router.get('/admin/predef/statystyki', requireAdmin, (req, res) => {
    const wyniki = {};
    // Salony z predef
    db.query(`SELECT COUNT(DISTINCT tenant_id) AS ile FROM Uslugi WHERE zrodlo = 'predef'`, (e, r) => {
      wyniki.salony_z_predef = r?.[0]?.ile || 0;
      // Salony bez predef (mają tylko ręczne lub brak)
      db.query(`SELECT COUNT(DISTINCT tenant_id) AS ile FROM Uslugi WHERE zrodlo = 'reczne'`, (e2, r2) => {
        wyniki.salony_tylko_reczne = r2?.[0]?.ile || 0;
        // Pominięcia
        db.query(`SELECT COUNT(*) AS ile FROM Predef_logi WHERE akcja = 'pominięto'`, (e3, r3) => {
          wyniki.pominięcia = r3?.[0]?.ile || 0;
          // Top kategorie
          db.query(`
            SELECT kategoria, COUNT(*) AS ile
            FROM Uslugi WHERE zrodlo = 'predef'
            GROUP BY kategoria ORDER BY ile DESC LIMIT 10
          `, (e4, r4) => {
            wyniki.top_kategorie = r4 || [];
            res.json({ status: 'success', ...wyniki });
          });
        });
      });
    });
  });

  // ─── PREDEFINIOWANE USŁUGI ────────────────────────────────────────────────
  router.post('/admin/predef/kategorie', requireAdmin, (req, res) => {
    const { nazwa, ikona = '💅' } = req.body;
    if (!nazwa) return res.status(400).json({ status: 'error', message: 'Pole nazwa jest wymagane.' });
    db.query('INSERT INTO Predef_kategorie (nazwa, ikona) VALUES (?, ?)', [nazwa, ikona], (err, result) => {
      if (err) return res.status(500).json({ status: 'error', message: err.message });
      res.json({ status: 'success', id: result.insertId });
    });
  });

  router.delete('/admin/predef/kategorie/:id', requireAdmin, (req, res) => {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ status: 'error', message: 'Nieprawidłowe id.' });
    db.query('DELETE FROM Predef_zabiegi WHERE kategoria_id = ?', [id], (err) => {
      if (err) return res.status(500).json({ status: 'error', message: err.message });
      db.query('DELETE FROM Predef_kategorie WHERE id = ?', [id], (err2) => {
        if (err2) return res.status(500).json({ status: 'error', message: err2.message });
        res.json({ status: 'success' });
      });
    });
  });

  router.post('/admin/predef/zabiegi', requireAdmin, (req, res) => {
    const { kategoria_id, nazwa, domyslna_cena = 0 } = req.body;
    if (!kategoria_id || !nazwa) return res.status(400).json({ status: 'error', message: 'Pola kategoria_id i nazwa są wymagane.' });
    db.query('INSERT INTO Predef_zabiegi (kategoria_id, nazwa, domyslna_cena) VALUES (?, ?, ?)',
      [kategoria_id, nazwa, domyslna_cena],
      (err, result) => {
        if (err) return res.status(500).json({ status: 'error', message: err.message });
        res.json({ status: 'success', id: result.insertId });
      }
    );
  });

  router.delete('/admin/predef/zabiegi/:id', requireAdmin, (req, res) => {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ status: 'error', message: 'Nieprawidłowe id.' });
    db.query('DELETE FROM Predef_zabiegi WHERE id = ?', [id], (err) => {
      if (err) return res.status(500).json({ status: 'error', message: err.message });
      res.json({ status: 'success' });
    });
  });

  // ─── Seria powitalna: czytanie i edycja treści z panelu (2026-10-18) ───────────────────────────
  // Treść domyślna leży w routes/maile-wprowadzajace-tresc.js; panel zapisuje nadpisania do bazy.
  // Panel NIE zmienia harmonogramu ani trybu wysyłki — tryb to zmienna środowiskowa, celowo poza UI.
  let serwisMaili = null;
  const maileWprow = () => {
    if (!serwisMaili) { serwisMaili = require('./maile-wprowadzajace')(db); serwisMaili.init().catch(() => {}); }
    return serwisMaili;
  };

  router.get('/admin/maile_wprow', requireAdmin, async (req, res) => {
    try {
      const m = maileWprow();
      const [seria, stat] = await Promise.all([m.wczytajSerie(), m.statystyki()]);
      const mapa = {}; (stat || []).forEach(s => { mapa[s.etap] = { ile: s.ile, ostatni: s.ostatni }; });
      return res.json({
        status: 'success',
        tryb: m._TRYB(),
        cutoff: m._CUTOFF,
        // adres podstawiany w polu wysyłki próbnej — skrzynka kontaktowa Estelio
        domyslny_email: String(process.env.ADMIN_EMAIL || process.env.SMTP_USER || '').replace(/^['"]|['"]$/g, ''),
        seria: seria.map((x, i) => ({ ...x, numer: i + 1, wyslane: mapa[x.etap] || { ile: 0, ostatni: null } })),  // numer tylko do listy w panelu — w mailu go nie ma
      });
    } catch (e) { return res.json({ status: 'error', message: e.message }); }
  });

  router.post('/admin/maile_wprow_zapisz', requireAdmin, async (req, res) => {
    const { etap, dane } = req.body || {};
    if (!etap || !dane || typeof dane !== 'object') return res.json({ status: 'error', message: 'Brak etapu albo treści.' });
    try {
      await maileWprow().zapiszTresc(etap, dane, 'admin');
      return res.json({ status: 'success', message: 'Treść zapisana. Obowiązuje od następnej wysyłki.' });
    } catch (e) { return res.json({ status: 'error', message: e.message }); }
  });

  router.post('/admin/maile_wprow_reset', requireAdmin, async (req, res) => {
    const { etap } = req.body || {};
    if (!etap) return res.json({ status: 'error', message: 'Brak etapu.' });
    try {
      const r = await maileWprow().przywrocDomyslne(etap);
      return res.json({ status: 'success', usunieta: !!r.usunieta, message: r.usunieta ? 'Wiadomość skasowana.' : 'Przywrócono treść domyślną z kodu.' });
    } catch (e) { return res.json({ status: 'error', message: e.message }); }
  });

  // Podgląd dokładnie takiego HTML-a, jaki pójdzie do klientki. `dane` (opcjonalne) = wersja
  // z edytora jeszcze niezapisana, żeby dało się podejrzeć zmianę przed zapisem.
  router.post('/admin/maile_wprow_podglad', requireAdmin, async (req, res) => {
    const { etap, dane } = req.body || {};
    try {
      const m = maileWprow();
      const seria = await m.wczytajSerie();
      const i = seria.findIndex(x => x.etap === etap);
      if (i < 0) return res.json({ status: 'error', message: 'Nieznany etap.' });
      const mail = dane && typeof dane === 'object' ? { ...seria[i], ...dane } : seria[i];
      const html = require('./mailer').zbudujMailWprowadzajacy({ nazwa_salonu: 'Salon Przykładowy', mail });
      return res.json({ status: 'success', html, temat: mail.temat });
    } catch (e) { return res.json({ status: 'error', message: e.message }); }
  });

  // Wysyłka próbna pod wskazany adres — działa niezależnie od trybu serii i niczego nie zapisuje
  // w historii wysyłek, więc nie zablokuje prawdziwej wiadomości dla salonu.
  router.post('/admin/maile_wprow_test', requireAdmin, async (req, res) => {
    const { etap, email, dane } = req.body || {};
    const adres = String(email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adres)) return res.json({ status: 'error', message: 'Podaj poprawny adres e-mail.' });
    try {
      const m = maileWprow();
      const seria = await m.wczytajSerie();
      const i = seria.findIndex(x => x.etap === etap);
      if (i < 0) return res.json({ status: 'error', message: 'Nieznany etap.' });
      const mail = dane && typeof dane === 'object' ? { ...seria[i], ...dane } : seria[i];
      try {
        const w = await require('./mailer').wyslijMailWprowadzajacy({ email: adres, nazwa_salonu: 'Salon Przykładowy', mail });
        await m.zapiszLog({ email: adres, etap, temat: mail.temat, rodzaj: 'proba', status: 'wyslany', smtp_id: w.messageId, smtp_odpowiedz: w.odpowiedz, kto: 'admin' });
        return res.json({ status: 'success', message: `Wysłano próbnie na ${adres}.` });
      } catch (e) {
        await m.zapiszLog({ email: adres, etap, temat: mail.temat, rodzaj: 'proba', status: 'blad', blad: e.message, kto: 'admin' });
        throw e;
      }
    } catch (e) { return res.json({ status: 'error', message: 'Błąd wysyłki: ' + e.message }); }
  });

  // ─── Dziennik wysyłek: dowód nadania na rozmowę z salonem ──────────────────────────────────────
  // Każda próba wysyłki (automat, ponowienie, próbka) z data, godzina, adresem i odpowiedzia serwera
  // pocztowego. To jest to, co pokazuje sie salonowi mowiacemu „nie dostalismy zadnego maila".
  router.get('/admin/maile_wprow_log', requireAdmin, async (req, res) => {
    try {
      const wiersze = await maileWprow().dziennik({ szukaj: req.query.szukaj, etap: req.query.etap, limit: req.query.limit });
      return res.json({ status: 'success', wiersze });
    } catch (e) { return res.json({ status: 'error', message: e.message }); }
  });

  // Ponowna wysyłka tej samej wiadomości do konkretnego salonu. Nie rusza historii pierwszej
  // wysyłki (ta zostaje jako dowód), a samo ponowienie tez ladu je w dzienniku.
  router.post('/admin/maile_wprow_ponow', requireAdmin, async (req, res) => {
    const { etap, tenant_id } = req.body || {};
    if (!etap || !tenant_id) return res.json({ status: 'error', message: 'Brak wiadomości albo salonu.' });
    try {
      const r = await maileWprow().wyslijPonownie(etap, tenant_id, 'admin');
      return res.json({ status: 'success', message: `Wysłano ponownie do ${r.nazwa_salonu || tenant_id} (${r.email}). Zapisane w dzienniku.`, ...r });
    } catch (e) { return res.json({ status: 'error', message: 'Nie wysłano: ' + e.message }); }
  });

  return router;
};
