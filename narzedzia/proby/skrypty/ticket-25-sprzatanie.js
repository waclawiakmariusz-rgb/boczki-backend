// Sprzątanie po reprodukcji ticketu #25. Baza IZOLOWANA estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 20000).unref();
db.query(
  "DELETE FROM Zadania WHERE tenant_id = 'demo-test' AND (id LIKE 'T25-%' OR parent_powtarzajacy_id LIKE 'T25-%')",
  (e, r) => { console.log(e ? 'BŁĄD: ' + e.message : 'posprzątane: usunięte ' + r.affectedRows); db.end(); }
);
