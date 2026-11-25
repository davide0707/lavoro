'use strict';

const { ErroreApp } = require('../errori');
const { trans, registra, impostazioni } = require('../db');
const { verificaMassimale, fasceDi } = require('../domain/assenze');
const { giornoSettimana, parseData, settimanaTipo } = require('../domain/ciclo');
const { TIPI_ASSENZA } = require('../domain/costanti');
const { togliCopertura } = require('./coperture');
const { oggi } = require('../domain/oggi');
const { motivoChiusura } = require('./calendario');

function assenzeApprovate(db, data) {
  return db.prepare("SELECT operatore_id, data, tipo, stato FROM assenze WHERE data = ? AND stato = 'approvata'").all(data);
}

function controllaInput({ data, tipo }) {
  try {
    parseData(data);
  } catch {
    throw new ErroreApp('DATA_NON_VALIDA', 'Data non valida');
  }
  if (giornoSettimana(data) > 4) throw new ErroreApp('GIORNO_NON_LAVORATIVO', 'Sabato e domenica non sono giorni lavorativi');
  if (!TIPI_ASSENZA.includes(tipo)) throw new ErroreApp('TIPO_NON_VALIDO', 'Tipo di assenza non valido');
}


// testo che scrivo quando annulla l'operatore: così distinguo le sue rinunce dai "no" della coordinatrice
const ANNULLATA_DA_OPERATORE = "annullata dall'operatore";
const ANNULLATA_DA_ADMIN = 'annullata dalla coordinatrice';
// l'operatore vede le sue assenze valide e le richieste non approvate, ma non quelle che ha ritirato lui
const VISIBILI_OPERATORE = "(a.stato <> 'rifiutata' OR (a.origine = 'operatore' AND a.deciso_da IS NOT NULL AND COALESCE(a.motivazione, '') <> ?))";

const QUANDO = { M: 'la mattina', P: 'il pomeriggio' };

// se l'ufficio è chiuso quel giorno non ha senso chiedere un'assenza
function chiusoNonAmmesso(db, data) {
  const motivo = motivoChiusura(db, data);
  if (motivo) throw new ErroreApp('UFFICIO_CHIUSO', `Quel giorno l'ufficio è chiuso (${motivo}): non serve segnare l'assenza`, 409);
}

// nessuno può avere due assenze (o richieste) che si sovrappongono nello stesso giorno:
// giorno intero + mattina, per dire, è un doppione
function controllaSovrapposizione(db, operatoreId, data, tipo) {
  const coperte = new Set(
    db.prepare("SELECT tipo FROM assenze WHERE operatore_id = ? AND data = ? AND stato <> 'rifiutata'").all(operatoreId, data).flatMap((x) => fasceDi(x.tipo))
  );
  const richieste = fasceDi(tipo);
  if (richieste.every((f) => coperte.has(f))) throw new ErroreApp('DUPLICATA', 'Assenza già segnalata', 409);
  const gia = richieste.filter((f) => coperte.has(f));
  if (gia.length) {
    const libere = richieste.filter((f) => !coperte.has(f));
    throw new ErroreApp('GIA_ASSENTE', `Quel giorno c'è già un'assenza (o una richiesta) per ${QUANDO[gia[0]]}: puoi chiedere solo ${QUANDO[libere[0]]}`, 409);
  }
}

// se uno diventa assente non può più essere sostituto nelle stesse fasce di quel giorno.
// annullo le decisioni dove era sostituto (gli incarichi tornano "da decidere") e do indietro l'elenco,
// così la coordinatrice sa cosa è cambiato. Chi aveva già visto l'avviso riceve "non devi più farlo".
function togliSostituzioniDiAssente(db, utenteId, operatoreId, data, tipo) {
  const nome = (id) => db.prepare('SELECT nome FROM operatori WHERE id = ?').get(id)?.nome ?? null;
  const tolte = [];
  for (const f of fasceDi(tipo)) {
    const ids = db.prepare('SELECT DISTINCT copertura_id FROM sostituzioni WHERE operatore_id = ? AND data = ? AND fascia = ? AND copertura_id IS NOT NULL').all(operatoreId, data, f);
    for (const { copertura_id } of ids) {
      const c = db.prepare('SELECT * FROM coperture WHERE id = ?').get(copertura_id);
      if (!c) continue;
      tolte.push({ data, fascia: c.fascia, tipo: c.tipo, etichetta: c.etichetta, assente: nome(c.operatore_assente_id), sostituto: nome(operatoreId) });
      togliCopertura(db, utenteId, c, 'il sostituto è risultato assente', 'decisione_cambiata');
    }
  }
  return tolte;
}

