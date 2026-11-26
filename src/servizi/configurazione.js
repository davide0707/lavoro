'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ErroreApp } = require('../errori');
const { trans, registra, impostazioni } = require('../db');
const { richiediAdmin, livelloDi, soloAssoluto } = require('./ruoli');
const { segnaCambioCella } = require('./storico');
const { REGOLE_IMPOSTAZIONI } = require('./programma');
const { parseData } = require('../domain/ciclo');
const { sha256 } = require('../sicurezza');
const { IMPOSTAZIONI_DEFAULT, TIPI_ASSENZA } = require('../domain/costanti');

// Salvare, togliere e ripristinare la configurazione.
// Nel file ci sono operatori, griglia, impostazioni, chiusure, assenze, decisioni, sostituzioni e conteggi.
// NON ci sono mai: password, chiavi della verifica a due passaggi, sessioni, inviti, registro delle modifiche.
// Il registro non si tocca (è la prova di cosa è stato fatto) e gli account dei coordinatori restano, con la loro riga nei turni.

const FORMATO = 'turni-ufficio-configurazione';
const VERSIONE = 1;
const FRASE_SVUOTA = 'TOGLI TUTTO';
const FRASE_RIPRISTINA = 'RIPRISTINA';
const TIPI_INCARICO = ['VERDE', 'VERDE ROSSO', 'RECEPTION', 'SPORTELLO', 'ALTRO'];
const TIPI_SOSTITUZIONE = [...TIPI_INCARICO, 'ROSSO'];
const LIMITI = { operatori: 500, assegnazioni: 20000, chiusure: 5000, assenze: 60000, coperture: 60000, sostituzioni: 120000, conteggi: 60000 };

// ---------- lettura dello stato attuale ----------

function contenutoAttuale(db) {
  const tutte = (sql) => db.prepare(sql).all().map((r) => ({ ...r }));
  return {
    impostazioni: impostazioni(db),
    operatori: tutte('SELECT id, nome, codice, posizione, in_rotazione, attivo FROM operatori ORDER BY id'),
    assegnazioni: tutte('SELECT settimana_tipo, giorno, fascia, operatore_id, tipo, etichetta, ore FROM assegnazioni ORDER BY settimana_tipo, giorno, fascia, operatore_id'),
    chiusure: tutte('SELECT data, motivo FROM chiusure ORDER BY data'),
    assenze: tutte('SELECT id, operatore_id, data, tipo, stato, oltre_massimale, motivazione, origine, creato_il, (deciso_da IS NOT NULL) AS deciso, deciso_il, motivo, gruppo FROM assenze ORDER BY id'),
    coperture: tutte('SELECT id, data, fascia, operatore_assente_id, tipo, etichetta, esito, deciso_il FROM coperture ORDER BY id'),
    sostituzioni: tutte('SELECT id, data, fascia, operatore_id, tipo, etichetta, ore, copertura_id, creato_il FROM sostituzioni ORDER BY id'),
    conteggi: tutte('SELECT operatore_id, ciclo, verde_ore, rosso, reception, extra_ore FROM conteggi ORDER BY operatore_id, ciclo'),
  };
}

const conta = (c) => ({
  operatori: c.operatori.length, incarichi: c.assegnazioni.length, chiusure: c.chiusure.length,
  assenze: c.assenze.length, decisioni: c.coperture.length, sostituzioni: c.sostituzioni.length,
});

// il controllo serve a scoprire un file rovinato o modificato a mano, non è una firma
const controllo = (contenuto) => sha256(JSON.stringify(contenuto));

function salvaConfigurazione(db, sess) {
  richiediAdmin(sess);
  const contenuto = contenutoAttuale(db);
  registra(db, sess.utente_id, 'configurazione_salvata', conta(contenuto));
  return { formato: FORMATO, versione: VERSIONE, creato_il: Date.now(), contenuto, controllo: controllo(contenuto) };
}

// ---------- controllo del file ----------
// Il file arriva da fuori: si accetta solo se ogni valore è del tipo giusto, nei limiti e coerente con gli altri.
// Se c'è anche un solo problema non si cambia niente.

