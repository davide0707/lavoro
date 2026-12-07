'use strict';

const S = require('../sicurezza');
const { ErroreApp } = require('../errori');
const { trans, registra } = require('../db');
const { DURATA_INVITO, entraNeiTurni } = require('./accesso');
const { cambiaAttivo } = require('./programma');
const { MAX_COORDINATORI_RELATIVI, richiediAdmin, richiediAssoluto, livelloDi, soloAssoluto } = require('./ruoli');

// Gestione dei coordinatori: solo l'assoluto invita il relativo, lo disattiva o lo riattiva, gli ridà l'accesso.
// «Partecipo ai turni» lo può cambiare il relativo per sé e l'assoluto per lui. Un coordinatore non si cancella mai.

const CALENDARI = ['fuori', 'nuovo', 'esistente'];
const relativiAttivi = (db, tranne = null) => db.prepare("SELECT id, COALESCE(nome, login) AS nome FROM utenti WHERE ruolo = 'admin' AND livello = 'relativo' AND attivo = 1 AND id IS NOT ?").all(tranne);

function limiteRaggiunto(attivi) {
  const nomi = attivi.map((x) => x.nome).join(', ');
  return new ErroreApp('LIMITE_COORDINATORI', MAX_COORDINATORI_RELATIVI === 1
    ? `C'è già un coordinatore relativo attivo (${nomi}). Se vuoi cambiarlo, prima disattivalo.`
    : `Ci sono già ${attivi.length} coordinatori relativi attivi (${nomi}), il massimo. Se vuoi cambiarne uno, prima disattivalo.`, 409, { massimo: MAX_COORDINATORI_RELATIVI, attivi: attivi.map((x) => x.nome) });
}

// i coordinatori con quello che serve alla pagina, più gli inviti non ancora usati
function elencoCoordinatori(db, sess) {
  richiediAssoluto(db, sess);
  const adesso = Date.now();
  const coordinatori = db.prepare(
    `SELECT u.id, u.login, COALESCE(u.nome, u.login) AS nome, u.livello, u.attivo, u.operatore_id, o.nome AS operatore_nome,
            (u.operatore_id IS NOT NULL AND o.attivo = 1) AS in_calendario, u.totp_attivo AS verifica_attiva, u.creato_il,
            (SELECT MAX(i.scade_il) FROM inviti_coordinatori i WHERE i.utente_id = u.id AND i.usato_il IS NULL AND i.scade_il > ?) AS invito_scade
     FROM utenti u LEFT JOIN operatori o ON o.id = u.operatore_id
     WHERE u.ruolo = 'admin' ORDER BY u.livello = 'relativo', u.attivo DESC, u.id`
  ).all(adesso).map((c) => ({ ...c, attivo: Boolean(c.attivo), in_calendario: Boolean(c.in_calendario), verifica_attiva: Boolean(c.verifica_attiva), io: c.id === sess.utente_id }));
  const inviti = db.prepare(
    `SELECT i.id, i.nome, i.login, i.calendario, i.operatore_id, o.nome AS operatore_nome, i.scade_il
     FROM inviti_coordinatori i LEFT JOIN operatori o ON o.id = i.operatore_id
     WHERE i.utente_id IS NULL AND i.usato_il IS NULL AND i.scade_il > ? ORDER BY i.id`
  ).all(adesso);
  return { coordinatori, inviti, massimo_relativi: MAX_COORDINATORI_RELATIVI };
}

// nome utente proposto da un nome: "Anna Maria Rossi" -> "arossi" (3-40 caratteri), poi un numero se è già usato
function loginDaNome(nome) {
  const parti = nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const base = (parti.length > 1 ? `${parti[0][0]}${parti.at(-1)}` : (parti[0] ?? '')).slice(0, 36);
  return base.length >= 3 ? base : `${base}coord`.slice(0, 36);
}