// per la privacy i motivi di salute non si scrivono: alla coordinatrice basta sapere che c'è un'assenza
const MOTIVO_SALUTE = /malatt|malat[oa]\b|ammalat|visita\s+(medica|specialistica)|ospedal|ricover|terapia|chemio|diagnos|covid|influenz|febbre|infortun|certificato\s+medico|patologi/i;
function senzaDatiSanitari(testo) {
  if (testo && MOTIVO_SALUTE.test(testo)) throw new ErroreApp('MOTIVO_SANITARIO', 'Per la privacy non scrivere motivi di salute: scegli «Assenza», alla coordinatrice basta così', 400);
  return testo;
}

function motivoValido(motivo) {
  const m = typeof motivo === 'string' ? motivo.trim() : '';
  if (m.length < 2) throw new ErroreApp('MOTIVO_OBBLIGATORIO', 'Scrivi il motivo della richiesta: la coordinatrice lo legge prima di decidere');
  if (m.length > 200) throw new ErroreApp('DATI_NON_VALIDI', 'Il motivo è troppo lungo (al massimo 200 caratteri)');
  return senzaDatiSanitari(m);
}

// l'operatore chiede un'assenza. Non vale finché la coordinatrice non approva: resta "in attesa" con il motivo che ha scritto.
// più giorni chiesti insieme hanno lo stesso gruppo. Il massimale non blocca la richiesta, la segnala: se è superato per approvare serve una motivazione.
function segnaAssenzaOperatore(db, sess, { data, tipo, motivo, gruppo }) {
  if (sess.ruolo !== 'operatore' || !sess.operatore_id) throw new ErroreApp('NON_AUTORIZZATO', 'Non autorizzato', 403);
  controllaInput({ data, tipo });
  if (!db.prepare('SELECT 1 FROM operatori WHERE id = ? AND attivo = 1').get(sess.operatore_id)) throw new ErroreApp('NON_AUTORIZZATO', 'Account disattivato', 403);
  if (data < oggi()) throw new ErroreApp('DATA_PASSATA', 'Non puoi chiedere assenze nei giorni passati: contatta la coordinatrice');
  chiusoNonAmmesso(db, data);
  const testo = motivoValido(motivo);
  return trans(db, () => {
    controllaSovrapposizione(db, sess.operatore_id, data, tipo);
    const imp = impostazioni(db);
    const v = verificaMassimale(assenzeApprovate(db, data), imp.massimale_assenti, { operatore_id: sess.operatore_id, data, tipo });
    const r = db
      .prepare("INSERT INTO assenze(operatore_id, data, tipo, stato, oltre_massimale, origine, creato_il, motivo) VALUES (?,?,?,'in_attesa_admin',?,'operatore',?,?)")
      .run(sess.operatore_id, data, tipo, v.ok ? 0 : 1, Date.now(), testo);
    const id = Number(r.lastInsertRowid);
    const gruppoValido = Number.isInteger(gruppo) && db.prepare('SELECT 1 FROM assenze WHERE id = ? AND operatore_id = ?').get(gruppo, sess.operatore_id);
    db.prepare('UPDATE assenze SET gruppo = ? WHERE id = ?').run(gruppoValido ? gruppo : id, id);
    registra(db, sess.utente_id, 'assenza_richiesta', { id, data, tipo, motivo: testo, oltre_massimale: !v.ok });
    return { esito: 'in_attesa', id, oltre_massimale: !v.ok };
  });
}

