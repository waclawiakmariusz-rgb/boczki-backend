// narzedzia/proby/skrypty/urodziny-film-zasiew.js — zasiew próby „kontakty urodzinowe” (ticket #35) na bazie IZOLOWANEJ, demo-test.
// Grudzień: 7 jubilatek o różnym powiązaniu z kartą (id, nazwisko, dwie osoby o tym nazwisku, bez karty), stare komentarze w stylu
// Boczków, wpisy kontaktów z 2025 (archiwalne) i jeden z 2026; sprzedaż Marty 2.12 (do skuteczności). Styczeń: dane do próby skryptu
// porządkowego (komentarze, dublet, śmieciowy wiersz „nan nan”). Wszystko kasuje urodziny-film-sprzatanie.js.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { randomUUID } = require('crypto');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const STAN = path.join(os.tmpdir(), 'estelio-proba-urodziny-film.json');
const T = 'demo-test';

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const [[{ od }]] = await c.query(`SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS od`);

  // Migracja startowa serwera dodaje tabelę i kolumny; zasiew ma działać także przed pierwszym startem nowego kodu.
  await q(`CREATE TABLE IF NOT EXISTS Urodziny_Kontakty (id VARCHAR(36) NOT NULL PRIMARY KEY, tenant_id VARCHAR(64) NOT NULL, miesiac VARCHAR(20) NOT NULL, wpis_id VARCHAR(36) NOT NULL, id_klienta VARCHAR(50) NULL, rok SMALLINT NOT NULL, status VARCHAR(40) NOT NULL, notatka VARCHAR(300) NULL, pracownik VARCHAR(100) NULL, data_zdarzenia DATETIME NOT NULL, INDEX idx_urk_wpis (tenant_id, wpis_id, rok), INDEX idx_urk_miesiac (tenant_id, miesiac, rok)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  for (const m of ['Styczeń', 'Grudzień']) await q(`ALTER TABLE \`${m}\` ADD COLUMN IF NOT EXISTS id_klienta VARCHAR(50) NULL`);

  const ids = { grudzien: [], styczen: [], kontakty: [], sprzedaz: [] };
  const wpis = async (tbl, w) => {
    const id = 'FILM-UR-' + randomUUID().slice(0, 8);
    await q(`INSERT INTO \`${tbl}\` (id, tenant_id, nazwisko, imie, data_urodzin, nr_telefonu, sms, telefon, komentarz, id_klienta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, T, w.nazwisko, w.imie, w.data, w.tel || '', w.sms || 'tak', w.zgoda || 'tak', w.komentarz || '', w.id_klienta || null]);
    return id;
  };
  const kontakt = async (miesiac, wpisId, idKlienta, rok, status, notatka, pracownik, data) => {
    const id = 'FILM-UK-' + randomUUID().slice(0, 8);
    await q(`INSERT INTO Urodziny_Kontakty (id, tenant_id, miesiac, wpis_id, id_klienta, rok, status, notatka, pracownik, data_zdarzenia) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, T, miesiac, wpisId, idKlienta, rok, status, notatka, pracownik, data]);
    ids.kontakty.push(id);
    return id;
  };

  // --- Grudzień ---
  const marta = await wpis('Grudzień', { nazwisko: 'Kowalska', imie: 'Marta', data: '1990-12-02', tel: '601 200 301', komentarz: 'prosi tylko o SMS', id_klienta: '1001' });
  const julia = await wpis('Grudzień', { nazwisko: 'Wiśniewska', imie: 'Julia', data: '1986-12-05', tel: '601 200 302', komentarz: 'NO, wysłany SMS' });
  const karolina = await wpis('Grudzień', { nazwisko: 'Mazur', imie: 'Karolina', data: '1995-12-06', tel: '601 200 309', id_klienta: '1009' });
  const dominika = await wpis('Grudzień', { nazwisko: 'Lis', imie: 'Dominika', data: '2000-12-09', tel: '601 200 303', sms: 'tak', zgoda: 'nie' });
  const anna = await wpis('Grudzień', { nazwisko: 'Nowak', imie: 'Anna', data: '2000-12-11', tel: '', komentarz: 'Brak zgody na tel. wysłany SMS' });
  const ewa = await wpis('Grudzień', { nazwisko: 'Zielińska', imie: 'Ewa', data: '1979-12-14', tel: '601 200 305', komentarz: 'Brak zgody na tel. wysłany SMS', id_klienta: '1005' });
  const zofia = await wpis('Grudzień', { nazwisko: 'Obca', imie: 'Zofia', data: '2000-12-24', tel: '', sms: 'nie', zgoda: 'nie' });
  ids.grudzien.push(marta, julia, karolina, dominika, anna, ewa, zofia);

  await kontakt('Grudzień', marta, '1001', 2025, 'zadzwoniono', 'pani dziękuje za życzenia', 'Ania', '2025-12-02 11:10:00');
  await kontakt('Grudzień', ewa, '1005', 2025, 'sms', null, 'Ania', '2025-12-14 09:40:00');
  await kontakt('Grudzień', julia, null, 2025, 'nie_odbiera', null, 'Marta', '2025-12-05 12:05:00');
  await kontakt('Grudzień', karolina, '1009', 2026, 'sms', null, 'Ania', '2026-12-01 09:15:00');

  // Sprzedaż Marty 2.12 — wizyta w 30 dni po urodzinach (skuteczność kampanii)
  const sprz = 'FILM-UR-SPRZ-' + randomUUID().slice(0, 6);
  await q(`INSERT INTO Sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, typ_zabiegu) VALUES (?, ?, '2026-12-02 12:30:00', 'Marta Kowalska', 'Konsultacja', 'Ola', 150.00, '1x z góry', 'AKTYWNY', 'Gotówka', '1001', 'Ola', 'Twarz')`, [sprz, T]);
  ids.sprzedaz.push(sprz);

  // --- Styczeń: materiał dla skryptu porządkowego ---
  ids.styczen.push(await wpis('Styczeń', { nazwisko: 'Pawlak', imie: 'Beata', data: '2000-01-08', tel: '601 200 313', komentarz: 'sms' }));
  ids.styczen.push(await wpis('Styczeń', { nazwisko: 'Górska', imie: 'Sylwia', data: '2000-01-15', tel: '601 200 314', komentarz: 'Brak zgody na tel. wysłany SMS', id_klienta: '1014' }));
  ids.styczen.push(await wpis('Styczeń', { nazwisko: 'Szymańska', imie: 'Klaudia', data: '2000-01-21', tel: '601 200 316', komentarz: 'NO, wysłany SMS' }));
  ids.styczen.push(await wpis('Styczeń', { nazwisko: 'Szymańska', imie: 'Klaudia', data: '2000-01-21', tel: '', komentarz: 'porozmawiać o pakiecie' }));
  ids.styczen.push(await wpis('Styczeń', { nazwisko: 'nan', imie: 'nan', data: '2000-01-01', tel: '' }));

  fs.writeFileSync(STAN, JSON.stringify({ od, ids }));
  console.log(`zasiew: od ${od}; Grudzień ${ids.grudzien.length} wpisów, Styczeń ${ids.styczen.length}, kontaktów ${ids.kontakty.length}, sprzedaż ${ids.sprzedaz.length}; stan w ${STAN}`);
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