const loginOccupato = (db, login, operatoreScelto = null) => Boolean(
  db.prepare('SELECT 1 FROM utenti WHERE login = ?').get(login)
  || db.prepare('SELECT 1 FROM operatori WHERE codice = ? AND id IS NOT ?').get(login, operatoreScelto)
  || db.prepare('SELECT 1 FROM inviti_coordinatori WHERE login = ? AND usato_il IS NULL AND scade_il > ?').get(login, Date.now())
);

// l'assoluto invita il coordinatore relativo. calendario: 'fuori' (non fa turni), 'nuovo' (entra nei turni quando si registra),
// 'esistente' (è già nella griglia: operatore_id, che non deve avere un accesso). Il codice si vede una volta sola.
function invitaCoordinatore(db, sess, { nome, login, calendario = 'fuori', operatore_id } = {}) {
  richiediAssoluto(db, sess);
  if (typeof nome !== 'string' || nome.trim().length < 2 || nome.length > 80) throw new ErroreApp('DATI_NON_VALIDI', 'Il nome deve avere da 2 a 80 caratteri (per esempio «Anna Rossi»)');
  if (!CALENDARI.includes(calendario)) throw new ErroreApp('DATI_NON_VALIDI', 'Scegli se partecipa ai turni');
  if (calendario === 'esistente' && !Number.isInteger(operatore_id)) throw new ErroreApp('DATI_NON_VALIDI', 'Scegli la persona dei turni');
  if (login != null && login !== '' && (typeof login !== 'string' || !/^[a-z0-9._-]{3,40}$/i.test(login))) {
    throw new ErroreApp('LOGIN_NON_VALIDO', 'Nome utente non valido: da 3 a 40 caratteri, solo lettere, cifre, punto, trattino');
  }
  const pulito = nome.trim();
  return trans(db, () => {
    const attivi = relativiAttivi(db);
    if (attivi.length >= MAX_COORDINATORI_RELATIVI) throw limiteRaggiunto(attivi);
    const opScelto = calendario === 'esistente' ? operatore_id : null;
    if (opScelto != null) {
      if (!db.prepare('SELECT 1 FROM operatori WHERE id = ? AND attivo = 1').get(opScelto)) throw new ErroreApp('OPERATORE_INESISTENTE', 'Persona dei turni non trovata', 404);
      if (db.prepare('SELECT 1 FROM utenti WHERE operatore_id = ?').get(opScelto)) {
        throw new ErroreApp('OPERATORE_GIA_COLLEGATO', 'Questa persona ha già un accesso al sito (da operatore o da coordinatore): scegli «nuova persona nei turni» oppure un\'altra persona', 409);
      }
    }
    // gli inviti non usati per un nuovo relativo: con il massimo raggiunto il nuovo prende il posto dei più vecchi
    const inAttesa = db.prepare('SELECT id FROM inviti_coordinatori WHERE utente_id IS NULL AND usato_il IS NULL AND scade_il > ? ORDER BY id').all(Date.now());
    for (const x of inAttesa.slice(0, Math.max(0, attivi.length + inAttesa.length - MAX_COORDINATORI_RELATIVI + 1))) {
      db.prepare('UPDATE inviti_coordinatori SET scade_il = 0 WHERE id = ?').run(x.id);
    }
    let nomeUtente;
    if (login) {
      nomeUtente = login.toLowerCase();
      if (loginOccupato(db, nomeUtente, opScelto)) throw new ErroreApp('LOGIN_USATO', 'Questo nome utente è già usato: scegline un altro', 409);
    } else {
      const base = loginDaNome(pulito);
      nomeUtente = base;
      for (let k = 2; loginOccupato(db, nomeUtente, opScelto); k++) nomeUtente = `${base}${k}`;
    }
    // la persona dei turni scelta non deve poter ricevere nel frattempo un invito da operatore
    if (opScelto != null) db.prepare('UPDATE inviti SET scade_il = 0 WHERE operatore_id = ? AND usato_il IS NULL').run(opScelto);
    const codice = S.codiceInvito();
    const scade = Date.now() + DURATA_INVITO;
    db.prepare('INSERT INTO inviti_coordinatori(codice_hash, livello, nome, login, calendario, operatore_id, scade_il, creato_da) VALUES (?, \'relativo\', ?, ?, ?, ?, ?, ?)')
      .run(S.sha256(S.normalizzaInvito(codice)), pulito, nomeUtente, calendario, opScelto, scade, sess.utente_id);
    registra(db, sess.utente_id, 'invito_coordinatore', { livello: 'relativo', nome: pulito, login: nomeUtente, calendario, operatore_id: opScelto });
    return { codice, login: nomeUtente, scade_il: scade };
  });
}

