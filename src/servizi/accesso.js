'use strict';

const S = require('../sicurezza');
const { ErroreApp } = require('../errori');
const { trans, registra } = require('../db');
const { MAX_COORDINATORI_RELATIVI } = require('../domain/costanti');

const DURATA_SESSIONE_ADMIN = 60 * 60 * 1000; // 1 ora in tutto
const DURATA_SESSIONE_OPERATORE = 8 * 60 * 60 * 1000;
// inattività: se per un po' nessuno fa niente la sessione si chiude (le richieste automatiche della pagina non contano)
const INATTIVITA_ADMIN = 15 * 60 * 1000;
const INATTIVITA_OPERATORE = 60 * 60 * 1000;
// quante sessioni insieme per utente: quelle più vecchie le chiudo
const MAX_SESSIONI_ADMIN = 2;
const MAX_SESSIONI_OPERATORE = 4;
const DURATA_INVITO = 7 * 24 * 60 * 60 * 1000;
const MAX_FALLITI = 5;
const BLOCCO_MS = 15 * 60 * 1000;

// la modalità di prova (codice 000000 per la verifica a due passaggi) esiste solo con INSECURE_LOCAL=1 e mai in produzione;
// il server si rifiuta comunque di partire in questa modalità fuori da questo computer
const modalitaProva = () => process.env.INSECURE_LOCAL === '1' && process.env.NODE_ENV !== 'production';

// l'errore per troppi tentativi dice anche quanto aspettare
function troppiTentativi(ms) {
  return new ErroreApp('TROPPI_TENTATIVI', `Troppi tentativi: riprova tra ${S.attesaInChiaro(ms)}`, 429, { riprova_tra_secondi: Math.max(1, Math.ceil(ms / 1000)) });
}

// crea il coordinatore assoluto (da terminale). Ce n'è uno solo: il relativo si invita dall'app
function creaAdmin(db, login, password, nome = null) {
  const err = S.validaPassword(password, { login });
  if (err) throw new ErroreApp('PASSWORD_DEBOLE', err);
  if (!/^[a-z0-9._-]{3,40}$/i.test(login)) throw new ErroreApp('LOGIN_NON_VALIDO', 'Login non valido');
  const nomeOk = typeof nome === 'string' && nome.trim().length >= 2 ? nome.trim().slice(0, 80) : null;
  return trans(db, () => {
    const gia = db.prepare("SELECT login FROM utenti WHERE livello = 'assoluto'").get();
    if (gia) throw new ErroreApp('ASSOLUTO_ESISTENTE', `C'è già il coordinatore assoluto («${gia.login}»). Il coordinatore relativo si invita dall'app: Coordinatori → Invita.`, 409);
    if (db.prepare('SELECT 1 FROM utenti WHERE login = ?').get(login.toLowerCase())) throw new ErroreApp('LOGIN_USATO', 'Questo nome utente è già usato', 409);
    const r = db
      .prepare("INSERT INTO utenti(ruolo, livello, login, nome, pw_hash, creato_il) VALUES ('admin', 'assoluto', ?, ?, ?, ?)")
      .run(login.toLowerCase(), nomeOk, S.hashPassword(password), Date.now());
    registra(db, Number(r.lastInsertRowid), 'admin_creato', { login: login.toLowerCase(), livello: 'assoluto' });
    return Number(r.lastInsertRowid);
  });
}

