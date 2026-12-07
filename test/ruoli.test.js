'use strict';
// due coordinatori (assoluto e relativo) e avvisi di esito agli operatori: chi può fare cosa, gli avvisi, la migrazione
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { apri, verificaRegistro } = require('../src/db');
const A = require('../src/servizi/accesso');
const AS = require('../src/servizi/assenze');
const P = require('../src/servizi/programma');
const N = require('../src/servizi/notifiche');
const CO = require('../src/servizi/coordinatori');
const CF = require('../src/servizi/configurazione');
const X = require('../src/servizi/excel');
const R = require('../src/servizi/riepilogo');
const { LimitatoreTentativi, codiceTotp, sha256 } = require('../src/sicurezza');
const { aggiungiGiorni } = require('../src/domain/ciclo');

const PW = 'ViolinoRosso4719';
const PW2 = 'GlicineBlu-Nord2749';
const LUN = '2099-03-02'; // un lunedì lontano e senza feste: le richieste sono sempre nel futuro
const giorno = (n) => aggiungiGiorni(LUN, n);
const errore = (fn) => { try { fn(); } catch (e) { return e; } return null; };
const codiceErrore = (fn) => errore(fn)?.codice ?? null;
const copia = (x) => JSON.parse(JSON.stringify(x));
const rifaiControllo = (file) => { file.controllo = sha256(JSON.stringify(file.contenuto)); return file; };

// l'assoluto «Carla Neri», 4 operatori e (se richiesto) il relativo «Rita Bassi» (login rbassi) dentro o fuori dai turni.
// Le sessioni sono funzioni: rileggono la sessione dal database, così vedo subito se è stata chiusa
function ambiente({ nOp = 4, relativo = 'nuovo' } = {}) {
  const db = apri(':memory:');
  const lim = new LimitatoreTentativi(100000);
  const assolutoId = A.creaAdmin(db, 'coordinatrice', PW, 'Carla Neri');
  const entra = (login, pw = PW) => {
    const l = A.login(db, { login, password: pw }, lim, '1.1.1.1');
    const s = A.sessione(db, l.token);
    const segreto = s.totp_attivo ? db.prepare('SELECT totp_segreto FROM utenti WHERE id = ?').get(s.utente_id).totp_segreto : A.iniziaMfa(db, s).segreto;
    A.confermaMfa(db, A.sessione(db, l.token), codiceTotp(segreto), lim, '1.1.1.1');
    const f = () => A.sessione(db, l.token);
    f.token = l.token;
    return f;
  };
  const ass = entra('coordinatrice');
  P.aggiornaImpostazioni(db, ass(), { ancora_ciclo: LUN, massimale_assenti: 3 });
  const ops = Array.from({ length: nOp }, (_, i) => P.creaOperatore(db, ass(), { nome: `Operatore ${i + 1}`, codice: `op${i + 1}`, posizione: i + 1 }).id);
  const operatore = (i) => {
    A.registraOperatore(db, A.creaInvito(db, assolutoId, ops[i]), PW);
    const l = A.login(db, { login: `op${i + 1}`, password: PW }, lim, '2.2.2.2');
    const f = () => A.sessione(db, l.token);
    f.token = l.token;
    return f;
  };
  let rel = null, relId = null;
  if (relativo) {
    const inv = CO.invitaCoordinatore(db, ass(), { nome: 'Rita Bassi', login: 'rbassi', calendario: relativo });
    A.registraOperatore(db, inv.codice, PW2);
    rel = entra('rbassi', PW2);
    relId = rel().utente_id;
  }
  const opDelRelativo = () => db.prepare('SELECT operatore_id FROM utenti WHERE id = ?').get(relId)?.operatore_id ?? null;
  return { db, lim, assolutoId, ass, ops, operatore, rel, relId, entra, opDelRelativo };
}

// migrazione

