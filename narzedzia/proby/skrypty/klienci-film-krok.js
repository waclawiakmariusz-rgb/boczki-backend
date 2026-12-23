// Zmiany „poza kadrem" w historii filmu „Klienci i karta klientki" + przestawianie znaczników czasu zapisów z prób
// na chwile z opowieści (zegar strony jest symulowany, serwer i baza piszą NOW()). Baza IZOLOWANA estelio_test:3307.
//
//   node narzedzia/proby/skrypty/klienci-film-krok.js po-dniu-1      # po próbie dnia 1: daty notatki/preferencji/edycji → 16.11, wpis CRM z 16.11
//   node narzedzia/proby/skrypty/klienci-film-krok.js po-zakupie     # 20.11: krem 180 zł z portfela (200 → 20 zł), zakup Magdaleny (do zwrotu)
//   node narzedzia/proby/skrypty/klienci-film-krok.js po-dniu-2      # po próbach dnia 2: daty wpłaty/zwrotu/dokumentów → 20.11
const path = require('path');
const fs = require('fs');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.klienci-film-stan.json');
const TRYB = process.argv[2];
const ANNA = '234';
const KREM = 'Kosmetyk: Krem odżywczy 50 ml';
setTimeout(() => { console.error('TIMEOUT'); process.exit(1); }, 30000).unref();

