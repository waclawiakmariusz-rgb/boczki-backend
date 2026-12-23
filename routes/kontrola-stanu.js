// routes/kontrola-stanu.js — Kontrola stanu: historia ruchów każdego produktu w Magazynie (23.12.2026, prośba właściciela po analizie
// Vagheggi BALANCE u Boczków: „taki moduł kontroli stanu, żeby widzieli to w taki sam sposób dla każdego produktu”).
//
// Nic nowego nie zapisujemy. Historia składa się z tego, co już jest w bazie:
//  • Dziennik (Logi): PRZYJĘCIE TOWARU „<nazwa> (N szt.) [kat]”, EDYCJA PRODUKTU „<nazwa>: Ilość: a -> b | Nazwa: stara -> nowa | …”,
//    SPRZEDAŻ DETAL „<nazwa>: [ID:partia -N] …”, PRZYWRÓCENIE STANU „<nazwa>: +N szt. (partia ID:…)”, MAGAZYN UPDATE/INWENTARYZACJA
//    „<nazwa> (Stan: a -> b)”, EDYCJA KOSMETYKU „<nazwa> -> <nazwa> (cena zł)”, ARCHIWIZACJA/PRZYWRÓCENIE; starsze wpisy mają akcję SYSTEM
//    w tych samych formatach, więc rozpoznajemy po treści, nie po akcji;
//  • Sprzedaż: wiersze „Kosmetyk: <nazwa>” / „Suplement: <nazwa>” dają klientkę, kwotę i formę płatności do wpisu sprzedaży;
//  • Magazyn: stan dziś i partie — kotwica. Gdy suma ruchów nie schodzi się ze stanem, karta mówi to wprost („różnica niewyjaśniona”).
// Zmiany nazwy produktu śledzimy po wpisie „Nazwa: stara -> nowa”, więc historia idzie za produktem mimo literówek poprawianych po drodze.
// Widoczność: każda zalogowana osoba salonu, TAKŻE RECEPCJA (decyzja właściciela 23.12.2026: „do tego ma też mieć dostęp recepcja”) —
// to te same dane, które recepcja widzi w Magazynie, Sprzedaży i Dzienniku, tylko poukładane. Dla każdego salonu, bez dodatku.
'use strict';
const express = require('express');

const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const n3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const norm = (t) => String(t == null ? '' : t).toLowerCase().replace(/\s+/g, ' ').trim();
const s = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RE_PREFIKS = /^(?:kosmetyk|suplement)\s*:\s*/i;
const RE_SZT = /(\d+(?:[.,]\d+)?)\s*szt/i;
const RE_NAZWA = /Nazwa:\s*(.+?)\s*->\s*(.+?)(?=\s*\|\s*[A-ZŁŚŻŹĆŃÓĘĄ][a-ząęółśżźćń]*:|$)/;
const RE_ILOSC = /Ilość:\s*(-?\d+(?:[.,]\d+)?)\s*->\s*(-?\d+(?:[.,]\d+)?)/;
const RE_POWOD = /\|\s*Powód:\s*([^|]+?)\s*$/;
const RE_PARTIE = /\[ID:([^\]\s]+)\s+-(\d+(?:[.,]\d+)?)\]/g;

// Wszystkie nazwy, pod którymi produkt występował (łańcuch „Nazwa: stara -> nowa” prowadzący do nazwy bieżącej).
function nazwyProduktu(nazwa, wpisyZmianNazwy) {
  const zbior = new Set([norm(nazwa)]);
  const pary = (wpisyZmianNazwy || []).map((w) => RE_NAZWA.exec(String(w.opis || ''))).filter(Boolean).map((m) => [norm(m[1]), norm(m[2])]);
  for (let i = 0; i < 10; i++) {
    let dodano = false;
    for (const [stara, nowa] of pary) if (zbior.has(nowa) && stara && !zbior.has(stara)) { zbior.add(stara); dodano = true; }
    if (!dodano) break;
  }
  return [...zbior];
}

