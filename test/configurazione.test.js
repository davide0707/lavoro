'use strict';
// salvare, togliere e ripristinare la configurazione
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { apri, verificaRegistro } = require('../src/db');
const A = require('../src/servizi/accesso');
const AS = require('../src/servizi/assenze');
const P = require('../src/servizi/programma');
const CH = require('../src/servizi/chiusure');
const CF = require('../src/servizi/configurazione');
const { LimitatoreTentativi, codiceTotp, sha256 } = require('../src/sicurezza');
const { lunediDi, aggiungiGiorni } = require('../src/domain/ciclo');
const { oggi } = require('../src/domain/oggi');

const PW = 'ViolinoRosso4719';
const codiceErrore = (fn) => { try { fn(); } catch (e) { return e.codice; } return null; };

// ambiente con dati veri dentro: 4 operatori (2 registrati), griglia, chiusura, assenze di ogni stato, una decisione con sostituto
function ambiente({ file = null } = {}) {
  const db = apri(file ?? ':memory:');
  const adminId = A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi(1000);
  const l = A.login(db, { login: 'coordinatrice', password: PW }, lim, '1.1.1.1');
  const m = A.iniziaMfa(db, A.sessione(db, l.token));
  A.confermaMfa(db, A.sessione(db, l.token), codiceTotp(m.segreto), lim, '1.1.1.1');
  const admin = A.sessione(db, l.token);
  const ops = [1, 2, 3, 4].map((i) => P.creaOperatore(db, admin, { nome: `Op ${i}`, codice: `op${i}`, posizione: i }).id);
  const operatore = (i) => {
    A.registraOperatore(db, A.creaInvito(db, adminId, ops[i]), PW);
    return A.sessione(db, A.login(db, { login: `op${i + 1}`, password: PW }, lim, '2.2.2.2').token);
  };
  const lun = aggiungiGiorni(lunediDi(oggi()), 7);
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun, massimale_assenti: 2, tetto_ore_verde: 4 });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 1, fascia: 'M', operatore_id: ops[1], tipo: 'VERDE', etichetta: 'VERDE', ore: 3 });
  P.impostaCella(db, admin, { settimana_tipo: 2, giorno: 2, fascia: 'P', operatore_id: ops[2], tipo: 'SPORTELLO', etichetta: 'Comune "A" & B' });
  CH.aggiungiChiusura(db, admin, { data: aggiungiGiorni(lun, 15), motivo: 'Ponte' });
  const o1 = operatore(0), o2 = operatore(1);
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: lun, tipo: 'GIORNO', motivo: 'Ferie' });
  const pr = P.proposteGiorno(db, admin, lun);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: ops[2] }] });
  const rifiutata = AS.segnaAssenzaOperatore(db, o2, { data: aggiungiGiorni(lun, 2), tipo: 'M', motivo: 'Permesso' }).id;
  AS.decidiRichiesta(db, admin, rifiutata, false, 'serve la copertura');
  AS.segnaAssenzaOperatore(db, o2, { data: aggiungiGiorni(lun, 3), tipo: 'GIORNO', motivo: 'Ferie' });   // resta in attesa
  return { db, admin, adminId, ops, operatore, o1, o2, lim, lun };
}

// dopo aver cambiato il contenuto di un file bisogna rifare il controllo, altrimenti verrebbe rifiutato per quello
const rifaiControllo = (file) => { file.controllo = sha256(JSON.stringify(file.contenuto)); return file; };
const copia = (x) => JSON.parse(JSON.stringify(x));
const stato = (db) => JSON.stringify(CF.contenutoAttuale(db));

