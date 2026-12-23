// Sprzątanie po próbie „Kosmetyki — film" (salon demo-test, baza IZOLOWANA).
// Próba przyjmuje NAPRAWDĘ jedną dostawę przez formularz, żeby film pokazał efekt: produkt
// pojawiający się na liście stanu magazynowego. Rozpoznajemy go po dokładnej nazwie z próby.
// Odmawia pracy poza estelio_test:3307.
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => e ? rej(e) : res(r)));
const T = 'demo-test';
// Partia przyjęta w próbie: ten produkt, ta data ważności i dzisiejsza data dodania.
// Trzy warunki naraz, żeby nie ruszyć partii, które stały w magazynie wcześniej.
const PRODUKT_PROBY = 'Witamina D3+K2';
const WAZNOSC_PROBY = '2027-06-30';
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 20000).unref();

(async () => {
  const w = await q(
    'DELETE FROM Magazyn WHERE tenant_id = ? AND nazwa_produktu LIKE ? AND data_waznosci = ? AND DATE(data_dodania) = CURDATE()',
    [T, "%" + PRODUKT_PROBY + "%", WAZNOSC_PROBY]
  );
  let dziennik = 'pominięte';
  try {
    const d = await q(
      "DELETE FROM dziennik_zdarzen WHERE tenant_id = ? AND opis LIKE ? AND DATE(utworzono_w) = CURDATE()",
      [T, '%' + PRODUKT_PROBY + '%']
    );
    dziennik = d.affectedRows;
  } catch (e) { /* inna nazwa tabeli albo kolumny — nie zgadujemy */ }
  console.log('posprzątane: ' + JSON.stringify({ produkt: w.affectedRows, dziennik }));
  db.end();
  process.exit(0);
})().catch((e) => { console.error('BŁĄD: ' + e.message); process.exit(1); });
