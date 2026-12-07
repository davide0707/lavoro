'use strict';
// i giorni di prova saltano sabato, domenica e le feste (l'8 dicembre l'ufficio è chiuso)
const { nomeFestivo } = require('../src/domain/festivi');
const test = require('node:test');
const assert = require('node:assert/strict');
const { apri, verificaRegistro } = require('../src/db');
const A = require('../src/servizi/accesso');
const AS = require('../src/servizi/assenze');
const P = require('../src/servizi/programma');
const X = require('../src/servizi/excel');
const { LimitatoreTentativi, codiceTotp } = require('../src/sicurezza');

const { aggiungiGiorni } = require('../src/domain/ciclo');
const PW = 'ViolinoRosso4719';
const domani = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(d.getUTCDay()) || nomeFestivo(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

function ambiente(nOperatori = 6) {
  const db = apri(':memory:');
  const adminId = A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi();
  const l = A.login(db, { login: 'coordinatrice', password: PW }, lim, '1.1.1.1');
  const mfa = A.iniziaMfa(db, A.sessione(db, l.token));
  A.confermaMfa(db, A.sessione(db, l.token), codiceTotp(mfa.segreto), lim, '1.1.1.1');
  const admin = A.sessione(db, l.token);
  const ops = [];
  for (let i = 1; i <= nOperatori; i++) ops.push(P.creaOperatore(db, admin, { nome: `Operatore ${i}`, codice: `op${i}`, posizione: i }).id);
  const operatore = (i) => {
    const codice = A.creaInvito(db, adminId, ops[i]);
    A.registraOperatore(db, codice, PW);
    const lg = A.login(db, { login: `op${i + 1}`, password: PW }, lim, '2.2.2.2');
    return A.sessione(db, lg.token);
  };
  return { db, admin, adminId, ops, operatore, lim };
}
const codiceErrore = (fn) => { try { fn(); } catch (e) { return e.codice; } return null; };

test('admin senza verifica a due passaggi non può operare', () => {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi();
  const l = A.login(db, { login: 'coordinatrice', password: PW }, lim, 'x');
  assert.equal(l.mfa, 'da_configurare');
  const s = A.sessione(db, l.token);
  assert.equal(codiceErrore(() => P.elencoOperatori(db, s)), 'NON_AUTORIZZATO');
});

test('password debole rifiutata, login errato generico, blocco dopo 5 tentativi', () => {
  const db = apri(':memory:');
  assert.equal(codiceErrore(() => A.creaAdmin(db, 'admin1', 'corta')), 'PASSWORD_DEBOLE');
  A.creaAdmin(db, 'admin1', PW);
  const lim = new LimitatoreTentativi(100);
  assert.equal(codiceErrore(() => A.login(db, { login: 'nessuno', password: PW }, lim, 'ip')), 'CREDENZIALI_ERRATE');
  for (let i = 0; i < 5; i++) assert.equal(codiceErrore(() => A.login(db, { login: 'admin1', password: 'sbagliata' }, lim, 'ip')), 'CREDENZIALI_ERRATE');
  assert.equal(codiceErrore(() => A.login(db, { login: 'admin1', password: PW }, lim, 'ip')), 'ACCOUNT_BLOCCATO');
});

test('invito monouso: secondo uso rifiutato, codice errato rifiutato', () => {
  const { db, adminId, ops } = ambiente(2);
  const codice = A.creaInvito(db, adminId, ops[0]);
  assert.equal(codiceErrore(() => A.registraOperatore(db, 'AAAA-BBBB-CCCC-DDDD', PW)), 'INVITO_NON_VALIDO');
  A.registraOperatore(db, codice, PW);
  assert.equal(codiceErrore(() => A.registraOperatore(db, codice, PW)), 'INVITO_NON_VALIDO');
  assert.equal(codiceErrore(() => A.creaInvito(db, adminId, ops[0])), 'GIA_REGISTRATO');
  // il codice non è salvato in chiaro
  const righe = JSON.stringify(db.prepare('SELECT * FROM inviti').all());
  assert.ok(!righe.includes(codice.replace(/-/g, '')));
});

test('assenze: ogni richiesta va approvata dalla coordinatrice; oltre il massimale serve una motivazione', () => {
  const { db, admin, operatore } = ambiente(5);
  P.aggiornaImpostazioni(db, admin, { massimale_assenti: 2 });
  const [o1, o2, o3] = [operatore(0), operatore(1), operatore(2)];
  const d = domani();
  // senza motivo la richiesta non parte
  assert.equal(codiceErrore(() => AS.segnaAssenzaOperatore(db, o1, { data: d, tipo: 'GIORNO' })), 'MOTIVO_OBBLIGATORIO');
  const r1 = AS.segnaAssenzaOperatore(db, o1, { data: d, tipo: 'GIORNO', motivo: 'Ferie' });
  AS.segnaAssenzaOperatore(db, o2, { data: d, tipo: 'M', motivo: 'Permesso' });
  assert.equal(r1.esito, 'in_attesa');
  // finché non è approvata la richiesta NON conta come assenza
  assert.deepEqual(AS.elencoAssenze(db, admin, { da: d, a: d }).map((x) => x.stato), ['in_attesa_admin', 'in_attesa_admin']);
  let pend = AS.richiestePendenti(db, admin);
  assert.equal(pend.length, 2);
  assert.equal(pend[0].motivo, 'Ferie');
  assert.deepEqual(pend[0].fasce.map((f) => f.fascia), ['M', 'P']);
  // l'operatore non può in nessun modo approvare o vedere le richieste
  assert.equal(codiceErrore(() => AS.decidiRichiesta(db, o3, pend[0].id, true, 'lo autorizzo io')), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => AS.richiestePendenti(db, o3)), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => AS.assenzaAdmin(db, o3, { operatore_id: 3, data: d, tipo: 'M', autorizza_oltre_massimale: true, motivazione: 'prova prova' })), 'NON_AUTORIZZATO');
  // sotto il massimale approvo senza motivazione
  for (const r of pend) AS.decidiRichiesta(db, admin, r.id, true, '');
  // il terzo assente nella stessa fascia supera il massimale: la richiesta lo segnala e per approvare serve una motivazione
  AS.segnaAssenzaOperatore(db, o3, { data: d, tipo: 'M', motivo: 'Assenza' });
  pend = AS.richiestePendenti(db, admin);
  assert.equal(pend.length, 1);
  assert.deepEqual([pend[0].fasce[0].oltre, pend[0].fasce[0].assenti], [true, ['Operatore 1', 'Operatore 2']]);
  assert.equal(codiceErrore(() => AS.decidiRichiesta(db, admin, pend[0].id, true, '')), 'MOTIVAZIONE_OBBLIGATORIA');
  AS.decidiRichiesta(db, admin, pend[0].id, true, 'visita medica documentata');
  const elenco = AS.elencoAssenze(db, admin, { da: d, a: d });
  assert.equal(elenco.filter((x) => x.stato === 'approvata').length, 3);
  assert.deepEqual(elenco.filter((x) => x.oltre_massimale === 1).map((x) => x.operatore_id), [o3.operatore_id]);
});