test('migrazione: un database della versione di prima, con dati, si aggiorna senza perdere niente e si riapre uguale', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turni-ruoli-'));
  try {
    const file = path.join(dir, 'vecchio.sqlite');
    const v = new DatabaseSync(file);
    v.exec(`PRAGMA foreign_keys = ON;
      CREATE TABLE operatori (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, ruolo TEXT NOT NULL DEFAULT 'operatore', codice TEXT NOT NULL UNIQUE, posizione INTEGER, in_rotazione INTEGER NOT NULL DEFAULT 1, attivo INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE utenti (id INTEGER PRIMARY KEY, ruolo TEXT NOT NULL CHECK (ruolo IN ('admin','operatore')), login TEXT NOT NULL UNIQUE, operatore_id INTEGER UNIQUE REFERENCES operatori(id), pw_hash TEXT NOT NULL, totp_segreto TEXT, totp_attivo INTEGER NOT NULL DEFAULT 0, tentativi_falliti INTEGER NOT NULL DEFAULT 0, bloccato_fino INTEGER NOT NULL DEFAULT 0, creato_il INTEGER NOT NULL);
      CREATE TABLE inviti (id INTEGER PRIMARY KEY, codice_hash TEXT NOT NULL UNIQUE, operatore_id INTEGER NOT NULL REFERENCES operatori(id), scade_il INTEGER NOT NULL, usato_il INTEGER, creato_da INTEGER NOT NULL REFERENCES utenti(id));
      CREATE TABLE notifiche (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, operatore_id INTEGER NOT NULL REFERENCES operatori(id), tipo TEXT NOT NULL CHECK (tipo IN ('sostituzione_assegnata','sostituzione_tolta')), dettaglio TEXT NOT NULL, sostituzione_id INTEGER, letto_il INTEGER);
      CREATE INDEX ix_notifiche_operatore ON notifiche(operatore_id, letto_il);
      CREATE TABLE assenze (id INTEGER PRIMARY KEY, operatore_id INTEGER NOT NULL REFERENCES operatori(id), data TEXT NOT NULL, tipo TEXT NOT NULL, stato TEXT NOT NULL, oltre_massimale INTEGER NOT NULL DEFAULT 0, motivazione TEXT, origine TEXT NOT NULL DEFAULT 'operatore', creato_il INTEGER NOT NULL, deciso_da INTEGER REFERENCES utenti(id), deciso_il INTEGER, motivo TEXT, gruppo INTEGER);
      INSERT INTO operatori(nome, codice, posizione) VALUES ('Mario', 'mario', 1), ('Anna', 'anna', 2), ('Luca', 'luca', 3);
      INSERT INTO utenti(ruolo, login, pw_hash, totp_segreto, totp_attivo, creato_il) VALUES ('admin', 'coordinatrice', 'x', 'ABC', 1, 1);
      INSERT INTO utenti(ruolo, login, operatore_id, pw_hash, creato_il) VALUES ('operatore', 'mario', 1, 'y', 2);
      INSERT INTO inviti(codice_hash, operatore_id, scade_il, creato_da) VALUES ('h1', 2, 9999999999999, 1);
      INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio, sostituzione_id, letto_il) VALUES (1, 1, 'sostituzione_assegnata', '{"data":"2099-01-05","fascia":"M"}', 5, NULL), (2, 2, 'sostituzione_tolta', '{"data":"2099-01-06","fascia":"P"}', NULL, 9);
      INSERT INTO assenze(operatore_id, data, tipo, stato, creato_il, deciso_da, deciso_il, motivo) VALUES (1, '2099-01-05', 'GIORNO', 'approvata', 1, 1, 2, 'Ferie');`);
    const tabelle = v.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((x) => x.name);
    const conta = (db) => Object.fromEntries(tabelle.map((t) => [t, db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n]));
    const contePrima = conta(v);
    const notifichePrima = v.prepare('SELECT * FROM notifiche ORDER BY id').all().map((x) => ({ ...x }));
    v.close();
    const db = apri(file);
    assert.deepEqual(conta(db), contePrima, 'le righe di ogni tabella sono le stesse');
    assert.deepEqual(db.prepare('SELECT id, ts, operatore_id, tipo, dettaglio, sostituzione_id, letto_il FROM notifiche ORDER BY id').all().map((x) => ({ ...x })), notifichePrima, 'le notifiche sono copiate tali e quali');
    assert.deepEqual(db.prepare('SELECT login, ruolo, livello, attivo, totp_attivo FROM utenti ORDER BY id').all().map((x) => ({ ...x })), [
      { login: 'coordinatrice', ruolo: 'admin', livello: 'assoluto', attivo: 1, totp_attivo: 1 },
      { login: 'mario', ruolo: 'operatore', livello: null, attivo: 1, totp_attivo: 0 },
    ]);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, 'i vincoli tornano accesi');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    // i tipi nuovi di avviso si possono scrivere, la chiave impedisce i doppioni
    db.prepare("INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio, chiave) VALUES (1, 1, 'richiesta_approvata', '{}', 'x:1')").run();
    assert.throws(() => db.prepare("INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio, chiave) VALUES (1, 1, 'richiesta_approvata', '{}', 'x:1')").run(), /UNIQUE/);
    assert.throws(() => db.prepare("INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio) VALUES (1, 1, 'inventato', '{}')").run(), /CHECK/);
    // le regole dei coordinatori valgono anche sul database vecchio
    assert.throws(() => db.prepare("UPDATE utenti SET operatore_id = 3 WHERE login = 'coordinatrice'").run(), /coordinatore non valido/);
    assert.throws(() => db.prepare("INSERT INTO utenti(ruolo, livello, login, pw_hash, creato_il) VALUES ('admin', 'assoluto', 'altro', 'x', 1)").run(), /UNIQUE/);
    db.close();
    // riaprire non cambia niente
    const di_nuovo = apri(file);
    assert.equal(di_nuovo.prepare('SELECT COUNT(*) n FROM notifiche').get().n, contePrima.notifiche + 1);
    assert.equal(di_nuovo.prepare("SELECT livello FROM utenti WHERE login = 'coordinatrice'").get().livello, 'assoluto');
    assert.deepEqual(verificaRegistro(di_nuovo), { ok: true });
    di_nuovo.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('migrazione: se c\'erano due admin il primo diventa l\'assoluto e il secondo il relativo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turni-ruoli-'));
  try {
    const file = path.join(dir, 'due.sqlite');
    const v = new DatabaseSync(file);
    v.exec(`CREATE TABLE utenti (id INTEGER PRIMARY KEY, ruolo TEXT NOT NULL CHECK (ruolo IN ('admin','operatore')), login TEXT NOT NULL UNIQUE, operatore_id INTEGER UNIQUE, pw_hash TEXT NOT NULL, totp_segreto TEXT, totp_attivo INTEGER NOT NULL DEFAULT 0, tentativi_falliti INTEGER NOT NULL DEFAULT 0, bloccato_fino INTEGER NOT NULL DEFAULT 0, creato_il INTEGER NOT NULL);
      INSERT INTO utenti(ruolo, login, pw_hash, creato_il) VALUES ('admin', 'prima', 'x', 1), ('admin', 'seconda', 'y', 2);`);
    v.close();
    const db = apri(file);
    assert.deepEqual(db.prepare('SELECT login, livello FROM utenti ORDER BY id').all().map((x) => [x.login, x.livello]), [['prima', 'assoluto'], ['seconda', 'relativo']]);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// coordinatore assoluto e invito del relativo

test('un solo coordinatore assoluto: un secondo non si crea, né dal programma né direttamente nel database', () => {
  const { db, operatore } = ambiente({ relativo: null });
  const e = errore(() => A.creaAdmin(db, 'seconda', PW2));
  assert.equal(e.codice, 'ASSOLUTO_ESISTENTE');
  assert.match(e.message, /si invita dall'app/);
  assert.throws(() => db.prepare("INSERT INTO utenti(ruolo, livello, login, pw_hash, creato_il) VALUES ('admin', 'assoluto', 'x2', 'h', 1)").run(), /UNIQUE/);
  // un coordinatore senza livello o un operatore con un livello non esistono
  assert.throws(() => db.prepare("INSERT INTO utenti(ruolo, login, pw_hash, creato_il) VALUES ('admin', 'x3', 'h', 1)").run(), /coordinatore non valido/);
  operatore(0);
  assert.throws(() => db.prepare("UPDATE utenti SET livello = 'relativo' WHERE ruolo = 'operatore'").run(), /coordinatore non valido/);
  assert.throws(() => db.prepare("UPDATE utenti SET ruolo = 'admin' WHERE ruolo = 'operatore'").run(), /coordinatore non valido/, 'un operatore non diventa coordinatore senza livello');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM utenti WHERE ruolo = 'admin'").get().n, 1);
});

test('invito del relativo: nome utente proposto, inviti monouso e sostituiti, un solo relativo attivo', () => {
  const { db, ass, ops, operatore, assolutoId } = ambiente({ relativo: null });
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'x' })), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'Anna Rossi', calendario: 'boh' })), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'Anna Rossi', calendario: 'esistente' })), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'Anna Rossi', login: 'a b' })), 'LOGIN_NON_VALIDO');
  // il nome utente non può essere quello di un account o il codice di un operatore (che diventerà il suo nome utente)
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'Anna Rossi', login: 'coordinatrice' })), 'LOGIN_USATO');
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'Anna Rossi', login: 'OP1' })), 'LOGIN_USATO');
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'Anna Rossi', calendario: 'esistente', operatore_id: 999 })), 'OPERATORE_INESISTENTE');
  // nome utente proposto dal nome, senza accenti
  const primo = CO.invitaCoordinatore(db, ass(), { nome: 'Ànna Maria Rossì' });
  assert.equal(primo.login, 'arossi');
  assert.ok(primo.scade_il > Date.now() + 6 * 24 * 3600 * 1000);
  // un nuovo invito prende il posto di quello non usato
  const secondo = CO.invitaCoordinatore(db, ass(), { nome: 'Rita Bassi', calendario: 'esistente', operatore_id: ops[1] });
  assert.equal(secondo.login, 'rbassi');
  assert.equal(codiceErrore(() => A.registraOperatore(db, primo.codice, PW2)), 'INVITO_NON_VALIDO');
  assert.deepEqual(CO.elencoCoordinatori(db, ass()).inviti.map((i) => [i.nome, i.calendario, i.operatore_nome]), [['Rita Bassi', 'esistente', 'Operatore 2']]);
  // la persona scelta non riceve nel frattempo un invito da operatore
  assert.equal(codiceErrore(() => A.creaInvito(db, assolutoId, ops[1])), 'INVITO_COORDINATORE_IN_CORSO');
  // password debole o che contiene il nome utente: rifiutata, l'invito resta valido
  assert.equal(codiceErrore(() => A.registraOperatore(db, secondo.codice, 'Rbassi-Lungo2026x')), 'PASSWORD_DEBOLE');
  const r = A.registraOperatore(db, secondo.codice, PW2);
  assert.deepEqual([r.coordinatore, r.login, r.livello], [true, 'rbassi', 'relativo']);
  assert.equal(codiceErrore(() => A.registraOperatore(db, secondo.codice, PW2)), 'INVITO_NON_VALIDO', 'monouso');
  const u = db.prepare("SELECT * FROM utenti WHERE login = 'rbassi'").get();
  assert.deepEqual([u.ruolo, u.livello, u.nome, u.operatore_id, u.attivo, u.totp_attivo], ['admin', 'relativo', 'Rita Bassi', ops[1], 1, 0]);
  // un solo relativo attivo: il messaggio dice chi c'è già
  const e = errore(() => CO.invitaCoordinatore(db, ass(), { nome: 'Terza Persona' }));
  assert.equal(e.codice, 'LIMITE_COORDINATORI');
  assert.match(e.message, /Rita Bassi/);
  assert.deepEqual([e.extra.massimo, e.extra.attivi], [1, ['Rita Bassi']]);
  // chi ha già l'accesso da operatore non si sceglie come relativo
  CO.impostaAttivoCoordinatore(db, ass(), u.id, false);
  operatore(2);
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'Gino Verdi', calendario: 'esistente', operatore_id: ops[2] })), 'OPERATORE_GIA_COLLEGATO');
  // invito scaduto
  const scaduto = CO.invitaCoordinatore(db, ass(), { nome: 'Gino Verdi' });
  db.prepare('UPDATE inviti_coordinatori SET scade_il = ? WHERE usato_il IS NULL').run(Date.now() - 1);
  assert.equal(codiceErrore(() => A.registraOperatore(db, scaduto.codice, PW2)), 'INVITO_NON_VALIDO');
  // invito valido, ma intanto è tornato attivo un relativo: non si usa più
  const tardi = CO.invitaCoordinatore(db, ass(), { nome: 'Gino Verdi' });
  CO.impostaAttivoCoordinatore(db, ass(), u.id, true);
  assert.equal(codiceErrore(() => A.registraOperatore(db, tardi.codice, PW2)), 'LIMITE_COORDINATORI');
  // l'assoluto può annullare un invito non usato
  CO.impostaAttivoCoordinatore(db, ass(), u.id, false);
  const daAnnullare = CO.invitaCoordinatore(db, ass(), { nome: 'Gino Verdi' });
  CO.annullaInvitoCoordinatore(db, ass(), CO.elencoCoordinatori(db, ass()).inviti[0].id);
  assert.equal(codiceErrore(() => A.registraOperatore(db, daAnnullare.codice, PW2)), 'INVITO_NON_VALIDO');
  // nel database solo l'hash
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM inviti_coordinatori').all()).includes(daAnnullare.codice.replace(/-/g, '')));
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('il relativo entra come un coordinatore: verifica a due passaggi obbligatoria, sessioni come l\'assoluto', () => {
  const { db, ass, lim } = ambiente({ relativo: null });
  A.registraOperatore(db, CO.invitaCoordinatore(db, ass(), { nome: 'Rita Bassi', calendario: 'nuovo' }).codice, PW2);
  const l = A.login(db, { login: 'rbassi', password: PW2 }, lim, '3.3.3.3');
  assert.deepEqual([l.ruolo, l.mfa, l.durata], ['admin', 'da_configurare', 60 * 60 * 1000]);
  const s = A.sessione(db, l.token);
  // prima della verifica non fa niente, neanche le cose da operatore
  assert.equal(codiceErrore(() => P.elencoOperatori(db, s)), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => P.mieiIncarichi(db, s, LUN)), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => AS.segnaAssenzaOperatore(db, s, { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' })), 'NON_AUTORIZZATO');
  assert.equal(codiceErrore(() => N.notificheNonLette(db, s)), 'NON_AUTORIZZATO');
  // al massimo 2 sessioni insieme, come l'assoluto
  const altre = [1, 2].map(() => A.login(db, { login: 'rbassi', password: PW2 }, lim, '3.3.3.4').token);
  assert.equal(A.sessione(db, l.token), null, 'la più vecchia è stata chiusa');
  assert.ok(altre.every((t) => A.sessione(db, t)));
  // 15 minuti fermo: fuori
  db.prepare('UPDATE sessioni SET ultimo_uso = ? WHERE token_hash = ?').run(Date.now() - 16 * 60 * 1000, sha256(altre[0]));
  assert.equal(A.sessione(db, altre[0]), null);
  // 5 password sbagliate: bloccato come tutti
  for (let i = 0; i < 5; i++) errore(() => A.login(db, { login: 'rbassi', password: 'Sbagliata-Xyz987' }, lim, `4.4.4.${i}`));
  assert.equal(codiceErrore(() => A.login(db, { login: 'rbassi', password: PW2 }, lim, '4.4.4.9')), 'ACCOUNT_BLOCCATO');
});

// chi può fare cosa

test('il relativo fa tutto il lavoro del coordinamento, ma i coordinatori li gestisce solo l\'assoluto', () => {
  const { db, ass, rel, relId, assolutoId, ops, operatore } = ambiente();
  assert.ok(P.elencoOperatori(db, rel()).length >= 5);
  P.impostaCella(db, rel(), { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  assert.ok(A.creaInvito(db, relId, ops[1]));
  P.aggiornaImpostazioni(db, rel(), { massimale_assenti: 2 });
  const o1 = operatore(0);
  const r = AS.segnaAssenzaOperatore(db, o1(), { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  assert.equal(AS.decidiRichiesta(db, rel(), r.id, true, '').stato, 'approvata');
  assert.ok(AS.assenzaAdmin(db, rel(), { operatore_id: ops[2], data: LUN, tipo: 'M', motivo: 'Permesso' }).id);
  assert.ok(P.proposteGiorno(db, rel(), LUN).voci.length >= 1);
  assert.ok(P.proponiRotazione(db, rel(), 0).proposta_id);
  assert.ok(R.riepilogoMensile(db, rel(), '2099-03').operatori.length >= 4);
  assert.ok(P.registroModifiche(db, rel()).length);
  assert.ok(CF.salvaConfigurazione(db, rel()).contenuto);
  for (const [nome, fn] of [
    ['elenco', () => CO.elencoCoordinatori(db, rel())],
    ['invito', () => CO.invitaCoordinatore(db, rel(), { nome: 'Altro Coordinatore' })],
    ['annulla invito', () => CO.annullaInvitoCoordinatore(db, rel(), 1)],
    ['si disattiva', () => CO.impostaAttivoCoordinatore(db, rel(), relId, false)],
    ['disattiva l\'assoluto', () => CO.impostaAttivoCoordinatore(db, rel(), assolutoId, false)],
    ['accesso dell\'assoluto', () => CO.ripristinaAccessoCoordinatore(db, rel(), assolutoId)],
    ['accesso proprio', () => CO.ripristinaAccessoCoordinatore(db, rel(), relId)],
    ['turni dell\'assoluto', () => CO.impostaCalendario(db, rel(), assolutoId, true)],
    ['nome dell\'assoluto', () => CO.rinominaCoordinatore(db, rel(), assolutoId, { nome: 'Pinco Pallino' })],
  ]) assert.equal(codiceErrore(fn), 'SOLO_COORDINATORE_ASSOLUTO', nome);
  // il suo nome sì
  assert.equal(CO.rinominaCoordinatore(db, rel(), relId, { nome: 'Rita B.' }).nome, 'Rita B.');
  assert.deepEqual({ ...db.prepare('SELECT livello, attivo, nome, operatore_id FROM utenti WHERE id = ?').get(assolutoId) }, { livello: 'assoluto', attivo: 1, nome: 'Carla Neri', operatore_id: null });
  // un operatore non fa niente di tutto questo
  for (const fn of [() => CO.elencoCoordinatori(db, o1()), () => CO.impostaCalendario(db, o1(), relId, false), () => CO.rinominaCoordinatore(db, o1(), relId, { nome: 'Xy' })]) {
    assert.equal(codiceErrore(fn), 'NON_AUTORIZZATO');
  }
});

test('il relativo non si approva da solo: richiesta, inserimento diretto, gruppo di un altro, annullo nel passato', () => {
  const { db, ass, rel, ops, operatore, opDelRelativo } = ambiente();
  const mio = opDelRelativo();
  const r = AS.segnaAssenzaOperatore(db, rel(), { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  assert.equal(r.esito, 'in_attesa');
  for (const [approva, gruppo] of [[true, false], [true, true], [false, false]]) {
    assert.equal(codiceErrore(() => AS.decidiRichiesta(db, rel(), r.id, approva, 'va bene così', gruppo)), 'SOLO_COORDINATORE_ASSOLUTO');
  }
  assert.equal(codiceErrore(() => AS.assenzaAdmin(db, rel(), { operatore_id: mio, data: giorno(1), tipo: 'GIORNO', autorizza_oltre_massimale: true, motivazione: 'mi serve proprio' })), 'SOLO_COORDINATORE_ASSOLUTO');
  // la richiesta di un altro operatore con il gruppo della sua (anche manomesso a mano): si decide solo la riga dell'altro
  const o1 = operatore(0);
  const x = AS.segnaAssenzaOperatore(db, o1(), { data: LUN, tipo: 'M', motivo: 'Permesso', gruppo: r.id });
  assert.notEqual(db.prepare('SELECT gruppo FROM assenze WHERE id = ?').get(x.id).gruppo, r.id, 'un gruppo non suo viene ignorato');
  db.prepare('UPDATE assenze SET gruppo = ? WHERE id = ?').run(r.id, x.id);
  assert.equal(AS.decidiRichiesta(db, rel(), x.id, true, '', true).giorni, 1);
  assert.equal(db.prepare('SELECT stato FROM assenze WHERE id = ?').get(r.id).stato, 'in_attesa_admin');
  // nell'elenco la sua richiesta è segnata: lui non la può decidere, l'assoluto sì
  const perLui = AS.richiestePendenti(db, rel()).find((p) => p.id === r.id);
  const perAssoluto = AS.richiestePendenti(db, ass()).find((p) => p.id === r.id);
  assert.deepEqual([perLui.del_coordinatore_relativo, perLui.puoi_decidere], [true, false]);
  assert.deepEqual([perAssoluto.del_coordinatore_relativo, perAssoluto.puoi_decidere], [true, true]);
  AS.decidiRichiesta(db, ass(), r.id, true, '');
  // la sua assenza la può annullare come un operatore (da oggi in poi), non come coordinatore nel passato
  db.prepare("UPDATE assenze SET data = '2020-01-06' WHERE id = ?").run(r.id);
  assert.equal(codiceErrore(() => AS.annullaAssenza(db, rel(), r.id)), 'DATA_PASSATA');
  db.prepare('UPDATE assenze SET data = ? WHERE id = ?').run(LUN, r.id);
  AS.annullaAssenza(db, rel(), r.id);
  const riga = db.prepare('SELECT stato, motivazione, deciso_da FROM assenze WHERE id = ?').get(r.id);
  assert.deepEqual([riga.stato, riga.motivazione, riga.deciso_da], ['rifiutata', AS.ANNULLATA_DA_OPERATORE, ass().utente_id], 'resta chi l\'aveva approvata');
  // l'avviso del suo annullo è per l'assoluto: il relativo non lo vede e non lo può chiudere
  const avviso = AS.avvisiNonLetti(db, ass()).find((v) => v.operatore_id === mio);
  assert.ok(avviso);
  assert.ok(!AS.avvisiNonLetti(db, rel()).some((v) => v.operatore_id === mio));
  assert.equal(AS.segnaAvvisiLetti(db, rel(), [avviso.id]).letti, 0);
  assert.ok(AS.avvisiNonLetti(db, ass()).some((v) => v.id === avviso.id));
  // un'assenza del relativo inserita dall'assoluto: il relativo non la annulla nel passato
  const ins = AS.assenzaAdmin(db, ass(), { operatore_id: mio, data: giorno(2), tipo: 'P' });
  db.prepare("UPDATE assenze SET data = '2020-01-07' WHERE id = ?").run(ins.id);
  assert.equal(codiceErrore(() => AS.annullaAssenza(db, rel(), ins.id)), 'DATA_PASSATA');
  void ops;
});

test('il relativo nei turni fa per sé quello che fa un operatore; l\'assoluto mai', () => {
  const { db, ass, rel, ops, opDelRelativo } = ambiente();
  const mio = opDelRelativo();
  const riga = db.prepare('SELECT nome, posizione, in_rotazione, attivo FROM operatori WHERE id = ?').get(mio);
  assert.deepEqual([riga.nome, riga.posizione, riga.in_rotazione, riga.attivo], ['Rita Bassi', 5, 1, 1], 'in fondo all\'elenco, in rotazione come gli altri');
  P.impostaCella(db, ass(), { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: mio, tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  P.impostaCella(db, ass(), { settimana_tipo: 1, giorno: 0, fascia: 'P', operatore_id: ops[0], tipo: 'SPORTELLO', etichetta: 'Nimis' });
  const sett = P.mieiIncarichi(db, rel(), LUN);
  assert.equal(sett.nome, 'Rita Bassi');
  assert.equal(sett.giorni[0].incarichi[0].tipo, 'RECEPTION');
  // sostituisce un collega: riceve l'avviso come gli operatori
  AS.assenzaAdmin(db, ass(), { operatore_id: ops[0], data: LUN, tipo: 'P' });
  const pr = P.proposteGiorno(db, ass(), LUN);
  assert.ok(pr.presenti.P.some((p) => p.id === mio), 'nelle proposte è un operatore come gli altri');
  P.decidiProposta(db, ass(), pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: mio }] });
  const n = N.notificheNonLette(db, rel());
  assert.deepEqual(n.map((x) => x.tipo), ['sostituzione_assegnata']);
  assert.equal(N.segnaNotificheLette(db, rel(), n.map((x) => x.id)).letti, 1);
  // le sue assenze: come operatore (mie) solo le sue, come coordinatore tutte
  AS.segnaAssenzaOperatore(db, rel(), { data: giorno(2), tipo: 'M', motivo: 'Permesso' });
  assert.deepEqual(AS.elencoAssenze(db, rel(), { da: LUN, a: giorno(4), mie: true }).map((x) => x.operatore_id), [mio]);
  assert.equal(AS.elencoAssenze(db, rel(), { da: LUN, a: giorno(4) }).length, 2);
  // riepilogo e conteggi lo contano
  assert.ok(R.riepilogoMensile(db, ass(), '2099-03').operatori.some((o) => o.operatore_id === mio));
  // l'assoluto non ha incarichi, non chiede assenze, non ha avvisi da operatore
  for (const fn of [() => P.mieiIncarichi(db, ass(), LUN), () => AS.segnaAssenzaOperatore(db, ass(), { data: LUN, tipo: 'M', motivo: 'Ferie' }),
    () => N.notificheNonLette(db, ass()), () => N.segnaNotificheLette(db, ass(), [1]), () => AS.elencoAssenze(db, ass(), { da: LUN, a: LUN, mie: true })]) {
    assert.equal(codiceErrore(fn), 'NON_AUTORIZZATO');
  }
});

test('«Partecipo ai turni»: spento esce dai turni senza perdere l\'accesso, riacceso torna la stessa riga', () => {
  const { db, ass, rel, relId, ops, lim, opDelRelativo } = ambiente();
  const mio = opDelRelativo();
  P.impostaCella(db, ass(), { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  AS.assenzaAdmin(db, ass(), { operatore_id: ops[0], data: LUN, tipo: 'GIORNO' });
  const pr = P.proposteGiorno(db, ass(), LUN);
  P.decidiProposta(db, ass(), pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: mio }] });
  const ric = AS.segnaAssenzaOperatore(db, rel(), { data: giorno(3), tipo: 'GIORNO', motivo: 'Ferie' });
  const storicoPrima = db.prepare('SELECT COUNT(*) n FROM assenze WHERE operatore_id = ?').get(mio).n;
  const r = CO.impostaCalendario(db, rel(), relId, false);
  assert.deepEqual([r.in_calendario, r.decisioni_tolte.length], [false, 1], 'la sostituzione che doveva fare torna da decidere');
  assert.equal(db.prepare('SELECT attivo FROM operatori WHERE id = ?').get(mio).attivo, 0);
  assert.equal(db.prepare('SELECT operatore_id FROM utenti WHERE id = ?').get(relId).operatore_id, mio, 'il collegamento resta');
  assert.equal(db.prepare('SELECT stato FROM assenze WHERE id = ?').get(ric.id).stato, 'rifiutata');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assenze WHERE operatore_id = ?').get(mio).n, storicoPrima, 'lo storico resta');
  // come coordinatore continua a lavorare ed entrare
  assert.ok(rel(), 'la sessione resta valida');
  assert.equal(rel().in_calendario, 0);
  assert.ok(P.elencoOperatori(db, rel()));
  assert.equal(A.login(db, { login: 'rbassi', password: PW2 }, lim, '9.9.9.9').ruolo, 'admin');
  for (const fn of [() => P.mieiIncarichi(db, rel(), LUN), () => AS.segnaAssenzaOperatore(db, rel(), { data: giorno(4), tipo: 'M', motivo: 'Ferie' }), () => N.notificheNonLette(db, rel())]) {
    assert.equal(codiceErrore(fn), 'FUORI_DAL_CALENDARIO');
  }
  assert.ok(!P.elencoOperatori(db, ass()).some((o) => o.id === mio));
  assert.ok(!P.proposteGiorno(db, ass(), LUN).presenti.M.some((p) => p.id === mio));
  // riacceso dall'assoluto: la stessa riga, niente doppioni
  const r2 = CO.impostaCalendario(db, ass(), relId, true);
  assert.deepEqual([r2.in_calendario, r2.operatore_id, r2.operatore_creato], [true, mio, false]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM operatori WHERE nome = 'Rita Bassi'").get().n, 1);
  // spegnerlo dalla pagina degli operatori è la stessa cosa: resta coordinatore
  P.impostaAttivo(db, rel(), mio, false);
  assert.ok(rel());
  assert.equal(rel().in_calendario, 0);
  P.impostaAttivo(db, ass(), mio, true);
  assert.equal(rel().in_calendario, 1);
  // l'assoluto non partecipa mai; valori strani rifiutati
  assert.equal(codiceErrore(() => CO.impostaCalendario(db, ass(), ass().utente_id, true)), 'ASSOLUTO_FUORI_DAI_TURNI');
  assert.equal(codiceErrore(() => CO.impostaCalendario(db, rel(), relId, 'si')), 'DATI_NON_VALIDI');
  assert.equal(codiceErrore(() => CO.impostaCalendario(db, ass(), 999, true)), 'NON_TROVATO');
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('il relativo fuori dai turni non ha una riga finché non accende «Partecipo ai turni»', () => {
  const { db, ass, rel, relId, opDelRelativo } = ambiente({ relativo: 'fuori' });
  assert.equal(opDelRelativo(), null);
  assert.equal(codiceErrore(() => P.mieiIncarichi(db, rel(), LUN)), 'FUORI_DAL_CALENDARIO');
  assert.equal(CO.impostaCalendario(db, rel(), relId, false).in_calendario, false, 'spegnere quando è già spento non fa niente');
  const r = CO.impostaCalendario(db, rel(), relId, true);
  assert.equal(r.operatore_creato, true);
  const op = db.prepare('SELECT * FROM operatori WHERE id = ?').get(r.operatore_id);
  assert.deepEqual([op.nome, op.codice, op.posizione, op.in_rotazione], ['Rita Bassi', 'rbassi', 5, 1]);
  assert.equal(P.mieiIncarichi(db, rel(), LUN).nome, 'Rita Bassi');
  void ass;
});

// avvisi di esito

test('avvisi di esito: approvata, rifiutata con la nota, inserita, annullata; uno per richiesta, mai doppi', () => {
  const { db, ass, rel, ops, operatore } = ambiente();
  const o1 = operatore(0);
  const a = AS.segnaAssenzaOperatore(db, o1(), { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  AS.segnaAssenzaOperatore(db, o1(), { data: giorno(1), tipo: 'GIORNO', motivo: 'Ferie', gruppo: a.id });
  AS.segnaAssenzaOperatore(db, o1(), { data: giorno(2), tipo: 'M', motivo: 'Ferie', gruppo: a.id });
  assert.deepEqual(N.notificheNonLette(db, o1()), [], 'finché è in attesa niente avviso');
  AS.decidiRichiesta(db, rel(), a.id, true, 'nota interna per il massimale', true);
  let n = N.notificheNonLette(db, o1());
  assert.equal(n.length, 1, 'tre giorni chiesti insieme = un avviso');
  const d = n[0].dettaglio;
  assert.equal(n[0].tipo, 'richiesta_approvata');
  assert.deepEqual([d.esito, d.data, d.a, d.motivo, d.nota, d.deciso_da_nome, d.deciso_da_livello], ['approvata', LUN, giorno(2), 'Ferie', null, 'Rita Bassi', 'relativo']);
  assert.deepEqual(d.giorni.map((g) => [g.data, g.tipo]), [[LUN, 'GIORNO'], [giorno(1), 'GIORNO'], [giorno(2), 'M']]);
  // rifiutata dall'assoluto con la nota: l'operatore la legge
  const b = AS.segnaAssenzaOperatore(db, o1(), { data: giorno(3), tipo: 'P', motivo: 'Permesso' });
  AS.decidiRichiesta(db, ass(), b.id, false, 'serve la copertura');
  const rif = N.notificheNonLette(db, o1()).find((x) => x.tipo === 'richiesta_rifiutata');
  assert.deepEqual([rif.dettaglio.esito, rif.dettaglio.nota, rif.dettaglio.deciso_da_nome, rif.dettaglio.deciso_da_livello], ['rifiutata', 'serve la copertura', 'Carla Neri', 'assoluto']);
  // inserita a mano su due giorni (il secondo con il gruppo del primo): un avviso solo
  const i1 = AS.assenzaAdmin(db, ass(), { operatore_id: ops[1], data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  AS.assenzaAdmin(db, ass(), { operatore_id: ops[1], data: giorno(1), tipo: 'GIORNO', motivo: 'Ferie', gruppo: i1.id });
  const o2 = operatore(1);
  n = N.notificheNonLette(db, o2());
  assert.deepEqual(n.map((x) => [x.tipo, x.dettaglio.esito, x.dettaglio.giorni.length, x.dettaglio.motivo]), [['assenza_inserita', 'inserita', 2, 'Ferie']]);
  // il gruppo di un altro operatore non vale: diventa un avviso a parte
  const altro = AS.assenzaAdmin(db, ass(), { operatore_id: ops[2], data: LUN, tipo: 'M', gruppo: i1.id });
  assert.equal(altro.gruppo, altro.id);
  // annullata da un coordinatore dopo che l'ha vista: un avviso nuovo
  N.segnaNotificheLette(db, o2(), n.map((x) => x.id));
  AS.annullaAssenza(db, rel(), i1.id);
  n = N.notificheNonLette(db, o2());
  assert.deepEqual(n.map((x) => [x.tipo, x.dettaglio.data, x.dettaglio.stato_prima, x.dettaglio.deciso_da_nome]), [['assenza_annullata', LUN, 'approvata', 'Rita Bassi']]);
  // chi ritira la sua richiesta non riceve avvisi (lo sa già); il coordinamento sì
  const c = AS.segnaAssenzaOperatore(db, o1(), { data: giorno(4), tipo: 'GIORNO', motivo: 'Ferie' });
  const prima = db.prepare('SELECT COUNT(*) n FROM notifiche').get().n;
  AS.annullaAssenza(db, o1(), c.id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notifiche').get().n, prima);
  assert.ok(AS.avvisiNonLetti(db, ass()).some((v) => v.dettaglio.assenza_id === c.id));
  // giorni dello stesso gruppo decisi uno alla volta: finiscono nello stesso avviso finché non è visto
  const e1 = AS.segnaAssenzaOperatore(db, o1(), { data: giorno(7), tipo: 'GIORNO', motivo: 'Ferie' });
  const e2 = AS.segnaAssenzaOperatore(db, o1(), { data: giorno(8), tipo: 'GIORNO', motivo: 'Ferie', gruppo: e1.id });
  AS.decidiRichiesta(db, ass(), e2.id, true, '');
  AS.decidiRichiesta(db, ass(), e1.id, true, '');
  const unite = N.notificheNonLette(db, o1()).filter((x) => x.tipo === 'richiesta_approvata' && x.dettaglio.a === giorno(8));
  assert.equal(unite.length, 1);
  assert.deepEqual([unite[0].dettaglio.data, unite[0].dettaglio.giorni.length], [giorno(7), 2]);
  // mai doppi: la chiave è unica
  const riga = db.prepare("SELECT * FROM notifiche WHERE tipo = 'richiesta_approvata'").get();
  assert.throws(() => db.prepare('INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio, chiave) VALUES (?,?,?,?,?)').run(1, riga.operatore_id, riga.tipo, riga.dettaglio, riga.chiave), /UNIQUE/);
  // ognuno vede e chiude solo i suoi
  assert.ok(N.notificheNonLette(db, o2()).every((x) => db.prepare('SELECT operatore_id FROM notifiche WHERE id = ?').get(x.id).operatore_id === ops[1]));
  assert.equal(N.segnaNotificheLette(db, o2(), [riga.id]).letti, 0);
  // restano anche se il giorno è passato, finché non li vede
  db.prepare("UPDATE notifiche SET dettaglio = json_set(dettaglio, '$.data', '2020-01-06') WHERE tipo NOT LIKE 'sostituzione%'").run();
  assert.equal(N.notificheNonLette(db, o1()).length, 3);
  // nessun dato di salute: c'è solo il motivo scelto dall'operatore, che il server già controlla
  assert.ok(db.prepare("SELECT dettaglio FROM notifiche WHERE tipo NOT LIKE 'sostituzione%'").all().every((x) => !/malatt|visita/i.test(x.dettaglio)));
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('due coordinatori sulla stessa richiesta: il secondo riceve GIA_DECISA con chi e quando, senza doppi effetti', () => {
  const { db, ass, rel, operatore } = ambiente();
  const o1 = operatore(0);
  const r = AS.segnaAssenzaOperatore(db, o1(), { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  AS.decidiRichiesta(db, rel(), r.id, true, '');
  const e = errore(() => AS.decidiRichiesta(db, ass(), r.id, false, 'no'));
  assert.deepEqual([e.codice, e.http], ['GIA_DECISA', 409]);
  assert.deepEqual([e.extra.stato, e.extra.deciso_da_nome, e.extra.deciso_da_livello], ['approvata', 'Rita Bassi', 'relativo']);
  assert.ok(e.extra.deciso_il > Date.now() - 60000);
  assert.match(e.message, /già stata approvata da Rita Bassi \(coordinatore relativo\) (oggi|ieri) alle \d{1,2}:\d{2}/);
  assert.equal(db.prepare('SELECT stato FROM assenze WHERE id = ?').get(r.id).stato, 'approvata');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM registro WHERE azione IN ('assenza_approvata','assenza_rifiutata')").get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notifiche').get().n, 1);
  // ritirata da chi l'aveva fatta, oppure annullata da un coordinatore
  const r2 = AS.segnaAssenzaOperatore(db, o1(), { data: giorno(1), tipo: 'M', motivo: 'Permesso' });
  AS.annullaAssenza(db, o1(), r2.id);
  assert.equal(codiceErrore(() => AS.decidiRichiesta(db, rel(), r2.id, true, '')), 'RICHIESTA_RITIRATA');
  AS.annullaAssenza(db, ass(), r.id);
  const e2 = errore(() => AS.decidiRichiesta(db, rel(), r.id, true, ''));
  assert.deepEqual([e2.codice, e2.extra.stato, e2.extra.deciso_da_nome], ['GIA_DECISA', 'annullata', 'Carla Neri']);
  assert.equal(codiceErrore(() => AS.decidiRichiesta(db, rel(), 99999, true, '')), 'NON_TROVATA');
  // due annullamenti della stessa assenza: il secondo non fa niente
  assert.equal(codiceErrore(() => AS.annullaAssenza(db, rel(), r.id)), 'NON_TROVATA');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifiche WHERE tipo = 'assenza_annullata'").get().n, 1);
});

test('elenchi e registro dicono chi ha deciso: nome e livello', () => {
  const { db, ass, rel, operatore, opDelRelativo } = ambiente();
  const o1 = operatore(0);
  const r = AS.segnaAssenzaOperatore(db, o1(), { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  AS.decidiRichiesta(db, rel(), r.id, true, '');
  const b = AS.segnaAssenzaOperatore(db, o1(), { data: giorno(1), tipo: 'M', motivo: 'Permesso' });
  AS.decidiRichiesta(db, ass(), b.id, false, 'no, scusa');
  const mia = AS.segnaAssenzaOperatore(db, rel(), { data: giorno(2), tipo: 'P', motivo: 'Ferie' });
  const perCoordinatore = AS.elencoAssenze(db, ass(), { da: LUN, a: giorno(4) });
  const approvata = perCoordinatore.find((x) => x.id === r.id);
  assert.deepEqual([approvata.deciso_da_nome, approvata.deciso_da_livello, approvata.del_coordinatore_relativo], ['Rita Bassi', 'relativo', false]);
  assert.ok(approvata.deciso_il > 0);
  assert.equal(perCoordinatore.find((x) => x.id === mia.id).del_coordinatore_relativo, true);
  // anche l'operatore vede chi ha deciso
  const perOperatore = AS.elencoAssenze(db, o1(), { da: LUN, a: giorno(4) });
  assert.deepEqual(perOperatore.map((x) => [x.id, x.deciso_da_nome, x.deciso_da_livello]), [[r.id, 'Rita Bassi', 'relativo'], [b.id, 'Carla Neri', 'assoluto']]);
  // richieste già decise, la più recente per prima
  const decise = AS.richiesteDecise(db, ass());
  assert.deepEqual(decise.map((x) => [x.id, x.esito, x.deciso_da_nome, x.deciso_da_livello]), [[b.id, 'rifiutata', 'Carla Neri', 'assoluto'], [r.id, 'approvata', 'Rita Bassi', 'relativo']]);
  assert.deepEqual(AS.richiesteDecise(db, ass(), 0).length, 2, 'un numero di giorni strano vale 30');
  // registro: nome e livello di chi ha fatto la modifica, anche scritti dentro la riga
  const reg = P.registroModifiche(db, ass()).find((x) => x.azione === 'assenza_approvata');
  assert.deepEqual([reg.nome, reg.livello, reg.login], ['Rita Bassi', 'relativo', 'rbassi']);
  assert.deepEqual(JSON.parse(reg.dettaglio).chi, { nome: 'Rita Bassi', livello: 'relativo' });
  const regOp = P.registroModifiche(db, ass()).find((x) => x.azione === 'assenza_richiesta' && JSON.parse(x.dettaglio).id === r.id);
  assert.deepEqual([regOp.nome, regOp.livello], ['Operatore 1', null]);
  void opDelRelativo;
});

// disattivare, ridare l'accesso

test('disattivare il relativo: sessioni chiuse subito, accesso rifiutato come una password sbagliata, fuori dai turni', () => {
  const { db, ass, rel, relId, lim, opDelRelativo } = ambiente();
  const mio = opDelRelativo();
  const token = rel.token;
  const r = CO.impostaAttivoCoordinatore(db, ass(), relId, false);
  assert.deepEqual([r.attivo, r.uscito_dai_turni], [false, true]);
  assert.equal(A.sessione(db, token), null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessioni WHERE utente_id = ?').get(relId).n, 0);
  const e = errore(() => A.login(db, { login: 'rbassi', password: PW2 }, lim, '5.5.5.5'));
  const e2 = errore(() => A.login(db, { login: 'nessuno', password: PW2 }, lim, '5.5.5.6'));
  assert.deepEqual([e.codice, e.message, e.http], [e2.codice, e2.message, e2.http], 'stessa risposta di un nome sbagliato');
  assert.ok(db.prepare('SELECT 1 FROM utenti WHERE id = ?').get(relId), 'non si cancella');
  assert.equal(db.prepare('SELECT attivo FROM operatori WHERE id = ?').get(mio).attivo, 0);
  // non torna nei turni né ha un nuovo accesso finché è disattivato
  assert.equal(codiceErrore(() => P.impostaAttivo(db, ass(), mio, true)), 'COORDINATORE_DISATTIVATO');
  assert.equal(codiceErrore(() => CO.impostaCalendario(db, ass(), relId, true)), 'COORDINATORE_DISATTIVATO');
  assert.equal(codiceErrore(() => CO.ripristinaAccessoCoordinatore(db, ass(), relId)), 'COORDINATORE_DISATTIVATO');
  // l'assoluto non si disattiva
  assert.equal(codiceErrore(() => CO.impostaAttivoCoordinatore(db, ass(), ass().utente_id, false)), 'COORDINATORE_ASSOLUTO');
  assert.equal(codiceErrore(() => CO.impostaAttivoCoordinatore(db, ass(), relId, 'no')), 'DATI_NON_VALIDI');
  // riattivato entra di nuovo, ma resta fuori dai turni finché non li riaccende
  assert.equal(CO.impostaAttivoCoordinatore(db, ass(), relId, true).in_calendario, false);
  const dopo = A.login(db, { login: 'rbassi', password: PW2 }, lim, '5.5.5.7');
  assert.equal(dopo.ruolo, 'admin');
  assert.equal(db.prepare('SELECT attivo FROM operatori WHERE id = ?').get(mio).attivo, 0);
  // anche se una sessione restasse nel database, un coordinatore disattivato non passa
  db.prepare('UPDATE utenti SET attivo = 0 WHERE id = ?').run(relId);
  assert.equal(A.sessione(db, dopo.token), null);
  db.prepare('UPDATE utenti SET attivo = 1 WHERE id = ?').run(relId);
  // con un altro relativo attivo non si riattiva
  CO.impostaAttivoCoordinatore(db, ass(), relId, false);
  A.registraOperatore(db, CO.invitaCoordinatore(db, ass(), { nome: 'Nuova Persona' }).codice, PW2);
  assert.equal(codiceErrore(() => CO.impostaAttivoCoordinatore(db, ass(), relId, true)), 'LIMITE_COORDINATORI');
  const elenco = CO.elencoCoordinatori(db, ass());
  assert.deepEqual(elenco.coordinatori.map((c) => [c.nome, c.livello, c.attivo, c.io]), [['Carla Neri', 'assoluto', true, true], ['Nuova Persona', 'relativo', true, false], ['Rita Bassi', 'relativo', false, false]]);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('ridare l\'accesso al relativo: nuova password e nuova verifica a due passaggi, sessioni chiuse, mai con un invito da operatore', () => {
  const { db, ass, rel, relId, lim, opDelRelativo } = ambiente();
  const token = rel.token;
  const vecchio = CO.ripristinaAccessoCoordinatore(db, ass(), relId);
  const r = CO.ripristinaAccessoCoordinatore(db, ass(), relId);
  assert.equal(r.login, 'rbassi');
  assert.equal(codiceErrore(() => A.registraOperatore(db, vecchio.codice, 'TramontoVerde-Lago58')), 'INVITO_NON_VALIDO', 'vale solo l\'ultimo');
  assert.ok(A.sessione(db, token), 'finché non usa il codice la sessione resta');
  assert.deepEqual(A.registraOperatore(db, r.codice, 'TramontoVerde-Lago58'), { reimpostato: true, coordinatore: true, livello: 'relativo', login: 'rbassi' });
  assert.equal(A.sessione(db, token), null);
  assert.equal(codiceErrore(() => A.login(db, { login: 'rbassi', password: PW2 }, lim, '6.6.6.6')), 'CREDENZIALI_ERRATE');
  assert.equal(A.login(db, { login: 'rbassi', password: 'TramontoVerde-Lago58' }, lim, '6.6.6.7').mfa, 'da_configurare');
  assert.equal(codiceErrore(() => A.registraOperatore(db, r.codice, 'TramontoVerde-Lago59')), 'INVITO_NON_VALIDO', 'monouso');
  // un invito da operatore per la sua riga non tocca il suo account, anche se qualcuno lo scrive nel database
  db.prepare('INSERT INTO inviti(codice_hash, operatore_id, scade_il, creato_da) VALUES (?,?,?,?)').run(sha256('AAAABBBBCCCCDDDD'), opDelRelativo(), Date.now() + 1e6, 1);
  assert.equal(codiceErrore(() => A.registraOperatore(db, 'AAAA-BBBB-CCCC-DDDD', 'Ciliegia-Rossa-8812')), 'INVITO_NON_VALIDO');
  assert.equal(A.login(db, { login: 'rbassi', password: 'TramontoVerde-Lago58' }, lim, '6.6.6.8').ruolo, 'admin');
});

// operatori, configurazione, Excel

test('pagina operatori: la riga del relativo è segnata e non riceve inviti da operatore; i codici non rubano i nomi utente', () => {
  const { db, ass, ops, opDelRelativo, assolutoId } = ambiente();
  const mio = opDelRelativo();
  const lista = P.elencoOperatori(db, ass());
  assert.equal(lista.find((o) => o.id === mio).coordinatore, 'relativo');
  assert.equal(lista.find((o) => o.id === mio).registrato, 1);
  assert.equal(lista.find((o) => o.id === ops[0]).coordinatore, null);
  assert.equal(codiceErrore(() => A.creaInvito(db, assolutoId, mio)), 'COORDINATORE_COLLEGATO');
  assert.equal(codiceErrore(() => A.creaInvito(db, assolutoId, mio, true)), 'COORDINATORE_COLLEGATO');
  assert.equal(codiceErrore(() => P.creaOperatore(db, ass(), { nome: 'Copia', codice: 'coordinatrice' })), 'CODICE_USATO');
  assert.equal(codiceErrore(() => P.aggiornaOperatore(db, ass(), ops[3], { nome: 'Operatore 4', codice: 'coordinatrice' })), 'CODICE_USATO');
});

test('togli tutto e ripristina con il relativo nei turni: la sua riga resta collegata e il relativo non si dà assenze con un file', () => {
  const { db, ass, rel, relId, operatore, opDelRelativo } = ambiente();
  const mio = opDelRelativo();
  P.impostaCella(db, ass(), { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: mio, tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  const o1 = operatore(0);
  const r = AS.segnaAssenzaOperatore(db, o1(), { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  AS.decidiRichiesta(db, rel(), r.id, true, '');
  const file = copia(CF.salvaConfigurazione(db, ass()));
  // togli tutto (lo fa il relativo): gli operatori spariscono, la sua riga no, e lui resta dentro
  const t = CF.svuota(db, rel(), { conferma: 'TOGLI TUTTO' });
  assert.equal(t.tolto.operatori, 4);
  assert.deepEqual(db.prepare('SELECT id FROM operatori').all().map((x) => x.id), [mio]);
  assert.equal(db.prepare('SELECT operatore_id FROM utenti WHERE id = ?').get(relId).operatore_id, mio);
  assert.ok(rel());
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, 0);
  // ripristina (sempre il relativo): torna tutto, collegamento compreso, e chi aveva deciso resta lo stesso
  const ant = CF.anteprima(db, rel(), file);
  assert.deepEqual([ant.coordinatori_nei_turni, ant.serve_assoluto, ant.operatori_che_spariscono], [[{ nome: 'Rita Bassi', resta: true }], false, []]);
  CF.ripristina(db, rel(), { file, conferma: 'RIPRISTINA' });
  assert.equal(P.mieiIncarichi(db, rel(), LUN).giorni[0].incarichi[0].tipo, 'RECEPTION');
  assert.equal(db.prepare('SELECT deciso_da FROM assenze WHERE id = ?').get(r.id).deciso_da, relId, 'dopo «togli tutto» non si sa più chi aveva deciso: risulta chi ripristina');
  // un file che dà al relativo un'assenza approvata che non ha: lui non lo può usare, l'assoluto sì
  const furbo = copia(file);
  furbo.contenuto.assenze.push({ id: 99999, operatore_id: mio, data: giorno(3), tipo: 'GIORNO', stato: 'approvata', oltre_massimale: 0, motivazione: null, origine: 'admin', creato_il: 1, deciso: 1, deciso_il: 1, motivo: 'Ferie', gruppo: null });
  rifaiControllo(furbo);
  const prima = JSON.stringify(CF.contenutoAttuale(db));
  assert.equal(CF.anteprima(db, rel(), furbo).serve_assoluto, true);
  assert.equal(codiceErrore(() => CF.ripristina(db, rel(), { file: furbo, conferma: 'RIPRISTINA' })), 'SOLO_COORDINATORE_ASSOLUTO');
  assert.equal(JSON.stringify(CF.contenutoAttuale(db)), prima, 'non è cambiato niente');
  CF.ripristina(db, ass(), { file: furbo, conferma: 'RIPRISTINA' });
  assert.equal(db.prepare('SELECT stato FROM assenze WHERE id = 99999').get().stato, 'approvata');
  // ora che ce l'ha, ripristinare lo stesso file non gli dà niente di nuovo: lo può fare anche lui
  assert.equal(CF.anteprima(db, rel(), furbo).serve_assoluto, false);
  assert.doesNotThrow(() => CF.ripristina(db, rel(), { file: furbo, conferma: 'RIPRISTINA' }));
  // un file dove il suo numero è di un'altra persona: esce dai turni, non diventa quell'altra persona
  const altro = copia(file);
  altro.contenuto.operatori.find((o) => o.id === mio).codice = 'altrapersona';
  rifaiControllo(altro);
  assert.deepEqual(CF.anteprima(db, ass(), altro).coordinatori_nei_turni, [{ nome: 'Rita Bassi', resta: false }]);
  const r2 = CF.ripristina(db, ass(), { file: altro, conferma: 'RIPRISTINA' });
  assert.deepEqual(r2.coordinatori_usciti_dai_turni, ['Rita Bassi']);
  assert.equal(db.prepare('SELECT operatore_id FROM utenti WHERE id = ?').get(relId).operatore_id, null);
  assert.ok(rel(), 'resta coordinatore');
  assert.equal(codiceErrore(() => P.mieiIncarichi(db, rel(), LUN)), 'FUORI_DAL_CALENDARIO');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('ripristinare lo stesso file non cambia chi ha deciso le assenze', () => {
  const { db, ass, rel, operatore } = ambiente();
  const o1 = operatore(0);
  const r = AS.segnaAssenzaOperatore(db, o1(), { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  AS.decidiRichiesta(db, rel(), r.id, true, '');
  const file = copia(CF.salvaConfigurazione(db, ass()));
  CF.ripristina(db, ass(), { file, conferma: 'RIPRISTINA' });
  assert.equal(AS.elencoAssenze(db, ass(), { da: LUN, a: LUN })[0].deciso_da_nome, 'Rita Bassi');
});

test('Excel con il relativo nei turni: la sua riga resta sua e i codici nuovi non prendono il nome utente di un coordinatore', () => {
  const { db, ass, relId, opDelRelativo } = ambiente({ nOp: 2 });
  const mio = opDelRelativo();
  P.impostaCella(db, ass(), { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: mio, tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  const xlsx = X.esporta(db);
  assert.equal(X.importa(db, ass(), xlsx).differenze.length, 0);
  assert.equal(db.prepare('SELECT operatore_id FROM utenti WHERE id = ?').get(relId).operatore_id, mio);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assegnazioni WHERE operatore_id = ?').get(mio).n, 1);
  // un coordinatore con nome utente «op9» e un file con «OPERATORE 9»: il nuovo operatore prende un altro codice
  CO.impostaAttivoCoordinatore(db, ass(), relId, false);
  A.registraOperatore(db, CO.invitaCoordinatore(db, ass(), { nome: 'Nove Nove', login: 'op9' }).codice, PW2);
  const celle = new Map([['A8', 'OPERATORE 9'], ['B8', 'RECEPTION 1']]);
  X.importa(db, ass(), X.costruisciXlsx([{ nome: 'SETT. TIPO 1', celle }]));
  const nuovo = db.prepare("SELECT codice FROM operatori WHERE nome = 'Operatore 9'").get();
  assert.ok(nuovo && nuovo.codice !== 'op9', `codice ${nuovo?.codice}`);
  const id = db.prepare("SELECT id FROM operatori WHERE nome = 'Operatore 9'").get().id;
  assert.equal(A.registraOperatore(db, A.creaInvito(db, 1, id), PW).login, nuovo.codice, 'si registra senza conflitti');
});

test('nomi lunghi o con caratteri strani per i coordinatori', () => {
  const { db, ass, assolutoId } = ambiente({ relativo: null });
  const strano = '<img src=x onerror=alert(1)> "Ànna" & \'Bì\' 😀';
  const inv = CO.invitaCoordinatore(db, ass(), { nome: `  ${strano}  ` });
  assert.match(inv.login, /^[a-z0-9._-]{3,40}$/);
  A.registraOperatore(db, inv.codice, PW2);
  assert.equal(CO.elencoCoordinatori(db, ass()).coordinatori.find((c) => c.livello === 'relativo').nome, strano, 'il nome si salva com\'è (lo mostra la pagina come testo)');
  assert.equal(codiceErrore(() => CO.invitaCoordinatore(db, ass(), { nome: 'x'.repeat(81) })), 'DATI_NON_VALIDI');
  for (const nome of [' ', ['Anna'], { a: 1 }, 5, null]) assert.equal(codiceErrore(() => CO.rinominaCoordinatore(db, ass(), assolutoId, { nome })), 'DATI_NON_VALIDI', JSON.stringify(nome));
  assert.equal(CO.rinominaCoordinatore(db, ass(), assolutoId, { nome: 'A'.repeat(80) }).nome.length, 80);
  for (const n of ['😀😀', 'Al', 'Ö', '   ']) assert.match(CO.loginDaNome(n), /^[a-z0-9._-]{3,40}$/, n);
  assert.equal(CO.loginDaNome('Maria De Luca'), 'mluca');
});

test('promozione: un operatore con il suo accesso diventa coordinatore relativo, con lo stesso nome utente e la stessa password', () => {
  const { db, lim, ass, ops, operatore, entra } = ambiente({ relativo: null });
  const op = operatore(0);
  operatore(1);
  // chi non ha ancora l'accesso si invita da «Coordinatori»
  assert.equal(codiceErrore(() => CO.promuoviOperatore(db, ass(), ops[3])), 'SENZA_ACCESSO');
  const r = CO.promuoviOperatore(db, ass(), ops[0]);
  assert.equal(r.login, 'op1');
  assert.ok(!op(), 'chi era dentro da operatore deve rientrare');
  assert.deepEqual({ ...db.prepare("SELECT ruolo, livello, nome, operatore_id FROM utenti WHERE login = 'op1'").get() },
    { ruolo: 'admin', livello: 'relativo', nome: 'Operatore 1', operatore_id: ops[0] });
  // rientra con la stessa password e deve attivare la verifica a due passaggi
  assert.equal(A.login(db, { login: 'op1', password: PW }, lim, '3.3.3.3').mfa, 'da_configurare');
  const nuovo = entra('op1');
  assert.equal(nuovo().livello, 'relativo');
  assert.ok(nuovo().in_calendario, 'resta nei turni');
  // un secondo relativo no, e il relativo non può promuovere nessuno
  assert.equal(codiceErrore(() => CO.promuoviOperatore(db, ass(), ops[1])), 'LIMITE_COORDINATORI');
  assert.equal(codiceErrore(() => CO.promuoviOperatore(db, nuovo(), ops[1])), 'SOLO_COORDINATORE_ASSOLUTO');
  assert.equal(codiceErrore(() => CO.promuoviOperatore(db, ass(), ops[0])), 'GIA_COORDINATORE');
  assert.ok(db.prepare("SELECT 1 FROM registro WHERE azione = 'operatore_promosso'").get());
});