const errore = (testo) => new ErroreApp('FILE_NON_VALIDO', `Il file non va bene: ${testo}`);
const oggetto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const intero = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
const testo = (x, max, { vuoto = false } = {}) => typeof x === 'string' && x.length <= max && (vuoto || x.length > 0);
const testoONull = (x, max) => x === null || x === undefined || testo(x, max, { vuoto: true });
const dataValida = (x) => { try { parseData(x); return Number(x.slice(0, 4)) >= 2000 && Number(x.slice(0, 4)) <= 2100; } catch { return false; } };
const mezzeOre = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 100 && Math.abs(Math.round(x * 2) / 2 - x) < 1e-9;
const lista = (x, nome) => {
  if (!Array.isArray(x)) throw errore(`manca l'elenco «${nome}»`);
  if (x.length > LIMITI[nome]) throw errore(`troppe voci in «${nome}»`);
  return x;
};
const soloChiavi = (r, chiavi, dove) => {
  if (!oggetto(r)) throw errore(`una voce di «${dove}» non è valida`);
  const strane = Object.keys(r).filter((k) => !chiavi.includes(k));
  if (strane.length) throw errore(`in «${dove}» ci sono campi che non conosco (${strane.slice(0, 3).join(', ')})`);
};

function validaContenuto(c) {
  if (!oggetto(c)) throw errore('manca il contenuto');
  const attese = ['impostazioni', 'operatori', 'assegnazioni', 'chiusure', 'assenze', 'coperture', 'sostituzioni', 'conteggi'];
  if (Object.keys(c).length !== attese.length || !attese.every((k) => Object.hasOwn(c, k))) throw errore('le sezioni non sono quelle attese');

  // impostazioni: ogni valore deve passare le stesse regole del programma
  if (!oggetto(c.impostazioni)) throw errore('le impostazioni non sono valide');
  for (const [k, v] of Object.entries(c.impostazioni)) {
    if (!Object.hasOwn(REGOLE_IMPOSTAZIONI, k)) throw errore(`impostazione sconosciuta («${k}»)`);
    let ok = false;
    try { ok = REGOLE_IMPOSTAZIONI[k][0](v); } catch { ok = false; }
    if (!ok) throw errore(REGOLE_IMPOSTAZIONI[k][1]);
  }

  const ops = lista(c.operatori, 'operatori');
  const idOp = new Set(), codici = new Set();
  for (const o of ops) {
    soloChiavi(o, ['id', 'nome', 'codice', 'posizione', 'in_rotazione', 'attivo'], 'operatori');
    if (!intero(o.id, 1, 1e9) || idOp.has(o.id)) throw errore('un operatore ha un numero non valido o ripetuto');
    if (!testo(o.nome, 80) || o.nome.trim().length < 2) throw errore('un operatore ha un nome non valido');
    if (typeof o.codice !== 'string' || !/^[A-Za-z0-9._-]{2,20}$/.test(o.codice) || codici.has(o.codice.toLowerCase())) throw errore('un operatore ha un codice non valido o ripetuto');
    if (!(o.posizione === null || intero(o.posizione, 1, 100000))) throw errore('un operatore ha una posizione non valida');
    if (![0, 1].includes(o.in_rotazione) || ![0, 1].includes(o.attivo)) throw errore('un operatore ha valori non validi');
    idOp.add(o.id); codici.add(o.codice.toLowerCase());
  }
  const opOk = (id) => idOp.has(id);

  const unica = new Set();
  for (const a of lista(c.assegnazioni, 'assegnazioni')) {
    soloChiavi(a, ['settimana_tipo', 'giorno', 'fascia', 'operatore_id', 'tipo', 'etichetta', 'ore'], 'assegnazioni');
    if (!intero(a.settimana_tipo, 1, 3) || !intero(a.giorno, 0, 4) || !['M', 'P'].includes(a.fascia) || !opOk(a.operatore_id)) throw errore('un incarico della griglia non è valido');
    if (!TIPI_INCARICO.includes(a.tipo) || !testo(a.etichetta, 60, { vuoto: true }) || !mezzeOre(a.ore)) throw errore('un incarico della griglia ha tipo, nome o ore non validi');
    const k = `${a.settimana_tipo}|${a.giorno}|${a.fascia}|${a.operatore_id}`;
    if (unica.has(k)) throw errore('la griglia ha una persona due volte nella stessa cella');
    unica.add(k);
  }

  const date = new Set();
  for (const x of lista(c.chiusure, 'chiusure')) {
    soloChiavi(x, ['data', 'motivo'], 'chiusure');
    if (!dataValida(x.data) || !testo(x.motivo, 80) || date.has(x.data)) throw errore('una chiusura non è valida o è ripetuta');
    date.add(x.data);
  }

  const idAss = new Set(), attive = new Set();
  const righeAss = lista(c.assenze, 'assenze');
  for (const a of righeAss) {
    soloChiavi(a, ['id', 'operatore_id', 'data', 'tipo', 'stato', 'oltre_massimale', 'motivazione', 'origine', 'creato_il', 'deciso', 'deciso_il', 'motivo', 'gruppo'], 'assenze');
    if (!intero(a.id, 1, 1e12) || idAss.has(a.id) || !opOk(a.operatore_id) || !dataValida(a.data)) throw errore('un\'assenza ha numero, persona o data non validi');
    if (!TIPI_ASSENZA.includes(a.tipo) || !['approvata', 'in_attesa_admin', 'rifiutata'].includes(a.stato) || ![0, 1].includes(a.oltre_massimale)
      || !['operatore', 'admin'].includes(a.origine) || ![0, 1].includes(a.deciso)) throw errore('un\'assenza ha valori non validi');
    if (!intero(a.creato_il, 0, 4102444800000) || !(a.deciso_il === null || intero(a.deciso_il, 0, 4102444800000))) throw errore('un\'assenza ha un orario non valido');
    if (!testoONull(a.motivazione, 400) || !testoONull(a.motivo, 300)) throw errore('un\'assenza ha un testo troppo lungo');
    if (a.stato !== 'rifiutata') {
      // la stessa persona non può avere due assenze valide uguali nello stesso giorno
      const k = `${a.operatore_id}|${a.data}|${a.tipo}`;
      if (attive.has(k)) throw errore('c\'è un\'assenza ripetuta');
      attive.add(k);
    }
    idAss.add(a.id);
  }
  for (const a of righeAss) if (!(a.gruppo === null || a.gruppo === undefined || idAss.has(a.gruppo))) throw errore('un\'assenza è collegata a un\'altra che non esiste');

  const idCop = new Set(), copChiavi = new Set();
  for (const x of lista(c.coperture, 'coperture')) {
    soloChiavi(x, ['id', 'data', 'fascia', 'operatore_assente_id', 'tipo', 'etichetta', 'esito', 'deciso_il'], 'coperture');
    if (!intero(x.id, 1, 1e12) || idCop.has(x.id) || !dataValida(x.data) || !['M', 'P'].includes(x.fascia) || !opOk(x.operatore_assente_id)) throw errore('una decisione non è valida');
    if (!TIPI_SOSTITUZIONE.includes(x.tipo) || !testo(x.etichetta, 60, { vuoto: true }) || !['sostituito', 'scoperto'].includes(x.esito) || !intero(x.deciso_il, 0, 4102444800000)) throw errore('una decisione ha valori non validi');
    const k = `${x.data}|${x.fascia}|${x.operatore_assente_id}`;
    if (copChiavi.has(k)) throw errore('c\'è una decisione ripetuta');
    copChiavi.add(k); idCop.add(x.id);
  }

  const idSost = new Set();
  for (const s of lista(c.sostituzioni, 'sostituzioni')) {
    soloChiavi(s, ['id', 'data', 'fascia', 'operatore_id', 'tipo', 'etichetta', 'ore', 'copertura_id', 'creato_il'], 'sostituzioni');
    if (!intero(s.id, 1, 1e12) || idSost.has(s.id) || !dataValida(s.data) || !['M', 'P'].includes(s.fascia) || !opOk(s.operatore_id)) throw errore('una sostituzione non è valida');
    if (!TIPI_SOSTITUZIONE.includes(s.tipo) || !testo(s.etichetta, 60, { vuoto: true }) || !mezzeOre(s.ore) || !intero(s.creato_il, 0, 4102444800000)) throw errore('una sostituzione ha valori non validi');
    if (!(s.copertura_id === null || idCop.has(s.copertura_id))) throw errore('una sostituzione è collegata a una decisione che non esiste');
    idSost.add(s.id);
  }

  const cont = new Set();
  for (const n of lista(c.conteggi, 'conteggi')) {
    soloChiavi(n, ['operatore_id', 'ciclo', 'verde_ore', 'rosso', 'reception', 'extra_ore'], 'conteggi');
    if (!opOk(n.operatore_id) || !intero(n.ciclo, -1000, 100000) || ![n.verde_ore, n.extra_ore].every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 100000)
      || !intero(n.rosso, 0, 100000) || !intero(n.reception, 0, 100000)) throw errore('un conteggio non è valido');
    const k = `${n.operatore_id}|${n.ciclo}`;
    if (cont.has(k)) throw errore('c\'è un conteggio ripetuto');
    cont.add(k);
  }
  return c;
}