// reimposta = true: nuovo invito per chi ha già l'account (password dimenticata, telefono perso...)
function creaInvito(db, adminId, operatoreId, reimposta = false) {
  const op = db.prepare('SELECT id FROM operatori WHERE id = ? AND attivo = 1').get(operatoreId);
  if (!op) throw new ErroreApp('OPERATORE_INESISTENTE', 'Operatore non trovato', 404);
  // il coordinatore relativo nei turni ha l'accesso da coordinatore: si gestisce da «Coordinatori», mai con un invito da operatore
  if (db.prepare("SELECT 1 FROM utenti WHERE operatore_id = ? AND ruolo = 'admin'").get(operatoreId)) {
    throw new ErroreApp('COORDINATORE_COLLEGATO', 'Questa persona è un coordinatore: il suo accesso si gestisce da «Coordinatori»', 409);
  }
  if (db.prepare('SELECT 1 FROM inviti_coordinatori WHERE operatore_id = ? AND usato_il IS NULL AND scade_il > ?').get(operatoreId, Date.now())) {
    throw new ErroreApp('INVITO_COORDINATORE_IN_CORSO', 'Per questa persona c\'è già un invito da coordinatore relativo: aspetta che lo usi, oppure annullalo da «Coordinatori»', 409);
  }
  if (!reimposta && db.prepare('SELECT 1 FROM utenti WHERE operatore_id = ?').get(operatoreId)) {
    throw new ErroreApp('GIA_REGISTRATO', 'Questo operatore ha già un account', 409);
  }
  const codice = S.codiceInvito();
  return trans(db, () => {
    // un solo invito valido per operatore: i vecchi non usati li annullo
    db.prepare('UPDATE inviti SET scade_il = 0 WHERE operatore_id = ? AND usato_il IS NULL').run(operatoreId);
    db.prepare('INSERT INTO inviti(codice_hash, operatore_id, scade_il, creato_da) VALUES (?,?,?,?)').run(
      S.sha256(S.normalizzaInvito(codice)), operatoreId, Date.now() + DURATA_INVITO, adminId
    );
    registra(db, adminId, reimposta ? 'invito_reimpostazione' : 'invito_creato', { operatore_id: operatoreId });
    return codice; // lo vede una volta sola chi lo crea, nel database tengo solo l'hash
  });
}

// registrazione con un codice di invito: da operatore oppure (se il codice è di quelli per i coordinatori) da coordinatore relativo
function registraOperatore(db, codiceInvito, password) {
  const err = S.validaPassword(password);
  if (err) throw new ErroreApp('PASSWORD_DEBOLE', err);
  const hash = S.sha256(S.normalizzaInvito(codiceInvito));
  return trans(db, () => {
    const inv = db.prepare('SELECT * FROM inviti WHERE codice_hash = ?').get(hash);
    // stesso messaggio per tutti i casi, così non si capisce quali codici esistono
    const KO = new ErroreApp('INVITO_NON_VALIDO', 'Invito non valido o scaduto', 400);
    if (!inv) {
      const invC = db.prepare('SELECT * FROM inviti_coordinatori WHERE codice_hash = ?').get(hash);
      if (!invC || invC.usato_il !== null || invC.scade_il < Date.now()) throw KO;
      return registraCoordinatore(db, invC, password, KO);
    }
    if (inv.usato_il !== null || inv.scade_il < Date.now()) throw KO;
    const op = db.prepare('SELECT * FROM operatori WHERE id = ? AND attivo = 1').get(inv.operatore_id);
    if (!op) throw KO;
    const errLogin = S.validaPassword(password, { login: op.codice });
    if (errLogin) throw new ErroreApp('PASSWORD_DEBOLE', errLogin);
    const esistente = db.prepare('SELECT id, ruolo FROM utenti WHERE operatore_id = ?').get(op.id);
    // un invito da operatore non tocca mai l'account di un coordinatore
    if (esistente?.ruolo === 'admin') throw KO;
    if (esistente) {
      // reimpostazione: l'operatore sceglie una nuova password e chiudo tutte le sue sessioni
      // con la nuova password l'account si sblocca anche se era bloccato per i tentativi sbagliati
      db.prepare('UPDATE utenti SET pw_hash = ?, tentativi_falliti = 0, bloccato_fino = 0 WHERE id = ?').run(S.hashPassword(password), esistente.id);
      db.prepare('DELETE FROM sessioni WHERE utente_id = ?').run(esistente.id);
      db.prepare('UPDATE inviti SET usato_il = ? WHERE id = ?').run(Date.now(), inv.id);
      registra(db, esistente.id, 'password_reimpostata', { operatore_id: op.id });
      return { operatore_id: op.id, reimpostato: true, login: op.codice.toLowerCase() };
    }
    // il codice è anche il nome utente: se un coordinatore lo usa già lo dico chiaro invece di dare un errore del database
    if (db.prepare('SELECT 1 FROM utenti WHERE login = ?').get(op.codice.toLowerCase())) {
      throw new ErroreApp('LOGIN_USATO', 'Il codice di questo operatore è già il nome utente di un altro account: chiedi al coordinamento di cambiarlo e di darti un nuovo invito', 409);
    }
    const r = db
      .prepare("INSERT INTO utenti(ruolo, login, operatore_id, pw_hash, creato_il) VALUES ('operatore', ?, ?, ?, ?)")
      .run(op.codice.toLowerCase(), op.id, S.hashPassword(password), Date.now());
    db.prepare('UPDATE inviti SET usato_il = ? WHERE id = ?').run(Date.now(), inv.id);
    registra(db, Number(r.lastInsertRowid), 'operatore_registrato', { operatore_id: op.id });
    return { operatore_id: op.id, login: op.codice.toLowerCase() };
  });
}

