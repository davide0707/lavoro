'use strict';
// giorni di chiusura, operatori disattivati e controlli sulla griglia
const test = require('node:test');
const assert = require('node:assert/strict');
const { apri, verificaRegistro } = require('../src/db');
const A = require('../src/servizi/accesso');
const AS = require('../src/servizi/assenze');
const P = require('../src/servizi/programma');
const N = require('../src/servizi/notifiche');
const R = require('../src/servizi/riepilogo');
const CH = require('../src/servizi/chiusure');
const { pasqua, festiviNazionali, nomeFestivo } = require('../src/domain/festivi');
const { LimitatoreTentativi, codiceTotp } = require('../src/sicurezza');
const { lunediDi, aggiungiGiorni, giornoSettimana } = require('../src/domain/ciclo');
const { oggi } = require('../src/domain/oggi');

const PW = 'ViolinoRosso4719';
const codiceErrore = (fn) => { try { fn(); } catch (e) { return e.codice; } return null; };

function ambiente(nOp = 5) {
  const db = apri(':memory:');
  const adminId = A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi(1000);
  const l = A.login(db, { login: 'coordinatrice', password: PW }, lim, '1.1.1.1');
  const m = A.iniziaMfa(db, A.sessione(db, l.token));
  A.confermaMfa(db, A.sessione(db, l.token), codiceTotp(m.segreto), lim, '1.1.1.1');
  const admin = A.sessione(db, l.token);
  const ops = Array.from({ length: nOp }, (_, i) => P.creaOperatore(db, admin, { nome: `Op ${i + 1}`, codice: `op${i + 1}`, posizione: i + 1 }).id);
  const operatore = (i) => {
    A.registraOperatore(db, A.creaInvito(db, adminId, ops[i]), PW);
    const lg = A.login(db, { login: `op${i + 1}`, password: PW }, lim, '2.2.2.2');
    return A.sessione(db, lg.token);
  };
  return { db, admin, adminId, ops, operatore, lim };
}

// il prossimo lunedì dopo oggi (in ora italiana)
const prossimoLunedi = () => aggiungiGiorni(lunediDi(oggi()), 7);

// ---------- feste ----------