test('salvare: il file ha tutto quello che serve e niente di segreto', () => {
  const { db, admin, ops } = ambiente();
  const file = CF.salvaConfigurazione(db, admin);
  assert.deepEqual([file.formato, file.versione], ['turni-ufficio-configurazione', 1]);
  assert.deepEqual(Object.keys(file.contenuto).sort(), ['assegnazioni', 'assenze', 'chiusure', 'conteggi', 'coperture', 'impostazioni', 'operatori', 'sostituzioni']);
  assert.equal(file.contenuto.operatori.length, 4);
  assert.equal(file.contenuto.assegnazioni.length, 3);
  assert.equal(file.contenuto.assenze.length, 3);
  assert.deepEqual([file.contenuto.coperture.length, file.contenuto.sostituzioni.length, file.contenuto.chiusure.length], [1, 1, 1]);
  assert.equal(file.contenuto.impostazioni.massimale_assenti, 2);
  // niente password, chiavi della verifica, sessioni, inviti né registro
  const testo = JSON.stringify(file);
  for (const vietato of ['scrypt$', 'pw_hash', 'totp', 'token_hash', 'csrf', 'codice_hash', 'registro', 'sessioni', 'hash_prec']) assert.ok(!testo.includes(vietato), `nel file c'è «${vietato}»`);
  assert.doesNotMatch(testo, /ViolinoRosso/);
  assert.doesNotThrow(() => CF.validaFile(copia(file)), 'un file appena salvato va sempre bene');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM registro WHERE azione = 'configurazione_salvata'").get().n, 1);
  assert.equal(codiceErrore(() => CF.salvaConfigurazione(db, { ruolo: 'operatore', operatore_id: ops[0] })), 'NON_AUTORIZZATO');
});

test('ripristinare: si torna esattamente alla configurazione salvata e gli account giusti restano', () => {
  const { db, admin, ops, lim } = ambiente();
  const file = copia(CF.salvaConfigurazione(db, admin));
  const prima = stato(db);
  // cambio molte cose: un operatore nuovo, un altro tolto, griglia, assenze, impostazioni, chiusura
  const nuovo = P.creaOperatore(db, admin, { nome: 'Nuovo', codice: 'nuovo', posizione: 9 }).id;
  P.impostaCella(db, admin, { settimana_tipo: 3, giorno: 4, fascia: 'M', operatore_id: nuovo, tipo: 'VERDE', etichetta: 'VERDE', ore: 2 });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: '' });
  P.aggiornaImpostazioni(db, admin, { massimale_assenti: 7 });
  P.impostaAttivo(db, admin, ops[3], false);
  db.prepare("DELETE FROM assenze WHERE stato = 'in_attesa_admin'").run();
  assert.notEqual(stato(db), prima);
  assert.equal(codiceErrore(() => CF.ripristina(db, admin, { file, conferma: 'sì' })), 'CONFERMA_MANCANTE');
  assert.notEqual(stato(db), prima, 'senza la frase non cambia niente');
  const anteprima = CF.anteprima(db, admin, file);
  assert.deepEqual(anteprima.operatori_che_spariscono, ['Nuovo']);
  assert.equal(anteprima.nel_file.operatori, 4);
  const r = CF.ripristina(db, admin, { file, conferma: 'RIPRISTINA' });
  assert.equal(r.ok, true);
  assert.equal(stato(db), prima, 'identico a com\'era');
  // gli account di chi c'era prima funzionano ancora, quello dell'operatore sparito no (non ne aveva)
  assert.doesNotThrow(() => A.login(db, { login: 'op1', password: PW }, lim, '3.3.3.3'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori WHERE codice = ?').get('nuovo').n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM registro WHERE azione = 'configurazione_ripristinata'").get().n, 1);
  assert.deepEqual(verificaRegistro(db), { ok: true });
  // la coordinatrice è sempre rimasta dentro
  assert.equal(A.sessione(db, null), null);
  assert.ok(db.prepare("SELECT 1 FROM utenti WHERE login = 'coordinatrice'").get());
  // e la griglia dei cambiamenti racconta il ripristino
  assert.ok(db.prepare("SELECT COUNT(*) n FROM storico_griglia WHERE origine = 'importazione'").get().n >= 1);
});

test('ripristinare: se il codice di un operatore è diverso, il suo account non vale più (serve un nuovo invito)', () => {
  const { db, admin, lim } = ambiente();
  const file = copia(CF.salvaConfigurazione(db, admin));
  file.contenuto.operatori.find((o) => o.codice === 'op1').codice = 'rinominato';
  CF.ripristina(db, admin, { file: rifaiControllo(file), conferma: 'RIPRISTINA' });
  assert.equal(codiceErrore(() => A.login(db, { login: 'op1', password: PW }, lim, '4.4.4.4')), 'CREDENZIALI_ERRATE');
  assert.doesNotThrow(() => A.login(db, { login: 'op2', password: PW }, lim, '4.4.4.5'));
});

