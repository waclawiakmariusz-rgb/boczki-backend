// routes/archiwum-obrotu.js — Archiwalny obrót (11.12.2026, właściciel: „chcę mieć możliwość wpisywania archiwalnego obrotu
// dziennego i miesięcznego dla salonów, które dopiero wdrażają Estelio, a chcą mieć uzupełnione dane z innych miesięcy”).
//
// Salon wpisuje w Analizie (chip „Dodaj archiwalne”) kwotę z poprzednich miesięcy: SUMĘ całego miesiąca albo kwoty na konkretne
// DNI — gdy są dni, suma liczy się z nich. Bez form płatności, bez podziału na zabiegi i kosmetyki: liczy się sama kwota.
// Kwoty doliczają się do obrotu w Analizie → Miesiąc (razem z wykresem dziennym) i → Rok (tabela miesięcy, ranking).
//
// Tabela Analiza_Archiwum: wiersz z dzien = 0 to suma miesiąca, wiersze z dzien 1–31 to konkretne dni. Nigdy jedno i drugie —
// zapis miesiąca zastępuje poprzedni wpis w całości (w transakcji). UNIQUE (tenant_id, miesiac, dzien) pilnuje tego w bazie.
//
// GET  /api/archiwum?action=arch_lista   — wpisane miesiące (manager/admin/megaadmin)
// POST arch_zapisz { miesiac, suma, dni: { "1": kwota, ... } } — zapis miesiąca; puste = usunięcie (rejestracja w server.js)
'use strict';
const express = require('express');
const { randomUUID } = require('crypto');

