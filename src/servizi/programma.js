'use strict';

const { ErroreApp } = require('../errori');
const { trans, registra, impostazioni } = require('../db');
const { richiediAdmin, VISIBILI_OPERATORE, ANNULLATA_DA_OPERATORE } = require('./assenze');
const { operatoreSessione, coordinatoreDi } = require('./ruoli');
const { applicaSostituzione, togliCopertura } = require('./coperture');
const { statoAvviso } = require('./notifiche');
const { motivoChiusura } = require('./calendario');
const { oggi } = require('../domain/oggi');
const { segnaCambioCella, modificheGriglia } = require('./storico');
const { fasceDi } = require('../domain/assenze');
const { settimanaTipo, numeroCiclo, giornoSettimana, lunediDi, aggiungiGiorni, parseData } = require('../domain/ciclo');
const { proponiVerde, classificaCandidati } = require('../domain/riassegnazione');
const { ruotaIncarichi } = require('../domain/rotazione');
const { etichettaCella } = require('../domain/incarichi');
const { TIPI_INCARICO, FASCE } = require('../domain/costanti');

const TIPI = Object.values(TIPI_INCARICO);
// ore solo a multipli di mezz'ora. Controllo senza eccezioni così all'utente arriva un errore chiaro
const oreValide = (x) => Number.isFinite(x) && x >= 0 && Math.abs(Math.round(x * 2) / 2 - x) < 1e-9;

// operatori e impostazioni
function elencoOperatori(db, sess, { inattivi = false } = {}) {
  richiediAdmin(sess);
  // invito_scade = quando scade l'invito dato e non ancora usato (null se non ce n'è)
  // coordinatore = 'relativo' se questa riga è il coordinatore relativo nei turni (il suo accesso si gestisce da «Coordinatori»)
  return db
    .prepare(
      `SELECT o.*, (SELECT 1 FROM utenti u WHERE u.operatore_id = o.id) AS registrato,
              (SELECT MAX(i.scade_il) FROM inviti i WHERE i.operatore_id = o.id AND i.usato_il IS NULL AND i.scade_il > ?) AS invito_scade,
              (SELECT COUNT(*) FROM assegnazioni a WHERE a.operatore_id = o.id) AS incarichi,
              (SELECT u.livello FROM utenti u WHERE u.operatore_id = o.id AND u.ruolo = 'admin') AS coordinatore
       FROM operatori o WHERE attivo = ? ORDER BY nome COLLATE NOCASE, id`
    )
    .all(Date.now(), inattivi ? 0 : 1);
}

// il codice di un operatore diventa il suo nome utente: non può essere quello di un account che c'è già (per esempio un coordinatore)
function codiceLibero(db, codice) {
  if (db.prepare('SELECT 1 FROM utenti WHERE login = ?').get(codice.toLowerCase())) throw new ErroreApp('CODICE_USATO', 'Codice già in uso', 409);
}

function creaOperatore(db, sess, { nome, codice, posizione, in_rotazione }) {
  richiediAdmin(sess);
  if (typeof nome !== 'string' || nome.trim().length < 2 || nome.length > 80) throw new ErroreApp('DATI_NON_VALIDI', 'Il nome deve avere da 2 a 80 caratteri (per esempio «Mario Rossi»)');
  if (!/^[A-Za-z0-9._-]{2,20}$/.test(codice ?? '')) throw new ErroreApp('DATI_NON_VALIDI', 'Codice non valido (2-20 caratteri, lettere e cifre)');
  codiceLibero(db, codice);
  try {
    const r = db
      .prepare('INSERT INTO operatori(nome, ruolo, codice, posizione, in_rotazione) VALUES (?,?,?,?,?)')
      .run(nome.trim(), 'operatore', codice.toLowerCase(), Number.isInteger(posizione) ? posizione : null, in_rotazione === false ? 0 : 1);
    registra(db, sess.utente_id, 'operatore_creato', { id: Number(r.lastInsertRowid), codice: codice.toLowerCase() });
    return { id: Number(r.lastInsertRowid) };
  } catch (e) {
    if (/UNIQUE/.test(String(e.message))) throw new ErroreApp('CODICE_USATO', 'Codice già in uso', 409);
    throw e;
  }
}

function aggiornaOperatore(db, sess, id, { nome, codice, posizione, in_rotazione }) {
  richiediAdmin(sess);
  const op = db.prepare('SELECT * FROM operatori WHERE id = ? AND attivo = 1').get(id);
  if (!op) throw new ErroreApp('OPERATORE_INESISTENTE', 'Operatore non trovato', 404);
  if (typeof nome !== 'string' || nome.trim().length < 2 || nome.length > 80) throw new ErroreApp('DATI_NON_VALIDI', 'Il nome deve avere da 2 a 80 caratteri (per esempio «Mario Rossi»)');
  if (posizione != null && !(Number.isInteger(posizione) && posizione >= 1)) throw new ErroreApp('DATI_NON_VALIDI', 'Posizione non valida');
  let nuovoCodice = op.codice;
  if (codice != null && String(codice).toLowerCase() !== op.codice) {
    // il codice è anche il login: dopo la registrazione non lo lascio cambiare
    if (db.prepare('SELECT 1 FROM utenti WHERE operatore_id = ?').get(id)) throw new ErroreApp('CODICE_BLOCCATO', 'Il codice non si può cambiare dopo la registrazione', 409);
    if (!/^[A-Za-z0-9._-]{2,20}$/.test(codice)) throw new ErroreApp('DATI_NON_VALIDI', 'Codice non valido (2-20 caratteri, lettere e cifre)');
    codiceLibero(db, codice);
    nuovoCodice = codice.toLowerCase();
  }
  if (in_rotazione != null && typeof in_rotazione !== 'boolean') throw new ErroreApp('DATI_NON_VALIDI', 'Valore non valido per la rotazione');
  const rotazione = in_rotazione == null ? op.in_rotazione : (in_rotazione ? 1 : 0);
  try {
    db.prepare('UPDATE operatori SET nome = ?, codice = ?, posizione = ?, in_rotazione = ? WHERE id = ?').run(nome.trim(), nuovoCodice, posizione ?? null, rotazione, id);
  } catch (e) {
    if (/UNIQUE/.test(String(e.message))) throw new ErroreApp('CODICE_USATO', 'Codice già in uso', 409);
    throw e;
  }
  registra(db, sess.utente_id, 'operatore_modificato', { id, codice: nuovoCodice, in_rotazione: Boolean(rotazione) });
  return { ok: true };
}

// disattivare un operatore = nasconderlo senza cancellare niente: assenze, sostituzioni e conteggi restano nello storico.
// Non può più entrare, non compare più nelle proposte e le sostituzioni future che doveva fare tornano da decidere.
// Se è il coordinatore relativo nei turni, esce solo dai turni: come coordinatore continua a entrare.
function impostaAttivo(db, sess, id, attivo) {
  richiediAdmin(sess);
  if (typeof attivo !== 'boolean') throw new ErroreApp('DATI_NON_VALIDI', 'Valore non valido');
  return trans(db, () => cambiaAttivo(db, sess.utente_id, id, attivo));
}