// controlla il file intero (formato, versione, controllo di integrità, contenuto)
function validaFile(file) {
  if (!oggetto(file)) throw errore('non è un file di configurazione');
  if (file.formato !== FORMATO) throw errore('non è un file salvato da questo programma');
  if (file.versione !== VERSIONE) throw errore(`la versione ${file.versione} non è supportata`);
  if (!intero(file.creato_il, 0, 4102444800000)) throw errore('manca la data di salvataggio');
  validaContenuto(file.contenuto);
  if (typeof file.controllo !== 'string' || file.controllo !== controllo(file.contenuto)) throw errore('il contenuto è stato modificato o si è rovinato (il controllo non torna)');
  return file;
}

// ---------- copia di sicurezza prima di cambiare ----------

function copiaDiSicurezza(db, cartella, etichetta) {
  if (!cartella) return [];
  const marca = new Date().toISOString().replace(/[:.]/g, '-');
  const nomi = [];
  try {
    fs.mkdirSync(cartella, { recursive: true, mode: 0o700 });
    const json = path.join(cartella, `configurazione-prima-di-${etichetta}-${marca}.json`);
    const contenuto = contenutoAttuale(db);
    fs.writeFileSync(json, JSON.stringify({ formato: FORMATO, versione: VERSIONE, creato_il: Date.now(), contenuto, controllo: controllo(contenuto) }), { mode: 0o600 });
    nomi.push(path.basename(json));
    // copia intera del database (ci sono anche gli account): solo se il database è un file
    if (db.prepare('PRAGMA database_list').all()[0].file) {
      const sqlite = path.join(cartella, `database-prima-di-${etichetta}-${marca}.sqlite`);
      db.exec(`VACUUM INTO '${sqlite.replace(/'/g, "''")}'`);
      try { fs.chmodSync(sqlite, 0o600); } catch { /* il sistema non supporta i permessi */ }
      nomi.push(path.basename(sqlite));
    }
  } catch (e) {
    throw new ErroreApp('COPIA_NON_RIUSCITA', 'Non sono riuscito a fare la copia di sicurezza, quindi non ho cambiato niente', 500);
  }
  return nomi;
}