test('togliere tutto: serve la frase, resta la coordinatrice e il registro, spariscono gli account degli operatori', () => {
  const { db, admin, adminId, lim } = ambiente();
  const registroPrima = db.prepare('SELECT COUNT(*) n FROM registro').get().n;
  assert.equal(codiceErrore(() => CF.svuota(db, admin, { conferma: 'ok' })), 'CONFERMA_MANCANTE');
  assert.equal(codiceErrore(() => CF.svuota(db, admin, {})), 'CONFERMA_MANCANTE');
  assert.equal(codiceErrore(() => CF.svuota(db, { ruolo: 'operatore', operatore_id: 1 }, { conferma: 'TOGLI TUTTO' })), 'NON_AUTORIZZATO');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 4);
  const r = CF.svuota(db, admin, { conferma: 'TOGLI TUTTO' });
  assert.deepEqual([r.tolto.operatori, r.tolto.incarichi, r.tolto.assenze, r.tolto.decisioni, r.tolto.sostituzioni], [4, 3, 3, 1, 1]);
  for (const t of ['operatori', 'assegnazioni', 'assenze', 'coperture', 'sostituzioni', 'conteggi', 'chiusure', 'notifiche', 'avvisi', 'proposte', 'inviti', 'storico_griglia']) {
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0, t);
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM utenti WHERE ruolo = 'operatore'").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessioni WHERE utente_id <> ?').get(adminId).n, 0);
  assert.equal(codiceErrore(() => A.login(db, { login: 'op1', password: PW }, lim, '5.5.5.5')), 'CREDENZIALI_ERRATE');
  // la coordinatrice e il registro ci sono ancora (anzi, il registro ha una riga in più)
  assert.ok(db.prepare("SELECT 1 FROM utenti WHERE login = 'coordinatrice'").get());
  assert.ok(db.prepare('SELECT COUNT(*) n FROM registro').get().n > registroPrima);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM registro WHERE azione = 'dati_svuotati'").get().n, 1);
  assert.deepEqual(verificaRegistro(db), { ok: true });
  // le impostazioni restano, a meno che si chieda di riportarle ai valori iniziali
  assert.equal(P.aggiornaImpostazioni(db, admin, { massimale_assenti: 2 }).massimale_assenti, 2);
  CF.svuota(db, admin, { conferma: 'TOGLI TUTTO', impostazioni: true });
  assert.equal(db.prepare("SELECT valore FROM impostazioni WHERE chiave = 'massimale_assenti'").get().valore, '3');
  // si può ricominciare a lavorare
  assert.ok(P.creaOperatore(db, admin, { nome: 'Dopo', codice: 'dopo', posizione: 1 }).id);
});