// Wzorzec LIKE dla nazwy: odstępy zamienione na %, bo w bazie nazwa bywa wpisana z podwójną spacją albo spacją na końcu
// („Flerage Zestaw  Vitamic…”), a nazwy porównujemy po sprowadzeniu odstępów do jednej spacji. Znaki % _ \ z nazwy są cytowane.
function wzorzecLike(nazwa) {
  return '%' + norm(nazwa).split(' ').map((x) => x.replace(/[\\%_]/g, '\\$&')).join('%') + '%';
}

// Która ze znanych nazw stoi na początku opisu (najdłuższe dopasowanie), i co jest dalej. Odstępy w opisie mogą być wielokrotne,
// dlatego nazwę dopasowujemy wyrażeniem z \s+ między słowami, a resztę tniemy z oryginalnego opisu (nie po długości nazwy).
const RE_NAZW = new Map();
function odetnijNazwe(opis, nazwy) {
  let best = null;
  for (const n of nazwy) {
    if (!n) continue;
    let re = RE_NAZW.get(n);
    if (!re) { re = new RegExp('^\\s*' + n.split(' ').map(esc).join('\\s+'), 'i'); if (RE_NAZW.size < 5000) RE_NAZW.set(n, re); }
    const m = re.exec(String(opis));
    if (m && (!best || n.length > best.nazwa.length)) best = { nazwa: n, reszta: String(opis).slice(m[0].length).trim() };
  }
  return best;
}

