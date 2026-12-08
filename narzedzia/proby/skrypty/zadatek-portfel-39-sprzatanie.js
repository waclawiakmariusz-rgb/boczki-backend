// narzedzia/proby/skrypty/zadatek-portfel-39-sprzatanie.js — sprzątanie po próbie „świeża wpłata widoczna w Sprzedaży” (ticket #39).
// Baza IZOLOWANA, demo-test. Kasuje zadatki testowe (cel zaczyna się od TEST39) i ich wpisy w Dzienniku. Używane jako przygotuj i posprzataj.
'use strict';
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'demo-test';

(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const q = (s, p = []) => c.query(s, p).then(([r]) => r);
  const z = await q(`DELETE FROM Zadatki WHERE tenant_id = ? AND cel LIKE 'TEST39%'`, [T]);
  const l = await q(`DELETE FROM Logi WHERE tenant_id = ? AND opis LIKE '%TEST39%'`, [T]);
  const zost = await q(`SELECT COUNT(*) n FROM Zadatki WHERE tenant_id = ? AND cel LIKE 'TEST39%'`, [T]);
  console.log(`sprzątanie: zadatki ${z.affectedRows}, dziennik ${l.affectedRows}; zostało zadatków TEST39: ${zost[0].n} (powinno być 0)`);
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
