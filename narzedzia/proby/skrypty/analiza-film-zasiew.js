// Zasiew do filmu „Analiza: PODSTAWOWE” (lektor Marek). Salon demo-test, baza IZOLOWANA estelio_test:3307.
// Odmawia pracy gdziekolwiek indziej.
//
// Co robi (w tej kolejności):
//  1. KOPIA: wszystkie wiersze salonu demo-test z tabel Sprzedaz, Platnosci, Zadatki, Koszty, Koszty_Szczegoly
//     trafiają do pliku stanu (.analiza-film-stan.json) ORAZ do tabel film_an_bak_* w tej samej bazie.
//  2. CZYSTKA: te tabele są opróżniane dla demo-test (żeby liczby filmu były dokładnie takie, jak w kontrakcie).
//  3. ZASIEW: dane kontraktu ze scenariusza Estelio_Remotion_Analiza_Podstawowe_Marek_14m50s.md, policzone
//     według PRAWDZIWYCH formuł routes/analityka.js (sprawdzonych w kodzie 16.11.2026):
//       - dzień 31.10.2026: gotówka 730 → 850 po korekcie, karta+BLIK 2450, przelew 1280 (Portfel nie wchodzi do Dnia),
//       - wizyta Katarzyny Kowalskiej 15:20: Fala uderzeniowa 250 (Portfel, zadatek) + Depilacja 120 (BŁĘDNIE Portfel;
//         w filmie poprawiana na Gotówkę przez „Dzisiejsza sprzedaż” → ✎ — jedyna ścieżka edycji potwierdzona w kodzie),
//       - październik 2026: 42 000 (zabiegi 35 000, kosmetyki 30 wierszy × 200, suplementy 10 × 100), koszt 32 000,
//         gotówka/karta/BLIK/przelew 6000/26 000/4000/6000, Julia 12 800/2400/300, Ola 11 200/1800/400, Marta 11 000/1800/300,
//         najlepszy paragon Julii 980 (600+200+180, 15.10), słaba środa 21.10 (480), mocna sobota 31.10 (4580),
//       - wrzesień 2026: 35 000 (w tym wpłata zadatku Katarzyny 250), sierpień 33 000, Endermologia 38/35/32 wierszy,
//         Pakiet łączony sprzedany w VIII i IX, a w X ani razu (zero w Analizie Zabiegu),
//       - rok 2025: 12 miesięcy dokładnie jak w tabeli scenariusza (480 000 / 373 000 / 107 000),
//       - koszty: JEDEN wiersz Koszty na miesiąc (Miesiąc czyta LIMIT 1) + rozbicie na 6 kategorii w Koszty_Szczegoly.
//  Sprzątanie: analiza-film-sprzatanie.js (przywraca kopię i usuwa dodane klientki).
//
// Dane są FIKCYJNE. Sprzedawcy: Julia Kowalska, Ola Kowalska, Marta Kowalska (tekst w Sprzedaz.sprzedawca —
// widok Pracownik buduje listę osób z faktycznej sprzedaży, nie z tabeli Pracownicy).
'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.analiza-film-stan.json');
const TABELE = ['Sprzedaz', 'Platnosci', 'Zadatki', 'Koszty', 'Koszty_Szczegoly'];
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 180000).unref();
const SUCHO = process.argv.includes('--na-sucho'); // tylko generowanie i kontrola liczb, zero zapisów

