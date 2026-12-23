// Zasiew do filmu „Klienci i karta klientki" (lektor Marek). Salon demo-test, baza IZOLOWANA estelio_test:3307.
// Odmawia pracy gdziekolwiek indziej.
//
// Oś czasu filmu: poniedziałek 16.11.2026 (telefon pani Ani) i piątek 20.11.2026 (wizyta w salonie). Wszystko, co ma
// istnieć „przed filmem", zakłada ten skrypt; zapisy pokazywane w filmie (nowa klientka, poprawka adresu, notatka,
// preferencje, dokument, wpłata, przedłużenie, flaga, zwrot) powstają przez prawdziwy interfejs w próbach
// klienci-film-*.json. Zmiany „poza kadrem" (zakup 20.11 z portfela, zakup Magdaleny) dokłada klienci-film-krok.js.
//
// Dane (brief Estelio_Remotion_Klienci_Klient_PROMPT.md §4, dopasowane do dema):
//  - Anna Kowalska ID 234 (tel 601 200 234, e-mail anna.stary@example.com, urodziny 18.11) — bohaterka,
//  - Anna Kowalska ID 487 (tel 601 200 487) — inna osoba o tym samym nazwisku, bez historii,
//  - zakupy Anny 234: Endermologia 1x (10.04, karnet zakończony), Endermologia 10x 01.09 (ważność 30.11.2026),
//    serum 27.10 z portfela (100 zł — ślad wykorzystania wpłaty), Krem odżywczy 50 ml 06.11 (180 zł),
//  - portfel: wpłata 300 zł 20.10 (WYKORZYSTANY) → reszta 200 zł AKTYWNY („Reszta z: …" — tak zapisuje to sprzedaż),
//  - RODO z zastrzeżeniem „bez twarzy" (= zgoda warunkowa), oświadczenie regulaminu, notatka, jedna preferencja,
//    dokument dodatkowy „Zgoda na fotografię (przed/po)" z prawdziwym PDF, dwie sesje Foto z neutralnymi plikami,
//  - reguła sugestii Endermologia → Konsultacja pielęgnacji domowej, typ dokumentu „Lista kosmetyków domowych",
//  - inne klientki: zakupy w listopadzie (Ranking), karnety kończące się w 14 dni (Wygasające), karnet po terminie (Aktywne pakiety).
// Pliki demo (zdjęcia sesji, strony dokumentów do wgrania w filmie, PDF) generuje jimp/pdf-lib do uploads/demo-test
// i do C:/Users/aaell/estelio-wideo/klienci-marek/pliki-demo. Wszystko zapisuje do pliku stanu, żeby sprzątanie mogło cofnąć.
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const Jimp = require(path.join(KORZEN, 'node_modules', 'jimp'));
const { PDFDocument } = require(path.join(KORZEN, 'node_modules', 'pdf-lib'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.klienci-film-stan.json');
const UPLOADS = path.join(KORZEN, 'uploads', T);
const PLIKI_DEMO = 'C:/Users/aaell/estelio-wideo/klienci-marek/pliki-demo';
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 90000).unref();

const ANNA = { id: '234', nazwa: 'Anna Kowalska', tel: '601 200 234', email: 'anna.stary@example.com' };
const ANNA2 = { id: '487', nazwa: 'Anna Kowalska', tel: '601 200 487' };
const KREM = 'Kosmetyk: Krem odżywczy 50 ml';

async function obrazek(sciezka, szer, wys, tlo, linie, duzy) {
  const img = new Jimp(szer, wys, tlo);
  const f1 = await Jimp.loadFont(duzy ? Jimp.FONT_SANS_64_BLACK : Jimp.FONT_SANS_32_BLACK);
  const f2 = await Jimp.loadFont(Jimp.FONT_SANS_16_BLACK);
  let y = Math.round(wys * 0.12);
  linie.forEach((l, i) => { img.print(i === 0 ? f1 : f2, Math.round(szer * 0.08), y, l); y += i === 0 ? (duzy ? 90 : 56) : 30; });
  await img.writeAsync(sciezka);
  return sciezka;
}
/** Neutralny „kadr" sesji foto: szare tło, obrys sylwetki z linii, podpis DEMO — bez prawdziwych zdjęć i bez udawania efektu zabiegu. */
async function zdjecieDemo(dir, poza, podpis) {
  const img = new Jimp(1200, 1600, '#e5e7eb');
  const szary = Jimp.cssColorToHex('#9ca3af');
  const kolo = (cx, cy, r) => { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) { const d = Math.sqrt(x * x + y * y); if (d <= r && d >= r - 6) img.setPixelColor(szary, cx + x, cy + y); } };
  const linia = (x1, y1, x2, y2) => { const n = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)); for (let i = 0; i <= n; i++) { const x = Math.round(x1 + (x2 - x1) * i / n), y = Math.round(y1 + (y2 - y1) * i / n); for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) img.setPixelColor(szary, x + dx, y + dy); } };
  kolo(600, 330, 110);
  if (poza === 'przód') { linia(600, 440, 600, 1000); linia(600, 500, 420, 820); linia(600, 500, 780, 820); linia(600, 1000, 500, 1420); linia(600, 1000, 700, 1420); }
  else { linia(600, 440, 620, 1000); linia(600, 520, 560, 820); linia(620, 1000, 600, 1420); linia(620, 1000, 680, 1420); }
  const f = await Jimp.loadFont(Jimp.FONT_SANS_32_BLACK);
  img.print(f, 60, 1500, `DEMO · ${poza} · ${podpis}`);
  const uuid = randomUUID();
  img.quality(80); await img.writeAsync(path.join(dir, `${uuid}.jpg`));
  const mini = img.clone(); mini.scaleToFit(320, 320); mini.quality(70); await mini.writeAsync(path.join(dir, `${uuid}_thumb.jpg`));
  return { plik: `${uuid}.jpg`, miniatura: `${uuid}_thumb.jpg`, rozmiar: fs.statSync(path.join(dir, `${uuid}.jpg`)).size };
}
async function pdfZObrazka(sciezkaJpg, dir) {
  const pdf = await PDFDocument.create();
  const buf = fs.readFileSync(sciezkaJpg);
  const img = await pdf.embedJpg(new Uint8Array(buf));
  const page = pdf.addPage([img.width, img.height]);
  page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  const nazwa = `${randomUUID()}.pdf`;
  fs.writeFileSync(path.join(dir, nazwa), await pdf.save());
  return nazwa;
}