// ---------- cambiare i dati ----------

const TABELLE_DA_SVUOTARE = ['notifiche', 'avvisi', 'sostituzioni', 'coperture', 'proposte', 'assenze', 'assegnazioni', 'conteggi', 'chiusure'];

// toglie le cose che dipendono dagli operatori che non restano (nell'ordine giusto: prima chi dipende, poi gli operatori)
function svuotaDati(db, restano) {
  for (const t of TABELLE_DA_SVUOTARE) db.exec(`DELETE FROM ${t}`);
  const fuori = (col) => (restano.length ? `${col} NOT IN (${restano.map(() => '?').join(',')})` : '1 = 1');
  db.prepare(`DELETE FROM sessioni WHERE utente_id IN (SELECT id FROM utenti WHERE ruolo = 'operatore' AND (operatore_id IS NULL OR ${fuori('operatore_id')}))`).run(...restano);
  db.prepare(`DELETE FROM utenti WHERE ruolo = 'operatore' AND (operatore_id IS NULL OR ${fuori('operatore_id')})`).run(...restano);
  db.prepare(`DELETE FROM inviti WHERE ${fuori('operatore_id')}`).run(...restano);
  db.prepare(`DELETE FROM inviti_coordinatori WHERE operatore_id IS NOT NULL AND ${fuori('operatore_id')}`).run(...restano);
  db.prepare(`DELETE FROM operatori WHERE ${fuori('id')}`).run(...restano);
}

