'use strict';

const { ErroreApp } = require('../errori');
const { MAX_COORDINATORI_RELATIVI } = require('../domain/costanti');

// Chi può fare cosa. Tutti e due i coordinatori (ruolo 'admin') fanno il lavoro di gestione; solo l'assoluto
// gestisce i coordinatori e decide le assenze del relativo. Il relativo che partecipa ai turni per sé è un operatore come gli altri.

const LIVELLI = Object.freeze({ assoluto: 'coordinatore assoluto', relativo: 'coordinatore relativo' });

function richiediAdmin(sess) {
  if (!sess || sess.ruolo !== 'admin' || !sess.mfa_ok) throw new ErroreApp('NON_AUTORIZZATO', 'Solo il coordinamento può farlo', 403);
}

// il livello del coordinatore della sessione; se la sessione non lo porta lo leggo dal database
function livelloDi(db, sess) {
  if (!sess || sess.ruolo !== 'admin') return null;
  if (sess.livello !== undefined) return sess.livello;
  return db.prepare("SELECT livello FROM utenti WHERE id = ? AND ruolo = 'admin'").get(sess.utente_id)?.livello ?? null;
}

const soloAssoluto = (testo = 'Solo il coordinatore assoluto può farlo') => new ErroreApp('SOLO_COORDINATORE_ASSOLUTO', testo, 403);

function richiediAssoluto(db, sess, testo) {
  richiediAdmin(sess);
  if (livelloDi(db, sess) !== 'assoluto') throw soloAssoluto(testo);
}

// il coordinatore collegato a un operatore (null se è un operatore e basta)
function coordinatoreDi(db, operatoreId) {
  return db.prepare("SELECT id, livello, login, COALESCE(nome, login) AS nome, attivo FROM utenti WHERE operatore_id = ? AND ruolo = 'admin'").get(operatoreId) ?? null;
}

// decidere, inserire o annullare le assenze di un operatore: tutti e due i coordinatori,
// ma quelle del coordinatore relativo solo l'assoluto (il relativo non si approva da solo)
function richiediDecisore(db, sess, operatoreId) {
  richiediAdmin(sess);
  if (coordinatoreDi(db, operatoreId)?.livello === 'relativo' && livelloDi(db, sess) !== 'assoluto') {
    throw soloAssoluto('Le assenze del coordinatore relativo le decide solo il coordinatore assoluto');
  }
}

// l'operatore per cui agisce la sessione: un operatore, oppure il coordinatore relativo che partecipa ai turni.
// Per il relativo guardo sempre il database: se è uscito dai turni non vale più
function operatoreSessione(db, sess) {
  if (sess?.ruolo === 'operatore' && Number.isInteger(sess.operatore_id)) return sess.operatore_id;
  if (sess?.ruolo === 'admin' && sess.mfa_ok && livelloDi(db, sess) === 'relativo') {
    const r = db.prepare('SELECT u.operatore_id FROM utenti u JOIN operatori o ON o.id = u.operatore_id WHERE u.id = ? AND u.attivo = 1 AND o.attivo = 1').get(sess.utente_id);
    if (r) return r.operatore_id;
    throw new ErroreApp('FUORI_DAL_CALENDARIO', 'Non partecipi ai turni: attiva «Partecipo ai turni» per avere incarichi e chiedere assenze', 403);
  }
  throw new ErroreApp('NON_AUTORIZZATO', 'Non autorizzato', 403);
}

// nome e livello di un coordinatore, per avvisi, elenchi e registro (il nome può mancare: allora uso il nome utente)
function chi(db, utenteId) {
  const u = utenteId == null ? null : db.prepare('SELECT COALESCE(nome, login) AS nome, livello FROM utenti WHERE id = ?').get(utenteId);
  return { nome: u?.nome ?? null, livello: u?.livello ?? null };
}

// "oggi alle 10:32", "ieri alle 18:05", "il 24 novembre alle 9:10" (ora italiana)
const dataRoma = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' });
const oraRoma = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: 'numeric', minute: '2-digit' });
const giornoRoma = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: 'numeric', month: 'long' });
function quando(ts, adesso = Date.now()) {
  const g = dataRoma.format(new Date(ts));
  const oggi = dataRoma.format(new Date(adesso));
  const ieri = dataRoma.format(new Date(adesso - 24 * 60 * 60 * 1000));
  const ora = oraRoma.format(new Date(ts));
  if (g === oggi) return `oggi alle ${ora}`;
  if (g === ieri) return `ieri alle ${ora}`;
  return `il ${giornoRoma.format(new Date(ts))} alle ${ora}`;
}

module.exports = {
  LIVELLI, MAX_COORDINATORI_RELATIVI, richiediAdmin, livelloDi, soloAssoluto, richiediAssoluto, coordinatoreDi, richiediDecisore, operatoreSessione, chi, quando,
};