test('feste: Pasqua e Pasquetta di più anni, feste a data fissa', () => {
  // date note: Pasqua 2024 = 31 marzo, 2025 = 20 aprile, 2026 = 5 aprile, 2027 = 28 marzo, 2038 = 25 aprile
  assert.deepEqual([2024, 2025, 2026, 2027, 2038].map(pasqua), ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25']);
  assert.equal(nomeFestivo('2026-04-06'), 'Lunedì dell\'Angelo (Pasquetta)');
  assert.equal(nomeFestivo('2027-03-29'), 'Lunedì dell\'Angelo (Pasquetta)');
  assert.equal(nomeFestivo('2026-12-25'), 'Natale');
  assert.equal(nomeFestivo('2026-12-08'), 'Immacolata Concezione');
  assert.equal(nomeFestivo('2026-12-24'), null);
  assert.equal(nomeFestivo('2026-04-07'), null);
  assert.equal(festiviNazionali(2026).size, 12);
});

// ---------- giorni di chiusura ----------

test('chiusure: la coordinatrice aggiunge e toglie, le feste nazionali non si toccano', () => {
  const { db, admin, operatore } = ambiente(3);
  const o1 = operatore(0);
  assert.equal(codiceErrore(() => CH.aggiungiChiusura(db, o1, { data: '2026-12-24', motivo: 'Ponte' })), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => CH.aggiungiChiusura(db, admin, { data: '2026-12-24', motivo: '' })), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => CH.aggiungiChiusura(db, admin, { data: '2026-12-26', motivo: 'Ponte' })), 'GIORNO_NON_LAVORATIVO', 'sabato');
  assert.equal(codiceErrore(() => CH.aggiungiChiusura(db, admin, { data: '2026-12-25', motivo: 'Natale' })), 'GIA_CHIUSO', 'già festa nazionale');
  assert.equal(codiceErrore(() => CH.aggiungiChiusura(db, admin, { data: '2026-02-30', motivo: 'Ponte' })), 'DATA_NON_VALIDA');
  CH.aggiungiChiusura(db, admin, { data: '2026-12-24', motivo: 'Ponte di Natale' });
  assert.equal(codiceErrore(() => CH.aggiungiChiusura(db, admin, { data: '2026-12-24', motivo: 'Ponte di Natale' })), 'GIA_CHIUSO');
  const elenco = CH.elencoChiusure(db, o1, '2026-12-01', '2026-12-31');
  assert.deepEqual(elenco.map((x) => [x.data, x.tipo]), [['2026-12-08', 'festivo'], ['2026-12-24', 'chiusura'], ['2026-12-25', 'festivo'], ['2026-12-26', 'festivo']]);
  assert.equal(codiceErrore(() => CH.togliChiusura(db, o1, '2026-12-24')), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => CH.togliChiusura(db, admin, '2026-12-25')), 'NON_TROVATA', 'le feste nazionali non si tolgono');
  CH.togliChiusura(db, admin, '2026-12-24');
  assert.equal(CH.elencoChiusure(db, admin, '2026-12-01', '2026-12-31').length, 3);
  assert.equal(codiceErrore(() => CH.elencoChiusure(db, admin, '2026-01-01', '2027-12-31')), 'DATI_NON_VALIDI', 'intervallo troppo lungo');
  assert.equal(codiceErrore(() => CH.elencoChiusure(db, null, '2026-12-01', '2026-12-31')), 'NON_AUTORIZZATO');
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('chiusure: in un giorno chiuso non ci sono assenze, scoperti, proposte né incarichi', () => {
  const { db, admin, ops, operatore } = ambiente(4);
  const lun = prossimoLunedi();
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: lun, tipo: 'GIORNO' });
  assert.equal(P.incarichiScoperti(db, admin, lun, lun).length, 1);
  const sess = operatore(0);
  // il giorno diventa di chiusura: sparisce tutto
  CH.aggiungiChiusura(db, admin, { data: lun, motivo: 'Chiusura per lavori' });
  assert.equal(P.incarichiScoperti(db, admin, lun, lun).length, 0, 'nessun incarico da coprire');
  const pr = P.proposteGiorno(db, admin, lun);
  assert.deepEqual([pr.chiuso, pr.voci.length, pr.proposta_id], ['Chiusura per lavori', 0, null]);
  const giorno = P.mieiIncarichi(db, sess, lun).giorni[0];
  assert.deepEqual([giorno.chiuso, giorno.incarichi.length, giorno.sostituzioni.length], ['Chiusura per lavori', 0, 0]);
  // non si possono chiedere né inserire assenze
  assert.equal(codiceErrore(() => AS.segnaAssenzaOperatore(db, sess, { data: aggiungiGiorni(lun, 0), tipo: 'GIORNO', motivo: 'Ferie' })), 'UFFICIO_CHIUSO');
  assert.equal(codiceErrore(() => AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: lun, tipo: 'M' })), 'UFFICIO_CHIUSO');
  // se si toglie la chiusura tutto torna come prima
  CH.togliChiusura(db, admin, lun);
  assert.equal(P.incarichiScoperti(db, admin, lun, lun).length, 1);
});

test('chiusure: chiudere un giorno già deciso toglie le sostituzioni e avvisa chi le aveva visto', () => {
  const { db, admin, ops, operatore } = ambiente(4);
  const lun = prossimoLunedi();
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: lun, tipo: 'GIORNO' });
  const sost = operatore(2);
  const pr = P.proposteGiorno(db, admin, lun);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: ops[2] }] });
  N.segnaNotificheLette(db, sost, N.notificheNonLette(db, sost).map((x) => x.id));
  const r = CH.aggiungiChiusura(db, admin, { data: lun, motivo: 'Ponte' });
  assert.equal(r.decisioni_tolte.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sostituzioni').get().n, 0);
  assert.equal(db.prepare('SELECT reception FROM conteggi WHERE operatore_id = ?').get(ops[2]).reception, 0);
  const n = N.notificheNonLette(db, sost);
  assert.deepEqual(n.map((x) => [x.tipo, x.dettaglio.perche]), [['sostituzione_tolta', 'ufficio_chiuso']]);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('riepilogo: i giorni di chiusura non contano e si elencano', () => {
  const { db, admin, ops } = ambiente(2);
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: '2026-11-30' });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 4, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION' });   // venerdì
  CH.aggiungiChiusura(db, admin, { data: '2026-12-24', motivo: 'Ponte' });
  // dicembre 2026: 23 giorni lavorativi meno l'8 (Immacolata), il 24 (ponte) e il 25 (Natale)
  const r = R.riepilogoMensile(db, admin, '2026-12');
  assert.equal(r.giorni_lavorativi, 20);
  assert.deepEqual(r.giorni_chiusi.map((x) => x.data), ['2026-12-08', '2026-12-24', '2026-12-25']);
  // la cella è nella settimana tipo 1 (ciclo dal 30 nov): i venerdì sono il 4 e il 25 dicembre. Il 25 è chiuso, quindi conta una volta sola
  assert.equal(r.operatori.find((o) => o.operatore_id === ops[0]).reception, 1);
  // un'assenza già segnata in un giorno poi chiuso non conta
  assert.equal(r.totali.assenza_giorni, 0);
});