test('richieste di più giorni: si decidono insieme; il "no" porta una nota; la coordinatrice può annullare un\'assenza', () => {
  const { db, admin, operatore } = ambiente(3);
  const [o1, o2] = [operatore(0), operatore(1)];
  const d1 = domani();
  const d2 = (() => { const x = new Date(`${d1}T00:00:00Z`); do x.setUTCDate(x.getUTCDate() + 1); while ([0, 6].includes(x.getUTCDay())); return x.toISOString().slice(0, 10); })();
  const a = AS.segnaAssenzaOperatore(db, o1, { data: d1, tipo: 'GIORNO', motivo: 'Ferie' });
  AS.segnaAssenzaOperatore(db, o1, { data: d2, tipo: 'GIORNO', motivo: 'Ferie', gruppo: a.id });
  // un gruppo che non è suo viene ignorato: la richiesta di o2 resta da sola
  AS.segnaAssenzaOperatore(db, o2, { data: d1, tipo: 'P', motivo: 'Permesso', gruppo: a.id });
  const pend = AS.richiestePendenti(db, admin);
  assert.equal(pend.length, 3);
  assert.equal(pend.filter((r) => r.gruppo === a.id).length, 2);
  // approvando il gruppo si approvano tutti i giorni (non la richiesta di un altro)
  const esito = AS.decidiRichiesta(db, admin, a.id, true, '', true);
  assert.equal(esito.giorni, 2);
  assert.equal(AS.richiestePendenti(db, admin).length, 1);
  assert.deepEqual(AS.elencoAssenze(db, admin, { da: d1, a: d2 }).filter((x) => x.operatore_id === o1.operatore_id).map((x) => x.stato), ['approvata', 'approvata']);
  // rifiuto con una nota: l'operatore la legge
  const richiestaO2 = AS.richiestePendenti(db, admin)[0];
  AS.decidiRichiesta(db, admin, richiestaO2.id, false, 'serve la copertura del pomeriggio');
  const vista = AS.elencoAssenze(db, o2, { da: d1, a: d1 });
  assert.deepEqual(vista.map((x) => [x.stato, x.motivazione]), [['rifiutata', 'serve la copertura del pomeriggio']]);
  // una richiesta già decisa non si decide di nuovo: l'errore dice chi l'ha decisa (prima era «non trovata»)
  assert.equal(codiceErrore(() => AS.decidiRichiesta(db, admin, richiestaO2.id, true, '')), 'GIA_DECISA');
  // la coordinatrice annulla un'assenza già approvata; l'operatore non può annullare quelle degli altri
  const idO1 = AS.elencoAssenze(db, admin, { da: d1, a: d1 }).find((x) => x.operatore_id === o1.operatore_id).id;
  assert.equal(codiceErrore(() => AS.annullaAssenza(db, o2, idO1)), 'NON_TROVATA');
  AS.annullaAssenza(db, admin, idO1);
  assert.equal(AS.elencoAssenze(db, admin, { da: d1, a: d1 }).length, 0);
  // con due coordinatori il testo non dice più «la coordinatrice»: chi è stato lo dice l'avviso
  assert.deepEqual(AS.elencoAssenze(db, o1, { da: d1, a: d1 }).map((x) => [x.stato, x.motivazione]), [['rifiutata', 'annullata dal coordinamento']]);
  assert.equal(codiceErrore(() => AS.annullaAssenza(db, admin, idO1)), 'NON_TROVATA');
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('impostazioni: errori spiegati a parole, linee rosse e reception modificabili, tutto o niente', () => {
  const { db, admin } = ambiente(1);
  const errore = (fn) => { try { fn(); } catch (e) { return e; } return null; };
  let e = errore(() => P.aggiornaImpostazioni(db, admin, { massimale_assenti: 2.5 }));
  assert.equal(e.codice, 'VALORE_NON_VALIDO'); assert.match(e.message, /numero intero/);
  assert.match(errore(() => P.aggiornaImpostazioni(db, admin, { tetto_ore_verde: 2.3 })).message, /mezz'ore/);
  assert.match(errore(() => P.aggiornaImpostazioni(db, admin, { ancora_ciclo: '2026-11-25' })).message, /lunedì/);
  assert.equal(codiceErrore(() => P.aggiornaImpostazioni(db, admin, {})), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => P.aggiornaImpostazioni(db, admin, { altro: 1 })), 'IMPOSTAZIONE_SCONOSCIUTA');
  assert.equal(codiceErrore(() => P.aggiornaImpostazioni(db, admin, { toString: 1 })), 'IMPOSTAZIONE_SCONOSCIUTA');
  const r = P.aggiornaImpostazioni(db, admin, { rosso_settimanali: 6, reception_settimanali: 4, ore_verde_settimanali: 37.5 });
  assert.deepEqual([r.rosso_settimanali, r.reception_settimanali, r.ore_verde_settimanali], [6, 4, 37.5]);
  // se un valore è sbagliato non salvo niente
  assert.equal(codiceErrore(() => P.aggiornaImpostazioni(db, admin, { massimale_assenti: 4, rosso_settimanali: -1 })), 'VALORE_NON_VALIDO');
  assert.equal(P.aggiornaImpostazioni(db, admin, { tetto_ore_verde: 3 }).massimale_assenti, 3);
});

test('i miei incarichi: l\'operatore vede il "no" della coordinatrice, non le richieste ritirate o annullate da lui', () => {
  const { db, admin, operatore } = ambiente(3);
  P.aggiornaImpostazioni(db, admin, { massimale_assenti: 1 });
  const [o1, o2, o3] = [operatore(0), operatore(1), operatore(2)];
  const d = domani();
  const richiedi = (s, tipo) => AS.segnaAssenzaOperatore(db, s, { data: d, tipo, motivo: 'Permesso' });
  const primaPendente = () => AS.richiestePendenti(db, admin)[0].id;
  richiedi(o1, 'GIORNO');
  AS.decidiRichiesta(db, admin, primaPendente(), true, '');
  // o2 chiede la mattina, oltre il massimale: la coordinatrice dice no
  richiedi(o2, 'M');
  AS.decidiRichiesta(db, admin, primaPendente(), false, 'troppi assenti');
  // o2 chiede anche il pomeriggio e poi ritira lui la richiesta
  richiedi(o2, 'P');
  AS.annullaAssenza(db, o2, primaPendente());
  // o3: richiesta autorizzata (serve la motivazione perché il massimale è superato) e poi annullata da lui
  richiedi(o3, 'P');
  AS.decidiRichiesta(db, admin, primaPendente(), true, 'visita medica');
  AS.annullaAssenza(db, o3, AS.elencoAssenze(db, o3, { da: d, a: d })[0].id);

  const mie = P.mieiIncarichi(db, o2, d);
  assert.equal(mie.nome, 'Operatore 2');
  assert.deepEqual(mie.giorni.find((g) => g.data === d).assenze.map((a) => [a.tipo, a.stato, a.motivazione]), [['M', 'rifiutata', 'troppi assenti']]);
  assert.deepEqual(AS.elencoAssenze(db, o2, { da: d, a: d }).map((a) => [a.tipo, a.stato]), [['M', 'rifiutata']]);
  assert.equal(AS.elencoAssenze(db, o3, { da: d, a: d }).length, 0);
  assert.equal(P.mieiIncarichi(db, o3, d).giorni.find((g) => g.data === d).assenze.length, 0);
  // la coordinatrice vede ancora solo le assenze valide (quella di o1)
  assert.deepEqual(AS.elencoAssenze(db, admin, { da: d, a: d }).map((a) => a.operatore_id), [o1.operatore_id]);
});

test('massimale: inserimento diretto dell\'admin oltre il tetto richiede autorizzazione esplicita e motivazione', () => {
  const { db, admin, ops } = ambiente(4);
  P.aggiornaImpostazioni(db, admin, { massimale_assenti: 1 });
  const d = domani();
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'GIORNO' });
  assert.equal(codiceErrore(() => AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: d, tipo: 'P' })), 'MASSIMALE_RAGGIUNTO');
  assert.equal(codiceErrore(() => AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: d, tipo: 'P', autorizza_oltre_massimale: true })), 'MOTIVAZIONE_OBBLIGATORIA');
  const r = AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: d, tipo: 'P', autorizza_oltre_massimale: true, motivazione: 'emergenza familiare' });
  assert.equal(r.oltre_massimale, true);
});