// Klasyfikacja jednego wpisu Dziennika → ruch (albo null, gdy to nie ruch tego produktu).
function ruchZWpisu(w, nazwy) {
  const akcja = String(w.akcja || '').toUpperCase().trim();
  const opis = String(w.opis || '');
  const kiedy = String(w.data_zdarzenia || '').slice(0, 19);
  const kto = String(w.pracownik || '') || '—';
  const baza = { kiedy, kto, akcja };
  // „<stara> -> <nowa> (cena zł)” — cennik kosmetyków (EDYCJA KOSMETYKU / SYSTEM): nazwa może stać przed strzałką albo po niej
  const mc = /^(.+?)\s*->\s*(.+?)\s*\((\d+(?:[.,]\d+)?)\s*zł\)\s*$/.exec(opis);
  if (mc && (nazwy.includes(norm(mc[1])) || nazwy.includes(norm(mc[2])))) {
    return { ...baza, typ: 'cennik', ruch: 0, opis: `cena w cenniku: ${num(mc[3]).toFixed(2).replace('.', ',')} zł${norm(mc[1]) !== norm(mc[2]) ? ` (nazwa w cenniku: ${mc[2].trim()})` : ''}`, cena_cennik: num(mc[3]) };
  }
  const c = odetnijNazwe(opis, nazwy);
  if (!c) return null;
  // starszy format edycji: „<stara nazwa> (Nowa nazwa: <nowa>): Nazwa: … | Ilość: a -> b” — dopisek w nawiasie pomijamy
  const r = c.reszta.replace(/^\(Nowa nazwa:.*?\)\s*(?=:)/, '');
  let m;
  if ((m = /^\((\d+(?:[.,]\d+)?)\s*szt\.?\)\s*(?:\[([^\]]*)\])?/.exec(r))) {
    return { ...baza, typ: 'przyjecie', ruch: num(m[1]), opis: akcja === 'SYSTEM' ? 'stan otwarcia w systemie' : 'przyjęcie towaru' + (m[2] ? ` [${m[2]}]` : '') };
  }
  if ((m = /^\(Stan:\s*(-?\d+(?:[.,]\d+)?)\s*->\s*(-?\d+(?:[.,]\d+)?)\)/.exec(r))) {
    const inw = /INWENT/i.test(akcja);
    return { ...baza, typ: inw ? 'inwentaryzacja' : 'korekta', ruch: n3(num(m[2]) - num(m[1])), opis: inw ? 'inwentaryzacja (liczenie)' : 'korekta stanu', bez_sprzedazy: num(m[2]) < num(m[1]) };
  }
  if (/^:\s*\[ID:/.test(r)) {
    let suma = 0; const partie = []; let p;
    RE_PARTIE.lastIndex = 0;
    while ((p = RE_PARTIE.exec(r))) { suma += num(p[2]); partie.push(p[1]); }
    return { ...baza, typ: 'sprzedaz', ruch: -n3(suma), opis: 'sprzedaż', partie };
  }
  if ((m = /^:\s*\+(\d+(?:[.,]\d+)?)\s*szt\.?\s*\(partia ID:([^,)]+)/.exec(r))) {
    return { ...baza, typ: 'przywrocenie', ruch: num(m[1]), opis: 'przywrócenie na stan (usunięta albo zwrócona sprzedaż)', partie: [m[2].trim()] };
  }
  if (/^:/.test(r) && (RE_ILOSC.test(r) || RE_NAZWA.test(r))) {
    const wynik = [];
    const mi = RE_ILOSC.exec(r);
    const mn = RE_NAZWA.exec(r);
    const mp = RE_POWOD.exec(r);
    if (mn) wynik.push({ ...baza, typ: 'nazwa', ruch: 0, opis: `zmiana nazwy: ${mn[1].trim()} → ${mn[2].trim()}`, stara: mn[1].trim(), nowa: mn[2].trim() });
    if (mi) {
      const delta = n3(num(mi[2]) - num(mi[1]));
      if (delta !== 0) wynik.push({ ...baza, typ: 'edycja', ruch: delta, opis: `ręczna zmiana ilości ${mi[1]} → ${mi[2]}` + (mp ? `, powód: ${mp[1].trim()}` : ''), bez_sprzedazy: delta < 0, powod: mp ? mp[1].trim() : '' });
    }
    return wynik.length ? wynik : null;
  }
  // Archiwum: od 23.12.2026 wpis niesie ilość partii („(z ilością N szt.)”) — partia z towarem zabiera go ze stanu, a przywrócona oddaje.
  if ((m = /^-\s*zarchiwizowano(?:\s*\(z ilością\s*(\d+(?:[.,]\d+)?)\s*szt\.?\))?/.exec(r))) {
    const il = m[1] ? num(m[1]) : 0;
    return { ...baza, typ: 'info', ruch: il ? -n3(il) : 0, opis: il ? `przeniesiono do archiwum razem z ${String(il).replace('.', ',')} szt.` : 'przeniesiono do archiwum', bez_sprzedazy: il > 0 };
  }
  if ((m = /^-\s*przywrócono z archiwum(?:\s*\(z ilością\s*(\d+(?:[.,]\d+)?)\s*szt\.?\))?/.exec(r))) {
    const il = m[1] ? num(m[1]) : 0;
    return { ...baza, typ: 'info', ruch: n3(il), opis: il ? `przywrócono z archiwum razem z ${String(il).replace('.', ',')} szt.` : 'przywrócono z archiwum' };
  }
  if (/^-\s*nie zamawiamy ponownie/.test(r)) return { ...baza, typ: 'info', ruch: 0, opis: 'wycofano z listy „Co zamówić?”' };
  if (/^-\s*znów zamawiamy/.test(r)) return { ...baza, typ: 'info', ruch: 0, opis: 'przywrócono na listę „Co zamówić?”' };
  return null;
}