(async () => {
  const stan = JSON.parse(fs.readFileSync(STAN, 'utf8'));
  if (TRYB === 'po-dniu-1') {
    // wpis CRM z rozmowy 16.11 (kafelek „Historia kontaktów" czyta tabelę Retencja po id_klienta)
    const r = await q("INSERT INTO retencja (id, tenant_id, data_kontaktu, id_klienta, klient, kategoria_filtr, status, notatka, pracownik) VALUES (UUID(), ?, '2026-11-16 10:35:00', ?, 'Anna Kowalska', 'Kontakt z klientką', 'ODDZWONIĆ', 'Prosi o kontakt po 16:00 w sprawie kolejnych zakupów.', 'Marta')", [T, ANNA]);
    const p = await q("UPDATE klienci_preferencje SET kiedy = '2026-11-16 10:34:00' WHERE tenant_id = ? AND id_klienta = ? AND klucz IN ('temperatura','rozmowa')", [T, ANNA]);
    console.log(`po dniu 1: wpis CRM dodany, preferencje datowane 16.11 (${p.affectedRows})`);
  } else if (TRYB === 'po-zakupie') {
    // zakup Anny 20.11 rozliczony z portfela — dokładnie tak, jak zapisałaby to sprzedaż (rozliczZadatekAutomatycznie):
    // wpłata 200 zł → WYKORZYSTANY, reszta 20 zł jako nowa wpłata „Reszta z: …", wiersz sprzedaży z platnosc='Portfel'
    await q("UPDATE zadatki SET status = 'WYKORZYSTANY' WHERE tenant_id = ? AND id = 'DEP-FILMK-2'", [T]);
    await q("INSERT INTO zadatki (id, tenant_id, id_klienta, data_wplaty, klient, typ, kwota, metoda, cel, status, pracownicy, bon) VALUES ('DEP-FILMK-3', ?, ?, '2026-11-20 10:42:00', 'Anna Kowalska', 'WPŁATA', 20, 'Karta', 'Reszta z: Reszta z: Endermologia — kolejne zabiegi', 'AKTYWNY', 'Marta', 0)", [T, ANNA]);
    await q(`INSERT INTO sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, id_zadatku, kategoria_produktu, czy_rozliczone)
             VALUES ('FILMK-S5', ?, '2026-11-20 10:42:00', 'Anna Kowalska', ?, 'Marta', 180, NULL, '1 szt.', 'AKTYWNY', 'Portfel', ?, 'Marta', 'DEP-FILMK-2', 'Kosmetyk', 0)`, [T, KREM, ANNA]);
    stan.zadatki.push('DEP-FILMK-3'); stan.sprzedaz.push('FILMK-S5');
    // zakup Magdaleny (założonej w filmie) — do przykładu zwrotu na osobnej karcie
    const [m] = await q("SELECT id_klienta FROM klienci WHERE tenant_id = ? AND imie_nazwisko = 'Magdalena Wiśniewska' ORDER BY data_rejestracji DESC LIMIT 1", [T]);
    if (!m) throw new Error('brak Magdaleny — najpierw próba dnia 1 (S04)');
    await q(`INSERT INTO sprzedaz (id, tenant_id, data_sprzedazy, klient, zabieg, sprzedawca, kwota, komentarz, szczegoly, status, platnosc, id_klienta, pracownik_dodajacy, kategoria_produktu, czy_rozliczone)
             VALUES ('FILMK-M1', ?, '2026-11-20 09:30:00', 'Magdalena Wiśniewska', ?, 'Marta', 180, NULL, '1 szt.', 'AKTYWNY', 'Karta', ?, 'Marta', 'Kosmetyk', 0)`, [T, KREM, m.id_klienta]);
    stan.sprzedaz.push('FILMK-M1'); stan.magdalena = m.id_klienta;
    fs.writeFileSync(STAN, JSON.stringify(stan, null, 1));
    console.log(`po zakupie: krem 180 zł z portfela (saldo 20 zł), zakup Magdaleny ${m.id_klienta}`);
  } else if (TRYB === 'po-dniu-2') {
    const w = await q("UPDATE zadatki SET data_wplaty = '2026-11-20 14:48:00' WHERE tenant_id = ? AND id_klienta = ? AND id NOT LIKE 'DEP-FILMK-%' AND kwota = 100", [T, ANNA]);
    const z = await q("UPDATE sprzedaz SET data_sprzedazy = '2026-11-20 15:12:00' WHERE tenant_id = ? AND zwrot_do_id = 'FILMK-M1'", [T]);
    const d = await q("UPDATE dokumenty_dodatkowe_klienta SET data_dodania = '2026-11-20 11:20:00' WHERE tenant_id = ? AND id_klienta = ? AND typ_nazwa = 'Lista kosmetyków domowych'", [T, ANNA]);
    console.log(`po dniu 2: wpłata 100 zł → 20.11 (${w.affectedRows}), zwrot → 20.11 (${z.affectedRows}), dokument → 20.11 (${d.affectedRows})`);
  } else if (TRYB === 'reset-dzien-1') {
    // cofnięcie zapisów próby dnia 1 (do powtórki ujęć): Magdalena z rejestrami, adres poczty, notatka, preferencje z filmu
    const m = await q("SELECT id_klienta FROM klienci WHERE tenant_id = ? AND imie_nazwisko = 'Magdalena Wiśniewska' AND data_rejestracji >= '2026-11-01'", [T]);
    for (const r of m) {
      await q('DELETE FROM `rejestr_oświadczeń` WHERE tenant_id = ? AND id_klienta = ?', [T, r.id_klienta]);
      await q('DELETE FROM rejestr_rodo WHERE tenant_id = ? AND id_klienta = ?', [T, r.id_klienta]);
      await q('DELETE FROM sprzedaz WHERE tenant_id = ? AND id_klienta = ?', [T, r.id_klienta]);
      await q('DELETE FROM klienci WHERE tenant_id = ? AND id_klienta = ?', [T, r.id_klienta]);
    }
    await q("UPDATE klienci SET email = 'anna.stary@example.com', notatki = 'Dodano przez: Marta' WHERE tenant_id = ? AND id_klienta = ?", [T, ANNA]);
    await q("UPDATE memo SET notatka = 'Woli wiadomości SMS w godzinach pracy.' WHERE tenant_id = ? AND id_klienta = ?", [T, ANNA]);
    await q("DELETE FROM klienci_preferencje WHERE tenant_id = ? AND id_klienta = ? AND klucz IN ('temperatura','rozmowa')", [T, ANNA]);
    await q('DELETE FROM retencja WHERE tenant_id = ? AND id_klienta = ?', [T, ANNA]);
    console.log('reset dnia 1: Magdalena usunięta (' + m.length + '), adres/notatka/preferencje przywrócone');
  } else {
    throw new Error('tryb: po-dniu-1 | po-zakupie | po-dniu-2 | reset-dzien-1');
  }
  db.end();
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
