require('dotenv').config();
const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');
const rateLimit = require('express-rate-limit');

const app = express();
app.set('trust proxy', 1); // Hostinger używa reverse proxy — bez tego rate-limit nie działa poprawnie
const { validateTenantAccess, validateTenantAccessAsync, initSessions, touchSession, touchSessionAsync } = require('./routes/sessions');

// ENFORCE_SESSION=true w .env przełącza z trybu "loguj" na tryb "blokuj"
const ENFORCE_SESSION = env('ENFORCE_SESSION') === 'true';
// 2026-10-09 (audyt ścieżki sprzedażowej): router kompatybilności POST /api — czyli większość
// akcji aplikacji (sprzedaż, klienci, PIN-y) — był CAŁKIEM pomijany przez middleware sesji:
// każdy mógł czytać i zapisywać dane dowolnego salonu bez tokenu (potwierdzone na produkcji).
// Ta flaga jest DOMYŚLNIE WŁĄCZONA i osobna od ENFORCE_SESSION, bo tamta obejmuje też ścieżki
// publiczne (foto/zgoda/klub z tenant_id w zapytaniu) i wymaga najpierw uzupełnienia PUBLIC_PATHS.
// Wyłącznik awaryjny na Hostingerze: ENFORCE_SESSION_POST=false (bez apostrofów).
const ENFORCE_SESSION_POST = env('ENFORCE_SESSION_POST') !== 'false';
// Strażnik sesji dla tras routerów /api (odczyty GET i zapisy poza dispatcherem) — od 2026-10-18 rejestrowany PRZED routerami.
// Wyłącznik awaryjny na Hostingerze: ENFORCE_SESSION_ROUTERY=false (bez apostrofów) → tylko log, jak przed tą wersją.
const ENFORCE_SESSION_ROUTERY = env('ENFORCE_SESSION_ROUTERY') !== 'false';
const { sesjaMiddleware } = require('./routes/sesja-middleware');

app.use(cors({
  origin: (origin, cb) => {
    const allowed = [
      'https://estelio.com.pl',
      'https://www.estelio.com.pl',
      'https://dev.estelio.com.pl',
    ];
    if (
      !origin ||
      origin.startsWith('http://localhost') ||
      origin.endsWith('.hostingersite.com') ||
      allowed.includes(origin)
    ) {
      return cb(null, true);
    }
    console.warn('[CORS] Zablokowane żądanie z:', origin);
    cb(new Error('CORS: Brak dostępu.'));
  },
  credentials: true,
}));

// Nagłówki bezpieczeństwa HTTP — treść i uzasadnienie w routes/naglowki-bezpieczenstwa.js
// (wydzielone 20.10.2026, żeby objąć je testami po wpadce z grafiką w mailach powitalnych).
app.use(require('./routes/naglowki-bezpieczenstwa'));

// Sanityzacja błędów DB — nie ujawniamy szczegółów struktury bazy klientowi
app.use((req, res, next) => {
    const origJson = res.json.bind(res);
    res.json = function(data) {
        if (data && data.status === 'error' && typeof data.message === 'string') {
            if (/Table '.+' doesn't exist|Unknown column|You have an error in your SQL|Duplicate entry|foreign key constraint|ER_/i.test(data.message)) {
                console.error('[DB ERROR]', req.method, req.path, '|', data.message);
                return origJson({ ...data, message: 'Błąd bazy danych. Spróbuj ponownie.' });
            }
        }
        return origJson(data);
    };
    next();
});

// Timeout requestów — jeśli route nie odpowie w 30s, klient dostaje 503
// (chroni przed zawieszeniem połączeń i wyczerpaniem puli)
app.use((req, res, next) => {
    res.setTimeout(30000, () => {
        console.error('[TIMEOUT]', req.method, req.url);
        if (!res.headersSent) {
            res.status(503).json({ status: 'error', message: 'Przekroczono czas oczekiwania. Spróbuj ponownie.' });
        }
    });
    next();
});

// Rate limiting — ogólny limit na całe API
const apiLimiter = rateLimit({
    windowMs: 60 * 1000,        // okno 1 minuta
    // 21.10.2026: limit liczony per IP wywalał się w salonie, bo recepcja, manager i tablet
    // wychodzą do internetu jednym adresem — licznik jednego stanowiska zabierał budżet pozostałym.
    // Teraz kluczem jest IP + token sesji: każde stanowisko ma własny licznik, a żądania bez sesji
    // (czyli logowanie i ruch anonimowy) nadal dzielą pulę po IP.
    // Wartość: start aplikacji to ~22 zapytania, przejście po widokach Terminarza kolejne ~10,
    // więc 300/min daje zapas na normalną pracę i wciąż ucina zapętlenie (po wpadce z zakładką
    // powiadomień, która potrafiła wystrzelić 349 zapytań w kilka sekund).
    max: Math.max(10, parseInt(process.env.API_RATE_LIMIT, 10) || 300),
    keyGenerator: (req) => {
        const token = req.headers['x-session-token'] || (req.body && req.body.session_token) || '';
        const ip = (typeof rateLimit.ipKeyGenerator === 'function') ? rateLimit.ipKeyGenerator(req) : (req.ip || '');
        return token ? ip + '|' + String(token).slice(0, 16) : ip;
    },
    standardHeaders: true,
    legacyHeaders: false,
    message: { status: 'error', message: 'Zbyt wiele zapytań. Spróbuj za chwilę.' },
});
app.use('/api/', apiLimiter);

// Stripe webhook musi dostać raw body — PRZED express.json()
app.use('/api/stripe/webhook', express.raw({ type: 'application/json' }));
// Webhook Tpay (form-urlencoded) też musi dostać surowe body — podpis JWS liczy się z bajtów, nie z obiektu
app.use('/api/webhooks/tpay', express.raw({ type: '*/*', limit: '256kb' }));

// Pozostałe endpointy — JSON z limitem 1MB
app.use(express.json({ limit: '1mb' }));

// Redirect strony głównej na zamów
app.get('/', (req, res) => res.redirect(301, '/zamow.html'));

// Numer wersji na Pulpicie — samoczynnie z daty/godziny startu procesu + hasha commita
// tego wdrożenia, żeby nie trzeba było ręcznie pamiętać o podbijaniu numeru przy każdym
// pushu na main (2026-09-09, prośba użytkownika; format daty zamiast słowa "build" —
// druga prośba tego samego dnia). Liczone RAZ przy starcie procesu (restart = nowe
// wdrożenie i tak wymagany). Git może być niedostępny w środowisku hostingu — wtedy
// zostaje sama data, bez hasha.
function ustalWersjeAplikacji() {
    const data = new Date().toLocaleString('pl-PL', {
        timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false,
    });
    try {
        const hash = execSync('git rev-parse --short HEAD', { cwd: __dirname }).toString().trim();
        return hash ? `${data} · ${hash}` : data;
    } catch (e) {
        console.warn('[wersja] git niedostępny, pokazuję samą datę startu procesu:', e.message);
        return data;
    }
}
const WERSJA_APLIKACJI = ustalWersjeAplikacji();
console.log('[wersja] Uruchomiono:', WERSJA_APLIKACJI);

// Znacznik przy adresach plików modułów (terminarz.js/.css) — ten sam powód, co numer wersji
// na Pulpicie, tylko po stronie przeglądarki. Do 21.10.2026 w index.html stało ręczne
// `?v=20261018a`: po wdrożeniu przeglądarka miała w pamięci STARY terminarz.js, więc zmiany
// nie pojawiały się u nikogo, kto wcześniej otworzył aplikację — i nikt o tym nie wiedział
// (właściciel po wdrożeniu nadal widział zdjęty widok „Tydzień"). Teraz znacznik liczy się sam
// z hasha wdrożenia, więc każde wdrożenie = nowy adres pliku = świeża wersja u wszystkich.
const WERSJA_PLIKOW = String(WERSJA_APLIKACJI).replace(/[^A-Za-z0-9]/g, '').slice(-14) || String(Date.now());