// Czysta funkcja: historia jednego produktu. Wejście: nazwa bieżąca, wpisy Dziennika (już przefiltrowane LIKE po nazwach),
// wiersze Sprzedaży tego produktu, wiersze Magazynu (partie) o tej nazwie. Wyjście: ruchy ze stanem po każdym, podsumowanie.
function zbudujHistorie({ nazwa, nazwy, logi, sprzedaz, partie, teraz }) {
  const dzis = teraz ? new Date(teraz) : new Date();
  const wszystkieNazwy = (nazwy && nazwy.length ? nazwy : [norm(nazwa)]).map(norm);
  const ruchy = [];
  let pominiete = 0;
  (logi || []).forEach((w) => {
    const r = ruchZWpisu(w, wszystkieNazwy);
    if (!r) { pominiete++; return; }
    (Array.isArray(r) ? r : [r]).forEach((x) => ruchy.push(x));
  });
  // Sprzedaż: dopasuj do wpisów „sprzedaż” (ta sama ilość, do 3 minut różnicy); niedopasowane dodaj jako osobne ruchy.
  const sprz = (sprzedaz || []).map((x) => ({
    id: x.id, kiedy: String(x.data_sprzedazy || '').slice(0, 19), klient: x.klient || '', kwota: num(x.kwota), platnosc: x.platnosc || '', sprzedawca: x.sprzedawca || '',
    status: String(x.status || 'AKTYWNY').toUpperCase(), szt: (() => { const m = RE_SZT.exec(String(x.szczegoly || '')); return m ? num(m[1]) : 1; })(), uzyta: false,
  }));
  const ms = (k) => new Date(String(k).replace(' ', 'T')).getTime() || 0;
  // Zegary Dziennika i Sprzedaży bywały rozjechane o pełne godziny (Boczki, sierpień–wrzesień 2026: Dziennik równo +2 h wobec Sprzedaży
  // dla tego samego paragonu). Bez tego jedna sprzedaż wychodziła na karcie dwa razy: raz „bez wpisu w Dzienniku”, raz bez klientki.
  // Parujemy więc w trzech przejściach: najpierw ten sam czas, potem różnica równo 1 h, potem równo 2 h — każde z tolerancją 3 minut.
  // Kolejność przejść pilnuje, żeby para „co do minuty” nigdy nie przegrała z parą przesuniętą.
  const OKNO = 3 * 60 * 1000;
  const GODZINA = 60 * 60 * 1000;
  const odchylka = (a, b, godzin) => Math.abs(Math.abs(ms(a) - ms(b)) - godzin * GODZINA);
  [0, 1, 2].forEach((godzin) => {
    ruchy.filter((r) => r.typ === 'sprzedaz' && !r.sprzedaz_id).forEach((r) => {
      const kand = sprz.filter((x) => !x.uzyta && n3(x.szt) === n3(-r.ruch) && odchylka(x.kiedy, r.kiedy, godzin) <= OKNO)
        .sort((a, b) => odchylka(a.kiedy, r.kiedy, godzin) - odchylka(b.kiedy, r.kiedy, godzin))[0];
      if (!kand) return;
      kand.uzyta = true;
      r.klient = kand.klient; r.kwota = kand.kwota; r.platnosc = kand.platnosc; r.sprzedaz_id = kand.id; r.usunieta = kand.status === 'USUNIĘTY';
      r.opis = `sprzedaż${kand.klient ? ', ' + kand.klient : ''}${r.usunieta ? ' (później usunięta)' : ''}`;
      if (!kand.sprzedawca || norm(kand.sprzedawca) !== norm(r.kto)) r.kto = kand.sprzedawca || r.kto;
    });
  });
  sprz.filter((x) => !x.uzyta && x.status !== 'USUNIĘTY').forEach((x) => {
    ruchy.push({ kiedy: x.kiedy, kto: x.sprzedawca || '—', akcja: 'SPRZEDAŻ', typ: 'sprzedaz', ruch: -n3(x.szt), klient: x.klient, kwota: x.kwota, platnosc: x.platnosc, sprzedaz_id: x.id, bez_dziennika: true,
      opis: `sprzedaż${x.klient ? ', ' + x.klient : ''} (bez wpisu w Dzienniku o zdjęciu ze stanu)` });
  });
  ruchy.sort((a, b) => ms(a.kiedy) - ms(b.kiedy));
  let stan = 0;
  ruchy.forEach((r) => { stan = n3(stan + (r.ruch || 0)); r.stan_po = stan; });
  const stanDzis = n3((partie || []).reduce((a, p) => a + num(p.ilosc), 0));
  const roznica = n3(stanDzis - stan);
  const sprzedane = ruchy.filter((r) => r.typ === 'sprzedaz' && !r.usunieta);
  const pierwszy = ruchy.length ? ruchy[0].kiedy : '';
  const ostatniaSprzedaz = sprzedane.length ? sprzedane[sprzedane.length - 1].kiedy : '';
  const miesiace = pierwszy ? Math.max(1, (dzis.getTime() - ms(pierwszy)) / (30.4375 * 86400000)) : 1;
  const sprzedanoSzt = n3(sprzedane.reduce((a, r) => a + -r.ruch, 0));
  const podsumowanie = {
    stan_dzis: stanDzis,
    min: Math.max(0, ...(partie || []).map((p) => num(p.min))),
    weszlo: n3(ruchy.filter((r) => r.typ === 'przyjecie').reduce((a, r) => a + r.ruch, 0)),
    sprzedano_szt: sprzedanoSzt,
    sprzedano_zl: n3(sprzedane.reduce((a, r) => a + (r.kwota || 0), 0)),
    // „wyszło bez sprzedaży”: ręczne zmniejszenia ilości, korekty, liczenie i partie przeniesione do archiwum razem z towarem
    bez_sprzedazy: n3(ruchy.filter((r) => r.bez_sprzedazy && r.ruch < 0).reduce((a, r) => a + -r.ruch, 0)),
    korekty_plus: n3(ruchy.filter((r) => (r.typ === 'edycja' || r.typ === 'korekta' || r.typ === 'inwentaryzacja') && r.ruch > 0).reduce((a, r) => a + r.ruch, 0)),
    przywrocono: n3(ruchy.filter((r) => r.typ === 'przywrocenie').reduce((a, r) => a + r.ruch, 0)),
    pierwsze_zdarzenie: pierwszy.slice(0, 10),
    ostatnia_sprzedaz: ostatniaSprzedaz.slice(0, 10),
    // dni liczone od daty (bez godziny) — tak samo jak w liście zbiorczej, żeby karta i lista mówiły to samo
    dni_od_sprzedazy: ostatniaSprzedaz ? Math.floor((dzis.getTime() - ms(ostatniaSprzedaz.slice(0, 10) + ' 00:00:00')) / 86400000) : null,
    tempo_mies: Math.round((sprzedanoSzt / miesiace) * 100) / 100,
    roznica,
    pominiete,
    cena_cennik: (() => { const c = ruchy.filter((r) => r.typ === 'cennik'); return c.length ? c[c.length - 1].cena_cennik : null; })(),
  };
  // wcześniejsze nazwy w oryginalnej pisowni (z wpisów „zmiana nazwy”), bez nazwy bieżącej
  const wczesniejsze = [...new Set(ruchy.filter((r) => r.typ === 'nazwa' && r.stara && norm(r.stara) !== norm(nazwa)).map((r) => r.stara))];
  return { nazwa, nazwy: wszystkieNazwy, nazwy_wczesniejsze: wczesniejsze, ruchy, podsumowanie, partie: (partie || []).map((p) => ({ id: p.id, ilosc: num(p.ilosc), min: num(p.min), data_waznosci: String(p.data_waznosci || '').slice(0, 10), cena_netto: num(p.cena_netto), cena_brutto: num(p.cena_brutto), kto_dodal: p.kto_dodal || '', data_dodania: String(p.data_dodania || '').slice(0, 10), kategoria: p.kategoria || '', typ: p.typ || '' })) };
}

