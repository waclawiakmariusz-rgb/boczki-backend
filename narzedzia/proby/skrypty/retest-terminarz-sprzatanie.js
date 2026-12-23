// Sprzątanie po ponownym teście terminarza (14.11.2026) — WYŁĄCZNIE baza izolowana estelio_test:3307, salon demo-test.
// Usuwa: wizyty testu API (notatka „RETEST 14.11…”, także te „wykonane”, których API celowo nie kasuje),
// zasoby „Retest Gabinet” i „Odcisk Test”, pracowników „Retest Spacja”/„Retest Nowa”, nieobecności/blokady z opisem RETEST,
// usługę „Retest kategoria” (gdyby przeszła), sprawy i historię powiązane z usuniętymi wizytami.
const path = require('path');
const KORZEN = require("path").join(__dirname, "..", "..", "..");
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2', 'promise'));
const T = 'demo-test';
(async () => {
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const n = {};
  const [rez] = await c.query(`SELECT id FROM Term_Rezerwacje WHERE tenant_id = ? AND (notatka LIKE 'RETEST 14.11%' OR klient_nazwa = 'Retest Terminarza')`, [T]);
  const ids = rez.map((r) => r.id);
  if (ids.length) {
    for (const tab of ['Term_Zajecia', 'Term_Pozycje', 'Term_Historia', 'Term_Realizacje', 'Term_Przydzialy']) {
      try { const [r] = await c.query(`DELETE FROM ${tab} WHERE tenant_id = ? AND rezerwacja_id IN (?)`, [T, ids]); n[tab] = r.affectedRows; } catch (e) { n[tab] = 'pominięte (' + e.code + ')'; }
    }
    const [spr] = await c.query(`SELECT id FROM Term_Sprawy WHERE tenant_id = ? AND rezerwacja_id IN (?)`, [T, ids]);
    if (spr.length) {
      const sid = spr.map((s) => s.id);
      await c.query(`DELETE FROM Term_Sprawy_Dziennik WHERE sprawa_id IN (?)`, [sid]).catch(() => {});
      await c.query(`DELETE FROM Term_Sprawy_Odczyt WHERE sprawa_id IN (?)`, [sid]).catch(() => {});
      const [r] = await c.query(`DELETE FROM Term_Sprawy WHERE id IN (?)`, [sid]); n.Term_Sprawy = r.affectedRows;
    }
    const [r] = await c.query(`DELETE FROM Term_Rezerwacje WHERE tenant_id = ? AND id IN (?)`, [T, ids]); n.Term_Rezerwacje = r.affectedRows;
  } else n.Term_Rezerwacje = 0;
  const [z] = await c.query(`DELETE FROM Term_Zasoby WHERE tenant_id = ? AND nazwa IN ('Retest Gabinet', 'Odcisk Test')`, [T]); n.Term_Zasoby = z.affectedRows;
  const [nb] = await c.query(`DELETE FROM Term_Nieobecnosci WHERE tenant_id = ? AND opis = 'RETEST'`, [T]); n.Term_Nieobecnosci = nb.affectedRows;
  const [pr] = await c.query(`DELETE FROM Pracownicy WHERE tenant_id = ? AND imie IN ('Retest Spacja', 'Retest Nowa')`, [T]); n.Pracownicy = pr.affectedRows;
  const [tp] = await c.query(`DELETE FROM Term_Pracownicy WHERE tenant_id = ? AND pracownik IN ('Retest Spacja', 'Retest Nowa')`, [T]); n.Term_Pracownicy = tp.affectedRows;
  const [uz] = await c.query(`DELETE FROM \`Użytkownicy\` WHERE tenant_id = ? AND imie_login IN ('Retest Spacja', 'Retest Nowa')`, [T]).catch(() => [{ affectedRows: 'pominięte' }]); n.Uzytkownicy = uz.affectedRows;
  const [us] = await c.query(`DELETE FROM Uslugi WHERE tenant_id = ? AND kategoria = 'Retest kategoria'`, [T]); n.Uslugi = us.affectedRows;
  const [[zost]] = await c.query(`SELECT COUNT(*) n FROM Term_Rezerwacje WHERE tenant_id = ? AND (notatka LIKE 'RETEST%' OR klient_nazwa LIKE 'Retest%')`, [T]);
  const [[zas]] = await c.query(`SELECT COUNT(*) n FROM Term_Zasoby WHERE tenant_id = ? AND nazwa LIKE '%Retest%' OR nazwa = 'Odcisk Test'`, [T]);
  console.log('posprzątane:', JSON.stringify(n), '| zostało wizyt RETEST:', zost.n, '| zasobów testowych:', zas.n);
  await c.end();
})().catch((e) => { console.error('BŁĄD sprzątania:', e.message); process.exit(1); });