// va chiamata dentro una transazione (la usa anche l'interruttore «Partecipo ai turni»)
function cambiaAttivo(db, utenteId, id, attivo) {
  const op = db.prepare('SELECT * FROM operatori WHERE id = ?').get(id);
  if (!op) throw new ErroreApp('OPERATORE_INESISTENTE', 'Operatore non trovato', 404);
  const incarichi = db.prepare('SELECT COUNT(*) n FROM assegnazioni WHERE operatore_id = ?').get(id).n;
  if (Boolean(op.attivo) === attivo) return { ok: true, decisioni_tolte: [], incarichi_in_griglia: incarichi };
  if (attivo) {
    // un coordinatore disattivato non torna nei turni da qui: prima va riattivato
    if (coordinatoreDi(db, id)?.attivo === 0) throw new ErroreApp('COORDINATORE_DISATTIVATO', 'Questa persona è un coordinatore disattivato: prima riattivala da «Coordinatori»', 409);
    db.prepare('UPDATE operatori SET attivo = 1 WHERE id = ?').run(id);
    registra(db, utenteId, 'operatore_riattivato', { id });
    return { ok: true, decisioni_tolte: [], incarichi_in_griglia: incarichi };
  }
  db.prepare('UPDATE operatori SET attivo = 0 WHERE id = ?').run(id);
  // non può più entrare: chiudo le sessioni e annullo gli inviti non usati (un coordinatore invece continua a entrare)
  db.prepare("DELETE FROM sessioni WHERE utente_id IN (SELECT id FROM utenti WHERE operatore_id = ? AND ruolo = 'operatore')").run(id);
  db.prepare('UPDATE inviti SET scade_il = 0 WHERE operatore_id = ? AND usato_il IS NULL').run(id);
  // le richieste ancora in attesa non hanno più senso
  db.prepare("UPDATE assenze SET stato = 'rifiutata', motivazione = 'Operatore disattivato', deciso_da = ?, deciso_il = ? WHERE operatore_id = ? AND stato = 'in_attesa_admin'")
    .run(utenteId, Date.now(), id);
  // decisioni da oggi in poi dove era il sostituto, oppure l'assente: tornano da decidere (o spariscono)
  const nome = (x) => db.prepare('SELECT nome FROM operatori WHERE id = ?').get(x)?.nome ?? null;
  const ids = db.prepare(`SELECT DISTINCT c.id FROM coperture c LEFT JOIN sostituzioni s ON s.copertura_id = c.id
    WHERE c.data >= ? AND (c.operatore_assente_id = ? OR s.operatore_id = ?)`).all(oggi(), id, id);
  const tolte = [];
  for (const { id: cid } of ids) {
    const c = db.prepare('SELECT * FROM coperture WHERE id = ?').get(cid);
    const sostituti = db.prepare('SELECT operatore_id FROM sostituzioni WHERE copertura_id = ?').all(cid).map((x) => nome(x.operatore_id));
    tolte.push({ data: c.data, fascia: c.fascia, tipo: c.tipo, etichetta: c.etichetta, assente: nome(c.operatore_assente_id), sostituto: sostituti.join(', ') || null });
    togliCopertura(db, utenteId, c, 'operatore disattivato', 'decisione_cambiata');
  }
  registra(db, utenteId, 'operatore_disattivato', { id, decisioni_tolte: tolte.length, incarichi_in_griglia: incarichi });
  return { ok: true, decisioni_tolte: tolte, incarichi_in_griglia: incarichi };
}

// impostazioni che si possono cambiare, con un messaggio comprensibile se il valore non va
const REGOLE_IMPOSTAZIONI = {
  massimale_assenti: [(v) => Number.isInteger(v) && v >= 0 && v <= 50, 'Il massimo di persone assenti per fascia deve essere un numero intero da 0 a 50'],
  tetto_ore_verde: [(v) => typeof v === 'number' && v > 0 && v <= 40 && oreValide(v), 'Il massimo di ore di numero verde a testa deve essere tra 0,5 e 40, a mezz\'ore'],
  ore_minime_verde: [(v) => typeof v === 'number' && v > 0 && v <= 40 && oreValide(v), 'Le ore minime di verde per persona devono essere tra 0,5 e 40, a mezz\'ore'],
  ore_verde_settimanali: [(v) => typeof v === 'number' && v <= 200 && oreValide(v), 'Le ore di numero verde in una settimana devono essere tra 0 e 200, a mezz\'ore'],
  rosso_settimanali: [(v) => Number.isInteger(v) && v >= 0 && v <= 50, 'Le linee rosse in una settimana devono essere un numero intero da 0 a 50'],
  reception_settimanali: [(v) => Number.isInteger(v) && v >= 0 && v <= 50, 'Le reception in una settimana devono essere un numero intero da 0 a 50'],
  ancora_ciclo: [(v) => { try { parseData(v); return giornoSettimana(v) === 0; } catch { return false; } }, 'L\'inizio del ciclo deve essere un lunedì'],
};

function aggiornaImpostazioni(db, sess, nuove) {
  richiediAdmin(sess);
  if (!nuove || typeof nuove !== 'object' || !Object.keys(nuove).length) throw new ErroreApp('DATI_NON_VALIDI', 'Nessuna impostazione da salvare');
  return trans(db, () => {
    const prima = impostazioni(db);
    for (const [k, v] of Object.entries(nuove)) {
      if (!Object.hasOwn(REGOLE_IMPOSTAZIONI, k)) throw new ErroreApp('IMPOSTAZIONE_SCONOSCIUTA', `Impostazione non modificabile: ${k}`);
      const [valida, spiegazione] = REGOLE_IMPOSTAZIONI[k];
      let ok = false;
      try { ok = valida(v); } catch { ok = false; }
      if (!ok) throw new ErroreApp('VALORE_NON_VALIDO', spiegazione);
      db.prepare('UPDATE impostazioni SET valore = ? WHERE chiave = ?').run(JSON.stringify(v), k);
    }
    registra(db, sess.utente_id, 'impostazioni_modificate', { prima: pick(prima, Object.keys(nuove)), dopo: nuove });
    return impostazioni(db);
  });
}
const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o[k]]));

// griglia
function griglia(db, sess, settimana) {
  if (!Number.isInteger(settimana) || settimana < 1 || settimana > 3) throw new ErroreApp('DATI_NON_VALIDI', 'Settimana tipo non valida');
  richiediAdmin(sess);
  return db.prepare('SELECT * FROM assegnazioni WHERE settimana_tipo = ? ORDER BY giorno, fascia, operatore_id').all(settimana);
}