// l'assoluto annulla un invito da coordinatore non ancora usato
function annullaInvitoCoordinatore(db, sess, id) {
  richiediAssoluto(db, sess);
  return trans(db, () => {
    const r = db.prepare('UPDATE inviti_coordinatori SET scade_il = 0 WHERE id = ? AND usato_il IS NULL AND scade_il > ?').run(id, Date.now());
    if (!Number(r.changes)) throw new ErroreApp('NON_TROVATO', 'Invito non trovato o già usato', 404);
    registra(db, sess.utente_id, 'invito_coordinatore_annullato', { id });
    return { ok: true };
  });
}

// il coordinatore su cui agisce l'assoluto: solo il relativo (l'assoluto non si disattiva e non si tocca da qui)
function relativoDaGestire(db, id) {
  const u = db.prepare("SELECT * FROM utenti WHERE id = ? AND ruolo = 'admin'").get(id);
  if (!u) throw new ErroreApp('NON_TROVATO', 'Coordinatore non trovato', 404);
  if (u.livello !== 'relativo') throw new ErroreApp('COORDINATORE_ASSOLUTO', 'Il coordinatore assoluto non si può disattivare né cambiare da qui', 409);
  return u;
}

// disattivare il relativo: non entra più (sessioni chiuse subito), esce dai turni, lo storico resta. Riattivarlo non lo rimette nei turni
function impostaAttivoCoordinatore(db, sess, id, attivo) {
  richiediAssoluto(db, sess);
  if (typeof attivo !== 'boolean') throw new ErroreApp('DATI_NON_VALIDI', 'Valore non valido');
  return trans(db, () => {
    const u = relativoDaGestire(db, id);
    if (Boolean(u.attivo) === attivo) return { ok: true, attivo, in_calendario: false, decisioni_tolte: [] };
    if (attivo) {
      const altri = relativiAttivi(db, u.id);
      if (altri.length >= MAX_COORDINATORI_RELATIVI) throw limiteRaggiunto(altri);
      db.prepare('UPDATE utenti SET attivo = 1, tentativi_falliti = 0, bloccato_fino = 0 WHERE id = ?').run(u.id);
      registra(db, sess.utente_id, 'coordinatore_riattivato', { id: u.id, login: u.login });
      return { ok: true, attivo: true, in_calendario: false, decisioni_tolte: [] };
    }
    db.prepare('UPDATE utenti SET attivo = 0 WHERE id = ?').run(u.id);
    db.prepare('DELETE FROM sessioni WHERE utente_id = ?').run(u.id);
    db.prepare('UPDATE inviti_coordinatori SET scade_il = 0 WHERE utente_id = ? AND usato_il IS NULL').run(u.id);
    let fuori = { decisioni_tolte: [] };
    const nelCalendario = u.operatore_id != null && db.prepare('SELECT attivo FROM operatori WHERE id = ?').get(u.operatore_id)?.attivo === 1;
    if (nelCalendario) fuori = cambiaAttivo(db, sess.utente_id, u.operatore_id, false);
    registra(db, sess.utente_id, 'coordinatore_disattivato', { id: u.id, login: u.login, uscito_dai_turni: nelCalendario });
    return { ok: true, attivo: false, in_calendario: false, uscito_dai_turni: nelCalendario, decisioni_tolte: fuori.decisioni_tolte };
  });
}

