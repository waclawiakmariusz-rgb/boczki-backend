// Zasiew do filmu „Konsultacje — od konsultacji do raportu dla agencji" (lektor Marek). Salon demo-test,
// baza IZOLOWANA estelio_test:3307. Odmawia pracy gdziekolwiek indziej.
//
// Oś czasu filmu: listopad 2026. Dzień wpisów = czwartek 13.11 (Tomasz i Anna), analiza = 30.11.
// FAZY: bez argumentu zasiewa tylko wpisy z datą ≤ 13.11 (żeby w Historii nie było wpisów z przyszłości),
// argument `reszta` dokłada wpisy 14–27.11 przed scenami analizy. Konfiguracja (Panel admin) i wpisy pokazywane w filmie (Tomasz z reklamy krio,
// Anna z polecenia, korekta 650 → 450) powstają przez prawdziwy interfejs w próbach konsultacje-film-*.json.
// Ten skrypt zakłada to, co ma istnieć „przed filmem":
//  - konsultantka Julia (Ola i Anna już są w demie),
//  - dwie akcje promocyjne: „Mezoterapia twarzy — promocja" (Twarz, 200 → próg 400) i „Modelowanie sylwetki — promocja"
//    (Ciało, 250 → próg 600); akcję „Kriolipoliza dla mężczyzn" (Ciało, 300 → próg 500) zakłada film,
//  - 34 zakończone konsultacje z listopada 2026 (id DEMO-K…); z dwiema dodanymi w filmie daje to 36:
//    30 z reklamy (krio 10, twarz 12, modelowanie 8) + 6 standardowych; po korekcie K006 sukcesów jest 22,
//    Julia 12/18, Ola 10/18, twarz 9/12, krio 6/10, modelowanie 4/8, standard 3/6.
//  - kolumna `status` w Wyniki_konsultacja (kod ją czyta; w bazie izolowanej jej brakowało).
// Reguły z kodu (routes/konsultacje.js, index.html): sukces = kwota_pakiet >= prog typu (standard: domyślne 150, gdy
// nie ma typu „Konsultacja Standardowa"); upsell w formularzu = max(0, kwota_pakiet − próg); koszt standardu = 0 przy
// kwocie ≥ progu („darmowość"). Kwoty standardu trzymają się poza przedziałem 150–399, żeby obie reguły dały to samo.
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.konsultacje-film-stan.json');
setTimeout(() => { console.error('TIMEOUT zasiewu'); process.exit(1); }, 60000).unref();

const KRIO = 'Kriolipoliza dla mężczyzn';
const TWARZ = 'Mezoterapia twarzy — promocja';
const MODEL = 'Modelowanie sylwetki — promocja';
const STD = 'Konsultacja Standardowa';
const OF_K = 'Kriolipoliza 1x (oferta)', OF_T = 'Mezoterapia twarzy 1x (oferta)', OF_M = 'Modelowanie sylwetki 1x (oferta)';