// index.html czytany i podmieniany RAZ przy starcie (nie przy każdym żądaniu) —
// spójne z resztą aplikacji: zmiana kodu i tak wymaga restartu, żeby zadziałać.
const INDEX_HTML_PATH = path.join(__dirname, 'public', 'index.html');
let INDEX_HTML_CACHE = fs.readFileSync(INDEX_HTML_PATH, 'utf8')
    .replaceAll('__WERSJA__', WERSJA_APLIKACJI)
    .replaceAll('__WERSJA_PLIKOW__', WERSJA_PLIKOW);

// /zaloguj — główna aplikacja
app.get('/zaloguj', (req, res) => res.type('html').send(INDEX_HTML_CACHE));
// Stary URL /index.html → redirect na /zaloguj
app.get('/index.html', (req, res) => res.redirect(301, '/zaloguj'));

// Blog: strona wpisu, kanał RSS i mapa strony. Cała logika i JEDEN renderer w routes/blog.js
// (ten sam kod renderuje stronę publiczną i podgląd szkicu w panelu admina). 2.11.2026.
const blogModul = require("./routes/blog");
app.get("/blog/rss.xml", (req, res) => {
  blogModul.rssXml(db, (err, xml) => {
    if (err) return res.status(500).send("Błąd kanału RSS.");
    res.setHeader("Content-Type", "application/rss+xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=900");
    res.send(xml);
  });
});
app.get("/sitemap.xml", (req, res) => {
  blogModul.sitemapXml(db, (err, xml) => {
    if (err) return res.status(500).send("Błąd mapy strony.");
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(xml);
  });
});
// /blog/:slug (bez rozszerzenia) — wpis z bazy; slug z kropką to plik statyczny, więc przekazujemy dalej
app.get("/blog/:slug", (req, res, next) => {
  const slug = req.params.slug;
  if (slug.includes(".")) return next();
  blogModul.stronaArtykulu(db, slug, (err, html) => {
    if (err || !html) return next();
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  });
});

// 301 przekierowania ze starych URLi bloga (.html → bez .html) — PRZED express.static
[
  '/blog/jak-estelio-oszczedza-czas.html',
  '/blog/rozliczenia-pracownic-salonu.html',
  '/blog/magazyn-kosmetykow-w-salonie.html',
].forEach(oldUrl => {
  app.get(oldUrl, (req, res) => res.redirect(301, oldUrl.replace('.html', '')));
});