// nuovo codice per ridare l'accesso al relativo (password dimenticata, telefono perso): rifà password e verifica a due passaggi
function ripristinaAccessoCoordinatore(db, sess, id) {
  richiediAssoluto(db, sess);
  return trans(db, () => {
    const u = relativoDaGestire(db, id);
    if (!u.attivo) throw new ErroreApp('COORDINATORE_DISATTIVATO', 'Questo coordinatore è disattivato: prima riattivalo', 409);
    db.prepare('UPDATE inviti_coordinatori SET scade_il = 0 WHERE utente_id = ? AND usato_il IS NULL').run(u.id);
    const codice = S.codiceInvito();
    const scade = Date.now() + DURATA_INVITO;
    db.prepare('INSERT INTO inviti_coordinatori(codice_hash, livello, utente_id, scade_il, creato_da) VALUES (?, \'relativo\', ?, ?, ?)')
      .run(S.sha256(S.normalizzaInvito(codice)), u.id, scade, sess.utente_id);
    registra(db, sess.utente_id, 'invito_reimpostazione_coordinatore', { id: u.id, login: u.login });
    return { codice, login: u.login, scade_il: scade };
  });
}

// «Partecipo ai turni»: il relativo per sé, l'assoluto per il relativo. L'assoluto non partecipa mai.
// Acceso: crea l'operatore (o riattiva quello di prima). Spento: lo disattiva come un operatore qualsiasi (le sostituzioni future
// tornano da decidere, lo storico resta, il collegamento si conserva)
function impostaCalendario(db, sess, id, partecipa) {
  richiediAdmin(sess);
  if (typeof partecipa !== 'boolean') throw new ErroreApp('DATI_NON_VALIDI', 'Valore non valido');
  const assoluto = livelloDi(db, sess) === 'assoluto';
  if (!assoluto && id !== sess.utente_id) throw soloAssoluto('Puoi cambiare solo la tua partecipazione ai turni');
  return trans(db, () => {
    const u = db.prepare("SELECT * FROM utenti WHERE id = ? AND ruolo = 'admin'").get(id);
    if (!u) throw new ErroreApp('NON_TROVATO', 'Coordinatore non trovato', 404);
    if (u.livello === 'assoluto') throw new ErroreApp('ASSOLUTO_FUORI_DAI_TURNI', 'Il coordinatore assoluto non partecipa ai turni', 409);
    if (!u.attivo) throw new ErroreApp('COORDINATORE_DISATTIVATO', 'Questo coordinatore è disattivato: prima riattivalo', 409);
    if (partecipa) {
      const r = entraNeiTurni(db, u.id, sess.utente_id);
      registra(db, sess.utente_id, 'coordinatore_nei_turni', { id: u.id, operatore_id: r.operatore_id, creato: r.creato });
      return { ok: true, in_calendario: true, operatore_id: r.operatore_id, operatore_creato: r.creato, decisioni_tolte: [] };
    }
    if (u.operatore_id == null) return { ok: true, in_calendario: false, operatore_id: null, operatore_creato: false, decisioni_tolte: [] };
    const r = cambiaAttivo(db, sess.utente_id, u.operatore_id, false);
    registra(db, sess.utente_id, 'coordinatore_fuori_dai_turni', { id: u.id, operatore_id: u.operatore_id });
    return { ok: true, in_calendario: false, operatore_id: u.operatore_id, operatore_creato: false, decisioni_tolte: r.decisioni_tolte, incarichi_in_griglia: r.incarichi_in_griglia };
  });
}

