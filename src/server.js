'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { apri, verificaRegistro } = require('./db');
const { ErroreApp } = require('./errori');
const { LimitatoreTentativi, attesaInChiaro } = require('./sicurezza');
const A = require('./servizi/accesso');
const AS = require('./servizi/assenze');
const P = require('./servizi/programma');
const N = require('./servizi/notifiche');
const RI = require('./servizi/riepilogo');
const CH = require('./servizi/chiusure');
const CF = require('./servizi/configurazione');
const X = require('./servizi/excel');
const CO = require('./servizi/coordinatori');
const { livelloDi } = require('./servizi/ruoli');
const { oggi } = require('./domain/oggi');
const { creaDatiDemo } = require('./servizi/demo');

const PUBLIC = path.join(__dirname, '..', 'public');
const MAX_BODY = 2 * 1024 * 1024;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

// CSP: vieto tutto tranne quello che serve e che arriva dal sito stesso (niente script o stili scritti dentro la pagina)
const CSP = ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'self'", "font-src 'self'",
  "manifest-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'"];

function intestazioniSicurezza(secure) {
  return {
    'Content-Security-Policy': [...CSP, ...(secure ? ['upgrade-insecure-requests'] : [])].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'geolocation=(), camera=(), microphone=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'X-DNS-Prefetch-Control': 'off',
    'Origin-Agent-Cluster': '?1',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    // HSTS solo online con HTTPS, in locale non ha senso
    ...(secure ? { 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains' } : {}),
  };
}

// chi modifica dati deve arrivare dal nostro sito: guardo Sec-Fetch-Site e Origin, che il browser manda sempre
function controllaOrigine(req) {
  const rifiuta = () => new ErroreApp('CSRF', 'Richiesta non valida', 403);
  const sf = req.headers['sec-fetch-site'];
  if (sf !== undefined && sf !== 'same-origin' && sf !== 'none') throw rifiuta();
  const origine = req.headers.origin;
  if (origine !== undefined) {
    let host;
    try { host = new URL(origine).host; } catch { throw rifiuta(); } // compreso "Origin: null"
    if (host !== req.headers.host) throw rifiuta();
  }
}

// indirizzo di chi chiede: con un proxy fidato prendo l'ultimo X-Forwarded-For, che lo aggiunge il proxy e non si può falsificare
function indirizzoClient(req, fiduciaProxy) {
  if (fiduciaProxy) {
    const x = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (x.length) return x[x.length - 1].slice(0, 64);
  }
  return req.socket.remoteAddress || 'sconosciuto';
}

function leggiCorpo(req, binario = false) {
  return new Promise((resolve, reject) => {
    const parti = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > MAX_BODY) { reject(new ErroreApp('TROPPO_GRANDE', 'Richiesta troppo grande', 413)); req.destroy(); return; }
      parti.push(c);
    });
    req.on('end', () => {
      const buf = Buffer.concat(parti);
      if (binario) return resolve(buf);
      if (!buf.length) return resolve({});
      try { resolve(JSON.parse(buf.toString('utf8'))); } catch { reject(new ErroreApp('JSON_NON_VALIDO', 'JSON non valido')); }
    });
    req.on('error', reject);
  });
}