test('l\'operatore vede solo le proprie assenze e non può segnare nel passato o nel weekend', () => {
  const { db, admin, operatore } = ambiente(3);
  const [o1, o2] = [operatore(0), operatore(1)];
  const d = domani();
  const chiedi = (s, tipo, data = d) => AS.segnaAssenzaOperatore(db, s, { data, tipo, motivo: 'Ferie' });
  chiedi(o1, 'GIORNO');
  chiedi(o2, 'M');
  const mie = AS.elencoAssenze(db, o1, { da: d, a: d });
  assert.equal(mie.length, 1);
  assert.equal(mie[0].operatore_id, o1.operatore_id);
  assert.equal(codiceErrore(() => chiedi(o1, 'GIORNO', '2020-01-06')), 'DATA_PASSATA');
  assert.equal(codiceErrore(() => chiedi(o1, 'GIORNO', '2099-01-03')), 'GIORNO_NON_LAVORATIVO');
  // doppioni: la stessa assenza, oppure mezza giornata dentro un giorno intero (o dentro una mezza già chiesta)
  assert.equal(codiceErrore(() => chiedi(o1, 'GIORNO')), 'DUPLICATA');
  assert.equal(codiceErrore(() => chiedi(o1, 'M')), 'DUPLICATA');
  assert.equal(codiceErrore(() => chiedi(o2, 'GIORNO')), 'GIA_ASSENTE');
  assert.equal(codiceErrore(() => AS.assenzaAdmin(db, admin, { operatore_id: o1.operatore_id, data: d, tipo: 'P' })), 'DUPLICATA');
  assert.equal(codiceErrore(() => AS.assenzaAdmin(db, admin, { operatore_id: o2.operatore_id, data: d, tipo: 'GIORNO' })), 'GIA_ASSENTE');
  chiedi(o2, 'P'); // l'altra metà della giornata si può chiedere
  assert.equal(codiceErrore(() => P.griglia(db, o1, 1)), 'NON_AUTORIZZATO');
});

test('griglia: tetto verde rispettato salvo forzatura; registro a catena di hash', () => {
  const { db, admin, ops } = ambiente(3);
  const c = (o) => ({ settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'VERDE', ore: 2, ...o });
  P.impostaCella(db, admin, c({}));
  assert.equal(codiceErrore(() => P.impostaCella(db, admin, c({ giorno: 1, ore: 2 }))), 'TETTO_SUPERATO');
  P.impostaCella(db, admin, c({ giorno: 1, ore: 1 }));
  P.impostaCella(db, admin, c({ giorno: 2, ore: 2, forza_tetto: true }));
  assert.equal(P.griglia(db, admin, 1).length, 3);
  assert.deepEqual(verificaRegistro(db), { ok: true });
  assert.throws(() => db.exec("UPDATE registro SET azione='x' WHERE id=1"));
  assert.throws(() => db.exec('DELETE FROM registro WHERE id=1'));
});

test('proposta riassegnazione: verde diviso in pezzi da almeno un\'ora e mezza, accettata dall\'admin e contata nella rotazione', () => {
  const { db, admin, ops } = ambiente(4);
  // metto l'ancora a lunedì prossimo, così il lunedì prossimo è la settimana tipo 1
  const d = domani();
  const lun = require('../src/domain/ciclo').lunediDi(d);
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun });
  const g = require('../src/domain/ciclo').giornoSettimana(d);
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: g, fascia: 'M', operatore_id: ops[0], tipo: 'VERDE', ore: 3 });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  const pr = P.proposteGiorno(db, admin, d);
  assert.equal(pr.voci.length, 1);
  // 3 ore: un'ora e mezza a due persone, non un'ora a tre
  assert.deepEqual(pr.voci[0].verde.entro_tetto.assegnazioni.map((a) => a.ore), [1.5, 1.5]);
  assert.equal(pr.voci[0].verde.entro_tetto.scoperte, 0);
  assert.equal(pr.minimo_ore_verde, 1.5);
  // finché la coordinatrice non conferma non cambia niente
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sostituzioni').get().n, 0);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'accetta' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sostituzioni').get().n, 2);
  assert.equal(db.prepare('SELECT SUM(extra_ore) s FROM conteggi').get().s, 3);
  assert.equal(codiceErrore(() => P.decidiProposta(db, admin, pr.proposta_id, { azione: 'accetta' })), 'NON_TROVATA');
});

