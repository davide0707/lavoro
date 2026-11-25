'use strict';
// importare l'Excel quando gli operatori non ci sono ancora (per esempio dopo "Togli tutto")
const test = require('node:test');
const assert = require('node:assert/strict');
const { apri, verificaRegistro } = require('../src/db');
const A = require('../src/servizi/accesso');
const P = require('../src/servizi/programma');
const X = require('../src/servizi/excel');
const CF = require('../src/servizi/configurazione');
const { LimitatoreTentativi, codiceTotp } = require('../src/sicurezza');

const PW = 'ViolinoRosso4719';
const codiceErrore = (fn) => { try { fn(); } catch (e) { return e.codice; } return null; };

function ambiente() {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi(1000);
  const l = A.login(db, { login: 'coordinatrice', password: PW }, lim, '1.1.1.1');
  const m = A.iniziaMfa(db, A.sessione(db, l.token));
  A.confermaMfa(db, A.sessione(db, l.token), codiceTotp(m.segreto), lim, '1.1.1.1');
  return { db, admin: A.sessione(db, l.token) };
}

// parto dal modello vuoto e ci scrivo qualche incarico, come farebbe chi lo compila
function modelloCompilato(celle) {
  const fogli = X.leggiFogli(X.modello());
  const out = Object.entries(fogli).map(([nome, c]) => ({ nome, celle: new Map(c) }));
  for (const [foglio, rif, valore] of celle) out.find((f) => f.nome === foglio).celle.set(rif, valore);
  return X.costruisciXlsx(out);
}

test('modello: tre fogli «SETT. TIPO n» con le righe OPERATORE 1..15 e i giorni', () => {
  const fogli = X.leggiFogli(X.modello());
  assert.deepEqual(Object.keys(fogli), ['SETT. TIPO 1', 'SETT. TIPO 2', 'SETT. TIPO 3']);
  const f = fogli['SETT. TIPO 2'];
  assert.equal(f.get('A8'), 'OPERATORE 1');
  assert.equal(f.get('A22'), 'OPERATORE 15');
  assert.equal(f.get('A23'), undefined);
  assert.equal(f.get('B5'), 'Lunedì');
});

test('un modello vuoto non si importa: serve almeno un incarico, e il messaggio lo dice', () => {
  const { db, admin } = ambiente();
  assert.equal(codiceErrore(() => X.importa(db, admin, X.modello())), 'FORMATO_NON_RICONOSCIUTO');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 0);
});

test('database vuoto: l\'Excel con «OPERATORE n» crea gli operatori che mancano e riempie la griglia', () => {
  const { db, admin } = ambiente();
  const file = modelloCompilato([
    ['SETT. TIPO 1', 'B8', 'VERDE'], ['SETT. TIPO 1', 'M8', 3],
    ['SETT. TIPO 1', 'C9', 'RECEPTION 1'], ['SETT. TIPO 2', 'D10', 'Sportello Nord'], ['SETT. TIPO 3', 'B22', 'VERDE ROSSO'], ['SETT. TIPO 3', 'M22', 2],
  ]);
  const r = X.importa(db, admin, file);
  assert.equal(r.celle, 4);
  assert.equal(r.operatori_creati.length, 15, 'creati anche quelli senza incarichi: l\'elenco del file è completo');
  const ops = db.prepare('SELECT nome, codice, posizione FROM operatori ORDER BY posizione').all().map((o) => ({ ...o }));
  assert.deepEqual(ops[0], { nome: 'Operatore 1', codice: 'op1', posizione: 1 });
  assert.deepEqual(ops[14], { nome: 'Operatore 15', codice: 'op15', posizione: 15 });
  const celle = db.prepare('SELECT a.settimana_tipo s, a.giorno g, a.fascia f, o.posizione p, a.tipo t, a.etichetta e, a.ore FROM assegnazioni a JOIN operatori o ON o.id = a.operatore_id ORDER BY s, p').all().map((c) => ({ ...c }));
  assert.deepEqual(celle.map((c) => [c.s, c.p, c.t, c.ore]), [[1, 1, 'VERDE', 3], [1, 2, 'RECEPTION', 0], [2, 3, 'SPORTELLO', 0], [3, 15, 'VERDE ROSSO', 2]]);
  // tutto torna nel registro e nella storia della griglia
  const reg = db.prepare("SELECT dettaglio FROM registro WHERE azione = 'importazione_excel'").get();
  assert.equal(JSON.parse(reg.dettaglio).operatori_creati, 15);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM storico_griglia WHERE origine = 'importazione'").get().n, 4);
  assert.deepEqual(verificaRegistro(db), { ok: true });
  // importando lo stesso file una seconda volta non si creano altri operatori e non ci sono differenze
  const r2 = X.importa(db, admin, file);
  assert.deepEqual([r2.operatori_creati.length, r2.differenze.length], [0, 0]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 15);
});

