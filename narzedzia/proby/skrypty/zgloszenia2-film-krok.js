// Odpowiedzi Estelio „poza kadrem" w filmie „Zgłoszenia w Estelio — prośba, problem i odpowiedź" + zapamiętanie numerów.
// Baza IZOLOWANA estelio_test:3307. Każda odpowiedź robi DOKŁADNIE to, co /api/admin/tickety/odpowiedz w routes/tickety.js:
// wiersz w zgloszenia_komentarze (autor_typ 'estelio', autor 'Estelio') + odpowiedz/odpowiedz_data/odpowiedz_przeczytana=0/
// ostatni_ruch='estelio'/czeka_na_estelio=0 na tickecie, opcjonalnie status i data_zamkniecia.
// Treści i chwile = parafrazy PRAWDZIWYCH odpowiedzi z ticketów #28/#27/#29 (sob 14.11 → pn 16.11.2026), bez terminów i obietnic.
//
//   node narzedzia/proby/skrypty/zgloszenia2-film-krok.js zapamietaj A|B|C   # po próbie, która założyła zgłoszenie (najnowszy ticket Marty)
//   node narzedzia/proby/skrypty/zgloszenia2-film-krok.js A2 | B2 | C2      # odpowiedzi z poniedziałku (A2, B2 zamykają; C2 → W toku)
//   node narzedzia/proby/skrypty/zgloszenia2-film-krok.js stan
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.zgloszenia2-film-stan.json');
const [TRYB, KTORE, WZORZEC] = process.argv.slice(2);   // WZORZEC (opcjonalny) = fragment tytułu, gdy najnowsze zgłoszenie nie jest tym szukanym
setTimeout(() => { console.error('TIMEOUT'); process.exit(1); }, 30000).unref();

const ODPOWIEDZI = {
  A2: { kiedy: '2026-11-16 11:25:00', status: 'zamkniete', tresc: 'Zrobione — nowe zadanie zakładane z recepcji ma domyślnie zaznaczoną całą recepcję. Odśwież stronę i sprawdź.' },
  B2: { kiedy: '2026-11-16 11:25:00', status: 'zamkniete', tresc: 'Zrobione — Zgłoszenia mają własne kolory w trybie ciemnym. Odśwież stronę.' },
  C2: { kiedy: '2026-11-16 11:53:00', status: 'w_toku', tresc: 'Napis zmieniony na „Cena zakupu brutto”. Przyjęcie towaru jak w kosmetykach — to jeszcze do zrobienia, zostawiam zgłoszenie otwarte.' },
};

async function odpowiedzEstelio(ticketId, tresc, kiedy, status) {
  await q(`INSERT INTO zgloszenia_komentarze (ticket_id, tenant_id, autor_typ, autor, tresc, data_dodania) VALUES (?, ?, 'estelio', 'Estelio', ?, ?)`, [ticketId, T, tresc, kiedy]);
  const set = ['odpowiedz = ?', 'odpowiedz_data = ?', 'odpowiedz_przeczytana = 0', "ostatni_ruch = 'estelio'", 'czeka_na_estelio = 0', 'status = ?'];
  const p = [tresc, kiedy, status];
  if (status === 'zamkniete') { set.push('data_zamkniecia = ?'); p.push(kiedy); } else set.push('data_zamkniecia = NULL');
  p.push(ticketId);
  await q(`UPDATE zgloszenia_tickety SET ${set.join(', ')} WHERE id = ? AND tenant_id = '${T}'`, p);
}

(async () => {
  const stan = JSON.parse(fs.readFileSync(STAN, 'utf8'));
  if (!stan.tickety || Array.isArray(stan.tickety)) stan.tickety = {};

  if (TRYB === 'zapamietaj') {
    if (!/^[ABC]$/.test(KTORE || '')) throw new Error('podaj A, B albo C');
    const [t] = WZORZEC
      ? await q(`SELECT id, tytul, data_utworzenia FROM zgloszenia_tickety WHERE tenant_id = ? AND TRIM(pracownik) = 'Marta' AND tytul LIKE ? ORDER BY id DESC LIMIT 1`, [T, `%${WZORZEC}%`])
      : await q(`SELECT id, tytul, data_utworzenia FROM zgloszenia_tickety WHERE tenant_id = ? AND TRIM(pracownik) = 'Marta' ORDER BY id DESC LIMIT 1`, [T]);
    if (!t) throw new Error('brak zgłoszenia Marty w bazie — najpierw próba z formularzem');
    if (Object.values(stan.tickety).includes(t.id)) throw new Error(`#${t.id} jest już zapamiętane — formularz nie założył nowego zgłoszenia?`);
    stan.tickety[KTORE] = t.id;
    fs.writeFileSync(STAN, JSON.stringify(stan, null, 2));
    console.log(`zapamiętane: ${KTORE} = #${t.id} „${t.tytul}” (${t.data_utworzenia})`);
  } else if (ODPOWIEDZI[TRYB]) {
    const id = stan.tickety[TRYB[0]];
    if (!id) throw new Error(`nie znam numeru zgłoszenia ${TRYB[0]} — najpierw „zapamietaj ${TRYB[0]}”`);
    const o = ODPOWIEDZI[TRYB];
    await odpowiedzEstelio(id, o.tresc, o.kiedy, o.status);
    console.log(`${TRYB}: odpowiedź Estelio dopisana do #${id} (${o.kiedy}, status ${o.status})`);
  } else if (TRYB === 'stan') {
    for (const k of ['A', 'B', 'C']) {
      const id = stan.tickety[k]; if (!id) { console.log(`${k}: brak`); continue; }
      const [t] = await q(`SELECT id, tytul, status, pilnosc, kategoria, data_utworzenia, odpowiedz_data, data_zamkniecia FROM zgloszenia_tickety WHERE id = ?`, [id]);
      const kom = await q(`SELECT autor_typ, autor, data_dodania, LEFT(tresc, 80) AS tresc FROM zgloszenia_komentarze WHERE ticket_id = ? ORDER BY id`, [id]);
      const zal = await q(`SELECT COUNT(*) AS n FROM zgloszenia_zalaczniki WHERE ticket_id = ?`, [id]);
      console.log(`\n${k} = #${t.id} · ${t.tytul} · ${t.kategoria}/${t.pilnosc} · ${t.status} · utworzone ${t.data_utworzenia}${t.data_zamkniecia ? ' · zamknięte ' + t.data_zamkniecia : ''} · załączniki ${zal[0].n}`);
      for (const c of kom) console.log(`   ${c.data_dodania} ${c.autor_typ === 'estelio' ? '🛠️ Estelio' : '👤 ' + c.autor}: ${c.tresc}…`);
    }
  } else {
    throw new Error('nieznany tryb: ' + TRYB);
  }
  db.end();
})().catch((e) => { console.error('BŁĄD KROKU:', e.message); db.end(); process.exit(1); });