test('proposta: decisione voce per voce, rifiuta un operatore assente', () => {
  const { db, admin, ops } = ambiente(3);
  const d = domani();
  const lun = require('../src/domain/ciclo').lunediDi(d);
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun });
  const g = require('../src/domain/ciclo').giornoSettimana(d);
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: g, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: d, tipo: 'M' });
  const pr = P.proposteGiorno(db, admin, d);
  assert.equal(pr.voci[0].candidato.operatore_id, ops[2]);
  assert.equal(codiceErrore(() => P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: ops[1] }] })), 'OPERATORE_ASSENTE');
  // non ha scelto niente: errore chiaro e nessuna modifica
  assert.equal(codiceErrore(() => P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0 }] })), 'NIENTE_DA_APPLICARE');
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: ops[2] }] });
  assert.equal(db.prepare('SELECT reception FROM conteggi WHERE operatore_id=?').get(ops[2]).reception, 1);
});

test('decisioni: le voci decise non tornano nelle proposte né negli avvisi; annullare le rimette', () => {
  const { db, admin, ops } = ambiente(6);
  const d = domani();
  const { lunediDi, giornoSettimana } = require('../src/domain/ciclo');
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lunediDi(d) });
  const g = giornoSettimana(d);
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: g, fascia: 'M', operatore_id: ops[0], tipo: 'SPORTELLO', etichetta: 'Nimis' });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: g, fascia: 'P', operatore_id: ops[0], tipo: 'VERDE', ore: 2 });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: g, fascia: 'M', operatore_id: ops[1], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'GIORNO' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: d, tipo: 'M' });
  const pr = P.proposteGiorno(db, admin, d);
  assert.deepEqual(pr.voci.map((v) => `${v.fascia} ${v.tipo}`), ['M SPORTELLO', 'M RECEPTION', 'P VERDE']);
  assert.equal(P.incarichiScoperti(db, admin, d, d).length, 3);
  // sportello: solo consigli, nessuna scelta automatica
  assert.ok(pr.voci[0].solo_consiglio && pr.voci[0].consigli.length > 0);
  // "accetta": verde e reception vengono applicati, lo sportello resta da decidere
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'accetta' });
  const pr2 = P.proposteGiorno(db, admin, d);
  assert.deepEqual(pr2.voci.map((v) => v.tipo), ['SPORTELLO']);
  assert.equal(pr2.decise.length, 2);
  assert.equal(P.incarichiScoperti(db, admin, d, d).length, 1);
  // chi ha già la reception non viene consigliato per lo sportello nella stessa fascia
  const recDa = pr2.decise.find((c) => c.tipo === 'RECEPTION').sostituti[0].operatore_id;
  assert.ok(!pr2.voci[0].consigli.some((c) => c.operatore_id === recDa));
  // lo sportello lo assegno a mano e la sostituzione porta il nome dello sportello
  const scelto = pr2.voci[0].consigli[0].operatore_id;
  P.decidiProposta(db, admin, pr2.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: scelto }] });
  assert.equal(P.incarichiScoperti(db, admin, d, d).length, 0);
  assert.equal(db.prepare("SELECT etichetta FROM sostituzioni WHERE tipo = 'SPORTELLO'").get().etichetta, 'Nimis');
  const pr3 = P.proposteGiorno(db, admin, d);
  assert.equal(pr3.voci.length, 0);
  assert.equal(pr3.proposta_id, null);
  assert.equal(pr3.decise.length, 3);
  // annullare una decisione rimette l'incarico da decidere e toglie il conteggio
  P.annullaDecisione(db, admin, pr3.decise.find((c) => c.tipo === 'RECEPTION').id);
  assert.equal(db.prepare('SELECT reception FROM conteggi WHERE operatore_id = ?').get(recDa).reception, 0);
  assert.deepEqual(P.incarichiScoperti(db, admin, d, d).map((v) => v.tipo), ['RECEPTION']);
  // lasciare scoperto apposta toglie l'avviso senza creare sostituzioni
  const pr4 = P.proposteGiorno(db, admin, d);
  P.decidiProposta(db, admin, pr4.proposta_id, { azione: 'conferma', voci: [{ indice: 0, scoperto: true }] });
  assert.equal(P.incarichiScoperti(db, admin, d, d).length, 0);
  assert.equal(db.prepare("SELECT esito FROM coperture WHERE tipo = 'RECEPTION'").get().esito, 'scoperto');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sostituzioni WHERE tipo = 'RECEPTION'").get().n, 0);
  // tutto deciso: non c'è più niente da proporre
  const pr5 = P.proposteGiorno(db, admin, d);
  assert.equal(pr5.voci.length, 0);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('decisioni: verde diviso a mano, controllo delle ore', () => {
  const { db, admin, ops } = ambiente(4);
  const d = domani();
  const { lunediDi, giornoSettimana } = require('../src/domain/ciclo');
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lunediDi(d) });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: giornoSettimana(d), fascia: 'M', operatore_id: ops[0], tipo: 'VERDE', ore: 3 });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  const pr = P.proposteGiorno(db, admin, d);
  assert.equal(codiceErrore(() => P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, verde: [{ operatore_id: ops[1], ore: 2 }, { operatore_id: ops[2], ore: 2 }] }] })), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, verde: [{ operatore_id: ops[1], ore: 1.2 }] }] })), 'DATI_NON_VALIDI');
  // anche nella griglia un'ora non valida dà un errore chiaro, non uno interno
  assert.equal(codiceErrore(() => P.impostaCella(db, admin, { settimana_tipo: 2, giorno: 0, fascia: 'M', operatore_id: ops[1], tipo: 'VERDE', ore: 1.2 })), 'DATI_NON_VALIDI');
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, verde: [{ operatore_id: ops[1], ore: 2 }, { operatore_id: ops[3], ore: 1 }] }] });
  assert.deepEqual(db.prepare("SELECT operatore_id, ore FROM sostituzioni ORDER BY operatore_id").all().map((r) => [r.operatore_id, r.ore]), [[ops[1], 2], [ops[3], 1]]);
  assert.equal(db.prepare('SELECT extra_ore FROM conteggi WHERE operatore_id = ?').get(ops[3]).extra_ore, 1);
});