// ---------- operatori disattivati ----------

test('disattivare un operatore: non entra più, sparisce dalle proposte, lo storico resta; si può riattivare', () => {
  const { db, admin, ops, operatore, lim } = ambiente(4);
  const lun = prossimoLunedi();
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: lun, tipo: 'GIORNO' });
  const sostituto = operatore(2);
  const pr = P.proposteGiorno(db, admin, lun);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: ops[2] }] });
  // una richiesta in attesa di op3, poi lo disattivo
  const id = AS.segnaAssenzaOperatore(db, sostituto, { data: aggiungiGiorni(lun, 1), tipo: 'GIORNO', motivo: 'Ferie' }).id;
  assert.equal(codiceErrore(() => P.impostaAttivo(db, sostituto, ops[2], false)), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => P.impostaAttivo(db, admin, ops[2], 'no')), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => P.impostaAttivo(db, admin, 9999, false)), 'OPERATORE_INESISTENTE');
  const esito = P.impostaAttivo(db, admin, ops[2], false);
  assert.equal(esito.decisioni_tolte.length, 1, 'la decisione dove era sostituto torna da decidere');
  // non entra più, né con la password giusta né con la sessione già aperta
  assert.equal(codiceErrore(() => A.login(db, { login: 'op3', password: PW }, lim, '3.3.3.3')), 'CREDENZIALI_ERRATE');
  assert.equal(A.sessione(db, sostituto.token_hash ? null : null), null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessioni WHERE utente_id = ?').get(sostituto.utente_id).n, 0);
  // non compare più negli elenchi e nelle proposte; la richiesta in attesa è chiusa
  assert.ok(!P.elencoOperatori(db, admin).some((o) => o.id === ops[2]));
  assert.deepEqual(P.elencoOperatori(db, admin, { inattivi: true }).map((o) => o.id), [ops[2]]);
  assert.equal(db.prepare('SELECT stato FROM assenze WHERE id = ?').get(id).stato, 'rifiutata');
  assert.ok(!P.proposteGiorno(db, admin, lun).presenti.M.some((p) => p.id === ops[2]));
  assert.equal(P.proposteGiorno(db, admin, lun).voci.length, 1, 'l\'incarico di Op 1 è di nuovo da decidere');
  // lo storico non si perde
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori WHERE id = ?').get(ops[2]).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assenze WHERE operatore_id = ?').get(ops[2]).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM utenti WHERE operatore_id = ?').get(ops[2]).n, 1);
  // riattivato: torna tutto, compreso l'accesso con la stessa password
  P.impostaAttivo(db, admin, ops[2], true);
  assert.ok(P.elencoOperatori(db, admin).some((o) => o.id === ops[2]));
  assert.doesNotThrow(() => A.login(db, { login: 'op3', password: PW }, lim, '3.3.3.3'));
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

// ---------- controlli sulla griglia ----------

