// narzedzia/proby/skrypty/ustalenia-zasiew.js — zasiew próby „Ustalenia z Estelio” (demo-test, baza IZOLOWANA).
// Sprząta po poprzednim przebiegu i wstawia jedną listę pytań z szablonu „Prowizje” (status: czeka na salon).
// Z argumentem `admin` dodaje też drugą listę, już odpowiedzianą (do podglądu odpowiedzi w panelu admina).
// Tytuły zaczynają się od „PRÓBA: ”, po tym sprzątanie je rozpoznaje.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const U = require(path.join(KORZEN, 'routes', 'ustalenia'));
const T = 'demo-test';
const TRYB_ADMIN = process.argv.includes('admin');

(async () => {
  const conn = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  U(conn, { log: { error: console.error } });   // tworzy tabelę Ustalenia IF NOT EXISTS, tak jak serwer przy starcie
  const c = conn.promise();
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  await q(`DELETE FROM Ustalenia WHERE tenant_id = ? AND tytul LIKE 'PRÓBA: %'`, [T]);
  await q(`DELETE FROM Logi WHERE tenant_id = ? AND akcja LIKE 'USTALENIA%' AND DATE(data_zdarzenia) = CURDATE()`, [T]);
  await q(`DELETE FROM Maile_admin_log WHERE rodzaj = 'ustalenia' AND tenant_id = ?`, [T]).catch(() => null);
  const sz = U.SZABLONY.prowizje;
  const { pytania } = U.normalizujPytania(sz.pytania);
  await q(`INSERT INTO Ustalenia (tenant_id, nazwa_salonu, tytul, wstep, pytania, status, utworzyl) VALUES (?, 'Demo Test', ?, ?, ?, 'wyslane', 'Estelio')`,
    [T, 'PRÓBA: ' + sz.tytul, sz.wstep, JSON.stringify(pytania)]);
  if (TRYB_ADMIN) {
    const odp = {};
    pytania.forEach((p) => {
      if (p.rodzaj === 'tak_nie') odp[p.id] = { wybor: p.id === 'kosmetyki' ? 'Nie' : 'Tak', szczegoly: p.id === 'progi' ? 'Próg 20 000 zł miesięcznie: 10% → 15% tylko od kwoty ponad próg' : '' };
      else if (p.rodzaj === 'wybor') odp[p.id] = { wybor: p.opcje[1], szczegoly: p.id === 'stawki' ? 'Twarz 15%, ciało 12%, laser 10%' : '' };
      else odp[p.id] = { wybor: p.id === 'u3' ? 'inaczej' : 'tak', szczegoly: p.id === 'u3' ? 'Jeśli zabieg wykonano po terminie za zgodą managera, prowizja zostaje' : '' };
    });
    await q(`INSERT INTO Ustalenia (tenant_id, nazwa_salonu, tytul, wstep, pytania, odpowiedzi, status, utworzyl, odpowiedzial, odpowiedzial_rola, data_odpowiedzi, data_utworzenia)
             VALUES (?, 'Demo Test', ?, ?, ?, ?, 'odpowiedziane', 'Estelio', 'Ola', 'manager', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_SUB(NOW(), INTERVAL 3 DAY))`,
      [T, 'PRÓBA: Wdrożenie — pytania wstępne', 'Kilka pytań przed uruchomieniem prowizji.', JSON.stringify(pytania), JSON.stringify(odp)]);
  }
  console.log('zasiew: lista „PRÓBA: Prowizje” czeka na salon' + (TRYB_ADMIN ? ' + lista „PRÓBA: Wdrożenie” odpowiedziana przez Olę' : ''));
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
