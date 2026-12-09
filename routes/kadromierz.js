// routes/kadromierz.js — odczyt eksportu grafiku z Kadromierza (arkusz „Zmiany”) i przeliczenie go na wyjątki dzienne grafiku Terminarza.
// 8.12.2026, właściciel: „na podstawie pliku z kadromierza ustalać dostępność pracowników w konkretne dni”; decyzje: dni bez zmiany = wolne,
// osoby spoza Estelio dodajemy do zespołu i informujemy, start od stycznia 2027.
//
// Plik z Kadromierza ma rozszerzenie .xls, ale w środku jest zwykły xlsx (zip + XML, generator SheetJS). Czytamy go bez bibliotek:
// katalog centralny zipa → wpisy (deflate albo bez kompresji) → xl/sharedStrings.xml + xl/worksheets/sheet1.xml.
// Żadnej logiki bazy — czyste funkcje, łatwe do testów.
'use strict';
const zlib = require('zlib');

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
const RE_HHMM = /^\d{2}:\d{2}$/;

function odkodujXml(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
}

/** Rozpakowuje archiwum zip do mapy { nazwa: Buffer } (tylko metody 0 i 8). */
function rozpakujZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error('to nie jest archiwum zip');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) { if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('brak katalogu centralnego zip');
  const ile = buf.readUInt16LE(eocd + 10);
  let poz = buf.readUInt32LE(eocd + 16);
  const pliki = {};
  for (let k = 0; k < ile; k++) {
    if (buf.readUInt32LE(poz) !== 0x02014b50) throw new Error('uszkodzony katalog zip');
    const metoda = buf.readUInt16LE(poz + 10);
    const rozmiarSkomp = buf.readUInt32LE(poz + 20);
    const dlNazwy = buf.readUInt16LE(poz + 28), dlExtra = buf.readUInt16LE(poz + 30), dlKom = buf.readUInt16LE(poz + 32);
    const offset = buf.readUInt32LE(poz + 42);
    const nazwa = buf.slice(poz + 46, poz + 46 + dlNazwy).toString('utf8');
    if (buf.readUInt32LE(offset) !== 0x04034b50) throw new Error('uszkodzony wpis zip: ' + nazwa);
    const lokNazwa = buf.readUInt16LE(offset + 26), lokExtra = buf.readUInt16LE(offset + 28);
    const start = offset + 30 + lokNazwa + lokExtra;
    const dane = buf.slice(start, start + rozmiarSkomp);
    if (metoda === 0) pliki[nazwa] = dane;
    else if (metoda === 8) pliki[nazwa] = zlib.inflateRawSync(dane);
    else throw new Error('nieobsługiwana kompresja zip (' + metoda + ') w ' + nazwa);
    poz += 46 + dlNazwy + dlExtra + dlKom;
  }
  return pliki;
}

const kolumnaNaIndeks = (litery) => { let n = 0; for (const ch of litery) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** Numer seryjny Excela → 'YYYY-MM-DD' (gdyby eksport zapisał daty jako liczby). */
function serialNaDate(n) {
  const ms = Math.round((Number(n) - 25569) * 86400000);
  return new Date(ms).toISOString().slice(0, 10);
}

/** Pierwszy arkusz xlsx → tablica wierszy (tablice tekstów; puste komórki = ''). */
function czytajXlsx(buf) {
  const pliki = rozpakujZip(buf);
  const sheetNazwa = Object.keys(pliki).find((n) => /^xl\/worksheets\/sheet1\.xml$/.test(n)) || Object.keys(pliki).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  if (!sheetNazwa) throw new Error('brak arkusza w pliku');
  const shared = [];
  if (pliki['xl/sharedStrings.xml']) {
    const ss = pliki['xl/sharedStrings.xml'].toString('utf8');
    for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(odkodujXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  }
  const sheet = pliki[sheetNazwa].toString('utf8');
  const wiersze = [];
  for (const r of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const w = [];
    for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const atryb = c[2] || '', cialo = c[3] || '';
      const idx = kolumnaNaIndeks(c[1]);
      let val = '';
      const v = cialo.match(/<v>([\s\S]*?)<\/v>/);
      const is = cialo.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/);
      if (/t="s"/.test(atryb) && v) val = shared[Number(v[1])] || '';
      else if (is) val = odkodujXml(is[1]);
      else if (v) val = odkodujXml(v[1]);
      while (w.length < idx) w.push('');
      w[idx] = String(val).trim();
    }
    wiersze.push(w);
  }
  return wiersze;
}