// Ładny adres apki Klubu: /klub i /klub/ serwują klub.html.
// Stary /klub.html DALEJ działa (statyka) — nie tłuczemy wysłanych linków, QR i zainstalowanych PWA.
app.get(['/klub', '/klub/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'klub.html')));

// Ładny adres przewodnika/pomocy: /pomoc i /pomoc/ serwują estelio_pomoc_f.html (źródło Esti).
// Stary /estelio_pomoc_f.html dalej działa (statyka).
app.get(['/pomoc', '/pomoc/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'estelio_pomoc_f.html')));
// Przewodnik wideo (9.11.2026): lista filmów z kanału YouTube Estelio = wpisy bloga w kategorii „Przewodnik”.
app.get(['/przewodnik', '/przewodnik/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'przewodnik.html')));
// Przewodnik zarządczy (manager/właściciel). Bez danych wrażliwych — statyczny jak /pomoc/;
// link w aplikacji widzi tylko manager+, a Esti indeksuje go tylko dla ról zarządczych.
app.get(['/pomoc-manager', '/pomoc-manager/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'estelio_pomoc_manager.html')));
// Przewodnik po Terminarzu (dodatek Estelio+, 2026-10-12) — Esti indeksuje go, gdy salon ma włączony dodatek
app.get(['/pomoc-terminarz', '/pomoc-terminarz/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'estelio_pomoc_terminarz.html')));
// Przewodnik wdrozeniowy dla nas (19.10.2026): jak przebiega wprowadzenie nowego salonu —
// od zakupu, przez kreator, po pierwsze kroki klienta. Linkowany z panelu admina, zakladka Pomoc.
app.get(['/przewodnik-klienta', '/przewodnik-klienta/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'przewodnik-wdrozenie-klienta.html')));
// Przewodnik po powiadomieniach e-mail o wizytach (21.10.2026): gdzie się klika, jak wygląda
// wiadomość u klientki i kto jej NIE dostanie. Ze zrzutami z działającego systemu.
app.get(['/pomoc-maile', '/pomoc-maile/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'pomoc-maile-wizyt.html')));

// Serwowanie plików statycznych (index.html, etc.)
app.use(express.static('public'));

// Escapowanie HTML (do renderowania dynamicznych stron bloga)
function escHtml(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Usuwa apostrofy/cudzysłowy które Hostinger panel dodaje do wartości env
function env(key) {
    return (process.env[key] || '').replace(/^['"]|['"]$/g, '');
}

// Konfiguracja puli połączeń z bazą MySQL
const dbConfig = {
    user: env('DB_USER'),
    password: env('DB_PASSWORD'),
    database: env('DB_NAME'),
    port: Number(env('DB_PORT')) || 3306, // DB_PORT tylko dla środowisk nietypowych (np. izolowana baza testowa na innym porcie); brak = 3306 jak dotąd
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    dateStrings: true,
    enableKeepAlive: true,
    keepAliveInitialDelay: 30000   // TCP keepalive (SO_KEEPALIVE) — NIE zapytanie podtrzymujące sesję bazy; wait_timeout serwera go nie widzi
};
// Najmniejsza zmiana puli (5.11.2026) — bez zmiennych środowiska nic się nie zmienia; opis i pułapka maxIdle w db-pula-opcje.js
if (parseInt(process.env.DB_PULA_MAX_IDLE, 10) > 0) dbConfig.maxIdle = parseInt(process.env.DB_PULA_MAX_IDLE, 10);
if (parseInt(process.env.DB_PULA_IDLE_MS, 10) > 0) dbConfig.idleTimeout = parseInt(process.env.DB_PULA_IDLE_MS, 10);
if (process.env.DB_SOCKET) {
    dbConfig.socketPath = process.env.DB_SOCKET;
} else {
    dbConfig.host = env('DB_HOST');
    // 2026-10-10: szyfrowane połączenie z bazą (TLS). Do tej pory hasło i dane klientek szły jawnym
    // tekstem — na Hostingerze wewnątrz jednej maszyny, ale z laptopa dev przez publiczny internet.
    // Serwer bazy (MariaDB 11.8) obsługuje TLS 1.3 — sprawdzone z laptopa w obu trybach.
    //   DB_SSL=on      (DOMYŚLNIE) szyfrowanie bez weryfikacji certyfikatu — chroni przed podsłuchem,
    //                  działa niezależnie od tego, pod jaką nazwą hosta baza jest widziana na prod
    //   DB_SSL=strict  szyfrowanie + weryfikacja certyfikatu (nazwa hosta musi pasować do certyfikatu)
    //   DB_SSL=off     wyłącznik awaryjny (bez apostrofów na Hostingerze) — zachowanie sprzed zmiany
    const dbSsl = String(env('DB_SSL') || 'on').trim().toLowerCase();
    if (dbSsl !== 'off') {
        dbConfig.ssl = { rejectUnauthorized: dbSsl === 'strict', minVersion: 'TLSv1.2' };
    }
}
const db = mysql.createPool(dbConfig);

// Serwer MySQL stoi w UTC, a system zapisuje czas funkcjami bazy (NOW(), CURDATE(),
// CURRENT_TIMESTAMP w DEFAULT kolumn). Bez tego Dziennik Zdarzeń pokazywał godzinę
// o 2 h wcześniejszą niż realna (zgłoszone 2026-08-11). Ustawiamy strefę na każdym
// połączeniu z puli — szczegóły i powód offsetu zamiast 'Europe/Warsaw': db-strefa.js
require('./db-strefa').podepnij(db);
// Minimalna diagnostyka puli (5.11.2026): liczy fizyczne otwarcia połączeń, pobrania/zwroty, kolejkę i kody błędów bazy; linia w logu co
// DB_PULA_LOG_MS (domyślnie 10 min). Nie zmienia zachowania puli, nie dodaje zapytań, nie zapisuje SQL. Powód: limit 500 połączeń/h użytkownika
// bazy i wait_timeout=20 s na hostingu — z zewnątrz nie da się policzyć otwarć tej instancji (szczegóły w db-licznik-polaczen.js).
require('./db-licznik-polaczen').podepnij(db, { coMs: Math.max(5000, parseInt(process.env.DB_PULA_LOG_MS, 10) || 600000) });
const pulaOpcje = require('./db-pula-opcje');
const sesjaWaitTimeout = parseInt(process.env.DB_SESJA_WAIT_TIMEOUT, 10) || 0;
pulaOpcje.podepnij(db, { waitTimeout: sesjaWaitTimeout });
const konfiguracjaPuli = { connectionLimit: dbConfig.connectionLimit, maxIdle: dbConfig.maxIdle, idleTimeout: dbConfig.idleTimeout, waitTimeout: sesjaWaitTimeout };
console.log(pulaOpcje.opisKonfiguracji(konfiguracjaPuli)); // wpis startowy: AKTYWNA / WYŁĄCZONA + pid + czas — podstawa weryfikacji wyłączenia
for (const u of pulaOpcje.sprawdzKonfiguracje(konfiguracjaPuli)) console.error('[db-pula] UWAGA konfiguracja:', u);

db.getConnection((err, connection) => {
    if (err) {
        console.error('Błąd połączenia z bazą danych:', err.message);
    } else {
        console.log('SUKCES! Połączono z bazą danych MySQL!');
        // Stan szyfrowania widoczny w logu po każdym starcie — żeby „TLS włączony" dało się
        // sprawdzić na prod bez zgadywania (pusty Ssl_cipher = połączenie jawnym tekstem).
        connection.query("SHOW STATUS LIKE 'Ssl_cipher'", (e, rows) => {
            const cipher = !e && rows && rows[0] && rows[0].Value;
            console.log(cipher ? `[db] połączenie szyfrowane TLS (${cipher})` : '[db] UWAGA: połączenie z bazą NIE jest szyfrowane');
            connection.release();
        });
    }
});

// Pula połączeń DB — obsługa błędów runtime (np. serwer MySQL restartuje się)
db.on('error', (err) => {
    console.error('[DB POOL ERROR]', err.message);
    // Nie rzucamy wyjątku — pool sam próbuje się zresetować
});

// ==========================================
// IMPORTY ROUTERÓW
// ==========================================
const authRoutes       = require('./routes/auth')(db);
const magazynRoutes    = require('./routes/magazyn')(db);
const sprzedazRoutes   = require('./routes/sprzedaz')(db);
const klienciRoutes    = require('./routes/klienci')(db);
const rodoRoutes       = require('./routes/rodo')(db);
const urodzinyRoutes   = require('./routes/urodziny')(db);
const upominkiRoutes   = require('./routes/upominki')(db);
const archiwumRoutes   = require('./routes/archiwum-obrotu')(db);   // Analiza → Dodaj archiwalne (11.12.2026)
const retencjaRoutes   = require('./routes/retencja')(db);
const analitykaRoutes  = require('./routes/analityka')(db);
const konsultacjeRoutes = require('./routes/konsultacje')(db);
const targetyRoutes    = require('./routes/targety')(db);
const raportRoutes     = require('./routes/raport')(db);
const usersRoutes      = require('./routes/users')(db);
const logiRoutes       = require('./routes/logi')(db);
const adminRoutes      = require('./routes/admin')(db);
const stripeRoutes     = require('./routes/stripe')(db);
const dokumentyRoutes  = require('./routes/dokumenty')(db);
const magdaRoutes      = require('./routes/magda')(db);
const helpkbRoutes     = require('./routes/helpkb')(db);
const billingRoutes    = require('./routes/billing')(db);
const blogRoutes       = require('./routes/blog')(db);
const predefRoutes     = require('./routes/predef')(db);
const kosztPlanRoutes  = require('./routes/koszty_plan')(db);
const zadaniaRoutes    = require('./routes/zadania')(db);
const preferencjeRoutes = require('./routes/preferencje')(db); // preferencje klientki (chipsy przy nazwisku)
const preferencjeActions = ['pref_slownik', 'pref_slownik_zapisz', 'pref_klientki', 'pref_wielu', 'pref_zapisz'];
const typyZabiegowRoutes = require('./routes/typy_zabiegow')(db);
const leadyRoutes      = require('./routes/leady')(db);
const featuresRoutes   = require('./routes/features')(db);
const dokumentyDodatkoweRoutes = require('./routes/dokumenty_dodatkowe')(db);
const ustawieniaZadatkiRoutes = require('./routes/ustawienia_zadatki')(db);
const raportSalonuRoutes = require('./routes/raport-salonu')(db); // Raport Salonu w panelu admina — wyłącznie SELECT (9.11.2026)
const gusRoutes        = require('./routes/gus')(db);
const booksyRoutes     = require('./routes/booksy')(db);
const fotoRoutes       = require('./routes/foto')(db);
// Most zgody → terminarz (szybka rezerwacja do wpłaty zadatku, 30.10.2026): moduł zgód woła terminarz po akceptacji
// regulaminu na linku związanym z trzymanym terminem. Obiekt wypełnia się niżej, po załadowaniu terminarza.
const terminarzHaki = {};
const tpayModul        = require('./routes/tpay')(db); // Tpay przez API (konfiguracja per salon, transakcje, webhook) — partia 1
const zgodyRoutes      = require('./routes/zgody')(db, { terminarz: terminarzHaki, tpay: tpayModul.narzedzia });
const lojalnoscRoutes  = require('./routes/lojalnosc')(db);
// Zgłoszenia salonów do Estelio („tickety", 2026-10-11): własne tabele, akcje tk_*, upload multipart,
// panel admina. Osobny moduł — nie dotyka żadnej istniejącej tabeli ani trasy.
const ticketyRoutes    = require('./routes/tickety')(db);
// Ustalenia z salonami (14.12.2026): lista pytań od Estelio z wymaganą odpowiedzią na każde — własna tabela, akcje us_*, admin przez X-Admin-Token
const ustaleniaRoutes  = require('./routes/ustalenia')(db);
const kontrolaStanuRoutes = require('./routes/kontrola-stanu')(db);   // Kontrola stanu: historia ruchów produktu z Dziennika (23.12.2026)
// Rozliczenia za wykonanie (21.12.2026): drugi model rozliczeń, działa tylko w salonie z dodatkiem rozliczenia_wykonanie (akcje roz_*)
const rozliczeniaRoutes = require('./routes/rozliczenia')(db);

// Terminarz (2026-10-12): opcjonalny dodatek Estelio+ (0 zł) — wewnętrzny kalendarz wizyt.
// Osobny moduł z własnymi tabelami Term_*; nie dotyka żadnej istniejącej tabeli ani trasy.
// Gdyby moduł nie wstał (np. brak uprawnień do CREATE), Estelio ma działać bez niego.
let terminarzRoutes = null, terminarzActions = [];
try {
    const terminarzModul = require('./routes/terminarz');
    terminarzRoutes = terminarzModul(db);
    terminarzActions = terminarzModul.AKCJE;
    terminarzHaki.holdInfo = terminarzRoutes.holdInfo;
    terminarzHaki.poAkceptacji = terminarzRoutes.holdPoAkceptacji;
} catch (e) {
    console.error('[terminarz] moduł nie został załadowany:', e.message);
}

// Przypomnienia e-mail dla nowych klientów (2026-10-10): osobny moduł, własna tabela, tryb z env
// PRZYPOMNIENIA = off | proba (DOMYŚLNIE: tylko log) | on. Nie ma żadnej trasy HTTP ani wpływu
// na rejestrację/logowanie; błąd startu nie może położyć serwera — stąd try/catch.
try {
  require('./routes/przypomnienia')(db).start();
} catch (e) {
  console.error('[przypomnienia] nie wystartowano:', e.message);
}

// Seria powitalna dla nowych salonów: 7 maili przez pierwsze trzy tygodnie, raz na dobę jeden przebieg.
// MAILE_WPROWADZAJACE = off (DOMYŚLNIE: nic nie wysyła) | proba (tylko log „wysłałbym") | on.
// Jak wyżej: własne tabele, zero tras HTTP, błąd startu nie kładzie serwera.
try {
  require('./routes/maile-wprowadzajace')(db).start();
} catch (e) {
  console.error('[maile-wprow] nie wystartowano:', e.message);
}

// Powiadomienia o wizytach dla KLIENTEK salonu (21.10.2026): potwierdzenie przy umówieniu
// i przypomnienie dzień wcześniej. MAILE_WIZYT = off (DOMYŚLNIE) | proba | on, a do tego
// osobny przełącznik per salon — oba muszą być włączone, żeby cokolwiek wyszło.
try {
  require('./routes/maile-wizyt')(db).start();
} catch (e) {
  console.error('[maile-wizyt] nie wystartowano:', e.message);
}

// ==========================================
// REJESTR BŁĘDÓW — każdy błąd API trafia do Dziennika Zdarzeń
// ==========================================
// Recepcja zgłasza „wyskoczył jakiś błąd" bez treści komunikatu, przez co diagnoza
// jest zgadywanką. Podpinamy się pod res.json: gdy odpowiedź niesie status 'error',
// zapisujemy ją do Logów razem z akcją, salonem i osobą. Jedno miejsce łapie błędy
// ze WSZYSTKICH routerów — nie trzeba dotykać 121 istniejących wywołań.
const zapiszBlad = require('./routes/logi').makeZapiszBlad(db);

app.use('/api', (req, res, next) => {
  const oryginalneJson = res.json.bind(res);
  res.json = function (body) {
    try {
      if (body && (body.status === 'error' || body.error)) {
        const tenant = (req.body && req.body.tenant_id) || (req.query && req.query.tenant_id);
        const akcja  = (req.body && req.body.action) || (req.query && req.query.action) || req.path;
        const kto    = (req.body && (req.body.pracownik || req.body.user_log)) ||
                       (req.query && req.query.user_log) || '';
        zapiszBlad(tenant, akcja, kto, body.message || body.error, req.method + ' ' + req.path);
      }
    } catch (e) { /* logowanie nie może zepsuć odpowiedzi */ }
    return oryginalneJson(body);
  };
  next();
});

// ==========================================
// REJESTRACJA ROUTERÓW
// ==========================================
// STRAŻNIK SESJI — PRZED routerami (2026-10-18: wcześniej stał po nich i nigdy się dla nich nie wykonywał; routes/sesja-middleware.js)
// wersje …Async doczytują sesję z tabeli `Sesje`, gdy powstała w innym procesie Node (19.10.2026)
app.use('/api', sesjaMiddleware({ validateTenantAccess: validateTenantAccessAsync, touchSession: touchSessionAsync, enforce: ENFORCE_SESSION, enforceRoutery: ENFORCE_SESSION_ROUTERY, log: console }));
app.use('/api', authRoutes);
app.use('/api', magazynRoutes);
app.use('/api', sprzedazRoutes);
app.use('/api', klienciRoutes);
app.use('/api', rodoRoutes);
app.use('/api', urodzinyRoutes);
app.use('/api', upominkiRoutes);
app.use('/api', archiwumRoutes);
app.use('/api', retencjaRoutes);
app.use('/api', analitykaRoutes);
app.use('/api', konsultacjeRoutes);
app.use('/api', targetyRoutes);
app.use('/api', raportRoutes);
app.use('/api', usersRoutes);
app.use('/api', logiRoutes);
app.use('/api', adminRoutes);
app.use('/api', raportSalonuRoutes);
app.use('/api', stripeRoutes);
app.use('/api', dokumentyRoutes);
app.use('/api', magdaRoutes);
app.use('/api', helpkbRoutes);
app.use('/api', billingRoutes);
app.use('/api', blogRoutes);
app.use('/api', predefRoutes);
app.use('/api', kosztPlanRoutes);
app.use('/api', zadaniaRoutes);
app.use('/api', preferencjeRoutes);
app.use('/api', ticketyRoutes);
app.use('/api', ustaleniaRoutes);
app.use('/api', kontrolaStanuRoutes);
app.use('/api', rozliczeniaRoutes);
if (terminarzRoutes) app.use('/api', terminarzRoutes);
app.use('/api', typyZabiegowRoutes);
app.use('/api', leadyRoutes);
app.use('/api', featuresRoutes);
app.use('/api', dokumentyDodatkoweRoutes);
app.use('/api', ustawieniaZadatkiRoutes);
app.use('/api', gusRoutes);
app.use('/api', booksyRoutes);
app.use('/api', fotoRoutes);
app.use('/api', zgodyRoutes);
app.use('/api', tpayModul.router);
app.use('/api', lojalnoscRoutes);

// (strażnik sesji przeniesiony PRZED routery — routes/sesja-middleware.js, 2026-10-18)

// ==========================================
// TEST ENDPOINT
// ==========================================
app.get('/test', (req, res) => {
    res.json({ message: 'Serwer Boczki API działa w 100%!' });
});

app.get('/dbstatus', (req, res) => {
    // 2026-10-18: bez tokenu admina 404 — odpowiedź ujawnia host i nazwę bazy
    if (!process.env.ADMIN_TOKEN || req.headers['x-admin-token'] !== process.env.ADMIN_TOKEN) return res.status(404).end();
    const tabele = ['Licencje', 'Zamowienia', 'Kody_rabatowe', 'Tokeny_rejestracji'];
    const wyniki = {};
    let pozostalo = tabele.length;

    tabele.forEach(t => {
        db.query(`SELECT COUNT(*) AS n FROM \`${t}\``, (err, rows) => {
            wyniki[t] = err ? 'BŁĄD: ' + err.message : rows[0].n + ' rekordów';
            if (--pozostalo === 0) {
                res.json({
                    db_host: process.env.DB_HOST,
                    db_name: process.env.DB_NAME,
                    tabele: wyniki
                });
            }
        });
    });
});

// ==========================================
// ENDPOINT GŁÓWNY - ROUTER KOMPATYBILNOŚCI
// Obsługa starych klientów wysyłających ?action=...
// ==========================================
app.get('/api', (req, res) => {
    const action = req.query.action;
    const tenant_id = req.query.tenant_id;

    if (!action) return res.send('SaaS Master Engine działa poprawnie (Status: OK).');
    if (!tenant_id) return res.json({ status: 'error', message: 'Błąd sesji SaaS: Brak autoryzacji (tenant_id).' });

    // Przekierowanie do właściwych endpointów poprzez wewnętrzne wywołanie
    const getActions = {
        'read': '/api/magazyn?action=read&tenant_id=' + tenant_id,
        'archive_read': '/api/magazyn?action=archive_read&tenant_id=' + tenant_id,
        'dictionary': '/api/magazyn?action=dictionary&tenant_id=' + tenant_id,
        'hidden_reorder': '/api/magazyn?action=hidden_reorder&tenant_id=' + tenant_id,
        'birthdays': '/api/urodziny?action=birthdays&tenant_id=' + tenant_id + (req.query.miesiac ? '&miesiac=' + req.query.miesiac : ''),
        'upcoming_birthdays': '/api/urodziny?action=upcoming_birthdays&tenant_id=' + tenant_id,
        'get_client_birthday': '/api/urodziny?action=get_client_birthday&tenant_id=' + tenant_id + '&klient=' + encodeURIComponent(req.query.klient || ''),
        'birthday_contacts': '/api/urodziny?action=birthday_contacts&tenant_id=' + tenant_id + '&miesiac=' + encodeURIComponent(req.query.miesiac || '') + '&id=' + encodeURIComponent(req.query.id || ''),
        'birthday_summary': '/api/urodziny?action=birthday_summary&tenant_id=' + tenant_id + '&miesiac=' + encodeURIComponent(req.query.miesiac || '') + (req.query.rok ? '&rok=' + encodeURIComponent(req.query.rok) : ''),
        'up_stan': '/api/upominki?action=up_stan&tenant_id=' + tenant_id,
        'up_lista': '/api/upominki?action=up_lista&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'up_analiza': '/api/upominki?action=up_analiza&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'arch_lista': '/api/archiwum?action=arch_lista&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'sales_history': '/api/sprzedaz?action=sales_history&tenant_id=' + tenant_id,
        'full_sales_history': '/api/sprzedaz?action=full_sales_history&tenant_id=' + tenant_id,
        'sales_dictionary': '/api/sprzedaz?action=sales_dictionary&tenant_id=' + tenant_id,
        'get_discounts': '/api/sprzedaz?action=get_discounts&tenant_id=' + tenant_id,
        'emergency_history': '/api/sprzedaz?action=emergency_history&tenant_id=' + tenant_id,
        'get_system_logs': '/api/get_system_logs?tenant_id=' + tenant_id,
        'get_clients': '/api/klienci?action=get_clients&tenant_id=' + tenant_id,
        'get_client_profile_data': '/api/klienci?action=get_client_profile_data&tenant_id=' + tenant_id + '&klient=' + encodeURIComponent(req.query.klient || ''),
        'get_wallet': '/api/klienci?action=get_wallet&tenant_id=' + tenant_id + '&klient=' + encodeURIComponent(req.query.klient || ''),
        'get_all_deposits': '/api/klienci?action=get_all_deposits&tenant_id=' + tenant_id,
        'ds_get_pominiete': '/api/klienci?action=ds_get_pominiete&tenant_id=' + tenant_id,
        'ds_przeglad': '/api/klienci?action=ds_przeglad&tenant_id=' + tenant_id,
        'get_client_memo': '/api/klienci?action=get_client_memo&tenant_id=' + tenant_id + '&klient=' + encodeURIComponent(req.query.klient || ''),
        'get_suggestion_rules': '/api/klienci?action=get_suggestion_rules&tenant_id=' + tenant_id,
        'get_consents': '/api/rodo?action=get_consents&tenant_id=' + tenant_id + '&id=' + (req.query.id || ''),
        'get_rodo': '/api/rodo?action=get_rodo&tenant_id=' + tenant_id + '&id=' + (req.query.id || ''),
        'get_all_rodo': '/api/rodo?action=get_all_rodo&tenant_id=' + tenant_id,
        'sms_baza': '/api/rodo?action=sms_baza&tenant_id=' + tenant_id + '&zgoda=' + encodeURIComponent(req.query.zgoda || 'sms'),
        'get_retention': '/api/retencja?tenant_id=' + tenant_id,
        'get_months': '/api/analityka?action=get_months&tenant_id=' + tenant_id,
        'an_get_months': '/api/analityka?action=get_months&tenant_id=' + tenant_id,
        'get_daily_summary': '/api/analityka?action=get_daily_summary&tenant_id=' + tenant_id + '&date=' + (req.query.date || ''),
        'an_get_daily_summary': '/api/analityka?action=get_daily_summary&tenant_id=' + tenant_id + '&date=' + (req.query.date || ''),
        'get_costs_list': '/api/analityka?action=get_costs_list&tenant_id=' + tenant_id,
        'an_get_costs_list': '/api/analityka?action=get_costs_list&tenant_id=' + tenant_id,
        'get_ranking_zabiegi': '/api/klienci?action=get_ranking_zabiegi&tenant_id=' + tenant_id + (req.query.od ? '&od=' + encodeURIComponent(req.query.od) : '') + (req.query.do ? '&do=' + encodeURIComponent(req.query.do) : ''),
        'get_client_ranking': '/api/klienci?action=get_client_ranking&tenant_id=' + tenant_id + '&od=' + encodeURIComponent(req.query.od || '') + '&do=' + encodeURIComponent(req.query.do || '') + '&sortuj=' + encodeURIComponent(req.query.sortuj || '') + '&zabieg=' + encodeURIComponent(req.query.zabieg || '') + '&limit=' + encodeURIComponent(req.query.limit || '') + '&offset=' + encodeURIComponent(req.query.offset || ''),
        'get_aktywne_pakiety': '/api/klienci?action=get_aktywne_pakiety&tenant_id=' + tenant_id + '&zabieg=' + encodeURIComponent(req.query.zabieg || ''),
        'get_pakiety_z_aktywnymi_lista': '/api/klienci?action=get_pakiety_z_aktywnymi_lista&tenant_id=' + tenant_id,
        'kon_read_results': '/api/konsultacje?action=kon_read_results&tenant_id=' + tenant_id,
        'kon_get_consultants': '/api/konsultacje?action=kon_get_consultants&tenant_id=' + tenant_id + '&onlyActive=' + (req.query.onlyActive || ''),
        'kon_get_logs': '/api/konsultacje?action=kon_get_logs&tenant_id=' + tenant_id,
        'kon_get_campaigns': '/api/konsultacje?action=kon_get_campaigns&tenant_id=' + tenant_id,
        'kon_get_settings': '/api/konsultacje?action=kon_get_settings&tenant_id=' + tenant_id,
        'get_pin_users': '/api/users?action=get_pin_users&tenant_id=' + tenant_id,
        'get_admin_users': '/api/users?action=get_admin_users&tenant_id=' + tenant_id,
        'get_features_catalog': '/api/features?action=get_features_catalog&tenant_id=' + tenant_id,
        'get_typy_dokumentow': '/api/dokumenty_dodatkowe?action=get_typy_dokumentow&tenant_id=' + tenant_id,
        'get_dokumenty_klienta': '/api/dokumenty_dodatkowe?action=get_dokumenty_klienta&tenant_id=' + tenant_id + '&id=' + (req.query.id || ''),
        'booksy_dzis': '/api/booksy?action=booksy_dzis&tenant_id=' + tenant_id + (req.query.data ? '&data=' + encodeURIComponent(req.query.data) : ''),
        'booksy_dokumenty': '/api/booksy?action=booksy_dokumenty&tenant_id=' + tenant_id + (req.query.data ? '&data=' + encodeURIComponent(req.query.data) : ''),
        'foto_status': '/api/foto?action=foto_status&tenant_id=' + tenant_id,
        'foto_sesje': '/api/foto?action=foto_sesje&tenant_id=' + tenant_id + (req.query.id_klienta ? '&id_klienta=' + encodeURIComponent(req.query.id_klienta) : ''),
        'foto_urzadzenia': '/api/foto?action=foto_urzadzenia&tenant_id=' + tenant_id,
        'zgody_status': '/api/zgody?action=zgody_status&tenant_id=' + tenant_id,
        'zgody_regulamin_get': '/api/zgody?action=zgody_regulamin_get&tenant_id=' + tenant_id,
        'zgody_lista': '/api/zgody?action=zgody_lista&tenant_id=' + tenant_id + (req.query.id_klienta ? '&id_klienta=' + encodeURIComponent(req.query.id_klienta) : '') + (req.query.szukaj ? '&szukaj=' + encodeURIComponent(req.query.szukaj) : '') + (req.query.strona ? '&strona=' + encodeURIComponent(req.query.strona) : ''),
        'zgody_statystyki': '/api/zgody?action=zgody_statystyki&tenant_id=' + tenant_id,
        'loj_klient': '/api/lojalnosc?action=loj_klient&tenant_id=' + tenant_id + '&id_klienta=' + encodeURIComponent(req.query.id_klienta || ''),
        'loj_ustawienia': '/api/lojalnosc?action=loj_ustawienia&tenant_id=' + tenant_id,
        'loj_nagrody_admin': '/api/lojalnosc?action=loj_nagrody_admin&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_promocje_admin': '/api/lojalnosc?action=loj_promocje_admin&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_odbiory': '/api/lojalnosc?action=loj_odbiory&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_zgloszenia': '/api/lojalnosc?action=loj_zgloszenia&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_statystyki': '/api/lojalnosc?action=loj_statystyki&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || '') + (req.query.rok ? '&rok=' + encodeURIComponent(req.query.rok) : '') + (req.query.miesiac ? '&miesiac=' + encodeURIComponent(req.query.miesiac) : ''),
        'loj_kampanie': '/api/lojalnosc?action=loj_kampanie&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_wnioski': '/api/lojalnosc?action=loj_wnioski&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_pulpit': '/api/lojalnosc?action=loj_pulpit&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_czlonkowie': '/api/lojalnosc?action=loj_czlonkowie&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_mnozniki': '/api/lojalnosc?action=loj_mnozniki&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_automaty': '/api/lojalnosc?action=loj_automaty&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
        'loj_poziomy': '/api/lojalnosc?action=loj_poziomy&tenant_id=' + tenant_id + '&user_log=' + encodeURIComponent(req.query.user_log || ''),
    };

    if (getActions[action]) {
        return res.redirect(getActions[action]);
    }

    return res.json({ status: 'error', message: 'Błąd: Nieznana akcja GET: ' + action });
});

// ==========================================
// POST /api/kontakt — formularz kontaktowy z zamow.html
// ==========================================
app.post('/api/kontakt', async (req, res) => {
  const { imie, email, typ, wiadomosc } = req.body || {};
  if (!imie || !email || !wiadomosc) {
    return res.json({ status: 'error', message: 'Uzupełnij wszystkie wymagane pola.' });
  }
  if (!email.includes('@')) {
    return res.json({ status: 'error', message: 'Nieprawidłowy adres e-mail.' });
  }
  try {
    const { wyslijKontakt } = require('./routes/mailer');
    await wyslijKontakt({
      imie:      String(imie).trim(),
      email:     String(email).trim(),
      typ:       typ === 'klient' ? 'klient' : 'zainteresowany',
      wiadomosc: String(wiadomosc).trim(),
    });
    return res.json({ status: 'success' });
  } catch (err) {
    console.error('[kontakt] błąd wysyłki:', err.message);
    return res.json({ status: 'error', message: 'Błąd wysyłki. Spróbuj napisać bezpośrednio na kontakt@estelio.com.pl.' });
  }
});

// ==========================================
// POST /api - ROUTER KOMPATYBILNOŚCI
// Obsługa starych klientów wysyłających JSON z action
// ==========================================
app.post('/api', async (req, res) => {
    const d = req.body || {};
    const action = d.action;

    if (!action) return res.json({ status: 'error', message: 'Brak akcji' });

    // Login nie wymaga tenant_id
    if (action === 'login') {
        req.url = '/login';
        return authRoutes(req, res, () => res.json({ status: 'error', message: 'Nieznana akcja auth' }));
    }

    const tenant_id = d.tenant_id;
    if (!tenant_id) return res.json({ status: 'error', message: 'Błąd sesji SaaS: Brak przypisanej bazy. Zaloguj się ponownie.' });

    // Weryfikacja sesji dla routera kompatybilności (2026-10-09) — patrz komentarz przy
    // ENFORCE_SESSION_POST. Token powstaje przy 'login' (jedyna akcja bez tenant_id), więc
    // verify_pin / get_pin_users i wszystko dalej już go mają. Front na 401/403 z code:'SESJA'
    // czyści sesję i pokazuje logowanie (obsluzWygasnieciaSesji w index.html).
    {
      const tokenSesji = req.headers['x-session-token'];
      // Doczytanie z bazy może się nie udać (chwilowy problem z połączeniem) — wtedy wracamy do
      // sprawdzenia w pamięci, czyli do zachowania sprzed 19.10.2026. Żądanie ma się nie zawiesić.
      let wynik;
      try { wynik = await validateTenantAccessAsync(tokenSesji, tenant_id); }
      catch (e) { console.error('[SESJA doczytanie]', e.message); wynik = validateTenantAccess(tokenSesji, tenant_id); }
      if (!wynik.valid) {
        console.warn(`[SESJA ${wynik.reason.toUpperCase()}] POST /api action=${action} | IP: ${req.ip} | tenant: ${tenant_id} | token: ${tokenSesji ? 'obecny' : 'brak'}`);
        if (ENFORCE_SESSION_POST) {
          const status = wynik.reason === 'expired' ? 401 : 403;
          const message = wynik.reason === 'expired' ? 'Sesja wygasła. Zaloguj się ponownie.' : 'Brak dostępu. Zaloguj się ponownie.';
          return res.status(status).json({ status: 'error', code: 'SESJA', message });
        }
      }
    }

    // Mapowanie akcji na route handlery
    const magazynActions = ['update', 'add', 'add_model', 'delete', 'restore', 'edit_product', 'edit_dictionary_entry', 'delete_dictionary_entry', 'hide_reorder', 'unhide_reorder'];
    const sprzedazActions = ['add_sale', 'edit_sale', 'delete_sale', 'add_zwrot', 'add_sales_def', 'add_multi_sale', 'emergency_edit_sale', 'add_discount_def', 'delete_discount_def', 'delete_employee', 'edit_employee', 'delete_service', 'edit_service', 'extend_karnet', 'close_karnet', 'reopen_karnet', 'suspend_karnet', 'suspend_all_karnety'];
    const klienciActions = ['add_client', 'add_client_fast_sales', 'edit_client_data', 'save_client_memo', 'manage_deposit', 'merge_deposits', 'add_suggestion_rule', 'delete_suggestion_rule', 'soft_delete_client', 'anonymize_client', 'mark_deceased', 'set_warning', 'clear_warning', 'restore_client', 'mark_retail_proposed', 'unmark_retail_proposed', 'ds_pomin', 'ds_przywroc', 'ds_przypisz_zadatek', 'set_odwolanie_ulga', 'clear_odwolanie_ulga', 'klienci_migruj_maile'];
    const rodoActions = ['save_rodo', 'update_consents'];
    const urodzinyActions = ['add_birthday', 'edit_birthday', 'update_birthday_status', 'update_birthday_comment', 'update_birthday_field', 'add_birthday_contact', 'delete_birthday_contact'];
    const upominkiActions = ['up_wrecz', 'up_cofnij', 'up_akcja_nowa', 'up_akcja_zakoncz', 'up_ukryj_wydatki'];
    const archiwumActions = ['arch_zapisz'];
    const retencjaActions = ['save_retention'];
    const analitykaActions = ['get_months', 'an_get_months', 'get_daily_summary', 'an_get_daily_summary', 'get_monthly_details', 'an_get_monthly_details', 'save_monthly_cost', 'an_save_monthly_cost', 'get_costs_list', 'an_get_costs_list', 'get_stats', 'an_get_stats', 'get_yearly_summary', 'an_get_yearly_summary', 'get_treatment_analysis', 'an_get_treatment_analysis', 'get_bi_data', 'an_get_bi_data', 'get_full_audit', 'an_get_full_audit', 'get_vouchery', 'an_get_vouchery', 'get_portfel_dnia', 'an_get_portfel_dnia'];
    const konsultacjeActions = ['kon_save_result', 'kon_update_result', 'kon_set_status', 'kon_add_consultant', 'kon_delete_consultant', 'kon_save_settings', 'kon_save_campaign', 'kon_toggle_campaign', 'akon_get_months', 'akon_get_stats', 'akon_get_daily_summary', 'akon_get_monthly_details', 'akon_get_monthly_list', 'akon_get_ad_report', 'odp_getReportData'];
    const targetyActions = ['add_target', 'get_targets', 'edit_target', 'tgt_get_employee_dashboard'];
    const raportActions = ['rap_getInventory', 'rap_getCategories', 'rap_getLogs', 'rap_updateStock', 'rap_archiveProduct', 'rap_saveProduct', 'rap_saveCategory', 'rap_editCategory', 'rap_deleteCategory', 'rap_getHidden', 'rap_hideReorder', 'rap_unhideReorder'];
    const usersActions = ['verify_pin', 'get_pin_users', 'get_admin_users', 'add_admin_user', 'delete_admin_user'];
    const featuresActions = ['toggle_feature'];
    const dokumentyDodatkoweActions = ['add_typ_dokumentu', 'save_dokument_klienta', 'delete_dokument_klienta'];
    const booksyActions = ['booksy_refresh', 'booksy_preview'];
    const fotoActions = ['foto_token', 'foto_usun', 'foto_urzadzenie_usun'];
    const zgodyActions = ['zgoda_utworz', 'zgoda_anuluj', 'zgody_regulamin_zapisz'];
    const lojalnoscActions = ['loj_punkty_reczne', 'loj_ustawienia_zapisz', 'loj_aktywacja_token',
        'loj_nagroda_zapisz', 'loj_nagroda_status', 'loj_nagroda_polecana', 'loj_promocja_zapisz', 'loj_promocja_status',
        'loj_odbior_rozstrzygnij', 'loj_zgloszenie_obsluz', 'loj_push_wyslij',
        'loj_kampania_zapisz', 'loj_kampania_anuluj', 'loj_kampania_wycofaj', 'loj_kampania_edytuj', 'loj_kampania_kasuj',
        'loj_mnoznik_zapisz', 'loj_mnoznik_usun', 'loj_automat_zapisz', 'loj_automat_status',
        'loj_poziom_zapisz', 'loj_poziom_usun',
        'loj_rejestracja_link', 'loj_wniosek_wyslij', 'loj_wniosek_odrzuc',
        'loj_kod_aktywacyjny', 'loj_app_qr'];
    const ticketyActions = ['tk_add', 'tk_list', 'tk_get', 'tk_licznik', 'tk_przeczytane', 'tk_zalacznik', 'tk_komentarz'];
    const ustaleniaActions = ['us_lista', 'us_licznik', 'us_szkic', 'us_wyslij'];   // Ustalenia z Estelio (14.12.2026)
    const kontrolaStanuActions = ['ks_historia', 'ks_lista'];   // Kontrola stanu (23.12.2026)
    const rozliczeniaActions = ['roz_konfig_get', 'roz_konfig_zapisz', 'roz_pakiety_klienta', 'roz_wykonanie_dodaj', 'roz_wykonanie_usun', 'roz_raport'];   // Rozliczenia za wykonanie (21.12.2026)
    const logiActions = ['eksport_log'];   // eksport do Excela: wpis w Dzienniku PRZED zapisaniem pliku (25.11.2026)

    if (logiActions.includes(action)) {
        req.url = '/logi';
        return logiRoutes(req, res, () => {});
    } else if (magazynActions.includes(action)) {
        req.url = '/magazyn';
        return magazynRoutes(req, res, () => {});
    } else if (sprzedazActions.includes(action)) {
        req.url = '/sprzedaz';
        return sprzedazRoutes(req, res, () => {});
    } else if (klienciActions.includes(action)) {
        req.url = '/klienci';
        return klienciRoutes(req, res, () => {});
    } else if (rodoActions.includes(action)) {
        req.url = '/rodo';
        return rodoRoutes(req, res, () => {});
    } else if (urodzinyActions.includes(action)) {
        req.url = '/urodziny';
        return urodzinyRoutes(req, res, () => {});
    } else if (upominkiActions.includes(action)) {
        req.url = '/upominki';
        return upominkiRoutes(req, res, () => {});
    } else if (archiwumActions.includes(action)) {
        req.url = '/archiwum';
        return archiwumRoutes(req, res, () => {});
    } else if (retencjaActions.includes(action)) {
        req.url = '/retencja';
        return retencjaRoutes(req, res, () => {});
    } else if (analitykaActions.includes(action)) {
        req.url = '/analityka';
        return analitykaRoutes(req, res, () => {});
    } else if (konsultacjeActions.includes(action)) {
        req.url = '/konsultacje';
        return konsultacjeRoutes(req, res, () => {});
    } else if (targetyActions.includes(action)) {
        req.url = '/targety';
        return targetyRoutes(req, res, () => {});
    } else if (raportActions.includes(action)) {
        req.url = '/raport';
        return raportRoutes(req, res, () => {});
    } else if (usersActions.includes(action)) {
        req.url = '/users';
        return usersRoutes(req, res, () => {});
    } else if (featuresActions.includes(action)) {
        req.url = '/features';
        return featuresRoutes(req, res, () => {});
    } else if (dokumentyDodatkoweActions.includes(action)) {
        req.url = '/dokumenty_dodatkowe';
        return dokumentyDodatkoweRoutes(req, res, () => {});
    } else if (booksyActions.includes(action)) {
        req.url = '/booksy';
        return booksyRoutes(req, res, () => {});
    } else if (fotoActions.includes(action)) {
        req.url = '/foto';
        return fotoRoutes(req, res, () => {});
    } else if (zgodyActions.includes(action)) {
        req.url = '/zgody';
        return zgodyRoutes(req, res, () => {});
    } else if (lojalnoscActions.includes(action)) {
        req.url = '/lojalnosc';
        return lojalnoscRoutes(req, res, () => {});
    } else if (ticketyActions.includes(action)) {
        req.url = '/tickety';
        return ticketyRoutes(req, res, () => {});
    } else if (ustaleniaActions.includes(action)) {
        req.url = '/ustalenia';
        return ustaleniaRoutes(req, res, () => {});
    } else if (kontrolaStanuActions.includes(action)) {
        req.url = '/kontrola-stanu';
        return kontrolaStanuRoutes(req, res, () => {});
    } else if (rozliczeniaActions.includes(action)) {
        req.url = '/rozliczenia';
        return rozliczeniaRoutes(req, res, () => {});
    } else if (terminarzRoutes && terminarzActions.includes(action)) {
        req.url = '/terminarz';
        return terminarzRoutes(req, res, () => {});
    } else if (preferencjeActions.includes(action)) {
        req.url = '/preferencje';
        return preferencjeRoutes(req, res, () => {});
    }

    return res.json({ status: 'error', message: 'Nieznana akcja POST: ' + action });
});

// ==========================================
// HANDLER 404 — nieznane adresy
// API zwraca JSON, strony HTML zwracają branded 404.html
// ==========================================
app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ status: 'error', message: 'Nie znaleziono zasobu: ' + req.path });
    }
    res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

// ==========================================
// GLOBALNY HANDLER BŁĘDÓW EXPRESS
// API zwraca JSON, strony HTML zwracają branded 500.html
// ==========================================
app.use((err, req, res, next) => {
    console.error('[SERWER ERROR]', req.method, req.url, '→', err.message);
    // Wyjątek nie przechodzi przez res.json z routera, więc zapisujemy go tutaj —
    // inaczej najpoważniejsze błędy (500) byłyby jedynymi, których nie ma w dzienniku.
    try {
        const tenant = (req.body && req.body.tenant_id) || (req.query && req.query.tenant_id);
        const akcja  = (req.body && req.body.action) || (req.query && req.query.action) || req.path;
        const kto    = (req.body && (req.body.pracownik || req.body.user_log)) || '';
        zapiszBlad(tenant, akcja, kto, 'CRASH: ' + err.message, req.method + ' ' + req.path);
    } catch (e) { /* nie pogłębiamy awarii */ }
    if (res.headersSent) return next(err);
    if (req.path.startsWith('/api/')) {
        return res.status(500).json({
            status: 'error',
            message: 'Nieoczekiwany błąd serwera. Spróbuj ponownie za chwilę.',
        });
    }
    res.status(500).sendFile(path.join(__dirname, 'public', '500.html'));
});

// Zabezpieczenie przed crashem procesu (Node nie padnie przy nieobsłużonym błędzie)
process.on('uncaughtException', (err) => {
    console.error('[KRYTYCZNY BŁĄD - uncaughtException]:', err.message, '\n', err.stack);
});
process.on('unhandledRejection', (reason) => {
    console.error('[KRYTYCZNY BŁĄD - unhandledRejection]:', reason);
});

// ==========================================
// KATALOGI WYMAGANE PRZEZ APLIKACJĘ
// ==========================================
const UPLOADS_ROOT = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_ROOT)) {
    fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
    console.log('[startup] Utworzono katalog uploads:', UPLOADS_ROOT);
}

// ==========================================
// MIGRACJE AUTOMATYCZNE
// ==========================================

// Sesje pracowników — persist w bazie (tabela `Sesje`) + memory cache.
// Wcześniej sesje były tylko w pamięci procesu — restart Node wylogowywał wszystkich
// i unieważniał linki do PDF (RODO/regulamin). Od 2026-05-06 sesje przeżywają restart.
initSessions(db);

db.query(`
    CREATE TABLE IF NOT EXISTS Koszty_Kategorie (
        id            VARCHAR(36)  NOT NULL PRIMARY KEY,
        tenant_id     VARCHAR(64)  NOT NULL,
        lp            INT          NOT NULL,
        nazwa         VARCHAR(200) NOT NULL,
        typ           ENUM('stała','zmienna','mieszana') NOT NULL DEFAULT 'stała',
        aktywna       TINYINT(1)   NOT NULL DEFAULT 1,
        predefiniowana TINYINT(1)  NOT NULL DEFAULT 0,
        data_dodania  DATE         NOT NULL,
        INDEX idx_kkat_tenant (tenant_id),
        UNIQUE KEY uniq_kkat_tenant_lp (tenant_id, lp)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`, (err) => { if (err) console.error('[migration] Koszty_Kategorie:', err.message); else console.log('[migration] Koszty_Kategorie OK'); });

db.query(`
    CREATE TABLE IF NOT EXISTS Koszty_Szczegoly (
        id            VARCHAR(36)    NOT NULL PRIMARY KEY,
        tenant_id     VARCHAR(64)    NOT NULL,
        miesiac_rok   VARCHAR(7)     NOT NULL,
        kategoria_id  VARCHAR(36)    NOT NULL,
        czesc_stala   DECIMAL(10,2)  NOT NULL DEFAULT 0,
        czesc_zmienna DECIMAL(10,2)  NOT NULL DEFAULT 0,
        INDEX idx_kszcz_tenant_month (tenant_id, miesiac_rok),
        UNIQUE KEY uniq_kszcz_tenant_month_kat (tenant_id, miesiac_rok, kategoria_id),
        CONSTRAINT fk_kszcz_kat FOREIGN KEY (kategoria_id) REFERENCES Koszty_Kategorie(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`, (err) => { if (err) console.error('[migration] Koszty_Szczegoly:', err.message); else console.log('[migration] Koszty_Szczegoly OK'); });

// Kontakty urodzinowe (ticket #35, 3.12.2026): osobny wpis na każdy kontakt — rok, status ze słownika, notatka, osoba, data.
// Tabele miesięcy dostają id_klienta, żeby wiersz urodzinowy był związany z kartą klientki, a nie tylko z nazwiskiem.
db.query(`
    CREATE TABLE IF NOT EXISTS Urodziny_Kontakty (
        id             VARCHAR(36)  NOT NULL PRIMARY KEY,
        tenant_id      VARCHAR(64)  NOT NULL,
        miesiac        VARCHAR(20)  NOT NULL,
        wpis_id        VARCHAR(36)  NOT NULL,
        id_klienta     VARCHAR(50)  NULL,
        rok            SMALLINT     NOT NULL,
        status         VARCHAR(40)  NOT NULL,
        notatka        VARCHAR(300) NULL,
        pracownik      VARCHAR(100) NULL,
        data_zdarzenia DATETIME     NOT NULL,
        INDEX idx_urk_wpis (tenant_id, wpis_id, rok),
        INDEX idx_urk_miesiac (tenant_id, miesiac, rok)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`, (err) => { if (err) console.error('[migration] Urodziny_Kontakty:', err.message); else console.log('[migration] Urodziny_Kontakty OK'); });
['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'].forEach((m) => {
    db.query(`ALTER TABLE \`${m}\` ADD COLUMN IF NOT EXISTS id_klienta VARCHAR(50) NULL`, (err) => {
        if (err) console.error('[migration] ' + m + '.id_klienta:', err.message);
    });
});

// Upominki (6.12.2026): akcja upominkowa (nazwa, ikona, status) + wręczenia. UNIQUE (tenant, akcja, klientka) = jedna osoba
// dostaje upominek w akcji tylko raz, niezależnie od panelu. Reset = zakończenie akcji (archiwum zostaje) i nowa akcja.
db.query(`
    CREATE TABLE IF NOT EXISTS Akcje_Upominki (
        id         INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
        tenant_id  VARCHAR(64)  NOT NULL,
        nazwa      VARCHAR(80)  NOT NULL,
        ikona      VARCHAR(8)   NOT NULL DEFAULT '',
        status     VARCHAR(20)  NOT NULL DEFAULT 'aktywna',
        utworzono  DATETIME     NOT NULL,
        utworzyl   VARCHAR(100) NULL,
        zakonczono DATETIME     NULL,
        zakonczyl  VARCHAR(100) NULL,
        ukryj_wydatki TINYINT(1) NOT NULL DEFAULT 0,
        INDEX idx_akup_tenant (tenant_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`, (err) => { if (err) console.error('[migration] Akcje_Upominki:', err.message); else console.log('[migration] Akcje_Upominki OK'); });
// 7.12.2026: manager może ukryć kolumnę „Wydatki 12 mies.” przed recepcją (ustawienie akcji).
db.query(`ALTER TABLE Akcje_Upominki ADD COLUMN IF NOT EXISTS ukryj_wydatki TINYINT(1) NOT NULL DEFAULT 0`, (err) => { if (err) console.error('[migration] Akcje_Upominki.ukryj_wydatki:', err.message); });
db.query(`
    CREATE TABLE IF NOT EXISTS Upominki_Wreczone (
        id         VARCHAR(36)  NOT NULL PRIMARY KEY,
        tenant_id  VARCHAR(64)  NOT NULL,
        akcja_id   INT          NOT NULL,
        id_klienta VARCHAR(50)  NOT NULL,
        kiedy      DATETIME     NOT NULL,
        kto        VARCHAR(100) NULL,
        notatka    VARCHAR(200) NULL,
        poza_lista TINYINT(1)   NOT NULL DEFAULT 0,
        UNIQUE KEY uq_upw_akcja_klient (tenant_id, akcja_id, id_klienta),
        INDEX idx_upw_akcja (tenant_id, akcja_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`, (err) => { if (err) console.error('[migration] Upominki_Wreczone:', err.message); else console.log('[migration] Upominki_Wreczone OK'); });

// ==========================================
// URUCHOMIENIE SERWERA
// ==========================================
const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => {
    console.log(`Serwer nasłuchuje na porcie: ${PORT}`);
    console.log(`Otwórz w przeglądarce: http://localhost:${PORT}/test`);
});

// Graceful shutdown — Hostinger/system wysyła SIGTERM przed restartem
// Dajemy czas na dokończenie aktywnych requestów zanim zamkniemy serwer
function gracefulShutdown(signal) {
    console.log(`[${signal}] Zamykanie serwera...`);
    server.close(() => {
        console.log('Serwer HTTP zamknięty. Zamykam pulę DB...');
        db.end(() => {
            console.log('Pula DB zamknięta. Do widzenia.');
            process.exit(0);
        });
    });
    // Wymuszony shutdown po 10s gdyby coś nie chciało się zamknąć
    setTimeout(() => {
        console.error('Wymuszony shutdown po 10s.');
        process.exit(1);
    }, 10000);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));
