// narzedzia/proby/skrypty/upominki-zasiew.js — zasiew próby „Upominki” na bazie IZOLOWANEJ, demo-test.
// Aktywne pakiety (sprzedaż niezakończona, ważna): Karolina Mazur (1009, dwa pakiety, największe wydatki), Marta Kowalska (1001),
// Ewa (1005); Beata Pawlak (1013) ma pakiet wygasły, Lena (1008) zakończony — obie NIE powinny być na liście „kto powinien dostać”.
// Klaudia Szymańska (1016) bez pakietu — do próby „poza listą”. Akcji upominkowej NIE zakłada — robi to próba z formularza.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const STAN = path.join(os.tmpdir(), 'estelio-proba-upominki.json');
const T = 'demo-test';

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const [[{ od }]] = await c.query(`SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS od`);

  // Tabele jak w migracji startowej serwera (zasiew ma działać także przed pierwszym startem nowego kodu).
  await q(`CREATE TABLE IF NOT EXISTS Akcje_Upominki (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, tenant_id VARCHAR(64) NOT NULL, nazwa VARCHAR(80) NOT NULL, ikona VARCHAR(8) NOT NULL DEFAULT '', status VARCHAR(20) NOT NULL DEFAULT 'aktywna', utworzono DATETIME NOT NULL, utworzyl VARCHAR(100) NULL, zakonczono DATETIME NULL, zakonczyl VARCHAR(100) NULL, INDEX idx_akup_tenant (tenant_id, status)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await q(`ALTER TABLE Akcje_Upominki ADD COLUMN IF NOT EXISTS ukryj_wydatki TINYINT(1) NOT NULL DEFAULT 0`);
  await q(`CREATE TABLE IF NOT EXISTS Upominki_Wreczone (id VARCHAR(36) NOT NULL PRIMARY KEY, tenant_id VARCHAR(64) NOT NULL, akcja_id INT NOT NULL, id_klienta VARCHAR(50) NOT NULL, kiedy DATETIME NOT NULL, kto VARCHAR(100) NULL, notatka VARCHAR(200) NULL, poza_lista TINYINT(1) NOT NULL DEFAULT 0, UNIQUE KEY uq_upw_akcja_klient (tenant_id, akcja_id, id_klienta), INDEX idx_upw_akcja (tenant_id, akcja_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  // Czysty start dla demo-test (baza izolowana): żadnych akcji ani wręczeń z poprzednich prób.
  await q(`DELETE FROM Upominki_Wreczone WHERE tenant_id = ?`, [T]);
  await q(`DELETE FROM Akcje_Upominki WHERE tenant_id = ?`, [T]);
  await q(`DELETE FROM Sprzedaz WHERE tenant_id = ? AND id LIKE 'UPOM-%'`, [T]);

  const karty = await q(`SELECT id_klienta, imie_nazwisko FROM Klienci WHERE tenant_id = ? AND id_klienta IN ('1001','1005','1008','1009','1013','1016')`, [T]);
  const nazwa = (id) => { const k = karty.find((x) => String(x.id_klienta) === id); if (!k) throw new Error('brak karty ' + id + ' w demo-test'); return k.imie_nazwisko; };

  let n = 0;
  const sprzedaz = async (id_klienta, zabieg, szczegoly, kwota, dniWaznosci, dniTemu, zamknieta) => {
    const id = 'UPOM-' + String(++n).padStart(3, '0') + '-' + id_klienta;
    await q(`INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, typ_zabiegu, data_waznosci, karnet_zamkniety_w, karnet_zamkniety_przez)
                VALUES (?, ?, DATE_SUB(NOW(), INTERVAL ? DAY), ?, ?, 'Ola', ?, ?, 'AKTYWNY', 'Karta', ?, 'Ola', 'ciało', DATE_ADD(CURDATE(), INTERVAL ? DAY), ?, ?)`,
      [id, T, dniTemu, nazwa(id_klienta), zabieg, kwota, szczegoly, id_klienta, dniWaznosci, zamknieta ? od : null, zamknieta ? 'Ola' : null]);
    return id;
  };
  const ids = [];
  ids.push(await sprzedaz('1009', 'Adipologie', '2 obszary 4x', 3956.00, 40, 50, false));
  ids.push(await sprzedaz('1009', 'Endermologia Alliance', '10x', 1290.00, 60, 16, false));
  ids.push(await sprzedaz('1001', 'Lipoliza iniekcyjna', '40 ml 1x', 1515.00, 20, 8, false));
  ids.push(await sprzedaz('1001', 'Presoterapia', '1x', 109.00, 20, 8, false));
  ids.push(await sprzedaz('1005', 'Endermologia Infinity', 'Ergolift 1x', 269.00, 12, 3, false));
  ids.push(await sprzedaz('1013', 'Adipologie', '1 obszar 1x', 659.50, -10, 70, false));   // wygasły, niezakończony → poza listą
  ids.push(await sprzedaz('1008', 'Kriolipoliza', '4x', 1980.00, 30, 20, true));            // zakończony → poza listą

  // --akcja-ukryta: gotowa akcja z ukrytymi kwotami (próba widoku recepcji „upominki-recepcja”, 7.12.2026) — recepcja sama akcji nie założy.
  let akcja = null;
  if (process.argv.includes('--akcja-ukryta')) {
    const r = await q(`INSERT INTO Akcje_Upominki (tenant_id, nazwa, ikona, status, utworzono, utworzyl, ukryj_wydatki) VALUES (?, 'Świąteczne ciasteczko 2026', '🍪', 'aktywna', NOW(), 'Ola', 1)`, [T]);
    akcja = r.insertId;
  }

  // --analiza: dane do widoku Analiza → Akcje upominkowe (7.12.2026): trwająca akcja od 10 dni z trzema wręczeniami (jedna klientka wróciła
  // na zakup po 5 dniach) oraz zakończona akcja „Dzień Kobiet 2026” z dwoma wręczeniami w marcu (jedna wróciła). Sprzedaż z przedrostkiem UPOM-.
  if (process.argv.includes('--analiza')) {
    const wr = async (akcjaId, id_klienta, dniTemu, kto, poza) => q(`INSERT INTO Upominki_Wreczone (id, tenant_id, akcja_id, id_klienta, kiedy, kto, notatka, poza_lista) VALUES (UUID(), ?, ?, ?, DATE_SUB(NOW(), INTERVAL ? DAY), ?, NULL, ?)`, [T, akcjaId, id_klienta, dniTemu, kto, poza ? 1 : 0]);
    const a1 = (await q(`INSERT INTO Akcje_Upominki (tenant_id, nazwa, ikona, status, utworzono, utworzyl) VALUES (?, 'Świąteczne ciasteczko 2026', '🍪', 'aktywna', DATE_SUB(NOW(), INTERVAL 10 DAY), 'Ola')`, [T])).insertId;
    await wr(a1, '1009', 8, 'Ola', false);     // Karolina — wróciła: zakup 3 dni temu (poniżej)
    await wr(a1, '1001', 6, 'Anna', false);    // Marta — okno 30 dni jeszcze trwa
    await wr(a1, '1016', 5, 'Marta', true);    // Klaudia — poza listą
    ids.push(await sprzedaz('1009', 'Endermologia', '1x', 250.00, 30, 3, false));
    const a2 = (await q(`INSERT INTO Akcje_Upominki (tenant_id, nazwa, ikona, status, utworzono, utworzyl, zakonczono, zakonczyl) VALUES (?, 'Dzień Kobiet 2026', '🌹', 'zakonczona', '2026-03-01 09:00:00', 'Ola', '2026-03-12 18:00:00', 'Ola')`, [T])).insertId;
    await q(`INSERT INTO Upominki_Wreczone (id, tenant_id, akcja_id, id_klienta, kiedy, kto, notatka, poza_lista) VALUES (UUID(), ?, ?, '1005', '2026-03-05 11:00:00', 'Ola', NULL, 0), (UUID(), ?, ?, '1013', '2026-03-08 15:30:00', 'Anna', NULL, 0)`, [T, a2, T, a2]);
    ids.push(await sprzedaz('1005', 'Peeling kawitacyjny', '1x', 150.00, -200, 270, false));   // Ewa wróciła 9 dni po wręczeniu (pakiet dawno wygasł)
    akcja = a1;
  }

  fs.writeFileSync(STAN, JSON.stringify({ od, sprzedaz: ids, akcja }, null, 2));
  const lista = ['1009', '1001', '1005', '1013', '1008', '1016'].map((id) => id + ' ' + nazwa(id)).join(' · ');
  console.log(`zasiew: od ${od}; sprzedaży ${ids.length} (aktywne pakiety: 1009 ×2, 1001 ×2, 1005; wygasły 1013; zakończony 1008)${akcja ? '; akcja z ukrytymi kwotami id ' + akcja : ''}; karty: ${lista}; stan w ${STAN}`);
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
