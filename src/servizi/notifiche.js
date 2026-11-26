'use strict';

const { ErroreApp } = require('../errori');
const { trans, registra } = require('../db');
const { oggi } = require('../domain/oggi');
const { operatoreSessione, chi } = require('./ruoli');

// avvisi per chi deve sostituire un collega: quando un coordinatore conferma una sostituzione l'operatore trova un avviso nella sua pagina
// finché non preme «Ho visto». Dice l'incarico (giorno, fascia, tipo, ore), al posto di chi e il motivo dell'assenza.
// Nella stessa pagina arrivano anche gli esiti delle sue assenze (approvata, rifiutata, inserita o annullata da un coordinatore).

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

const ESITO = { richiesta_approvata: 'approvata', richiesta_rifiutata: 'rifiutata', assenza_inserita: 'inserita', assenza_annullata: 'annullata' };

// esito di un'assenza per chi l'ha chiesta (o se l'è vista inserire o annullare da un coordinatore). Va chiamata dentro
// la stessa transazione della decisione. Una notifica per richiesta: i giorni dello stesso gruppo con lo stesso esito, decisi
// dalla stessa persona, finiscono nella stessa finché l'operatore non l'ha vista. La chiave unica impedisce i doppioni.
// giorni = [{ id, data, tipo }], decisore = id del coordinatore
function notificaEsito(db, { tipo, operatore_id, gruppo = null, giorni, motivo = null, nota = null, decisore, stato_prima = null }) {
  if (!ESITO[tipo] || !giorni.length) throw new Error(`esito non valido: ${tipo}`);
  const d = chi(db, decisore);
  const base = { esito: ESITO[tipo], motivo: motivo ?? null, nota: nota || null, deciso_da_nome: d.nome, deciso_da_livello: d.livello, ...(stato_prima ? { stato_prima } : {}) };
  const dettaglio = (lista) => {
    const ordinati = [...lista].sort((p, q) => p.data.localeCompare(q.data) || p.id - q.id);
    return JSON.stringify({ ...base, data: ordinati[0].data, a: ordinati.at(-1).data, giorni: ordinati });
  };
  const nuovi = giorni.map((g) => ({ id: g.id, data: g.data, tipo: g.tipo }));
  if (gruppo != null) {
    const stessa = db.prepare('SELECT id, dettaglio FROM notifiche WHERE operatore_id = ? AND tipo = ? AND gruppo = ? AND letto_il IS NULL ORDER BY id DESC').all(operatore_id, tipo, gruppo)
      .map((n) => ({ id: n.id, x: JSON.parse(n.dettaglio) }))
      .find(({ x }) => x.deciso_da_nome === base.deciso_da_nome && x.deciso_da_livello === base.deciso_da_livello && (x.nota ?? null) === base.nota && (x.stato_prima ?? null) === (stato_prima ?? null));
    if (stessa) {
      const tutti = [...stessa.x.giorni, ...nuovi.filter((g) => !stessa.x.giorni.some((v) => v.id === g.id))];
      db.prepare('UPDATE notifiche SET dettaglio = ?, ts = ? WHERE id = ?').run(dettaglio(tutti), Date.now(), stessa.id);
      return stessa.id;
    }
  }
  const chiave = `${tipo}:${Math.min(...nuovi.map((g) => g.id))}`;
  const r = db.prepare('INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio, chiave, gruppo) VALUES (?,?,?,?,?,?)').run(Date.now(), operatore_id, tipo, dettaglio(nuovi), chiave, gruppo);
  return Number(r.lastInsertRowid);
}

// avvisi che l'operatore non ha ancora visto, in ordine di giorno. Le sostituzioni contano da oggi in poi,
// gli esiti delle assenze restano finché non li vede (anche se il giorno è passato)
function notificheNonLette(db, sess) {
  const opId = operatoreSessione(db, sess);
  return db
    .prepare('SELECT id, ts, tipo, dettaglio FROM notifiche WHERE operatore_id = ? AND letto_il IS NULL ORDER BY id')
    .all(opId)
    .map((n) => ({ ...n, dettaglio: JSON.parse(n.dettaglio) }))
    .filter((n) => !n.tipo.startsWith('sostituzione') || n.dettaglio.data >= oggi())
    .sort((a, b) => String(a.dettaglio.data ?? '').localeCompare(String(b.dettaglio.data ?? '')) || String(a.dettaglio.fascia ?? '').localeCompare(String(b.dettaglio.fascia ?? '')) || a.id - b.id);
}

function segnaNotificheLette(db, sess, ids) {
  const opId = operatoreSessione(db, sess);
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((x) => Number.isInteger(x))) throw new ErroreApp('DATI_NON_VALIDI', 'Avvisi non validi');
  return trans(db, () => {
    // ognuno segna solo i suoi avvisi
    const seg = db.prepare('UPDATE notifiche SET letto_il = ? WHERE id = ? AND operatore_id = ? AND letto_il IS NULL');
    const fatti = ids.filter((x) => Number(seg.run(Date.now(), x, opId).changes) > 0);
    if (fatti.length) registra(db, sess.utente_id, 'notifiche_lette', { operatore_id: opId, ids: fatti });
    return { letti: fatti.length };
  });
}

// per il coordinamento: chi sostituisce è stato avvisato? L'ha visto?
// 'visto' | 'non_visto' | 'senza_accesso' (non ha ancora l'accesso, va avvisato a voce) | null (decisione presa prima degli avvisi)
function statoAvviso(db, sostituzioneId, operatoreId) {
  const n = db.prepare("SELECT letto_il FROM notifiche WHERE sostituzione_id = ? AND tipo = 'sostituzione_assegnata' ORDER BY id DESC LIMIT 1").get(sostituzioneId);
  if (!n) return null;
  if (n.letto_il) return 'visto';
  return db.prepare('SELECT 1 FROM utenti WHERE operatore_id = ? AND attivo = 1').get(operatoreId) ? 'non_visto' : 'senza_accesso';
}

module.exports = { notificaAssegnata, notificaTolta, notificaEsito, notificheNonLette, segnaNotificheLette, statoAvviso };
