'use strict';

const { registra, impostazioni } = require('../db');
const { numeroCiclo } = require('../domain/ciclo');
const { notificaAssegnata, notificaTolta } = require('./notifiche');

// conteggi per la rotazione: chi sostituisce accumula ore extra, linee rosse e reception
function contaSostituzione(db, ciclo, s, segno) {
  db.prepare('INSERT OR IGNORE INTO conteggi(operatore_id, ciclo) VALUES (?, ?)').run(s.operatore_id, ciclo);
  if (s.tipo === 'VERDE' || s.tipo === 'VERDE ROSSO') {
    db.prepare('UPDATE conteggi SET extra_ore = MAX(0, extra_ore + ?) WHERE operatore_id=? AND ciclo=?').run(segno * (s.ore ?? 0), s.operatore_id, ciclo);
  }
  if (s.tipo === 'RECEPTION') db.prepare('UPDATE conteggi SET reception = MAX(0, reception + ?) WHERE operatore_id=? AND ciclo=?').run(segno, s.operatore_id, ciclo);
  if (s.tipo === 'ROSSO') db.prepare('UPDATE conteggi SET rosso = MAX(0, rosso + ?) WHERE operatore_id=? AND ciclo=?').run(segno, s.operatore_id, ciclo);
}

function applicaSostituzione(db, data, ciclo, s, propostaId, coperturaId = null, info = {}) {
  const r = db.prepare('INSERT INTO sostituzioni(data, fascia, operatore_id, tipo, etichetta, ore, proposta_id, copertura_id, creato_il) VALUES (?,?,?,?,?,?,?,?,?)').run(
    data, s.fascia, s.operatore_id, s.tipo, s.etichetta ?? '', s.ore ?? 0, propostaId, coperturaId, Date.now()
  );
  contaSostituzione(db, ciclo, s, +1);
  // chi sostituisce trova l'avviso nella sua pagina
  notificaAssegnata(db, data, s, Number(r.lastInsertRowid), info);
}

// toglie una decisione: spariscono le sostituzioni collegate e i conteggi tornano indietro
// perche = 'assenza_annullata' (l'assente è tornato) oppure 'decisione_cambiata' (ha cambiato idea la coordinatrice), lo leggono i sostituti
function togliCopertura(db, utenteId, c, motivo, perche = 'assenza_annullata') {
  const ciclo = numeroCiclo(c.data, impostazioni(db).ancora_ciclo);
  const sost = db.prepare('SELECT * FROM sostituzioni WHERE copertura_id = ?').all(c.id);
  // al sostituto dico di chi era l'incarico e perché non lo deve più fare
  const assente = db.prepare('SELECT nome FROM operatori WHERE id = ?').get(c.operatore_assente_id)?.nome ?? null;
  for (const s of sost) { contaSostituzione(db, ciclo, s, -1); notificaTolta(db, s, { assente, perche }); }
  db.prepare('DELETE FROM sostituzioni WHERE copertura_id = ?').run(c.id);
  db.prepare('DELETE FROM coperture WHERE id = ?').run(c.id);
  registra(db, utenteId, 'decisione_annullata', {
    data: c.data, fascia: c.fascia, operatore_assente_id: c.operatore_assente_id, tipo: c.tipo, esito: c.esito, motivo,
    sostituzioni: sost.map(({ operatore_id, tipo, ore }) => ({ operatore_id, tipo, ore })),
  });
}

module.exports = { applicaSostituzione, togliCopertura };