// dentro la transazione della registrazione: nuovo coordinatore relativo, oppure nuova password per uno che c'è già.
// Al primo accesso configura la verifica a due passaggi, come l'assoluto
function registraCoordinatore(db, inv, password, KO) {
  const adesso = Date.now();
  if (inv.utente_id != null) {
    const u = db.prepare("SELECT * FROM utenti WHERE id = ? AND ruolo = 'admin' AND livello = 'relativo' AND attivo = 1").get(inv.utente_id);
    if (!u) throw KO;
    const errLogin = S.validaPassword(password, { login: u.login });
    if (errLogin) throw new ErroreApp('PASSWORD_DEBOLE', errLogin);
    // spesso si chiede un nuovo accesso perché si è perso il telefono: anche la verifica a due passaggi si rifà da capo
    db.prepare('UPDATE utenti SET pw_hash = ?, tentativi_falliti = 0, bloccato_fino = 0, totp_segreto = NULL, totp_attivo = 0 WHERE id = ?').run(S.hashPassword(password), u.id);
    db.prepare('DELETE FROM sessioni WHERE utente_id = ?').run(u.id);
    db.prepare('UPDATE inviti_coordinatori SET usato_il = ? WHERE id = ?').run(adesso, inv.id);
    registra(db, u.id, 'password_reimpostata', { coordinatore: true, livello: u.livello });
    return { reimpostato: true, coordinatore: true, livello: u.livello, login: u.login };
  }
  const attivi = db.prepare("SELECT COUNT(*) n FROM utenti WHERE ruolo = 'admin' AND livello = 'relativo' AND attivo = 1").get().n;
  if (attivi >= MAX_COORDINATORI_RELATIVI) throw new ErroreApp('LIMITE_COORDINATORI', 'C\'è già un coordinatore relativo: questo invito non si può più usare. Chiedi al coordinatore assoluto.', 409);
  if (db.prepare('SELECT 1 FROM utenti WHERE login = ?').get(inv.login)) throw new ErroreApp('LOGIN_USATO', 'Il nome utente scelto per te non è più libero: chiedi un nuovo invito', 409);
  const errLogin = S.validaPassword(password, { login: inv.login });
  if (errLogin) throw new ErroreApp('PASSWORD_DEBOLE', errLogin);
  let operatoreId = null;
  if (inv.calendario === 'esistente') {
    const op = db.prepare('SELECT id FROM operatori WHERE id = ? AND attivo = 1').get(inv.operatore_id);
    if (!op || db.prepare('SELECT 1 FROM utenti WHERE operatore_id = ?').get(op.id)) {
      throw new ErroreApp('OPERATORE_GIA_COLLEGATO', 'La persona dei turni scelta per te non è più disponibile: chiedi un nuovo invito', 409);
    }
    operatoreId = op.id;
  }
  const r = db
    .prepare("INSERT INTO utenti(ruolo, livello, login, nome, operatore_id, pw_hash, creato_il) VALUES ('admin', 'relativo', ?, ?, ?, ?, ?)")
    .run(inv.login, inv.nome, operatoreId, S.hashPassword(password), adesso);
  const utenteId = Number(r.lastInsertRowid);
  db.prepare('UPDATE inviti_coordinatori SET usato_il = ? WHERE id = ?').run(adesso, inv.id);
  registra(db, utenteId, 'coordinatore_registrato', { livello: 'relativo', login: inv.login, nome: inv.nome, operatore_id: operatoreId, calendario: inv.calendario });
  // «nuovo»: entra nei turni adesso, in fondo all'elenco
  if (inv.calendario === 'nuovo') entraNeiTurni(db, utenteId, utenteId);
  return { coordinatore: true, livello: 'relativo', login: inv.login };
}

