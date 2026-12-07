'use strict';
// i giorni di prova saltano sabato, domenica e le feste (l'8 dicembre l'ufficio è chiuso)
const { nomeFestivo } = require('../src/domain/festivi');
// regole del verde e della linea rossa quando qualcuno è assente: il verde non si divide in pezzi troppo piccoli,
// la linea rossa (con le sue ore di verde) va a una persona sola, e c'è una linea rossa ogni mattina
const test = require('node:test');
const assert = require('node:assert/strict');
const { apri } = require('../src/db');
const A = require('../src/servizi/accesso');
const AS = require('../src/servizi/assenze');
const P = require('../src/servizi/programma');
const { lunediDi, giornoSettimana } = require('../src/domain/ciclo');
const { LimitatoreTentativi, codiceTotp } = require('../src/sicurezza');

const PW = 'ViolinoRosso4719';
const errore = (fn) => { try { fn(); } catch (e) { return e; } return null; };
const domani = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(d.getUTCDay()) || nomeFestivo(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

// n operatori e un giorno di domani che cade nella settimana tipo 1
function ambiente(n) {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi();
  const l = A.login(db, { login: 'coordinatrice', password: PW }, lim, '1.1.1.1');
  const mfa = A.iniziaMfa(db, A.sessione(db, l.token));
  A.confermaMfa(db, A.sessione(db, l.token), codiceTotp(mfa.segreto), lim, '1.1.1.1');
  const admin = A.sessione(db, l.token);
  const ops = Array.from({ length: n }, (_, i) => P.creaOperatore(db, admin, { nome: `Operatore ${i + 1}`, codice: `op${i + 1}`, posizione: i + 1 }).id);
  const d = domani();
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lunediDi(d) });
  const metti = (op, sett, giorno, fascia, tipo, ore = 0) => P.impostaCella(db, admin, { settimana_tipo: sett, giorno, fascia, operatore_id: op, tipo, etichetta: tipo, ore, forza_tetto: true });
  return { db, admin, ops, d, g: giornoSettimana(d), metti };
}

test('linea rossa: se l\'assente ha la rossa con le sue ore di verde, le prende tutte una persona sola, scelta anche perché ha spazio sotto il tetto', () => {
  const { db, admin, ops, d, g, metti } = ambiente(5);
  metti(ops[0], 1, g, 'M', 'VERDE ROSSO', 1.5);
  // l'operatore 2 non ne ha fatte (sarebbe il primo) ma ha già 2,5 h di verde: con 1,5 in più supererebbe il tetto di 3
  metti(ops[1], 1, g, 'P', 'VERDE', 2.5);
  // l'operatore 3 ne ha fatta una, gli altri due due a testa (in altre settimane tipo)
  metti(ops[2], 2, 0, 'M', 'VERDE ROSSO', 1.5);
  metti(ops[3], 2, 1, 'M', 'VERDE ROSSO', 1.5); metti(ops[3], 3, 1, 'M', 'VERDE ROSSO', 1.5);
  metti(ops[4], 2, 2, 'M', 'VERDE ROSSO', 1.5); metti(ops[4], 3, 2, 'M', 'VERDE ROSSO', 1.5);
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });

  const pr = P.proposteGiorno(db, admin, d);
  assert.equal(pr.voci.length, 1);
  const v = pr.voci[0];
  assert.equal(v.tipo, 'VERDE ROSSO');
  assert.equal(v.candidato.operatore_id, ops[2], 'chi non ha spazio per le ore di verde non è il candidato');
  assert.deepEqual(v.verde.entro_tetto.assegnazioni, [{ operatore_id: ops[2], ore: 1.5 }], 'le ore di verde vanno alla stessa persona della rossa');
  assert.equal(v.verde.entro_tetto.scoperte, 0);
  assert.equal(v.verde.oltre_tetto, null);
  const senzaSpazio = v.classifica.find((c) => c.operatore_id === ops[1]);
  assert.ok(senzaSpazio.motivi.some((m) => /supererebbe il tetto/.test(m)), 'si spiega perché non è il candidato');

  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'accetta' });
  const righe = db.prepare('SELECT operatore_id o, tipo, ore FROM sostituzioni WHERE data = ? ORDER BY tipo').all(d).map((x) => ({ ...x }));
  assert.deepEqual(righe, [{ o: ops[2], tipo: 'ROSSO', ore: 0 }, { o: ops[2], tipo: 'VERDE', ore: 1.5 }], 'una persona sola fa la rossa e le ore');
});

