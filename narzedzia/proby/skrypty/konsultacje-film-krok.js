// Kroki „poza kadrem" i resety do filmu „Konsultacje" — baza IZOLOWANA estelio_test:3307, salon demo-test.
//   node narzedzia/proby/skrypty/konsultacje-film-krok.js reset-admin         # cofa zapisy próby Panelu admin (akcja krio, ustawienia standardu, logi)
//   node narzedzia/proby/skrypty/konsultacje-film-krok.js reset-raportowanie  # cofa zapisy próby Raportowania (Tomasz, Anna, K006 → 650, logi)
//   node narzedzia/proby/skrypty/konsultacje-film-krok.js stan                # liczby listopada wg reguł z kodu (kontrola przed scenami analizy)
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const TRYB = process.argv[2];
setTimeout(() => { console.error('TIMEOUT'); process.exit(1); }, 30000).unref();

(async () => {
  if (TRYB === 'reset-admin') {
    const a = await q("DELETE FROM Typy_konsultacji WHERE tenant_id = ? AND nazwa = 'Kriolipoliza dla mężczyzn'", [T]);
    const b = await q('DELETE FROM Ustawienia_Konsultacje WHERE tenant_id = ?', [T]);
    const l = await q("DELETE FROM Logi WHERE tenant_id = ? AND (akcja LIKE '%KAMPANIA%' OR akcja LIKE '%KONSULTACJA USTAWIENIA%')", [T]);
    console.log(`reset-admin: akcja krio ${a.affectedRows}, ustawienia ${b.affectedRows}, logi ${l.affectedRows}`);
  } else if (TRYB === 'reset-raportowanie') {
    const w = await q("DELETE FROM Wyniki_konsultacja WHERE tenant_id = ? AND DATE_FORMAT(data_konsultacji, '%Y-%m') = '2026-11' AND klient IN ('Tomasz Kowalski', 'Anna Kowalska')", [T]);
    const k = await q("UPDATE Wyniki_konsultacja SET kwota_pakiet = 650, upsell = 150 WHERE tenant_id = ? AND id = 'DEMO-K006'", [T]);
    const l = await q("DELETE FROM Logi WHERE tenant_id = ? AND akcja IN ('KONSULTACJA NOWA', 'KONSULTACJA EDYCJA', 'KONSULTACJA STATUS')", [T]);
    console.log(`reset-raportowanie: wpisy filmu ${w.affectedRows}, K006 → 650 (${k.affectedRows}), logi ${l.affectedRows}`);
  } else if (TRYB === 'stan') {
    const typy = await q('SELECT nazwa, prog FROM Typy_konsultacji WHERE tenant_id = ?', [T]); const map = {}; typy.forEach(t => { map[t.nazwa] = Number(t.prog); });
    const rows = await q("SELECT kwota_pakiet p, upsell u, zrodlo z, typ_akcji t, kto_wykonal k FROM Wyniki_konsultacja WHERE tenant_id = ? AND DATE_FORMAT(data_konsultacji, '%Y-%m') = '2026-11' AND (status = 'Aktywna' OR status IS NULL)", [T]);
    const suk = r => { let th = 150; if (map[r.t] !== undefined) th = map[r.t]; else if (map[r.z] !== undefined) th = map[r.z]; return Number(r.p) >= th; };
    const agg = {}; const add = (k, r) => { agg[k] = agg[k] || { n: 0, s: 0, suma: 0, upsell: 0 }; agg[k].n++; if (suk(r)) agg[k].s++; agg[k].suma += Number(r.p); agg[k].upsell += Number(r.u); };
    rows.forEach(r => { add('RAZEM', r); add('typ: ' + r.t, r); add('kto: ' + r.k, r); add('źródło: ' + r.z, r); });
    console.log(JSON.stringify(agg, null, 1));
  } else {
    console.log('tryby: reset-admin | reset-raportowanie | stan');
  }
  db.end();
})().catch(e => { console.error('BŁĄD:', e.message); db.end(); process.exit(1); });
