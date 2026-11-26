'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// il sito legge i programmi dal disco a ogni richiesta: un errore di scrittura lascerebbe la pagina bianca.
// l'elenco dei file lo prendo da index.html, così un file nuovo viene controllato senza cambiare il test
const PUBLIC = path.join(__dirname, '..', 'public');
const HTML = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const FILE_JS = [...HTML.matchAll(/<script src="\/([\w.-]+\.js)"><\/script>/g)].map((m) => path.join(PUBLIC, m[1]));
const FILE_CSS = [...HTML.matchAll(/<link rel="stylesheet" href="\/([\w.-]+\.css)">/g)].map((m) => m[1]);
const sorgente = FILE_JS.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const css = FILE_CSS.map((f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8')).join('\n');

test('i programmi del browser sono scritti correttamente', () => {
  assert.ok(FILE_JS.length >= 10, 'mancano dei file in index.html');
  for (const f of FILE_JS) assert.doesNotThrow(() => new vm.Script(fs.readFileSync(f, 'utf8'), { filename: f }), f);
});

// lo stile è diviso per area: la base prima, poi le schermate che la usano (l'ordine conta, le ultime regole vincono)
test('i fogli di stile ci sono tutti, nell\'ordine giusto, e le graffe sono chiuse', () => {
  assert.deepEqual(FILE_CSS, ['stile.css', 'operatore.css', 'griglia.css', 'schermate.css', 'gestione.css']);
  for (const f of FILE_CSS) {
    const testo = fs.readFileSync(path.join(PUBLIC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"/g, '""');
    let livello = 0;
    for (const c of testo) { if (c === '{') livello += 1; if (c === '}') livello -= 1; assert.ok(livello >= 0, `${f}: graffa chiusa di troppo`); }
    assert.equal(livello, 0, `${f}: graffa non chiusa`);
  }
});

// il pulsante «Ho un codice di invito» non funzionava: passava alla funzione l'evento del clic al posto del codice
test('il codice di invito si legge da un testo, da un link intero o da un messaggio, e non si rompe con altro', () => {
  const inizio = sorgente.indexOf('const estraiInvito = ');
  const fine = sorgente.indexOf('\n};', inizio) + 3;
  const estraiInvito = vm.runInNewContext(`${sorgente.slice(inizio, fine)}\nestraiInvito`);
  assert.equal(estraiInvito('abcd-efgh-ijkl-mnop'), 'ABCD-EFGH-IJKL-MNOP');
  assert.equal(estraiInvito('https://sito.it/?invito=ABCD-EFGH-IJKL-MNOP'), 'ABCD-EFGH-IJKL-MNOP');
  assert.equal(estraiInvito('Ciao Anna,\necco il tuo codice: ABCD-EFGH-IJKL-MNOP\na presto'), 'ABCD-EFGH-IJKL-MNOP');
  assert.equal(estraiInvito('  testo senza codice  '), 'TESTO SENZA CODICE');
  // l'evento di un clic, un numero o niente non devono dare errore
  for (const strano of [{ type: 'click' }, 5, null, undefined, ['a']]) assert.equal(estraiInvito(strano), '');
});

test('il pulsante «Ho un codice di invito» apre la registrazione senza passarle l\'evento del clic', () => {
  const riga = sorgente.split('\n').find((r) => r.includes("'Ho un codice di invito'"));
  assert.ok(riga, 'il pulsante non c\'è più');
  assert.match(riga, /onclick: \(\) => schermataRegistrazione\(\)/);
});

// il sito si usa anche dal telefono: se qualcuno toglie queste parti la schermata torna quella del computer rimpicciolita
test('le parti pensate per il telefono ci sono (menu in basso, titolo, griglia a giorno, schede, finestre in basso)', () => {
  assert.match(HTML, /id="nav-basso"/);
  assert.match(HTML, /id="titolo-mobile"/);
  // viewport-fit=cover: sui telefoni con la tacca il menu in basso rispetta l'area sicura
  assert.match(HTML, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
  assert.ok(css.includes('@media screen and (max-width: 720px)'), 'manca la parte di stile per il telefono');
  assert.ok(css.includes('env(safe-area-inset-bottom)'), 'il menu in basso deve stare sopra la barra del telefono');
  for (const classe of ['.gr-blocco', '.gr-giorni', 'table.dati.carte', 'table.responsiva', '#nav-basso', 'dialog.popover', 'dialog.foglio']) assert.ok(css.includes(classe), `manca lo stile ${classe}`);
  for (const parte of ['mobile()', 'gr-blocco', 'gr-giorni', 'op-strip', 'disegnaNavBasso', 'disegnaNavOperatore']) assert.ok(sorgente.includes(parte), parte);
});

// niente emoji né simboli come icone: cambiano da un telefono all'altro e sembrano un giocattolo. Le icone sono SVG (icona())
const SIMBOLI = /[×←-⇿⌀-⏿■-➿⤀-⥿⬀-⯿\u{1F000}-\u{1FAFF}️]/u;
test('nei file del sistema grafico non ci sono emoji o simboli usati come icone', () => {
  for (const f of ['index.html', 'stile.css', 'base.js', 'accesso.js', 'guscio.js', 'avvio.js']) {
    fs.readFileSync(path.join(PUBLIC, f), 'utf8').split('\n').forEach((riga, i) => {
      assert.ok(!SIMBOLI.test(riga), `${f}:${i + 1} contiene un simbolo: ${riga.trim().slice(0, 80)}`);
    });
  }
});

// un nome d'icona sbagliato mostrerebbe l'icona «info» al posto di quella giusta senza nessun errore
test('ogni icona usata dalle schermate esiste nel set di base.js', () => {
  const base = fs.readFileSync(path.join(PUBLIC, 'base.js'), 'utf8');
  const blocco = base.slice(base.indexOf('const ICONE = {'), base.indexOf('\n};', base.indexOf('const ICONE = {')));
  const nomi = new Set([...blocco.matchAll(/^\s+'?([\w-]+)'?: \[/gm)].map((m) => m[1]));
  assert.ok(nomi.size >= 40, `il set di icone è troppo piccolo (${nomi.size})`);
  for (const obbligatoria of ['calendario', 'griglia', 'persone', 'campanello', 'posta', 'lampadina', 'rotazione', 'documento', 'impostazioni', 'registro',
    'freccia-sinistra', 'freccia-destra', 'freccia-su', 'freccia-giu', 'chevron-destra', 'piu', 'meno', 'chiudi', 'spunta', 'allerta', 'info', 'modifica',
    'cestino', 'scarica', 'carica', 'stampa', 'cerca', 'menu', 'utente', 'esci', 'sole', 'luna', 'testo-grande', 'orologio', 'filtro']) assert.ok(nomi.has(obbligatoria), obbligatoria);
  const usate = [...sorgente.matchAll(/\bicona: ?'([\w-]+)'|\bicona\('([\w-]+)'/g)].map((m) => m[1] ?? m[2]);
  for (const u of usate) assert.ok(nomi.has(u), `icona «${u}» non esiste`);
});

// la virgola nei numeri: "37.5" -> "37,5", e le parole restano intatte (prima "ad dare" diventava "ad,dare")
test('virgola() cambia solo il punto tra due cifre', () => {
  const base = fs.readFileSync(path.join(PUBLIC, 'base.js'), 'utf8');
  const riga = base.split('\n').find((r) => r.startsWith('const virgola = '));
  const virgola = vm.runInNewContext(`${riga}\nvirgola`);
  assert.equal(virgola('Verde: 37.5 h su 36'), 'Verde: 37,5 h su 36');
  assert.equal(virgola('ad dare e da dove'), 'ad dare e da dove');
  assert.equal(virgola(2.5), '2,5');
});

// schermata dell'operatore: il guscio chiama queste funzioni, gli avvisi di esito hanno un testo per ogni tipo, niente simboli né testi con il genere
test('la schermata dell\'operatore offre le funzioni usate dal guscio e disegna tutti i tipi di avviso', () => {
  const operatore = fs.readFileSync(path.join(PUBLIC, 'operatore.js'), 'utf8');
  for (const f of ['sMieiTurni', 'cambiaSchedaOperatore', 'vistaOperatore', 'controllaNotifiche', 'avviaControlloNotifiche']) assert.ok(operatore.includes(`function ${f}(`), f);
  for (const tipo of ['richiesta_approvata', 'richiesta_rifiutata', 'assenza_inserita', 'assenza_annullata', 'sostituzione_assegnata', 'sostituzione_tolta']) assert.ok(operatore.includes(`'${tipo}'`), tipo);
  assert.ok(!/coordinatrice/i.test(operatore), 'nei testi non si assume il genere del coordinatore');
  // il relativo nei turni vede solo le sue assenze e controlla gli avvisi anche fuori dal ruolo di operatore
  assert.ok(operatore.includes("'&mie=1'"), 'il relativo deve chiedere solo le proprie assenze');
  assert.match(operatore, /in_calendario/);
  for (const f of ['operatore.js', 'operatore.css']) {
    fs.readFileSync(path.join(PUBLIC, f), 'utf8').split('\n').forEach((riga, i) => assert.ok(!SIMBOLI.test(riga), `${f}:${i + 1} contiene un simbolo: ${riga.trim().slice(0, 80)}`));
  }
});