// annulla un'assenza o ritira una richiesta. L'operatore solo le sue e dal giorno stesso in poi,
// la coordinatrice qualunque (anche per togliere un doppione).
function annullaAssenza(db, sess, id) {
  const admin = sess.ruolo === 'admin';
  if (admin) richiediAdmin(sess);
  const a = db.prepare('SELECT * FROM assenze WHERE id = ?').get(id);
  if (!a || a.stato === 'rifiutata' || (!admin && a.operatore_id !== sess.operatore_id)) throw new ErroreApp('NON_TROVATA', 'Assenza non trovata', 404);
  if (!admin && a.data < oggi()) throw new ErroreApp('DATA_PASSATA', 'Non puoi annullare assenze passate');
  return trans(db, () => {
    db.prepare("UPDATE assenze SET stato = 'rifiutata', deciso_da = COALESCE(?, deciso_da), deciso_il = ?, motivazione = ? WHERE id = ?")
      .run(admin ? sess.utente_id : null, Date.now(), admin ? ANNULLATA_DA_ADMIN : ANNULLATA_DA_OPERATORE, id);
    registra(db, sess.utente_id, admin ? 'assenza_annullata_admin' : 'assenza_annullata', { id, operatore_id: a.operatore_id, data: a.data, tipo: a.tipo });
    // chi torna presente non ha più bisogno di sostituti (a meno che abbia un'altra assenza nella stessa fascia):
    // le decisioni già prese le tolgo e le ricordo, perché la coordinatrice deve avvisare chi doveva sostituire
    const ancoraAssente = new Set(
      db.prepare("SELECT tipo FROM assenze WHERE operatore_id = ? AND data = ? AND stato = 'approvata'").all(a.operatore_id, a.data).flatMap((x) => fasceDi(x.tipo))
    );
    const tolte = [];
    for (const f of fasceDi(a.tipo)) {
      if (ancoraAssente.has(f)) continue;
      const c = db.prepare('SELECT * FROM coperture WHERE data = ? AND fascia = ? AND operatore_assente_id = ?').get(a.data, f, a.operatore_id);
      if (!c) continue;
      const sostituti = db.prepare('SELECT s.operatore_id, o.nome, s.tipo, s.ore FROM sostituzioni s JOIN operatori o ON o.id = s.operatore_id WHERE s.copertura_id = ? ORDER BY s.id').all(c.id).map((x) => ({ ...x }));
      tolte.push({ fascia: f, tipo: c.tipo, etichetta: c.etichetta, esito: c.esito, sostituti });
      togliCopertura(db, sess.utente_id, c, a.stato === 'approvata' ? 'assenza annullata' : 'richiesta annullata');
    }
    // avviso la coordinatrice (se annulla lei lo sa già)
    if (!admin) {
      db.prepare("INSERT INTO avvisi(ts, tipo, operatore_id, dettaglio) VALUES (?, 'assenza_annullata', ?, ?)").run(Date.now(), a.operatore_id, JSON.stringify({
        assenza_id: id, data: a.data, tipo: a.tipo, stato_prima: a.stato, motivo: a.motivo, gruppo: a.gruppo, sostituzioni_tolte: tolte,
      }));
    }
    return { ok: true, sostituzioni_tolte: tolte };
  });
}

// avvisi che la coordinatrice non ha ancora visto (annullamenti e ritiri), dal più vecchio
function avvisiNonLetti(db, sess) {
  richiediAdmin(sess);
  return db
    .prepare("SELECT v.id, v.ts, v.tipo, v.operatore_id, v.dettaglio, o.nome FROM avvisi v JOIN operatori o ON o.id = v.operatore_id WHERE v.letto_il IS NULL ORDER BY v.id")
    .all()
    .map((v) => ({ ...v, dettaglio: JSON.parse(v.dettaglio) }));
}

function segnaAvvisiLetti(db, sess, ids) {
  richiediAdmin(sess);
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((x) => Number.isInteger(x))) throw new ErroreApp('DATI_NON_VALIDI', 'Avvisi non validi');
  return trans(db, () => {
    const seg = db.prepare('UPDATE avvisi SET letto_il = ?, letto_da = ? WHERE id = ? AND letto_il IS NULL');
    let n = 0;
    for (const x of ids) n += Number(seg.run(Date.now(), sess.utente_id, x).changes);
    if (n) registra(db, sess.utente_id, 'avvisi_letti', { ids });
    return { letti: n };
  });
}