// Czysta funkcja listy zbiorczej: stan per produkt + ostatnia sprzedaż + sprzedane i „wyszło bez sprzedaży” w ostatnich 12 miesiącach.
function zbudujListe({ magazyn, sprzedaz12, ostatnieSprzedaze, logi12, teraz }) {
  const dzis = teraz ? new Date(teraz) : new Date();
  const prod = {};
  (magazyn || []).forEach((m) => {
    const k = norm(m.nazwa_produktu) + '|' + String(m.kategoria || '');
    if (!prod[k]) prod[k] = { nazwa: m.nazwa_produktu, kategoria: m.kategoria || '', typ: m.typ || '', stan: 0, min: 0, partie: 0, sprzedano_12m: 0, bez_sprzedazy_12m: 0, ostatnia_sprzedaz: '', dni_od_sprzedazy: null };
    prod[k].stan = n3(prod[k].stan + num(m.ilosc)); prod[k].min = Math.max(prod[k].min, num(m.min)); prod[k].partie += 1;
  });
  const poNazwie = (nazwa) => Object.values(prod).filter((p) => norm(p.nazwa) === norm(String(nazwa).replace(RE_PREFIKS, '')));
  (sprzedaz12 || []).forEach((x) => { const m = RE_SZT.exec(String(x.szczegoly || '')); const szt = m ? num(m[1]) : 1; poNazwie(x.zabieg).forEach((p) => { p.sprzedano_12m = n3(p.sprzedano_12m + szt); }); });
  (ostatnieSprzedaze || []).forEach((x) => { const d = String(x.ostatnia || '').slice(0, 10); poNazwie(x.zabieg).forEach((p) => { if (d > p.ostatnia_sprzedaz) p.ostatnia_sprzedaz = d; }); });
  (logi12 || []).forEach((w) => {
    const opis = String(w.opis || '');
    const akcja = String(w.akcja || '').toUpperCase();
    let nazwa = null; let delta = 0; let m;
    if ((m = RE_ILOSC.exec(opis))) {
      // „<nazwa>: Ilość: a -> b | …” albo „<nazwa>: Nazwa: stara -> nowa | Ilość: a -> b” — nazwa to część przed pierwszą etykietą pola
      const mp = /^(.*?):\s*(?:Nazwa|Ilość|Netto|Brutto|Ważność|Typ):/.exec(opis);
      nazwa = mp ? mp[1] : null; delta = num(m[2]) - num(m[1]);
      const mn = RE_NAZWA.exec(opis); if (mn) nazwa = mn[2];   // po zmianie nazwy liczymy pod nazwą NOWĄ (bieżącą)
    } else if ((m = /^(.+?)\s*\(Stan:\s*(-?\d+(?:[.,]\d+)?)\s*->\s*(-?\d+(?:[.,]\d+)?)\)/.exec(opis))) { nazwa = m[1]; delta = num(m[3]) - num(m[2]); }
    if (!nazwa || !(delta < 0) || /SPRZEDAŻ/.test(akcja)) return;
    poNazwie(nazwa).forEach((p) => { p.bez_sprzedazy_12m = n3(p.bez_sprzedazy_12m + -delta); });
  });
  const lista = Object.values(prod).map((p) => {
    p.dni_od_sprzedazy = p.ostatnia_sprzedaz ? Math.floor((dzis.getTime() - new Date(p.ostatnia_sprzedaz + 'T00:00:00').getTime()) / 86400000) : null;
    p.ponizej_min = p.min > 0 && p.stan < p.min;
    p.lezak = p.stan > 0 && (p.dni_od_sprzedazy === null || p.dni_od_sprzedazy >= 180);
    return p;
  });
  lista.sort((a, b) => (b.bez_sprzedazy_12m - a.bez_sprzedazy_12m) || String(a.nazwa).localeCompare(String(b.nazwa), 'pl'));
  return lista;
}