const bezOgonkow = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').trim();

/** Wiersze arkusza „Zmiany” → { miesiac, zmiany: [{data, pracownik, od, do}], osoby, pominiete, bledy }. */
function parsujKadromierz(wiersze) {
  const wynik = { miesiac: null, zmiany: [], osoby: [], pominiete: [], bledy: [] };
  if (!wiersze || !wiersze.length) { wynik.bledy.push('Plik jest pusty.'); return wynik; }
  const naglowek = wiersze[0].map((h) => bezOgonkow(h));
  const kol = (nazwy) => naglowek.findIndex((h) => nazwy.some((n) => h === n || h.startsWith(n)));
  const iData = kol(['data']), iPrac = kol(['pracownik', 'osoba']), iOd = kol(['start', 'od', 'poczatek']), iDo = kol(['koniec', 'do', 'stop']), iTyp = kol(['typ zdarzenia', 'typ', 'rodzaj']);
  if (iData < 0 || iPrac < 0 || iOd < 0 || iDo < 0) { wynik.bledy.push('Arkusz nie ma kolumn Data / Pracownik / Start / Koniec — to nie jest eksport zmian z Kadromierza.'); return wynik; }
  const miesiace = new Set();
  for (let i = 1; i < wiersze.length; i++) {
    const w = wiersze[i];
    if (!w || !w.some((x) => x)) continue;
    let data = String(w[iData] || '');
    if (/^\d+(\.\d+)?$/.test(data)) data = serialNaDate(data);
    data = data.slice(0, 10);
    const pracownik = String(w[iPrac] || '').replace(/\s+/g, ' ').trim();
    const od = String(w[iOd] || '').slice(0, 5), do_ = String(w[iDo] || '').slice(0, 5);
    const typ = iTyp >= 0 ? String(w[iTyp] || '').trim() : 'Praca';
    if (!pracownik || !RE_DATA.test(data)) { wynik.pominiete.push(`wiersz ${i + 1}: brak daty albo osoby`); continue; }
    if (typ && bezOgonkow(typ) !== 'praca') { wynik.pominiete.push(`wiersz ${i + 1}: ${pracownik} ${data} — „${typ}”, nie praca (dzień zostaje wolny)`); continue; }
    if (!RE_HHMM.test(od) || !RE_HHMM.test(do_) || od >= do_) { wynik.pominiete.push(`wiersz ${i + 1}: ${pracownik} ${data} — złe godziny „${od}–${do_}”`); continue; }
    miesiace.add(data.slice(0, 7));
    wynik.zmiany.push({ data, pracownik, od, do: do_ });
    if (!wynik.osoby.includes(pracownik)) wynik.osoby.push(pracownik);
  }
  if (!wynik.zmiany.length) { wynik.bledy.push('W pliku nie ma żadnej zmiany typu „Praca”.'); return wynik; }
  // 9.12.2026 (właściciel: „plik z innymi miesiącami to dobry pomysł, myślałem że już tak to działa”):
  // jeden plik może obejmować kilka miesięcy; każdy z nich dostaje komplet dni, osobno liczony i osobno nadpisywany.
  wynik.miesiace = [...miesiace].sort();
  if (wynik.miesiace.length > 12) { wynik.bledy.push('Plik obejmuje ' + wynik.miesiace.length + ' miesięcy — to więcej, niż ma sens przy jednym imporcie. Wyeksportuj krótszy zakres.'); return wynik; }
  wynik.miesiac = wynik.miesiace[0];
  wynik.zmiany.sort((a, b) => (a.data + a.od + a.pracownik).localeCompare(b.data + b.od + b.pracownik));
  return wynik;
}