test('decisioni: se l\'assente annulla l\'assenza, le sue sostituzioni spariscono', () => {
  const { db, admin, ops, operatore } = ambiente(4);
  const d = domani();
  const { lunediDi, giornoSettimana } = require('../src/domain/ciclo');
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lunediDi(d) });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: giornoSettimana(d), fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION' });
  const sess = operatore(0);
  const { id } = AS.segnaAssenzaOperatore(db, sess, { data: d, tipo: 'M', motivo: 'Permesso' });
  assert.equal(P.proposteGiorno(db, admin, d).voci.length, 0, 'una richiesta non approvata non lascia incarichi da coprire');
  AS.decidiRichiesta(db, admin, id, true, '');
  const pr = P.proposteGiorno(db, admin, d);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'accetta' });
  const chi = db.prepare('SELECT operatore_id FROM sostituzioni').get().operatore_id;
  assert.equal(db.prepare('SELECT reception FROM conteggi WHERE operatore_id = ?').get(chi).reception, 1);
  const esito = AS.annullaAssenzaOperatore(db, sess, id);
  assert.equal(esito.sostituzioni_tolte.length, 1);
  // la coordinatrice viene avvertita e vede chi doveva sostituire, così lo può avvisare
  const [avviso] = AS.avvisiNonLetti(db, admin);
  assert.equal(avviso.nome, 'Operatore 1');
  assert.deepEqual([avviso.dettaglio.stato_prima, avviso.dettaglio.motivo], ['approvata', 'Permesso']);
  assert.deepEqual(avviso.dettaglio.sostituzioni_tolte.map((x) => [x.fascia, x.tipo, x.sostituti.map((s) => s.operatore_id)]), [['M', 'RECEPTION', [chi]]]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sostituzioni').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coperture').get().n, 0);
  assert.equal(db.prepare('SELECT reception FROM conteggi WHERE operatore_id = ?').get(chi).reception, 0);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('avvisi: la coordinatrice sa quando un operatore annulla un\'assenza o ritira una richiesta', () => {
  const { db, admin, operatore } = ambiente(3);
  const [o1, o2] = [operatore(0), operatore(1)];
  const d = domani();
  const chiedi = (s, tipo) => AS.segnaAssenzaOperatore(db, s, { data: d, tipo, motivo: 'Ferie' });
  const a = chiedi(o1, 'GIORNO'); // richiesta in attesa, poi ritirata
  AS.annullaAssenza(db, o1, a.id);
  const b = chiedi(o2, 'M'); // approvata, poi annullata
  AS.decidiRichiesta(db, admin, b.id, true, '');
  AS.annullaAssenza(db, o2, b.id);
  const avvisi = AS.avvisiNonLetti(db, admin);
  assert.deepEqual(avvisi.map((v) => [v.nome, v.dettaglio.stato_prima, v.dettaglio.tipo, v.dettaglio.motivo]),
    [['Operatore 1', 'in_attesa_admin', 'GIORNO', 'Ferie'], ['Operatore 2', 'approvata', 'M', 'Ferie']]);
  // gli operatori non li vedono; la coordinatrice li segna come visti, una volta sola
  assert.equal(codiceErrore(() => AS.avvisiNonLetti(db, o1)), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => AS.segnaAvvisiLetti(db, o1, [avvisi[0].id])), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => AS.segnaAvvisiLetti(db, admin, [])), 'DATI_NON_VALIDI');
  assert.equal(AS.segnaAvvisiLetti(db, admin, [avvisi[0].id]).letti, 1);
  assert.equal(AS.segnaAvvisiLetti(db, admin, [avvisi[0].id]).letti, 0);
  assert.equal(AS.avvisiNonLetti(db, admin).length, 1);
  // se annulla la coordinatrice non serve avvertirla
  AS.annullaAssenza(db, admin, chiedi(o1, 'P').id);
  assert.equal(AS.avvisiNonLetti(db, admin).length, 1);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('operatori: si vede l\'invito in sospeso e si può togliere dalla rotazione', () => {
  const { db, admin, adminId, ops } = ambiente(2);
  assert.equal(P.elencoOperatori(db, admin).find((o) => o.id === ops[0]).invito_scade, null);
  A.creaInvito(db, adminId, ops[0]);
  assert.ok(P.elencoOperatori(db, admin).find((o) => o.id === ops[0]).invito_scade > Date.now());
  assert.equal(P.elencoOperatori(db, admin).find((o) => o.id === ops[1]).invito_scade, null);
  P.aggiornaOperatore(db, admin, ops[0], { nome: 'Operatore 1', posizione: 1, in_rotazione: false });
  assert.equal(P.elencoOperatori(db, admin).find((o) => o.id === ops[0]).in_rotazione, 0);
  assert.equal(codiceErrore(() => P.aggiornaOperatore(db, admin, ops[0], { nome: 'Operatore 1', posizione: 1, in_rotazione: 'no' })), 'DATI_NON_VALIDI');
  // senza il campo la rotazione resta com'è
  P.aggiornaOperatore(db, admin, ops[0], { nome: 'Operatore Uno', posizione: 1 });
  assert.equal(P.elencoOperatori(db, admin).find((o) => o.id === ops[0]).in_rotazione, 0);
});