// [id, data, kto, klient, zrodlo, obszar, typ, kwota_reklama, kwota_pakiet, upsell, zabiegi_cialo, zabiegi_twarz, uwagi]
const W = [
  // Kriolipoliza dla mężczyzn — próg 500 (K001 Tomasz Kowalski 500 zł dodaje film)
  ['DEMO-K002', '2026-11-04', 'Ola',   'Marek Nowicki',        'Reklama', 'Ciało', KRIO, 300, 300, 0,   OF_K, '', 'Skorzystał z oferty wejściowej; bez dodatkowego zakupu.'],
  ['DEMO-K003', '2026-11-05', 'Julia', 'Paweł Zieliński',      'Reklama', 'Ciało', KRIO, 300, 800, 300, OF_K + ', Pakiet kriolipoliza 3x', '', 'Zdecydował się na pakiet 3 zabiegów.'],
  ['DEMO-K004', '2026-11-06', 'Ola',   'Krzysztof Wójcik',     'Reklama', 'Ciało', KRIO, 300, 650, 150, OF_K + ', Zabieg pielęgnacyjny ciała, Masaż relaksacyjny 60 min', '', 'Dokupił zabieg pielęgnacyjny i masaż.'],
  ['DEMO-K005', '2026-11-10', 'Julia', 'Michał Kamiński',      'Reklama', 'Ciało', KRIO, 300, 500, 0,   OF_K + ', Zabieg pielęgnacyjny ciała', '', 'Dokupił zabieg pielęgnacyjny 200 zł.'],
  ['DEMO-K006', '2026-11-12', 'Ola',   'Adam Lewandowski',     'Reklama', 'Ciało', KRIO, 300, 650, 150, OF_K + ', Zabieg pielęgnacyjny ciała', '', 'Dokupił zabieg pielęgnacyjny 150 zł.'], // w filmie korekta 650 → 450
  ['DEMO-K007', '2026-11-14', 'Julia', 'Robert Dąbrowski',     'Reklama', 'Ciało', KRIO, 300, 300, 0,   OF_K, '', 'Tylko oferta wejściowa.'],
  ['DEMO-K008', '2026-11-18', 'Ola',   'Grzegorz Kowalczyk',   'Reklama', 'Ciało', KRIO, 300, 700, 200, OF_K + ', Pakiet kriolipoliza 2x', '', 'Dokupił pakiet 2 zabiegów.'],
  ['DEMO-K009', '2026-11-20', 'Julia', 'Łukasz Piotrowski',    'Reklama', 'Ciało', KRIO, 300, 300, 0,   OF_K, '', 'Tylko oferta wejściowa; poprosił o kontakt w grudniu.'],
  ['DEMO-K010', '2026-11-25', 'Ola',   'Mateusz Jankowski',    'Reklama', 'Ciało', KRIO, 300, 650, 150, OF_K + ', Zabieg pielęgnacyjny ciała, Masaż relaksacyjny 60 min', '', 'Dokupił zabieg pielęgnacyjny i masaż.'],
  // Mezoterapia twarzy — promocja — próg 400
  ['DEMO-K011', '2026-11-04', 'Julia', 'Katarzyna Dudek',      'Reklama', 'Twarz', TWARZ, 200, 600, 200, '', OF_T + ', Pakiet mezoterapia 3x', 'Pakiet 3 zabiegów.'],
  ['DEMO-K012', '2026-11-05', 'Ola',   'Magdalena Król',       'Reklama', 'Twarz', TWARZ, 200, 400, 0,   '', OF_T + ', Peeling medyczny', 'Dokupiła peeling 200 zł.'],
  ['DEMO-K013', '2026-11-06', 'Julia', 'Joanna Wieczorek',     'Reklama', 'Twarz', TWARZ, 200, 450, 50,  '', OF_T + ', Peeling medyczny', 'Dokupiła peeling.'],
  ['DEMO-K014', '2026-11-07', 'Ola',   'Barbara Jabłońska',    'Reklama', 'Twarz', TWARZ, 200, 200, 0,   '', OF_T, 'Tylko oferta wejściowa.'],
  ['DEMO-K015', '2026-11-10', 'Julia', 'Aleksandra Majewska',  'Reklama', 'Twarz', TWARZ, 200, 800, 400, '', OF_T + ', Pakiet mezoterapia 4x', 'Pakiet 4 zabiegów.'],
  ['DEMO-K016', '2026-11-11', 'Ola',   'Monika Olszewska',     'Reklama', 'Twarz', TWARZ, 200, 650, 250, '', OF_T + ', Pakiet mezoterapia 3x', 'Pakiet 3 zabiegów.'],
  ['DEMO-K017', '2026-11-15', 'Julia', 'Ewa Stępień',          'Reklama', 'Twarz', TWARZ, 200, 200, 0,   '', OF_T, 'Tylko oferta wejściowa.'],
  ['DEMO-K018', '2026-11-14', 'Ola',   'Dorota Malinowska',    'Reklama', 'Twarz', TWARZ, 200, 500, 100, '', OF_T + ', Peeling medyczny, Maska regenerująca', 'Dokupiła peeling i maskę.'],
  ['DEMO-K019', '2026-11-17', 'Julia', 'Agata Pawłowska',      'Reklama', 'Twarz', TWARZ, 200, 700, 300, '', OF_T + ', Pakiet mezoterapia 3x', 'Pakiet 3 zabiegów.'],
  ['DEMO-K020', '2026-11-19', 'Ola',   'Izabela Michalska',    'Reklama', 'Twarz', TWARZ, 200, 200, 0,   '', OF_T, 'Tylko oferta wejściowa.'],
  ['DEMO-K021', '2026-11-21', 'Julia', 'Natalia Zając',        'Reklama', 'Twarz', TWARZ, 200, 400, 0,   '', OF_T + ', Peeling medyczny', 'Dokupiła peeling 200 zł.'],
  ['DEMO-K022', '2026-11-24', 'Ola',   'Weronika Kaczmarek',   'Reklama', 'Twarz', TWARZ, 200, 550, 150, '', OF_T + ', Pakiet mezoterapia 3x', 'Pakiet 3 zabiegów.'],
  // Modelowanie sylwetki — promocja — próg 600
  ['DEMO-K023', '2026-11-05', 'Julia', 'Sylwia Górska',        'Reklama', 'Ciało', MODEL, 250, 250, 0,   OF_M, '', 'Tylko oferta wejściowa.'],
  ['DEMO-K024', '2026-11-06', 'Ola',   'Patrycja Nowak',       'Reklama', 'Ciało', MODEL, 250, 900, 300, OF_M + ', Pakiet modelowanie 5x', '', 'Pakiet 5 zabiegów.'],
  ['DEMO-K025', '2026-11-12', 'Julia', 'Justyna Wróblewska',   'Reklama', 'Ciało', MODEL, 250, 600, 0,   OF_M + ', Pakiet modelowanie 3x', '', 'Pakiet 3 zabiegów.'],
  ['DEMO-K026', '2026-11-16', 'Ola',   'Marta Sikorska',       'Reklama', 'Ciało', MODEL, 250, 250, 0,   OF_M, '', 'Tylko oferta wejściowa.'],
  ['DEMO-K027', '2026-11-18', 'Julia', 'Beata Kubiak',         'Reklama', 'Ciało', MODEL, 250, 750, 150, OF_M + ', Pakiet modelowanie 4x', '', 'Pakiet 4 zabiegów.'],
  ['DEMO-K028', '2026-11-20', 'Ola',   'Renata Baran',         'Reklama', 'Ciało', MODEL, 250, 250, 0,   OF_M, '', 'Tylko oferta wejściowa.'],
  ['DEMO-K029', '2026-11-26', 'Julia', 'Elżbieta Szewczyk',    'Reklama', 'Ciało', MODEL, 250, 250, 0,   OF_M, '', 'Tylko oferta wejściowa.'],
  ['DEMO-K030', '2026-11-27', 'Ola',   'Iwona Tomaszewska',    'Reklama', 'Ciało', MODEL, 250, 1250, 650, OF_M + ', Pakiet modelowanie 6x, Zabieg pielęgnacyjny ciała', '', 'Pakiet 6 zabiegów i zabieg pielęgnacyjny.'],
  // Konsultacja standardowa — cena 100, próg 400 (Anna Kowalska 600 zł z polecenia dodaje film)
  ['DEMO-K031', '2026-11-07', 'Ola',   'Hanna Borkowska',      'Normalna', 'Ciało', STD, 100, 100, 0,   '', '', 'Konsultacja bez dalszego zakupu.'],
  ['DEMO-K032', '2026-11-11', 'Julia', 'Zofia Sawicka',        'Normalna', 'Twarz', STD, 0,   450, 50,  '', 'Oczyszczanie wodorowe 3x', 'Pakiet 3 zabiegów; klientka z bazy salonu.'],
  ['DEMO-K033', '2026-11-17', 'Ola',   'Teresa Walczak',       'Normalna', 'Ciało', STD, 0,   600, 200, 'Fala uderzeniowa 2x', '', 'Dwa zabiegi; klientka stała.'],
  ['DEMO-K034', '2026-11-21', 'Julia', 'Alicja Czarnecka',     'Normalna', 'Ciało', STD, 100, 100, 0,   '', '', 'Konsultacja bez dalszego zakupu.'],
  ['DEMO-K035', '2026-11-27', 'Ola',   'Krystyna Sokołowska',  'Normalna', 'Twarz', STD, 100, 100, 0,   '', '', 'Konsultacja bez dalszego zakupu; prosi o kontakt w styczniu.'],
];