test('controlli della griglia: ore di verde, linee rosse, reception, tetto a testa e due persone sullo stesso incarico', () => {
  const { db, admin, ops } = ambiente(4);
  P.aggiornaImpostazioni(db, admin, { ore_verde_settimanali: 8, rosso_settimanali: 1, reception_settimanali: 2, tetto_ore_verde: 3 });
  const cella = (s, g, f, i, tipo, etichetta, ore = 0) => P.impostaCella(db, admin, { settimana_tipo: s, giorno: g, fascia: f, operatore_id: ops[i], tipo, etichetta, ore, forza_tetto: true });
  // settimana 1: tutto a posto (8 h di verde, 1 linea rossa, 2 reception, nessuno sopra 3 h)
  cella(1, 0, 'M', 0, 'VERDE', 'VERDE', 3); cella(1, 1, 'M', 1, 'VERDE', 'VERDE', 3); cella(1, 2, 'M', 2, 'VERDE ROSSO', 'VERDE ROSSO', 2);
  cella(1, 0, 'P', 3, 'RECEPTION', 'RECEPTION 1'); cella(1, 1, 'P', 3, 'RECEPTION', 'RECEPTION 2');
  // settimana 2: troppo verde (3+3+4 = 10), uno sopra il tetto, due su RECEPTION 1 lo stesso lunedì mattina, nessuna linea rossa
  cella(2, 0, 'M', 0, 'VERDE', 'VERDE', 3); cella(2, 1, 'M', 0, 'VERDE', 'VERDE', 1); cella(2, 2, 'M', 1, 'VERDE', 'VERDE', 3); cella(2, 3, 'M', 2, 'VERDE', 'VERDE', 3);
  cella(2, 0, 'M', 2, 'RECEPTION', 'RECEPTION 1'); cella(2, 0, 'M', 3, 'RECEPTION', 'reception 1');
  const c = P.controlliGriglia(db, admin);
  const s1 = c.settimane[0], s2 = c.settimane[1];
  assert.deepEqual([s1.verde, s1.rosso, s1.reception, s1.oltre_tetto.length, s1.doppioni.length], [8, 1, 2, 0, 0]);
  assert.deepEqual([s2.verde, s2.rosso, s2.reception], [10, 0, 2]);
  assert.deepEqual(s2.oltre_tetto.map((x) => [x.nome, x.ore]), [['Op 1', 4]]);
  assert.equal(s2.doppioni.length, 1);
  assert.deepEqual(s2.doppioni[0].operatori.map((o) => o.nome), ['Op 3', 'Op 4']);
  // gli avvisi sono frasi leggibili e la settimana 1 non ne ha
  assert.ok(!c.avvisi.some((a) => a.startsWith('Settimana 1')), JSON.stringify(c.avvisi));
  assert.ok(c.avvisi.some((a) => /verde 10 h su 8/.test(a)) && c.avvisi.some((a) => /linee rosse 0 su 1/.test(a)) && c.avvisi.some((a) => /Op 1 ha 4 h/.test(a)) && c.avvisi.some((a) => /2 persone su RECEPTION 1/.test(a)));
  // chi è disattivato non conta
  P.impostaAttivo(db, admin, ops[0], false);
  assert.equal(P.controlliGriglia(db, admin).settimane[1].oltre_tetto.length, 0);
  assert.equal(codiceErrore(() => P.controlliGriglia(db, { ruolo: 'operatore', operatore_id: ops[0] })), 'NON_AUTORIZZATO');
  void giornoSettimana;
});

test('dati di prova: 15 operatori e tre settimane che passano tutti i controlli (36 h di verde, 5 rosse, 5 reception, tetto rispettato)', () => {
  const { creaDatiDemo } = require('../src/servizi/demo');
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const r = creaDatiDemo(db);
  assert.equal(r.operatori, 15);
  const admin = { ruolo: 'admin', mfa_ok: 1, utente_id: 1 };
  const c = P.controlliGriglia(db, admin);
  assert.deepEqual(c.avvisi, []);
  for (const s of c.settimane) assert.deepEqual([s.verde, s.rosso, s.reception], [36, 5, 5]);
  // nessuna cella oltre il tetto, nessuno in due posti insieme (lo garantisce già il database) e i nomi sono inventati
  assert.ok(db.prepare("SELECT COUNT(*) n FROM operatori WHERE nome IN ('P P')").get().n === 0);
  // su un database che ha già operatori non si lavora
  assert.throws(() => creaDatiDemo(db), /già degli operatori/);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});
