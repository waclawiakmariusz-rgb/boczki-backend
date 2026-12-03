// narzedzia/urodziny-porzadki.js — porządki w tabelach urodzin (ticket #35, 3.12.2026).
//
// Co robi (per tabela miesiąca):
//   1. dopisuje id_klienta tam, gdzie go nie ma, a imię+nazwisko pasuje do dokładnie JEDNEJ aktywnej karty klientki;
//   2. scala dublety (to samo imię+nazwisko w tym samym miesiącu): zostaje wiersz z id_klienta / numerem / najstarszy,
//      komentarze wszystkich kopii trafiają do archiwum zostającego wiersza, kontakty kopii są przepinane, kopie kasowane;
//   3. kasuje śmieciowe wiersze bez imienia i nazwiska (także „nan nan” z importu);
//   4. przenosi dotychczasowe komentarze do Urodziny_Kontakty jako wpisy „zapisek z archiwum” (rok = --rok, status archiwum,
//      pracownik „porządki”), a pole komentarz czyści — NIC NIE GINIE, stary tekst zostaje w historii kontaktu.
//
// Domyślnie tylko podgląd (nic nie zapisuje). Zapis wyłącznie z --wykonaj. Wymaga --tenant. Miesiące domyślnie styczeń–listopad
// (grudzień zostaje, decyzja właściciela 3.12.2026). Plik środowiska przez --env (domyślnie .env.test = baza izolowana);
// na produkcji (.env.produkcja) uruchamiać TYLKO po wyraźnej zgodzie właściciela.
//
//   node narzedzia/urodziny-porzadki.js --tenant demo-test --miesiace Styczeń                     # podgląd
//   node narzedzia/urodziny-porzadki.js --tenant demo-test --miesiace Styczeń --wykonaj           # zapis na bazie izolowanej
//   node narzedzia/urodziny-porzadki.js --env .env.produkcja --tenant boczki-salon-glowny-001     # podgląd na produkcji (SELECT)
'use strict';
const path = require('path');
const { randomUUID } = require('crypto');
const KORZEN = path.join(__dirname, '..');

const arg = (n, dom) => { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dom; };
const WYKONAJ = process.argv.includes('--wykonaj');
const ENV = arg('env', '.env.test');
const TENANT = arg('tenant', '');
const ROK = Number(arg('rok', '2026'));
const MIESIACE_WSZYSTKIE = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
const MIESIACE = (arg('miesiace', '') ? arg('miesiace', '').split(',') : MIESIACE_WSZYSTKIE.slice(0, 11)).map((m) => m.trim()).filter(Boolean);
if (!TENANT) { console.error('Podaj --tenant <id salonu>'); process.exit(1); }
for (const m of MIESIACE) if (!MIESIACE_WSZYSTKIE.includes(m)) { console.error('Nieznany miesiąc: ' + m); process.exit(1); }