test('database di una versione precedente: le colonne nuove vengono aggiunte all\'apertura', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turni-'));
  const file = path.join(dir, 'vecchio.sqlite');
  const vecchio = new DatabaseSync(file);
  vecchio.exec('CREATE TABLE sostituzioni (id INTEGER PRIMARY KEY, data TEXT NOT NULL, fascia TEXT NOT NULL, operatore_id INTEGER NOT NULL, tipo TEXT NOT NULL, ore REAL NOT NULL DEFAULT 0, proposta_id INTEGER, creato_il INTEGER NOT NULL)');
  vecchio.exec("CREATE TABLE assenze (id INTEGER PRIMARY KEY, operatore_id INTEGER NOT NULL, data TEXT NOT NULL, tipo TEXT NOT NULL, stato TEXT NOT NULL, oltre_massimale INTEGER NOT NULL DEFAULT 0, motivazione TEXT, origine TEXT NOT NULL DEFAULT 'operatore', creato_il INTEGER NOT NULL, deciso_da INTEGER, deciso_il INTEGER)");
  vecchio.exec("INSERT INTO assenze(operatore_id, data, tipo, stato, creato_il) VALUES (1, '2026-11-24', 'GIORNO', 'approvata', 1)");
  vecchio.close();
  const db = apri(file);
  const colonne = db.prepare('PRAGMA table_info(sostituzioni)').all().map((c) => c.name);
  assert.ok(colonne.includes('etichetta') && colonne.includes('copertura_id'));
  const colAssenze = db.prepare('PRAGMA table_info(assenze)').all().map((c) => c.name);
  assert.ok(colAssenze.includes('motivo') && colAssenze.includes('gruppo'));
  // le assenze che c'erano restano come erano, senza motivo
  assert.deepEqual({ ...db.prepare('SELECT stato, motivo FROM assenze').get() }, { stato: 'approvata', motivo: null });
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rotazione: la proposta non cambia nulla finché l\'admin non accetta', () => {
  const { db, admin, ops } = ambiente(4);
  for (let i = 0; i < 3; i++) P.impostaCella(db, admin, { settimana_tipo: 1, giorno: i, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION' });
  const pr = P.proponiRotazione(db, admin, 0);
  assert.equal(pr.cambi.length, 3);
  assert.ok(pr.cambi.every((c) => c.operatore_id !== ops[0]) || pr.cambi.some((c) => c.operatore_id !== ops[0]));
  assert.equal(P.griglia(db, admin, 1).every((r) => r.operatore_id === ops[0]), true);
  P.decidiRotazione(db, admin, pr.proposta_id, { azione: 'accetta' });
  // nella storia della griglia: chi ha lasciato la reception e chi l'ha presa
  const storia = db.prepare("SELECT operatore_id, prima, dopo FROM storico_griglia WHERE origine = 'rotazione'").all();
  assert.ok(storia.some((x) => x.operatore_id === ops[0] && JSON.parse(x.prima).tipo === 'RECEPTION' && x.dopo === null));
  assert.ok(storia.some((x) => x.operatore_id !== ops[0] && x.prima === null && JSON.parse(x.dopo).tipo === 'RECEPTION'));
  const dopo = P.griglia(db, admin, 1);
  assert.equal(dopo.length, 3);
  assert.ok(dopo.some((r) => r.operatore_id !== ops[0]));
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('modifica operatore: nome e posizione sì, codice solo prima della registrazione, solo admin', () => {
  const { db, admin, adminId, ops, operatore } = ambiente(3);
  P.aggiornaOperatore(db, admin, ops[0], { nome: 'Nuovo Nome', codice: 'nuovo1', posizione: 7 });
  const o = db.prepare('SELECT * FROM operatori WHERE id = ?').get(ops[0]);
  assert.deepEqual([o.nome, o.codice, o.posizione], ['Nuovo Nome', 'nuovo1', 7]);
  assert.equal(codiceErrore(() => P.aggiornaOperatore(db, admin, ops[0], { nome: 'X Y', codice: 'op2' })), 'CODICE_USATO');
  const sess = operatore(1);
  assert.equal(codiceErrore(() => P.aggiornaOperatore(db, sess, ops[1], { nome: 'Hacker' })), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => P.aggiornaOperatore(db, admin, ops[1], { nome: 'Operatore 2', codice: 'altro' })), 'CODICE_BLOCCATO');
  P.aggiornaOperatore(db, admin, ops[1], { nome: 'Operatore Due', codice: 'op2', posizione: 2 });
  assert.equal(db.prepare('SELECT nome FROM operatori WHERE id = ?').get(ops[1]).nome, 'Operatore Due');
});

test('reimpostazione accesso: nuovo invito per chi è registrato, vecchia password e sessioni non valgono più', () => {
  const { db, adminId, ops, operatore, lim } = ambiente(2);
  const sess = operatore(0);
  assert.equal(codiceErrore(() => A.creaInvito(db, adminId, ops[0])), 'GIA_REGISTRATO');
  const codice = A.creaInvito(db, adminId, ops[0], true);
  const r = A.registraOperatore(db, codice, 'CampanaBlu-Tramonto52');
  assert.equal(r.reimpostato, true);
  assert.equal(A.sessione(db, sess.token), null);
  assert.equal(codiceErrore(() => A.login(db, { login: 'op1', password: PW }, lim, '3.3.3.3')), 'CREDENZIALI_ERRATE');
  assert.ok(A.login(db, { login: 'op1', password: 'CampanaBlu-Tramonto52' }, lim, '3.3.3.3').token);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM utenti WHERE ruolo = 'operatore'").get().n, 1);
});

test('MFA: il codice 000000 vale solo con INSECURE_LOCAL=1', () => {
  const db = apri(':memory:');
  A.creaAdmin(db, 'admin2', PW);
  const lim = new LimitatoreTentativi();
  const prima = process.env.INSECURE_LOCAL;
  try {
    delete process.env.INSECURE_LOCAL;
    const l = A.login(db, { login: 'admin2', password: PW }, lim, '4.4.4.4');
    A.iniziaMfa(db, A.sessione(db, l.token));
    assert.equal(codiceErrore(() => A.confermaMfa(db, A.sessione(db, l.token), '000000', lim, '4.4.4.4')), 'CODICE_ERRATO');
    process.env.INSECURE_LOCAL = '1';
    A.confermaMfa(db, A.sessione(db, l.token), '000000', lim, '4.4.4.4');
    assert.equal(A.sessione(db, l.token).mfa_ok, 1);
  } finally {
    if (prima === undefined) delete process.env.INSECURE_LOCAL; else process.env.INSECURE_LOCAL = prima;
  }
});

test('decisioni: verde senza ore nella griglia, le ore le sceglie l\'admin', () => {
  const { db, admin, ops } = ambiente(3);
  const d = domani();
  const { lunediDi, giornoSettimana } = require('../src/domain/ciclo');
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lunediDi(d) });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: giornoSettimana(d), fascia: 'P', operatore_id: ops[0], tipo: 'VERDE', etichetta: 'Sedegliano', ore: 0 });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'P' });
  const pr = P.proposteGiorno(db, admin, d);
  assert.equal(pr.voci[0].verde.entro_tetto.assegnazioni.length, 0);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, verde: [{ operatore_id: ops[1], ore: 2 }] }] });
  assert.equal(db.prepare('SELECT ore FROM sostituzioni').get().ore, 2);
  assert.equal(P.incarichiScoperti(db, admin, d, d).length, 0);
});

test('migliore scelta nelle proposte: chi conosce lo sportello è in cima, con i motivi', () => {
  const { db, admin, ops } = ambiente(4);
  const d = domani();
  const { lunediDi, giornoSettimana } = require('../src/domain/ciclo');
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lunediDi(d) });
  const g = giornoSettimana(d);
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: g, fascia: 'M', operatore_id: ops[0], tipo: 'SPORTELLO', etichetta: 'Codroipo' });
  // ops[3] ha "Codroipo/Varmo" in un'altra settimana, quindi conosce lo sportello
  P.impostaCella(db, admin, { settimana_tipo: 2, giorno: 0, fascia: 'P', operatore_id: ops[3], tipo: 'SPORTELLO', etichetta: 'Codroipo/Varmo' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  const v = P.proposteGiorno(db, admin, d).voci[0];
  assert.equal(v.classifica[0].operatore_id, ops[3]);
  assert.ok(v.classifica[0].motivi.some((m) => m.startsWith('conosce lo sportello')));
  assert.equal(v.consigli[0].operatore_id, ops[3]);
});