// il coordinatore relativo entra nei turni: riattivo il suo operatore oppure lo creo (stesso nome, in fondo all'elenco, in rotazione).
// Va chiamata dentro una transazione; chi = chi lo fa (lui stesso o l'assoluto)
function entraNeiTurni(db, utenteId, chi) {
  const u = db.prepare('SELECT * FROM utenti WHERE id = ?').get(utenteId);
  if (u.operatore_id != null) {
    const op = db.prepare('SELECT attivo FROM operatori WHERE id = ?').get(u.operatore_id);
    if (op?.attivo) return { operatore_id: u.operatore_id, creato: false };
    db.prepare('UPDATE operatori SET attivo = 1 WHERE id = ?').run(u.operatore_id);
    registra(db, chi, 'operatore_riattivato', { id: u.operatore_id, coordinatore: utenteId });
    return { operatore_id: u.operatore_id, creato: false };
  }
  const usati = new Set(db.prepare('SELECT codice FROM operatori').all().map((x) => x.codice));
  const base = u.login.replace(/[^a-z0-9._-]/g, '').slice(0, 18) || 'coord';
  let codice = base.length >= 2 ? base : `${base}co`;
  for (let k = 2; usati.has(codice); k++) codice = `${base.slice(0, 17)}${k}`;
  const posizione = (db.prepare('SELECT MAX(posizione) m FROM operatori').get().m ?? 0) + 1;
  const id = Number(db.prepare('INSERT INTO operatori(nome, ruolo, codice, posizione, in_rotazione) VALUES (?, \'operatore\', ?, ?, 1)').run(u.nome ?? u.login, codice, posizione).lastInsertRowid);
  db.prepare('UPDATE utenti SET operatore_id = ? WHERE id = ?').run(id, utenteId);
  registra(db, chi, 'operatore_creato', { id, codice, coordinatore: utenteId });
  return { operatore_id: id, creato: true };
}