const FAZA = process.argv[2] === 'reszta' ? 'reszta' : 'start';
const WF = W.filter(w => FAZA === 'reszta' ? w[1] > '2026-11-13' : w[1] <= '2026-11-13');

(async () => {
  const kol = await q('SHOW COLUMNS FROM Wyniki_konsultacja');
  let dodanoStatus = false;
  if (!kol.some(k => k.Field === 'status')) {
    await q("ALTER TABLE Wyniki_konsultacja ADD COLUMN status VARCHAR(30) NULL DEFAULT 'Aktywna'");
    dodanoStatus = true;
  }
  const stanStary = fs.existsSync(STAN) ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : null;
  const stan = stanStary || { dodanoStatus, konsultanci: [], typy: [], wpisy: W.map(w => w[0]), zasiano: new Date().toISOString() };

  const julia = await q('SELECT id FROM Pracownicy_konsultacja WHERE tenant_id = ? AND imie = ?', [T, 'Julia']);
  if (!julia.length) { const id = require('crypto').randomUUID(); await q('INSERT INTO Pracownicy_konsultacja (id, tenant_id, imie, status) VALUES (?, ?, ?, ?)', [id, T, 'Julia', 'Aktywny']); stan.konsultanci.push('Julia'); }

  for (const [nazwa, obszar, cena, prog, opis] of [
    [TWARZ, 'Twarz', 200, 400, 'Konsultacja + 1 zabieg mezoterapii w cenie 200 zł'],
    [MODEL, 'Ciało', 250, 600, 'Konsultacja + 1 zabieg modelowania w cenie 250 zł'],
  ]) {
    const jest = await q('SELECT id FROM Typy_konsultacji WHERE tenant_id = ? AND nazwa = ?', [T, nazwa]);
    if (jest.length) continue;
    const id = require('crypto').randomUUID();
    await q("INSERT INTO Typy_konsultacji (id, tenant_id, nazwa, obszar, cena, prog, opis, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'Aktywna')", [id, T, nazwa, obszar, cena, prog, opis]);
    stan.typy.push(nazwa);
  }

  await q('DELETE FROM Wyniki_konsultacja WHERE tenant_id = ? AND id IN (?)', [T, WF.map(w => w[0])]);
  for (const w of WF) {
    const [id, data, kto, klient, zrodlo, obszar, typ, reklama, pakiet, upsell, cialo, twarz, uwagi] = w;
    await q(
      `INSERT INTO Wyniki_konsultacja (id, tenant_id, data_wpisu, data_konsultacji, zrodlo, obszar, klient, telefon, zabiegi_cialo, zabiegi_twarz, kwota_reklama, kwota_pakiet, upsell, kto_wykonal, uwagi, typ_akcji, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, '-', ?, ?, ?, ?, ?, ?, ?, ?, 'Aktywna')`,
      [id, T, data + ' 17:30:00', data, zrodlo, obszar, klient, cialo, twarz, reklama, pakiet, upsell, kto, uwagi, typ]
    );
  }
  fs.writeFileSync(STAN, JSON.stringify(stan, null, 2));

  // kontrola liczb (z K006 jeszcze przed korektą)
  const suma = W.reduce((s, w) => s + w[8], 0), ups = W.reduce((s, w) => s + w[9], 0);
  console.log(`zasiano (${FAZA}): ${WF.length} z ${W.length} konsultacji listopad 2026 (suma pakietów ${suma} zł, upsell ${ups} zł — bez Tomasza i Anny, z K006 = 650), typy: ${stan.typy.join(', ') || 'były'}, konsultanci: ${stan.konsultanci.join(', ') || 'byli'}, kolumna status: ${dodanoStatus ? 'DODANA' : 'była'}`);
  db.end();
})().catch(e => { console.error('BŁĄD zasiewu:', e.message); db.end(); process.exit(1); });