test('storia della griglia: modifiche, importazione e rotazione danno i cambiamenti netti', () => {
  const { db, admin, ops } = ambiente(3);
  const oggiIso = new Date().toISOString().slice(0, 10);
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'SPORTELLO', etichetta: 'Nimis' });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 1, fascia: 'M', operatore_id: ops[1], tipo: 'VERDE', ore: 2 });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 1, fascia: 'M', operatore_id: ops[1], tipo: '' });
  const m = P.modificheSettimanaTipo(db, admin, 1, oggiIso);
  // una cella aggiunta e poi tolta non è un cambiamento
  assert.deepEqual(m.map((x) => [x.operatore_id, x.prima, x.dopo?.etichetta]), [[ops[0], null, 'Nimis']]);
  // importazione: le celle cambiate finiscono nella storia
  const xlsx = X.esporta(db);
  db.prepare('DELETE FROM assegnazioni').run();
  X.importa(db, admin, xlsx);
  assert.ok(db.prepare("SELECT COUNT(*) n FROM storico_griglia WHERE origine = 'importazione'").get().n >= 1);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('avviso a chi sostituisce: arriva con la conferma, dice di chi è l\'incarico e il motivo, lo vede solo lui', () => {
  const N = require('../src/servizi/notifiche');
  const { lunediDi, giornoSettimana } = require('../src/domain/ciclo');
  const { db, admin, ops, operatore } = ambiente(4);
  const d = domani();
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lunediDi(d) });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: giornoSettimana(d), fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M', motivo: 'Assenza' });
  const [o1, o2] = [operatore(1), operatore(2)];
  assert.deepEqual(N.notificheNonLette(db, o2), []);
  const pr = P.proposteGiorno(db, admin, d);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: ops[2] }] });
  const n = N.notificheNonLette(db, o2);
  assert.equal(n.length, 1);
  assert.deepEqual([n[0].tipo, n[0].dettaglio.data, n[0].dettaglio.fascia, n[0].dettaglio.tipo, n[0].dettaglio.etichetta], ['sostituzione_assegnata', d, 'M', 'RECEPTION', 'RECEPTION 1']);
  // l'avviso dice al posto di chi e il motivo dell'assenza
  assert.deepEqual([n[0].dettaglio.assente, n[0].dettaglio.motivo], ['Operatore 1', 'Assenza']);
  // gli altri non vedono l'avviso e non lo possono segnare come visto; la coordinatrice non ha avvisi da operatore
  assert.deepEqual(N.notificheNonLette(db, o1), []);
  assert.equal(N.segnaNotificheLette(db, o1, [n[0].id]).letti, 0);
  assert.equal(codiceErrore(() => N.notificheNonLette(db, admin)), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => N.segnaNotificheLette(db, admin, [n[0].id])), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => N.segnaNotificheLette(db, o2, [])), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => N.segnaNotificheLette(db, o2, ['1'])), 'DATI_NON_VALIDI');
  // la coordinatrice vede se l'avviso è stato visto
  assert.equal(P.proposteGiorno(db, admin, d).decise[0].sostituti[0].avviso, 'non_visto');
  assert.equal(N.segnaNotificheLette(db, o2, [n[0].id]).letti, 1);
  assert.equal(N.segnaNotificheLette(db, o2, [n[0].id]).letti, 0);
  assert.deepEqual(N.notificheNonLette(db, o2), []);
  assert.equal(P.proposteGiorno(db, admin, d).decise[0].sostituti[0].avviso, 'visto');
  // l'avviso visto finisce nel registro, che resta integro
  assert.equal(db.prepare("SELECT COUNT(*) n FROM registro WHERE azione = 'notifiche_lette'").get().n, 1);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('avviso a chi sostituisce: se la decisione viene annullata prima sparisce, dopo arriva «non devi più farlo»', () => {
  const N = require('../src/servizi/notifiche');
  const { lunediDi, giornoSettimana } = require('../src/domain/ciclo');
  const { db, admin, ops, operatore } = ambiente(4);
  const d = domani();
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lunediDi(d) });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: giornoSettimana(d), fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  const o2 = operatore(2);
  let ultimo;
  const decidi = (persona) => {
    const pr = P.proposteGiorno(db, admin, d);
    ultimo = P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona }] });
    return P.proposteGiorno(db, admin, d).decise[0];
  };
  // annullata prima che l'operatore la veda: l'avviso sparisce e non lo disturbo
  P.annullaDecisione(db, admin, decidi(ops[2]).id);
  assert.deepEqual(N.notificheNonLette(db, o2), []);
  // resta solo l'avviso all'assente che la sua assenza è stata inserita
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifiche WHERE tipo LIKE 'sostituzione%'").get().n, 0);
  assert.deepEqual(db.prepare('SELECT operatore_id, tipo FROM notifiche').all().map((x) => [x.operatore_id, x.tipo]), [[ops[0], 'assenza_inserita']]);
  // annullata dopo che l'ha vista: riceve l'avviso che non la deve più fare
  const dec = decidi(ops[2]);
  N.segnaNotificheLette(db, o2, N.notificheNonLette(db, o2).map((x) => x.id));
  P.annullaDecisione(db, admin, dec.id);
  const dopo = N.notificheNonLette(db, o2);
  assert.deepEqual(dopo.map((x) => [x.tipo, x.dettaglio.data, x.dettaglio.tipo]), [['sostituzione_tolta', d, 'RECEPTION']]);
  assert.deepEqual([dopo[0].dettaglio.assente, dopo[0].dettaglio.perche], ['Operatore 1', 'decisione_cambiata']);
  // stessa cosa se annulla l'assente la sua assenza
  const assenza = db.prepare("SELECT id FROM assenze WHERE operatore_id = ? AND data = ?").get(ops[0], d).id;
  N.segnaNotificheLette(db, o2, dopo.map((x) => x.id));
  decidi(ops[2]);
  N.segnaNotificheLette(db, o2, N.notificheNonLette(db, o2).map((x) => x.id));
  AS.annullaAssenza(db, admin, assenza);
  const tolta = N.notificheNonLette(db, o2);
  assert.deepEqual(tolta.map((x) => x.tipo), ['sostituzione_tolta']);
  assert.deepEqual([tolta[0].dettaglio.assente, tolta[0].dettaglio.perche], ['Operatore 1', 'assenza_annullata']);
  // chi non ha ancora l'accesso al sito non può vedere l'avviso: la coordinatrice lo sa
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: d, tipo: 'M' });
  assert.equal(decidi(ops[3]).sostituti[0].avviso, 'senza_accesso');
  assert.deepEqual(ultimo.senza_accesso, ['Operatore 4']);
  // un avviso per un giorno passato non lo mostro più
  db.prepare("UPDATE notifiche SET dettaglio = json_set(dettaglio, '$.data', '2020-01-06') WHERE letto_il IS NULL").run();
  assert.deepEqual(N.notificheNonLette(db, o2), []);
});