test('togliere tutto e poi ripristinare il file salvato prima: tutto torna com\'era (tranne gli account degli operatori)', () => {
  const { db, admin } = ambiente();
  const file = copia(CF.salvaConfigurazione(db, admin));
  const prima = stato(db);
  CF.svuota(db, admin, { conferma: 'TOGLI TUTTO' });
  assert.notEqual(stato(db), prima);
  CF.ripristina(db, admin, { file, conferma: 'RIPRISTINA' });
  assert.equal(stato(db), prima);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM utenti WHERE ruolo = 'operatore'").get().n, 0, 'gli operatori vanno invitati di nuovo');
  // dopo il ripristino il programma funziona: proposte, riepilogo e controlli della griglia
  const lun = file.contenuto.impostazioni.ancora_ciclo;
  assert.doesNotThrow(() => P.proposteGiorno(db, admin, lun));
  assert.doesNotThrow(() => P.controlliGriglia(db, admin));
  assert.doesNotThrow(() => require('../src/servizi/riepilogo').riepilogoMensile(db, admin, lun.slice(0, 7)));
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('un file rovinato o sbagliato viene rifiutato con un errore chiaro e non cambia niente', () => {
  const { db, admin, lun } = ambiente();
  const buono = copia(CF.salvaConfigurazione(db, admin));
  const prima = stato(db);
  const guasti = {
    'non è un oggetto': () => 'testo',
    'formato diverso': () => ({ ...buono, formato: 'altro' }),
    'versione sconosciuta': () => ({ ...buono, versione: 99 }),
    'controllo che non torna': () => ({ ...buono, controllo: 'a'.repeat(64) }),
    'contenuto modificato a mano': () => { const f = copia(buono); f.contenuto.operatori[0].nome = 'Hackerato'; return f; },
    'sezione in più': () => { const f = copia(buono); f.contenuto.password = 'x'; return rifaiControllo(f); },
    'sezione mancante': () => { const f = copia(buono); delete f.contenuto.conteggi; return rifaiControllo(f); },
    'campo sconosciuto in un operatore': () => { const f = copia(buono); f.contenuto.operatori[0].ruolo = 'admin'; return rifaiControllo(f); },
    'operatore ripetuto': () => { const f = copia(buono); f.contenuto.operatori.push({ ...f.contenuto.operatori[0] }); return rifaiControllo(f); },
    'codice non valido': () => { const f = copia(buono); f.contenuto.operatori[0].codice = "x'; DROP TABLE operatori;--"; return rifaiControllo(f); },
    'nome troppo lungo': () => { const f = copia(buono); f.contenuto.operatori[0].nome = 'x'.repeat(500); return rifaiControllo(f); },
    'incarico di un operatore che non c\'è': () => { const f = copia(buono); f.contenuto.assegnazioni[0].operatore_id = 999; return rifaiControllo(f); },
    'tipo di incarico sconosciuto': () => { const f = copia(buono); f.contenuto.assegnazioni[0].tipo = 'HACK'; return rifaiControllo(f); },
    'ore non a mezz\'ore': () => { const f = copia(buono); f.contenuto.assegnazioni[1].ore = 0.3; return rifaiControllo(f); },
    'ore negative': () => { const f = copia(buono); f.contenuto.assegnazioni[1].ore = -2; return rifaiControllo(f); },
    'settimana tipo 4': () => { const f = copia(buono); f.contenuto.assegnazioni[0].settimana_tipo = 4; return rifaiControllo(f); },
    'stessa cella due volte': () => { const f = copia(buono); f.contenuto.assegnazioni.push({ ...f.contenuto.assegnazioni[0] }); return rifaiControllo(f); },
    'data inesistente': () => { const f = copia(buono); f.contenuto.assenze[0].data = '2026-02-30'; return rifaiControllo(f); },
    'data in un altro formato': () => { const f = copia(buono); f.contenuto.chiusure[0].data = '24/12/2026'; return rifaiControllo(f); },
    'assenza di un operatore che non c\'è': () => { const f = copia(buono); f.contenuto.assenze[0].operatore_id = 999; return rifaiControllo(f); },
    'stato di un\'assenza sconosciuto': () => { const f = copia(buono); f.contenuto.assenze[0].stato = 'ok'; return rifaiControllo(f); },
    'gruppo che non esiste': () => { const f = copia(buono); f.contenuto.assenze[0].gruppo = 99999; return rifaiControllo(f); },
    'sostituzione con decisione inesistente': () => { const f = copia(buono); f.contenuto.sostituzioni[0].copertura_id = 99999; return rifaiControllo(f); },
    'impostazione sconosciuta': () => { const f = copia(buono); f.contenuto.impostazioni.admin = true; return rifaiControllo(f); },
    'impostazione fuori misura': () => { const f = copia(buono); f.contenuto.impostazioni.massimale_assenti = 9999; return rifaiControllo(f); },
    'inizio ciclo non di lunedì': () => { const f = copia(buono); f.contenuto.impostazioni.ancora_ciclo = aggiungiGiorni(lun, 1); return rifaiControllo(f); },
    'troppe voci': () => { const f = copia(buono); f.contenuto.chiusure = Array.from({ length: 5001 }, (_, i) => ({ data: aggiungiGiorni('2027-01-01', i), motivo: 'x' })); return rifaiControllo(f); },
    'elenco al posto di un oggetto': () => { const f = copia(buono); f.contenuto.operatori = {}; return rifaiControllo(f); },
    'testo al posto di un numero': () => { const f = copia(buono); f.contenuto.conteggi.push({ operatore_id: '1', ciclo: 0, verde_ore: 0, rosso: 0, reception: 0, extra_ore: 0 }); return rifaiControllo(f); },
  };
  for (const [nome, crea] of Object.entries(guasti)) {
    assert.equal(codiceErrore(() => CF.ripristina(db, admin, { file: crea(), conferma: 'RIPRISTINA' })), 'FILE_NON_VALIDO', nome);
    assert.equal(codiceErrore(() => CF.anteprima(db, admin, crea())), 'FILE_NON_VALIDO', `anteprima: ${nome}`);
    assert.equal(stato(db), prima, `${nome}: i dati non devono cambiare`);
  }
  // __proto__ e simili non fanno danni
  const proto = JSON.parse('{"formato":"turni-ufficio-configurazione","versione":1,"creato_il":1,"controllo":"x","__proto__":{"x":1},"contenuto":{"__proto__":{"y":2}}}');
  assert.equal(codiceErrore(() => CF.ripristina(db, admin, { file: proto, conferma: 'RIPRISTINA' })), 'FILE_NON_VALIDO');
  assert.equal(({}).y, undefined);
  assert.equal(stato(db), prima);
});

test('un errore a metà del ripristino non lascia i dati a metà (o tutto o niente)', () => {
  const { db, admin } = ambiente();
  const file = copia(CF.salvaConfigurazione(db, admin));
  const prima = stato(db);
  // due operatori con lo stesso codice (in maiuscolo e minuscolo): il controllo del file lo vede subito
  file.contenuto.operatori[1].codice = 'OP1';
  assert.equal(codiceErrore(() => CF.ripristina(db, admin, { file: rifaiControllo(file), conferma: 'RIPRISTINA' })), 'FILE_NON_VALIDO');
  assert.equal(stato(db), prima);
  // un guasto vero dentro la transazione (per esempio il disco): simulo un errore all'ultimo passo e controllo che tutto torni indietro
  const buono = copia(CF.salvaConfigurazione(db, admin));
  buono.contenuto.assegnazioni.length = 1;
  rifaiControllo(buono);
  db.exec("CREATE TRIGGER guasto BEFORE INSERT ON conteggi BEGIN SELECT RAISE(ABORT, 'guasto simulato'); END;");
  buono.contenuto.conteggi.push({ operatore_id: buono.contenuto.operatori[0].id, ciclo: 0, verde_ore: 1, rosso: 0, reception: 0, extra_ore: 0 });
  rifaiControllo(buono);
  assert.throws(() => CF.ripristina(db, admin, { file: buono, conferma: 'RIPRISTINA' }), /guasto simulato/);
  db.exec('DROP TRIGGER guasto');
  assert.equal(stato(db), prima, 'dopo un errore i dati sono quelli di prima');
  assert.deepEqual(verificaRegistro(db), { ok: true });
});

test('copia di sicurezza: prima di togliere o ripristinare si salva un file che si può rimettere', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turni-conf-'));
  try {
    const { db, admin } = ambiente({ file: path.join(dir, 'prova.sqlite') });
    const prima = stato(db);
    const r = CF.svuota(db, admin, { conferma: 'TOGLI TUTTO' }, { cartellaBackup: path.join(dir, 'copie') });
    assert.equal(r.copia.length, 2);
    assert.ok(r.copia.some((n) => n.endsWith('.json')) && r.copia.some((n) => n.endsWith('.sqlite')));
    assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 0);
    // il file json della copia si rimette con il ripristino e restituisce tutto
    const json = JSON.parse(fs.readFileSync(path.join(dir, 'copie', r.copia.find((n) => n.endsWith('.json'))), 'utf8'));
    CF.ripristina(db, admin, { file: json, conferma: 'RIPRISTINA' }, { cartellaBackup: path.join(dir, 'copie') });
    assert.equal(stato(db), prima);
    assert.equal(fs.readdirSync(path.join(dir, 'copie')).length, 4, 'anche il ripristino ha fatto la sua copia');
    // se la copia non riesce, non si cambia niente
    fs.writeFileSync(path.join(dir, 'file-non-cartella'), 'x');
    assert.equal(codiceErrore(() => CF.svuota(db, admin, { conferma: 'TOGLI TUTTO' }, { cartellaBackup: path.join(dir, 'file-non-cartella', 'sotto') })), 'COPIA_NON_RIUSCITA');
    assert.equal(stato(db), prima);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
