// routes/rozliczenia.js — Rozliczenia ZA WYKONANIE: drugi model rozliczeń, obok domyślnego „za sprzedaż” (21.12.2026).
//
// Boczki rozliczają za sprzedaż (utarg idzie do sprzedawcy w dniu sprzedaży) i NIC tu dla nich się nie zmienia: cały moduł działa
// wyłącznie w salonie z włączonym dodatkiem `rozliczenia_wykonanie` (Administracja → Dodatki). Ambasada chce prowizję dla osoby,
// która wykonała zabieg, w dniu wykonania, od ceny faktycznie zapłaconej; pakiet dzielony po równo; kosmetyki osobno.
//
// Źródła „wykonania” w miesiącu:
//  1. sprzedaż zabiegu (wiersz Sprzedaz: nie kosmetyk, nie zwrot/0 zł, nie Ręczne/System) — osoba = sprzedawca, data sprzedaży,
//     kwota wiersza (po rabacie; z Portfela/Zadatku też); u Ambasady każda wizyta to osobna sprzedaż, więc to pokrywa większość;
//  2. zdjęcie zabiegu z pakietu sprzedanego w całości (Rozliczenia_Wykonania) — przycisk w karcie klientki: wykonawca, data, kwota =
//     kwota sprzedaży pakietu ÷ liczba zabiegów. Sprzedaż pakietu nie liczy się jako wykonanie dla sprzedającego.
// Grupy zabiegów per osoba (kreator) dzielą utarg na części (np. „Manicure hybrydowy + Utwardzenie żelem” osobno od reszty); stawki
// są opcjonalne. Stawki i kwoty prowizji widzi admin/megaadmin („właściciel”), manager tylko gdy włączono to w ustawieniach —
// serwer odcina te pola, nie tylko panel. Recepcja/kosmetolog: odmowa (kod ROLA).
'use strict';
const express = require('express');
const { makeZapiszLog } = require('./logi');

const FEATURE_KEY = 'rozliczenia_wykonanie';
const ROLE_RAPORT = new Set(['manager', 'admin', 'megaadmin']);
const ROLE_WLASCICIEL = new Set(['admin', 'megaadmin']);
const RE_JEDNOSTKI = /(?:pakiet|seria|karnet)\s*(\d{1,2})\b|(\d{1,2})\s*(?:zabieg(?:i|ów)?|x\b|szt\.?)/i;
const RE_SUFIKS = /\s*\[[^\]]*\]\s*$/;   // „[Rabat: -35 zł]”, „[🎂 Urodziny: -15%]” doklejane do wariantu przy sprzedaży

const s = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const n2 = (v) => Math.round((parseFloat(v) || 0) * 100) / 100;
const norm = (v) => String(v == null ? '' : v).replace(RE_SUFIKS, '').trim().toLowerCase().replace(/\s+/g, ' ');
const procentLubNull = (v) => { if (v === '' || v == null) return null; const p = parseFloat(String(v).replace(',', '.')); return Number.isFinite(p) && p >= 0 && p <= 100 ? Math.round(p * 100) / 100 : null; };

// „pakiet 10 zabiegów”, „seria 4 zabiegów”, „15x”, „3 szt” → liczba zabiegów; brak → null
function jednostkiZNazwy(tekst) {
  const m = RE_JEDNOSTKI.exec(String(tekst || '').replace(RE_SUFIKS, ''));
  if (!m) return null;
  const n = parseInt(m[1] || m[2], 10);
  return n >= 2 && n <= 60 ? n : null;
}

// Czy ta sprzedaż to pakiet sprzedany w całości (wg definicji z kreatora). Zwraca definicję albo null.
function czyPakiet(definicje, kategoria, wariant) {
  const k = norm(kategoria), w = norm(wariant);
  for (const d of definicje || []) {
    if (norm(d.kategoria) !== k) continue;
    const dw = norm(d.wariant);
    if (!dw || w === dw || w.includes(dw)) return d;
  }
  return null;
}

function czyKosmetyk(row) {
  const kat = String(row.kategoria_produktu || '').toLowerCase().trim();
  const nazwa = String(row.zabieg || '').toLowerCase().trim();
  return kat === 'kosmetyk' || kat === 'suplement' || nazwa.startsWith('kosmetyk:') || nazwa.startsWith('suplement:');
}

function dopasujGrupe(grupy, kategoria, wariant) {
  const k = norm(kategoria), w = norm(wariant);
  for (const g of grupy || []) {
    for (const p of g.pozycje || []) {
      if (norm(p.kategoria) !== k) continue;
      const pw = norm(p.wariant);
      if (!pw || w === pw || w.includes(pw)) return g;
    }
  }
  return null;
}