// il nome da mostrare (negli avvisi agli operatori, nel registro). L'assoluto cambia quello di tutti, il relativo solo il suo
function rinominaCoordinatore(db, sess, id, { nome } = {}) {
  richiediAdmin(sess);
  if (livelloDi(db, sess) !== 'assoluto' && id !== sess.utente_id) throw soloAssoluto('Puoi cambiare solo il tuo nome');
  if (typeof nome !== 'string' || nome.trim().length < 2 || nome.length > 80) throw new ErroreApp('DATI_NON_VALIDI', 'Il nome deve avere da 2 a 80 caratteri (per esempio «Anna Rossi»)');
  return trans(db, () => {
    const u = db.prepare("SELECT id, nome FROM utenti WHERE id = ? AND ruolo = 'admin'").get(id);
    if (!u) throw new ErroreApp('NON_TROVATO', 'Coordinatore non trovato', 404);
    db.prepare('UPDATE utenti SET nome = ? WHERE id = ?').run(nome.trim(), id);
    registra(db, sess.utente_id, 'coordinatore_rinominato', { id, prima: u.nome, dopo: nome.trim() });
    return { ok: true, nome: nome.trim() };
  });
}

// un operatore che ha già il suo accesso diventa coordinatore relativo: tiene nome utente e password e resta nei turni.
// Alla prossima entrata attiva la verifica a due passaggi, come ogni coordinatore. Lo decide solo l'assoluto.
function promuoviOperatore(db, sess, operatoreId) {
  richiediAssoluto(db, sess);
  return trans(db, () => {
    const u = db.prepare('SELECT u.id, u.login, u.ruolo, o.nome, o.attivo FROM utenti u JOIN operatori o ON o.id = u.operatore_id WHERE u.operatore_id = ?').get(operatoreId);
    if (!u) throw new ErroreApp('SENZA_ACCESSO', 'Questa persona non ha ancora un accesso al sito: invitala come coordinatore relativo da «Coordinatori»', 409);
    if (u.ruolo !== 'operatore') throw new ErroreApp('GIA_COORDINATORE', 'Questa persona è già un coordinatore', 409);
    if (!u.attivo) throw new ErroreApp('OPERATORE_DISATTIVATO', 'Questa persona è disattivata: prima riattivala', 409);
    const attivi = relativiAttivi(db);
    if (attivi.length >= MAX_COORDINATORI_RELATIVI) throw limiteRaggiunto(attivi);
    // come per un invito nuovo: gli inviti da relativo non ancora usati lasciano il posto a questa persona
    const inAttesa = db.prepare('SELECT id FROM inviti_coordinatori WHERE utente_id IS NULL AND usato_il IS NULL AND scade_il > ? ORDER BY id').all(Date.now());
    for (const x of inAttesa.slice(0, Math.max(0, attivi.length + inAttesa.length - MAX_COORDINATORI_RELATIVI + 1))) {
      db.prepare('UPDATE inviti_coordinatori SET scade_il = 0 WHERE id = ?').run(x.id);
    }
    db.prepare("UPDATE utenti SET ruolo = 'admin', livello = 'relativo', nome = ?, totp_segreto = NULL, totp_attivo = 0 WHERE id = ?").run(u.nome, u.id);
    // i codici da operatore ancora aperti non servono più, e chi era dentro il sito rientra con i permessi nuovi
    db.prepare('UPDATE inviti SET scade_il = 0 WHERE operatore_id = ? AND usato_il IS NULL').run(operatoreId);
    db.prepare('DELETE FROM sessioni WHERE utente_id = ?').run(u.id);
    registra(db, sess.utente_id, 'operatore_promosso', { id: u.id, operatore_id: operatoreId, login: u.login, nome: u.nome });
    return { ok: true, login: u.login };
  });
}

module.exports = {
  promuoviOperatore, elencoCoordinatori, invitaCoordinatore, annullaInvitoCoordinatore, impostaAttivoCoordinatore, ripristinaAccessoCoordinatore, impostaCalendario, rinominaCoordinatore, loginDaNome,
};
