// narzedzia/proby/skrypty/salda-film-zasiew.js — przygotowanie próby filmowej „Salda z poprzedniego systemu” (ticket #33) na bazie IZOLOWANEJ, demo-test.
// Próba sama wpisuje przez panel: bon (Marta Kowalska 1001), zadatek na wizytę (Dominika Lis 1003), pakiet (Marta) i sprzedaż pakietu z Portfela.
// Zasiew tylko zapamiętuje czas bazy i daty ważności istniejących pakietów, żeby sprzątanie skasowało dokładnie to, co dodała próba.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const STAN = path.join(os.tmpdir(), 'estelio-proba-salda-film.json');
const KLIENTKI = ['1001', '1003'];
(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
  const [[{ od }]] = await c.query(`SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS od`);
  const przed = {};
  for (const k of KLIENTKI) {
    const [[z]] = await c.query(`SELECT COUNT(*) AS n FROM Zadatki WHERE tenant_id = 'demo-test' AND id_klienta = ?`, [k]);
    const [[s]] = await c.query(`SELECT COUNT(*) AS n FROM Sprzedaz WHERE tenant_id = 'demo-test' AND id_klienta = ?`, [k]);
    przed[k] = { zadatki: z.n, sprzedaz: s.n };
  }
  const [waznosci] = await c.query(`SELECT id, data_waznosci FROM Sprzedaz WHERE tenant_id = 'demo-test' AND id_klienta IN (?) AND data_waznosci IS NOT NULL`, [KLIENTKI]);
  fs.writeFileSync(STAN, JSON.stringify({ od, przed, waznosci }));
  console.log(`zasiew: od ${od}; przed: ${JSON.stringify(przed)}; pakietów z ważnością: ${waznosci.length}; stan w ${STAN}`);
  await c.end();
})().catch((e) => { console.error('BŁĄD zasiewu:', e.message); process.exit(1); });