function login(db, { login: nome, password }, limitatore, ip) {
  // nome e password devono essere testo: oggetti e numeri non devono arrivare ai controlli
  if (typeof nome !== 'string' || typeof password !== 'string' || nome.length > 80 || password.length > 256) {
    throw new ErroreApp('CREDENZIALI_ERRATE', 'Credenziali non corrette', 401);
  }
  const chiave = `${ip}|${nome.toLowerCase()}`;
  if (!limitatore.controlla(chiave) || !limitatore.controlla(`ip|${ip}`)) throw troppiTentativi(Math.max(limitatore.attesaMs(chiave), limitatore.attesaMs(`ip|${ip}`)));
  const u = db.prepare('SELECT * FROM utenti WHERE login = ?').get(nome.toLowerCase());
  const adesso = Date.now();
  const generico = new ErroreApp('CREDENZIALI_ERRATE', 'Credenziali non corrette', 401);
  if (!u) {
    S.verificaPassword(password, S.FITTIZIO);
    limitatore.registra(chiave); limitatore.registra(`ip|${ip}`);
    throw generico;
  }
  if (u.bloccato_fino > adesso) {
    // un account bloccato non entra neanche con la password giusta. Faccio comunque il calcolo così i tempi sono uguali
    S.verificaPassword(password, u.pw_hash);
    limitatore.registra(chiave); limitatore.registra(`ip|${ip}`);
    throw new ErroreApp('ACCOUNT_BLOCCATO', `Troppe password sbagliate: l'accesso è bloccato per altri ${S.attesaInChiaro(u.bloccato_fino - adesso)}. Puoi riprovare dopo, oppure chiedere al coordinamento un nuovo codice per scegliere una nuova password.`, 423);
  }
  // un operatore o un coordinatore disattivato non entra (stessa risposta di una password sbagliata, per non dire nulla di più).
  // Il coordinatore relativo che è uscito dai turni invece entra: l'operatore spento è solo la sua parte nei turni
  const disattivato = !u.attivo || (u.ruolo === 'operatore' && u.operatore_id && !db.prepare('SELECT attivo FROM operatori WHERE id = ?').get(u.operatore_id)?.attivo);
  if (disattivato) {
    S.verificaPassword(password, u.pw_hash);
    limitatore.registra(chiave); limitatore.registra(`ip|${ip}`);
    throw generico;
  }
  if (!S.verificaPassword(password, u.pw_hash)) {
    limitatore.registra(chiave); limitatore.registra(`ip|${ip}`);
    const f = u.tentativi_falliti + 1;
    const blocca = f >= MAX_FALLITI;
    db.prepare('UPDATE utenti SET tentativi_falliti = ?, bloccato_fino = ? WHERE id = ?').run(blocca ? 0 : f, blocca ? adesso + BLOCCO_MS : 0, u.id);
    registra(db, u.id, blocca ? 'account_bloccato' : 'login_fallito', { ip, tentativi: f });
    throw generico;
  }
  // accesso riuscito: se la password era salvata con parametri più deboli di quelli di adesso la rifaccio
  if (S.serveNuovoHash(u.pw_hash)) db.prepare('UPDATE utenti SET pw_hash = ? WHERE id = ?').run(S.hashPassword(password), u.id);
  db.prepare('UPDATE utenti SET tentativi_falliti = 0, bloccato_fino = 0 WHERE id = ?').run(u.id);
  const token = S.tokenCasuale();
  const csrf = S.tokenCasuale(16);
  const durata = u.ruolo === 'admin' ? DURATA_SESSIONE_ADMIN : DURATA_SESSIONE_OPERATORE;
  trans(db, () => {
    db.prepare('DELETE FROM sessioni WHERE scade_il < ?').run(adesso);
    db.prepare('INSERT INTO sessioni(token_hash, utente_id, csrf, mfa_ok, scade_il, creato_il, ultimo_uso) VALUES (?,?,?,0,?,?,?)').run(
      S.sha256(token), u.id, csrf, adesso + durata, adesso, adesso
    );
    // poche sessioni insieme: chiudo le più vecchie
    const max = u.ruolo === 'admin' ? MAX_SESSIONI_ADMIN : MAX_SESSIONI_OPERATORE;
    db.prepare('DELETE FROM sessioni WHERE utente_id = ? AND token_hash NOT IN (SELECT token_hash FROM sessioni WHERE utente_id = ? ORDER BY creato_il DESC, rowid DESC LIMIT ?)').run(u.id, u.id, max);
  });
  registra(db, u.id, 'login', { ip });
  return {
    token,
    csrf,
    ruolo: u.ruolo,
    mfa: u.ruolo === 'admin' ? (u.totp_attivo ? 'richiesta' : 'da_configurare') : 'non_prevista',
    durata,
  };
}

