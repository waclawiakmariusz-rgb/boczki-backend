// narzedzia/proby/skrypty/salda-otwarcia-zasiew.js — przygotowanie próby „salda otwarcia” (ticket #33 Ambasady) na bazie IZOLOWANEJ, demo-test.
// Próba sama wpisuje przez panel: voucher i pakiet metodą „Ręczne dodanie” u Marty Kowalskiej (1001), potem sprzedaż pakietu z Portfela.
// Zasiew tylko zapamiętuje czas bazy, żeby sprzątanie skasowało dokładnie to, co dodała próba.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const STAN = path.join(os.tmpdir(), 'estelio-proba-salda-otwarcia.json');
(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const [[{ od }]] = await c.query(`SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS od`);
  const [[z]] = await c.query(`SELECT COUNT(*) AS n FROM Zadatki WHERE tenant_id = 'demo-test' AND id_klienta = '1001'`);
  const [[s]] = await c.query(`SELECT COUNT(*) AS n FROM Sprzedaz WHERE tenant_id = 'demo-test' AND id_klienta = '1001'`);
  // Daty ważności istniejących pakietów Marty — sprzątanie je przywraca (gdyby próba kliknęła „Ustaw datę” na starym pakiecie).
  const [waznosci] = await c.query(`SELECT id, data_waznosci FROM Sprzedaz WHERE tenant_id = 'demo-test' AND id_klienta = '1001' AND data_waznosci IS NOT NULL`);
  fs.writeFileSync(STAN, JSON.stringify({ od, zadatkiPrzed: z.n, sprzedazPrzed: s.n, waznosci }));
  console.log(`zasiew: od ${od}; Marta Kowalska (1001) ma zadatków ${z.n}, sprzedaży ${s.n}; stan zapisany w ${STAN}`);
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