// la coordinatrice inserisce un'assenza già approvata. Oltre il massimale serve l'autorizzazione esplicita con una motivazione.
function assenzaAdmin(db, sess, { operatore_id, data, tipo, autorizza_oltre_massimale, motivazione, motivo }) {
  richiediAdmin(sess);
  if (!Number.isInteger(operatore_id)) throw new ErroreApp('DATI_NON_VALIDI', 'Scegli l\'operatore');
  controllaInput({ data, tipo });
  chiusoNonAmmesso(db, data);
  return trans(db, () => {
    if (!db.prepare('SELECT 1 FROM operatori WHERE id = ? AND attivo = 1').get(operatore_id)) {
      throw new ErroreApp('OPERATORE_INESISTENTE', 'Operatore non trovato', 404);
    }
    controllaSovrapposizione(db, operatore_id, data, tipo);
    const imp = impostazioni(db);
    const v = verificaMassimale(assenzeApprovate(db, data), imp.massimale_assenti, { operatore_id, data, tipo });
    let oltre = 0;
    if (!v.ok) {
      if (autorizza_oltre_massimale !== true) {
        throw new ErroreApp('MASSIMALE_RAGGIUNTO', 'Massimale raggiunto: serve la tua autorizzazione esplicita', 409, { saturate: v.saturate });
      }
      if (typeof motivazione !== 'string' || motivazione.trim().length < 5) {
        throw new ErroreApp('MOTIVAZIONE_OBBLIGATORIA', 'Per autorizzare oltre il massimale indica una motivazione');
      }
      oltre = 1;
    }
    const nota = senzaDatiSanitari(typeof motivo === 'string' && motivo.trim() ? motivo.trim().slice(0, 200) : null);
    const r = db
      .prepare("INSERT INTO assenze(operatore_id, data, tipo, stato, oltre_massimale, motivazione, origine, creato_il, deciso_da, deciso_il, motivo) VALUES (?,?,?,'approvata',?,?, 'admin',?,?,?,?)")
      .run(operatore_id, data, tipo, oltre, motivazione?.trim() ?? null, Date.now(), sess.utente_id, Date.now(), nota);
    registra(db, sess.utente_id, oltre ? 'assenza_oltre_massimale_autorizzata' : 'assenza_inserita_admin', {
      id: Number(r.lastInsertRowid), operatore_id, data, tipo, motivo: nota, motivazione: motivazione ?? null,
    });
    const decisioniTolte = togliSostituzioniDiAssente(db, sess.utente_id, operatore_id, data, tipo);
    return { id: Number(r.lastInsertRowid), oltre_massimale: !!oltre, decisioni_tolte: decisioniTolte };
  });
}

function richiediAdmin(sess) {
  if (!sess || sess.ruolo !== 'admin' || !sess.mfa_ok) throw new ErroreApp('NON_AUTORIZZATO', 'Solo l\'amministratore può farlo', 403);
}

// richieste da approvare con quello che serve per decidere: il motivo, chi è già assente in quella fascia (e se il massimale è raggiunto)
// e gli incarichi che la persona lascerebbe scoperti.
function richiestePendenti(db, sess) {
  richiediAdmin(sess);
  const imp = impostazioni(db);
  const righe = db
    .prepare(
      `SELECT a.id, a.operatore_id, a.data, a.tipo, a.creato_il, a.motivo, a.gruppo, a.oltre_massimale, o.nome
       FROM assenze a JOIN operatori o ON o.id = a.operatore_id
       WHERE a.stato = 'in_attesa_admin' AND o.attivo = 1 ORDER BY a.data, a.id`
    )
    .all();
  const assenti = db.prepare("SELECT a.tipo, a.operatore_id, o.nome FROM assenze a JOIN operatori o ON o.id = a.operatore_id WHERE a.data = ? AND a.stato = 'approvata' ORDER BY o.nome");
  const celle = db.prepare('SELECT fascia, tipo, etichetta, ore FROM assegnazioni WHERE settimana_tipo = ? AND giorno = ? AND operatore_id = ? ORDER BY fascia');
  return righe.map((r) => {
    const approvate = assenti.all(r.data);
    const fasce = fasceDi(r.tipo);
    const g = giornoSettimana(r.data);
    return {
      ...r,
      fasce: fasce.map((f) => {
        const nomi = approvate.filter((x) => x.operatore_id !== r.operatore_id && fasceDi(x.tipo).includes(f)).map((x) => x.nome);
        return { fascia: f, assenti: nomi, massimale: imp.massimale_assenti, oltre: nomi.length >= imp.massimale_assenti };
      }),
      incarichi: g > 4 ? [] : celle.all(settimanaTipo(r.data, imp.ancora_ciclo), g, r.operatore_id).filter((c) => fasce.includes(c.fascia)),
    };
  });
}