const ROLE_ZARZADZANIA = new Set(['admin', 'megaadmin', 'manager']);
const RE_MIESIAC = /^\d{4}-(0[1-9]|1[0-2])$/;
const dniWMiesiacu = (mc) => { const [r, m] = mc.split('-').map(Number); return new Date(Date.UTC(r, m, 0)).getUTCDate(); };
const biezacyMiesiac = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
const kwotaZ = (v) => { const n = Math.round((parseFloat(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.')) || 0) * 100) / 100; return n > 0 && isFinite(n) ? n : 0; };   // „1 234,50” → 1234.5
const zaokr = (n) => Math.round((Number(n) || 0) * 100) / 100;
const zl = (n) => zaokr(n).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' zł';
const MIESIACE_PL = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
const nazwaMiesiaca = (mc) => `${MIESIACE_PL[Number(mc.slice(5, 7)) - 1]} ${mc.slice(0, 4)}`;

function zapytaj(db, sql, params = []) { return new Promise((resolve, reject) => db.query(sql, params, (e, r) => (e ? reject(e) : resolve(r)))); }

/** Jeden miesiąc → { tryb: 'miesiac' | 'dni' | null, suma, dni: { 'YYYY-MM-DD': kwota } }. Callback, bo analityka pisze callbackami; błąd bazy = pusto. */
function miesiac(db, tenant_id, mc, cb) {
  db.query(`SELECT dzien, kwota FROM Analiza_Archiwum WHERE tenant_id = ? AND miesiac = ?`, [tenant_id, mc], (err, rows) => {
    const w = { tryb: null, suma: 0, dni: {} };
    if (err || !rows || !rows.length) return cb(w);
    for (const r of rows) {
      const k = parseFloat(r.kwota) || 0;
      if (Number(r.dzien) === 0) { w.tryb = 'miesiac'; w.suma += k; }
      else { w.tryb = 'dni'; w.dni[`${mc}-${String(r.dzien).padStart(2, '0')}`] = k; w.suma += k; }
    }
    w.suma = zaokr(w.suma);
    cb(w);
  });
}

/** Kilka miesięcy naraz → { 'YYYY-MM': wynik jak z miesiac() } — raport miesiąca potrzebuje też miesiąca porównawczego. */
function wieleMiesiecy(db, tenant_id, lista, cb) {
  const mce = [...new Set((lista || []).filter(Boolean))];
  const wynik = {};
  const krok = (i) => { if (i >= mce.length) return cb(wynik); miesiac(db, tenant_id, mce[i], (w) => { wynik[mce[i]] = w; krok(i + 1); }); };
  krok(0);
}

/** Rok → { '05': kwota, '06': kwota } tylko dla miesięcy z wpisem. */
async function rokAsync(db, tenant_id, rok) {
  const rows = await zapytaj(db, `SELECT miesiac, SUM(kwota) AS suma FROM Analiza_Archiwum WHERE tenant_id = ? AND miesiac LIKE ? GROUP BY miesiac`, [tenant_id, String(rok).slice(0, 4) + '-%']).catch(() => []);
  const w = {};
  for (const r of rows || []) w[String(r.miesiac).slice(5, 7)] = zaokr(r.suma);
  return w;
}

/** Miesiące z wpisem (do listy miesięcy w Analizie → Miesiąc, żeby archiwalny maj dało się wybrać). */
function miesiace(db, tenant_id, cb) {
  db.query(`SELECT DISTINCT miesiac FROM Analiza_Archiwum WHERE tenant_id = ?`, [tenant_id], (err, rows) => cb(err ? [] : (rows || []).map((r) => String(r.miesiac))));
}

module.exports = (db) => {
  const router = express.Router();
  const q = (sql, params = []) => zapytaj(db, sql, params);

  db.query(`CREATE TABLE IF NOT EXISTS Analiza_Archiwum (
      id INT AUTO_INCREMENT PRIMARY KEY,
      tenant_id VARCHAR(100) NOT NULL,
      miesiac CHAR(7) NOT NULL,
      dzien TINYINT NOT NULL DEFAULT 0,
      kwota DECIMAL(12,2) NOT NULL DEFAULT 0,
      zmienil VARCHAR(100) NULL,
      zmieniono DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_arch (tenant_id, miesiac, dzien)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`, (err) => { if (err) console.error('[archiwum-obrotu] CREATE TABLE Analiza_Archiwum:', err.message); });

  const log = (tenant_id, kto, opis) => q(`INSERT INTO Logi (id, tenant_id, data_zdarzenia, pracownik, akcja, modul, opis) VALUES (?, ?, NOW(), ?, 'ANALIZA: ARCHIWALNY OBRÓT', 'SYSTEM', ?)`, [randomUUID(), tenant_id, kto || 'System', opis]).catch(() => {});
  const rolaOsoby = async (tenant_id, kto) => { const rows = await q(`SELECT rola FROM Użytkownicy WHERE tenant_id = ? AND TRIM(imie_login) = TRIM(?) LIMIT 1`, [tenant_id, kto]); return rows && rows[0] ? String(rows[0].rola || '').toLowerCase().trim() : ''; };
  const transakcja = (kroki) => new Promise((resolve, reject) => db.getConnection((e, conn) => {
    if (e) return reject(e);
    conn.beginTransaction(async (e2) => {
      if (e2) { conn.release(); return reject(e2); }
      const qc = (s, p) => new Promise((ok, zle) => conn.query(s, p, (x, r) => (x ? zle(x) : ok(r))));
      try { await kroki(qc); conn.commit((e3) => { if (e3) conn.rollback(() => { conn.release(); reject(e3); }); else { conn.release(); resolve(); } }); }
      catch (e4) { conn.rollback(() => { conn.release(); reject(e4); }); }
    });
  }));

  router.get('/archiwum', (req, res) => {
    const tenant_id = req.query.tenant_id, action = req.query.action, kto = String(req.query.user_log || '').trim();
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    if (action !== 'arch_lista') return res.json({ status: 'error', message: 'Nieznana akcja' });
    (async () => {
      const rola = kto ? await rolaOsoby(tenant_id, kto) : '';
      if (!ROLE_ZARZADZANIA.has(rola)) return res.json({ status: 'error', message: 'Archiwalny obrót może wpisywać manager lub administrator.' });
      const rows = await q(`SELECT miesiac, dzien, kwota, zmienil, DATE_FORMAT(zmieniono, '%d.%m.%Y %H:%i') AS zmieniono FROM Analiza_Archiwum WHERE tenant_id = ? ORDER BY miesiac DESC, dzien`, [tenant_id]);
      const mapa = {};
      for (const r of rows || []) {
        const mc = String(r.miesiac);
        const m = mapa[mc] || (mapa[mc] = { miesiac: mc, nazwa: nazwaMiesiaca(mc), tryb: 'miesiac', suma: 0, dni: {}, zmienil: r.zmienil || '', zmieniono: r.zmieniono || '' });
        const k = parseFloat(r.kwota) || 0;
        if (Number(r.dzien) === 0) m.suma += k; else { m.tryb = 'dni'; m.dni[Number(r.dzien)] = k; m.suma += k; }
      }
      const lista = Object.values(mapa).map((m) => ({ ...m, suma: zaokr(m.suma), liczba_dni: Object.keys(m.dni).length }));
      return res.json({ status: 'success', miesiace: lista, biezacy: biezacyMiesiac() });
    })().catch((err) => res.json({ status: 'error', message: err.message }));
  });

  router.post('/archiwum', (req, res) => {
    const d = req.body || {};
    const tenant_id = d.tenant_id, kto = String(d.user_log || d.pracownik || '').trim();
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id' });
    if (d.action !== 'arch_zapisz') return res.json({ status: 'error', message: 'Nieznana akcja' });
    (async () => {
      const rola = kto ? await rolaOsoby(tenant_id, kto) : '';
      if (!ROLE_ZARZADZANIA.has(rola)) throw 'Archiwalny obrót może wpisywać manager lub administrator.';
      const mc = String(d.miesiac || '').slice(0, 7);
      if (!RE_MIESIAC.test(mc)) throw 'Podaj miesiąc w formacie RRRR-MM.';
      if (mc > biezacyMiesiac()) throw 'Archiwalny obrót można wpisać tylko za miesiące do bieżącego włącznie.';
      const ileDni = dniWMiesiacu(mc);
      const dni = {};
      const zrodlo = d.dni && typeof d.dni === 'object' ? d.dni : {};
      for (const [k, v] of Object.entries(zrodlo)) { const n = Number(k); const kw = kwotaZ(v); if (Number.isInteger(n) && n >= 1 && n <= ileDni && kw > 0) dni[n] = kw; }
      const sumaMiesiaca = kwotaZ(d.suma);
      const liczbaDni = Object.keys(dni).length;
      const tryb = liczbaDni ? 'dni' : sumaMiesiaca > 0 ? 'miesiac' : 'brak';   // dni mają pierwszeństwo: wpisana suma znika, liczy się z dni
      const suma = zaokr(tryb === 'dni' ? Object.values(dni).reduce((s, x) => s + x, 0) : sumaMiesiaca);
      if (suma > 99999999) throw 'Kwota jest za duża.';
      await transakcja(async (qc) => {
        await qc(`DELETE FROM Analiza_Archiwum WHERE tenant_id = ? AND miesiac = ?`, [tenant_id, mc]);
        if (tryb === 'miesiac') await qc(`INSERT INTO Analiza_Archiwum (tenant_id, miesiac, dzien, kwota, zmienil) VALUES (?, ?, 0, ?, ?)`, [tenant_id, mc, suma, kto]);
        if (tryb === 'dni') for (const [dz, kw] of Object.entries(dni)) await qc(`INSERT INTO Analiza_Archiwum (tenant_id, miesiac, dzien, kwota, zmienil) VALUES (?, ?, ?, ?, ?)`, [tenant_id, mc, Number(dz), kw, kto]);
      });
      const nazwa = nazwaMiesiaca(mc);
      const zdanie = tryb === 'brak' ? `Użytkownik ${kto} usunął archiwalny obrót za ${nazwa}.`
        : tryb === 'dni' ? `Użytkownik ${kto} wpisał archiwalny obrót za ${nazwa}: ${zl(suma)} rozpisane na ${liczbaDni} ${liczbaDni === 1 ? 'dzień' : 'dni'}.`
        : `Użytkownik ${kto} wpisał archiwalny obrót za ${nazwa}: ${zl(suma)} jako sumę całego miesiąca.`;
      await log(tenant_id, kto, zdanie);
      const message = tryb === 'brak' ? `Usunięto archiwalny obrót za ${nazwa}.` : `Zapisano ${zl(suma)} za ${nazwa}${tryb === 'dni' ? ` (z ${liczbaDni} dni)` : ' (suma miesiąca)'}.`;
      return res.json({ status: 'success', miesiac: mc, tryb, suma, liczba_dni: liczbaDni, message });
    })().catch((err) => res.json({ status: 'error', message: typeof err === 'string' ? err : err.message }));
  });

  return router;
};

module.exports.miesiac = miesiac;
module.exports.wieleMiesiecy = wieleMiesiecy;
module.exports.rokAsync = rokAsync;
module.exports.miesiace = miesiace;
module.exports.nazwaMiesiaca = nazwaMiesiaca;
module.exports.ROLE_ZARZADZANIA = ROLE_ZARZADZANIA;