require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, ENV), quiet: true });
const PRODUKCJA = !/estelio_test/.test(process.env.DB_NAME || '');
if (PRODUKCJA && WYKONAJ && !process.argv.includes('--produkcja-tak')) {
  console.error('To jest baza PRODUKCYJNA. Zapis wymaga dodatkowo --produkcja-tak (tylko po zgodzie właściciela).');
  process.exit(1);
}
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const normalizuj = (s) => String(s || '').toLowerCase().replace(/\s/g, '');
const smiec = (w) => { const i = normalizuj(w.imie), n = normalizuj(w.nazwisko); return (!i && !n) || (i === 'nan' && n === 'nan'); };

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  console.log(`${WYKONAJ ? 'ZAPIS' : 'PODGLĄD (bez zapisu)'} · baza ${process.env.DB_NAME}@${process.env.DB_HOST} ${PRODUKCJA ? '(PRODUKCJA)' : '(izolowana)'} · salon ${TENANT} · miesiące: ${MIESIACE.join(', ')} · rok archiwum ${ROK}`);

  const klientki = await q(`SELECT id_klienta, imie_nazwisko FROM Klienci WHERE tenant_id = ? AND (status = 'AKTYWNY' OR status IS NULL)`, [TENANT]);
  const mapa = new Map();
  for (const k of klientki) { const kl = normalizuj(k.imie_nazwisko); if (!kl) continue; if (!mapa.has(kl)) mapa.set(kl, []); mapa.get(kl).push(String(k.id_klienta)); }
  const dopasuj = (w) => { const a = mapa.get(normalizuj(w.imie) + normalizuj(w.nazwisko)) || mapa.get(normalizuj(w.nazwisko) + normalizuj(w.imie)) || []; return a.length === 1 ? a[0] : null; };

  const razem = { powiazane: 0, dublety: 0, smieci: 0, archiwum: 0, niejednoznaczne: 0 };
  const [[{ teraz }]] = await c.query(`SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS teraz`);

  for (const m of MIESIACE) {
    const tbl = `\`${m}\``;
    const kol = await q(`SELECT COLUMN_NAME k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'id_klienta'`, [m]);
    const maKolumne = kol.length > 0;
    if (!maKolumne && WYKONAJ) { console.log(`\n== ${m}: brak kolumny id_klienta (serwer z nowym kodem jeszcze nie wystartował) — zapis niemożliwy, pomijam`); continue; }
    const wiersze = await q(`SELECT id, imie, nazwisko, data_urodzin, nr_telefonu, komentarz, ${maKolumne ? 'id_klienta' : 'NULL AS id_klienta'}, utworzono_w FROM ${tbl} WHERE tenant_id = ? ORDER BY utworzono_w, id`, [TENANT]);
    const wynik = { wierszy: wiersze.length, powiazane: 0, dublety: 0, smieci: 0, archiwum: 0, niejednoznaczne: 0 };
    const opisy = [];

    // 3. śmieci
    const doUsuniecia = new Set();
    for (const w of wiersze) if (smiec(w)) { doUsuniecia.add(w.id); wynik.smieci++; opisy.push(`  śmieć: „${w.imie} ${w.nazwisko}” (${w.id})`); }

    // 1. powiązania
    for (const w of wiersze) {
      if (doUsuniecia.has(w.id) || w.id_klienta) continue;
      const id = dopasuj(w);
      if (id) { w.id_klienta_nowe = id; wynik.powiazane++; }
      else if ((mapa.get(normalizuj(w.imie) + normalizuj(w.nazwisko)) || []).length > 1) { wynik.niejednoznaczne++; opisy.push(`  dwie karty o nazwisku: ${w.imie} ${w.nazwisko} — zostaje bez powiązania`); }
    }

    // 2. dublety
    const grupy = new Map();
    for (const w of wiersze) { if (doUsuniecia.has(w.id)) continue; const kl = normalizuj(w.imie) + normalizuj(w.nazwisko); if (!grupy.has(kl)) grupy.set(kl, []); grupy.get(kl).push(w); }
    const scalenia = []; // { zostaje, kopie[] }
    for (const [, g] of grupy) {
      if (g.length < 2) continue;
      const ocena = (w) => (w.id_klienta || w.id_klienta_nowe ? 4 : 0) + (w.nr_telefonu ? 2 : 0) + (w.komentarz ? 1 : 0);
      g.sort((a, b) => ocena(b) - ocena(a) || String(a.utworzono_w).localeCompare(String(b.utworzono_w)));
      const zostaje = g[0], kopie = g.slice(1);
      scalenia.push({ zostaje, kopie });
      wynik.dublety += kopie.length;
      opisy.push(`  dublet: ${zostaje.imie} ${zostaje.nazwisko} ×${g.length} — zostaje ${zostaje.id} (${zostaje.data_urodzin}), kopie: ${kopie.map((k) => k.id + (k.komentarz ? ' „' + k.komentarz + '”' : '')).join(', ')}`);
      for (const k of kopie) doUsuniecia.add(k.id);
    }

    // 4. archiwum komentarzy (łącznie z komentarzami kopii, które przechodzą do wiersza zostającego)
    const archiwum = []; // { wpis, id_klienta, teksty[] }
    for (const w of wiersze) {
      if (doUsuniecia.has(w.id)) continue;
      const teksty = [];
      if (String(w.komentarz || '').trim()) teksty.push(String(w.komentarz).trim());
      const sc = scalenia.find((s) => s.zostaje.id === w.id);
      if (sc) for (const k of sc.kopie) if (String(k.komentarz || '').trim() && !teksty.includes(String(k.komentarz).trim())) teksty.push(String(k.komentarz).trim());
      if (teksty.length) { archiwum.push({ wpis: w, teksty }); wynik.archiwum++; }
    }

    console.log(`\n== ${m}: wierszy ${wynik.wierszy} · do powiązania z kartą ${wynik.powiazane} (dwie karty: ${wynik.niejednoznaczne}) · dublety do scalenia ${wynik.dublety} · śmieci ${wynik.smieci} · komentarze do archiwum ${wynik.archiwum}`);
    for (const o of opisy.slice(0, 20)) console.log(o);
    if (opisy.length > 20) console.log(`  … i ${opisy.length - 20} więcej`);
    for (const a of archiwum.slice(0, 5)) console.log(`  archiwum: ${a.wpis.imie} ${a.wpis.nazwisko} (${a.wpis.data_urodzin}) → „${a.teksty.join(' | ')}”`);
    if (archiwum.length > 5) console.log(`  … i ${archiwum.length - 5} więcej komentarzy do archiwum`);
    for (const k of Object.keys(razem)) razem[k] += wynik[k];
    if (!WYKONAJ) continue;

    // --- ZAPIS ---
    for (const w of wiersze) if (w.id_klienta_nowe && !doUsuniecia.has(w.id)) await q(`UPDATE ${tbl} SET id_klienta = ? WHERE tenant_id = ? AND id = ? AND id_klienta IS NULL`, [w.id_klienta_nowe, TENANT, w.id]);
    for (const s of scalenia) {
      for (const k of s.kopie) {
        await q(`UPDATE Urodziny_Kontakty SET wpis_id = ? WHERE tenant_id = ? AND wpis_id = ?`, [s.zostaje.id, TENANT, k.id]);
        if (!s.zostaje.nr_telefonu && k.nr_telefonu) await q(`UPDATE ${tbl} SET nr_telefonu = ? WHERE tenant_id = ? AND id = ?`, [k.nr_telefonu, TENANT, s.zostaje.id]);
      }
    }
    for (const id of doUsuniecia) await q(`DELETE FROM ${tbl} WHERE tenant_id = ? AND id = ?`, [TENANT, id]);
    for (const a of archiwum) {
      const idKlienta = a.wpis.id_klienta || a.wpis.id_klienta_nowe || null;
      await q(`INSERT INTO Urodziny_Kontakty (id, tenant_id, miesiac, wpis_id, id_klienta, rok, status, notatka, pracownik, data_zdarzenia) VALUES (?, ?, ?, ?, ?, ?, 'archiwum', ?, 'porządki', ?)`,
        [randomUUID(), TENANT, m, a.wpis.id, idKlienta, ROK, a.teksty.join(' | ').slice(0, 300), teraz]);
      await q(`UPDATE ${tbl} SET komentarz = '' WHERE tenant_id = ? AND id = ?`, [TENANT, a.wpis.id]);
    }
    const opis = `Porządki w urodzinach (${m}): ${wynik.powiazane} wpisów powiązano z kartą klientki, ${wynik.dublety} kopii scalono, ${wynik.smieci} pustych wierszy usunięto, ${wynik.archiwum} dawnych komentarzy przeniesiono do historii kontaktów jako „zapisek z archiwum” (rok ${ROK}). Wykonano ${teraz.slice(8, 10)}.${teraz.slice(5, 7)}.${teraz.slice(0, 4)} o ${teraz.slice(11, 16)}.`;
    await q(`INSERT INTO Logi (id, tenant_id, data_zdarzenia, pracownik, akcja, modul, opis) VALUES (?, ?, NOW(), 'System', 'URODZINY PORZĄDKI', 'SYSTEM', ?)`, [randomUUID(), TENANT, opis]);
    console.log('  ZAPISANO: ' + opis);
  }

  console.log(`\nRAZEM: powiązane ${razem.powiazane}, dublety ${razem.dublety}, śmieci ${razem.smieci}, komentarze do archiwum ${razem.archiwum}, niejednoznaczne ${razem.niejednoznaczne}${WYKONAJ ? ' — ZAPISANE' : ' — podgląd, nic nie zapisano'}`);
  await c.end();
})().catch((e) => { console.error('BŁĄD:', e.message); process.exit(1); });