(async () => {
  if (fs.existsSync(STAN)) throw new Error('Jest plik stanu z poprzedniego zasiewu — najpierw uruchom klienci-film-sprzatanie.js');
  const stan = { klienci: [], sprzedaz: [], zadatki: [], pliki: [], fotosesje: [], typ_dokumentu: null, sugestia: null, listopad: null };
  fs.mkdirSync(path.join(UPLOADS, 'foto'), { recursive: true });
  fs.mkdirSync(PLIKI_DEMO, { recursive: true });

  for (const id of [ANNA.id, ANNA2.id]) {
    const jest = await q('SELECT id FROM klienci WHERE tenant_id = ? AND id_klienta = ?', [T, id]);
    if (jest.length) throw new Error('Klientka ' + id + ' już istnieje');
  }

  // 1. klientki
  await q("INSERT INTO klienci (id, tenant_id, id_klienta, imie_nazwisko, telefon, email, data_rejestracji, zgody_rodo_reg, notatki, rodo, osw, status) VALUES (UUID(), ?, ?, ?, ?, ?, '2026-04-10 11:20:00', 'Regulamin + RODO', 'Dodano przez: Marta', 'TAK', 'TAK', 'AKTYWNY')", [T, ANNA.id, ANNA.nazwa, ANNA.tel, ANNA.email]);
  await q("INSERT INTO klienci (id, tenant_id, id_klienta, imie_nazwisko, telefon, email, data_rejestracji, zgody_rodo_reg, notatki, rodo, osw, status) VALUES (UUID(), ?, ?, ?, ?, NULL, '2026-09-03 16:05:00', 'Regulamin + RODO', 'Dodano przez: Ola', 'TAK', 'TAK', 'AKTYWNY')", [T, ANNA2.id, ANNA2.nazwa, ANNA2.tel]);
  stan.klienci.push(ANNA.id, ANNA2.id);

  // 2. rejestry: RODO (wizerunek „bez twarzy" = zgoda warunkowa) i oświadczenie regulaminu
  await q("INSERT INTO rejestr_rodo (id, tenant_id, klient, data_podpisu, wizerunek, newsletter_sms, kontakt_tel, newsletter_email, booksy_sms, email_adres, id_klienta, pracownik, link_pdf, email_kontaktowy) VALUES (UUID(), ?, ?, '2026-04-10', 'bez twarzy', 'TAK', 'TAK', 'NIE', 'Nie dotyczy', 'nie dotyczy', ?, 'Marta', NULL, ?)", [T, ANNA.nazwa, ANNA.id, ANNA.email]);
  await q("INSERT INTO rejestr_rodo (id, tenant_id, klient, data_podpisu, wizerunek, newsletter_sms, kontakt_tel, newsletter_email, booksy_sms, email_adres, id_klienta, pracownik, link_pdf, email_kontaktowy) VALUES (UUID(), ?, ?, '2026-09-03', 'NIE', 'NIE', 'TAK', 'NIE', 'Nie dotyczy', 'nie dotyczy', ?, 'Ola', NULL, NULL)", [T, ANNA2.nazwa, ANNA2.id]);
  await q("INSERT INTO `rejestr_oświadczeń` (id, tenant_id, id_klienta, data_podpisu, klient, zapoznanie_z_regulaminem, przekazano_wyciag, pracownik, link_pdf) VALUES (UUID(), ?, ?, '2026-04-10', ?, 'TAK', 'TAK', 'Marta', NULL)", [T, ANNA.id, ANNA.nazwa]);
  await q("INSERT INTO `rejestr_oświadczeń` (id, tenant_id, id_klienta, data_podpisu, klient, zapoznanie_z_regulaminem, przekazano_wyciag, pracownik, link_pdf) VALUES (UUID(), ?, ?, '2026-09-03', ?, 'TAK', 'NIE', 'Ola', NULL)", [T, ANNA2.id, ANNA2.nazwa]);

  // 3. notatka, preferencja, urodziny 18.11
  await q('INSERT INTO memo (id, tenant_id, id_oryginalne, id_klienta, klient, notatka) VALUES (UUID(), ?, NULL, ?, ?, ?)', [T, ANNA.id, ANNA.nazwa, 'Woli wiadomości SMS w godzinach pracy.']);
  await q("INSERT INTO klienci_preferencje (tenant_id, id_klienta, klucz, wartosc, kto) VALUES (?, ?, 'napoj', 'Herbata zielona', 'Marta')", [T, ANNA.id]);
  const ur = await q("INSERT INTO listopad (id, tenant_id, c_status, nazwisko, imie, data_urodzin, nr_telefonu, sms, telefon, komentarz) VALUES (UUID(), ?, 'AKTYWNY', 'Kowalska', 'Anna', '1988-11-18', ?, 'TAK', 'TAK', '')", [T, ANNA.tel]);
  stan.listopad = ANNA.tel;

  // 4. dokument dodatkowy (zgoda na fotografię) z prawdziwym PDF + typ „Lista kosmetyków domowych" w słowniku
  const jpgZgoda = await obrazek(path.join(PLIKI_DEMO, 'zgoda-foto-strona1.jpg'), 1240, 1754, '#ffffff', ['ZGODA NA FOTOGRAFIE PRZED/PO — DEMO', 'Dokument przykladowy do filmu instruktazowego Estelio.', 'Nie zawiera danych prawdziwej osoby. Podpis: — (demo)'], false);
  const pdfZgoda = await pdfZObrazka(jpgZgoda, UPLOADS);
  stan.pliki.push(path.join(UPLOADS, pdfZgoda));
  await q("INSERT INTO dokumenty_dodatkowe_klienta (id, tenant_id, id_klienta, klient_nazwa, typ_nazwa, link_pdf, komentarz, data_dodania, pracownik) VALUES (UUID(), ?, ?, ?, 'Zgoda na fotografię (przed/po)', ?, 'Zdjęcia do dokumentacji zabiegów; publikacja tylko bez twarzy — patrz RODO', '2026-09-02 10:10:00', 'Ola')", [T, ANNA.id, ANNA.nazwa, `/api/dokumenty/${T}/${pdfZgoda}`]);
  const typ = await q("INSERT INTO typy_dodatkowych_dokumentow (nazwa, aktywny, data_dodania, kto_dodal) VALUES ('Lista kosmetyków domowych', 1, NOW(), 'film-klienci')");
  stan.typ_dokumentu = typ.insertId;
  // strony dokumentów do wgrania W FILMIE (S19 regulamin, S21 lista kosmetyków) — tylko pliki wejściowe
  await obrazek(path.join(PLIKI_DEMO, 'regulamin-strona1.jpg'), 1240, 1754, '#ffffff', ['POTWIERDZENIE ZAPOZNANIA Z REGULAMINEM — DEMO', 'Klientka potwierdza, ze zapoznala sie z regulaminem salonu.', 'Dokument przykladowy do filmu. Data: 20.11.2026. Podpis: — (demo)'], false);
  await obrazek(path.join(PLIKI_DEMO, 'lista-kosmetykow-strona1.jpg'), 1240, 1754, '#ffffff', ['LISTA KOSMETYKOW DOMOWYCH — DEMO', 'Krem odzywczy 50 ml (rano), serum nawilzajace (wieczor), filtr SPF 50.', 'Lista przekazana przez klientke 20.11.2026. Dokument przykladowy do filmu.'], false);

  // 5. zakupy Anny (ślady w historii) + portfel
  const sprz = async (id, data, zabieg, szczegoly, kwota, platnosc, extra) => {
    const e = Object.assign({ typ: 'Ciało', kat: null, waz: null, zamk: null, zamkPrzez: null, idZad: null, sprzedawca: 'Marta', klient: ANNA.nazwa, idK: ANNA.id, komentarz: null }, extra || {});
    await q(`INSERT INTO sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, id_zadatku, data_waznosci, karnet_zamkniety_w, karnet_zamkniety_przez, kategoria_produktu, typ_zabiegu, czy_rozliczone)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTYWNY', ?, ?, 'Marta', ?, ?, ?, ?, ?, ?, 0)`,
      [id, T, data, e.klient, zabieg, e.sprzedawca, kwota, e.komentarz, szczegoly, platnosc, e.idK, e.idZad, e.waz, e.zamk, e.zamkPrzez, e.kat, e.typ]);
    stan.sprzedaz.push(id);
  };
  await sprz('FILMK-S1', '2026-04-10 12:00:00', 'Endermologia', '1x', 200, 'Karta', { sprzedawca: 'Ola', waz: '2026-10-07', zamk: '2026-05-15 10:00:00', zamkPrzez: 'Ola' });
  await sprz('FILMK-S2', '2026-09-01 11:00:00', 'Endermologia', '10x', 1700, 'Karta', { waz: '2026-11-30' });
  await q("INSERT INTO zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES ('DEP-FILMK-1', ?, ?, '2026-10-20 12:30:00', ?, 'WPŁATA', 300, 'Karta', 'Endermologia — kolejne zabiegi', 'WYKORZYSTANY', 'Marta', 0)", [T, ANNA.id, ANNA.nazwa]);
  await q("INSERT INTO zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES ('DEP-FILMK-2', ?, ?, '2026-10-27 12:05:00', ?, 'WPŁATA', 200, 'Karta', 'Reszta z: Endermologia — kolejne zabiegi', 'AKTYWNY', 'Marta', 0)", [T, ANNA.id, ANNA.nazwa]);
  stan.zadatki.push('DEP-FILMK-1', 'DEP-FILMK-2');
  await sprz('FILMK-S3', '2026-10-27 12:00:00', 'Kosmetyk: Serum nawilżające 30 ml', '1 szt.', 100, 'Portfel', { kat: 'Kosmetyk', typ: null, idZad: 'DEP-FILMK-1' });
  await sprz('FILMK-S4', '2026-11-06 13:15:00', KREM, '1 szt.', 180, 'Karta', { kat: 'Kosmetyk', typ: null });

  // 6. reguła sugestii + dwie sesje Foto z neutralnymi plikami
  const sug = await q("INSERT INTO sugestie (id, tenant_id, matka, dziecko, argumentacja, kto_dodal) VALUES (UUID(), ?, 'Endermologia', 'Konsultacja pielęgnacji domowej', 'Po serii endermologii warto omówić pielęgnację w domu — pomaga utrzymać efekt zabiegów między wizytami.', 'film-klienci')", [T]);
  stan.sugestia = 'film-klienci';
  for (const [opis, data, podpis] of [['przed serią endermologii', '2026-09-02 10:20:00', '02.09.2026'], ['kontrola po 5 zabiegach', '2026-10-20 12:40:00', '20.10.2026']]) {
    const s = await q("INSERT INTO fotosesje (tenant_id, sesja_key, id_klienta, klient, opis, pracownik, utworzyl, status, created_at) VALUES (?, ?, ?, ?, ?, 'Ola', 'Ola', 'AKTYWNA', ?)", [T, randomUUID(), ANNA.id, ANNA.nazwa, opis, data]);
    for (const poza of ['przód', 'bok']) {
      const z = await zdjecieDemo(path.join(UPLOADS, 'foto'), poza, podpis);
      await q("INSERT INTO fotozdjecia (tenant_id, sesja_id, poza, plik, miniatura, rozmiar_b, pracownik, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'Ola', 'AKTYWNE', ?)", [T, s.insertId, poza, z.plik, z.miniatura, z.rozmiar, data]);
      stan.pliki.push(path.join(UPLOADS, 'foto', z.plik), path.join(UPLOADS, 'foto', z.miniatura));
    }
    stan.fotosesje.push(s.insertId);
  }

  // 7. inne klientki: Ranking (listopad), Wygasające (≤14 dni od dziś), Aktywne pakiety (po terminie)
  await sprz('FILMK-R1', '2026-11-04 10:00:00', 'Meltivio', '1x', 300, 'Karta', { klient: 'Marta Kowalska', idK: '1001', sprzedawca: 'Ola', waz: '2027-05-03' });
  await sprz('FILMK-R2', '2026-11-09 14:00:00', 'Oczyszczanie wodorowe', '1x', 180, 'Gotówka', { klient: 'Julia Wiśniewska', idK: '1002', typ: 'Twarz', sprzedawca: 'Anna' });
  await sprz('FILMK-R3', '2026-11-12 11:00:00', 'Mezoterapia igłowa', '4x', 1600, 'Karta', { klient: 'Beata Pawlak', idK: '1013', typ: 'Twarz', sprzedawca: 'Anna', waz: '2026-11-25' });
  await sprz('FILMK-R4', '2026-10-15 10:00:00', 'Oczyszczanie wodorowe', '4x', 640, 'Karta', { klient: 'Ewa Zielińska', idK: '1005', typ: 'Twarz', sprzedawca: 'Anna', waz: '2026-11-22' });
  await sprz('FILMK-R5', '2026-02-01 10:00:00', 'Endermologia', '10x', 1700, 'Przelew', { klient: 'Monika Sikora', idK: '1011', sprzedawca: 'Ola', waz: '2026-07-31' });

  fs.writeFileSync(STAN, JSON.stringify(stan, null, 1));
  console.log(`zasiane: Anna 234 i 487, ${stan.sprzedaz.length} wierszy sprzedaży, 2 zadatki, notatka, preferencja, urodziny, RODO/oświadczenia, 1 dokument (PDF), typ dokumentu #${stan.typ_dokumentu}, reguła sugestii, ${stan.fotosesje.length} sesje foto (${stan.pliki.length} plików); strony do wgrania: ${PLIKI_DEMO}`);
  db.end();
})().catch((e) => { console.error('BŁĄD zasiewu: ' + e.message); process.exit(1); });