function cookieSessione(req, COOKIE) {
  const h = req.headers.cookie || '';
  for (const p of h.split(';')) {
    const [k, ...v] = p.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

// hostConsentiti: i nomi con cui si può chiamare il sito (serve contro il DNS rebinding); fiduciaProxy: c'è un proxy HTTPS davanti
// monitoraRegistro: all'avvio e ogni 6 ore controllo che il registro a catena non sia stato toccato
// cartellaBackup: dove metto la copia di sicurezza prima di svuotare o ripristinare (null = non la faccio, solo nei test)
// richiesteAlMinuto: limite per indirizzo, lo alzo solo nei test che fanno migliaia di richieste dallo stesso posto
function creaApp({ db, secure = true, hostConsentiti = null, fiduciaProxy = false, monitoraRegistro = false, richiesteAlMinuto = 1200, cartellaBackup = null } = {}) {
  // il prefisso __Host- vuole HTTPS: in locale senza HTTPS uso un nome normale
  const COOKIE = secure ? '__Host-sid' : 'sid';
  const HEADER_SICUREZZA = intestazioniSicurezza(secure);
  const hostOk = hostConsentiti ? new Set(hostConsentiti.map((x) => x.toLowerCase())) : null;
  // ogni IP ha un numero massimo di richieste al minuto, poi 429. Frena chi prova a forzare
  const limiteApi = new LimitatoreTentativi(richiesteAlMinuto, 60 * 1000);
  let registroAlterato = false;
  if (monitoraRegistro) {
    const controlla = () => {
      try {
        const r = verificaRegistro(db);
        if (!r.ok && !registroAlterato) console.error(`[SICUREZZA] Registro modifiche alterato alla riga ${r.riga}!`);
        registroAlterato = !r.ok;
      } catch (e) { console.error('[SICUREZZA] Controllo del registro non riuscito:', e.message); registroAlterato = true; }
    };
    controlla();
    setInterval(controlla, 6 * 60 * 60 * 1000).unref();
  }
  const limitatore = new LimitatoreTentativi(10, 15 * 60 * 1000);
  const limitatoreMfa = new LimitatoreTentativi(8, 15 * 60 * 1000);
  const limitatoreRegistrazione = new LimitatoreTentativi(10, 60 * 60 * 1000);

  const rotte = [];
  const r = (metodo, pattern, opzioni, fn) => rotte.push({ metodo, re: new RegExp(`^${pattern}$`), ...opzioni, fn });
  // opzioni: pubblica = senza sessione, solo_sessione = sessione ma senza MFA completata, passiva = controllo automatico della pagina

  const q = (url) => Object.fromEntries(url.searchParams);
  const intero = (v) => { const n = Number(v); if (!Number.isInteger(n)) throw new ErroreApp('DATI_NON_VALIDI', 'Parametro non valido'); return n; };

  r('POST', '/api/accesso', { pubblica: true }, ({ body, ip }) => {
    const l = A.login(db, body, limitatore, ip);
    return { json: { ruolo: l.ruolo, mfa: l.mfa, csrf: l.csrf }, cookie: { token: l.token, durata: l.durata } };
  });
  r('POST', '/api/registrazione', { pubblica: true }, ({ body, ip }) => {
    if (!limitatoreRegistrazione.controlla(ip)) throw A.troppiTentativi(limitatoreRegistrazione.attesaMs(ip));
    // conto solo i codici di invito sbagliati: in ufficio tutti escono dallo stesso indirizzo e il primo giorno si registrano in tanti.
    // Una password troppo debole non dice niente sui codici, quindi non conta
    let fatto;
    try { fatto = A.registraOperatore(db, body.invito, body.password); } catch (e) {
      if (e.codice === 'INVITO_NON_VALIDO') limitatoreRegistrazione.registra(ip);
      throw e;
    }
    // il nome utente lo dico: chi ha il codice è la persona che entrerà
    return { json: { ok: true, login: fatto.login ?? null, coordinatore: fatto.coordinatore === true } };
  });
  r('GET', '/api/io', { solo_sessione: true, passiva: true }, ({ sess }) => ({
    json: {
      ruolo: sess.ruolo, login: sess.login, mfa_ok: !!sess.mfa_ok, modalita_prova: A.modalitaProva(), mfa_attiva: !!sess.totp_attivo, csrf: sess.csrf, operatore_id: sess.operatore_id ?? null,
      utente_id: sess.utente_id,
      livello: sess.ruolo === 'admin' ? sess.livello : null,
      nome: (sess.ruolo === 'admin' ? sess.nome_utente : sess.nome_operatore) ?? sess.login,
      // nei turni: l'operatore sempre, il relativo se ha acceso «Partecipo ai turni», l'assoluto mai
      in_calendario: sess.ruolo === 'operatore' ? true : sess.livello === 'relativo' && !!sess.in_calendario,
      puo_gestire_coordinatori: sess.ruolo === 'admin' && sess.livello === 'assoluto',
      // il relativo deve poter dire a chi chiede l'autorizzazione
      ...(sess.ruolo === 'admin' && sess.livello === 'relativo'
        ? { assoluto_nome: (db.prepare("SELECT nome, login FROM utenti WHERE livello = 'assoluto' AND attivo = 1").get() ?? {}).nome || (db.prepare("SELECT login FROM utenti WHERE livello = 'assoluto'").get() ?? {}).login || null }
        : {}),
      // lo vede solo il coordinamento dopo la verifica a due passaggi
      ...(sess.ruolo === 'admin' && sess.mfa_ok ? { registro_ok: !registroAlterato } : {}),
    },
  }));
  // il coordinatore relativo accende o spegne «Partecipo ai turni» per sé
  r('POST', '/api/io/calendario', {}, ({ sess, body }) => ({ json: CO.impostaCalendario(db, sess, sess.utente_id, body.partecipa) }));
  r('POST', '/api/esci', { solo_sessione: true }, ({ token }) => { A.logout(db, token); return { json: { ok: true }, cancellaCookie: true }; });
  r('POST', '/api/mfa/inizia', { solo_sessione: true }, ({ sess }) => ({ json: A.iniziaMfa(db, sess) }));
  r('POST', '/api/mfa/conferma', { solo_sessione: true }, ({ sess, body, ip }) => {
    A.confermaMfa(db, sess, body.codice, limitatoreMfa, ip);
    return { json: { ok: true } };
  });

  // rotte dell'operatore (valgono anche per il coordinatore relativo che partecipa ai turni)
  r('GET', '/api/miei-incarichi', {}, ({ sess, url }) => ({ json: P.mieiIncarichi(db, sess, q(url).da || oggi()) }));
  // avvisi a chi sostituisce ed esiti delle assenze: la richiesta automatica della pagina non conta come attività
  r('GET', '/api/notifiche', { passiva: true }, ({ sess }) => ({ json: N.notificheNonLette(db, sess) }));
  r('POST', '/api/notifiche/lette', {}, ({ sess, body }) => ({ json: N.segnaNotificheLette(db, sess, body.ids) }));
  // mie=1: il relativo nei turni vede solo le sue, come un operatore
  r('GET', '/api/assenze', {}, ({ sess, url }) => ({ json: AS.elencoAssenze(db, sess, { da: q(url).da, a: q(url).a, mie: q(url).mie === '1' }) }));
  // un coordinatore che indica operatore_id inserisce un'assenza già approvata; il relativo senza operatore_id la chiede per sé
  r('POST', '/api/assenze', {}, ({ sess, body }) => {
    const perSe = sess.ruolo !== 'admin' || (body.operatore_id === undefined && livelloDi(db, sess) === 'relativo');
    return { json: perSe ? AS.segnaAssenzaOperatore(db, sess, body) : AS.assenzaAdmin(db, sess, body) };
  });
  r('DELETE', '/api/assenze/(\\d+)', {}, ({ sess, m }) => ({ json: AS.annullaAssenza(db, sess, intero(m[1])) }));
  r('GET', '/api/avvisi', { passiva: true }, ({ sess }) => ({ json: AS.avvisiNonLetti(db, sess) }));
  r('POST', '/api/avvisi/letti', {}, ({ sess, body }) => ({ json: AS.segnaAvvisiLetti(db, sess, body.ids) }));

  // rotte del coordinamento (tutti e due i coordinatori, salvo dove il servizio chiede l'assoluto)
  r('GET', '/api/operatori', {}, ({ sess, url }) => ({ json: P.elencoOperatori(db, sess, { inattivi: q(url).inattivi === '1' }) }));
  r('POST', '/api/operatori/(\\d+)/attivo', {}, ({ sess, body, m }) => ({ json: P.impostaAttivo(db, sess, intero(m[1]), body.attivo) }));
  r('GET', '/api/griglia-controlli', {}, ({ sess }) => ({ json: P.controlliGriglia(db, sess) }));
  // giorni di chiusura: li legge chiunque abbia fatto l'accesso (servono a mostrare "ufficio chiuso"), li cambia solo la coordinatrice
  r('GET', '/api/chiusure', {}, ({ sess, url }) => ({ json: CH.elencoChiusure(db, sess, q(url).da, q(url).a) }));
  r('POST', '/api/chiusure', {}, ({ sess, body }) => ({ json: CH.aggiungiChiusura(db, sess, body) }));
  r('DELETE', '/api/chiusure/(\\d{4}-\\d{2}-\\d{2})', {}, ({ sess, m }) => ({ json: CH.togliChiusura(db, sess, m[1]) }));
  r('POST', '/api/operatori', {}, ({ sess, body }) => ({ json: P.creaOperatore(db, sess, body) }));
  r('PUT', '/api/operatori/(\\d+)', {}, ({ sess, body, m }) => ({ json: P.aggiornaOperatore(db, sess, intero(m[1]), body) }));
  r('POST', '/api/inviti', {}, ({ sess, body }) => {
    AS.richiediAdmin(sess);
    return { json: { codice: A.creaInvito(db, sess.utente_id, intero(body.operatore_id), body.reimposta === true) } };
  });
  // coordinatori: solo l'assoluto (tranne il nome e «Partecipo ai turni», che il relativo cambia per sé)
  r('GET', '/api/coordinatori', {}, ({ sess }) => ({ json: CO.elencoCoordinatori(db, sess) }));
  r('POST', '/api/coordinatori/inviti', {}, ({ sess, body }) => ({ json: CO.invitaCoordinatore(db, sess, body) }));
  r('DELETE', '/api/coordinatori/inviti/(\\d+)', {}, ({ sess, m }) => ({ json: CO.annullaInvitoCoordinatore(db, sess, intero(m[1])) }));
  r('POST', '/api/coordinatori/(\\d+)/attivo', {}, ({ sess, body, m }) => ({ json: CO.impostaAttivoCoordinatore(db, sess, intero(m[1]), body.attivo) }));
  r('POST', '/api/coordinatori/(\\d+)/accesso', {}, ({ sess, m }) => ({ json: CO.ripristinaAccessoCoordinatore(db, sess, intero(m[1])) }));
  r('POST', '/api/coordinatori/(\\d+)/calendario', {}, ({ sess, body, m }) => ({ json: CO.impostaCalendario(db, sess, intero(m[1]), body.partecipa) }));
  r('PUT', '/api/coordinatori/(\\d+)', {}, ({ sess, body, m }) => ({ json: CO.rinominaCoordinatore(db, sess, intero(m[1]), body) }));
  r('POST', '/api/operatori/(\\d+)/promuovi', {}, ({ sess, m }) => ({ json: CO.promuoviOperatore(db, sess, intero(m[1])) }));
  r('GET', '/api/impostazioni', {}, ({ sess }) => { AS.richiediAdmin(sess); return { json: require('./db').impostazioni(db) }; });
  r('PUT', '/api/impostazioni', {}, ({ sess, body }) => ({ json: P.aggiornaImpostazioni(db, sess, body) }));
  r('GET', '/api/griglia/(\\d)', {}, ({ sess, m }) => ({ json: P.griglia(db, sess, intero(m[1])) }));
  r('PUT', '/api/griglia', {}, ({ sess, body }) => ({ json: P.impostaCella(db, sess, body) }));
  // decise=1: quelle già decise negli ultimi giorni (giorni=30), con chi le ha decise
  r('GET', '/api/richieste', { passiva: true }, ({ sess, url }) => ({
    json: q(url).decise === '1' ? AS.richiesteDecise(db, sess, q(url).giorni === undefined ? 30 : Number(q(url).giorni)) : AS.richiestePendenti(db, sess),
  }));
  r('POST', '/api/richieste/(\\d+)', {}, ({ sess, body, m }) => ({ json: AS.decidiRichiesta(db, sess, intero(m[1]), body.approva === true, body.motivazione, body.gruppo === true) }));
  r('GET', '/api/proposte', {}, ({ sess, url }) => ({ json: P.proposteGiorno(db, sess, q(url).data) }));
  r('POST', '/api/proposte/(\\d+)', {}, ({ sess, body, m }) => ({ json: P.decidiProposta(db, sess, intero(m[1]), body) }));
  r('GET', '/api/scoperti', {}, ({ sess, url }) => ({ json: P.incarichiScoperti(db, sess, q(url).da, q(url).a) }));
  r('GET', '/api/cambiamenti', {}, ({ sess, url }) => ({ json: P.cambiamentiSettimana(db, sess, q(url).da, q(url).a) }));
  r('GET', '/api/griglia/(\\d)/modifiche', {}, ({ sess, url, m }) => ({ json: P.modificheSettimanaTipo(db, sess, intero(m[1]), q(url).da) }));
  r('DELETE', '/api/coperture/(\\d+)', {}, ({ sess, m }) => ({ json: P.annullaDecisione(db, sess, intero(m[1])) }));
  r('GET', '/api/conteggi', {}, ({ sess, url }) => ({ json: P.riepilogoConteggi(db, sess, intero(q(url).ciclo ?? 0)) }));
  r('POST', '/api/rotazione', {}, ({ sess, body }) => ({ json: P.proponiRotazione(db, sess, intero(body.ciclo ?? 0)) }));
  r('POST', '/api/rotazione/(\\d+)', {}, ({ sess, body, m }) => ({ json: P.decidiRotazione(db, sess, intero(m[1]), body) }));
  r('GET', '/api/riepilogo', {}, ({ sess, url }) => ({ json: RI.riepilogoMensile(db, sess, q(url).mese) }));
  // salvare, togliere e ripristinare la configurazione: solo la coordinatrice, e per cambiare i dati serve scrivere una frase di conferma
  r('GET', '/api/configurazione', {}, ({ sess }) => ({ json: CF.salvaConfigurazione(db, sess) }));
  r('POST', '/api/configurazione/anteprima', {}, ({ sess, body }) => ({ json: CF.anteprima(db, sess, body.file) }));
  r('POST', '/api/configurazione/ripristina', {}, ({ sess, body }) => ({ json: CF.ripristina(db, sess, body, { cartellaBackup }) }));
  r('POST', '/api/configurazione/svuota', {}, ({ sess, body }) => ({ json: CF.svuota(db, sess, body, { cartellaBackup }) }));
  r('GET', '/api/registro', {}, ({ sess }) => ({ json: P.registroModifiche(db, sess) }));
  r('GET', '/api/esporta.xlsx', {}, ({ sess }) => { AS.richiediAdmin(sess); return { binario: X.esporta(db), nome: 'settimane-tipo.xlsx' }; });
  // dati di prova: solo se il programma è vuoto (altrimenti rifiuta), così non si sovrascrive niente
  r('POST', '/api/dati-demo', {}, ({ sess }) => { AS.richiediAdmin(sess); return { json: creaDatiDemo(db, sess.utente_id) }; });
  r('GET', '/api/modello.xlsx', {}, ({ sess }) => { AS.richiediAdmin(sess); return { binario: X.modello(), nome: 'modello-settimane-tipo.xlsx' }; });
  r('POST', '/api/importa', { binario: true }, ({ sess, corpo }) => ({ json: X.importa(db, sess, corpo) }));

  async function gestisci(req, res) {
    const ip = indirizzoClient(req, fiduciaProxy);
    const invia = (stato, tipo, corpo, extra = {}) => {
      res.writeHead(stato, { ...HEADER_SICUREZZA, 'Content-Type': tipo, ...extra });
      res.end(corpo);
    };
    try {
      // rispondo solo ai nomi previsti (DNS rebinding) e solo a indirizzi di lunghezza normale
      if (hostOk && !hostOk.has(String(req.headers.host || '').toLowerCase())) throw new ErroreApp('HOST_NON_VALIDO', 'Indirizzo non valido', 400);
      if (!req.url || req.url.length > 2048) throw new ErroreApp('URL_NON_VALIDO', 'Indirizzo troppo lungo', 414);
      if (!req.url.startsWith('/')) throw new ErroreApp('URL_NON_VALIDO', 'Indirizzo non valido', 400);
      let url;
      try { url = new URL(req.url, 'http://localhost'); } catch { throw new ErroreApp('URL_NON_VALIDO', 'Indirizzo non valido', 400); }
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET') return invia(405, 'text/plain', 'Metodo non consentito');
        if (url.pathname.length > 1 && url.pathname.endsWith('/')) return invia(404, 'text/plain', 'Non trovato');
        const rel = url.pathname === '/' ? '/index.html' : url.pathname;
        const file = path.normalize(path.join(PUBLIC, rel));
        // servo solo i file del sito, di tipo noto e non nascosti
        const tipo = MIME[path.extname(file)];
        if (!tipo || path.basename(file).startsWith('.') || !file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return invia(404, 'text/plain', 'Non trovato');
        return invia(200, tipo, fs.readFileSync(file), { 'Cache-Control': 'no-cache' });
      }

      const rotta = rotte.find((x) => x.metodo === req.method && x.re.test(url.pathname));
      if (!rotta) return invia(404, 'application/json', JSON.stringify({ errore: 'NON_TROVATO' }));
      if (!limiteApi.controlla(ip)) throw new ErroreApp('TROPPE_RICHIESTE', `Troppe richieste in poco tempo: l'ultima operazione non è stata eseguita. Riprova tra ${attesaInChiaro(limiteApi.attesaMs(ip))}.`, 429);
      limiteApi.registra(ip);

      // anche le rotte pubbliche (accesso, registrazione) devono arrivare dal nostro sito
      if (req.method !== 'GET') controllaOrigine(req);
      let sess = null;
      const token = cookieSessione(req, COOKIE);
      if (!rotta.pubblica) {
        sess = A.sessione(db, token, { passivo: Boolean(rotta.passiva) });
        if (!sess) throw new ErroreApp('NON_AUTENTICATO', 'Accesso richiesto', 401);
        // difesa CSRF: token per sessione, oltre al controllo dell'origine
        if (req.method !== 'GET' && req.headers['x-csrf'] !== sess.csrf) throw new ErroreApp('CSRF', 'Richiesta non valida', 403);
        // l'admin senza verifica a due passaggi non può fare nulla, tranne completarla
        if (sess.ruolo === 'admin' && !sess.mfa_ok && !rotta.solo_sessione) throw new ErroreApp('MFA_RICHIESTA', 'Verifica a due passaggi richiesta', 403);
      }

      const m = url.pathname.match(rotta.re);
      let body = {};
      let corpo = null;
      if (req.method === 'POST' || req.method === 'PUT') {
        if (rotta.binario) corpo = await leggiCorpo(req, true);
        else {
          const haCorpo = Number(req.headers['content-length'] || 0) > 0 || req.headers['transfer-encoding'] !== undefined;
          if (haCorpo && !String(req.headers['content-type'] || '').startsWith('application/json')) {
            throw new ErroreApp('TIPO_NON_SUPPORTATO', 'Content-Type non supportato', 415);
          }
          body = await leggiCorpo(req);
          // il corpo deve essere un oggetto JSON, non una lista, un numero o null
          if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new ErroreApp('JSON_NON_VALIDO', 'JSON non valido');
        }
      }
      const out = rotta.fn({ req, url, sess, token, body, corpo, m, ip });
      const extra = {};
      if (out.cookie) {
        extra['Set-Cookie'] = `${COOKIE}=${out.cookie.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(out.cookie.durata / 1000)}${secure ? '; Secure' : ''}`;
      }
      if (out.cancellaCookie) extra['Set-Cookie'] = `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
      if (out.binario) {
        return invia(200, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', out.binario, {
          'Content-Disposition': `attachment; filename="${out.nome}"`,
        });
      }
      return invia(200, 'application/json; charset=utf-8', JSON.stringify(out.json), extra);
    } catch (e) {
      if (e instanceof ErroreApp) {
        // i rifiuti per sicurezza li scrivo nel log del server e non nel registro, sennò chi attacca me lo riempie
        if (['CSRF', 'HOST_NON_VALIDO', 'TROPPE_RICHIESTE', 'TROPPI_TENTATIVI'].includes(e.codice)) console.warn(`[sicurezza] ${e.codice} da ${ip} su ${req.method} ${String(req.url).slice(0, 80)}`);
        return invia(e.http, 'application/json; charset=utf-8', JSON.stringify({ errore: e.codice, messaggio: e.message, ...e.extra }), e.http === 429 ? { 'Retry-After': String(e.extra?.riprova_tra_secondi ?? 60) } : {});
      }
      // un vincolo del database violato di solito vuol dire che i dati sono cambiati mentre si lavorava: lo dico chiaro
      if (/UNIQUE constraint|FOREIGN KEY constraint|CHECK constraint/i.test(String(e?.message))) {
        console.error('Conflitto con i dati:', e.message);
        return invia(409, 'application/json; charset=utf-8', JSON.stringify({ errore: 'CONFLITTO_DATI', messaggio: 'Non ho potuto salvare perché i dati sono cambiati nel frattempo o c\'è un conflitto (per esempio la stessa persona in due incarichi). Ricarica la pagina e riprova.' }));
      }
      console.error('Errore interno:', e);
      return invia(500, 'application/json; charset=utf-8', JSON.stringify({ errore: 'ERRORE_INTERNO', messaggio: 'Errore interno' }));
    }
  }

  // limiti sulle connessioni: tempi e dimensioni ragionevoli, contro chi manda richieste lentissime apposta
  const server = http.createServer({ maxHeaderSize: 16 * 1024, headersTimeout: 15000, requestTimeout: 30000, keepAliveTimeout: 5000 }, gestisci);
  server.maxHeadersCount = 60;
  server.maxRequestsPerSocket = 200;
  server.maxConnections = 300;
  return server;
}

if (require.main === module) {
  const porta = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const db = apri(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'turni.sqlite'));
  // dietro un proxy HTTPS il cookie è Secure; in locale uso INSECURE_LOCAL=1
  const secure = process.env.INSECURE_LOCAL !== '1';
  if (!secure && (!['127.0.0.1', '::1', 'localhost'].includes(host) || process.env.NODE_ENV === 'production')) {
    console.error('INSECURE_LOCAL=1 è ammesso solo su questo computer (127.0.0.1) e mai in produzione: server non avviato.');
    process.exit(1);
  }
  // online bisogna dire come si chiama il sito (ALLOWED_HOSTS="nome.it"), in locale bastano questi
  let hostConsentiti = process.env.ALLOWED_HOSTS ? process.env.ALLOWED_HOSTS.split(',').map((s) => s.trim()).filter(Boolean) : null;
  if (secure && !hostConsentiti) {
    console.error('Online serve ALLOWED_HOSTS (il nome del sito, per esempio "turni.esempio.it"): server non avviato.');
    process.exit(1);
  }
  if (!secure) {
    // la modalità di prova non deve mai essere raggiungibile da fuori: niente nomi di sito e niente proxy davanti
    const locale = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
    if ((hostConsentiti ?? []).some((x) => !locale.test(x)) || process.env.TRUST_PROXY === '1') {
      console.error('INSECURE_LOCAL=1 non si usa con un nome di sito (ALLOWED_HOSTS) o dietro un proxy (TRUST_PROXY): è la modalità di prova, solo per questo computer. Server non avviato.');
      process.exit(1);
    }
    hostConsentiti ??= [`127.0.0.1:${porta}`, `localhost:${porta}`];
  }
  const fiduciaProxy = process.env.TRUST_PROXY === '1';
  const cartellaBackup = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backup');
  creaApp({ db, secure, hostConsentiti, fiduciaProxy, monitoraRegistro: true, cartellaBackup }).listen(porta, host, () => {
    console.log(`Server in ascolto sulla porta ${porta}${secure ? '' : ' (modalità locale senza HTTPS)'}`);
    if (!secure) console.warn('ATTENZIONE: modalità locale (INSECURE_LOCAL=1): il codice 000000 vale come verifica a due passaggi. Mai online.');
  });
}

module.exports = { creaApp };