// passivo = controllo automatico della pagina, non conta come attività e non allunga la sessione
function sessione(db, token, { passivo = false } = {}) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  // un coordinatore disattivato non ha più sessioni valide; il relativo fuori dai turni sì (in_calendario dice se è nei turni)
  const s = db
    .prepare(
      `SELECT s.token_hash, s.csrf, s.mfa_ok, s.scade_il, s.ultimo_uso, u.id AS utente_id, u.ruolo, u.login, u.operatore_id, u.totp_attivo,
              u.livello, u.nome AS nome_utente, o.nome AS nome_operatore, (u.operatore_id IS NOT NULL AND o.attivo = 1) AS in_calendario
       FROM sessioni s JOIN utenti u ON u.id = s.utente_id
       LEFT JOIN operatori o ON o.id = u.operatore_id
       WHERE s.token_hash = ? AND u.attivo = 1 AND (u.ruolo = 'admin' OR u.operatore_id IS NULL OR o.attivo = 1)`
    )
    .get(S.sha256(token));
  if (!s) return null;
  const adesso = Date.now();
  const inattivita = s.ruolo === 'admin' ? INATTIVITA_ADMIN : INATTIVITA_OPERATORE;
  if (s.scade_il < adesso || adesso - s.ultimo_uso > inattivita) {
    db.prepare('DELETE FROM sessioni WHERE token_hash = ?').run(s.token_hash);
    return null;
  }
  // aggiorno al massimo ogni 30 secondi, non voglio scrivere nel database a ogni richiesta
  if (!passivo && adesso - s.ultimo_uso > 30000) db.prepare('UPDATE sessioni SET ultimo_uso = ? WHERE token_hash = ?').run(adesso, s.token_hash);
  return s;
}

function logout(db, token) {
  db.prepare('DELETE FROM sessioni WHERE token_hash = ?').run(S.sha256(token));
}

// l'admin deve fare la verifica a due passaggi in ogni sessione
function iniziaMfa(db, sess) {
  if (sess.ruolo !== 'admin') throw new ErroreApp('NON_AUTORIZZATO', 'Non autorizzato', 403);
  if (sess.totp_attivo) throw new ErroreApp('MFA_GIA_ATTIVA', 'Verifica a due passaggi già attiva', 409);
  const segreto = S.nuovoSegretoTotp();
  db.prepare('UPDATE utenti SET totp_segreto = ? WHERE id = ?').run(segreto, sess.utente_id);
  return { segreto, uri: S.uriTotp(segreto, sess.login) };
}

function confermaMfa(db, sess, codice, limitatore, ip) {
  if (sess.ruolo !== 'admin') throw new ErroreApp('NON_AUTORIZZATO', 'Non autorizzato', 403);
  // due contatori, uno per indirizzo e uno per account: chi ha rubato la password non può provare i codici cambiando indirizzo
  const chiave = `mfa|${sess.utente_id}|${ip}`;
  const chiaveAccount = `mfa|${sess.utente_id}`;
  if (!limitatore.controlla(chiave) || !limitatore.controlla(chiaveAccount)) throw troppiTentativi(Math.max(limitatore.attesaMs(chiave), limitatore.attesaMs(chiaveAccount)));
  const u = db.prepare('SELECT totp_segreto FROM utenti WHERE id = ?').get(sess.utente_id);
  // solo in locale (INSECURE_LOCAL=1) il codice 000000 va bene per provare
  const codiceLocale = modalitaProva() && String(codice) === '000000';
  if (!codiceLocale && (!u.totp_segreto || !S.verificaTotp(u.totp_segreto, codice))) {
    limitatore.registra(chiave);
    limitatore.registra(chiaveAccount);
    registra(db, sess.utente_id, 'mfa_fallita', {});
    throw new ErroreApp('CODICE_ERRATO', 'Codice non corretto', 401);
  }
  db.prepare('UPDATE utenti SET totp_attivo = 1 WHERE id = ?').run(sess.utente_id);
  db.prepare('UPDATE sessioni SET mfa_ok = 1 WHERE token_hash = ?').run(sess.token_hash);
  registra(db, sess.utente_id, 'mfa_ok', {});
}

module.exports = { troppiTentativi, modalitaProva, creaAdmin, creaInvito, registraOperatore, entraNeiTurni, login, sessione, logout, iniziaMfa, confermaMfa, DURATA_INVITO };