// approva o rifiuta una richiesta (con gruppo = true tutti i giorni chiesti insieme).
// se approvando si supera il massimale serve una motivazione; per rifiutare è facoltativa e la legge l'operatore.
function decidiRichiesta(db, sess, id, approva, motivazione, gruppo = false) {
  richiediAdmin(sess);
  const nota = typeof motivazione === 'string' ? motivazione.trim().slice(0, 300) : '';
  return trans(db, () => {
    const a = db.prepare('SELECT * FROM assenze WHERE id = ?').get(id);
    if (!a || a.stato !== 'in_attesa_admin') throw new ErroreApp('NON_TROVATA', 'Richiesta non trovata o già decisa', 404);
    const righe = gruppo && a.gruppo != null
      ? db.prepare("SELECT * FROM assenze WHERE gruppo = ? AND operatore_id = ? AND stato = 'in_attesa_admin' ORDER BY data, id").all(a.gruppo, a.operatore_id)
      : [a];
    const imp = impostazioni(db);
    const oltre = new Map(righe.map((r) => [r.id, !verificaMassimale(assenzeApprovate(db, r.data), imp.massimale_assenti, r).ok]));
    const superaMassimale = [...oltre.values()].some(Boolean);
    if (approva && superaMassimale && nota.length < 5) {
      throw new ErroreApp('MOTIVAZIONE_OBBLIGATORIA', 'Approvando si supera il massimo di assenti: indica una motivazione');
    }
    for (const r of righe) {
      db.prepare('UPDATE assenze SET stato = ?, oltre_massimale = ?, motivazione = ?, deciso_da = ?, deciso_il = ? WHERE id = ?').run(
        approva ? 'approvata' : 'rifiutata', approva ? (oltre.get(r.id) ? 1 : 0) : r.oltre_massimale, nota || null, sess.utente_id, Date.now(), r.id
      );
    }
    registra(db, sess.utente_id, approva ? 'assenza_approvata' : 'assenza_rifiutata', {
      ids: righe.map((r) => r.id), operatore_id: a.operatore_id, giorni: righe.map((r) => ({ data: r.data, tipo: r.tipo })),
      oltre_massimale: approva && superaMassimale, motivazione: nota || null,
    });
    // chi diventa assente non può restare sostituto: le decisioni dove lo era tornano da decidere
    const decisioniTolte = approva ? righe.flatMap((r) => togliSostituzioniDiAssente(db, sess.utente_id, a.operatore_id, r.data, r.tipo)) : [];
    return { id, stato: approva ? 'approvata' : 'rifiutata', giorni: righe.length, oltre_massimale: approva && superaMassimale, decisioni_tolte: decisioniTolte };
  });
}

function elencoAssenze(db, sess, { da, a }) {
  // le date arrivano dall'indirizzo, le controllo prima di usarle
  try { parseData(da); parseData(a); } catch { throw new ErroreApp('DATA_NON_VALIDA', 'Data non valida'); }
  const campi = 'a.id, a.data, a.tipo, a.stato, a.oltre_massimale, a.motivo, a.gruppo, a.origine, a.creato_il, o.nome, a.operatore_id';
  const origine = 'FROM assenze a JOIN operatori o ON o.id = a.operatore_id';
  if (sess.ruolo === 'admin') {
    richiediAdmin(sess);
    return db.prepare(`SELECT ${campi}, a.motivazione ${origine} WHERE a.data BETWEEN ? AND ? AND a.stato <> 'rifiutata' ORDER BY a.data, o.nome, a.id`).all(da, a);
  }
  // l'operatore vede solo le sue assenze e, se la coordinatrice ha detto no, anche il motivo
  return db
    .prepare(
      `SELECT ${campi}, CASE WHEN a.stato = 'rifiutata' THEN a.motivazione END AS motivazione ${origine}
       WHERE a.operatore_id = ? AND a.data BETWEEN ? AND ? AND ${VISIBILI_OPERATORE} ORDER BY a.data, a.id`
    )
    .all(sess.operatore_id, da, a, ANNULLATA_DA_OPERATORE);
}

module.exports = {
  segnaAssenzaOperatore, annullaAssenza, annullaAssenzaOperatore: annullaAssenza, avvisiNonLetti, segnaAvvisiLetti, assenzaAdmin, richiestePendenti, decidiRichiesta, elencoAssenze, richiediAdmin,
  VISIBILI_OPERATORE, ANNULLATA_DA_OPERATORE,
};