const osobyZ = (napis) => String(napis || '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean);

// Czysta funkcja raportu miesięcznego. sprzedaz = wiersze Sprzedaz z miesiąca, wykonania = wiersze Rozliczenia_Wykonania,
// konfig = { pracownicy: [{ pracownik, stawka_pozostale, stawka_kosmetyki, grupy: [{ nazwa, pozycje, stawka }] }], pakiety: [...] }.
function policzRaport({ sprzedaz, wykonania, konfig, widacProwizje }) {
  const def = (konfig && konfig.pracownicy) || [];
  const pakietyDef = (konfig && konfig.pakiety) || [];
  const osoby = {};
  const osoba = (imie) => {
    if (!osoby[imie]) {
      const k = def.find((p) => norm(p.pracownik) === norm(imie)) || { grupy: [], stawka_pozostale: null, stawka_kosmetyki: null };
      osoby[imie] = {
        imie, _k: k,
        grupy: (k.grupy || []).map((g) => ({ nazwa: g.nazwa, utarg: 0, n: 0, stawka: g.stawka == null ? null : Number(g.stawka) })),
        pozostale: { utarg: 0, n: 0, stawka: k.stawka_pozostale == null ? null : Number(k.stawka_pozostale) },
        kosmetyki: { utarg: 0, n: 0, stawka: k.stawka_kosmetyki == null ? null : Number(k.stawka_kosmetyki) },
        lista: [],
      };
    }
    return osoby[imie];
  };
  const dodajWykonanie = (imie, poz) => {
    const o = osoba(imie);
    const g = dopasujGrupe(o._k.grupy, poz.kategoria, poz.wariant);
    const cel = g ? o.grupy[o._k.grupy.indexOf(g)] : o.pozostale;
    cel.utarg = n2(cel.utarg + poz.kwota); cel.n += 1;
    o.lista.push({ ...poz, grupa: g ? g.nazwa : 'Pozostałe zabiegi' });
  };
  const pakiety = [];
  const pominiete = { zwroty: 0, zero: 0, reczne: 0, kosmetyki: 0 };

  for (const r of sprzedaz || []) {
    if (String(r.status || '').toUpperCase() === 'USUNIĘTY') continue;
    const kwota = parseFloat(r.kwota) || 0;
    const plat = String(r.platnosc || '').toLowerCase();
    if (plat.includes('ręczne') || plat.includes('reczne') || plat.includes('system')) { pominiete.reczne++; continue; }
    const sprzedawcy = osobyZ(r.sprzedawca);
    if (!sprzedawcy.length) sprzedawcy.push('Nieprzypisane');
    const data = String(r.data_sprzedazy || '').slice(0, 10);
    if (czyKosmetyk(r)) {
      if (kwota <= 0) { pominiete.zwroty++; continue; }
      pominiete.kosmetyki++;
      sprzedawcy.forEach((imie) => { const o = osoba(imie); o.kosmetyki.utarg = n2(o.kosmetyki.utarg + kwota / sprzedawcy.length); o.kosmetyki.n += 1; });
      continue;
    }
    if (kwota < 0) { pominiete.zwroty++; continue; }
    if (kwota === 0) { pominiete.zero++; continue; }
    const kategoria = r.zabieg, wariant = r.szczegoly;
    const d = czyPakiet(pakietyDef, kategoria, wariant);
    if (d) {
      pakiety.push({ sprzedaz_id: r.id, data, klient: r.klient, zabieg: `${s(kategoria, 120)}${wariant ? ' — ' + s(String(wariant).replace(RE_SUFIKS, ''), 120) : ''}`, kwota: n2(kwota), sprzedawca: r.sprzedawca || '', jednostki: Number(d.jednostki) || 1 });
      continue;
    }
    sprzedawcy.forEach((imie) => dodajWykonanie(imie, {
      data, klient: r.klient || '', kategoria, wariant: String(wariant || '').replace(RE_SUFIKS, ''), kwota: n2(kwota / sprzedawcy.length),
      zrodlo: 'sprzedaz', sprzedaz_id: r.id, platnosc: r.platnosc || '',
    }));
  }

  for (const w of wykonania || []) {
    if (w.usunieto) continue;
    const kwota = parseFloat(w.kwota) || 0;
    dodajWykonanie(w.wykonawca || 'Nieprzypisane', {
      data: String(w.data_wykonania || '').slice(0, 10), klient: w.klient || '', kategoria: w.kategoria, wariant: w.wariant || '', kwota: n2(kwota),
      zrodlo: 'pakiet', sprzedaz_id: w.sprzedaz_id, wykonanie_id: w.id, bez_prowizji: !!w.bez_prowizji, uwagi: w.uwagi || '',
    });
  }

  const prow = (utarg, stawka) => (stawka == null ? null : n2(utarg * stawka / 100));
  const wynik = Object.values(osoby).map((o) => {
    const grupy = o.grupy.map((g) => ({ nazwa: g.nazwa, utarg: g.utarg, n: g.n, stawka: g.stawka, prowizja: prow(g.utarg, g.stawka) }));
    const pozostale = { ...o.pozostale, prowizja: prow(o.pozostale.utarg, o.pozostale.stawka) };
    const kosmetyki = { ...o.kosmetyki, prowizja: prow(o.kosmetyki.utarg, o.kosmetyki.stawka) };
    // wpisy „bez prowizji” (poprawki z pakietu) liczą się do utargu listy, ale nie do prowizji — odejmujemy ich część
    const bezProwizji = o.lista.filter((x) => x.bez_prowizji);
    let korekta = 0;
    bezProwizji.forEach((x) => { const g = grupy.find((gg) => gg.nazwa === x.grupa); const st = g ? g.stawka : pozostale.stawka; if (st != null) korekta = n2(korekta + x.kwota * st / 100); });
    const zabiegi = n2(grupy.reduce((a, g) => a + g.utarg, 0) + pozostale.utarg);
    const prowizjaZabiegi = [...grupy.map((g) => g.prowizja), pozostale.prowizja].some((p) => p != null)
      ? n2(grupy.reduce((a, g) => a + (g.prowizja || 0), 0) + (pozostale.prowizja || 0) - korekta) : null;
    const prowizjaRazem = (prowizjaZabiegi == null && kosmetyki.prowizja == null) ? null : n2((prowizjaZabiegi || 0) + (kosmetyki.prowizja || 0));
    const lista = o.lista.sort((a, b) => String(b.data).localeCompare(String(a.data)));
    const wpis = { imie: o.imie, grupy, pozostale, kosmetyki, zabiegi, razem: n2(zabiegi + kosmetyki.utarg), n: lista.length, prowizja_zabiegi: prowizjaZabiegi, prowizja_razem: prowizjaRazem, lista };
    if (!widacProwizje) {
      wpis.grupy.forEach((g) => { delete g.stawka; delete g.prowizja; });
      delete wpis.pozostale.stawka; delete wpis.pozostale.prowizja; delete wpis.kosmetyki.stawka; delete wpis.kosmetyki.prowizja;
      delete wpis.prowizja_zabiegi; delete wpis.prowizja_razem;
    }
    return wpis;
  }).sort((a, b) => b.razem - a.razem || a.imie.localeCompare(b.imie, 'pl'));
  return { osoby: wynik, pakiety, pominiete, widacProwizje: !!widacProwizje };
}

module.exports = (db, opts = {}) => {
  const router = express.Router();
  const log = opts.log || console;
  const hasFeature = opts.hasFeature || require('./features').makeHasFeature(db);
  const zapiszLog = makeZapiszLog(db);
  const q = (sql, params = []) => new Promise((resolve, reject) => db.query(sql, params, (e, r) => (e ? reject(e) : resolve(r))));
  const KOL = ') DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
  const mk = (sql, nazwa) => db.query(sql, (e) => { if (e) log.error(`[rozliczenia] CREATE ${nazwa}:`, e.message); });

  mk(`CREATE TABLE IF NOT EXISTS Rozliczenia_Ustawienia (
      tenant_id VARCHAR(100) PRIMARY KEY,
      manager_widzi_prowizje TINYINT(1) NOT NULL DEFAULT 0,
      po_terminie_liczy TINYINT(1) NOT NULL DEFAULT 1,
      zmieniono DATETIME NULL, zmienil VARCHAR(100) NULL${KOL}`, 'Rozliczenia_Ustawienia');
  mk(`CREATE TABLE IF NOT EXISTS Rozliczenia_Pracownicy (
      id INT AUTO_INCREMENT PRIMARY KEY, tenant_id VARCHAR(100) NOT NULL, pracownik VARCHAR(100) NOT NULL,
      stawka_pozostale DECIMAL(5,2) NULL, stawka_kosmetyki DECIMAL(5,2) NULL,
      UNIQUE KEY uq_roz_prac (tenant_id, pracownik)${KOL}`, 'Rozliczenia_Pracownicy');
  mk(`CREATE TABLE IF NOT EXISTS Rozliczenia_Grupy (
      id INT AUTO_INCREMENT PRIMARY KEY, tenant_id VARCHAR(100) NOT NULL, pracownik VARCHAR(100) NOT NULL,
      nazwa VARCHAR(120) NOT NULL, pozycje TEXT NOT NULL, stawka DECIMAL(5,2) NULL, kolejnosc INT NOT NULL DEFAULT 0,
      INDEX idx_roz_grupy (tenant_id, pracownik)${KOL}`, 'Rozliczenia_Grupy');
  mk(`CREATE TABLE IF NOT EXISTS Rozliczenia_Pakiety (
      id INT AUTO_INCREMENT PRIMARY KEY, tenant_id VARCHAR(100) NOT NULL, kategoria VARCHAR(255) NOT NULL, wariant VARCHAR(255) NULL,
      jednostki INT NOT NULL DEFAULT 1, INDEX idx_roz_pak (tenant_id)${KOL}`, 'Rozliczenia_Pakiety');
  mk(`CREATE TABLE IF NOT EXISTS Rozliczenia_Wykonania (
      id INT AUTO_INCREMENT PRIMARY KEY, tenant_id VARCHAR(100) NOT NULL, data_wykonania DATE NOT NULL,
      id_klienta VARCHAR(50) NULL, klient VARCHAR(255) NULL, sprzedaz_id VARCHAR(50) NOT NULL,
      kategoria VARCHAR(255) NOT NULL, wariant VARCHAR(255) NULL, wykonawca VARCHAR(100) NOT NULL,
      kwota DECIMAL(10,2) NOT NULL DEFAULT 0, bez_prowizji TINYINT(1) NOT NULL DEFAULT 0, uwagi VARCHAR(300) NULL,
      utworzyl VARCHAR(100) NULL, utworzono DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      usunieto DATETIME NULL, usunal VARCHAR(100) NULL,
      INDEX idx_roz_wyk (tenant_id, data_wykonania), INDEX idx_roz_wyk_sprz (tenant_id, sprzedaz_id)${KOL}`, 'Rozliczenia_Wykonania');
  // Katalog Estelio+: 0 zł, widoczny dla każdego salonu; włącza manager+ w Administracja → Dodatki. Bez włączenia — nic się nie zmienia.
  db.query(`INSERT INTO Features_Catalog (feature_key, nazwa, opis, miesieczna_cena_grosze, status, sortowanie)
            VALUES (?, ?, ?, 0, 'AKTYWNY', 7) ON DUPLICATE KEY UPDATE feature_key = feature_key`,
    [FEATURE_KEY, 'Rozliczenia za wykonanie', 'Drugi model rozliczeń: prowizja dla osoby, która wykonała zabieg, w dniu wykonania, od ceny faktycznie zapłaconej. Pakiet sprzedany w całości dzieli się po równo na zabiegi zdejmowane w karcie klientki. Kreator grup zabiegów i stawek dla każdej osoby, kosmetyki osobno, raport miesięczny w Analizie. Salon bez tego dodatku rozlicza jak dotąd, za sprzedaż.'],
    (e) => { if (e) log.warn('[rozliczenia] seed Features_Catalog:', e.message); });

  const czyDodatek = (tenant) => new Promise((resolve) => hasFeature(tenant, FEATURE_KEY, (ok) => resolve(!!ok)));

  async function konfig(tenant_id) {
    const [u, pr, gr, pk] = await Promise.all([
      q(`SELECT manager_widzi_prowizje, po_terminie_liczy FROM Rozliczenia_Ustawienia WHERE tenant_id = ?`, [tenant_id]),
      q(`SELECT pracownik, stawka_pozostale, stawka_kosmetyki FROM Rozliczenia_Pracownicy WHERE tenant_id = ? ORDER BY pracownik`, [tenant_id]),
      q(`SELECT id, pracownik, nazwa, pozycje, stawka, kolejnosc FROM Rozliczenia_Grupy WHERE tenant_id = ? ORDER BY pracownik, kolejnosc, id`, [tenant_id]),
      q(`SELECT id, kategoria, wariant, jednostki FROM Rozliczenia_Pakiety WHERE tenant_id = ? ORDER BY kategoria, wariant`, [tenant_id]),
    ]);
    const ust = (u && u[0]) ? { manager_widzi_prowizje: !!u[0].manager_widzi_prowizje, po_terminie_liczy: !!u[0].po_terminie_liczy } : { manager_widzi_prowizje: false, po_terminie_liczy: true };
    const grupyWg = {};
    (gr || []).forEach((g) => {
      let poz = []; try { poz = JSON.parse(g.pozycje || '[]'); } catch (e) { poz = []; }
      (grupyWg[g.pracownik] = grupyWg[g.pracownik] || []).push({ id: g.id, nazwa: g.nazwa, pozycje: Array.isArray(poz) ? poz : [], stawka: g.stawka == null ? null : Number(g.stawka) });
    });
    const pracownicy = (pr || []).map((p) => ({ pracownik: p.pracownik, stawka_pozostale: p.stawka_pozostale == null ? null : Number(p.stawka_pozostale), stawka_kosmetyki: p.stawka_kosmetyki == null ? null : Number(p.stawka_kosmetyki), grupy: grupyWg[p.pracownik] || [] }));
    Object.keys(grupyWg).forEach((imie) => { if (!pracownicy.some((p) => p.pracownik === imie)) pracownicy.push({ pracownik: imie, stawka_pozostale: null, stawka_kosmetyki: null, grupy: grupyWg[imie] }); });
    return { ustawienia: ust, pracownicy, pakiety: (pk || []).map((p) => ({ id: p.id, kategoria: p.kategoria, wariant: p.wariant || '', jednostki: Number(p.jednostki) || 1 })) };
  }

  const bezStawek = (k) => ({ ...k, pracownicy: k.pracownicy.map((p) => ({ pracownik: p.pracownik, grupy: p.grupy.map((g) => ({ id: g.id, nazwa: g.nazwa, pozycje: g.pozycje })) })) });

  // ════════════════ Dyspozytor POST /api (action roz_*) — sesja i tenant sprawdzone w server.js ════════════════
  router.post('/rozliczenia', async (req, res) => {
    const d = req.body || {};
    const { action, tenant_id } = d;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id.' });
    const rola = s(d.rola, 50).toLowerCase();
    if (!ROLE_RAPORT.has(rola)) return res.json({ status: 'error', code: 'ROLA', message: 'Rozliczenia widzi manager albo administrator salonu.' });
    const kto = s(d.pracownik || d.user_log, 100) || 'nieznany';
    try {
      if (!(await czyDodatek(tenant_id))) return res.json({ status: 'error', code: 'DODATEK', message: 'Dodatek „Rozliczenia za wykonanie” jest wyłączony w tym salonie (Administracja → Dodatki).' });
      const k = await konfig(tenant_id);
      const wlasciciel = ROLE_WLASCICIEL.has(rola);
      const widacProwizje = wlasciciel || k.ustawienia.manager_widzi_prowizje;

      if (action === 'roz_konfig_get') {
        const [cennik, prac] = await Promise.all([
          q(`SELECT DISTINCT kategoria, wariant, cena FROM Uslugi WHERE tenant_id = ? ORDER BY kategoria, wariant`, [tenant_id]),
          q(`SELECT imie FROM Pracownicy WHERE tenant_id = ? ORDER BY imie`, [tenant_id]),
        ]);
        const cen = (cennik || []).map((c) => ({ kategoria: c.kategoria, wariant: c.wariant || '', cena: parseFloat(c.cena) || 0, jednostki: jednostkiZNazwy(`${c.kategoria} ${c.wariant || ''}`) }));
        return res.json({ status: 'success', konfig: widacProwizje ? k : bezStawek(k), cennik: cen, pracownicy_salonu: (prac || []).map((p) => String(p.imie || '').trim()).filter(Boolean), wlasciciel, widacProwizje });
      }

      if (action === 'roz_konfig_zapisz') {
        const stare = k;
        const wejscie = d.konfig && typeof d.konfig === 'object' ? d.konfig : {};
        const ust = wejscie.ustawienia || {};
        // widoczność prowizji dla managera zmienia tylko właściciel; „po terminie liczy” — każdy z dostępem do kreatora
        const mwp = wlasciciel ? (ust.manager_widzi_prowizje ? 1 : 0) : (stare.ustawienia.manager_widzi_prowizje ? 1 : 0);
        const ptl = ust.po_terminie_liczy === undefined ? (stare.ustawienia.po_terminie_liczy ? 1 : 0) : (ust.po_terminie_liczy ? 1 : 0);
        await q(`INSERT INTO Rozliczenia_Ustawienia (tenant_id, manager_widzi_prowizje, po_terminie_liczy, zmieniono, zmienil) VALUES (?, ?, ?, NOW(), ?)
                 ON DUPLICATE KEY UPDATE manager_widzi_prowizje = VALUES(manager_widzi_prowizje), po_terminie_liczy = VALUES(po_terminie_liczy), zmieniono = NOW(), zmienil = VALUES(zmienil)`, [tenant_id, mwp, ptl, kto]);
        const stawkiStare = {};
        stare.pracownicy.forEach((p) => { stawkiStare[p.pracownik] = { pozostale: p.stawka_pozostale, kosmetyki: p.stawka_kosmetyki, grupy: {} }; p.grupy.forEach((g) => { stawkiStare[p.pracownik].grupy[g.nazwa] = g.stawka; }); });
        const pracownicy = Array.isArray(wejscie.pracownicy) ? wejscie.pracownicy : [];
        if (pracownicy.length > 60) return res.json({ status: 'error', message: 'Za dużo osób w konfiguracji.' });
        await q(`DELETE FROM Rozliczenia_Grupy WHERE tenant_id = ?`, [tenant_id]);
        await q(`DELETE FROM Rozliczenia_Pracownicy WHERE tenant_id = ?`, [tenant_id]);
        for (const p of pracownicy) {
          const imie = s(p.pracownik, 100); if (!imie) continue;
          const st = stawkiStare[imie] || { pozostale: null, kosmetyki: null, grupy: {} };
          const stPoz = widacProwizje ? procentLubNull(p.stawka_pozostale) : st.pozostale;
          const stKos = widacProwizje ? procentLubNull(p.stawka_kosmetyki) : st.kosmetyki;
          await q(`INSERT INTO Rozliczenia_Pracownicy (tenant_id, pracownik, stawka_pozostale, stawka_kosmetyki) VALUES (?, ?, ?, ?)`, [tenant_id, imie, stPoz, stKos]);
          const grupy = Array.isArray(p.grupy) ? p.grupy.slice(0, 20) : [];
          for (let i = 0; i < grupy.length; i++) {
            const g = grupy[i] || {};
            const nazwa = s(g.nazwa, 120); if (!nazwa) continue;
            const pozycje = (Array.isArray(g.pozycje) ? g.pozycje : []).map((x) => ({ kategoria: s(x && x.kategoria, 255), wariant: s(x && x.wariant, 255) })).filter((x) => x.kategoria).slice(0, 60);
            const stawka = widacProwizje ? procentLubNull(g.stawka) : (st.grupy[nazwa] === undefined ? null : st.grupy[nazwa]);
            await q(`INSERT INTO Rozliczenia_Grupy (tenant_id, pracownik, nazwa, pozycje, stawka, kolejnosc) VALUES (?, ?, ?, ?, ?, ?)`, [tenant_id, imie, nazwa, JSON.stringify(pozycje), stawka, i]);
          }
        }
        const pakiety = Array.isArray(wejscie.pakiety) ? wejscie.pakiety.slice(0, 200) : [];
        await q(`DELETE FROM Rozliczenia_Pakiety WHERE tenant_id = ?`, [tenant_id]);
        for (const p of pakiety) {
          const kat = s(p.kategoria, 255); const jed = parseInt(p.jednostki, 10);
          if (!kat || !(jed >= 2 && jed <= 60)) continue;
          await q(`INSERT INTO Rozliczenia_Pakiety (tenant_id, kategoria, wariant, jednostki) VALUES (?, ?, ?, ?)`, [tenant_id, kat, s(p.wariant, 255) || null, jed]);
        }
        zapiszLog(tenant_id, 'ROZLICZENIA — KONFIGURACJA', kto, `osób: ${pracownicy.length}, pakietów: ${pakiety.length}${wlasciciel ? '' : ' (bez zmiany stawek)'}`);
        const nowy = await konfig(tenant_id);
        return res.json({ status: 'success', konfig: widacProwizje ? nowy : bezStawek(nowy), message: 'Zapisano rozliczenia.' });
      }

      if (action === 'roz_pakiety_klienta') {
        const idk = s(d.id_klienta, 50), nazwa = s(d.klient, 255);
        if (!idk && !nazwa) return res.json({ status: 'error', message: 'Wskaż klientkę.' });
        const rows = await q(idk
          ? `SELECT id, data_sprzedazy, klient, zabieg, szczegoly, sprzedawca, kwota, platnosc, status, data_waznosci, karnet_zamkniety_w FROM Sprzedaz WHERE tenant_id = ? AND id_klienta = ? AND COALESCE(status, '') != 'USUNIĘTY' AND kwota > 0 ORDER BY data_sprzedazy DESC LIMIT 300`
          : `SELECT id, data_sprzedazy, klient, zabieg, szczegoly, sprzedawca, kwota, platnosc, status, data_waznosci, karnet_zamkniety_w FROM Sprzedaz WHERE tenant_id = ? AND LOWER(klient) = LOWER(?) AND COALESCE(status, '') != 'USUNIĘTY' AND kwota > 0 ORDER BY data_sprzedazy DESC LIMIT 300`,
          [tenant_id, idk || nazwa]);
        const pak = (rows || []).map((r) => ({ r, def: czyPakiet(k.pakiety, r.zabieg, r.szczegoly) })).filter((x) => x.def);
        const ids = pak.map((x) => x.r.id);
        const uzyte = ids.length ? await q(`SELECT sprzedaz_id, COUNT(*) AS n FROM Rozliczenia_Wykonania WHERE tenant_id = ? AND usunieto IS NULL AND sprzedaz_id IN (?) GROUP BY sprzedaz_id`, [tenant_id, ids]) : [];
        const uz = {}; (uzyte || []).forEach((u) => { uz[u.sprzedaz_id] = Number(u.n) || 0; });
        const pakiety = pak.map(({ r, def }) => {
          const jednostki = Number(def.jednostki) || 1; const wykorzystane = uz[r.id] || 0;
          return { sprzedaz_id: r.id, data_sprzedazy: String(r.data_sprzedazy || '').slice(0, 10), kategoria: r.zabieg, wariant: String(r.szczegoly || '').replace(RE_SUFIKS, ''), kwota: n2(r.kwota), sprzedawca: r.sprzedawca || '', jednostki, wykorzystane, pozostalo: Math.max(0, jednostki - wykorzystane), kwota_na_zabieg: n2((parseFloat(r.kwota) || 0) / jednostki), data_waznosci: r.data_waznosci ? String(r.data_waznosci).slice(0, 10) : null, zamkniety: !!r.karnet_zamkniety_w };
        });
        const wyk = await q(idk
          ? `SELECT id, data_wykonania, sprzedaz_id, kategoria, wariant, wykonawca, kwota, bez_prowizji, uwagi, utworzyl FROM Rozliczenia_Wykonania WHERE tenant_id = ? AND id_klienta = ? AND usunieto IS NULL ORDER BY data_wykonania DESC, id DESC LIMIT 100`
          : `SELECT id, data_wykonania, sprzedaz_id, kategoria, wariant, wykonawca, kwota, bez_prowizji, uwagi, utworzyl FROM Rozliczenia_Wykonania WHERE tenant_id = ? AND LOWER(klient) = LOWER(?) AND usunieto IS NULL ORDER BY data_wykonania DESC, id DESC LIMIT 100`,
          [tenant_id, idk || nazwa]);
        return res.json({ status: 'success', pakiety, wykonania: (wyk || []).map((w) => ({ ...w, data_wykonania: String(w.data_wykonania || '').slice(0, 10), kwota: n2(w.kwota), bez_prowizji: !!w.bez_prowizji })), po_terminie_liczy: k.ustawienia.po_terminie_liczy });
      }

      if (action === 'roz_wykonanie_dodaj') {
        const sprzedaz_id = s(d.sprzedaz_id, 50), wykonawca = s(d.wykonawca, 100), data = s(d.data, 10);
        if (!sprzedaz_id || !wykonawca) return res.json({ status: 'error', message: 'Wskaż pakiet i osobę wykonującą.' });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.json({ status: 'error', message: 'Podaj datę wykonania.' });
        const rows = await q(`SELECT id, id_klienta, klient, zabieg, szczegoly, kwota, status FROM Sprzedaz WHERE tenant_id = ? AND id = ? LIMIT 1`, [tenant_id, sprzedaz_id]);
        if (!rows || !rows.length || String(rows[0].status || '').toUpperCase() === 'USUNIĘTY') return res.json({ status: 'error', message: 'Nie ma takiej sprzedaży pakietu.' });
        const r = rows[0];
        const def = czyPakiet(k.pakiety, r.zabieg, r.szczegoly);
        if (!def) return res.json({ status: 'error', message: 'Ta sprzedaż nie jest pakietem według kreatora rozliczeń.' });
        const jednostki = Number(def.jednostki) || 1;
        const u = await q(`SELECT COUNT(*) AS n FROM Rozliczenia_Wykonania WHERE tenant_id = ? AND sprzedaz_id = ? AND usunieto IS NULL`, [tenant_id, sprzedaz_id]);
        const wykorzystane = (u && u[0] && Number(u[0].n)) || 0;
        if (wykorzystane >= jednostki && !d.ponad_plan) return res.json({ status: 'error', code: 'PAKIET_WYKORZYSTANY', message: `Ten pakiet ma już zdjęte wszystkie ${jednostki} zabiegi.` });
        const bez = d.bez_prowizji ? 1 : 0;
        const kwota = bez ? 0 : n2((parseFloat(r.kwota) || 0) / jednostki);
        const ins = await q(`INSERT INTO Rozliczenia_Wykonania (tenant_id, data_wykonania, id_klienta, klient, sprzedaz_id, kategoria, wariant, wykonawca, kwota, bez_prowizji, uwagi, utworzyl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [tenant_id, data, r.id_klienta || null, r.klient || null, sprzedaz_id, s(r.zabieg, 255), s(String(r.szczegoly || '').replace(RE_SUFIKS, ''), 255) || null, wykonawca, kwota, bez, s(d.uwagi, 300) || null, kto]);
        zapiszLog(tenant_id, 'ZDJĘCIE ZABIEGU Z PAKIETU', kto, `Klient: ${r.klient} | ${r.zabieg}${r.szczegoly ? ' — ' + String(r.szczegoly).replace(RE_SUFIKS, '') : ''} | wykonał(a): ${wykonawca} | ${data} | ${wykorzystane + 1}/${jednostki}${bez ? ' | bez prowizji' : ''}`);
        return res.json({ status: 'success', id: ins.insertId, kwota, wykorzystane: wykorzystane + 1, jednostki, message: `Zdjęto zabieg ${wykorzystane + 1} z ${jednostki}.` });
      }

      if (action === 'roz_wykonanie_usun') {
        const id = parseInt(d.id, 10);
        if (!id) return res.json({ status: 'error', message: 'Brak numeru wpisu.' });
        const r = await q(`UPDATE Rozliczenia_Wykonania SET usunieto = NOW(), usunal = ? WHERE tenant_id = ? AND id = ? AND usunieto IS NULL`, [kto, tenant_id, id]);
        if (!r || !r.affectedRows) return res.json({ status: 'error', message: 'Nie ma takiego wpisu.' });
        zapiszLog(tenant_id, 'ZDJĘCIE ZABIEGU Z PAKIETU', kto, `cofnięcie wpisu #${id}`);
        return res.json({ status: 'success' });
      }

      if (action === 'roz_raport') {
        const miesiac = s(d.miesiac, 7);
        if (!/^\d{4}-\d{2}$/.test(miesiac)) return res.json({ status: 'error', message: 'Podaj miesiąc (RRRR-MM).' });
        const [sprzedaz, wykonania] = await Promise.all([
          q(`SELECT id, data_sprzedazy, klient, zabieg, szczegoly, sprzedawca, kwota, platnosc, status, kategoria_produktu FROM Sprzedaz WHERE tenant_id = ? AND DATE_FORMAT(data_sprzedazy, '%Y-%m') = ? ORDER BY data_sprzedazy`, [tenant_id, miesiac]),
          q(`SELECT id, data_wykonania, id_klienta, klient, sprzedaz_id, kategoria, wariant, wykonawca, kwota, bez_prowizji, uwagi, usunieto FROM Rozliczenia_Wykonania WHERE tenant_id = ? AND DATE_FORMAT(data_wykonania, '%Y-%m') = ? AND usunieto IS NULL ORDER BY data_wykonania`, [tenant_id, miesiac]),
        ]);
        const raport = policzRaport({ sprzedaz: sprzedaz || [], wykonania: wykonania || [], konfig: k, widacProwizje });
        return res.json({ status: 'success', miesiac, ...raport, wlasciciel });
      }

      return res.json({ status: 'error', message: 'Nieznana akcja rozliczeń: ' + action });
    } catch (e) {
      log.error('[rozliczenia]', action, e.message);
      return res.json({ status: 'error', message: 'Nie udało się przetworzyć. Spróbuj ponownie.' });
    }
  });

  router._const = { FEATURE_KEY };
  return router;
};

module.exports.FEATURE_KEY = FEATURE_KEY;
module.exports.jednostkiZNazwy = jednostkiZNazwy;
module.exports.czyPakiet = czyPakiet;
module.exports.czyKosmetyk = czyKosmetyk;
module.exports.dopasujGrupe = dopasujGrupe;
module.exports.policzRaport = policzRaport;
