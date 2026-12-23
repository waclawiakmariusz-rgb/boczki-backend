// Odpowiedzi Estelio „poza kadrem" w historii filmu „Zgłoszenia w Estelio" + zapamiętanie numerów zgłoszeń.
// Baza IZOLOWANA estelio_test:3307. Każda odpowiedź robi DOKŁADNIE to, co /api/admin/tickety/odpowiedz w routes/tickety.js:
// wiersz w zgloszenia_komentarze (autor_typ 'estelio', autor 'Estelio') + odpowiedz/odpowiedz_data/odpowiedz_przeczytana=0/
// ostatni_ruch='estelio'/czeka_na_estelio=0 na tickecie, opcjonalnie status i data_zamkniecia. Treści z DANE_HISTORII.json
// (dialogi fabularne, nie cytaty z prawdziwej obsługi). Znaczniki czasu to chwile z opowieści (zegar serwera jest udawany
// tylko podczas prób; tu wpisujemy je wprost).
//
//   node narzedzia/proby/skrypty/zgloszenia-film-krok.js zapamietaj A      # po próbie, która założyła zgłoszenie A (najnowszy ticket Kasi)
//   node narzedzia/proby/skrypty/zgloszenia-film-krok.js A2 | A4 | A5 | zamknij-A
//   node narzedzia/proby/skrypty/zgloszenia-film-krok.js zapamietaj B
//   node narzedzia/proby/skrypty/zgloszenia-film-krok.js B2 | B4 | B5 | zamknij-B
//   node narzedzia/proby/skrypty/zgloszenia-film-krok.js stan                # podgląd obu wątków
const fs = require('fs');
const path = require('path');
const KORZEN = path.join(__dirname, '..', '..', '..');
require(path.join(KORZEN, 'node_modules', 'dotenv')).config({ path: path.join(KORZEN, '.env.test'), quiet: true });
if (process.env.DB_NAME !== 'estelio_test' || String(process.env.DB_PORT) !== '3307') throw new Error('To nie jest baza izolowana — odmowa');
const mysql = require(path.join(KORZEN, 'node_modules', 'mysql2'));
const db = mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
const q = (sql, p = []) => new Promise((res, rej) => db.query(sql, p, (e, r) => (e ? rej(e) : res(r))));
const T = 'demo-test';
const STAN = path.join(__dirname, '.zgloszenia-film-stan.json');
const [TRYB, KTORE] = process.argv.slice(2);
setTimeout(() => { console.error('TIMEOUT'); process.exit(1); }, 30000).unref();

const HISTORIA = JSON.parse(fs.readFileSync('C:/Users/aaell/Downloads/Estelio_Zgloszenia_Remotion_Pakiet/Estelio_Zgloszenia_Remotion/produkcja/DANE_HISTORII.json', 'utf8'));
const tekst = (story, id) => HISTORIA[story].messages.find((m) => m.id === id).text;

/** Kalendarz opowieści (piątek 13.11.2026 → poniedziałek 23.11.2026). */
const KIEDY = {
  A2: '2026-11-16 10:15:00', A4: '2026-11-17 09:30:00', A5: '2026-11-20 14:05:00', 'zamknij-A': '2026-11-20 17:40:00',
  B2: '2026-11-18 15:30:00', B4: '2026-11-19 11:45:00', B5: '2026-11-23 10:00:00', 'zamknij-B': '2026-11-23 13:05:00',
};

async function odpowiedzEstelio(ticketId, tresc, kiedy, status) {
  await q(`INSERT INTO zgloszenia_komentarze (ticket_id, tenant_id, autor_typ, autor, tresc, data_dodania) VALUES (?, ?, 'estelio', 'Estelio', ?, ?)`, [ticketId, T, tresc, kiedy]);
  const set = ['odpowiedz = ?', 'odpowiedz_data = ?', 'odpowiedz_przeczytana = 0', "ostatni_ruch = 'estelio'", 'czeka_na_estelio = 0'];
  const p = [tresc, kiedy];
  if (status) { set.push('status = ?'); p.push(status); set.push(status === 'zamkniete' ? 'data_zamkniecia = ?' : 'data_zamkniecia = NULL'); if (status === 'zamkniete') p.push(kiedy); }
  p.push(ticketId);
  await q(`UPDATE zgloszenia_tickety SET ${set.join(', ')} WHERE id = ? AND tenant_id = '${T}'`, p);
}