// controlli sulla griglia, settimana tipo per settimana tipo: sono avvisi, non blocchi.
// Servono alla pagina (contatori e celle in rosso) e al controllo prima di stampare o esportare.
function controlliGriglia(db, sess) {
  richiediAdmin(sess);
  const imp = impostazioni(db);
  const attivi = new Map(db.prepare('SELECT id, nome FROM operatori WHERE attivo = 1').all().map((o) => [o.id, o.nome]));
  const celle = db.prepare('SELECT * FROM assegnazioni').all().filter((c) => attivi.has(c.operatore_id));
  const GIORNI_TXT = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì'];
  const avvisi = [];
  const settimane = [1, 2, 3].map((s) => {
    const mie = celle.filter((c) => c.settimana_tipo === s);
    const verdi = mie.filter((c) => c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO');
    const verde = verdi.reduce((t, c) => t + c.ore, 0);
    const rosso = mie.filter((c) => c.tipo === 'VERDE ROSSO').length;
    const reception = mie.filter((c) => c.tipo === 'RECEPTION').length;
    const perOp = new Map();
    for (const c of verdi) perOp.set(c.operatore_id, (perOp.get(c.operatore_id) ?? 0) + c.ore);
    const oltreTetto = [...perOp].filter(([, ore]) => ore > imp.tetto_ore_verde).map(([id, ore]) => ({ operatore_id: id, nome: attivi.get(id), ore }));
    // reception e linea rossa: una persona sola per incarico e per fascia (stessa etichetta nello stesso momento)
    const gruppi = new Map();
    for (const c of mie.filter((x) => x.tipo === 'RECEPTION' || x.tipo === 'VERDE ROSSO')) {
      const k = `${c.giorno}|${c.fascia}|${c.tipo}|${String(c.etichetta ?? '').trim().toLowerCase()}`;
      if (!gruppi.has(k)) gruppi.set(k, { giorno: c.giorno, fascia: c.fascia, tipo: c.tipo, etichetta: c.etichetta, operatori: [] });
      gruppi.get(k).operatori.push({ id: c.operatore_id, nome: attivi.get(c.operatore_id) });
    }
    const doppioni = [...gruppi.values()].filter((g) => g.operatori.length > 1);
    const dif = (x, y) => Math.round((x - y) * 2) / 2;
    if (dif(verde, imp.ore_verde_settimanali) !== 0) avvisi.push(`Settimana ${s}: verde ${verde} h su ${imp.ore_verde_settimanali}`);
    if (rosso !== imp.rosso_settimanali) avvisi.push(`Settimana ${s}: linee rosse ${rosso} su ${imp.rosso_settimanali}`);
    if (reception !== imp.reception_settimanali) avvisi.push(`Settimana ${s}: reception ${reception} su ${imp.reception_settimanali}`);
    for (const x of oltreTetto) avvisi.push(`Settimana ${s}: ${x.nome} ha ${x.ore} h di verde (il massimo è ${imp.tetto_ore_verde})`);
    for (const d of doppioni) avvisi.push(`Settimana ${s}: ${GIORNI_TXT[d.giorno]} ${d.fascia === 'M' ? 'mattina' : 'pomeriggio'} ${d.operatori.length} persone su ${d.etichetta || d.tipo} (${d.operatori.map((o) => o.nome).join(', ')})`);
    // con 5 linee rosse a settimana ce n'è una ogni mattina: dico quali mattine ne sono senza (se la settimana è ancora vuota non ripeto l'avviso)
    const conRossa = new Set(mie.filter((c) => c.tipo === 'VERDE ROSSO' && c.fascia === 'M').map((c) => c.giorno));
    const senzaRossa = imp.rosso_settimanali >= 5 && rosso > 0 ? [0, 1, 2, 3, 4].filter((g) => !conRossa.has(g)) : [];
    if (senzaRossa.length) avvisi.push(`Settimana ${s}: manca la linea rossa di ${senzaRossa.map((g) => GIORNI_TXT[g]).join(', ').replace(/, ([^,]*)$/, ' e $1')} mattina`);
    return { settimana: s, verde, obiettivo_verde: imp.ore_verde_settimanali, rosso, obiettivo_rosso: imp.rosso_settimanali, reception, obiettivo_reception: imp.reception_settimanali, oltre_tetto: oltreTetto, doppioni, mattine_senza_rossa: senzaRossa };
  });
  return { settimane, avvisi, tetto_ore_verde: imp.tetto_ore_verde };
}

function oreVerdeSettimana(db, settimana, operatoreId, escludiId = null) {
  const r = db
    .prepare(
      `SELECT COALESCE(SUM(ore),0) AS t FROM assegnazioni
       WHERE settimana_tipo = ? AND operatore_id = ? AND tipo IN ('VERDE','VERDE ROSSO') AND (? IS NULL OR id <> ?)`
    )
    .get(settimana, operatoreId, escludiId, escludiId);
  return r.t;
}

// imposta la cella di un operatore (se tipo è vuoto la svuota)
function impostaCella(db, sess, c) {
  richiediAdmin(sess);
  const { settimana_tipo, giorno, fascia, operatore_id } = c;
  if (![1, 2, 3].includes(settimana_tipo) || ![0, 1, 2, 3, 4].includes(giorno) || !FASCE.includes(fascia)) {
    throw new ErroreApp('DATI_NON_VALIDI', 'Cella non valida');
  }
  return trans(db, () => {
    if (!db.prepare('SELECT 1 FROM operatori WHERE id = ? AND attivo = 1').get(operatore_id)) {
      throw new ErroreApp('OPERATORE_INESISTENTE', 'Operatore non trovato', 404);
    }
    const attuale = db
      .prepare('SELECT * FROM assegnazioni WHERE settimana_tipo=? AND giorno=? AND fascia=? AND operatore_id=?')
      .get(settimana_tipo, giorno, fascia, operatore_id);
    if (!c.tipo) {
      if (attuale) {
        db.prepare('DELETE FROM assegnazioni WHERE id = ?').run(attuale.id);
        segnaCambioCella(db, sess.utente_id, 'modifica', c, attuale, null);
        registra(db, sess.utente_id, 'cella_svuotata', { ...c, precedente: attuale });
      }
      return { ok: true };
    }
    if (!TIPI.includes(c.tipo)) throw new ErroreApp('DATI_NON_VALIDI', 'Tipo di incarico non valido');
    const ore = Number(c.ore ?? 0);
    if (!oreValide(ore)) throw new ErroreApp('DATI_NON_VALIDI', 'Ore non valide (multipli di 0,5)');
    const imp = impostazioni(db);
    if (c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO') {
      const tot = oreVerdeSettimana(db, settimana_tipo, operatore_id, attuale?.id ?? null) + ore;
      if (tot > imp.tetto_ore_verde && c.forza_tetto !== true) {
        throw new ErroreApp('TETTO_SUPERATO', `Il tetto di ${imp.tetto_ore_verde} ore di verde a settimana verrebbe superato (${tot})`, 409);
      }
    }
    // la scritta deve potersi rileggere dall'Excel come lo stesso tipo (vedi domain/incarichi.js)
    const nome = etichettaCella(c.tipo, c.etichetta);
    if (nome.errore) throw new ErroreApp('DATI_NON_VALIDI', nome.errore);
    const etichetta = nome.etichetta;
    if (attuale) {
      db.prepare('UPDATE assegnazioni SET tipo=?, etichetta=?, ore=? WHERE id=?').run(c.tipo, etichetta, ore, attuale.id);
    } else {
      db.prepare('INSERT INTO assegnazioni(settimana_tipo,giorno,fascia,operatore_id,tipo,etichetta,ore) VALUES (?,?,?,?,?,?,?)').run(
        settimana_tipo, giorno, fascia, operatore_id, c.tipo, etichetta, ore
      );
    }
    segnaCambioCella(db, sess.utente_id, 'modifica', c, attuale, { tipo: c.tipo, etichetta, ore });
    registra(db, sess.utente_id, 'cella_modificata', { ...c, precedente: attuale ?? null });
    return { ok: true };
  });
}

// i miei incarichi (operatore, o coordinatore relativo che partecipa ai turni)
function mieiIncarichi(db, sess, da) {
  const opId = operatoreSessione(db, sess);
  // la data arriva dall'indirizzo: se non è valida rispondo con un errore chiaro e non con un errore interno
  try { parseData(da); } catch { throw new ErroreApp('DATA_NON_VALIDA', 'Data non valida'); }
  const imp = impostazioni(db);
  const lun = lunediDi(da);
  const giorni = [];
  for (let g = 0; g < 5; g++) {
    const data = aggiungiGiorni(lun, g);
    const sett = settimanaTipo(data, imp.ancora_ciclo);
    // ufficio chiuso: niente incarichi, si dice solo il motivo
    const chiuso = motivoChiusura(db, data);
    const base = chiuso ? [] : db
      .prepare('SELECT fascia, tipo, etichetta, ore FROM assegnazioni WHERE settimana_tipo=? AND giorno=? AND operatore_id=? ORDER BY fascia')
      .all(sett, g, opId);
    const sost = chiuso ? [] : db
      .prepare('SELECT fascia, tipo, etichetta, ore FROM sostituzioni WHERE data=? AND operatore_id=? ORDER BY fascia')
      .all(data, opId);
    const assenze = db
      .prepare(`SELECT a.id, a.tipo, a.stato, a.motivo, a.gruppo, CASE WHEN a.stato = 'rifiutata' THEN a.motivazione END AS motivazione FROM assenze a WHERE a.operatore_id=? AND a.data=? AND ${VISIBILI_OPERATORE} ORDER BY a.id`)
      .all(opId, data, ANNULLATA_DA_OPERATORE);
    giorni.push({ data, giorno: g, settimana_tipo: sett, incarichi: base, sostituzioni: sost, assenze, chiuso });
  }
  const nome = db.prepare('SELECT nome FROM operatori WHERE id = ?').get(opId)?.nome ?? '';
  return { nome, settimana_tipo: giorni[0].settimana_tipo, giorni };
}

// conteggi per la rotazione
function conteggiBase(db) {
  // incarichi della settimana tipo per operatore (un ciclo sono le 3 settimane)
  const out = new Map();
  const r = db.prepare("SELECT operatore_id, tipo, ore FROM assegnazioni WHERE tipo IN ('VERDE','VERDE ROSSO','RECEPTION')").all();
  for (const x of r) {
    const o = out.get(x.operatore_id) ?? { verde: 0, rosso: 0, reception: 0, extra: 0 };
    if (x.tipo === 'RECEPTION') o.reception += 1;
    else { o.verde += x.ore; if (x.tipo === 'VERDE ROSSO') o.rosso += 1; }
    out.set(x.operatore_id, o);
  }
  return out;
}

function storicoCiclo(db, ciclo) {
  const base = conteggiBase(db);
  const extra = db.prepare('SELECT * FROM conteggi WHERE ciclo = ?').all(ciclo);
  const out = new Map();
  for (const [id, v] of base) out.set(id, { ...v });
  for (const e of extra) {
    const o = out.get(e.operatore_id) ?? { verde: 0, rosso: 0, reception: 0, extra: 0 };
    o.extra += e.extra_ore; o.rosso += e.rosso; o.reception += e.reception;
    out.set(e.operatore_id, o);
  }
  return out;
}

function riepilogoConteggi(db, sess, ciclo) {
  richiediAdmin(sess);
  const s = storicoCiclo(db, ciclo);
  return db.prepare('SELECT id, nome FROM operatori WHERE attivo = 1 ORDER BY nome COLLATE NOCASE, id').all().map((o) => ({
    operatore_id: o.id, nome: o.nome, ...(s.get(o.id) ?? { verde: 0, rosso: 0, reception: 0, extra: 0 }),
  }));
}

// proposte di riassegnazione per un giorno
// incarichi lasciati dagli assenti (assenze approvate) che la coordinatrice non ha ancora deciso
function vociScoperte(db, data, imp) {
  const g = giornoSettimana(data);
  if (g > 4 || motivoChiusura(db, data)) return [];
  const sett = settimanaTipo(data, imp.ancora_ciclo);
  const assenti = db
    .prepare(
      `SELECT a.id, a.operatore_id, a.tipo, o.nome FROM assenze a JOIN operatori o ON o.id = a.operatore_id
       WHERE a.data = ? AND a.stato = 'approvata' AND o.attivo = 1 ORDER BY o.nome COLLATE NOCASE, a.id`
    )
    .all(data);
  const decise = new Set(db.prepare('SELECT fascia, operatore_assente_id FROM coperture WHERE data = ?').all(data).map((c) => `${c.operatore_assente_id}|${c.fascia}`));
  const cella = db.prepare('SELECT * FROM assegnazioni WHERE settimana_tipo = ? AND giorno = ? AND fascia = ? AND operatore_id = ?');
  const viste = new Set();
  const voci = [];
  for (const f of FASCE) {
    for (const a of assenti) {
      const k = `${a.operatore_id}|${f}`;
      if (!fasceDi(a.tipo).includes(f) || viste.has(k) || decise.has(k)) continue;
      viste.add(k);
      const c = cella.get(sett, g, f, a.operatore_id);
      if (c) voci.push({ assenza_id: a.id, operatore_assente_id: a.operatore_id, assente: a.nome, tipo_assenza: a.tipo, fascia: f, tipo: c.tipo, etichetta: c.etichetta, ore: c.ore });
    }
  }
  return voci;
}

// avvisi: incarichi ancora da decidere in un intervallo di date
function incarichiScoperti(db, sess, da, a) {
  richiediAdmin(sess);
  let giorni;
  try { giorni = (parseData(a) - parseData(da)) / 86400000; } catch { throw new ErroreApp('DATA_NON_VALIDA', 'Data non valida'); }
  if (giorni < 0 || giorni > 92) throw new ErroreApp('DATI_NON_VALIDI', 'Intervallo di date non valido (al massimo 3 mesi)');
  const imp = impostazioni(db);
  return db
    .prepare("SELECT DISTINCT data FROM assenze WHERE stato = 'approvata' AND data BETWEEN ? AND ? ORDER BY data")
    .all(da, a)
    .flatMap(({ data }) => vociScoperte(db, data, imp).map((v) => ({ data, ...v })));
}

// decisioni già prese tra due date, con i sostituti
function elencoDecisioni(db, da, a = da) {
  const sost = db
    .prepare('SELECT s.id, s.copertura_id, s.operatore_id, s.tipo, s.ore, o.nome FROM sostituzioni s JOIN operatori o ON o.id = s.operatore_id WHERE s.data BETWEEN ? AND ? AND s.copertura_id IS NOT NULL ORDER BY s.id')
    .all(da, a);
  return db
    .prepare('SELECT c.*, o.nome AS assente FROM coperture c JOIN operatori o ON o.id = c.operatore_assente_id WHERE c.data BETWEEN ? AND ? ORDER BY c.data, c.fascia, o.nome COLLATE NOCASE')
    .all(da, a)
    .map((c) => ({
      id: c.id, data: c.data, assente: c.assente, operatore_assente_id: c.operatore_assente_id, fascia: c.fascia, tipo: c.tipo, etichetta: c.etichetta, esito: c.esito,
      // avviso = il sostituto ha visto l'avviso nella sua pagina? (visto | non_visto | senza_accesso | null)
      sostituti: sost.filter((s) => s.copertura_id === c.id).map(({ id, operatore_id, nome, tipo, ore }) => ({ operatore_id, nome, tipo, ore, avviso: statoAvviso(db, id, operatore_id) })),
    }));
}

// i motivi della migliore scelta scritti in chiaro, si leggono nella scheda della proposta
function motiviScelta(c, voce, cat) {
  const quando = voce.fascia === 'M' ? 'la mattina' : 'il pomeriggio';
  const m = [c.libero ? `libero ${quando}` : `ha già un incarico ${quando}`];
  if (c.debito > 0) m.push(`restituisce ${String(c.debito).replace('.', ',')} h a ${voce.assente} (giretto)`);
  if (c.conosce) {
    const sett = `settimana ${c.settConosce.join(' e ')}`;
    m.push({ SPORTELLO: `conosce lo sportello (ce l'ha in ${sett})`, RECEPTION: `fa già reception (${sett})`, 'VERDE ROSSO': `fa già linea rossa (${sett})` }[voce.tipo]
      ?? `ha già questo incarico (${sett})`);
  }
  if (cat === 'rosso' || cat === 'reception') m.push(`${c.conteggio} ${cat === 'reception' ? 'reception' : 'linee rosse'} nelle 3 settimane`);
  m.push(c.sostituzioni ? `${c.sostituzioni} ${c.sostituzioni === 1 ? 'sostituzione' : 'sostituzioni'} nel ciclo` : 'nessuna sostituzione nel ciclo');
  m.push(`${c.oreVerde} h di verde in settimana`);
  if (c.haSpazio === false) m.push('con le ore di verde della linea rossa supererebbe il tetto');
  return m;
}

// la linea rossa con le sue ore di verde non si spezza: le prende tutte la stessa persona (se supera il tetto lo dico, e propongo la versione oltre il tetto)
function verdeConLaRossa(ore, persona, carico, tetto) {
  if (!(ore > 0)) return { entro_tetto: { assegnazioni: [], scoperte: 0 }, oltre_tetto: null };
  if (persona == null) return { entro_tetto: { assegnazioni: [], scoperte: ore }, oltre_tetto: null };
  const dopo = (carico.get(persona) ?? 0) + ore;
  if (dopo <= tetto) return { entro_tetto: { assegnazioni: [{ operatore_id: persona, ore }], scoperte: 0 }, oltre_tetto: null };
  return {
    entro_tetto: { assegnazioni: [], scoperte: ore },
    oltre_tetto: { assegnazioni: [{ operatore_id: persona, ore, oltre_tetto: dopo - tetto }], scoperte: 0, supera_tetto: true },
  };
}

// "Mostra cambiamenti": assenze, decisioni e incarichi da decidere in una settimana vera
function cambiamentiSettimana(db, sess, da, a) {
  richiediAdmin(sess);
  let giorni;
  try { giorni = (parseData(a) - parseData(da)) / 86400000; } catch { throw new ErroreApp('DATA_NON_VALIDA', 'Data non valida'); }
  if (giorni < 0 || giorni > 31) throw new ErroreApp('DATI_NON_VALIDI', 'Intervallo di date non valido');
  return {
    assenze: db
      .prepare(`SELECT a.operatore_id, a.data, a.tipo, a.stato, o.nome FROM assenze a JOIN operatori o ON o.id = a.operatore_id
               WHERE a.data BETWEEN ? AND ? AND a.stato <> 'rifiutata' ORDER BY a.data, o.nome`)
      .all(da, a),
    decise: elencoDecisioni(db, da, a),
    da_decidere: incarichiScoperti(db, sess, da, a),
  };
}

// "Mostra cambiamenti": come è cambiata una settimana tipo da una data in poi
function modificheSettimanaTipo(db, sess, settimana, da) {
  richiediAdmin(sess);
  if (![1, 2, 3].includes(settimana)) throw new ErroreApp('DATI_NON_VALIDI', 'Settimana tipo non valida');
  return modificheGriglia(db, settimana, da);
}

function proposteGiorno(db, sess, data) {
  richiediAdmin(sess);
  try { parseData(data); } catch { throw new ErroreApp('DATA_NON_VALIDA', 'Data non valida'); }
  const g = giornoSettimana(data);
  if (g > 4) throw new ErroreApp('GIORNO_NON_LAVORATIVO', 'Giorno non lavorativo');
  const imp = impostazioni(db);
  const sett = settimanaTipo(data, imp.ancora_ciclo);
  const ciclo = numeroCiclo(data, imp.ancora_ciclo);
  const lun = lunediDi(data);
  // ufficio chiuso: non c'è niente da proporre
  const chiuso = motivoChiusura(db, data);
  if (chiuso) {
    return { data, settimana_tipo: sett, chiuso, presenti: { M: [], P: [] }, occupati: { M: [], P: [] }, carico_verde: {}, tetto_ore_verde: imp.tetto_ore_verde, decise: [], proposta_id: null, voci: [] };
  }

  return trans(db, () => {
    const assentiFascia = { M: new Set(), P: new Set() };
    for (const a of db.prepare("SELECT operatore_id, tipo FROM assenze WHERE data = ? AND stato = 'approvata'").all(data)) {
      for (const f of fasceDi(a.tipo)) assentiFascia[f].add(a.operatore_id);
    }
    const operatori = db.prepare('SELECT id, nome FROM operatori WHERE attivo = 1 ORDER BY nome COLLATE NOCASE, id').all();
    const nome = new Map(operatori.map((o) => [o.id, o.nome]));
    const celleGiorno = db.prepare('SELECT * FROM assegnazioni WHERE settimana_tipo = ? AND giorno = ?').all(sett, g);
    const sostGiorno = db.prepare('SELECT operatore_id, fascia, tipo FROM sostituzioni WHERE data = ?').all(data);
    const storico = storicoCiclo(db, ciclo);

    const oreVerdeSett = (opId) => {
      const base = oreVerdeSettimana(db, sett, opId);
      const ex = db
        .prepare("SELECT COALESCE(SUM(ore),0) t FROM sostituzioni WHERE operatore_id=? AND tipo IN ('VERDE','VERDE ROSSO') AND data BETWEEN ? AND ?")
        .get(opId, lun, aggiungiGiorni(lun, 4)).t;
      return base + ex;
    };
    // occupato = ha già un incarico (non verde) in quella fascia, dalla griglia o da una sostituzione già decisa
    const occupato = (id, f) => celleGiorno.some((c) => c.operatore_id === id && c.fascia === f && c.tipo !== 'VERDE')
      || sostGiorno.some((s) => s.operatore_id === id && s.fascia === f && s.tipo !== 'VERDE');
    const libero = (id, f) => !celleGiorno.some((c) => c.operatore_id === id && c.fascia === f) && !sostGiorno.some((s) => s.operatore_id === id && s.fascia === f);
    const presenti = { M: operatori.filter((o) => !assentiFascia.M.has(o.id)), P: operatori.filter((o) => !assentiFascia.P.has(o.id)) };
    const carico = new Map(operatori.map((o) => [o.id, oreVerdeSett(o.id)]));

    // per la migliore scelta mi servono: sostituzioni già fatte nel ciclo, chi conosce l'incarico, il carico del giorno
    const inizioCiclo = aggiungiGiorni(lunediDi(imp.ancora_ciclo), ciclo * 21);
    const sostCiclo = new Map(db.prepare('SELECT operatore_id, COUNT(*) n FROM sostituzioni WHERE data BETWEEN ? AND ? GROUP BY operatore_id')
      .all(inizioCiclo, aggiungiGiorni(inizioCiclo, 20)).map((r) => [r.operatore_id, r.n]));
    // giretto: ore di verde che uno ha fatto al posto di un altro nel ciclo. Chi è stato coperto le deve restituire
    // quando è l'altro a mancare; a fine ciclo il conto riparte da zero
    const fatte = new Map(db.prepare(`SELECT s.operatore_id AS chi, c.operatore_assente_id AS per, SUM(s.ore) AS ore
       FROM sostituzioni s JOIN coperture c ON c.id = s.copertura_id
       WHERE s.data BETWEEN ? AND ? AND s.tipo IN ('VERDE', 'VERDE ROSSO') GROUP BY s.operatore_id, c.operatore_assente_id`)
      .all(inizioCiclo, aggiungiGiorni(inizioCiclo, 20)).map((r) => [`${r.chi}|${r.per}`, r.ore]));
    const debito = (chi, assente) => Math.max(0, (fatte.get(`${assente}|${chi}`) ?? 0) - (fatte.get(`${chi}|${assente}`) ?? 0));
    const tutte = db.prepare('SELECT operatore_id, settimana_tipo, tipo, etichetta FROM assegnazioni').all();
    const luoghi = (t) => new Set(String(t ?? '').toLowerCase().split('/').map((x) => x.trim()).filter(Boolean));
    // settimane tipo dove ha già lo stesso incarico (stesso sportello anche solo in parte, reception, linea rossa)
    const conosce = (id, voce) => {
      const qui = luoghi(voce.etichetta);
      const stesso = (c) => (voce.tipo === 'RECEPTION' || voce.tipo === 'VERDE ROSSO'
        ? c.tipo === voce.tipo
        : c.tipo === voce.tipo && [...luoghi(c.etichetta)].some((x) => qui.has(x)));
      return [...new Set(tutte.filter((c) => c.operatore_id === id && stesso(c)).map((c) => c.settimana_tipo))].sort();
    };
    const incarichiGiorno = (id) => celleGiorno.filter((c) => c.operatore_id === id).length + sostGiorno.filter((x) => x.operatore_id === id).length;
    const classifica = (voce, cat) => classificaCandidati(presenti[voce.fascia].map((o) => {
      const sett = conosce(o.id, voce);
      return {
        id: o.id,
        // rosso e reception li può fare anche chi è al verde, sportello e altro solo chi è libero
        libero: cat === 'rosso' || cat === 'reception' ? !occupato(o.id, voce.fascia) : libero(o.id, voce.fascia),
        // la linea rossa va con le sue ore di verde: chi le prenderebbe sopra il tetto viene dopo
        haSpazio: voce.tipo !== 'VERDE ROSSO' || !(voce.ore > 0) || carico.get(o.id) + voce.ore <= imp.tetto_ore_verde,
        conosce: sett.length > 0, settConosce: sett,
        conteggio: (storico.get(o.id) ?? {})[cat] ?? 0, extra: (storico.get(o.id) ?? {}).extra ?? 0,
        debito: voce.tipo === 'VERDE ROSSO' ? debito(o.id, voce.operatore_assente_id) : 0,
        sostituzioni: sostCiclo.get(o.id) ?? 0, oreVerde: carico.get(o.id), incarichiGiorno: incarichiGiorno(o.id),
      };
    }), cat).map((c) => ({ operatore_id: c.id, nome: nome.get(c.id), libero: c.libero, conteggio: c.conteggio, motivi: motiviScelta(c, voce, cat) }));

    const voci = vociScoperte(db, data, imp).map((base) => {
      const f = base.fascia;
      const voce = { ...base };
      if (base.tipo === 'VERDE') {
        voce.verde = proponiVerde(base.ore, presenti[f].map((o) => ({ id: o.id, oreSettimana: carico.get(o.id), debito: debito(o.id, base.operatore_assente_id) })), imp.tetto_ore_verde, imp.ore_minime_verde);
        // chi restituisce ore all'assente lo scrivo, così si capisce perché viene prima
        for (const x of [...voce.verde.entro_tetto.assegnazioni, ...(voce.verde.oltre_tetto?.assegnazioni ?? [])]) {
          const d = debito(x.operatore_id, base.operatore_assente_id);
          if (d > 0) x.restituisce = d;
        }
      }
      if (base.tipo === 'VERDE ROSSO' || base.tipo === 'RECEPTION') {
        const cat = base.tipo === 'RECEPTION' ? 'reception' : 'rosso';
        voce.classifica = classifica(base, cat).slice(0, 6);
        const liberi = voce.classifica.filter((c) => c.libero);
        voce.candidato = liberi[0] ? { operatore_id: liberi[0].operatore_id, nome: liberi[0].nome, conteggio: liberi[0].conteggio } : null;
        voce.alternative = liberi.slice(1, 4).map(({ operatore_id, nome: n, conteggio }) => ({ operatore_id, nome: n, conteggio }));
        voce.categoria = cat;
        // la linea rossa con le sue ore di verde non si spezza: le prende tutte la stessa persona
        if (base.tipo === 'VERDE ROSSO') voce.verde = verdeConLaRossa(base.ore, voce.candidato?.operatore_id ?? null, carico, imp.tetto_ore_verde);
      }
      if (base.tipo === 'SPORTELLO' || base.tipo === 'ALTRO') {
        // qui solo consigli: indico la migliore con i motivi ma decide la coordinatrice
        voce.classifica = classifica(base, base.tipo === 'SPORTELLO' ? 'sportello' : 'altro').slice(0, 6);
        voce.consigli = voce.classifica.filter((c) => c.libero).slice(0, 5).map(({ operatore_id, nome: n }) => ({ operatore_id, nome: n, solo_consiglio: true }));
        voce.solo_consiglio = true;
      }
      return voce;
    });

    // rifaccio le proposte ancora aperte di quel giorno
    db.prepare("DELETE FROM proposte WHERE data = ? AND tipo = 'riassegnazione' AND stato = 'aperta'").run(data);
    const risposta = {
      data,
      settimana_tipo: sett,
      // serve per scegliere a mano: chi c'è, chi ha già un incarico, quante ore di verde ha in settimana
      presenti: { M: presenti.M.map(({ id, nome: n }) => ({ id, nome: n })), P: presenti.P.map(({ id, nome: n }) => ({ id, nome: n })) },
      occupati: { M: operatori.filter((o) => occupato(o.id, 'M')).map((o) => o.id), P: operatori.filter((o) => occupato(o.id, 'P')).map((o) => o.id) },
      carico_verde: Object.fromEntries(carico),
      tetto_ore_verde: imp.tetto_ore_verde,
      minimo_ore_verde: imp.ore_minime_verde,
      decise: elencoDecisioni(db, data),
      proposta_id: null,
      voci,
    };
    if (!voci.length) return risposta;
    const r = db
      .prepare("INSERT INTO proposte(tipo, data, dettaglio, creato_il) VALUES ('riassegnazione', ?, ?, ?)")
      .run(data, JSON.stringify({ voci }), Date.now());
    return { ...risposta, proposta_id: Number(r.lastInsertRowid) };
  });
}

// chi prende l'incarico non verde dell'assente
const TIPO_SOSTITUTO = { 'VERDE ROSSO': 'ROSSO', RECEPTION: 'RECEPTION', SPORTELLO: 'SPORTELLO', ALTRO: 'ALTRO' };

// la coordinatrice decide voce per voce (azione "conferma"): per ogni incarico scoperto dice chi sostituisce
// (il verde diviso tra più persone, una persona sola per rosso, reception e sportello) oppure lo lascia scoperto apposta.
// le voci non indicate restano da decidere e tornano nella proposta dopo. "accetta" applica le proposte del programma,
// gli sportelli restano da decidere (solo consigli). Senza questa conferma non applico niente.
function decidiProposta(db, sess, id, { azione, scelte = {}, voci = [] }) {
  richiediAdmin(sess);
  return trans(db, () => {
    const p = db.prepare('SELECT * FROM proposte WHERE id = ?').get(id);
    if (!p || p.stato !== 'aperta' || p.tipo !== 'riassegnazione') throw new ErroreApp('NON_TROVATA', 'Proposta non trovata o già decisa: ricarica la pagina', 404);
    const det = JSON.parse(p.dettaglio);

    if (azione === 'rifiuta') {
      db.prepare("UPDATE proposte SET stato='rifiutata', deciso_da=?, deciso_il=? WHERE id=?").run(sess.utente_id, Date.now(), id);
      registra(db, sess.utente_id, 'proposta_rifiutata', { id });
      return { stato: 'rifiutata' };
    }
    let decisioni;
    if (azione === 'accetta') {
      decisioni = det.voci.map((v, i) => {
        if (v.solo_consiglio) return null;
        const ver = v.verde ? (scelte[i] === 'oltre_tetto' && v.verde.oltre_tetto ? v.verde.oltre_tetto : v.verde.entro_tetto) : null;
        return { indice: i, verde: ver ? ver.assegnazioni.map((a) => ({ operatore_id: a.operatore_id, ore: a.ore })) : [], persona: v.candidato?.operatore_id ?? null };
      }).filter(Boolean);
    } else if (azione === 'conferma') {
      if (!Array.isArray(voci) || voci.length > 200) throw new ErroreApp('DATI_NON_VALIDI', 'Decisioni non valide');
      decisioni = voci;
    } else {
      throw new ErroreApp('DATI_NON_VALIDI', 'Azione non valida');
    }

    const imp = impostazioni(db);
    const ciclo = numeroCiclo(p.data, imp.ancora_ciclo);
    const assentiF = { M: new Set(), P: new Set() };
    for (const a of db.prepare("SELECT operatore_id, tipo FROM assenze WHERE data=? AND stato='approvata'").all(p.data)) {
      for (const f of fasceDi(a.tipo)) assentiF[f].add(a.operatore_id);
    }
    const attivo = db.prepare('SELECT 1 FROM operatori WHERE id=? AND attivo=1');
    const controllaPersona = (opId, f) => {
      if (!Number.isInteger(opId) || !attivo.get(opId)) throw new ErroreApp('OPERATORE_INESISTENTE', 'Operatore non trovato', 404);
      if (assentiF[f].has(opId)) throw new ErroreApp('OPERATORE_ASSENTE', 'Non si può assegnare un operatore assente', 409);
    };
    const giaDecisa = db.prepare('SELECT 1 FROM coperture WHERE data=? AND fascia=? AND operatore_assente_id=?');
    const nuova = db.prepare('INSERT INTO coperture(data, fascia, operatore_assente_id, tipo, etichetta, esito, proposta_id, deciso_da, deciso_il) VALUES (?,?,?,?,?,?,?,?,?)');
    const usate = new Set();
    const applicate = [];
    let decise = 0;

    for (const d of decisioni) {
      const v = Number.isInteger(d?.indice) ? det.voci[d.indice] : undefined;
      if (!v || usate.has(d.indice)) throw new ErroreApp('DATI_NON_VALIDI', 'Voce non valida');
      usate.add(d.indice);
      if (giaDecisa.get(p.data, v.fascia, v.operatore_assente_id)) throw new ErroreApp('GIA_DECISA', `Per ${v.assente} (${v.fascia}) c'è già una decisione: ricarica la pagina`, 409);
      const scoperto = d.scoperto === true;
      const daApplicare = [];
      if (!scoperto) {
        const verde = Array.isArray(d.verde) ? d.verde : [];
        if (verde.length && v.tipo !== 'VERDE' && v.tipo !== 'VERDE ROSSO') throw new ErroreApp('DATI_NON_VALIDI', 'Questo incarico non ha ore di verde');
        let tot = 0;
        for (const x of verde) {
          const ore = Number(x.ore);
          if (!(ore > 0) || !oreValide(ore)) throw new ErroreApp('DATI_NON_VALIDI', 'Ore non valide (multipli di 0,5)');
          controllaPersona(Number(x.operatore_id), v.fascia);
          tot += ore;
          daApplicare.push({ fascia: v.fascia, operatore_id: Number(x.operatore_id), tipo: 'VERDE', ore, etichetta: '' });
        }
        // ore 0 nella griglia vuol dire ore non indicate: quante le decide la coordinatrice
        if (v.ore > 0 && tot > v.ore + 1e-9) throw new ErroreApp('DATI_NON_VALIDI', `Per ${v.assente} hai assegnato ${tot} ore di verde, ma ne servono ${v.ore}`);
        if (d.persona != null && d.persona !== '') {
          if (!TIPO_SOSTITUTO[v.tipo]) throw new ErroreApp('DATI_NON_VALIDI', 'Per il verde indica le ore');
          const persona = Number(d.persona);
          controllaPersona(persona, v.fascia);
          daApplicare.push({ fascia: v.fascia, operatore_id: persona, tipo: TIPO_SOSTITUTO[v.tipo], ore: 0, etichetta: v.tipo === 'VERDE ROSSO' ? '' : v.etichetta });
        }
        if (!daApplicare.length) continue; // non ha scelto niente: resta da decidere
      }
      const c = nuova.run(p.data, v.fascia, v.operatore_assente_id, v.tipo, v.etichetta ?? '', scoperto ? 'scoperto' : 'sostituito', id, sess.utente_id, Date.now());
      // chi sostituisce viene avvisato: gli dico di chi è l'incarico e il motivo dell'assenza
      const info = { assente: v.assente, motivo: db.prepare('SELECT motivo FROM assenze WHERE id = ?').get(v.assenza_id)?.motivo ?? null };
      for (const s of daApplicare) applicaSostituzione(db, p.data, ciclo, s, id, Number(c.lastInsertRowid), info);
      applicate.push(...daApplicare);
      decise++;
    }
    if (!decise) throw new ErroreApp('NIENTE_DA_APPLICARE', 'Non hai scelto niente: indica chi sostituisce oppure "Lascia scoperto"');

    db.prepare('UPDATE proposte SET stato=?, deciso_da=?, deciso_il=? WHERE id=?').run(
      azione === 'accetta' ? 'accettata' : 'modificata', sess.utente_id, Date.now(), id
    );
    registra(db, sess.utente_id, azione === 'accetta' ? 'proposta_accettata' : 'proposta_decisa', { id, data: p.data, decise, sostituzioni: applicate });
    // chi sostituisce trova l'avviso nel sito; chi non ha ancora l'accesso lo deve avvisare lei di persona
    const chiSostituisce = [...new Set(applicate.map((s) => s.operatore_id))];
    const senzaAccesso = chiSostituisce.length
      ? db.prepare(`SELECT nome FROM operatori o WHERE id IN (${chiSostituisce.map(() => '?').join(',')}) AND NOT EXISTS (SELECT 1 FROM utenti u WHERE u.operatore_id = o.id) ORDER BY nome`).all(...chiSostituisce).map((o) => o.nome)
      : [];
    return { stato: azione === 'accetta' ? 'accettata' : 'modificata', decise, applicate: applicate.length, senza_accesso: senzaAccesso };
  });
}

// la coordinatrice torna indietro su una decisione: l'incarico torna da decidere
function annullaDecisione(db, sess, id) {
  richiediAdmin(sess);
  return trans(db, () => {
    const c = db.prepare('SELECT * FROM coperture WHERE id = ?').get(id);
    if (!c) throw new ErroreApp('NON_TROVATA', 'Decisione non trovata', 404);
    togliCopertura(db, sess.utente_id, c, 'annullata dall\'admin', 'decisione_cambiata');
    return { ok: true, data: c.data };
  });
}

// rotazione a ogni nuovo ciclo
function proponiRotazione(db, sess, cicloRiferimento) {
  richiediAdmin(sess);
  const imp = impostazioni(db);
  const storico = storicoCiclo(db, cicloRiferimento);
  const operatori = db.prepare('SELECT id, nome, in_rotazione FROM operatori WHERE attivo = 1').all().map((o) => ({
    id: o.id, nome: o.nome, in_rotazione: !!o.in_rotazione, storico: storico.get(o.id) ?? {},
  }));
  const celle = db.prepare('SELECT * FROM assegnazioni').all();
  const ruotabili = celle.filter((c) => ['RECEPTION', 'VERDE ROSSO', 'VERDE'].includes(c.tipo));
  const fissi = celle.filter((c) => !['RECEPTION', 'VERDE ROSSO', 'VERDE'].includes(c.tipo));
  // gli incarichi di chi non è in rotazione restano dove sono
  const nonRot = new Set(operatori.filter((o) => !o.in_rotazione).map((o) => o.id));
  const slot = ruotabili.filter((c) => !nonRot.has(c.operatore_id)).map((c) => ({
    id: c.id, settimana: c.settimana_tipo, giorno: c.giorno, fascia: c.fascia, tipo: c.tipo, ore: c.ore, operatore_id: c.operatore_id,
  }));
  const occupati = new Set([
    ...fissi.map((c) => `${c.operatore_id}|${c.settimana_tipo}|${c.giorno}|${c.fascia}`),
    ...ruotabili.filter((c) => nonRot.has(c.operatore_id)).map((c) => `${c.operatore_id}|${c.settimana_tipo}|${c.giorno}|${c.fascia}`),
  ]);
  const r = ruotaIncarichi(slot, operatori, occupati, imp);
  // i nomi servono anche per chi è disattivato (può avere ancora incarichi nella griglia)
  const nome = new Map(db.prepare('SELECT id, nome FROM operatori').all().map((o) => [o.id, o.nome]));
  // una riga "Operatore 13 -> Operatore 13" non cambia niente: non è un cambio
  const cambiati = r.assegnazioni.filter((a) => a.operatore_id !== slot.find((s) => s.id === a.slot_id).operatore_id);
  const dettaglio = {
    ciclo_riferimento: cicloRiferimento,
    cambi: cambiati.map((a) => {
      const c = celle.find((x) => x.id === a.slot_id);
      return { slot_id: a.slot_id, settimana: c.settimana_tipo, giorno: c.giorno, fascia: c.fascia, tipo: c.tipo, ore: c.ore,
        da: nome.get(c.operatore_id), da_id: c.operatore_id, a: nome.get(a.operatore_id), operatore_id: a.operatore_id };
    }),
    invariati: r.assegnazioni.length - cambiati.length,
    // gli incarichi che non si riescono a riassegnare: dicono chi li ha e perché restano com'erano
    scoperti: r.scoperti.map((x) => ({ ...x, persona: nome.get(x.operatore_id) ?? null })),
  };
  return trans(db, () => {
    db.prepare("DELETE FROM proposte WHERE tipo = 'rotazione' AND stato = 'aperta'").run();
    const ins = db.prepare("INSERT INTO proposte(tipo, data, dettaglio, creato_il) VALUES ('rotazione', NULL, ?, ?)")
      .run(JSON.stringify(dettaglio), Date.now());
    return { proposta_id: Number(ins.lastInsertRowid), ...dettaglio };
  });
}

function decidiRotazione(db, sess, id, { azione }) {
  richiediAdmin(sess);
  return trans(db, () => {
    const p = db.prepare("SELECT * FROM proposte WHERE id = ? AND tipo = 'rotazione'").get(id);
    if (!p || p.stato !== 'aperta') throw new ErroreApp('NON_TROVATA', 'Proposta non trovata o già decisa', 404);
    if (azione === 'rifiuta') {
      db.prepare("UPDATE proposte SET stato='rifiutata', deciso_da=?, deciso_il=? WHERE id=?").run(sess.utente_id, Date.now(), id);
      registra(db, sess.utente_id, 'rotazione_rifiutata', { id });
      return { stato: 'rifiutata' };
    }
    if (azione !== 'accetta') throw new ErroreApp('DATI_NON_VALIDI', 'Azione non valida');
    const det = JSON.parse(p.dettaglio);
    const obsoleta = () => new ErroreApp('PROPOSTA_OBSOLETA', 'La proposta non si può più applicare: la griglia è cambiata da quando è stata calcolata, oppure due incarichi finirebbero alla stessa persona nella stessa fascia. Premi «Proponi la nuova rotazione» per ricalcolarla.', 409);
    // riassegno le persone sulle posizioni: prima libero le celle, poi le riempio (c'è il vincolo di unicità)
    const righe = det.cambi.map((c) => ({ c, riga: db.prepare('SELECT * FROM assegnazioni WHERE id = ?').get(c.slot_id) }));
    // ogni cella deve esistere ancora ed essere di chi era quando ho calcolato la proposta
    if (righe.some((x) => !x.riga || (x.c.da_id !== undefined && x.riga.operatore_id !== x.c.da_id))) throw obsoleta();
    // e dopo i cambi nessuno deve trovarsi in due celle nello stesso momento
    const spostate = new Set(righe.map((x) => x.riga.id));
    const quando = (o, c) => `${o}|${c.settimana_tipo}|${c.giorno}|${c.fascia}`;
    const occupate = new Set(db.prepare('SELECT * FROM assegnazioni').all().filter((c) => !spostate.has(c.id)).map((c) => quando(c.operatore_id, c)));
    for (const { c, riga } of righe) {
      if (occupate.has(quando(c.operatore_id, riga))) throw obsoleta();
      occupate.add(quando(c.operatore_id, riga));
    }
    for (const { riga } of righe) db.prepare('DELETE FROM assegnazioni WHERE id = ?').run(riga.id);
    try {
      for (const { c, riga } of righe) {
        db.prepare('INSERT INTO assegnazioni(settimana_tipo,giorno,fascia,operatore_id,tipo,etichetta,ore) VALUES (?,?,?,?,?,?,?)').run(
          riga.settimana_tipo, riga.giorno, riga.fascia, c.operatore_id, riga.tipo, riga.etichetta, riga.ore
        );
      }
    } catch (e) {
      if (/UNIQUE|constraint/i.test(String(e.message))) throw obsoleta();
      throw e;
    }
    for (const { riga } of righe) segnaCambioCella(db, sess.utente_id, 'rotazione', riga, riga, null);
    for (const { c, riga } of righe) segnaCambioCella(db, sess.utente_id, 'rotazione', { ...riga, operatore_id: c.operatore_id }, null, riga);
    db.prepare("UPDATE proposte SET stato='accettata', deciso_da=?, deciso_il=? WHERE id=?").run(sess.utente_id, Date.now(), id);
    registra(db, sess.utente_id, 'rotazione_accettata', { id, cambi: det.cambi.length });
    return { stato: 'accettata', cambi: det.cambi.length };
  });
}

// nome e livello dicono chi ha fatto la modifica (per gli operatori il nome è quello in griglia)
function registroModifiche(db, sess, limite = 200) {
  richiediAdmin(sess);
  return db
    .prepare(
      `SELECT r.id, r.ts, r.azione, r.dettaglio, u.login, COALESCE(u.nome, o.nome, u.login) AS nome, u.livello
       FROM registro r LEFT JOIN utenti u ON u.id = r.utente_id LEFT JOIN operatori o ON o.id = u.operatore_id
       ORDER BY r.id DESC LIMIT ?`
    )
    .all(Math.min(Number(limite) || 200, 1000));
}

module.exports = {
  aggiornaOperatore,
  REGOLE_IMPOSTAZIONI, elencoOperatori, creaOperatore, impostaAttivo, cambiaAttivo, controlliGriglia, aggiornaImpostazioni, griglia, impostaCella, mieiIncarichi,
  riepilogoConteggi, proposteGiorno, decidiProposta, incarichiScoperti, annullaDecisione, cambiamentiSettimana, modificheSettimanaTipo, proponiRotazione, decidiRotazione, registroModifiche,
  TIPI,
};
