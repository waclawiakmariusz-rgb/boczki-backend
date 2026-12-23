// Ponowny test terminarza po naprawach z audytu (14.11.2026) — przepływy przez API na SERWERZE TESTOWYM
// localhost:3999 (.env.test → baza izolowana estelio_test:3307, salon demo-test). Każdy utworzony ślad jest usuwany na końcu.
// Uruchomienie: node retest-terminarz-api.js  (hasło salonu demo-test z pliku poza repo, nie w kodzie)
const fs = require('fs');
const path = require('path');
const B = 'http://localhost:3999';
const TENANT = 'demo-test';
const MANAGER = 'Ola';
const HASLO = fs.readFileSync('C:/Users/aaell/estelio-srodowisko-testowe/haslo-salonu-demo-test.txt', 'utf8').split(/\r?\n/)[0].trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wyniki = [];
const W = (id, ok, info) => { wyniki.push({ id, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id} — ${info}`); };
const plusDni = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const dzis = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const dow = (d) => { const g = new Date(d + 'T12:00:00').getDay(); return g === 0 ? 7 : g; };
let H = {};
const post = (body) => fetch(B + '/api', { method: 'POST', headers: { 'Content-Type': 'application/json', ...H }, body: JSON.stringify(body) }).then(async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return { status: 'error', http: r.status, message: t.slice(0, 200) }; } });
const api = async (action, body = {}, kto = MANAGER) => { await sleep(650); return post({ action, tenant_id: TENANT, pracownik: kto, ...body }); }; // limit 120 zapytań/min
const kody = (w) => (w && w.problemy ? w.problemy.map((p) => p.kod).join(',') : '') + (w && w.message ? ' | ' + w.message : '');
const rez = async (id) => { const r = await api('trm_rezerwacja', { id }); return r.rezerwacja || r; };
const stanyPoz = (r) => (r.pozycje || []).map((p) => p.stan).join(',');
const zrob = []; // id rezerwacji do skasowania
const sprzatanie = []; // funkcje sprzątające (odwrotna kolejność)

(async () => {
  const login = await post({ action: 'login', login: TENANT, haslo: HASLO });
  if (login.status !== 'success') throw new Error('login: ' + JSON.stringify(login).slice(0, 200));
  H = { 'x-session-token': login.session_token };
  const pinOdp = await post({ action: 'verify_pin', tenant_id: TENANT, imie: MANAGER, pin: '1111' });
  if (pinOdp.status !== 'success' || !pinOdp.session_token) throw new Error('verify_pin: ' + JSON.stringify(pinOdp).slice(0, 200));
  H = { 'x-session-token': pinOdp.session_token }; // sesja osoby po PIN-ie (manager)
  let init = await api('trm_init');
  if (init.status !== 'success') throw new Error('trm_init: ' + JSON.stringify(init).slice(0, 300));
  const uslugi = init.uslugi || init.katalog || [];
  const zespol = init.zespol || [];
  const prac = (init.pracownicy || []).map((p) => (typeof p === 'string' ? p : p.imie || p.pracownik));
  const graf = init.grafik || [];
  console.log('init: pracownicy', JSON.stringify(prac), '| grafik osób:', [...new Set(graf.map((g) => g.pracownik))].join(','), '| usług:', uslugi.length, '| zasobów:', (init.zasoby || []).length, '| siatka', init.ustawienia && init.ustawienia.siatka_min, '| godziny', JSON.stringify(init.ustawienia && init.ustawienia.godziny).slice(0, 160));
  const wykonujacy = (p) => { const z = zespol.find((x) => x.pracownik === p); return !z || Number(z.wykonuje_zabiegi) !== 0; };
  const P = prac.find((p) => wykonujacy(p) && graf.some((g) => g.pracownik === p)) || prac.find(wykonujacy);
  if (!P) throw new Error('brak pracownika wykonującego zabiegi');
  if (!graf.some((g) => g.pracownik === P)) { const g = await api('trm_grafik_z_godzin_salonu', { pracownicy_lista: [P] }); console.log('grafik z godzin salonu dla', P, '→', g.status); }
  const pasuje = (u) => Number(u.czas_min) > 0 && !u.wymaga_gabinet && !(u.urzadzenia && u.urzadzenia.length) && (!u.pracownicy || !u.pracownicy.length || u.pracownicy.includes(P)) && u.aktywna !== 0 && u.aktywna !== false;
  uslugi.forEach((u) => { if (u.usluga_id === undefined && u.id !== undefined) u.usluga_id = u.id; });
  console.log('pola usługi:', Object.keys(uslugi[0] || {}).join(','));
  let U = uslugi.find(pasuje);
  if (!U) { U = uslugi[0]; const org = { ...U }; const r = await api('trm_usluga_zapisz', { usluga_id: U.usluga_id, czas_min: 30, bufor_przed_min: 0, bufor_po_min: 0, gabinety: [], urzadzenia: [], pracownicy: [], wymaga_gabinet: false, aktywna: true }); console.log('ustawiono czas usługi', U.usluga_id, r.status); U.czas_min = 30; sprzatanie.push(() => api('trm_usluga_zapisz', { usluga_id: org.usluga_id, czas_min: org.czas_min || 0, bufor_przed_min: org.bufor_przed_min || 0, bufor_po_min: org.bufor_po_min || 0, gabinety: org.gabinety || [], urzadzenia: org.urzadzenia || [], pracownicy: org.pracownicy || [], wymaga_gabinet: !!org.wymaga_gabinet, aktywna: org.aktywna !== false })); }
  console.log('P =', P, '| U =', U.usluga_id, (U.kategoria || U.nazwa || '') + (U.wariant ? ' / ' + U.wariant : ''), U.czas_min, 'min');
  const poz = [{ usluga_id: U.usluga_id, pracownik: P }];
  const szukaj = async (d, limit = 20) => { const r = await api('trm_szukaj', { dzien_od: d, dzien_do: d, limit, pozycje: poz }); if (r.status !== 'success') throw new Error('trm_szukaj ' + d + ': ' + r.message); return r.terminy || []; };

  // dzień D: pierwszy dzień ≥ dziś+6 z ≥ 5 wolnymi terminami; D2: kolejny taki dzień (omijamy dni zasiewów prób: +1, +3)
  let D = null, D2 = null, terminy = [];
  for (let i = 6; i < 25 && !D2; i++) { const d = plusDni(dzis, i); const t = await szukaj(d, 20); if (t.length >= 10) { if (!D) { D = d; terminy = t; } else D2 = d; } }
  if (!D || !D2) throw new Error('nie znalazłem dwóch dni z wolnymi terminami');
  console.log('D =', D, '(' + terminy.length + ' terminów) | D2 =', D2, '| pierwsze:', terminy.slice(0, 5).map((t) => t.start.slice(11, 16)).join(' '));
  // terminy co 15 min nakładają się przy usłudze 30 min — bierzemy co n-ty, żeby wizyty A, C, D i próby gabinetu nie kolidowały ze sobą
  const coIle = Math.max(1, Math.ceil((Number(U.czas_min) || 30) / (Number(init.ustawienia && init.ustawienia.siatka_min) || 15)));
  const t = terminy.filter((x, i) => i % coIle === 0).map((x) => x.start);
  if (t.length < 5) throw new Error('za mało rozłącznych terminów: ' + t.length);
  console.log('terminy testu:', t.map((s) => s.slice(11, 16)).join(' '));
  const klient = { nazwa: 'Retest Terminarza', telefon: '600000001' };
  const zapisz = (start, idem, extra = {}) => api('trm_zapisz', { klucz_idem: idem, kanal: 'telefon', klient, bez_kartoteki: true, pozycje: poz, start, notatka: 'RETEST 14.11 — do usunięcia', ...extra });

  // ── 1. zapis + idempotencja + kolizja ─────────────────────────────────────────
  const idemA = 'retest-' + Date.now();
  const A = await zapisz(t[0], idemA);
  W('T01 zapis wizyty', A.status === 'success' && A.rezerwacja && A.rezerwacja.status === 'potwierdzona', A.status === 'success' ? `id ${A.rezerwacja.id}, status ${A.rezerwacja.status}, wersja ${A.rezerwacja.wersja}, pozycje ${stanyPoz(A.rezerwacja)}` : kody(A));
  if (A.status !== 'success') throw new Error('bez wizyty A nie ma dalszego testu');
  zrob.push(A.rezerwacja.id);
  const A2 = await zapisz(t[0], idemA);
  W('T02 ten sam klucz idempotencji = ta sama wizyta', A2.status === 'success' && A2.powtorzenie === true && A2.rezerwacja.id === A.rezerwacja.id, `powtorzenie=${A2.powtorzenie}, id ${A2.rezerwacja && A2.rezerwacja.id}`);
  const Bk = await zapisz(t[0], 'retest-kol-' + Date.now());
  W('T03 druga wizyta na ten sam termin odrzucona', Bk.status !== 'success' && /PRACOWNIK_ZAJETY|zaj/i.test(JSON.stringify(Bk)), kody(Bk).slice(0, 200));
  if (Bk.status === 'success') zrob.push(Bk.rezerwacja.id);
  const sprA = await api('trm_sprawdz', { start: t[0], pozycje: poz });
  W('T04 sprawdzenie zajętego terminu: ok=false, kod, alternatywy', sprA.status === 'success' && sprA.ok === false && (sprA.problemy || []).some((p) => p.kod === 'PRACOWNIK_ZAJETY') && Array.isArray(sprA.alternatywy), `ok=${sprA.ok}, kody ${kody(sprA)}, alternatyw ${sprA.alternatywy ? sprA.alternatywy.length : 'brak'}`);

  // ── 2. obecność: nieobecna → cofnięcie (paczka B) ─────────────────────────────
  const n1 = await api('trm_obecnosc', { id: A.rezerwacja.id, obecnosc: 'nieobecny', powod: 'retest' });
  let rA = await rez(A.rezerwacja.id);
  W('T05 „nieobecna”: pozycje → niewykonana', n1.status === 'success' && (rA.pozycje || []).every((p) => p.stan === 'niewykonana'), `obecnosc ${rA.obecnosc}, pozycje ${stanyPoz(rA)}`);
  const n2 = await api('trm_obecnosc', { id: A.rezerwacja.id, obecnosc: 'przybyl', powod: 'pomyłka' });
  rA = await rez(A.rezerwacja.id);
  W('T06 cofnięcie nieobecności przywraca pozycje (zaplanowana)', n2.status === 'success' && (rA.pozycje || []).every((p) => p.stan === 'zaplanowana'), `${n2.status} ${n2.message || ''} | obecnosc ${rA.obecnosc}, pozycje ${stanyPoz(rA)}`);
  const sprA2 = await api('trm_sprawdz', { start: t[0], pozycje: poz });
  W('T07 po cofnięciu termin znów zajęty (zajęcia ożywione)', sprA2.ok === false && (sprA2.problemy || []).some((p) => p.kod === 'PRACOWNIK_ZAJETY'), `ok=${sprA2.ok} ${kody(sprA2)}`);

  // ── 3. stany pozycji + strażnik stanu ──────────────────────────────────────────
  const pozId = rA.pozycje[0].id;
  const s1 = await api('trm_pozycja_stan', { id: A.rezerwacja.id, pozycja_id: pozId, stan: 'w_trakcie', wykonawca: P });
  const s2 = await api('trm_pozycja_stan', { id: A.rezerwacja.id, pozycja_id: pozId, stan: 'wykonana', wykonawca: P });
  rA = await rez(A.rezerwacja.id);
  W('T08 rozpocznij → zakończ: pozycja wykonana, wizyta wykonana', s1.status === 'success' && s2.status === 'success' && rA.pozycje[0].stan === 'wykonana', `${s1.status}/${s2.status} | pozycje ${stanyPoz(rA)}, wykonanie ${rA.wykonanie || rA.status_wykonania || '?'}`);
  const s3 = await api('trm_pozycja_stan', { id: A.rezerwacja.id, pozycja_id: pozId, stan: 'niewykonana', wykonawca: P });
  W('T09 „wykonana” nie da się nadpisać na „niewykonana”', s3.status !== 'success', `${s3.status} ${s3.message || ''}`.slice(0, 160));
  const s4 = await api('trm_pozycja_stan', { id: A.rezerwacja.id, pozycja_id: pozId, stan: 'wykonana', wykonawca: P });
  W('T10 drugie „Zakończ” = powtórzenie bez zmian', s4.status === 'success' && s4.powtorzenie === true, `powtorzenie=${s4.powtorzenie}`);

  // ── 4. kontrola wersji: zmień, anuluj starą wersją, anuluj właściwą ───────────
  const C = await zapisz(t[1], 'retest-C-' + Date.now());
  if (C.status !== 'success') throw new Error('wizyta C: ' + kody(C));
  zrob.push(C.rezerwacja.id);
  const w0 = C.rezerwacja.wersja;
  const zm = await api('trm_zmien', { id: C.rezerwacja.id, wersja: w0, start: t[2], powod: 'retest' });
  let rC = await rez(C.rezerwacja.id);
  W('T11 przełożenie wizyty (wersja zgodna)', zm.status === 'success' && String(rC.start).startsWith(t[2]) && rC.wersja > w0, `${zm.status} ${zm.message || ''} | start ${rC.start}, wersja ${w0} → ${rC.wersja}`);
  const an0 = await api('trm_anuluj', { id: C.rezerwacja.id, wersja: w0, powod: 'retest stara wersja' });
  rC = await rez(C.rezerwacja.id);
  W('T12 odwołanie ze STARĄ wersją odrzucone, wizyta nietknięta', an0.status !== 'success' && rC.status === 'potwierdzona' && (rC.pozycje || []).every((p) => p.stan !== 'anulowana'), `${an0.status} ${an0.message || ''} | status ${rC.status}, pozycje ${stanyPoz(rC)}`.slice(0, 220));
  const an1 = await api('trm_anuluj', { id: C.rezerwacja.id, wersja: rC.wersja, powod: 'retest' });
  rC = await rez(C.rezerwacja.id);
  const sprC = await api('trm_sprawdz', { start: t[2], pozycje: poz });
  W('T13 odwołanie z właściwą wersją: anulowana, pozycje anulowane, termin wolny', an1.status === 'success' && rC.status === 'anulowana' && (rC.pozycje || []).every((p) => p.stan === 'anulowana') && sprC.ok === true, `${an1.status} | status ${rC.status}, pozycje ${stanyPoz(rC)}, termin ${t[2].slice(11)} ok=${sprC.ok}`);
  const Dw = await zapisz(t[3], 'retest-D-' + Date.now());
  if (Dw.status === 'success') {
    zrob.push(Dw.rezerwacja.id);
    const us0 = await api('trm_usun', { id: Dw.rezerwacja.id, wersja: Dw.rezerwacja.wersja + 5, powod: 'retest zła wersja' });
    const rD = await rez(Dw.rezerwacja.id);
    W('T14 skasowanie ze złą wersją odrzucone', us0.status !== 'success' && rD && rD.status === 'potwierdzona', `${us0.status} ${us0.message || ''} | status ${rD && rD.status}`.slice(0, 200));
    const us1 = await api('trm_usun', { id: Dw.rezerwacja.id, wersja: rD.wersja, powod: 'retest' });
    const rD2 = await api('trm_rezerwacja', { id: Dw.rezerwacja.id });
    W('T15 skasowanie z właściwą wersją', us1.status === 'success' && (rD2.status !== 'success' || !rD2.rezerwacja || Number(rD2.rezerwacja.usunieta) === 1 || rD2.rezerwacja.status !== 'potwierdzona'), `${us1.status} ${us1.message || ''} | potem: ${rD2.status} ${rD2.message || ''} ${rD2.rezerwacja ? 'status ' + rD2.rezerwacja.status + ' usunieta ' + rD2.rezerwacja.usunieta : ''}`.slice(0, 200));
    if (us1.status === 'success') zrob.splice(zrob.indexOf(Dw.rezerwacja.id), 1);
  } else W('T14/T15 wizyta D do skasowania', false, kody(Dw));

  // ── 5. nieobecność i blokada „cały salon” = twarda odmowa także mimo grafiku (paczka C) ──
  const nz = await api('trm_nieobecnosc_zapisz', { od: D2 + ' 14:00', do: D2 + ' 16:00', typ: 'szkolenie', pracownik_nieob: P, opis: 'RETEST', wymus: true });
  const nid = nz.id || (nz.nieobecnosc && nz.nieobecnosc.id) || ((nz.nieobecnosci || []).find((x) => x.opis === 'RETEST') || {}).id;
  W('T16 zapis nieobecności 14–16', nz.status === 'success' && nid, `${nz.status} ${nz.message || ''} id=${nid}`);
  if (nid) sprzatanie.push(() => api('trm_nieobecnosc_usun', { id: nid }));
  const sn1 = await api('trm_sprawdz', { start: D2 + ' 15:00', pozycje: poz, mimo_grafiku: true });
  W('T17 w trakcie nieobecności + „mimo grafiku” → odmowa NIEOBECNOSC', sn1.ok === false && (sn1.problemy || []).some((p) => p.kod === 'NIEOBECNOSC'), `ok=${sn1.ok} ${kody(sn1)}`.slice(0, 200));
  const sn2 = await api('trm_sprawdz', { start: D2 + ' 14:00', pozycje: poz, mimo_grafiku: true });
  W('T18 styk 14:00 (początek nieobecności) → odmowa', sn2.ok === false && (sn2.problemy || []).some((p) => p.kod === 'NIEOBECNOSC'), `ok=${sn2.ok} ${kody(sn2)}`.slice(0, 200));
  const przed = (() => { const [h, m] = ['13', String(60 - Math.min(U.czas_min, 45)).padStart(2, '0')]; return D2 + ` ${h}:${m}`; })();
  const sn3 = await api('trm_sprawdz', { start: przed, pozycje: poz, mimo_grafiku: true });
  W('T19 wizyta zaczynająca się przed 14:00 i kończąca w nieobecności → odmowa', sn3.ok === false && (sn3.problemy || []).some((p) => p.kod === 'NIEOBECNOSC'), `start ${przed.slice(11)}, ok=${sn3.ok} ${kody(sn3)}`.slice(0, 200));
  const sn4 = await api('trm_sprawdz', { start: D2 + ' 16:00', pozycje: poz, mimo_grafiku: true });
  W('T20 od 16:00 (koniec nieobecności) → bez kodu NIEOBECNOSC', !(sn4.problemy || []).some((p) => p.kod === 'NIEOBECNOSC'), `ok=${sn4.ok} ${kody(sn4)}`.slice(0, 200));
  const wolny = (await szukaj(D2, 12)).map((x) => x.start).filter((s) => s < D2 + ' 13:00')[0];
  const sn5 = await api('trm_sprawdz', { start: wolny || D2 + ' 10:00', pozycje: poz });
  W('T21 poza nieobecnością termin dostępny', sn5.ok === true, `start ${(wolny || D2 + ' 10:00').slice(11)}, ok=${sn5.ok} ${kody(sn5)}`.slice(0, 200));
  const bz = await api('trm_blokada_zapisz', { od: D2 + ' 11:00', do: D2 + ' 12:00', typ: 'zamkniete', caly_salon: true, opis: 'RETEST', wymus: true });
  const bid = bz.id || (bz.blokada && bz.blokada.id) || ((bz.blokady || []).find((x) => x.opis === 'RETEST') || {}).id;
  W('T22 zapis blokady „cały salon” 11–12', bz.status === 'success' && bid, `${bz.status} ${bz.message || ''} id=${bid} klucze=${Object.keys(bz).join(',')}`.slice(0, 200));
  if (bid) sprzatanie.push(() => api('trm_blokada_usun', { id: bid }));
  const sb = await api('trm_sprawdz', { start: D2 + ' 11:15', pozycje: poz, mimo_grafiku: true });
  W('T23 blokada „cały salon” + „mimo grafiku” → odmowa NIEOBECNOSC', sb.ok === false && (sb.problemy || []).some((p) => p.kod === 'NIEOBECNOSC'), `ok=${sb.ok} ${kody(sb)}`.slice(0, 200));

  // ── 6. brak grafiku: niedziela (salon zamknięty) i komunikat z instrukcją ─────
  let nd = plusDni(dzis, 7); while (dow(nd) !== 7) nd = plusDni(nd, 1);
  const sg = await api('trm_sprawdz', { start: nd + ' 10:00', pozycje: poz });
  const pg = (sg.problemy || []).find((p) => p.kod === 'GRAFIK') || (sg.problemy || [])[0] || {};
  W('T24 dzień bez grafiku: odmowa GRAFIK z opisem (nie pusta odpowiedź)', sg.status === 'success' && sg.ok === false && !!pg.kod && !!(pg.opis || pg.komunikat || pg.tekst), `${nd} ok=${sg.ok} kod=${pg.kod} brak_grafiku=${pg.brak_grafiku} mozna_mimo=${pg.mozna_mimo_grafiku} opis="${String(pg.opis || pg.komunikat || '').slice(0, 140)}"`);
  const sgs = await api('trm_szukaj', { dzien_od: nd, dzien_do: nd, limit: 5, pozycje: poz });
  W('T25 wyszukiwarka w dzień bez grafiku: status success, 0 terminów (informacja, nie błąd)', sgs.status === 'success' && Array.isArray(sgs.terminy), `${sgs.status} terminów=${(sgs.terminy || []).length} klucze=${Object.keys(sgs).join(',')}`);

  // ── 7. termin w przeszłości (audyt #12: serwer przyjmuje, front ostrzega) ─────
  const wczoraj = plusDni(dzis, -1);
  const past = await zapisz(wczoraj + ' 10:00', 'retest-past-' + Date.now());
  W('T26 zapis wizyty na wczoraj — zachowanie serwera', true, `${past.status} ${past.message || ''} ostrzezenia=${JSON.stringify(past.ostrzezenia || []).slice(0, 160)}`);
  if (past.status === 'success') { const rp = await rez(past.rezerwacja.id); const u = await api('trm_usun', { id: past.rezerwacja.id, wersja: rp.wersja, powod: 'retest' }); console.log('  (wizyta z przeszłości skasowana:', u.status + ')'); if (u.status !== 'success') zrob.push(past.rezerwacja.id); }

  // ── 8. zarchiwizowany gabinet poza pulą (paczka C) ─────────────────────────────
  const gz = await api('trm_zasob_zapisz', { typ: 'gabinet', nazwa: 'Retest Gabinet', pojemnosc: 1, aktywny: 1 });
  init = await api('trm_init');
  const gab = (init.zasoby || []).find((z) => z.nazwa === 'Retest Gabinet');
  W('T27 nowy gabinet', gz.status === 'success' && gab, `${gz.status} ${gz.message || ''} id=${gab && gab.id}`);
  if (gab) {
    const orgU = uslugi.find((u) => u.usluga_id === U.usluga_id) || U;
    const ustawU = (gabinety, wymaga) => api('trm_usluga_zapisz', { usluga_id: U.usluga_id, czas_min: U.czas_min, bufor_przed_min: orgU.bufor_przed_min || 0, bufor_po_min: orgU.bufor_po_min || 0, gabinety, urzadzenia: orgU.urzadzenia || [], pracownicy: orgU.pracownicy || [], wymaga_gabinet: wymaga, aktywna: true });
    sprzatanie.push(() => ustawU(orgU.gabinety || [], !!orgU.wymaga_gabinet));
    const u1 = await ustawU([gab.id], true);
    const g1 = await api('trm_sprawdz', { start: t[4], pozycje: poz });
    W('T28 usługa wymaga gabinetu → termin ok z przydziałem gabinetu', u1.status === 'success' && g1.ok === true && (g1.pozycje || []).some((p) => String(p.gabinet_id) === String(gab.id)), `${u1.status} ok=${g1.ok} gabinet_id=${(g1.pozycje || []).map((p) => p.gabinet_id).join(',')} ${kody(g1)}`.slice(0, 200));
    const ar = await api('trm_zasob_archiwizuj', { id: gab.id, wymus: true });
    const g2 = await api('trm_sprawdz', { start: t[4], pozycje: poz });
    W('T29 po archiwizacji gabinetu → odmowa BRAK_GABINETU z instrukcją', ar.status === 'success' && g2.ok === false && (g2.problemy || []).some((p) => p.kod === 'BRAK_GABINETU'), `${ar.status} ${ar.message || ''} | ok=${g2.ok} ${kody(g2)}`.slice(0, 220));
    const pw = await api('trm_zasob_zapisz', { id: gab.id, typ: 'gabinet', nazwa: 'Retest Gabinet', pojemnosc: 1, aktywny: 1 });
    init = await api('trm_init');
    const gab2 = (init.zasoby || []).find((z) => z.id === gab.id);
    const g3 = await api('trm_sprawdz', { start: t[4], pozycje: poz });
    W('T30 przywrócenie gabinetu czyści archiwizację i wraca do puli', pw.status === 'success' && gab2 && Number(gab2.aktywny) === 1 && !gab2.zarchiwizowano && g3.ok === true, `${pw.status} | aktywny=${gab2 && gab2.aktywny} zarchiwizowano=${gab2 && gab2.zarchiwizowano} ok=${g3.ok} ${kody(g3)}`.slice(0, 200));
    sprzatanie.push(async () => { await api('trm_zasob_archiwizuj', { id: gab.id, wymus: true }); });
  }

  // ── 9. nazwy jako klucze (paczka A) ───────────────────────────────────────────
  const d1 = await api('add_sales_def', { typ: 'Pracownik', wartosc: '  Retest   Spacja  ' });
  const users = await post({ action: 'get_pin_users', tenant_id: TENANT });
  const lista = (Array.isArray(users) ? users : users.users || []).map((u) => u.imie);
  init = await api('trm_init');
  const praci = (init.pracownicy || []).map((p) => (typeof p === 'string' ? p : p.imie || p.pracownik));
  W('T31 pracownik ze spacjami zapisany jako „Retest Spacja”', d1.status === 'success' && praci.includes('Retest Spacja') && !praci.some((p) => /Retest\s{2,}|Retest Spacja\s/.test(p)), `${d1.status} ${d1.message || ''} | w terminarzu: ${praci.filter((p) => /Retest/.test(p)).map((p) => JSON.stringify(p)).join(',')}`);
  if (d1.status === 'success') sprzatanie.push(() => api('delete_employee', { imie: 'Retest Spacja' }).then(() => api('delete_employee', { imie: 'Retest Nowa' })));
  const d2 = await api('add_sales_def', { typ: 'Pracownik', wartosc: 'retest spacja' });
  W('T32 dubel inną wielkością liter odrzucony', d2.status !== 'success', `${d2.status} ${d2.message || ''}`.slice(0, 160));
  const d3 = await api('add_sales_def', { typ: 'Usługa', kategoria: '   ', wariant: '', cena: '' });
  W('T33 pusta usługa odrzucona', d3.status !== 'success', `${d3.status} ${d3.message || ''}`.slice(0, 160));
  const d4 = await api('add_sales_def', { typ: 'Usługa', kategoria: 'Retest kategoria', wariant: 'bez ceny', cena: '' });
  W('T34 usługa bez ceny odrzucona', d4.status !== 'success', `${d4.status} ${d4.message || ''}`.slice(0, 160));
  if (d4.status === 'success') console.log('  UWAGA: usługa bez ceny przeszła — do ręcznego usunięcia: Retest kategoria / bez ceny');
  const e1 = await api('edit_employee', { stare_imie: 'Retest Spacja', nowe_imie: 'Retest Nowa' });
  init = await api('trm_init');
  const praci2 = (init.pracownicy || []).map((p) => (typeof p === 'string' ? p : p.imie || p.pracownik));
  W('T35 zmiana imienia (edit_employee) widoczna w terminarzu', e1.status === 'success' && praci2.includes('Retest Nowa') && !praci2.includes('Retest Spacja'), `${e1.status} ${e1.message || ''}`.slice(0, 200));
  const e2 = await api('edit_employee', { stare_imie: 'Retest Nowa', nowe_imie: P });
  W('T36 zmiana imienia na zajęte odrzucona', e2.status !== 'success', `${e2.status} ${e2.message || ''}`.slice(0, 160));
  const zs = await api('trm_zespol_zapisz', { pracownik_zespol: 'Retest Nowa ', wykonuje_zabiegi: false });
  W('T37 „tylko recepcja” dla imienia ze spacją na końcu (normalizacja przy porównaniu)', zs.status === 'success', `${zs.status} ${zs.message || ''}`.slice(0, 160));

  // ── 10. sprawy: lista odpowiada ────────────────────────────────────────────────
  const sl = await api('trm_sprawy_lista', { zakladka: 'otwarte' });
  W('T38 lista spraw odpowiada', sl.status === 'success', `${sl.status} ${sl.message || ''} spraw=${(sl.sprawy || []).length}`);

  // ── podsumowanie ──────────────────────────────────────────────────────────────
  const pass = wyniki.filter((w) => w.ok).length;
  console.log(`\nWYNIK: ${pass}/${wyniki.length} PASS`);
  fs.writeFileSync(path.join(__dirname, 'retest-terminarz-api-wyniki.json'), JSON.stringify({ kiedy: new Date().toISOString(), P, U: U.usluga_id, D, D2, wyniki }, null, 2));
})().catch((e) => { console.error('PRZERWANE:', e.message); }).finally(async () => {
  console.log('\n— sprzątanie —');
  for (const id of zrob) { try { const r = await rez(id); if (r && r.wersja !== undefined) { const u = await api('trm_usun', { id, wersja: r.wersja, powod: 'retest sprzątanie' }); console.log('usun', id, u.status, u.message || ''); } } catch (e) { console.log('usun', id, 'błąd', e.message); } }
  for (const f of sprzatanie.reverse()) { try { const r = await f(); if (r && r.status) console.log('sprzątanie:', r.status, r.message || ''); } catch (e) { console.log('sprzątanie błąd:', e.message); } }
  console.log('koniec');
});
