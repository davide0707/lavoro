'use strict';

const S = require('../sicurezza');
const { ErroreApp } = require('../errori');
const { trans, registra } = require('../db');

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

function creaAdmin(db, login, password) {
  const err = S.validaPassword(password, { login });
  if (err) throw new ErroreApp('PASSWORD_DEBOLE', err);
  if (!/^[a-z0-9._-]{3,40}$/i.test(login)) throw new ErroreApp('LOGIN_NON_VALIDO', 'Login non valido');
  return trans(db, () => {
    const r = db
      .prepare("INSERT INTO utenti(ruolo, login, pw_hash, creato_il) VALUES ('admin', ?, ?, ?)")
      .run(login.toLowerCase(), S.hashPassword(password), Date.now());
    registra(db, Number(r.lastInsertRowid), 'admin_creato', { login: login.toLowerCase() });
    return Number(r.lastInsertRowid);
  });
}

// reimposta = true: nuovo invito per chi ha già l'account (password dimenticata, telefono perso...)
function creaInvito(db, adminId, operatoreId, reimposta = false) {
  const op = db.prepare('SELECT id FROM operatori WHERE id = ? AND attivo = 1').get(operatoreId);
  if (!op) throw new ErroreApp('OPERATORE_INESISTENTE', 'Operatore non trovato', 404);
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
    return codice; // lo vede una volta sola la coordinatrice, nel database tengo solo l'hash
  });
}

function registraOperatore(db, codiceInvito, password) {
  const err = S.validaPassword(password);
  if (err) throw new ErroreApp('PASSWORD_DEBOLE', err);
  const hash = S.sha256(S.normalizzaInvito(codiceInvito));
  return trans(db, () => {
    const inv = db.prepare('SELECT * FROM inviti WHERE codice_hash = ?').get(hash);
    // stesso messaggio per tutti i casi, così non si capisce quali codici esistono
    const KO = new ErroreApp('INVITO_NON_VALIDO', 'Invito non valido o scaduto', 400);
    if (!inv || inv.usato_il !== null || inv.scade_il < Date.now()) throw KO;
    const op = db.prepare('SELECT * FROM operatori WHERE id = ? AND attivo = 1').get(inv.operatore_id);
    if (!op) throw KO;
    const errLogin = S.validaPassword(password, { login: op.codice });
    if (errLogin) throw new ErroreApp('PASSWORD_DEBOLE', errLogin);
    const esistente = db.prepare('SELECT id FROM utenti WHERE operatore_id = ?').get(op.id);
    if (esistente) {
      // reimpostazione: l'operatore sceglie una nuova password e chiudo tutte le sue sessioni
      // con la nuova password l'account si sblocca anche se era bloccato per i tentativi sbagliati
      db.prepare('UPDATE utenti SET pw_hash = ?, tentativi_falliti = 0, bloccato_fino = 0 WHERE id = ?').run(S.hashPassword(password), esistente.id);
      db.prepare('DELETE FROM sessioni WHERE utente_id = ?').run(esistente.id);
      db.prepare('UPDATE inviti SET usato_il = ? WHERE id = ?').run(Date.now(), inv.id);
      registra(db, esistente.id, 'password_reimpostata', { operatore_id: op.id });
      return { operatore_id: op.id, reimpostato: true };
    }
    const r = db
      .prepare("INSERT INTO utenti(ruolo, login, operatore_id, pw_hash, creato_il) VALUES ('operatore', ?, ?, ?, ?)")
      .run(op.codice.toLowerCase(), op.id, S.hashPassword(password), Date.now());
    db.prepare('UPDATE inviti SET usato_il = ? WHERE id = ?').run(Date.now(), inv.id);
    registra(db, Number(r.lastInsertRowid), 'operatore_registrato', { operatore_id: op.id });
    return { operatore_id: op.id };
  });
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
    throw new ErroreApp('ACCOUNT_BLOCCATO', `Troppe password sbagliate: l'accesso è bloccato per altri ${S.attesaInChiaro(u.bloccato_fino - adesso)}. Puoi riprovare dopo, oppure chiedere alla coordinatrice un nuovo codice per scegliere una nuova password.`, 423);
  }
  // un operatore disattivato non entra (stessa risposta di una password sbagliata, per non dire nulla di più)
  if (u.operatore_id && !db.prepare('SELECT attivo FROM operatori WHERE id = ?').get(u.operatore_id)?.attivo) {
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
  const s = db
    .prepare(
      `SELECT s.token_hash, s.csrf, s.mfa_ok, s.scade_il, s.ultimo_uso, u.id AS utente_id, u.ruolo, u.login, u.operatore_id, u.totp_attivo
       FROM sessioni s JOIN utenti u ON u.id = s.utente_id
       LEFT JOIN operatori o ON o.id = u.operatore_id
       WHERE s.token_hash = ? AND (u.operatore_id IS NULL OR o.attivo = 1)`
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

module.exports = { troppiTentativi, modalitaProva, creaAdmin, creaInvito, registraOperatore, login, sessione, logout, iniziaMfa, confermaMfa };