(async () => {
  const stan = JSON.parse(fs.readFileSync(STAN, 'utf8'));
  if (!stan.tickety || Array.isArray(stan.tickety)) stan.tickety = {};   // zasiew zakłada pustą tablicę, a numery trzymamy pod kluczami A/B

  if (TRYB === 'zapamietaj') {
    const [t] = await q(`SELECT id, tytul, data_utworzenia FROM zgloszenia_tickety WHERE tenant_id = ? AND pracownik = 'Kasia' ORDER BY id DESC LIMIT 1`, [T]);
    if (!t) throw new Error('brak zgłoszenia Kasi w bazie — najpierw próba z formularzem');
    stan.tickety[KTORE] = t.id;
    fs.writeFileSync(STAN, JSON.stringify(stan, null, 2));
    console.log(`zapamiętane: ${KTORE} = #${t.id} „${t.tytul}” (${t.data_utworzenia})`);
  } else if (/^(A|B)[245]$/.test(TRYB)) {
    const story = TRYB[0] === 'A' ? 'storyA' : 'storyB';
    const id = stan.tickety[TRYB[0]];
    if (!id) throw new Error(`nie znam numeru zgłoszenia ${TRYB[0]} — najpierw „zapamietaj ${TRYB[0]}”`);
    // A4 i B4 = „taki zakres jest możliwy / udało się odtworzyć" → sprawa w toku
    const status = /4$/.test(TRYB) ? 'w_toku' : null;
    await odpowiedzEstelio(id, tekst(story, TRYB), KIEDY[TRYB], status);
    console.log(`${TRYB}: odpowiedź Estelio dopisana do #${id} (${KIEDY[TRYB]}${status ? ', status ' + status : ''})`);
  } else if (/^zamknij-(A|B)$/.test(TRYB)) {
    const id = stan.tickety[TRYB.slice(-1)];
    if (!id) throw new Error('nie znam numeru zgłoszenia ' + TRYB.slice(-1));
    // zamknięcie bez nowej wiadomości (tak jak admin zmieniający sam status): status + data_zamkniecia + czeka_na_estelio=0
    await q(`UPDATE zgloszenia_tickety SET status = 'zamkniete', data_zamkniecia = ?, czeka_na_estelio = 0 WHERE id = ? AND tenant_id = ?`, [KIEDY[TRYB], id, T]);
    console.log(`${TRYB}: #${id} zamknięte (${KIEDY[TRYB]})`);
  } else if (TRYB === 'stan') {
    for (const k of ['A', 'B']) {
      const id = stan.tickety[k]; if (!id) { console.log(`${k}: brak`); continue; }
      const [t] = await q(`SELECT id, tytul, status, pilnosc, kategoria, data_utworzenia, odpowiedz_data, data_zamkniecia FROM zgloszenia_tickety WHERE id = ?`, [id]);
      const kom = await q(`SELECT autor_typ, autor, data_dodania, LEFT(tresc, 70) AS tresc FROM zgloszenia_komentarze WHERE ticket_id = ? ORDER BY id`, [id]);
      console.log(`\n${k} = #${t.id} · ${t.tytul} · ${t.kategoria}/${t.pilnosc} · ${t.status} · utworzone ${t.data_utworzenia}${t.data_zamkniecia ? ' · zamknięte ' + t.data_zamkniecia : ''}`);
      for (const c of kom) console.log(`   ${c.data_dodania} ${c.autor_typ === 'estelio' ? '🛠️ Estelio' : '👤 ' + c.autor}: ${c.tresc}…`);
    }
  } else {
    throw new Error('nieznany tryb: ' + TRYB);
  }
  db.end();
})().catch((e) => { console.error('BŁĄD KROKU:', e.message); db.end(); process.exit(1); });