test('linea rossa: se nessuno ha spazio sotto il tetto la rossa resta a una persona sola e le ore si propongono oltre il tetto', () => {
  const { db, admin, ops, d, g, metti } = ambiente(4);
  metti(ops[0], 1, g, 'M', 'VERDE ROSSO', 1.5);
  for (const o of ops.slice(1)) metti(o, 1, g, 'P', 'VERDE', 3);
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  const pr = P.proposteGiorno(db, admin, d);
  const v = pr.voci[0];
  assert.ok(v.candidato, 'la rossa ha comunque una persona');
  assert.deepEqual(v.verde.entro_tetto, { assegnazioni: [], scoperte: 1.5 });
  assert.deepEqual(v.verde.oltre_tetto.assegnazioni, [{ operatore_id: v.candidato.operatore_id, ore: 1.5, oltre_tetto: 1.5 }]);
  // scegliendo la versione oltre il tetto le ore vanno alla stessa persona della rossa
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'accetta', scelte: { 0: 'oltre_tetto' } });
  const persone = new Set(db.prepare('SELECT operatore_id FROM sostituzioni WHERE data = ?').all(d).map((x) => x.operatore_id));
  assert.equal(persone.size, 1);
});

test('verde: i pezzi per chi sostituisce sono da 1,5 ore o da 3, e il pezzo è una regola che si cambia nelle impostazioni', () => {
  const { db, admin, ops, d, g, metti } = ambiente(6);
  // l'operatore 1 faceva 3 ore di verde ed è assente: restano 5 presenti
  metti(ops[0], 1, g, 'M', 'VERDE', 3);
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  const pr = P.proposteGiorno(db, admin, d);
  assert.deepEqual(pr.voci[0].verde.entro_tetto.assegnazioni, [{ operatore_id: ops[1], ore: 1.5 }, { operatore_id: ops[2], ore: 1.5 }], 'un\'ora e mezza all\'operatore 2 e un\'ora e mezza al 3');
  assert.equal(pr.minimo_ore_verde, 1.5);

  // il minimo è un'impostazione: valori a mezz'ora, mai zero
  assert.equal(P.aggiornaImpostazioni(db, admin, { ore_minime_verde: 2 }).ore_minime_verde, 2);
  assert.match(errore(() => P.aggiornaImpostazioni(db, admin, { ore_minime_verde: 2.3 })).message, /mezz'ora|mezz'ore/);
  assert.equal(errore(() => P.aggiornaImpostazioni(db, admin, { ore_minime_verde: 0 })).codice, 'VALORE_NON_VALIDO');
  // con pezzo da 2 ore le 3 ore diventano un pezzo da 2, e l'ora che avanza la prende la stessa persona
  const con2 = P.proposteGiorno(db, admin, d).voci[0].verde.entro_tetto;
  assert.deepEqual(con2, { assegnazioni: [{ operatore_id: ops[1], ore: 3 }], scoperte: 0 });
  // con pezzo da mezz'ora si torna alla divisione fine (pezzi da 0,5 o da 1)
  P.aggiornaImpostazioni(db, admin, { ore_minime_verde: 0.5 });
  const fine = P.proposteGiorno(db, admin, d).voci[0].verde.entro_tetto.assegnazioni;
  assert.equal(fine.reduce((t, x) => t + x.ore, 0), 3);
  assert.ok(fine.every((x) => x.ore === 0.5 || x.ore === 1));
});

