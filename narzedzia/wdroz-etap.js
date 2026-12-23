// narzedzia/wdroz-etap.js — jeden etap wdrożenia na main (użyte 24.11.2026 do paczek F–J): push wskazanego commitu z dev
// (fast-forward, bez checkoutu), czekanie aż produkcja pokaże jego hash, potem kontrola WYŁĄCZNIE GET:
// narzedzia/sprawdz-wdrozenie.js prod + składnia i tożsamość serwowanych skryptów z commitem. Użycie: node narzedzia/wdroz-etap.js <sha> <oczekiwane znaczniki> [--bez-pusha]
'use strict';
const { execSync } = require('child_process');
const https = require('https');
const fs = require('fs');
const path = require('path');
const REPO = 'C:/Users/aaell/Desktop/aplikacje boczki na bok/system magazynowy/boczki-backend';
const [sha, oczek, ...reszta] = process.argv.slice(2);
if (!sha || !oczek) { console.error('Użycie: node etap.js <sha> <oczekiwane znaczniki> [--bez-pusha]'); process.exit(2); }
const bezPusha = reszta.includes('--bez-pusha');
const sh = (cmd) => execSync(cmd, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const pobierz = (url) => new Promise((res, rej) => {
  https.get(url, { timeout: 25000, headers: { 'User-Agent': 'estelio-kontrola-wdrozenia' } }, (r) => {
    let d = ''; r.setEncoding('utf8'); r.on('data', (c) => (d += c)); r.on('end', () => res({ kod: r.statusCode, tresc: d }));
  }).on('error', rej).on('timeout', function () { this.destroy(new Error('przekroczony czas')); });
});
const spij = (ms) => new Promise((r) => setTimeout(r, ms));
const teraz = () => new Date().toLocaleTimeString('pl-PL');

(async () => {
  const krotki = sh(`git rev-parse --short ${sha}`);
  const pelny = sh(`git rev-parse ${sha}`);
  console.log(`[${teraz()}] etap → ${krotki} (${sh(`git log -1 --format=%s ${sha}`)})`);
  // bezpieczniki: commit leży na origin/dev i origin/main jest jego przodkiem (fast-forward)
  sh(`git merge-base --is-ancestor ${pelny} origin/dev`);
  sh(`git merge-base --is-ancestor origin/main ${pelny}`);
  console.log(`  origin/main przed: ${sh('git rev-parse --short origin/main')} → fast-forward możliwy`);

  if (!bezPusha) {
    const wynik = execSync(`git push --no-verify origin ${pelny}:main 2>&1`, { cwd: REPO, encoding: 'utf8' });
    console.log('  push:', wynik.trim().split('\n').filter((l) => /->|rejected|error|fatal/.test(l)).join(' | ') || wynik.trim().slice(-200));
    sh('git fetch origin --quiet');
    try { sh(`git branch -f main ${pelny}`); } catch (e) { console.log('  (lokalnego main nie ruszam: wyciągnięty w innym worktree; liczy się origin/main)'); }
    console.log(`  origin/main po: ${sh('git rev-parse --short origin/main')}, lokalny main: ${sh('git rev-parse --short main')}`);
  }

  // czekanie na wdrożenie: wersja na stronie logowania ma zawierać hash etapu
  const start = Date.now(); let wersja = null, proby = 0;
  while (Date.now() - start < 6 * 60 * 1000) {
    proby++;
    try {
      const s = await pobierz('https://estelio.com.pl/zaloguj');
      wersja = (s.tresc.match(/\d\d\.\d\d\.\d{4}, \d\d:\d\d · [0-9a-f]{7,}/) || [])[0] || null;
      if (s.kod !== 200) console.log(`  [${teraz()}] /zaloguj HTTP ${s.kod}`);
      if (wersja && wersja.includes(krotki)) break;
    } catch (e) { console.log(`  [${teraz()}] /zaloguj: ${e.message}`); }
    await spij(10000);
  }
  const czas = Math.round((Date.now() - start) / 1000);
  if (!wersja || !wersja.includes(krotki)) { console.log(`  NIE DOCZEKAŁEM wersji ${krotki} po ${czas} s (ostatnia: ${wersja}) — STOP`); process.exit(1); }
  console.log(`  [${teraz()}] produkcja pokazuje wersję „${wersja}” po ${czas} s (${proby} odpytań)`);

  // kontrola narzędziem repo
  const raport = execSync('node narzedzia/sprawdz-wdrozenie.js prod 2>&1', { cwd: REPO, encoding: 'utf8' });
  console.log(raport.split('\n').map((l) => '  ' + l).join('\n'));
  const razem = (raport.match(/razem: (\d+)\/(\d+) znaczników/) || [])[1];
  const http5xx = (raport.match(/HTTP 5\d\d/g) || []).length;
  const bledy = (raport.match(/BŁĄD/g) || []).length;

  // składnia serwowanych skryptów (dokładnie to, co dostaje przeglądarka)
  const tmp = path.join(__dirname, 'serwowane'); fs.mkdirSync(tmp, { recursive: true });
  const wyniki = [];
  for (const plik of ['terminarz.js', 'zadania-pulpit.js']) {
    const r = await pobierz('https://estelio.com.pl/' + plik + '?v=' + Date.now());
    const lok = path.join(tmp, plik); fs.writeFileSync(lok, r.tresc);
    let ok = r.kod === 200;
    try { execSync(`node --check "${lok}"`, { stdio: 'pipe' }); } catch (e) { ok = false; }
    wyniki.push(`${plik}: HTTP ${r.kod}, ${r.tresc.length} znaków, składnia ${ok ? 'OK' : 'BŁĄD'}`);
    // zgodność z repo: serwowany plik = plik z wdrożonego commitu?
    const zRepo = sh(`git show ${pelny}:public/${plik} | git hash-object --stdin`);
    const serw = sh(`git hash-object "${lok}"`);
    wyniki[wyniki.length - 1] += `, identyczny z commitem: ${zRepo === serw ? 'TAK' : 'NIE'}`;
    if (zRepo !== serw) wyniki.rozjazd = true;
  }
  console.log('  serwowane skrypty:'); wyniki.forEach((w) => console.log('    ' + w));

  const pass = razem === String(oczek) && http5xx === 0 && bledy === 0 && !wyniki.rozjazd && !wyniki.some((w) => /BŁĄD|NIE$/.test(w));
  console.log(`\n  ZNACZNIKI ${razem}/9 (oczekiwane ${oczek}) · 5xx: ${http5xx} · błędy: ${bledy} → ${pass ? 'ETAP OK' : 'ETAP NIE PRZESZEDŁ'}`);
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('BŁĄD ETAPU:', e.message); process.exit(1); });