// la riga nei turni dei coordinatori (il relativo che partecipa) non si cancella mai con «Togli tutto» o «Ripristina»:
// è legata al suo account. Solo se il file usa lo stesso numero per un'altra persona (codice diverso) il coordinatore esce dai turni.
function righeDeiCoordinatori(db, file = null) {
  const nelFile = new Map((file?.contenuto.operatori ?? []).map((o) => [o.id, o.codice.toLowerCase()]));
  return db.prepare("SELECT u.id AS utente_id, u.livello, COALESCE(u.nome, u.login) AS nome, u.operatore_id, o.codice, o.attivo FROM utenti u JOIN operatori o ON o.id = u.operatore_id WHERE u.ruolo = 'admin'")
    .all().map((x) => ({ ...x, scollegato: nelFile.has(x.operatore_id) && nelFile.get(x.operatore_id) !== x.codice }));
}

// il coordinatore relativo non può usare il ripristino per darsi assenze approvate che adesso non ha (sarebbe approvarsele da solo):
// se il file gliene dà di nuove, il ripristino lo fa solo l'assoluto
function assenzeNuoveDeiRelativi(db, file, righe) {
  const relativi = righe.filter((x) => x.livello === 'relativo' && !x.scollegato);
  return relativi.filter((x) => {
    const ora = new Set(db.prepare("SELECT data, tipo FROM assenze WHERE operatore_id = ? AND stato = 'approvata'").all(x.operatore_id).map((a) => `${a.data}|${a.tipo}`));
    return file.contenuto.assenze.some((a) => a.operatore_id === x.operatore_id && a.stato === 'approvata' && !ora.has(`${a.data}|${a.tipo}`));
  }).map((x) => x.nome);
}

function celleAttuali(db) {
  return db.prepare('SELECT settimana_tipo, giorno, fascia, operatore_id, tipo, etichetta, ore FROM assegnazioni').all().map((r) => ({ ...r }));
}

// nella storia della griglia resta traccia di cosa è cambiato (così "Mostra cambiamenti" non si confonde)
function segnaCambiGriglia(db, utenteId, origine, prima, dopo, operatoriChePresenti) {
  const chiave = (c) => `${c.settimana_tipo}|${c.giorno}|${c.fascia}|${c.operatore_id}`;
  const p = new Map(prima.map((c) => [chiave(c), c])), d = new Map(dopo.map((c) => [chiave(c), c]));
  for (const k of new Set([...p.keys(), ...d.keys()])) {
    const a = p.get(k) ?? null, b = d.get(k) ?? null;
    const rif = b ?? a;
    if (!operatoriChePresenti.has(rif.operatore_id)) continue;
    segnaCambioCella(db, utenteId, origine, rif, a, b);
  }
  // la storia delle persone che non ci sono più non serve a niente
  db.exec('DELETE FROM storico_griglia WHERE operatore_id NOT IN (SELECT id FROM operatori)');
}

function riepilogoRisultato(db) {
  return conta(contenutoAttuale(db));
}

function anteprima(db, sess, file) {
  richiediAdmin(sess);
  validaFile(file);
  const c = file.contenuto;
  const attuali = db.prepare('SELECT id, nome FROM operatori').all();
  const nelFile = new Set(c.operatori.map((o) => o.id));
  const coordinatori = righeDeiCoordinatori(db, file);
  const restanoComunque = new Set(coordinatori.filter((x) => !x.scollegato).map((x) => x.operatore_id));
  const rimossi = attuali.filter((o) => !nelFile.has(o.id) && !restanoComunque.has(o.id));
  const conAccount = db.prepare("SELECT operatore_id FROM utenti WHERE ruolo = 'operatore'").all().map((x) => x.operatore_id);
  const codiceDi = new Map(c.operatori.map((o) => [o.id, o.codice.toLowerCase()]));
  const accountTenuti = db.prepare("SELECT operatore_id, login FROM utenti WHERE ruolo = 'operatore'").all().filter((u) => codiceDi.get(u.operatore_id) === u.login).length;
  return {
    salvato_il: file.creato_il,
    nel_file: conta(c),
    ora: riepilogoRisultato(db),
    operatori_che_spariscono: rimossi.map((o) => o.nome),
    account_che_restano: accountTenuti,
    account_che_si_perdono: conAccount.length - accountTenuti,
    // il coordinatore relativo nei turni: resta (con la griglia e le assenze del file) oppure esce dai turni se il file ha un'altra persona al suo posto
    coordinatori_nei_turni: coordinatori.map((x) => ({ nome: x.nome, resta: !x.scollegato })),
    // il file darebbe al relativo assenze approvate che adesso non ha: il ripristino lo può fare solo l'assoluto
    serve_assoluto: livelloDi(db, sess) !== 'assoluto' && assenzeNuoveDeiRelativi(db, file, coordinatori).length > 0,
  };
}

