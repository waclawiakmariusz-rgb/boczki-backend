// Dogrywka ponownego testu terminarza (14.11.2026): T11–T13 z potwierdzeniem przełożenia (dwustopniowy trm_zmien)
// i T19 z wizytą 13:45–14:15 wchodzącą w nieobecność 14–16. Serwer testowy localhost:3999, baza izolowana, salon demo-test.
const fs = require('fs');
const B = 'http://localhost:3999', TENANT = 'demo-test', MANAGER = 'Ola';
const HASLO = fs.readFileSync('C:/Users/aaell/estelio-srodowisko-testowe/haslo-salonu-demo-test.txt', 'utf8').split(/\r?\n/)[0].trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = (id, ok, info) => console.log(`${ok ? 'PASS' : 'FAIL'} ${id} — ${info}`);
let H = {};
const post = (body) => fetch(B + '/api', { method: 'POST', headers: { 'Content-Type': 'application/json', ...H }, body: JSON.stringify(body) }).then((r) => r.json());
const api = async (action, body = {}) => { await sleep(650); return post({ action, tenant_id: TENANT, pracownik: MANAGER, ...body }); };
const kody = (w) => (w && w.problemy ? w.problemy.map((p) => p.kod).join(',') : '') + (w && w.message ? ' | ' + w.message : '');
const rez = async (id) => { const r = await api('trm_rezerwacja', { id }); return r.rezerwacja || r; };
const stanyPoz = (r) => (r.pozycje || []).map((p) => p.stan).join(',');
const plusDni = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const dzis = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const zrob = []; const sprzatanie = [];
(async () => {
  const login = await post({ action: 'login', login: TENANT, haslo: HASLO }); H = { 'x-session-token': login.session_token };
  const pin = await post({ action: 'verify_pin', tenant_id: TENANT, imie: MANAGER, pin: '1111' }); H = { 'x-session-token': pin.session_token };
  const P = 'Anna', U = 'DEMO-U-DEP', poz = [{ usluga_id: U, pracownik: P }];
  const D = plusDni(dzis, 9) ; // 2026-11-23 (poniedziałek) — inny dzień niż główny test
  const s = await api('trm_szukaj', { dzien_od: D, dzien_do: D, limit: 20, pozycje: poz });
  const t = (s.terminy || []).filter((x, i) => i % 2 === 0).map((x) => x.start);
  console.log('D =', D, '| terminy:', t.slice(0, 4).map((x) => x.slice(11, 16)).join(' '));
  const C = await api('trm_zapisz', { klucz_idem: 'retest2-C-' + Date.now(), kanal: 'telefon', klient: { nazwa: 'Retest Terminarza', telefon: '600000002' }, bez_kartoteki: true, pozycje: poz, start: t[0], notatka: 'RETEST 14.11 — do usunięcia' });
  if (C.status !== 'success') throw new Error('C: ' + kody(C));
  zrob.push(C.rezerwacja.id);
  const w0 = C.rezerwacja.wersja;
  const pod = await api('trm_zmien', { id: C.rezerwacja.id, wersja: w0, start: t[1], powod: 'retest' });
  W('T11a przełożenie bez potwierdzenia = tylko podgląd, wizyta bez zmian', pod.status === 'success' && (await rez(C.rezerwacja.id)).wersja === w0, `${pod.status} ${pod.message || ''} klucze=${Object.keys(pod).join(',')}`.slice(0, 200));
  const zm = await api('trm_zmien', { id: C.rezerwacja.id, wersja: w0, start: t[1], potwierdz: true, powod: 'retest' });
  let rC = await rez(C.rezerwacja.id);
  W('T11b przełożenie z potwierdzeniem: nowy start, wersja +1', zm.status === 'success' && String(rC.start).startsWith(t[1]) && rC.wersja > w0, `${zm.status} ${zm.message || ''} | start ${rC.start}, wersja ${w0} → ${rC.wersja}`.slice(0, 200));
  const an0 = await api('trm_anuluj', { id: C.rezerwacja.id, wersja: w0, powod: 'retest stara wersja' });
  rC = await rez(C.rezerwacja.id);
  W('T12 odwołanie ze STARĄ wersją odrzucone, wizyta nietknięta', an0.status !== 'success' && rC.status === 'potwierdzona' && (rC.pozycje || []).every((p) => p.stan !== 'anulowana'), `${an0.status} ${an0.message || ''} code=${an0.code} | status ${rC.status}, pozycje ${stanyPoz(rC)}`.slice(0, 220));
  const zm2 = await api('trm_zmien', { id: C.rezerwacja.id, wersja: w0, start: t[2], potwierdz: true, powod: 'retest stara wersja' });
  W('T12b przełożenie ze STARĄ wersją odrzucone', zm2.status !== 'success', `${zm2.status} ${zm2.message || ''} code=${zm2.code}`.slice(0, 200));
  const an1 = await api('trm_anuluj', { id: C.rezerwacja.id, wersja: rC.wersja, powod: 'retest' });
  rC = await rez(C.rezerwacja.id);
  const spr = await api('trm_sprawdz', { start: t[1], pozycje: poz });
  W('T13 odwołanie z właściwą wersją: anulowana, pozycje anulowane, termin wolny', an1.status === 'success' && rC.status === 'anulowana' && (rC.pozycje || []).every((p) => p.stan === 'anulowana') && spr.ok === true, `${an1.status} | status ${rC.status}, pozycje ${stanyPoz(rC)}, termin ${t[1].slice(11)} ok=${spr.ok}`);
  // T19: nieobecność 14–16, wizyta 13:45–14:15
  const nz = await api('trm_nieobecnosc_zapisz', { od: D + ' 14:00', do: D + ' 16:00', typ: 'szkolenie', pracownik_nieob: P, opis: 'RETEST', wymus: true });
  if (nz.id) sprzatanie.push(() => api('trm_nieobecnosc_usun', { id: nz.id }));
  const sn = await api('trm_sprawdz', { start: D + ' 13:45', pozycje: poz, mimo_grafiku: true });
  W('T19 wizyta 13:45–14:15 wchodząca w nieobecność 14–16 → odmowa NIEOBECNOSC', sn.ok === false && (sn.problemy || []).some((p) => p.kod === 'NIEOBECNOSC'), `ok=${sn.ok} ${kody(sn)}`.slice(0, 200));
  const sn2 = await api('trm_sprawdz', { start: D + ' 13:30', pozycje: poz, mimo_grafiku: true });
  W('T19b wizyta 13:30–14:00 (styk z nieobecnością) → dozwolona', sn2.ok === true, `ok=${sn2.ok} ${kody(sn2)}`.slice(0, 200));
})().catch((e) => console.error('PRZERWANE:', e.message)).finally(async () => {
  for (const id of zrob) { const r = await rez(id); const u = await api('trm_usun', { id, wersja: r.wersja, powod: 'retest sprzątanie' }); console.log('usun', id, u.status, u.message || ''); }
  for (const f of sprzatanie) { const r = await f(); console.log('sprzątanie:', r.status, r.message || ''); }
});