test('riepilogo mensile: assenze, ore di verde, sostituzioni e cosa è ancora aperto', () => {
  const R = require('../src/servizi/riepilogo');
  const { db, admin, ops, operatore } = ambiente(5);
  // novembre 2026: i lunedì 2, 9, 16, 23, 30 sono settimane tipo 1, 2, 3, 1, 2
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: '2026-11-02' });
  const cella = (settimana_tipo, giorno, fascia, i, tipo, ore = 0) => P.impostaCella(db, admin, { settimana_tipo, giorno, fascia, operatore_id: ops[i], tipo, etichetta: tipo === 'SPORTELLO' ? 'Nimis' : '', ore });
  cella(1, 0, 'M', 0, 'VERDE', 3);            // lunedì: 3 h di verde (2 e 23 nov, ma il 23 è assente)
  cella(1, 1, 'P', 0, 'RECEPTION');           // martedì: 3 e 24 nov
  cella(2, 0, 'M', 3, 'RECEPTION');           // lunedì 9 (assente) e 30 nov
  cella(3, 2, 'M', 4, 'SPORTELLO');           // mercoledì 18 nov
  cella(3, 2, 'P', 4, 'VERDE ROSSO', 2);      // mercoledì 18 nov: verde + linea rossa
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: '2026-11-23', tipo: 'GIORNO', motivo: 'Ferie' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: '2026-11-10', tipo: 'P', motivo: 'Permesso' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[3], data: '2026-11-09', tipo: 'GIORNO' });
  // una richiesta in attesa nel mese non conta come assenza, ma va segnalata
  AS.segnaAssenzaOperatore(db, operatore(2), { data: '2099-01-05', tipo: 'GIORNO', motivo: 'Ferie' }); // è fuori dal mese, non si conta
  // sostituzioni decise per il 23 novembre (il verde dell'assente diviso tra due persone)
  const pr = P.proposteGiorno(db, admin, '2026-11-23');
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, verde: [{ operatore_id: ops[1], ore: 2 }, { operatore_id: ops[2], ore: 1 }] }] });

  const r = R.riepilogoMensile(db, admin, '2026-11');
  assert.deepEqual([r.da, r.a, r.giorni_lavorativi], ['2026-11-01', '2026-11-30', 21]);
  const per = (i) => r.operatori.find((o) => o.operatore_id === ops[i]);
  // operatore 1: 3 h di verde il 2 nov (il 23 è assente), reception il 3 e il 24, un giorno di assenza
  assert.deepEqual([per(0).verde_griglia, per(0).reception, per(0).assenza_giorni, per(0).non_svolti], [3, 2, 1, 1]);
  assert.deepEqual(per(0).assenze, [{ data: '2026-11-23', tipo: 'GIORNO', motivo: 'Ferie' }]);
  // operatore 2: mezza giornata di assenza; sostituisce per 2 ore di verde
  assert.deepEqual([per(1).assenza_giorni, per(1).verde_extra, per(1).verde_totale, per(1).sostituzioni], [0.5, 2, 2, 1]);
  assert.deepEqual(per(2).elenco_sostituzioni, [{ data: '2026-11-23', fascia: 'M', tipo: 'VERDE', etichetta: '', ore: 1 }]);
  // operatore 4: la reception del 9 nov non conta perché era assente, quella del 30 sì
  assert.deepEqual([per(3).reception, per(3).non_svolti, per(3).assenza_giorni], [1, 1, 1]);
  // operatore 5: sportello e linea rossa con 2 ore di verde, il 18 nov
  assert.deepEqual([per(4).sportelli, per(4).rosso, per(4).verde_griglia], [1, 1, 2]);
  assert.deepEqual([r.totali.assenza_giorni, r.totali.verde_extra, r.totali.sostituzioni], [2.5, 3, 2]);
  assert.equal(r.totali.verde_totale, 3 + 3 + 2);
  // la reception di Operatore 4 del 9 novembre non ha ancora un sostituto: resta da decidere (e so da quando)
  assert.deepEqual([r.da_decidere, r.prima_da_decidere, r.in_attesa, r.scoperti], [1, '2026-11-09', 0, 0]);
  assert.equal(R.riepilogoMensile(db, admin, '2026-12').giorni_lavorativi, 21);   // 23 giorni lavorativi meno l'Immacolata (8) e Natale (25)
  assert.equal(codiceErrore(() => R.riepilogoMensile(db, admin, '2026-13')), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => R.riepilogoMensile(db, admin, undefined)), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => R.riepilogoMensile(db, operatore(0), '2026-11')), 'NON_AUTORIZZATO');
});

test('privacy: i motivi di salute vengono rifiutati, quelli neutri vanno bene', () => {
  const { db, admin, operatore, ops } = ambiente(3);
  const o1 = operatore(0);
  const d = domani();
  for (const motivo of ['Malattia', 'sono malato', 'Visita medica', 'visita specialistica', 'ricovero in ospedale', 'COVID', 'influenza', 'ho la febbre', 'terapia', 'certificato medico', 'infortunio sul lavoro']) {
    assert.equal(codiceErrore(() => AS.segnaAssenzaOperatore(db, o1, { data: d, tipo: 'GIORNO', motivo })), 'MOTIVO_SANITARIO', motivo);
    assert.equal(codiceErrore(() => AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: d, tipo: 'GIORNO', motivo })), 'MOTIVO_SANITARIO', `admin: ${motivo}`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assenze').get().n, 0, 'non è stato salvato niente');
  for (const [i, motivo] of ['Ferie', 'Permesso', 'Assenza', 'Altro: vado dal dentista', 'visita parenti'].entries()) {
    // salto le feste: in un giorno di chiusura l'assenza non si segna (il test cade su Natale a dicembre)
    let giorno = aggiungiGiorni(d, i * 7);
    while (nomeFestivo(giorno) || require('../src/domain/ciclo').giornoSettimana(giorno) > 4) giorno = aggiungiGiorni(giorno, 1);
    assert.doesNotThrow(() => AS.segnaAssenzaOperatore(db, o1, { data: giorno, tipo: 'M', motivo }), motivo);
  }
});
