// Sprzątanie po filmie „Klienci i karta klientki". Baza IZOLOWANA estelio_test:3307.
// Cofa zasiew i wszystko, co powstało w filmie: Annę 234/487 i Magdalenę (założoną w filmie) z rejestrami, notatką,
// preferencjami, dokumentami (z plikami), sesjami foto (z plikami), zadatkami i sprzedażą (także zwrot), wpisem CRM,
// urodzinami, flagą odwołania; regułę sugestii, typ dokumentu i wiersze sprzedaży innych klientek z zasiewu (FILMK-*).
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.klienci-film-stan.json');
const UPLOADS = path.join(KORZEN, 'uploads', T);
setTimeout(() => { console.error('TIMEOUT sprzątania'); process.exit(1); }, 60000).unref();

(async () => {
  const stan = fs.existsSync(STAN) ? JSON.parse(fs.readFileSync(STAN, 'utf8')) : { klienci: ['234', '487'], pliki: [], fotosesje: [] };
  const magd = await q("SELECT id_klienta FROM klienci WHERE tenant_id = ? AND imie_nazwisko = 'Magdalena Wiśniewska' AND data_rejestracji >= '2026-11-01'", [T]);
  const ids = [...new Set([...(stan.klienci || ['234', '487']), ...magd.map((m) => String(m.id_klienta))])];
  const licz = {};
  const del = async (sql, p) => { const r = await q(sql, p); return r.affectedRows; };

  // pliki PDF dokumentów dodanych w filmie (link_pdf w bazie) + z zasiewu
  const doki = await q('SELECT link_pdf FROM dokumenty_dodatkowe_klienta WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  const osw = await q('SELECT link_pdf FROM `rejestr_oświadczeń` WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  const rodo = await q('SELECT link_pdf FROM rejestr_rodo WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  const pliki = new Set(stan.pliki || []);
  for (const r of [...doki, ...osw, ...rodo]) { const m = String(r.link_pdf || '').match(/\/([a-f0-9-]+\.pdf)$/i); if (m) pliki.add(path.join(UPLOADS, m[1])); }
  const foto = await q('SELECT z.plik, z.miniatura FROM fotozdjecia z JOIN fotosesje s ON s.id = z.sesja_id WHERE s.tenant_id = ? AND s.id_klienta IN (?)', [T, ids]);
  for (const f of foto) { pliki.add(path.join(UPLOADS, 'foto', f.plik)); if (f.miniatura) pliki.add(path.join(UPLOADS, 'foto', f.miniatura)); }
  let usunietePliki = 0; for (const p of pliki) { try { fs.unlinkSync(p); usunietePliki++; } catch (e) {} }

  licz.fotozdjecia = await del('DELETE z FROM fotozdjecia z JOIN fotosesje s ON s.id = z.sesja_id WHERE s.tenant_id = ? AND s.id_klienta IN (?)', [T, ids]);
  licz.fotosesje = await del('DELETE FROM fotosesje WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  licz.dokumenty = await del('DELETE FROM dokumenty_dodatkowe_klienta WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  licz.oswiadczenia = await del('DELETE FROM `rejestr_oświadczeń` WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  licz.rodo = await del('DELETE FROM rejestr_rodo WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  licz.memo = await del('DELETE FROM memo WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  licz.preferencje = await del('DELETE FROM klienci_preferencje WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  licz.kodyKlubu = await del('DELETE FROM Lojalnosc_Kody WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  licz.retencja = await del('DELETE FROM retencja WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  licz.zadatki = await del('DELETE FROM zadatki WHERE tenant_id = ? AND (id_klienta IN (?) OR id LIKE ?)', [T, ids, 'DEP-FILMK-%']);
  licz.sprzedaz = await del('DELETE FROM sprzedaz WHERE tenant_id = ? AND (id_klienta IN (?) OR id LIKE ? OR zwrot_do_id LIKE ?)', [T, ids, 'FILMK-%', 'FILMK-%']);
  licz.urodziny = await del("DELETE FROM listopad WHERE tenant_id = ? AND nazwisko = 'Kowalska' AND imie = 'Anna' AND nr_telefonu = ?", [T, stan.listopad || '601 200 234']);
  licz.sugestie = await del("DELETE FROM sugestie WHERE tenant_id = ? AND kto_dodal = 'film-klienci'", [T]);
  licz.typ = await del("DELETE FROM typy_dodatkowych_dokumentow WHERE nazwa = 'Lista kosmetyków domowych' AND kto_dodal = 'film-klienci'");
  licz.klienci = await del('DELETE FROM klienci WHERE tenant_id = ? AND id_klienta IN (?)', [T, ids]);
  // zwroty z filmu mogły dopisać wpis OSTRZEŻENIE STANU do dziennika — zostaje (dziennik nie jest kasowany)

  if (fs.existsSync(STAN)) fs.unlinkSync(STAN);
  const [n] = await q('SELECT COUNT(*) n FROM klienci WHERE tenant_id = ?', [T]);
  console.log(`posprzątane (klientki ${ids.join(', ')}): ${Object.entries(licz).map(([k, v]) => k + ' ' + v).join(', ')}; plików ${usunietePliki}; klientek w demie: ${n.n}`);
  db.end();
})().catch((e) => { console.error('BŁĄD sprzątania: ' + e.message); process.exit(1); });