module.exports = (db, opts = {}) => {
  const router = express.Router();
  const q = (sql, params = []) => new Promise((resolve, reject) => db.query(sql, params, (e, r) => (e ? reject(e) : resolve(r || []))));

  router.post('/kontrola-stanu', async (req, res) => {
    const d = req.body || {};
    const { action, tenant_id } = d;
    if (!tenant_id) return res.json({ status: 'error', message: 'Brak tenant_id.' });
    // bez sprawdzania roli: sesja i tenant są sprawdzone w server.js, a historia stanu należy się każdej osobie z salonu, także recepcji
    try {
      if (action === 'ks_historia') {
        const nazwa = s(d.nazwa, 255);
        if (!nazwa) return res.json({ status: 'error', message: 'Podaj nazwę produktu.' });
        const zmianyNazw = await q(`SELECT opis FROM Logi WHERE tenant_id = ? AND opis LIKE '%Nazwa: %->%' ORDER BY data_zdarzenia`, [tenant_id]);
        const nazwy = nazwyProduktu(nazwa, zmianyNazw);
        const warunki = nazwy.map(() => `opis LIKE ?`).join(' OR ');
        const paramyLike = nazwy.map(wzorzecLike);
        const [logi, sprzedaz, partie] = await Promise.all([
          q(`SELECT data_zdarzenia, akcja, pracownik, opis FROM Logi WHERE tenant_id = ? AND (${warunki}) ORDER BY data_zdarzenia, id`, [tenant_id, ...paramyLike]),
          q(`SELECT id, data_sprzedazy, klient, zabieg, szczegoly, kwota, platnosc, sprzedawca, status FROM Sprzedaz WHERE tenant_id = ? AND (${nazwy.map(() => `LOWER(zabieg) LIKE ?`).join(' OR ')}) ORDER BY data_sprzedazy`,
            [tenant_id, ...paramyLike]).then((rows) => rows.filter((x) => nazwy.includes(norm(String(x.zabieg || '').replace(RE_PREFIKS, ''))))),
          q(`SELECT id, nazwa_produktu, typ, ilosc, min, kategoria, data_waznosci, cena_netto, cena_brutto, kto_dodal, data_dodania FROM Magazyn WHERE tenant_id = ? AND LOWER(nazwa_produktu) LIKE ? ORDER BY data_dodania`, [tenant_id, wzorzecLike(nazwa)])
            .then((rows) => rows.filter((x) => norm(x.nazwa_produktu) === norm(nazwa))),
        ]);
        const h = zbudujHistorie({ nazwa, nazwy, logi, sprzedaz, partie });
        return res.json({ status: 'success', ...h });
      }
      if (action === 'ks_lista') {
        const [magazyn, sprzedaz12, ostatnie, logi12] = await Promise.all([
          q(`SELECT nazwa_produktu, typ, ilosc, min, kategoria FROM Magazyn WHERE tenant_id = ?`, [tenant_id]),
          q(`SELECT zabieg, szczegoly FROM Sprzedaz WHERE tenant_id = ? AND (LOWER(zabieg) LIKE 'kosmetyk:%' OR LOWER(zabieg) LIKE 'suplement:%') AND COALESCE(status, '') != 'USUNIĘTY' AND data_sprzedazy >= DATE_SUB(NOW(), INTERVAL 12 MONTH)`, [tenant_id]),
          q(`SELECT zabieg, MAX(data_sprzedazy) AS ostatnia FROM Sprzedaz WHERE tenant_id = ? AND (LOWER(zabieg) LIKE 'kosmetyk:%' OR LOWER(zabieg) LIKE 'suplement:%') AND COALESCE(status, '') != 'USUNIĘTY' GROUP BY zabieg`, [tenant_id]),
          q(`SELECT akcja, opis FROM Logi WHERE tenant_id = ? AND data_zdarzenia >= DATE_SUB(NOW(), INTERVAL 12 MONTH) AND (opis LIKE '%Ilość: %->%' OR opis LIKE '%(Stan: %->%')`, [tenant_id]),
        ]);
        return res.json({ status: 'success', lista: zbudujListe({ magazyn, sprzedaz12, ostatnieSprzedaze: ostatnie, logi12 }) });
      }
      return res.json({ status: 'error', message: 'Nieznana akcja kontroli stanu.' });
    } catch (e) {
      (opts.log || console).error('[kontrola-stanu]', action, e.message);
      return res.json({ status: 'error', message: 'Nie udało się zbudować historii stanu: ' + e.message });
    }
  });

  return router;
};
module.exports.nazwyProduktu = nazwyProduktu;
module.exports.wzorzecLike = wzorzecLike;
module.exports.ruchZWpisu = ruchZWpisu;
module.exports.zbudujHistorie = zbudujHistorie;
module.exports.zbudujListe = zbudujListe;