/** Wszystkie dni miesiąca 'YYYY-MM' jako 'YYYY-MM-DD'. */
function dniMiesiaca(miesiac) {
  const [r, m] = miesiac.split('-').map(Number);
  const ile = new Date(Date.UTC(r, m, 0)).getUTCDate();
  return Array.from({ length: ile }, (_, i) => `${miesiac}-${String(i + 1).padStart(2, '0')}`);
}

/** Wszystkie dni podanych miesięcy, po kolei. */
function dniMiesiecy(miesiace) {
  return [].concat(...[...new Set(miesiace)].sort().map(dniMiesiaca));
}

/** Zmiany jednej osoby → { 'YYYY-MM-DD': [{od, do}] } dla KAŻDEGO dnia miesiąca (pusta lista = dzień wolny). Nakładające się zmiany scalamy. */
function planGrafiku(zmiany, miesiac) {
  const plan = {};
  for (const d of dniMiesiecy(Array.isArray(miesiac) ? miesiac : [miesiac])) plan[d] = [];
  for (const z of zmiany) if (plan[z.data]) plan[z.data].push({ od: z.od, do: z.do });
  for (const d of Object.keys(plan)) {
    const p = plan[d].sort((a, b) => a.od.localeCompare(b.od));
    const scal = [];
    for (const x of p) { const ost = scal[scal.length - 1]; if (ost && x.od <= ost.do) { if (x.do > ost.do) ost.do = x.do; } else scal.push({ od: x.od, do: x.do }); }
    plan[d] = scal;
  }
  return plan;
}

/** Dopasowanie nazwisk z Kadromierza do osób w Estelio: zapamiętana mapa > jedyna osoba o tym samym imieniu > '' (nowa osoba). */
function sugerujMape(osobyKad, pracownicy, zapamietane) {
  const zap = {};
  for (const m of zapamietane || []) zap[m.nazwa_kadromierz] = m.pracownik;
  return osobyKad.map((kad) => {
    if (zap[kad] && pracownicy.includes(zap[kad])) return { kadromierz: kad, estelio: zap[kad], zrodlo: 'zapamietane' };
    if (pracownicy.includes(kad)) return { kadromierz: kad, estelio: kad, zrodlo: 'ta sama nazwa' };
    const czesci = kad.split(' ').filter(Boolean);
    const imie = bezOgonkow(czesci[0]);
    const inicjal = czesci.length > 1 ? bezOgonkow(czesci[czesci.length - 1]).charAt(0) : '';
    // loginy w Estelio bywają krótkie: „Anna”, „KarolinaN” (imię + inicjał nazwiska) — stąd trzy stopnie dopasowania
    const dokladnie = pracownicy.filter((p) => bezOgonkow(p) === imie || bezOgonkow(p.split(' ')[0]) === imie);
    if (dokladnie.length === 1) return { kadromierz: kad, estelio: dokladnie[0], zrodlo: 'imię' };
    const zInicjalem = inicjal ? pracownicy.filter((p) => bezOgonkow(p).replace(/\s+/g, '') === imie + inicjal) : [];
    if (zInicjalem.length === 1) return { kadromierz: kad, estelio: zInicjalem[0], zrodlo: 'imię i inicjał' };
    const podobni = pracownicy.filter((p) => bezOgonkow(p).startsWith(imie));
    if (podobni.length === 1 && !dokladnie.length) return { kadromierz: kad, estelio: podobni[0], zrodlo: 'imię' };
    return { kadromierz: kad, estelio: '', zrodlo: (dokladnie.length > 1 || podobni.length > 1) ? 'kilka osób o tym imieniu' : 'brak w Estelio' };
  });
}

module.exports = { czytajXlsx, parsujKadromierz, dniMiesiaca, dniMiesiecy, planGrafiku, sugerujMape, rozpakujZip, bezOgonkow };
