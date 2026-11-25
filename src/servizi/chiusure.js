'use strict';

const { ErroreApp } = require('../errori');
const { trans, registra } = require('../db');
const { richiediAdmin } = require('./assenze');
const { togliCopertura } = require('./coperture');
const { nomeFestivo, festiviNazionali } = require('../domain/festivi');
const { parseData, giornoSettimana } = require('../domain/ciclo');

function controllaData(data) {
  try { parseData(data); } catch { throw new ErroreApp('DATA_NON_VALIDA', 'Data non valida'); }
}

// l'elenco dei giorni chiusi in un intervallo (al massimo 400 giorni), per tutti quelli che hanno fatto l'accesso
function elencoChiusure(db, sess, da, a) {
  if (!sess) throw new ErroreApp('NON_AUTORIZZATO', 'Non autorizzato', 403);
  controllaData(da); controllaData(a);
  const giorni = (parseData(a) - parseData(da)) / 86400000;
  if (giorni < 0 || giorni > 400) throw new ErroreApp('DATI_NON_VALIDI', 'Intervallo di date non valido (al massimo 400 giorni)');
  const out = new Map();
  for (let anno = Number(da.slice(0, 4)); anno <= Number(a.slice(0, 4)); anno++) {
    for (const [d, motivo] of festiviNazionali(anno)) if (d >= da && d <= a) out.set(d, { data: d, motivo, tipo: 'festivo' });
  }
  for (const c of db.prepare('SELECT data, motivo FROM chiusure WHERE data BETWEEN ? AND ?').all(da, a)) out.set(c.data, { data: c.data, motivo: c.motivo, tipo: 'chiusura' });
  return [...out.values()].sort((x, y) => x.data.localeCompare(y.data));
}

function aggiungiChiusura(db, sess, { data, motivo }) {
  richiediAdmin(sess);
  controllaData(data);
  const testo = typeof motivo === 'string' ? motivo.trim() : '';
  if (testo.length < 2 || testo.length > 80) throw new ErroreApp('DATI_NON_VALIDI', 'Scrivi il motivo della chiusura (da 2 a 80 caratteri)');
  if (giornoSettimana(data) > 4) throw new ErroreApp('GIORNO_NON_LAVORATIVO', 'Sabato e domenica sono già giorni di chiusura');
  if (nomeFestivo(data)) throw new ErroreApp('GIA_CHIUSO', `Quel giorno è già chiuso (${nomeFestivo(data)})`, 409);
  return trans(db, () => {
    if (db.prepare('SELECT 1 FROM chiusure WHERE data = ?').get(data)) throw new ErroreApp('GIA_CHIUSO', 'Quel giorno è già segnato come chiuso', 409);
    db.prepare('INSERT INTO chiusure(data, motivo, creato_il, creato_da) VALUES (?,?,?,?)').run(data, testo, Date.now(), sess.utente_id);
    // le decisioni già prese per quel giorno non servono più: l'ufficio è chiuso. Chi era stato avvisato riceve "non devi più farlo"
    const nomeOp = (id) => db.prepare('SELECT nome FROM operatori WHERE id = ?').get(id)?.nome ?? null;
    const tolte = [];
    for (const c of db.prepare('SELECT * FROM coperture WHERE data = ?').all(data)) {
      tolte.push({ data, fascia: c.fascia, tipo: c.tipo, etichetta: c.etichetta, assente: nomeOp(c.operatore_assente_id) });
      togliCopertura(db, sess.utente_id, c, 'ufficio chiuso', 'ufficio_chiuso');
    }
    registra(db, sess.utente_id, 'chiusura_aggiunta', { data, motivo: testo, decisioni_tolte: tolte.length });
    return { ok: true, decisioni_tolte: tolte };
  });
}

function togliChiusura(db, sess, data) {
  richiediAdmin(sess);
  controllaData(data);
  return trans(db, () => {
    const r = db.prepare('DELETE FROM chiusure WHERE data = ?').run(data);
    if (!Number(r.changes)) throw new ErroreApp('NON_TROVATA', 'Chiusura non trovata (le feste nazionali non si tolgono)', 404);
    registra(db, sess.utente_id, 'chiusura_tolta', { data });
    return { ok: true };
  });
}

module.exports = { elencoChiusure, aggiungiChiusura, togliChiusura };
