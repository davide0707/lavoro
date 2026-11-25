'use strict';

const { ErroreApp } = require('../errori');
const { trans, registra } = require('../db');
const { oggi } = require('../domain/oggi');

// avvisi per chi deve sostituire un collega: quando la coordinatrice conferma una sostituzione l'operatore trova un avviso nella sua pagina
// finché non preme «Ho visto». Dice l'incarico (giorno, fascia, tipo, ore), al posto di chi e il motivo dell'assenza.

// info = { assente: nome, motivo: motivo dell'assenza (può mancare) }
function notificaAssegnata(db, data, s, sostituzioneId, info = {}) {
  db.prepare("INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio, sostituzione_id) VALUES (?, ?, 'sostituzione_assegnata', ?, ?)").run(
    Date.now(), s.operatore_id,
    JSON.stringify({ data, fascia: s.fascia, tipo: s.tipo, etichetta: s.etichetta ?? '', ore: s.ore ?? 0, assente: info.assente ?? null, motivo: info.motivo ?? null }), sostituzioneId
  );
}

// se la sostituzione viene tolta e l'operatore non aveva ancora visto l'avviso, lo cancello e basta,
// se invece l'aveva visto gli mando "non devi più farla" (solo per giorni non passati)
// info = { assente: nome, perche: 'assenza_annullata' | 'decisione_cambiata' }
function notificaTolta(db, s, info = {}) {
  const nonVista = db.prepare("SELECT id FROM notifiche WHERE sostituzione_id = ? AND tipo = 'sostituzione_assegnata' AND letto_il IS NULL").all(s.id);
  if (nonVista.length) {
    db.prepare("DELETE FROM notifiche WHERE sostituzione_id = ? AND tipo = 'sostituzione_assegnata' AND letto_il IS NULL").run(s.id);
    return;
  }
  if (s.data < oggi()) return;
  db.prepare("INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio) VALUES (?, ?, 'sostituzione_tolta', ?)").run(
    Date.now(), s.operatore_id,
    JSON.stringify({ data: s.data, fascia: s.fascia, tipo: s.tipo, etichetta: s.etichetta ?? '', ore: s.ore ?? 0, assente: info.assente ?? null, perche: info.perche ?? null })
  );
}

function richiediOperatore(sess) {
  if (!sess || sess.ruolo !== 'operatore' || !sess.operatore_id) throw new ErroreApp('NON_AUTORIZZATO', 'Non autorizzato', 403);
}

// avvisi che l'operatore non ha ancora visto, solo da oggi in poi, in ordine di giorno
function notificheNonLette(db, sess) {
  richiediOperatore(sess);
  return db
    .prepare('SELECT id, ts, tipo, dettaglio FROM notifiche WHERE operatore_id = ? AND letto_il IS NULL ORDER BY id')
    .all(sess.operatore_id)
    .map((n) => ({ ...n, dettaglio: JSON.parse(n.dettaglio) }))
    .filter((n) => n.dettaglio.data >= oggi())
    .sort((a, b) => a.dettaglio.data.localeCompare(b.dettaglio.data) || a.dettaglio.fascia.localeCompare(b.dettaglio.fascia) || a.id - b.id);
}

function segnaNotificheLette(db, sess, ids) {
  richiediOperatore(sess);
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((x) => Number.isInteger(x))) throw new ErroreApp('DATI_NON_VALIDI', 'Avvisi non validi');
  return trans(db, () => {
    // ognuno segna solo i suoi avvisi
    const seg = db.prepare('UPDATE notifiche SET letto_il = ? WHERE id = ? AND operatore_id = ? AND letto_il IS NULL');
    const fatti = ids.filter((x) => Number(seg.run(Date.now(), x, sess.operatore_id).changes) > 0);
    if (fatti.length) registra(db, sess.utente_id, 'notifiche_lette', { operatore_id: sess.operatore_id, ids: fatti });
    return { letti: fatti.length };
  });
}

// per la coordinatrice: chi sostituisce è stato avvisato? L'ha visto?
// 'visto' | 'non_visto' | 'senza_accesso' (non ha ancora l'accesso, va avvisato a voce) | null (decisione presa prima degli avvisi)
function statoAvviso(db, sostituzioneId, operatoreId) {
  const n = db.prepare("SELECT letto_il FROM notifiche WHERE sostituzione_id = ? AND tipo = 'sostituzione_assegnata' ORDER BY id DESC LIMIT 1").get(sostituzioneId);
  if (!n) return null;
  if (n.letto_il) return 'visto';
  return db.prepare('SELECT 1 FROM utenti WHERE operatore_id = ?').get(operatoreId) ? 'non_visto' : 'senza_accesso';
}

module.exports = { notificaAssegnata, notificaTolta, notificheNonLette, segnaNotificheLette, statoAvviso };