test('dopo «Togli tutto» si riparte importando un file esportato (nomi veri): gli operatori si ricreano con i loro nomi', () => {
  const { db, admin } = ambiente();
  for (const [i, nome] of ['Mario Rossi', 'Anna Bianchi', 'Luca De Luca'].entries()) P.creaOperatore(db, admin, { nome, codice: `x${i}`, posizione: i + 1 });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: 1, tipo: 'VERDE', etichetta: 'VERDE', ore: 3 });
  P.impostaCella(db, admin, { settimana_tipo: 2, giorno: 1, fascia: 'P', operatore_id: 2, tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  P.impostaCella(db, admin, { settimana_tipo: 3, giorno: 4, fascia: 'M', operatore_id: 3, tipo: 'SPORTELLO', etichetta: 'Codroipo' });
  const file = X.esporta(db);
  CF.svuota(db, admin, { conferma: 'TOGLI TUTTO' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 0);
  const r = X.importa(db, admin, file);
  assert.deepEqual(r.operatori_creati.sort(), ['Anna Bianchi', 'Luca De Luca', 'Mario Rossi']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, 3);
  // i codici sono proposti dal nome e sono validi come accessi
  const codici = db.prepare('SELECT nome, codice FROM operatori ORDER BY nome').all().map((o) => `${o.nome}=${o.codice}`);
  assert.deepEqual(codici, ['Anna Bianchi=abianchi', 'Luca De Luca=ldeluca', 'Mario Rossi=mrossi']);
  assert.ok(db.prepare('SELECT codice FROM operatori').all().every((o) => /^[a-z0-9]{2,20}$/.test(o.codice)));
});

test('operatori già presenti: «OPERATORE n» usa quelli con la stessa posizione e crea solo gli altri; i nomi sconosciuti non creano doppioni', () => {
  const { db, admin } = ambiente();
  const a = P.creaOperatore(db, admin, { nome: 'Mario Rossi', codice: 'mrossi', posizione: 1 }).id;
  P.creaOperatore(db, admin, { nome: 'Anna Bianchi', codice: 'abianchi', posizione: 2 });
  const fogli = Object.entries(X.leggiFogli(X.modello())).map(([nome, c]) => ({ nome, celle: new Map(c) }));
  fogli[0].celle.set('B8', 'VERDE'); fogli[0].celle.set('B9', 'RECEPTION 1'); fogli[0].celle.set('B10', 'SPORTELLO X');
  fogli[0].celle.set('A12', 'Nome Con Refuso'); fogli[0].celle.set('B12', 'VERDE');   // un nome che non esiste: non si crea
  const r = X.importa(db, admin, X.costruisciXlsx(fogli));
  assert.equal(r.operatori_creati.length, 13, 'ne mancavano 13 su 15 (esistono le posizioni 1 e 2)');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 15);
  assert.equal(db.prepare('SELECT operatore_id FROM assegnazioni WHERE tipo = ?').get('VERDE').operatore_id, a, 'la riga 1 è di Mario Rossi, non di un doppione');
  assert.ok(r.avvisi.some((x) => /Nome Con Refuso/.test(x)), 'il nome sconosciuto è segnalato e saltato');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM operatori WHERE nome = 'Nome Con Refuso'").get().n, 0);
});

test('codici: se «op1» esiste già l\'operatore nuovo prende un altro codice libero', () => {
  const { db, admin } = ambiente();
  P.creaOperatore(db, admin, { nome: 'Altro', codice: 'op1', posizione: 50 });
  const r = X.importa(db, admin, modelloCompilato([['SETT. TIPO 1', 'B8', 'VERDE']]));
  assert.equal(r.operatori_creati.length, 15);
  const codici = db.prepare('SELECT codice FROM operatori').all().map((o) => o.codice);
  assert.equal(new Set(codici).size, 16, 'nessun codice ripetuto');
  assert.equal(db.prepare("SELECT codice FROM operatori WHERE nome = 'Operatore 1'").get().codice, 'op12');
});

test('file sbagliati: il messaggio dice cosa non va e cosa serve, e non si cambia niente', () => {
  const { db, admin } = ambiente();
  // fogli con altri nomi (come il file «SETTIMANE TIPO NEW - RIEPILOGO»)
  const altro = X.costruisciXlsx([{ nome: 'Foglio1', celle: new Map([['A8', 'OPERATORE 1'], ['B8', 'VERDE']]) }, { nome: 'NEW', celle: new Map([['A8', 'x']]) }]);
  let messaggio = '';
  try { X.importa(db, admin, altro); } catch (e) { messaggio = e.message; assert.equal(e.codice, 'FORMATO_NON_RICONOSCIUTO'); }
  assert.match(messaggio, /Non trovo i fogli «SETT\. TIPO 1»/);
  assert.match(messaggio, /«Foglio1», «NEW»/, 'dice quali fogli ci sono');
  assert.match(messaggio, /colonna A dalla riga 8/);
  assert.match(messaggio, /modello/);
  // fogli giusti ma righe che non corrispondono a nessuno (database con operatori e nomi diversi)
  P.creaOperatore(db, admin, { nome: 'Mario Rossi', codice: 'mrossi', posizione: 1 });
  const nomi = X.costruisciXlsx([{ nome: 'SETT. TIPO 1', celle: new Map([['A8', 'Nome Sconosciuto'], ['B8', 'VERDE']]) }]);
  assert.match((() => { try { X.importa(db, admin, nomi); } catch (e) { return e.message; } return ''; })(), /nessuna riga corrisponde a un operatore/);
  // «OPERATORE 999» è fuori misura: non si crea
  const fuori = X.costruisciXlsx([{ nome: 'SETT. TIPO 1', celle: new Map([['A8', 'OPERATORE 999'], ['B8', 'VERDE']]) }]);
  assert.equal(codiceErrore(() => X.importa(db, admin, fuori)), 'FORMATO_NON_RICONOSCIUTO');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, 0);
});

test('solo la coordinatrice importa e scarica il modello', () => {
  const { db } = ambiente();
  assert.equal(codiceErrore(() => X.importa(db, { ruolo: 'operatore', operatore_id: 1 }, X.modello())), 'NON_AUTORIZZATO');
});