function ripristina(db, sess, { file, conferma } = {}, { cartellaBackup = null } = {}) {
  richiediAdmin(sess);
  if (conferma !== FRASE_RIPRISTINA) throw new ErroreApp('CONFERMA_MANCANTE', `Per ripristinare scrivi «${FRASE_RIPRISTINA}»`);
  validaFile(file);
  const c = file.contenuto;
  if (livelloDi(db, sess) !== 'assoluto' && assenzeNuoveDeiRelativi(db, file, righeDeiCoordinatori(db, file)).length) {
    throw soloAssoluto('Questo file contiene assenze approvate del coordinatore relativo che adesso non ci sono: il ripristino lo può fare solo il coordinatore assoluto');
  }
  const copia = copiaDiSicurezza(db, cartellaBackup, 'ripristino');
  return trans(db, () => {
    const prima = celleAttuali(db);
    const coordinatori = righeDeiCoordinatori(db, file);
    for (const x of coordinatori.filter((y) => y.scollegato)) {
      db.prepare('UPDATE utenti SET operatore_id = NULL WHERE id = ?').run(x.utente_id);
      registra(db, sess.utente_id, 'coordinatore_fuori_dai_turni', { id: x.utente_id, operatore_id: x.operatore_id, motivo: 'ripristino' });
    }
    // chi ha deciso un'assenza che c'era già resta lo stesso; per le altre risulta chi ripristina
    const decisori = new Map(db.prepare('SELECT id, operatore_id, data, tipo, stato, deciso_da FROM assenze WHERE deciso_da IS NOT NULL').all().map((r) => [r.id, r]));
    const restano = [...new Set([...c.operatori.map((o) => o.id), ...coordinatori.filter((x) => !x.scollegato).map((x) => x.operatore_id)])];
    svuotaDati(db, restano);
    try {
      const op = db.prepare(`INSERT INTO operatori(id, nome, ruolo, codice, posizione, in_rotazione, attivo) VALUES (?,?, 'operatore', ?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, codice = excluded.codice, posizione = excluded.posizione, in_rotazione = excluded.in_rotazione, attivo = excluded.attivo`);
      for (const o of c.operatori) op.run(o.id, o.nome.trim(), o.codice.toLowerCase(), o.posizione, o.in_rotazione, o.attivo);
    } catch (e) {
      if (/UNIQUE/.test(String(e.message))) throw errore('due operatori finirebbero con lo stesso codice');
      throw e;
    }
    // un account vale solo se il codice dell'operatore è ancora quello con cui si registrò; chi è disattivato non entra
    // (il coordinatore relativo con la riga dei turni spenta invece continua a entrare)
    db.exec(`DELETE FROM sessioni WHERE utente_id IN (SELECT u.id FROM utenti u JOIN operatori o ON o.id = u.operatore_id WHERE u.ruolo = 'operatore' AND (u.login <> o.codice OR o.attivo = 0))`);
    db.exec(`DELETE FROM utenti WHERE id IN (SELECT u.id FROM utenti u JOIN operatori o ON o.id = u.operatore_id WHERE u.ruolo = 'operatore' AND u.login <> o.codice)`);
    for (const [k, v] of Object.entries(c.impostazioni)) db.prepare('UPDATE impostazioni SET valore = ? WHERE chiave = ?').run(JSON.stringify(v), k);
    const asg = db.prepare('INSERT INTO assegnazioni(settimana_tipo, giorno, fascia, operatore_id, tipo, etichetta, ore) VALUES (?,?,?,?,?,?,?)');
    for (const a of c.assegnazioni) asg.run(a.settimana_tipo, a.giorno, a.fascia, a.operatore_id, a.tipo, a.etichetta, a.ore);
    const ch = db.prepare('INSERT INTO chiusure(data, motivo, creato_il, creato_da) VALUES (?,?,?,?)');
    for (const x of c.chiusure) ch.run(x.data, x.motivo, Date.now(), sess.utente_id);
    const esiste = db.prepare('SELECT 1 FROM utenti WHERE id = ?');
    const decisoDa = (a) => {
      if (!a.deciso) return null;
      const p = decisori.get(a.id);
      const stessa = p && p.operatore_id === a.operatore_id && p.data === a.data && p.tipo === a.tipo && p.stato === a.stato && esiste.get(p.deciso_da);
      return stessa ? p.deciso_da : sess.utente_id;
    };
    const as = db.prepare('INSERT INTO assenze(id, operatore_id, data, tipo, stato, oltre_massimale, motivazione, origine, creato_il, deciso_da, deciso_il, motivo, gruppo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const a of c.assenze) as.run(a.id, a.operatore_id, a.data, a.tipo, a.stato, a.oltre_massimale, a.motivazione ?? null, a.origine, a.creato_il, decisoDa(a), a.deciso_il, a.motivo ?? null, a.gruppo ?? null);
    const co = db.prepare('INSERT INTO coperture(id, data, fascia, operatore_assente_id, tipo, etichetta, esito, proposta_id, deciso_da, deciso_il) VALUES (?,?,?,?,?,?,?,NULL,?,?)');
    for (const x of c.coperture) co.run(x.id, x.data, x.fascia, x.operatore_assente_id, x.tipo, x.etichetta, x.esito, sess.utente_id, x.deciso_il);
    const so = db.prepare('INSERT INTO sostituzioni(id, data, fascia, operatore_id, tipo, etichetta, ore, proposta_id, copertura_id, creato_il) VALUES (?,?,?,?,?,?,?,NULL,?,?)');
    for (const s of c.sostituzioni) so.run(s.id, s.data, s.fascia, s.operatore_id, s.tipo, s.etichetta, s.ore, s.copertura_id, s.creato_il);
    const cn = db.prepare('INSERT INTO conteggi(operatore_id, ciclo, verde_ore, rosso, reception, extra_ore) VALUES (?,?,?,?,?,?)');
    for (const n of c.conteggi) cn.run(n.operatore_id, n.ciclo, n.verde_ore, n.rosso, n.reception, n.extra_ore);
    segnaCambiGriglia(db, sess.utente_id, 'importazione', prima, celleAttuali(db), new Set(restano));
    const usciti = coordinatori.filter((x) => x.scollegato).map((x) => x.nome);
    registra(db, sess.utente_id, 'configurazione_ripristinata', { salvata_il: file.creato_il, ...conta(c), copia, coordinatori_usciti_dai_turni: usciti });
    return { ok: true, ora: riepilogoRisultato(db), copia, coordinatori_usciti_dai_turni: usciti };
  });
}

function svuota(db, sess, { conferma, impostazioni: ripristinaImpostazioni = false } = {}, { cartellaBackup = null } = {}) {
  richiediAdmin(sess);
  if (conferma !== FRASE_SVUOTA) throw new ErroreApp('CONFERMA_MANCANTE', `Per togliere tutto scrivi «${FRASE_SVUOTA}»`);
  const copia = copiaDiSicurezza(db, cartellaBackup, 'svuotare');
  return trans(db, () => {
    const prima = celleAttuali(db);
    const tolto = conta(contenutoAttuale(db));
    // resta solo la riga nei turni dei coordinatori (vuota: niente incarichi né assenze)
    const restano = righeDeiCoordinatori(db).map((x) => x.operatore_id);
    tolto.operatori -= restano.length;
    svuotaDati(db, restano);
    if (ripristinaImpostazioni === true) {
      for (const [k, v] of Object.entries(IMPOSTAZIONI_DEFAULT)) db.prepare('UPDATE impostazioni SET valore = ? WHERE chiave = ?').run(JSON.stringify(v), k);
    }
    segnaCambiGriglia(db, sess.utente_id, 'modifica', prima, [], new Set(restano));
    registra(db, sess.utente_id, 'dati_svuotati', { ...tolto, impostazioni_iniziali: ripristinaImpostazioni === true, copia });
    return { ok: true, tolto, copia };
  });
}

module.exports = { salvaConfigurazione, anteprima, ripristina, svuota, validaFile, contenutoAttuale, FRASE_SVUOTA, FRASE_RIPRISTINA };