test('verde: un assente con 2 ore o con 1 ora: le ore che avanzano le prende una persona sola', () => {
  const { db, admin, ops, d, g, metti } = ambiente(5);
  metti(ops[0], 1, g, 'M', 'VERDE', 2);
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  const due = P.proposteGiorno(db, admin, d).voci[0].verde;
  assert.deepEqual(due.entro_tetto, { assegnazioni: [{ operatore_id: ops[1], ore: 2 }], scoperte: 0 }, '2 ore: tutte a una persona');
  assert.equal(due.oltre_tetto, null);
  // con 1 ora nessun pezzo: l'ora la prende una persona sola
  metti(ops[0], 1, g, 'M', 'VERDE', 1);
  const una = P.proposteGiorno(db, admin, d).voci[0].verde;
  assert.deepEqual(una.entro_tetto, { assegnazioni: [{ operatore_id: ops[1], ore: 1 }], scoperte: 0 });
  // la coordinatrice può comunque decidere a mano: ore a mezz'ora, anche diverse da 1,5 o 3
  const pr = P.proposteGiorno(db, admin, d);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, verde: [{ operatore_id: ops[1], ore: 1 }] }] });
  assert.equal(db.prepare('SELECT ore FROM sostituzioni').get().ore, 1);
});

test('griglia: con 5 linee rosse a settimana ce n\'è una ogni mattina, e l\'avviso dice quali mattine mancano', () => {
  const { db, admin, ops, metti } = ambiente(6);
  const sett1 = () => P.controlliGriglia(db, admin).settimane[0];
  const avvisiRossa = () => P.controlliGriglia(db, admin).avvisi.filter((a) => /manca la linea rossa/.test(a));
  // settimana vuota: niente avviso per ogni mattina, c'è già il contatore
  assert.deepEqual(avvisiRossa(), []);
  metti(ops[0], 1, 0, 'M', 'VERDE ROSSO', 1.5); metti(ops[1], 1, 2, 'M', 'VERDE ROSSO', 1.5); metti(ops[2], 1, 4, 'M', 'VERDE ROSSO', 1.5);
  assert.deepEqual(sett1().mattine_senza_rossa, [1, 3]);
  assert.deepEqual(avvisiRossa(), ['Settimana 1: manca la linea rossa di martedì e giovedì mattina']);
  metti(ops[3], 1, 1, 'M', 'VERDE ROSSO', 1.5); metti(ops[4], 1, 3, 'M', 'VERDE ROSSO', 1.5);
  assert.deepEqual(sett1().mattine_senza_rossa, []);
  assert.deepEqual(avvisiRossa(), []);
  // una rossa al pomeriggio non vale come quella della mattina
  P.impostaCella(db, admin, { settimana_tipo: 2, giorno: 0, fascia: 'P', operatore_id: ops[0], tipo: 'VERDE ROSSO', etichetta: 'VERDE ROSSO', ore: 1.5 });
  assert.match(avvisiRossa()[0], /^Settimana 2: manca la linea rossa di lunedì, martedì, mercoledì, giovedì e venerdì mattina$/);
  // con un obiettivo diverso da 5 (ufficio piccolo) non c'è l'obbligo di una rossa ogni mattina
  P.aggiornaImpostazioni(db, admin, { rosso_settimanali: 3 });
  assert.deepEqual(avvisiRossa(), []);
});

test('giretto: chi è stato coperto restituisce le ore quando manca chi l\'ha coperto', () => {
  const { db, admin, ops, d, g, metti } = ambiente(5);
  // il 2 ha 1,5 h di verde la mattina, il 3 ne ha 1,5 il pomeriggio
  metti(ops[1], 1, g, 'M', 'VERDE', 1.5);
  metti(ops[2], 1, g, 'P', 'VERDE', 1.5);
  // la mattina manca il 2 e lo copre il 3
  AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: d, tipo: 'M' });
  let pr = P.proposteGiorno(db, admin, d);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, verde: [{ operatore_id: ops[2], ore: 1.5 }] }] });
  // il pomeriggio manca il 3: tocca al 2 restituire, anche se ha più ore di verde degli altri
  AS.assenzaAdmin(db, admin, { operatore_id: ops[2], data: d, tipo: 'P' });
  pr = P.proposteGiorno(db, admin, d);
  const voce = pr.voci.find((v) => v.operatore_assente_id === ops[2]);
  assert.deepEqual(voce.verde.entro_tetto.assegnazioni, [{ operatore_id: ops[1], ore: 1.5, restituisce: 1.5 }]);
  // restituito una volta, il conto è pari: la volta dopo si torna a chi ha meno ore
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'accetta' });
  const pari = db.prepare("SELECT COUNT(*) n FROM sostituzioni WHERE operatore_id = ? AND data = ?").get(ops[1], d).n;
  assert.equal(pari, 1);
});