// ── deterministyczny generator (ten sam zasiew przy każdym uruchomieniu) ──
let ziarno = 20261031;
const los = () => { ziarno |= 0; ziarno = (ziarno + 0x6D2B79F5) | 0; let t = Math.imul(ziarno ^ (ziarno >>> 15), 1 | ziarno); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const losInt = (a, b) => a + Math.floor(los() * (b - a + 1));
const wybierz = (arr) => arr[Math.floor(los() * arr.length)];

const JULIA = 'Julia Kowalska', OLA = 'Ola Kowalska', MARTA = 'Marta Kowalska';
const SPRZEDAWCY = [JULIA, OLA, MARTA];

const U = {
  endo1: { kat: 'Endermologia', war: '1x', cena: 200, typ: 'Ciało', wazn: 180 },
  endo5: { kat: 'Endermologia', war: '5x', cena: 900, typ: 'Ciało', wazn: 180 },
  endo10: { kat: 'Endermologia', war: '10x', cena: 1700, typ: 'Ciało', wazn: 180 },
  pakiet: { kat: 'Pakiet łączony', war: '5 × endermologia + 4 × Meltivio', cena: 2000, typ: 'Ciało', wazn: 180 },
  melt: { kat: 'Meltivio', war: '1x', cena: 300, typ: 'Ciało' },
  dep1: { kat: 'Depilacja laserowa — pachy', war: '1x', cena: 120, typ: 'Depilacja' },
  dep6: { kat: 'Depilacja laserowa — pachy', war: '6x', cena: 600, typ: 'Depilacja', wazn: 365 },
  fala: { kat: 'Fala uderzeniowa', war: '1x', cena: 250, typ: 'Ciało' },
  kons: { kat: 'Konsultacja', war: '1x z góry', cena: 150, typ: 'Twarz' },
  masaz: { kat: 'Masaż relaksacyjny 60 min', war: '1x', cena: 200, typ: 'Masaż' },
  mezo1: { kat: 'Mezoterapia igłowa', war: '1x', cena: 450, typ: 'Twarz' },
  mezo4: { kat: 'Mezoterapia igłowa', war: '4x', cena: 1600, typ: 'Twarz', wazn: 240 },
  oczy1: { kat: 'Oczyszczanie wodorowe', war: '1x', cena: 180, typ: 'Twarz' },
  oczy4: { kat: 'Oczyszczanie wodorowe', war: '4x', cena: 640, typ: 'Twarz', wazn: 180 },
};
const KOSMETYKI = ['Kosmetyk: Krem regenerujący SPF 30', 'Kosmetyk: Serum z witaminą C', 'Kosmetyk: Balsam ujędrniający do ciała'];
const SUPLEMENTY = ['Suplement: Kolagen do picia 30 saszetek', 'Suplement: Witamina D3+K2'];
// wypełniacze (poza Endermologią) z wagami; „małe” ceny domykają sumę miesiąca do złotówki
const WYPELNIACZE = [[U.melt, 3], [U.dep1, 3], [U.dep6, 1], [U.fala, 3], [U.kons, 2], [U.masaz, 3], [U.mezo1, 3], [U.mezo4, 1], [U.oczy1, 3], [U.oczy4, 1]]; // Endermologia (także 10x) wyłącznie w jawnej pętli — licznik wierszy musi się zgadzać
const MALE = [U.mezo1, U.melt, U.fala, U.masaz, U.oczy1, U.kons, U.dep1];
// osiągalność sumy z małych cen (dla domknięcia co do złotówki)
const OSIAGALNE = (() => { const s = new Set([0]); const ceny = MALE.map((u) => u.cena); for (let v = 10; v <= 8000; v += 10) { if (ceny.some((c) => v - c >= 0 && s.has(v - c))) s.add(v); } return s; })();
const osiagalne = (v) => v === 0 || v > 8000 || OSIAGALNE.has(v);
const losujWypelniacz = (maks) => { const pula = WYPELNIACZE.filter(([u]) => u.cena <= maks); const suma = pula.reduce((a, [, w]) => a + w, 0); let r = los() * suma; for (const [u, w] of pula) { r -= w; if (r <= 0) return u; } return pula[pula.length - 1][0]; };

const dniRobocze = (y, m) => { const out = []; const n = new Date(y, m, 0).getDate(); for (let d = 1; d <= n; d++) { const dow = new Date(y, m - 1, d).getDay(); if (dow !== 0) out.push(d); } return out; };
const p2 = (n) => String(n).padStart(2, '0');
const dataStr = (y, m, d, hh, mm, ss = 0) => `${y}-${p2(m)}-${p2(d)} ${p2(hh)}:${p2(mm)}:${p2(ss)}`;
const plusDni = (y, m, d, n) => { const x = new Date(y, m - 1, d + n); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`; };

/** Wiersz zabiegu/produktu (bez daty i id — te nadaje rozkladNaDni). */
const wZabieg = (u, sprzedawca) => ({ zabieg: u.kat, szczegoly: u.war, kwota: u.cena, typ: u.typ, wazn: u.wazn || null, kategoria: null, sprzedawca });
const wKosmetyk = (sprzedawca) => ({ zabieg: wybierz(KOSMETYKI), szczegoly: '1 szt.', kwota: 200, typ: null, wazn: null, kategoria: 'Kosmetyk', sprzedawca });
const wSuplement = (sprzedawca) => ({ zabieg: wybierz(SUPLEMENTY), szczegoly: '1 szt.', kwota: 100, typ: null, wazn: null, kategoria: 'Suplement', sprzedawca });

/** Zwykły miesiąc: suma dokładnie `cel` (zabiegi + kosmetyki + suplementy), `endo` wierszy Endermologii, `pakiety` Pakietów łączonych. */
function zwyklyMiesiac(cel, endo, pakiety) {
  const rows = [];
  let rem = cel;
  for (let i = 0; i < endo; i++) { const u = i % 15 === 7 ? U.endo10 : i % 9 === 4 ? U.endo5 : U.endo1; rows.push(wZabieg(u, wybierz(SPRZEDAWCY))); rem -= u.cena; }
  for (let i = 0; i < pakiety; i++) { rows.push(wZabieg(U.pakiet, wybierz(SPRZEDAWCY))); rem -= 2000; }
  const nKosm = Math.round(cel * 0.11 / 200), nSup = Math.round(cel * 0.02 / 100);
  for (let i = 0; i < nKosm; i++) { rows.push(wKosmetyk(wybierz(SPRZEDAWCY))); rem -= 200; }
  for (let i = 0; i < nSup; i++) { rows.push(wSuplement(wybierz(SPRZEDAWCY))); rem -= 100; }
  if (rem < 0) throw new Error('zwyklyMiesiac: cel za mały ' + cel);
  while (rem > 1200) { const u = losujWypelniacz(rem - 600); if (!osiagalne(rem - u.cena)) continue; rows.push(wZabieg(u, wybierz(SPRZEDAWCY))); rem -= u.cena; }
  while (rem > 0) { const u = MALE.find((x) => x.cena <= rem && osiagalne(rem - x.cena)); if (!u) throw new Error('nie domknę ' + rem); rows.push(wZabieg(u, wybierz(SPRZEDAWCY))); rem -= u.cena; }
  return rows;
}

/** Rozkłada wiersze bez daty na dni robocze miesiąca (losowo, równomiernie), nadaje godziny, klientki i płatności. */
function rozkladNaDni(rows, y, m, klienci, opcje = {}) {
  const dni = (opcje.dni || dniRobocze(y, m)).slice();
  const wagiPlat = opcje.platnosci || [['Karta', 55], ['Gotówka', 15], ['Blik', 12], ['Przelew', 18]];
  const sumaWag = wagiPlat.reduce((a, [, w]) => a + w, 0);
  const losPlat = () => { let r = los() * sumaWag; for (const [p, w] of wagiPlat) { r -= w; if (r <= 0) return p; } return 'Karta'; };
  const perDzien = {};
  for (const r of rows) { const d = r.dzien || dni[Math.floor(los() * dni.length)]; r.dzien = d; (perDzien[d] = perDzien[d] || []).push(r); }
  for (const d of Object.keys(perDzien)) {
    const lista = perDzien[d];
    const n = lista.length;
    const krok = Math.max(12, Math.floor((9.6 * 60) / Math.max(n, 1)));
    lista.forEach((r, i) => {
      if (!r.data) { const min = 9 * 60 + i * krok + losInt(0, Math.min(10, krok - 2)); r.data = dataStr(y, m, Number(d), Math.floor(min / 60), min % 60); }
      if (!r.klient) r.klient = wybierz(klienci);
      if (!r.platnosc) r.platnosc = losPlat();
    });
  }
  return rows;
}

/** Nadaje id w formacie aplikacji: 15 znaków bazy (RRRRMMDDGGMMSS0) + „-n”; wiersze tego samego paragonu (ta sama baza) kolejne n. */
function nadajId(rows, zajete) {
  const grupy = new Map();
  for (const r of rows) { const k = r.paragon || `${r.data}|${r.klient}|${r.sprzedawca}`; if (!grupy.has(k)) grupy.set(k, []); grupy.get(k).push(r); }
  for (const [, lista] of grupy) {
    const d = lista[0].data; // 'YYYY-MM-DD HH:MM:SS'
    let baza = d.slice(0, 4) + d.slice(5, 7) + d.slice(8, 10) + d.slice(11, 13) + d.slice(14, 16);
    let ss = 0;
    while (zajete.has(baza + p2(ss) + '0')) ss++;
    if (ss > 59) throw new Error('za dużo paragonów w jednej minucie ' + d);
    const pelna = baza + p2(ss) + '0';
    zajete.add(pelna);
    lista.forEach((r, i) => { r.id = `${pelna}-${i + 1}`; r.data = r.data.slice(0, 17) + p2(ss); });
  }
}

/** Podzbiór wierszy o sumie dokładnie `cel` (programowanie dynamiczne po dziesiątkach złotych). Zwraca indeksy albo null. */
function podzbior(rows, idx, cel) {
  const c = cel / 10;
  const dp = new Array(c + 1).fill(-1); // dp[v] = indeks wiersza, który domknął v
  dp[0] = -2;
  const uzyte = new Array(c + 1).fill(null);
  for (const i of idx) {
    const a = rows[i].kwota / 10;
    for (let v = c; v >= a; v--) { if (dp[v] === -1 && dp[v - a] !== -1) { dp[v] = i; uzyte[v] = v - a; } }
  }
  if (dp[c] === -1) return null;
  const out = []; let v = c;
  while (v > 0) { out.push(dp[v]); v = uzyte[v]; }
  return out;
}

async function main() {
  // ── 1. kopia (gdy plik stanu już jest — poprzedni, przerwany przebieg — kopii NIE nadpisujemy, tylko czyścimy jego ślady) ──
  const juzStan = !SUCHO && fs.existsSync(STAN);
  const stan = juzStan ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : { kiedy: new Date().toISOString(), kopia: {}, noweKlientki: [], tabeleKopii: [] };
  if (juzStan) { console.log('plik stanu istnieje — wznawiam bez ponownej kopii'); if (stan.noweKlientki.length) { await q(`DELETE FROM Klienci WHERE tenant_id = ? AND id IN (?)`, [T, stan.noweKlientki]); stan.noweKlientki = []; } }
  for (const t of (juzStan || SUCHO) ? [] : TABELE) {
    stan.kopia[t] = await q(`SELECT * FROM ${t} WHERE tenant_id = ?`, [T]);
    const bak = 'film_an_bak_' + t.toLowerCase();
    await q(`DROP TABLE IF EXISTS ${bak}`);
    await q(`CREATE TABLE ${bak} AS SELECT * FROM ${t} WHERE tenant_id = ?`, [T]);
    stan.tabeleKopii.push(bak);
    console.log(`kopia ${t}: ${stan.kopia[t].length} wierszy → ${bak}`);
  }
  if (!SUCHO) fs.writeFileSync(STAN, JSON.stringify(stan, null, 0));

  // ── 2. czystka ──
  for (const t of SUCHO ? [] : TABELE) { const r = await q(`DELETE FROM ${t} WHERE tenant_id = ?`, [T]); console.log(`czystka ${t}: ${r.affectedRows}`); }

  // ── 3. klientki ──
  const istniejace = SUCHO ? ['Marta Kowalska','Julia Wiśniewska','Anna Nowak','Patrycja Adamczyk','Ewa Zielińska','Agnieszka Wróbel','Lena Dąbrowska','Monika Sikora','Natalia Krawczyk','Dominika Lis','Karolina Mazur','Beata Pawlak','Klaudia Szymańska','Magdalena Wiśniewska','Oliwia Kaczmarek','Hanna Wójcik'].map((n, i) => ({ id_klienta: String(1001 + i), imie_nazwisko: n })) : await q(`SELECT id_klienta, imie_nazwisko FROM Klienci WHERE tenant_id = ? AND status = 'AKTYWNY' ORDER BY id_klienta`, [T]);
  const NOWE = ['Katarzyna Kowalska', 'Aleksandra Kamińska', 'Weronika Zając', 'Paulina Król', 'Dominika Wojciechowska', 'Izabela Pawlak', 'Justyna Michalska', 'Marzena Jankowska', 'Barbara Kaczmarek', 'Renata Piotrowska', 'Sylwia Grabowska', 'Ewelina Dudek'];
  let nr = 1017;
  const klienci = istniejace.map((k) => ({ id: String(k.id_klienta), nazwa: k.imie_nazwisko }));
  for (const nazwa of NOWE) {
    const idK = String(nr++);
    const uuid = randomUUID();
    if (!SUCHO) await q(`INSERT INTO Klienci (id, tenant_id, id_klienta, imie_nazwisko, telefon, data_rejestracji, notatki, rodo, osw, status) VALUES (?, ?, ?, ?, ?, ?, '', 'TAK', 'TAK', 'AKTYWNY')`,
      [uuid, T, idK, nazwa, '601 200 ' + (300 + Number(idK) - 1000), `2025-0${losInt(1, 9)}-${p2(losInt(1, 28))} 10:00:00`]);
    stan.noweKlientki.push(uuid);
    klienci.push({ id: idK, nazwa });
  }
  if (!SUCHO) fs.writeFileSync(STAN, JSON.stringify(stan, null, 0));
  const klientPoNazwie = (n) => klienci.find((k) => k.nazwa === n);
  const nazwy = klienci.map((k) => k.nazwa).filter((n) => n !== 'Marta Kowalska'); // klientka o nazwisku sprzedawczyni — poza pulą, żeby nie mylić w kadrze
  const K = (n) => { const k = klientPoNazwie(n); if (!k) throw new Error('brak klientki ' + n); return k; };

  const wszystkie = [];
  const zajete = new Set();

  // ── 4. rok 2025 (tabela scenariusza) + styczeń–wrzesień 2026 ──
  const MIESIACE = [
    ['2025-01', 32000, 29000, 30], ['2025-02', 34000, 29000, 31], ['2025-03', 39000, 30000, 34], ['2025-04', 42000, 31000, 36],
    ['2025-05', 45000, 32000, 38], ['2025-06', 38000, 31000, 33], ['2025-07', 30000, 30000, 26], ['2025-08', 33000, 30000, 29],
    ['2025-09', 41000, 31000, 35], ['2025-10', 44000, 32000, 37], ['2025-11', 48000, 33000, 40], ['2025-12', 54000, 35000, 44],
    ['2026-01', 26000, 27000, 24], ['2026-02', 27500, 27000, 26], ['2026-03', 29000, 28000, 28], ['2026-04', 28000, 28000, 27],
    ['2026-05', 30500, 29000, 30], ['2026-06', 31000, 29000, 30], ['2026-07', 29500, 29000, 29],
    ['2026-08', 33000, 30000, 38], ['2026-09', 34750, 31000, 35], // wrzesień: 34 750 ze sprzedaży + 250 wpłaty zadatku Katarzyny = 35 000
  ];
  const koszty = [];
  for (const [ym, cel, koszt, endo] of MIESIACE) {
    const [y, m] = ym.split('-').map(Number);
    const pakiety = ym === '2026-08' || ym === '2026-09' ? 1 : (los() < 0.5 ? 1 : 0);
    const rows = zwyklyMiesiac(cel, endo, pakiety);
    rozkladNaDni(rows, y, m, nazwy);
    nadajId(rows, zajete);
    wszystkie.push(...rows);
    koszty.push([ym, koszt]);
  }
  koszty.push(['2026-10', 32000]);

  // ── 5. październik 2026 — kontrakt co do złotówki ──
  {
    const y = 2026, m = 10;
    const rows = [];
    const stale = (d, hh, mm, klient, u, plat, kto, extra = {}) => { const r = { ...wZabieg(u, kto), dzien: d, data: dataStr(y, m, d, hh, mm), klient, platnosc: plat, ...extra }; rows.push(r); return r; };
    const staleProd = (d, hh, mm, klient, fabryka, plat, kto) => { const r = { ...fabryka(kto), dzien: d, data: dataStr(y, m, d, hh, mm), klient, platnosc: plat }; rows.push(r); return r; };
    // 31.10 (sobota) — dzień filmu; Portfel nie wchodzi do Dnia; po korekcie Depilacja Katarzyny = Gotówka (+120)
    stale(31, 9, 10, 'Anna Nowak', U.endo1, 'Karta', JULIA);
    stale(31, 9, 40, 'Ewa Zielińska', U.oczy1, 'Gotówka', OLA);
    stale(31, 10, 15, 'Lena Dąbrowska', U.endo5, 'Przelew', MARTA);
    stale(31, 10, 30, 'Patrycja Adamczyk', U.dep1, 'Blik', JULIA);
    stale(31, 11, 0, 'Monika Sikora', U.mezo1, 'Karta', OLA);
    staleProd(31, 11, 20, 'Natalia Krawczyk', () => ({ ...wKosmetyk(JULIA), zabieg: KOSMETYKI[0] }), 'Gotówka', JULIA);
    stale(31, 12, 0, 'Agnieszka Wróbel', U.melt, 'Karta', MARTA);
    stale(31, 12, 30, 'Klaudia Szymańska', U.fala, 'Gotówka', MARTA);
    stale(31, 13, 0, 'Dominika Lis', U.masaz, 'Przelew', OLA);
    staleProd(31, 13, 30, 'Karolina Mazur', () => ({ ...wSuplement(OLA), zabieg: SUPLEMENTY[0] }), 'Gotówka', OLA);
    stale(31, 14, 0, 'Beata Pawlak', U.endo1, 'Karta', MARTA);
    stale(31, 14, 30, 'Aleksandra Kamińska', U.oczy1, 'Blik', JULIA);
    const kat1 = stale(31, 15, 20, 'Katarzyna Kowalska', U.fala, 'Portfel', OLA, { paragon: 'KAT', idZadatku: 'DEP-FILM-KAT', komentarz: 'Rozliczenie z portfela (zadatek 250 zł z 28.09)' });
    const kat2 = stale(31, 15, 20, 'Katarzyna Kowalska', U.dep1, 'Portfel', OLA, { paragon: 'KAT' }); // BŁĄD do korekty w filmie → Gotówka
    stale(31, 15, 50, 'Justyna Michalska', U.melt, 'Karta', MARTA);
    stale(31, 16, 0, 'Weronika Zając', U.oczy1, 'Przelew', JULIA);
    stale(31, 16, 30, 'Paulina Król', U.fala, 'Karta', OLA);
    stale(31, 17, 0, 'Dominika Wojciechowska', U.endo1, 'Karta', MARTA);
    stale(31, 17, 30, 'Izabela Pawlak', U.fala, 'Karta', JULIA);
    // 21.10 (środa) — słaby dzień: 480 zł
    stale(21, 10, 0, 'Barbara Kaczmarek', U.dep1, 'Karta', OLA);
    stale(21, 12, 30, 'Renata Piotrowska', U.oczy1, 'Gotówka', MARTA);
    stale(21, 16, 0, 'Sylwia Grabowska', U.oczy1, 'Karta', JULIA);
    // 15.10 — najlepszy paragon Julii: 600 + 200 + 180 = 980 (Lena Dąbrowska)
    const par = 'JULIA-980';
    stale(15, 11, 0, 'Lena Dąbrowska', U.dep6, null, JULIA, { paragon: par });
    stale(15, 11, 0, 'Lena Dąbrowska', U.masaz, null, JULIA, { paragon: par });
    stale(15, 11, 0, 'Lena Dąbrowska', U.oczy1, null, JULIA, { paragon: par });

    // cele zabiegów (poza stałymi) — Julia 12 800, Ola 11 200 (z Depilacją Katarzyny po korekcie), Marta 11 000
    const sumaZab = (kto) => rows.filter((r) => r.sprzedawca === kto && !r.kategoria && r.platnosc !== 'Portfel').reduce((a, r) => a + r.kwota, 0) + (kto === OLA ? 120 : 0);
    const cele = { [JULIA]: 12800 - sumaZab(JULIA), [OLA]: 11200 - sumaZab(OLA), [MARTA]: 11000 - sumaZab(MARTA) };
    const endoZostalo = 32 - rows.filter((r) => r.zabieg === 'Endermologia').length; // 28
    // Julia musi sprzedać: endo5, mezo1, melt, kons (reszta w stałych); NIE sprzedaje: endo10, pakiet, mezo4, oczy4
    const obowiazkowe = { [JULIA]: [U.endo5, U.mezo1, U.melt, U.kons, U.dep1, U.masaz], [OLA]: [U.endo10, U.mezo4, U.endo5], [MARTA]: [U.oczy4, U.endo5, U.endo5] };
    const zakazane = { [JULIA]: new Set(['Endermologia||10x', 'Pakiet łączony||5 × endermologia + 4 × Meltivio', 'Mezoterapia igłowa||4x', 'Oczyszczanie wodorowe||4x']), [OLA]: new Set(['Pakiet łączony||5 × endermologia + 4 × Meltivio']), [MARTA]: new Set(['Pakiet łączony||5 × endermologia + 4 × Meltivio']) };
    let endoDoRozdania = endoZostalo;
    for (const kto of SPRZEDAWCY) {
      let rem = cele[kto];
      for (const u of obowiazkowe[kto]) { rows.push(wZabieg(u, kto)); rem -= u.cena; if (u.kat === 'Endermologia') endoDoRozdania--; }
      const mojeEndo = kto === JULIA ? 9 : kto === OLA ? 9 : endoDoRozdania; // 9 + 9 + reszta = 28 (minus te z obowiązkowych)
      let dodaneEndo = 0;
      while (dodaneEndo < mojeEndo - (kto === MARTA ? 0 : 0) && rem > 2000) { const u = dodaneEndo % 6 === 2 ? U.endo5 : U.endo1; rows.push(wZabieg(u, kto)); rem -= u.cena; dodaneEndo++; endoDoRozdania--; }
      while (rem > 1200) { const u = losujWypelniacz(rem - 600); if (zakazane[kto].has(`${u.kat}||${u.war}`) || !osiagalne(rem - u.cena)) continue; rows.push(wZabieg(u, kto)); rem -= u.cena; }
      while (rem > 0) { const u = MALE.find((x) => x.cena <= rem && osiagalne(rem - x.cena)); if (!u) throw new Error('nie domknę ' + kto + ' ' + rem); rows.push(wZabieg(u, kto)); rem -= u.cena; }
    }
    // dopchnięcie Endermologii do 32 (gdyby pętle rozdały mniej): podmiana wypełniaczy 200 zł (Masaż) na Endermologię 1x
    let licz = rows.filter((r) => r.zabieg === 'Endermologia').length;
    for (const r of rows) { if (licz >= 32) break; if (r.zabieg === 'Masaż relaksacyjny 60 min' && !r.data && r.sprzedawca !== JULIA) { Object.assign(r, wZabieg(U.endo1, r.sprzedawca)); licz++; } }
    while (licz > 32) { const i = rows.findIndex((r) => r.zabieg === 'Endermologia' && r.szczegoly === '1x' && !r.data && r.sprzedawca !== JULIA); if (i < 0) break; Object.assign(rows[i], wZabieg(U.masaz, rows[i].sprzedawca)); licz--; }
    // kosmetyki / suplementy: Julia 12/3, Ola 9/4, Marta 9/3 (po jednym już w 31.10 u Julii i Oli)
    const prod = { [JULIA]: [11, 3], [OLA]: [9, 3], [MARTA]: [9, 3] };
    for (const kto of SPRZEDAWCY) { for (let i = 0; i < prod[kto][0]; i++) rows.push(wKosmetyk(kto)); for (let i = 0; i < prod[kto][1]; i++) rows.push(wSuplement(kto)); }

    // dni: bez 21 i 31 (stałe), reszta losowo; Julia — unikalna para (klientka, dzień) poza paragonem 980
    const dni = dniRobocze(y, m).filter((d) => d !== 21 && d !== 31);
    const juliaDni = new Set(['15|Lena Dąbrowska']);
    // dni dobierane „najmniej obciążony z pięciu najlżejszych” — równy, ale nie sztucznie płaski miesiąc;
    // dzięki temu żaden zwykły dzień nie spada poniżej środy 21.10 ani nie przebija soboty 31.10
    const obciazenie = {}; for (const d of dni) obciazenie[d] = 0;
    for (const r of rows) if (r.dzien && obciazenie[r.dzien] !== undefined) obciazenie[r.dzien] += r.kwota;
    const doRozdania = rows.filter((r) => !r.dzien).sort((x, y) => y.kwota - x.kwota);
    for (const r of doRozdania) {
      for (let proba = 0; proba < 50; proba++) {
        const najlzejsze = dni.slice().sort((x, y) => obciazenie[x] - obciazenie[y]).slice(0, 5);
        const d = najlzejsze[Math.floor(los() * najlzejsze.length)];
        const kl = wybierz(nazwy);
        if (kl === 'Katarzyna Kowalska') continue;
        if (r.sprzedawca === JULIA && !r.kategoria) { if (juliaDni.has(`${d}|${kl}`)) continue; juliaDni.add(`${d}|${kl}`); }
        r.dzien = d; r.klient = kl; obciazenie[d] += r.kwota; break;
      }
      if (!r.dzien) throw new Error('nie znalazłem dnia dla wiersza');
    }
    // płatności: cele miesiąca 6000/26 000/4000/6000; stałe już przypisane (31.10 i 21.10), reszta podzbiorami
    const celeP = { Gotówka: 6000, Karta: 26000, Blik: 4000, Przelew: 6000 };
    for (const r of rows) if (r.platnosc && r.platnosc !== 'Portfel') celeP[r.platnosc] -= r.kwota;
    celeP['Gotówka'] -= 120; // Depilacja Katarzyny po korekcie
    const wolne = rows.map((r, i) => (!r.platnosc ? i : -1)).filter((i) => i >= 0);
    let pozostale = wolne.slice();
    for (const met of ['Gotówka', 'Blik', 'Przelew']) {
      const wyb = podzbior(rows, pozostale, celeP[met]);
      if (!wyb) throw new Error('nie składam płatności ' + met + ' ' + celeP[met]);
      for (const i of wyb) rows[i].platnosc = met;
      const zb = new Set(wyb); pozostale = pozostale.filter((i) => !zb.has(i));
    }
    for (const i of pozostale) rows[i].platnosc = 'Karta';
    const sumaKarta = pozostale.reduce((a, i) => a + rows[i].kwota, 0);
    if (sumaKarta !== celeP['Karta']) throw new Error(`karta ${sumaKarta} ≠ ${celeP['Karta']}`);

    rozkladNaDni(rows, y, m, nazwy, { dni });
    nadajId(rows, zajete);
    // kontrola dnia: 31.10 musi być maksimum, 21.10 minimum
    const perDzien = {}; for (const r of rows) if (r.platnosc !== 'Portfel') perDzien[r.dzien] = (perDzien[r.dzien] || 0) + r.kwota;
    perDzien[31] += 120;
    const inne = Object.entries(perDzien).filter(([d]) => Number(d) !== 31 && Number(d) !== 21).map(([, v]) => v);
    console.log(`październik: dni ${Object.keys(perDzien).length}, 31.10 = ${perDzien[31]}, 21.10 = ${perDzien[21]}, inne dni min ${Math.min(...inne)} max ${Math.max(...inne)}`);
    if (Math.max(...inne) >= perDzien[31] || Math.min(...inne) <= perDzien[21]) throw new Error('rozkład dni nie spełnia kontraktu (sobota/środa) — zmień ziarno');
    kat1.idZadatku = 'DEP-FILM-KAT';
    wszystkie.push(...rows);
    stan.katarzyna = { fala: kat1.id, depilacja: kat2.id };
  }

  if (SUCHO) {
    const perM = {}; for (const r of wszystkie) { const m = r.data.slice(0, 7); perM[m] = perM[m] || { n: 0, s: 0, portfel: 0 }; perM[m].n++; if (r.platnosc === 'Portfel') perM[m].portfel += r.kwota; else perM[m].s += r.kwota; }
    console.log('NA SUCHO — wierszy: ' + wszystkie.length); for (const m of Object.keys(perM).sort()) console.log(`  ${m}: ${perM[m].n} wierszy, suma ${perM[m].s} (portfel ${perM[m].portfel})`);
    const paz = wszystkie.filter((r) => r.data.startsWith('2026-10'));
    const pracownicy = {}; for (const r of paz) { const p = pracownicy[r.sprzedawca] = pracownicy[r.sprzedawca] || { zab: 0, kos: 0, nk: 0, sup: 0, ns: 0 }; if (r.kategoria === 'Kosmetyk') { p.kos += r.kwota; p.nk++; } else if (r.kategoria === 'Suplement') { p.sup += r.kwota; p.ns++; } else if (r.platnosc !== 'Portfel') p.zab += r.kwota; }
    console.log('  X pracownicy: ' + JSON.stringify(pracownicy) + ' (Ola +120 po korekcie)');
    const plat = {}; for (const r of paz) plat[r.platnosc] = (plat[r.platnosc] || 0) + r.kwota; console.log('  X płatności: ' + JSON.stringify(plat));
    const d31 = {}; for (const r of paz.filter((x) => x.data.startsWith('2026-10-31'))) d31[r.platnosc] = (d31[r.platnosc] || 0) + r.kwota; console.log('  31.10: ' + JSON.stringify(d31));
    const endo = {}; for (const r of wszystkie.filter((x) => x.zabieg === 'Endermologia' && x.data >= '2026')) endo[r.data.slice(0, 7)] = (endo[r.data.slice(0, 7)] || 0) + 1; console.log('  Endermologia 2026: ' + JSON.stringify(endo));
    const jul = {}; for (const r of paz.filter((x) => x.sprzedawca === JULIA && !x.kategoria)) { const k = r.data.slice(0, 10) + ' ' + r.klient; jul[k] = (jul[k] || 0) + r.kwota; } console.log('  paragony Julii top3: ' + Object.entries(jul).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x.join(' = ')).join(' | '));
    const ids = new Set(wszystkie.map((r) => r.id)); if (ids.size !== wszystkie.length) throw new Error('powtórzone id!');
    return;
  }

  // ── 6. zapis Sprzedaz ──
  const kolumny = ['id', 'tenant_id', 'data_sprzedazy', 'klient', 'zabieg', 'sprzedawca', 'kwota', 'komentarz', 'szczegoly', 'status', 'platnosc', 'id_klienta', 'pracownik_dodajacy', 'id_zadatku', 'data_waznosci', 'kategoria_produktu', 'typ_zabiegu', 'czy_rozliczone'];
  const wartosci = wszystkie.map((r) => {
    const k = K(r.klient);
    const [yy, mm, dd] = r.data.slice(0, 10).split('-').map(Number);
    return [r.id, T, r.data, r.klient, r.zabieg, r.sprzedawca, r.kwota.toFixed(2), r.komentarz || null, r.szczegoly, 'AKTYWNY', r.platnosc, k.id, 'Marta', r.idZadatku || null, r.wazn ? plusDni(yy, mm, dd, r.wazn) : null, r.kategoria, r.typ, 0];
  });
  for (let i = 0; i < wartosci.length; i += 300) {
    await q(`INSERT INTO Sprzedaz (${kolumny.join(', ')}) VALUES ?`, [wartosci.slice(i, i + 300)]);
  }
  console.log(`Sprzedaz: ${wartosci.length} wierszy`);

  // ── 7. zadatek Katarzyny (wpłata 28.09 — liczy się we wrześniu; wykorzystany 31.10) ──
  await q(`INSERT INTO Zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon, czy_rozliczone) VALUES (?, ?, ?, ?, ?, 'WPŁATA', 250.00, 'Przelew', ?, 'WYKORZYSTANY', ?, 0, 0)`,
    ['DEP-FILM-KAT', T, K('Katarzyna Kowalska').id, '2026-09-28 10:00:00', 'Katarzyna Kowalska', 'Fala uderzeniowa — rezerwacja terminu 31.10', MARTA]);

  // ── 8. koszty: jeden wiersz Koszty na miesiąc + rozbicie na 6 kategorii ──
  const kategorie = await q(`SELECT id, nazwa FROM Koszty_Kategorie WHERE tenant_id = ? ORDER BY lp`, [T]);
  const kat = (n) => { const k = kategorie.find((x) => x.nazwa === n); if (!k) throw new Error('brak kategorii kosztów ' + n); return k.id; };
  for (const [ym, kwota] of koszty) {
    await q(`INSERT INTO Koszty (id, tenant_id, data_kosztu, kwota, opis) VALUES (?, ?, ?, ?, 'Planowane koszty')`, ['FILM-AN-K-' + ym, T, ym + '-01', kwota.toFixed(2)]);
    const marketing = Math.round(kwota * 0.05 / 50) * 50, preparaty = Math.round(kwota * 0.13 / 50) * 50;
    const czynsz = 4200, leasing = 2150, mediaS = 900, mediaZ = 400;
    const wynagrodzenia = kwota - czynsz - leasing - mediaS - mediaZ - marketing - preparaty;
    const szcz = [['Czynsz', czynsz, 0], ['Media', mediaS, mediaZ], ['Wynagrodzenia', wynagrodzenia, 0], ['Preparaty i materiały', 0, preparaty], ['Marketing', 0, marketing], ['Leasing urządzeń', leasing, 0]];
    for (const [n, s, z] of szcz) await q(`INSERT INTO Koszty_Szczegoly (id, tenant_id, miesiac_rok, kategoria_id, czesc_stala, czesc_zmienna) VALUES (?, ?, ?, ?, ?, ?)`, [randomUUID(), T, ym, kat(n), s.toFixed(2), z.toFixed(2)]);
  }
  console.log(`Koszty: ${koszty.length} miesięcy`);
  fs.writeFileSync(STAN, JSON.stringify(stan, null, 0));

  // ── 9. kontrola formułami analityki ──
  const sumaMies = async (ym) => {
    const [s] = await q(`SELECT COALESCE(SUM(kwota),0) s FROM Sprzedaz WHERE tenant_id=? AND DATE_FORMAT(data_sprzedazy,'%Y-%m')=? AND COALESCE(status,'') NOT IN ('USUNIĘTY','SCALONY') AND LOWER(platnosc) NOT IN ('mix','portfel')`, [T, ym]);
    const [z] = await q(`SELECT COALESCE(SUM(kwota),0) s FROM Zadatki WHERE tenant_id=? AND DATE_FORMAT(data_wplaty,'%Y-%m')=? AND typ='WPŁATA' AND COALESCE(status,'') NOT IN ('USUNIĘTY','SCALONY')`, [T, ym]);
    return Number(s.s) + Number(z.s);
  };
  console.log('\nKONTROLA (formuły Miesiąc/Rok):');
  for (const ym of ['2026-08', '2026-09', '2026-10']) console.log(`  ${ym}: ${await sumaMies(ym)} (październik przed korektą = 41 880, po korekcie 42 000)`);
  const rok = await q(`SELECT DATE_FORMAT(data_sprzedazy,'%m') m, SUM(kwota) s FROM Sprzedaz WHERE tenant_id=? AND YEAR(data_sprzedazy)=2025 AND platnosc NOT LIKE '%portfel%' GROUP BY m ORDER BY m`, [T]);
  console.log('  2025: ' + rok.map((r) => `${r.m}=${Number(r.s)}`).join(' '));
  const plat = await q(`SELECT platnosc, SUM(kwota) s FROM Sprzedaz WHERE tenant_id=? AND DATE_FORMAT(data_sprzedazy,'%Y-%m')='2026-10' GROUP BY platnosc`, [T]);
  console.log('  X płatności: ' + plat.map((r) => `${r.platnosc}=${Number(r.s)}`).join(' ') + ' (Gotówka +120 po korekcie)');
  const dzien = await q(`SELECT platnosc, SUM(kwota) s, COUNT(*) n FROM Sprzedaz WHERE tenant_id=? AND DATE(data_sprzedazy)='2026-10-31' GROUP BY platnosc`, [T]);
  console.log('  31.10: ' + dzien.map((r) => `${r.platnosc}=${Number(r.s)}(${r.n})`).join(' '));
  const prac = await q(`SELECT sprzedawca, SUM(CASE WHEN kategoria_produktu IS NULL AND platnosc<>'Portfel' THEN kwota ELSE 0 END) zab, SUM(CASE WHEN kategoria_produktu='Kosmetyk' THEN kwota ELSE 0 END) kos, SUM(CASE WHEN kategoria_produktu='Kosmetyk' THEN 1 ELSE 0 END) nk, SUM(CASE WHEN kategoria_produktu='Suplement' THEN kwota ELSE 0 END) sup, SUM(CASE WHEN kategoria_produktu='Suplement' THEN 1 ELSE 0 END) ns FROM Sprzedaz WHERE tenant_id=? AND DATE_FORMAT(data_sprzedazy,'%Y-%m')='2026-10' GROUP BY sprzedawca`, [T]);
  console.log('  X pracownicy: ' + prac.map((r) => `${r.sprzedawca}: zab=${Number(r.zab)} kos=${Number(r.kos)}/${r.nk} sup=${Number(r.sup)}/${r.ns}`).join(' | ') + ' (Ola +120 po korekcie)');
  const endo = await q(`SELECT DATE_FORMAT(data_sprzedazy,'%Y-%m') m, COUNT(*) n, SUM(kwota) s FROM Sprzedaz WHERE tenant_id=? AND zabieg='Endermologia' AND data_sprzedazy>='2026-01-01' GROUP BY m ORDER BY m`, [T]);
  console.log('  Endermologia 2026: ' + endo.map((r) => `${r.m}=${r.n} (${Number(r.s)} zł)`).join(' '));
  const pak = await q(`SELECT DATE_FORMAT(data_sprzedazy,'%Y-%m') m, COUNT(*) n FROM Sprzedaz WHERE tenant_id=? AND zabieg='Pakiet łączony' AND data_sprzedazy>='2026-07-01' GROUP BY m ORDER BY m`, [T]);
  console.log('  Pakiet łączony 2026 VII–X: ' + pak.map((r) => `${r.m}=${r.n}`).join(' '));
  const parag = await q(`SELECT DATE(data_sprzedazy) d, klient, SUM(kwota) s FROM Sprzedaz WHERE tenant_id=? AND sprzedawca=? AND DATE_FORMAT(data_sprzedazy,'%Y-%m')='2026-10' AND kategoria_produktu IS NULL AND platnosc<>'Portfel' GROUP BY d, klient ORDER BY s DESC LIMIT 3`, [T, JULIA]);
  console.log('  paragony Julii (top 3): ' + parag.map((r) => `${r.d} ${r.klient} ${Number(r.s)}`).join(' | '));
  const wariantyJulii = await q(`SELECT DISTINCT CONCAT(zabieg,'||',szczegoly) k FROM Sprzedaz WHERE tenant_id=? AND sprzedawca=? AND DATE_FORMAT(data_sprzedazy,'%Y-%m')='2026-10' AND kategoria_produktu IS NULL`, [T, JULIA]);
  const uslugi = await q(`SELECT CONCAT(kategoria,'||',wariant) k FROM Uslugi WHERE tenant_id=?`, [T]);
  const maJ = new Set(wariantyJulii.map((r) => r.k));
  console.log('  Julia — bez sprzedaży: ' + uslugi.map((r) => r.k).filter((k) => !maJ.has(k)).join(' ; '));
  console.log('\nZASIEW GOTOWY. Katarzyna: ' + JSON.stringify(stan.katarzyna));
}

main().then(() => db.end()).catch((e) => { console.error('BŁĄD ZASIEWU: ' + e.message); console.error(e.stack); db.end(); process.exit(1); });
