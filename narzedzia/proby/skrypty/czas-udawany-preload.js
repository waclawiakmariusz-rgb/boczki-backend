// Preload WYŁĄCZNIE dla serwera testowego (.env.test): udaje „dziś" w kodzie serwera (Date)
// i w bazie izolowanej (NOW()/CURDATE() przez SET TIMESTAMP na każdym połączeniu z puli).
// Potrzebne do ujęć filmowych, w których dni do wygaśnięcia karnetu liczy SQL (DATEDIFF(..., CURDATE())).
//
// Użycie:
//   CZAS_UDAWANY=2026-11-20T15:30:00 node -r ./narzedzia/proby/skrypty/czas-udawany-preload.js -r dotenv/config server.js dotenv_config_path=.env.test
//
// Bezpieczniki: odmawia bez dotenv_config_path=.env.test, odmawia przy połączeniu do bazy innej niż estelio_test
// lub do hosta produkcyjnego. Nie rusza kodu aplikacji.
'use strict';
const path = require('path');

if (!process.argv.some(a => /dotenv_config_path=.*\.env\.test$/.test(String(a)))) {
  throw new Error('czas-udawany: wolno uruchamiać tylko z dotenv_config_path=.env.test');
}
const CZAS = process.env.CZAS_UDAWANY;
if (!CZAS) throw new Error('czas-udawany: brak zmiennej CZAS_UDAWANY (np. 2026-11-20T15:30:00)');
const start = new Date(CZAS);
if (isNaN(start.getTime())) throw new Error('czas-udawany: zła data w CZAS_UDAWANY: ' + CZAS);

// --- JS: Date płynie dalej, ale przesunięta o różnicę między udawanym a prawdziwym „teraz"
const RealDate = Date;
const offset = start.getTime() - RealDate.now();
class FakeDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(RealDate.now() + offset);
    else super(...args);
  }
  static now() { return RealDate.now() + offset; }
}
FakeDate.UTC = RealDate.UTC;
FakeDate.parse = RealDate.parse;
global.Date = FakeDate;

// --- MariaDB: SET TIMESTAMP raz na każde połączenie z puli (NOW()/CURDATE() stoją na udawanej chwili)
const KORZEN = path.join(__dirname, '..', '..', '..');
const BasePool = require(path.join(KORZEN, 'node_modules', 'mysql2', 'lib', 'base', 'pool.js'));
const ts = Math.floor(start.getTime() / 1000);
const oryginal = BasePool.prototype.getConnection;
BasePool.prototype.getConnection = function (cb) {
  return oryginal.call(this, (err, conn) => {
    if (err || !conn) return cb(err, conn);
    const cfg = conn.config || {};
    if (String(cfg.host) === '82.198.229.231' || cfg.database !== 'estelio_test') {
      try { conn.release(); } catch (e) { /* nic */ }
      return cb(new Error('czas-udawany: to nie jest baza izolowana (' + cfg.host + '/' + cfg.database + ') — odmowa'));
    }
    if (conn.__czasUdawany) return cb(null, conn);
    conn.query('SET TIMESTAMP = ' + ts, (e) => {
      if (e) { try { conn.release(); } catch (e2) { /* nic */ } return cb(e); }
      conn.__czasUdawany = true;
      cb(null, conn);
    });
  });
};
console.log('[czas-udawany] serwer testowy udaje: ' + start.toString() + ' (SET TIMESTAMP=' + ts + ')');
