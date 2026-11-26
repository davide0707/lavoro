'use strict';
// Penetration test: qui provo ad attaccare il sito come farebbe uno che non è autorizzato.
// Ogni test descrive un attacco; se un test fallisce vuol dire che il sito ha un buco da chiudere.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { apri, verificaRegistro } = require('../src/db');
const { creaApp } = require('../src/server');
const A = require('../src/servizi/accesso');
const { codiceTotp } = require('../src/sicurezza');

const PW = 'ViolinoRosso4719';
const SERVER = path.join(__dirname, '..', 'src', 'server.js');

// strumenti

// porta libera per i test che devono conoscere l'indirizzo prima di avviare il server
function portaLibera() {
  return new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
}

async function avvia(opzioni = {}) {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const porta = opzioni.porta ?? (await portaLibera());
  // nei test il limite generale di richieste è altissimo (si prova a parte): altrimenti dopo 400 richieste tutto darebbe 429 e gli attacchi non verrebbero provati
  const srv = creaApp({ db, secure: false, richiesteAlMinuto: 1e9, ...opzioni.app });
  await new Promise((r) => srv.listen(porta, '127.0.0.1', r));
  const base = `http://127.0.0.1:${porta}`;
  // un "browser": tiene il cookie e il token anti-CSRF
  const client = (intestazioniFisse = {}) => {
    let cookie = '', csrf = '';
    const f = async (metodo, url, corpo, extra = {}) => {
      const intest = { Cookie: cookie, 'X-CSRF': csrf, ...intestazioniFisse, ...extra };
      let body;
      if (Buffer.isBuffer(corpo)) { body = corpo; intest['Content-Type'] ??= 'application/octet-stream'; }
      else if (typeof corpo === 'string') { body = corpo; intest['Content-Type'] ??= 'application/json'; }
      else if (corpo !== undefined) { body = JSON.stringify(corpo); intest['Content-Type'] ??= 'application/json'; }
      for (const k of Object.keys(intest)) if (intest[k] === null) delete intest[k];
      const r = await fetch(base + url, { method: metodo, headers: intest, body });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const t = await r.text();
      let j; try { j = JSON.parse(t); } catch { j = t; }
      return { stato: r.status, j, testo: t, headers: r.headers };
    };
    f.imposta = (c, t) => { cookie = c ?? cookie; csrf = t ?? csrf; };
    f.setCsrf = (c) => { csrf = c; };
    f.cookie = () => cookie;
    return f;
  };
  const chiudi = () => { srv.closeAllConnections(); srv.close(); };
  return { db, srv, porta, base, client, chiudi };
}

async function entraAdmin(c, { mfa = true, db = null } = {}) {
  const r = await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW });
  assert.equal(r.stato, 200, 'accesso admin');
  c.setCsrf(r.j.csrf);
  if (!mfa) return;
  let segreto;
  if (r.j.mfa === 'richiesta') segreto = db.prepare("SELECT totp_segreto FROM utenti WHERE login = 'coordinatrice'").get().totp_segreto;
  else segreto = (await c('POST', '/api/mfa/inizia', {})).j.segreto;
  const ok = await c('POST', '/api/mfa/conferma', { codice: codiceTotp(segreto) });
  assert.equal(ok.stato, 200, 'mfa admin');
}

// crea un operatore e lo registra con una password; restituisce un client già autenticato
async function nuovoOperatore(amb, adm, n) {
  const id = (await adm('POST', '/api/operatori', { nome: `Op ${n}`, codice: `op${n}`, posizione: n })).j.id;
  const inv = (await adm('POST', '/api/inviti', { operatore_id: id })).j.codice;
  assert.equal((await amb.client()('POST', '/api/registrazione', { invito: inv, password: PW })).stato, 200);
  const c = amb.client();
  const r = await c('POST', '/api/accesso', { login: `op${n}`, password: PW });
  assert.equal(r.stato, 200);
  c.setCsrf(r.j.csrf);
  return { c, id, login: `op${n}` };
}

// una richiesta HTTP scritta "a mano", per i casi che fetch non permette di costruire
function grezza(porta, testo, { attesa = 400 } = {}) {
  return new Promise((ok) => {
    const s = net.connect(porta, '127.0.0.1');
    let dati = '';
    s.on('data', (d) => { dati += d.toString('latin1'); });
    let finito = false;
    const fine = () => { if (!finito) { finito = true; s.destroy(); ok(dati); } };
    s.on('error', fine);
    s.on('close', fine);
    s.on('connect', () => s.write(testo, 'latin1'));
    setTimeout(fine, attesa);
  });
}
const righeStato = (raw) => raw.match(/^HTTP\/1\.[01] \d{3}/gm) ?? [];
const codiceDi = (raw) => Number((raw.match(/^HTTP\/1\.[01] (\d{3})/m) ?? [])[1] ?? 0);

// niente dettagli interni nelle risposte (percorsi di file, stack, messaggi del database)
const perdita = /node:|\.js:\d+|SQLITE|sqlite|at (Object|Function|Module)|ERR_|TypeError|RangeError|\\Users\\|\/home\//;

// tutte le rotte dell'API: [metodo, indirizzo, chi può usarla]
// pubblica = senza accesso; sessione = qualunque sessione; admin; operatore; comune = admin e operatore
const ROTTE = [
  ['POST', '/api/accesso', 'pubblica'], ['POST', '/api/registrazione', 'pubblica'],
  ['GET', '/api/io', 'sessione'], ['POST', '/api/esci', 'sessione'], ['POST', '/api/mfa/inizia', 'sessione'], ['POST', '/api/mfa/conferma', 'sessione'],
  ['GET', '/api/miei-incarichi', 'operatore'], ['GET', '/api/notifiche', 'operatore'], ['POST', '/api/notifiche/lette', 'operatore'],
  ['GET', '/api/assenze?da=2026-01-01&a=2026-12-31', 'comune'], ['POST', '/api/assenze', 'comune'], ['DELETE', '/api/assenze/1', 'comune'],
  ['GET', '/api/avvisi', 'admin'], ['POST', '/api/avvisi/letti', 'admin'],
  ['GET', '/api/operatori', 'admin'], ['POST', '/api/operatori', 'admin'], ['PUT', '/api/operatori/1', 'admin'], ['POST', '/api/inviti', 'admin'],
  ['GET', '/api/impostazioni', 'admin'], ['PUT', '/api/impostazioni', 'admin'],
  ['GET', '/api/griglia/1', 'admin'], ['PUT', '/api/griglia', 'admin'], ['GET', '/api/griglia/1/modifiche?da=2026-01-01', 'admin'],
  ['GET', '/api/richieste', 'admin'], ['POST', '/api/richieste/1', 'admin'],
  ['GET', '/api/proposte?data=2026-12-01', 'admin'], ['POST', '/api/proposte/1', 'admin'],
  ['GET', '/api/scoperti?da=2026-12-01&a=2026-12-31', 'admin'], ['GET', '/api/cambiamenti?da=2026-12-01&a=2026-12-07', 'admin'],
  ['DELETE', '/api/coperture/1', 'admin'], ['GET', '/api/conteggi?ciclo=0', 'admin'],
  ['POST', '/api/rotazione', 'admin'], ['POST', '/api/rotazione/1', 'admin'],
  ['GET', '/api/riepilogo?mese=2026-12', 'admin'], ['GET', '/api/registro', 'admin'],
  ['GET', '/api/configurazione', 'admin'], ['POST', '/api/configurazione/anteprima', 'admin'], ['POST', '/api/configurazione/ripristina', 'admin'], ['POST', '/api/configurazione/svuota', 'admin'],
  ['GET', '/api/griglia-controlli', 'admin'], ['POST', '/api/operatori/1/attivo', 'admin'],
  ['GET', '/api/chiusure?da=2026-12-01&a=2026-12-31', 'comune'], ['POST', '/api/chiusure', 'admin'], ['DELETE', '/api/chiusure/2026-12-24', 'admin'],
  ['GET', '/api/esporta.xlsx', 'admin'], ['GET', '/api/modello.xlsx', 'admin'], ['POST', '/api/dati-demo', 'admin'], ['POST', '/api/importa', 'admin'],
  // coordinatori (qui l'admin è l'assoluto; i permessi del relativo sono in penetrazione-ruoli.test.js)
  ['GET', '/api/coordinatori', 'admin'], ['POST', '/api/coordinatori/inviti', 'admin'], ['DELETE', '/api/coordinatori/inviti/1', 'admin'],
  ['POST', '/api/coordinatori/1/attivo', 'admin'], ['POST', '/api/coordinatori/1/accesso', 'admin'], ['POST', '/api/coordinatori/1/calendario', 'admin'],
  ['PUT', '/api/coordinatori/1', 'admin'], ['POST', '/api/io/calendario', 'admin'], ['GET', '/api/richieste?decise=1', 'admin'],
];
const cambiaDati = (m) => m !== 'GET';

// 1. controllo degli accessi

test('PEN accessi: senza accesso ogni rotta non pubblica risponde 401', async () => {
  const amb = await avvia();
  const c = amb.client();
  for (const [m, u, chi] of ROTTE) {
    if (chi === 'pubblica') continue;
    const r = await c(m, u, cambiaDati(m) ? {} : undefined);
    assert.equal(r.stato, 401, `${m} ${u} senza accesso`);
  }
  amb.chiudi();
});

test('PEN accessi: l\'admin che non ha completato la verifica a due passaggi non entra da nessuna parte', async () => {
  const amb = await avvia();
  const c = amb.client();
  await entraAdmin(c, { mfa: false });
  for (const [m, u, chi] of ROTTE) {
    if (chi === 'pubblica' || chi === 'sessione' || (m === 'POST' && u === '/api/esci')) continue;
    const r = await c(m, u, cambiaDati(m) ? {} : undefined);
    assert.equal(r.stato, 403, `${m} ${u} prima della verifica`);
    assert.equal(r.j.errore, 'MFA_RICHIESTA', `${m} ${u}`);
  }
  amb.chiudi();
});

test('PEN accessi: un operatore non può usare nessuna funzione della coordinatrice (e viceversa)', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const { c: op } = await nuovoOperatore(amb, adm, 1);
  for (const [m, u, chi] of ROTTE) {
    if (chi === 'admin') {
      const r = await op(m, u, cambiaDati(m) ? {} : undefined);
      assert.equal(r.stato, 403, `operatore su ${m} ${u}`);
    }
    if (chi === 'operatore') {
      const r = await adm(m, u, cambiaDati(m) ? {} : undefined);
      assert.equal(r.stato, 403, `admin su ${m} ${u}`);
    }
  }
  amb.chiudi();
});

test('PEN accessi: un operatore non si può promuovere, né approvarsi da solo le richieste', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const { c: op, id } = await nuovoOperatore(amb, adm, 1);
  const lunedi = '2099-03-02';
  // provo a dare io stato, origine e ruolo nella richiesta: devono essere ignorati
  const r = await op('POST', '/api/assenze', { data: lunedi, tipo: 'GIORNO', motivo: 'Ferie', stato: 'approvata', origine: 'admin', ruolo: 'admin', operatore_id: 999, autorizza_oltre_massimale: true, deciso_da: 1 });
  assert.equal(r.stato, 200);
  assert.equal(r.j.esito, 'in_attesa');
  const riga = amb.db.prepare('SELECT * FROM assenze WHERE id = ?').get(r.j.id);
  assert.deepEqual([riga.stato, riga.origine, riga.operatore_id, riga.deciso_da], ['in_attesa_admin', 'operatore', id, null]);
  assert.equal((await op('POST', `/api/richieste/${r.j.id}`, { approva: true })).stato, 403);
  assert.equal((await op('PUT', `/api/operatori/${id}`, { nome: 'Capo', ruolo: 'admin', posizione: 1 })).stato, 403);
  assert.equal(amb.db.prepare("SELECT ruolo FROM utenti WHERE operatore_id = ?").get(id).ruolo, 'operatore');
  amb.chiudi();
});

test('PEN accessi (IDOR): un operatore non tocca le assenze e gli avvisi di un altro', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const o1 = await nuovoOperatore(amb, adm, 1);
  const o2 = await nuovoOperatore(amb, adm, 2);
  const r = await o1.c('POST', '/api/assenze', { data: '2099-03-02', tipo: 'GIORNO', motivo: 'Ferie' });
  const lista2 = (await o2.c('GET', '/api/assenze?da=2099-01-01&a=2099-12-31')).j;
  assert.equal(lista2.length, 0, 'o2 non vede le assenze di o1');
  assert.equal((await o2.c('DELETE', `/api/assenze/${r.j.id}`)).stato, 404);
  assert.equal(amb.db.prepare('SELECT stato FROM assenze WHERE id = ?').get(r.j.id).stato, 'in_attesa_admin');
  // l'incarico dell'altro non si legge cambiando i parametri
  const mio = (await o2.c('GET', `/api/miei-incarichi?da=2099-03-02&operatore_id=${o1.id}&id=${o1.id}`)).j;
  assert.equal(mio.nome, 'Op 2');
  // avvisi: o2 prova a segnare come letto quello di o1
  amb.db.prepare("INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio) VALUES (?, ?, 'sostituzione_assegnata', ?)").run(Date.now(), o1.id, JSON.stringify({ data: '2099-03-02', fascia: 'M', tipo: 'RECEPTION' }));
  const idN = amb.db.prepare('SELECT id FROM notifiche').get().id;
  assert.equal((await o2.c('POST', '/api/notifiche/lette', { ids: [idN] })).j.letti, 0);
  assert.equal(amb.db.prepare('SELECT letto_il FROM notifiche WHERE id = ?').get(idN).letto_il, null);
  assert.equal((await o1.c('GET', '/api/notifiche')).j.length, 1);
  assert.equal((await o2.c('GET', '/api/notifiche')).j.length, 0);
  amb.chiudi();
});

// 2. richieste da altri siti (CSRF) e nome del sito (Host)

test('PEN CSRF: ogni scrittura è rifiutata senza token, con token sbagliato o da un altro sito', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  for (const [m, u, chi] of ROTTE) {
    if (!cambiaDati(m) || chi === 'pubblica' || u === '/api/esci' || u.startsWith('/api/mfa')) continue;
    const senza = await adm(m, u, {}, { 'X-CSRF': null });
    assert.equal(senza.j.errore, 'CSRF', `${m} ${u} senza token`);
    const sbagliato = await adm(m, u, {}, { 'X-CSRF': 'x'.repeat(20) });
    assert.equal(sbagliato.j.errore, 'CSRF', `${m} ${u} token sbagliato`);
    for (const extra of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'http://127.0.0.1.evil.example' }]) {
      const r = await adm(m, u, {}, extra);
      assert.equal(r.stato, 403, `${m} ${u} con ${JSON.stringify(extra)}`);
    }
  }
  // anche l'accesso (rotta pubblica) non si può fare da un altro sito
  const c = amb.client();
  assert.equal((await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW }, { Origin: 'https://evil.example' })).stato, 403);
  assert.equal((await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW }, { 'Sec-Fetch-Site': 'cross-site' })).stato, 403);
  amb.chiudi();
});

test('PEN CSRF: il form HTML classico (x-www-form-urlencoded o text/plain) non passa', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const prima = amb.db.prepare("SELECT valore FROM impostazioni WHERE chiave = 'massimale_assenti'").get().valore;
  for (const tipo of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x']) {
    const r = await adm('PUT', '/api/impostazioni', 'massimale_assenti=50', { 'Content-Type': tipo });
    assert.equal(r.stato, 415, tipo);
  }
  assert.equal(amb.db.prepare("SELECT valore FROM impostazioni WHERE chiave = 'massimale_assenti'").get().valore, prima, 'impostazione invariata');
  amb.chiudi();
});

test('PEN Host: il sito risponde solo ai nomi previsti (DNS rebinding)', async () => {
  const porta = await portaLibera();
  const amb = await avvia({ porta, app: { hostConsentiti: [`127.0.0.1:${porta}`, 'turni.esempio.it'] } });
  const richiesta = (host) => `GET /api/io HTTP/1.1\r\n${host === null ? '' : `Host: ${host}\r\n`}Connection: close\r\n\r\n`;
  for (const host of ['evil.example', 'turni.esempio.it.evil.example', `127.0.0.1:${porta}.evil.example`, '127.0.0.1', 'localhost:' + porta, '']) {
    assert.equal(codiceDi(await grezza(porta, richiesta(host))), 400, `Host: ${host}`);
  }
  assert.equal(codiceDi(await grezza(porta, richiesta(null))), 400, 'senza Host');
  // il nome giusto passa (401: non c'è accesso, ma la richiesta è arrivata alla rotta)
  assert.equal(codiceDi(await grezza(porta, richiesta(`127.0.0.1:${porta}`))), 401);
  assert.equal(codiceDi(await grezza(porta, richiesta('TURNI.ESEMPIO.IT'))), 401);
  amb.chiudi();
});

// 3. input ostili: injection, tipi sbagliati, valori enormi

const SQLI = ["' OR '1'='1", '1; DROP TABLE operatori;--', "'); DELETE FROM registro;--", '" OR ""="', '1 UNION SELECT pw_hash FROM utenti--', "\\'", '%', '_', '\u0000', 'x'.repeat(5000)];

test('PEN injection: stringhe da SQL in tutti i parametri non rompono né leggono nulla', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const { c: op } = await nuovoOperatore(amb, adm, 1);
  const tabelle = () => amb.db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((x) => x.name).join();
  const prima = tabelle();
  const nOperatori = amb.db.prepare('SELECT COUNT(*) n FROM operatori').get().n;
  const registro = amb.db.prepare('SELECT COUNT(*) n FROM registro').get().n;
  const p = encodeURIComponent;
  for (const x of SQLI) {
    const urls = [`/api/assenze?da=${p(x)}&a=${p(x)}`, `/api/proposte?data=${p(x)}`, `/api/scoperti?da=${p(x)}&a=${p(x)}`, `/api/cambiamenti?da=${p(x)}&a=${p(x)}`,
      `/api/griglia/1/modifiche?da=${p(x)}`, `/api/conteggi?ciclo=${p(x)}`, `/api/riepilogo?mese=${p(x)}`, `/api/miei-incarichi?da=${p(x)}`, `/api/griglia/${p(x)}`];
    for (const u of urls) {
      for (const c of [adm, op]) {
        const r = await c('GET', u);
        assert.ok(r.stato < 500, `${u} -> ${r.stato} ${String(r.testo).slice(0, 120)}`);
        assert.notEqual(r.stato, 429, 'il limite di richieste non deve nascondere la prova');
        assert.doesNotMatch(r.testo, perdita, `${u} lascia trapelare dettagli`);
      }
    }
    // login e registrazione
    assert.equal((await amb.client()('POST', '/api/accesso', { login: x, password: x })).stato < 500, true);
    assert.ok((await amb.client()('POST', '/api/registrazione', { invito: x, password: PW })).stato < 500);
    // campi di testo che finiscono nel database
    const r1 = await adm('POST', '/api/operatori', { nome: x.slice(0, 60) || 'x', codice: 'sqli' + Math.random().toString(36).slice(2, 8), posizione: 50 });
    assert.ok(r1.stato < 500);
    const r2 = await op('POST', '/api/assenze', { data: '2099-04-06', tipo: x, motivo: x });
    assert.ok(r2.stato < 500);
  }
  assert.equal(tabelle(), prima, 'le tabelle sono invariate');
  assert.ok(amb.db.prepare('SELECT COUNT(*) n FROM operatori').get().n >= nOperatori);
  assert.ok(amb.db.prepare('SELECT COUNT(*) n FROM registro').get().n >= registro, 'il registro non perde righe');
  assert.deepEqual(verificaRegistro(amb.db), { ok: true });
  amb.chiudi();
});

// corpi strani: per ogni rotta che scrive, qualunque cosa mando non deve mai dare errore 500 né rivelare dettagli
const CORPI = ['{}', '[]', 'null', '"testo"', '12345', 'true', '{"a":1}', '{"data":{}}', '{"data":"2026-13-45"}', '{"data":"2026-02-30","tipo":"GIORNO","motivo":"x"}',
  '{"tipo":["VERDE"]}', '{"operatore_id":-1}', '{"operatore_id":1e308}', '{"operatore_id":"1; DROP TABLE x"}', '{"operatore_id":{"$gt":0}}', '{"ore":"NaN"}', '{"ore":-5}',
  '{"settimana_tipo":"1","giorno":"0","fascia":"M","operatore_id":1,"tipo":"VERDE","ore":1}', '{"__proto__":{"ruolo":"admin"}}', '{"constructor":{"prototype":{"x":1}}}',
  '{"ids":[1.5]}', '{"ids":"1"}', '{"motivo":{"a":1},"data":"2099-04-06","tipo":"GIORNO"}', '{"approva":"true"}', '{"azione":{"x":1}}', '{"voci":"x"}', '{"voci":[null]}', '{"voci":[{"indice":-1}]}',
  '{"nome":{"toString":1}}', '{"codice":["a"]}', '{"posizione":"1"}', '{"posizione":1.5}', '{"login":{"a":1},"password":{"b":2}}', '{"login":"a","password":["x"]}', '{"invito":[1],"password":1}',
  '{"nome":"' + 'é'.repeat(50000) + '"}', '{"x":' + '['.repeat(2000) + ']'.repeat(2000) + '}', '{"a":', '{"a":1}}', '﻿{}', '{"a":1}\u0000'];

test('PEN input: corpi malformati o strani su ogni rotta che scrive non danno mai errore 500', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const { c: op } = await nuovoOperatore(amb, adm, 1);
  const prima = amb.db.prepare('SELECT COUNT(*) n FROM utenti').get().n;
  for (const [m, u, chi] of ROTTE) {
    if (!cambiaDati(m) || u === '/api/esci' || u === '/api/importa' || u === '/api/mfa/inizia') continue;
    const via = chi === 'operatore' ? [op] : chi === 'comune' ? [adm, op] : chi === 'pubblica' ? [amb.client()] : [adm];
    for (const corpo of CORPI) {
      for (const c of via) {
        const r = await c(m, u, corpo);
        assert.ok(r.stato < 500, `${m} ${u} con ${corpo.slice(0, 60)} -> ${r.stato}`);
        if (chi !== 'pubblica' && chi !== 'sessione') assert.notEqual(r.stato, 429, `${m} ${u}: il limite di richieste non deve nascondere la prova`);
        assert.doesNotMatch(r.testo, perdita, `${m} ${u} lascia trapelare dettagli`);
      }
    }
  }
  // dopo tutto questo il sito risponde ancora e nessun account è comparso dal nulla
  assert.equal((await adm('GET', '/api/io')).stato, 200);
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM utenti').get().n, prima);
  assert.equal(amb.db.prepare("SELECT COUNT(*) n FROM utenti WHERE ruolo = 'admin'").get().n, 1);
  amb.chiudi();
});

test('PEN input: parametri mancanti nell\'indirizzo non danno errore 500', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const { c: op } = await nuovoOperatore(amb, adm, 1);
  for (const [m, u, chi] of ROTTE) {
    if (m !== 'GET' || u.includes('xlsx')) continue;
    const nudo = u.split('?')[0];
    for (const url of [nudo, `${nudo}?da=&a=`, `${nudo}?da=x&a=y&data=z&mese=q&ciclo=w`, `${nudo}?da=2026-01-01`, `${nudo}?a=2026-01-01`, `${nudo}?ciclo=9999999999999999999999`]) {
      for (const c of chi === 'operatore' ? [op] : chi === 'admin' ? [adm] : [adm, op]) {
        const r = await c('GET', url);
        assert.ok(r.stato < 500, `GET ${url} -> ${r.stato} ${String(r.testo).slice(0, 100)}`);
        assert.notEqual(r.stato, 429);
      }
    }
  }
  amb.chiudi();
});

test('PEN input: indirizzi con numeri enormi o negativi non danno errore 500', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  for (const n of ['0', '-1', '99999999999999999999', '1e9', '0x10']) {
    for (const [m, base] of [['DELETE', '/api/assenze/'], ['DELETE', '/api/coperture/'], ['POST', '/api/richieste/'], ['POST', '/api/proposte/'], ['POST', '/api/rotazione/'], ['PUT', '/api/operatori/'],
      ['PUT', '/api/coordinatori/'], ['DELETE', '/api/coordinatori/inviti/']]) {
      const r = await adm(m, base + n, {});
      assert.ok(r.stato < 500, `${m} ${base}${n} -> ${r.stato}`);
    }
  }
  assert.equal((await adm('GET', '/api/griglia/9')).stato < 500, true);
  amb.chiudi();
});

// 4. file del sito

test('PEN file: nessun modo di uscire dalla cartella pubblica o di leggere codice, database, segreti', async () => {
  const amb = await avvia();
  const vietati = ['/../package.json', '/..%2fpackage.json', '/%2e%2e/package.json', '/%2e%2e%2fpackage.json', '/..%5cpackage.json', '/..\\package.json', '/%252e%252e/package.json',
    '//etc/passwd', '/\\..\\..\\windows\\win.ini', '/base.js::$DATA', '/base.js.', '/base.js%20', '/BASE.JS', '/Base.Js', '/index.html/', '/.env', '/.git/config', '/src/server.js', '/../src/db.js',
    '/data/turni.sqlite', '/package.json', '/README.md', '/docs/SICUREZZA.md', '/test/http.test.js', '/stile.css%00.png', '/..%c0%afpackage.json', '/%c0%ae%c0%ae/package.json',
    '/public/../package.json', '/./../package.json', '/%2e/%2e%2e/package.json', '/node_modules/', '/backup/', '/Dockerfile', '/.dockerignore', '/.gitignore'];
  for (const p of vietati) {
    const raw = await grezza(amb.porta, `GET ${p} HTTP/1.1\r\nHost: 127.0.0.1:${amb.porta}\r\nConnection: close\r\n\r\n`);
    const cod = codiceDi(raw);
    assert.notEqual(cod, 200, `${p} non deve essere servito (risposta ${cod})`);
    assert.doesNotMatch(raw, /require\(|DatabaseSync|"name": "turni-ufficio"/, `${p} lascia vedere codice`);
  }
  // quelli che servono davvero
  for (const p of ['/', '/index.html', '/base.js', '/stile.css']) assert.equal((await fetch(amb.base + p)).status, 200, p);
  // metodi strani sui file
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH', 'TRACE', 'HEAD', 'OPTIONS']) {
    const raw = await grezza(amb.porta, `${m} /base.js HTTP/1.1\r\nHost: 127.0.0.1:${amb.porta}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
    assert.ok([404, 405, 501].includes(codiceDi(raw)), `${m} /base.js -> ${codiceDi(raw)}`);
  }
  amb.chiudi();
});

test('PEN file: tutte le risposte portano le intestazioni di sicurezza', async () => {
  const amb = await avvia();
  const attese = ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'cross-origin-opener-policy', 'cross-origin-resource-policy', 'permissions-policy', 'cache-control'];
  for (const p of ['/', '/base.js', '/stile.css', '/api/io', '/api/non-esiste', '/non-esiste.png']) {
    const r = await fetch(amb.base + p);
    for (const h of attese) assert.ok(r.headers.get(h), `${p}: manca ${h}`);
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
    assert.doesNotMatch(r.headers.get('content-security-policy'), /unsafe-inline|unsafe-eval|\*/);
  }
  amb.chiudi();
});

// 5. richieste HTTP fuori norma

test('PEN HTTP: richieste malformate, enormi o ambigue non fanno danni e il sito resta in piedi', async () => {
  const amb = await avvia();
  const h = `Host: 127.0.0.1:${amb.porta}\r\n`;
  // contentLength + transfer-encoding insieme (request smuggling): non devono diventare due richieste
  const smug = await grezza(amb.porta, `POST /api/accesso HTTP/1.1\r\n${h}Content-Type: application/json\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /api/io HTTP/1.1\r\n${h}\r\n`);
  assert.ok(righeStato(smug).length <= 1, `smuggling: ${righeStato(smug).length} risposte`);
  // due Content-Length diversi
  const doppio = await grezza(amb.porta, `POST /api/accesso HTTP/1.1\r\n${h}Content-Type: application/json\r\nContent-Length: 2\r\nContent-Length: 50\r\n\r\n{}`);
  assert.ok(codiceDi(doppio) === 400 || doppio === '', 'due Content-Length');
  // intestazioni enormi
  assert.ok([431, 400, 0].includes(codiceDi(await grezza(amb.porta, `GET /api/io HTTP/1.1\r\n${h}X-A: ${'a'.repeat(20000)}\r\n\r\n`))), 'intestazione da 20 KB');
  // indirizzo troppo lungo
  assert.ok([414, 431, 400, 0].includes(codiceDi(await grezza(amb.porta, `GET /${'a'.repeat(3000)} HTTP/1.1\r\n${h}\r\n`))), 'indirizzo da 3000 caratteri');
  // percentuali non valide, byte nulli, forme assolute, metodi sconosciuti
  for (const riga of ['GET /%zz HTTP/1.1', 'GET /api/%zz HTTP/1.1', 'GET /index.html%00.js HTTP/1.1', 'GET http://evil.example/ HTTP/1.1', 'GET * HTTP/1.1', 'CONNECT evil.example:443 HTTP/1.1', 'PROPFIND / HTTP/1.1', 'GET /api/io HTTP/9.9', 'GET  /api/io HTTP/1.1']) {
    const cod = codiceDi(await grezza(amb.porta, `${riga}\r\n${h}Connection: close\r\n\r\n`));
    assert.ok([0, 400, 401, 404, 405, 414, 426, 501, 505].includes(cod), `${riga} -> ${cod}`);
  }
  // corpo con chunk non valido e corpo più grande del limite
  assert.ok([0, 400].includes(codiceDi(await grezza(amb.porta, `POST /api/accesso HTTP/1.1\r\n${h}Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\nZZ\r\nabc\r\n0\r\n\r\n`))));
  // JSON annidato 200.000 volte: deve essere rifiutato senza far cadere il server
  const profondo = '['.repeat(200000) + ']'.repeat(200000);
  const r = await fetch(amb.base + '/api/accesso', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: profondo });
  assert.ok(r.status === 400, `JSON profondo -> ${r.status}`);
  // dopo tutto il sito risponde ancora
  assert.equal((await fetch(amb.base + '/api/io')).status, 401);
  assert.equal((await fetch(amb.base + '/')).status, 200);
  amb.chiudi();
});

// 6. accessi: password, tentativi, sessioni

test('PEN accesso: i tentativi sono limitati per indirizzo anche cambiando nome, e X-Forwarded-For non aggira il limite', async () => {
  const amb = await avvia();
  const c = amb.client();
  const stati = [];
  for (let i = 0; i < 14; i++) {
    // ogni tentativo finge un indirizzo diverso: senza TRUST_PROXY deve essere ignorato
    const r = await c('POST', '/api/accesso', { login: `utente${i}`, password: 'SbagliataXyz987' }, { 'X-Forwarded-For': `10.0.0.${i}`, 'X-Real-IP': `10.1.0.${i}`, Forwarded: `for=10.2.0.${i}` });
    stati.push(r.stato);
  }
  assert.ok(stati.slice(0, 10).every((s) => s === 401), `i primi 10 sono 401: ${stati}`);
  assert.ok(stati.slice(10).every((s) => s === 429), `dal decimo in poi 429: ${stati}`);
  amb.chiudi();
});

test('PEN accesso: con il proxy fidato conta l\'ultimo indirizzo, che il cliente non può scegliere', async () => {
  const amb = await avvia({ app: { fiduciaProxy: true } });
  const c = amb.client();
  const stati = [];
  for (let i = 0; i < 12; i++) {
    // il cliente inventa i primi valori, ma l'ultimo (messo dal proxy) è sempre lo stesso
    const r = await c('POST', '/api/accesso', { login: `utente${i}`, password: 'SbagliataXyz987' }, { 'X-Forwarded-For': `10.0.0.${i}, 203.0.113.7` });
    stati.push(r.stato);
  }
  assert.ok(stati.slice(10).every((s) => s === 429), `limite raggiunto: ${stati}`);
  // un altro indirizzo vero non è bloccato
  assert.equal((await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW }, { 'X-Forwarded-For': '1.1.1.1, 198.51.100.9' })).stato, 200);
  amb.chiudi();
});

test('PEN accesso: dopo 5 password sbagliate l\'account si blocca anche se poi la password è giusta', async () => {
  const amb = await avvia({ app: { fiduciaProxy: true } });
  const c = amb.client();
  // cambio indirizzo a ogni tentativo per non toccare il limite per indirizzo e provare il blocco dell'account
  for (let i = 0; i < 5; i++) assert.equal((await c('POST', '/api/accesso', { login: 'coordinatrice', password: 'SbagliataXyz987' }, { 'X-Forwarded-For': `9.9.9.${i}` })).stato, 401);
  const r = await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW }, { 'X-Forwarded-For': '9.9.9.77' });
  assert.equal(r.stato, 423);
  assert.equal(r.j.errore, 'ACCOUNT_BLOCCATO');
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM sessioni').get().n, 0, 'nessuna sessione creata');
  amb.chiudi();
});

test('PEN accesso: non si capisce se un nome utente esiste (stesso messaggio, stesso codice)', async () => {
  const amb = await avvia({ app: { fiduciaProxy: true } });
  const c = amb.client();
  const esiste = await c('POST', '/api/accesso', { login: 'coordinatrice', password: 'SbagliataXyz987' }, { 'X-Forwarded-For': '8.8.8.1' });
  const nonEsiste = await c('POST', '/api/accesso', { login: 'nessuno', password: 'SbagliataXyz987' }, { 'X-Forwarded-For': '8.8.8.2' });
  assert.deepEqual([esiste.stato, esiste.j], [nonEsiste.stato, nonEsiste.j]);
  // tipi sbagliati
  for (const corpo of [{ login: ['coordinatrice'], password: [PW] }, { login: { $ne: '' }, password: { $ne: '' } }, { login: 'coordinatrice' }, { password: PW }, { login: 1, password: 2 }]) {
    const r = await c('POST', '/api/accesso', corpo, { 'X-Forwarded-For': `8.8.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}` });
    assert.equal(r.stato, 401, JSON.stringify(corpo));
  }
  amb.chiudi();
});

test('PEN sessione: cookie protetto, token imprevedibile, nessuna fissazione, logout e limite di sessioni', async () => {
  const amb = await avvia();
  const c = amb.client();
  // provo a imporre io il cookie prima dell'accesso: il sito deve crearne uno nuovo
  c.imposta('sid=scelto-da-me-1234567890');
  const r = await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW });
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/); assert.match(sc, /Path=\//); assert.match(sc, /Max-Age=\d+/);
  assert.notEqual(c.cookie(), 'sid=scelto-da-me-1234567890');
  const token = c.cookie().split('=')[1];
  assert.ok(token.length >= 43 && /^[A-Za-z0-9_-]+$/.test(token), 'token di almeno 256 bit');
  // nel database c'è solo l'hash, mai il token
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM sessioni WHERE token_hash = ?').get(token).n, 0);
  c.setCsrf(r.j.csrf);
  assert.equal((await c('GET', '/api/io')).stato, 200);
  // il cookie scelto da me non vale
  const finto = amb.client(); finto.imposta('sid=scelto-da-me-1234567890');
  assert.equal((await finto('GET', '/api/io')).stato, 401);
  // dopo il logout il vecchio cookie non vale più
  const vecchio = c.cookie(), csrf = r.j.csrf;
  assert.equal((await c('POST', '/api/esci', {})).stato, 200);
  const riuso = amb.client(); riuso.imposta(vecchio, csrf);
  assert.equal((await riuso('GET', '/api/io')).stato, 401);
  assert.equal((await riuso('POST', '/api/esci', {})).stato, 401);
  // l'admin può avere al massimo 2 sessioni: la terza chiude la prima
  const cs = [];
  for (let i = 0; i < 3; i++) { const x = amb.client(); const l = await x('POST', '/api/accesso', { login: 'coordinatrice', password: PW }, { 'X-Forwarded-For': `7.7.7.${i}` }); x.setCsrf(l.j.csrf); cs.push(x); }
  assert.equal((await cs[0]('GET', '/api/io')).stato, 401, 'la più vecchia è stata chiusa');
  assert.equal((await cs[1]('GET', '/api/io')).stato, 200);
  assert.equal((await cs[2]('GET', '/api/io')).stato, 200);
  amb.chiudi();
});

test('PEN sessione: inattività e scadenza chiudono l\'accesso; le richieste automatiche non lo allungano', async () => {
  const amb = await avvia();
  const c = amb.client();
  await entraAdmin(c);
  const hash = () => amb.db.prepare('SELECT token_hash, ultimo_uso FROM sessioni ORDER BY creato_il DESC LIMIT 1').get();
  // 14 minuti fermo: ancora valida; una richiesta "passiva" non la allunga
  amb.db.prepare('UPDATE sessioni SET ultimo_uso = ?').run(Date.now() - 14 * 60 * 1000);
  const prima = hash().ultimo_uso;
  assert.equal((await c('GET', '/api/richieste')).stato, 200);
  assert.equal(hash().ultimo_uso, prima, 'una richiesta automatica non conta come attività');
  // una vera azione la allunga
  assert.equal((await c('GET', '/api/operatori')).stato, 200);
  assert.ok(hash().ultimo_uso > prima);
  // 16 minuti fermo: chiusa
  amb.db.prepare('UPDATE sessioni SET ultimo_uso = ?').run(Date.now() - 16 * 60 * 1000);
  assert.equal((await c('GET', '/api/operatori')).stato, 401);
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM sessioni').get().n, 0, 'la sessione scaduta viene cancellata');
  // durata massima di 1 ora anche se si è sempre attivi
  const d = amb.client();
  await entraAdmin(d, { db: amb.db });
  amb.db.prepare('UPDATE sessioni SET scade_il = ?').run(Date.now() - 1000);
  assert.equal((await d('GET', '/api/operatori')).stato, 401);
  amb.chiudi();
});

test('PEN sessione: reimpostare l\'accesso di un operatore chiude le sue sessioni aperte', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const { c: op, id } = await nuovoOperatore(amb, adm, 1);
  assert.equal((await op('GET', '/api/miei-incarichi')).stato, 200);
  const inv = (await adm('POST', '/api/inviti', { operatore_id: id, reimposta: true })).j.codice;
  assert.equal((await amb.client()('POST', '/api/registrazione', { invito: inv, password: 'ArancioneVelo2938' })).stato, 200);
  assert.equal((await op('GET', '/api/miei-incarichi')).stato, 401, 'la vecchia sessione non vale più');
  // l'invito è monouso
  assert.equal((await amb.client()('POST', '/api/registrazione', { invito: inv, password: 'ArancioneVelo2938' })).stato, 400);
  amb.chiudi();
});

test('PEN registrazione: inviti indovinati, riusati o scaduti non funzionano; contano i tentativi', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const id = (await adm('POST', '/api/operatori', { nome: 'Op 1', codice: 'op1', posizione: 1 })).j.id;
  const inv = (await adm('POST', '/api/inviti', { operatore_id: id })).j.codice;
  // l'hash dell'invito è nel database, il codice no
  assert.equal(JSON.stringify(amb.db.prepare('SELECT * FROM inviti').all()).includes(inv.replace(/-/g, '')), false);
  // invito scaduto
  amb.db.prepare('UPDATE inviti SET scade_il = ?').run(Date.now() - 1000);
  assert.equal((await amb.client()('POST', '/api/registrazione', { invito: inv, password: PW })).stato, 400);
  // tentativi a raffica con codici a caso: dopo 10 per indirizzo si viene fermati
  const c = amb.client();
  const stati = [];
  for (let i = 0; i < 12; i++) stati.push((await c('POST', '/api/registrazione', { invito: `AAAA-BBBB-CCCC-${String(1000 + i)}`, password: PW })).stato);
  assert.ok(stati.slice(10).every((s) => s === 429), `limite: ${stati}`);
  amb.chiudi();
});

// 7. verifica a due passaggi

test('PEN MFA: il codice di prova 000000 non funziona fuori dalla modalità locale, e i tentativi sono limitati', async () => {
  const salvato = [process.env.INSECURE_LOCAL, process.env.NODE_ENV];
  delete process.env.INSECURE_LOCAL; delete process.env.NODE_ENV;
  const amb = await avvia();
  const c = amb.client();
  await entraAdmin(c, { mfa: false });
  await c('POST', '/api/mfa/inizia', {});
  assert.equal((await c('POST', '/api/mfa/conferma', { codice: '000000' })).stato, 401);
  // anche con INSECURE_LOCAL il codice di prova vale solo se non si è in produzione
  process.env.INSECURE_LOCAL = '1'; process.env.NODE_ENV = 'production';
  assert.equal((await c('POST', '/api/mfa/conferma', { codice: '000000' })).stato, 401);
  delete process.env.INSECURE_LOCAL; delete process.env.NODE_ENV;
  // codici sbagliati: dopo 8 il sistema smette di provare
  const stati = [];
  for (let i = 0; i < 11; i++) stati.push((await c('POST', '/api/mfa/conferma', { codice: String(100000 + i) })).stato);
  assert.ok(stati.slice(8).every((s) => s === 429), `limite sui codici: ${stati}`);
  // finché non è confermata la sessione non apre nulla
  assert.equal((await c('GET', '/api/operatori')).stato, 403);
  // formati strani
  for (const codice of [123456, null, [], {}, '12345', '1234567', '12 34 56', "' OR 1=1", '0'.repeat(1000)]) {
    assert.ok((await c('POST', '/api/mfa/conferma', { codice })).stato >= 400);
  }
  [process.env.INSECURE_LOCAL, process.env.NODE_ENV] = salvato;
  for (const k of ['INSECURE_LOCAL', 'NODE_ENV']) if (process.env[k] === undefined) delete process.env[k];
  amb.chiudi();
});

test('PEN MFA: chi ha già la verifica attiva non può sostituirne la chiave dopo aver rubato solo la password', async () => {
  const amb = await avvia();
  const c = amb.client();
  await entraAdmin(c);                       // prima volta: configura e conferma
  const nuova = amb.client();
  const l = await nuova('POST', '/api/accesso', { login: 'coordinatrice', password: PW });   // chi ha solo la password
  nuova.setCsrf(l.j.csrf);
  assert.equal(l.j.mfa, 'richiesta');
  const r = await nuova('POST', '/api/mfa/inizia', {});
  assert.equal(r.stato, 409, 'non si può rigenerare la chiave');
  assert.equal((await nuova('GET', '/api/operatori')).stato, 403);
  amb.chiudi();
});

test('PEN MFA: il blocco dei codici sbagliati vale per l\'account, non solo per l\'indirizzo', async () => {
  const amb = await avvia({ app: { fiduciaProxy: true } });
  const c = amb.client();
  await entraAdmin(c, { mfa: false });
  await c('POST', '/api/mfa/inizia', {});
  // chi ha la password prova i codici cambiando indirizzo a ogni tentativo
  let bloccato = false;
  for (let i = 0; i < 30 && !bloccato; i++) {
    const r = await c('POST', '/api/mfa/conferma', { codice: String(200000 + i) }, { 'X-Forwarded-For': `6.6.${Math.floor(i / 200)}.${i % 200}` });
    if (r.stato === 429) bloccato = true;
  }
  assert.ok(bloccato, 'dopo troppi codici sbagliati l\'account deve fermarsi, qualunque indirizzo si usi');
  amb.chiudi();
});

// 8. limite generale di richieste

test('PEN DoS: troppe richieste da un indirizzo ricevono 429 con Retry-After', async () => {
  const amb = await avvia({ app: { richiesteAlMinuto: 400 } });
  const c = amb.client();
  let primo429 = -1, retry = null;
  for (let i = 0; i < 420; i++) {
    const r = await c('GET', '/api/io');
    if (r.stato === 429) { primo429 = i; retry = r.headers.get('retry-after'); break; }
  }
  assert.ok(primo429 >= 390 && primo429 <= 410, `limite a ~400 richieste (primo 429 alla ${primo429})`);
  assert.equal(retry, '60');
  amb.chiudi();
});

// 9. file Excel ostili

// costruisce un .xlsx a mano con voci già deflate, per provare file che il programma non scriverebbe mai
function zipConDeflate(voci) {
  const zlib = require('node:zlib');
  const locali = [], centrali = [];
  let off = 0;
  for (const [nome, dati, metodo = 8] of voci) {
    const nomeB = Buffer.from(nome);
    const comp = metodo === 8 ? zlib.deflateRawSync(dati) : dati;
    const crc = zlib.crc32(dati);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(metodo, 8);
    l.writeUInt32LE(crc, 14); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(dati.length, 22); l.writeUInt16LE(nomeB.length, 26);
    locali.push(l, nomeB, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(metodo, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(dati.length, 24); c.writeUInt16LE(nomeB.length, 28); c.writeUInt32LE(off, 42);
    centrali.push(c, nomeB);
    off += 30 + nomeB.length + comp.length;
  }
  const cd = Buffer.concat(centrali);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(voci.length, 8); e.writeUInt16LE(voci.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locali, cd, e]);
}
const cartellaLavoro = (sheetXml, extra = []) => zipConDeflate([
  ['xl/workbook.xml', Buffer.from('<workbook xmlns:r="x"><sheets><sheet name="SETT. TIPO 1" sheetId="1" r:id="rId1"/></sheets></workbook>')],
  ['xl/_rels/workbook.xml.rels', Buffer.from('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')],
  ['xl/worksheets/sheet1.xml', Buffer.from(sheetXml)],
  ...extra,
]);

test('PEN Excel: file ostili vengono rifiutati con un errore chiaro, in fretta, senza errore 500', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  await adm('POST', '/api/operatori', { nome: 'Op 1', codice: 'op1', posizione: 1 });
  const zlib = require('node:zlib');
  const casi = {
    'zip bomba (50 MB di zeri in pochi KB)': zipConDeflate([['xl/workbook.xml', Buffer.alloc(50 * 1024 * 1024)]]),
    'zip bomba su più file': zipConDeflate(Array.from({ length: 6 }, (_, i) => [`x${i}.xml`, Buffer.alloc(8 * 1024 * 1024)])),
    'byte casuali': Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 256)),
    'fine archivio senza il resto': (() => { const b = Buffer.alloc(300, 0x41); b.writeUInt32LE(0x06054b50, 200); b.writeUInt16LE(5, 210); b.writeUInt32LE(100000, 216); return b; })(),
    'indirizzi interni oltre il file': (() => { const z = cartellaLavoro('<sheetData/>'); const i = z.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); z.writeUInt32LE(0x7fffffff, i + 42); return z; })(),
    'numero voci falso': (() => { const z = cartellaLavoro('<sheetData/>'); z.writeUInt16LE(60000, z.length - 12); return z; })(),
    'compressione sconosciuta': zipConDeflate([['xl/workbook.xml', Buffer.from('x'), 99]]),
    'deflate rotto': (() => { const z = cartellaLavoro('<sheetData/>'); for (let i = 40; i < 60; i++) z[i] = 0xff; return z; })(),
    'carattere XML enorme': cartellaLavoro('<sheetData><row><c r="A8" t="inlineStr"><is><t>&#99999999999;</t></is></c></row></sheetData>'),
    'carattere XML negativo': cartellaLavoro('<sheetData><row><c r="A8" t="inlineStr"><is><t>&#-5;&#x41;&#xZZ;</t></is></c></row></sheetData>'),
    'riferimento cella enorme': cartellaLavoro(`<sheetData><row><c r="${'A'.repeat(10000)}8" t="inlineStr"><is><t>x</t></is></c></row></sheetData>`),
    'entità esterna XXE': cartellaLavoro('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><sheetData><row><c r="A8" t="inlineStr"><is><t>&e;</t></is></c></row></sheetData>'),
  };
  for (const [nome, file] of Object.entries(casi)) {
    const t0 = Date.now();
    const r = await adm('POST', '/api/importa', file);
    assert.ok(r.stato < 500, `${nome}: ${r.stato} ${String(r.testo).slice(0, 100)}`);
    assert.ok(Date.now() - t0 < 4000, `${nome}: troppo lento (${Date.now() - t0} ms)`);
    assert.doesNotMatch(r.testo, perdita, `${nome}: lascia trapelare dettagli`);
    assert.doesNotMatch(r.testo, /root:|passwd/, `${nome}: legge file del sistema`);
  }
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, 0, 'nessun dato cambiato');
  assert.equal((await adm('GET', '/api/io')).stato, 200, 'il sito è ancora in piedi');
  void zlib;
  amb.chiudi();
});

test('PEN Excel: un file costruito per bloccare il lettore non ferma il server (attacco a tempo)', async () => {
  // 1,2 milioni di celle aperte e mai chiuse: un lettore fatto male le rilegge tutte a ogni cella (tempo che cresce col quadrato)
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  await adm('POST', '/api/operatori', { nome: 'Op 1', codice: 'op1', posizione: 1 });
  const aperte = '<c r="A8">'.repeat(1_200_000);
  const file = cartellaLavoro(`<sheetData><row>${aperte}`);
  assert.ok(file.length < 2 * 1024 * 1024, `il file deve stare nel limite di 2 MB (è ${file.length})`);
  const t0 = Date.now();
  const r = await adm('POST', '/api/importa', file);
  assert.ok(Date.now() - t0 < 5000, `il lettore ci ha messo ${Date.now() - t0} ms`);
  assert.ok(r.stato < 500);
  assert.equal((await adm('GET', '/api/io')).stato, 200);
  amb.chiudi();
});

test('PEN Excel: nell\'esportazione un testo che comincia con "=" resta testo e non diventa una formula', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const id = (await adm('POST', '/api/operatori', { nome: '=HYPERLINK("http://evil","clic")', codice: 'op1', posizione: 1 })).j.id;
  await adm('PUT', '/api/griglia', { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: id, tipo: 'SPORTELLO', etichetta: '+cmd|\' /C calc\'!A0', ore: 0 });
  const r = await fetch(amb.base + '/api/esporta.xlsx', { headers: { Cookie: adm.cookie() } });
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  const { leggiFogli } = require('../src/servizi/excel');
  const fogli = leggiFogli(buf);
  assert.equal([...fogli['SETT. TIPO 1'].values()].some((v) => String(v).startsWith('=')), true, 'il testo si legge com\'era');
  // l'esportazione scrive i testi senza compressione: se ci fosse una formula si vedrebbe il tag
  assert.doesNotMatch(buf.toString('latin1'), /<f>|<f /);
  amb.chiudi();
});

// 10. gare tra richieste (stessa operazione fatta insieme)

test('PEN gare: richieste simultanee non duplicano approvazioni, decisioni né registrazioni', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const o1 = await nuovoOperatore(amb, adm, 1);
  // la stessa richiesta approvata 10 volte insieme
  const r = await o1.c('POST', '/api/assenze', { data: '2099-03-02', tipo: 'GIORNO', motivo: 'Ferie' });
  const ris = await Promise.all(Array.from({ length: 10 }, () => adm('POST', `/api/richieste/${r.j.id}`, { approva: true })));
  assert.equal(ris.filter((x) => x.stato === 200).length, 1, 'una sola approvazione');
  assert.equal(amb.db.prepare("SELECT COUNT(*) n FROM registro WHERE azione = 'assenza_approvata'").get().n, 1);
  // la stessa assenza chiesta 10 volte insieme
  const dup = await Promise.all(Array.from({ length: 10 }, () => o1.c('POST', '/api/assenze', { data: '2099-03-03', tipo: 'GIORNO', motivo: 'Ferie' })));
  assert.equal(dup.filter((x) => x.stato === 200).length, 1, 'una sola richiesta per quel giorno');
  assert.equal(amb.db.prepare("SELECT COUNT(*) n FROM assenze WHERE data = '2099-03-03'").get().n, 1);
  // la stessa assenza annullata 10 volte insieme
  const ann = await Promise.all(Array.from({ length: 10 }, () => o1.c('DELETE', `/api/assenze/${dup.find((x) => x.stato === 200).j.id}`)));
  assert.equal(ann.filter((x) => x.stato === 200).length, 1);
  assert.equal(amb.db.prepare("SELECT COUNT(*) n FROM avvisi").get().n, 1, 'un solo avviso per la coordinatrice');
  // 10 registrazioni con lo stesso invito
  const id2 = (await adm('POST', '/api/operatori', { nome: 'Op 2', codice: 'op2', posizione: 2 })).j.id;
  const inv = (await adm('POST', '/api/inviti', { operatore_id: id2 })).j.codice;
  const reg = await Promise.all(Array.from({ length: 10 }, (_, i) => amb.client()('POST', '/api/registrazione', { invito: inv, password: PW }, { 'X-Forwarded-For': `5.5.5.${i}` })));
  assert.equal(reg.filter((x) => x.stato === 200).length, 1, 'un invito vale una volta sola');
  assert.deepEqual(verificaRegistro(amb.db), { ok: true });
  amb.chiudi();
});

// 11. avvio del server: le protezioni di partenza

function avviaProcesso(env) {
  // il database di prova è in una cartella temporanea; il processo deve fermarsi subito se la configurazione non è sicura
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turni-pen-'));
  try {
    return spawnSync(process.execPath, ['--no-warnings', SERVER], { env: { PATH: process.env.PATH, DB_PATH: path.join(dir, 't.sqlite'), PORT: '0', ...env }, encoding: 'utf8', timeout: 8000 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('PEN avvio: la modalità locale non parte fuori da questo computer né in produzione; online serve il nome del sito', () => {
  let r = avviaProcesso({ INSECURE_LOCAL: '1', HOST: '0.0.0.0' });
  assert.equal(r.status, 1, 'INSECURE_LOCAL su 0.0.0.0');
  assert.match(r.stderr, /INSECURE_LOCAL/);
  r = avviaProcesso({ INSECURE_LOCAL: '1', HOST: '192.168.1.10' });
  assert.equal(r.status, 1, 'INSECURE_LOCAL su una rete');
  r = avviaProcesso({ INSECURE_LOCAL: '1', NODE_ENV: 'production' });
  assert.equal(r.status, 1, 'INSECURE_LOCAL in produzione');
  r = avviaProcesso({});
  assert.equal(r.status, 1, 'senza ALLOWED_HOSTS e senza INSECURE_LOCAL');
  assert.match(r.stderr, /ALLOWED_HOSTS/);
  // la modalità di prova non si usa con un nome di sito né dietro un proxy (sarebbe una porta aperta online)
  r = avviaProcesso({ INSECURE_LOCAL: '1', ALLOWED_HOSTS: 'turni.esempio.it' });
  assert.equal(r.status, 1, 'INSECURE_LOCAL con un nome di sito');
  assert.match(r.stderr, /modalità di prova/);
  r = avviaProcesso({ INSECURE_LOCAL: '1', TRUST_PROXY: '1' });
  assert.equal(r.status, 1, 'INSECURE_LOCAL dietro un proxy');
  r = avviaProcesso({ INSECURE_LOCAL: '1', ALLOWED_HOSTS: '127.0.0.1:3000,localhost:3000', HOST: '127.0.0.1', PORT: '0' });
  assert.notEqual(r.status, 1, 'con nomi locali invece parte (si ferma solo per il tempo massimo del test)');
});

// 12. registro delle modifiche

test('PEN registro: modificare o cancellare righe è impossibile e la manomissione si scopre', () => {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  // un secondo coordinatore assoluto non si crea: la seconda riga del registro la scrivo con un'altra azione
  assert.throws(() => A.creaAdmin(db, 'seconda', 'GattoBlu-Nuvola8264'), /già il coordinatore assoluto/);
  require('../src/db').registra(db, null, 'prova', { login: 'seconda' });
  assert.throws(() => db.prepare("UPDATE registro SET azione = 'x'").run(), /non modificabile/);
  assert.throws(() => db.prepare('DELETE FROM registro').run(), /non modificabile/);
  assert.deepEqual(verificaRegistro(db), { ok: true });
  // chi ha pieno accesso al file toglie i trigger e cambia una riga: la catena lo scopre
  db.exec('DROP TRIGGER registro_no_update');
  db.prepare("UPDATE registro SET dettaglio = '{\"login\":\"altro\"}' WHERE id = 1").run();
  assert.deepEqual(verificaRegistro(db), { ok: false, riga: 1 });
});

// 13. modalità "online" (HTTPS dietro un proxy) e altri siti

test('PEN online: cookie __Host- con Secure, HSTS e upgrade-insecure-requests', async () => {
  const porta = await portaLibera();
  const amb = await avvia({ porta, app: { secure: true, hostConsentiti: [`127.0.0.1:${porta}`] } });
  const r = await fetch(amb.base + '/api/accesso', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'coordinatrice', password: PW }) });
  assert.equal(r.status, 200);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /^__Host-sid=/);
  for (const parte of [/; Secure/, /; HttpOnly/, /; SameSite=Strict/, /; Path=\//]) assert.match(sc, parte);
  assert.doesNotMatch(sc, /Domain=/i, 'un cookie __Host- non ha Domain');
  assert.match(r.headers.get('strict-transport-security'), /max-age=\d{7,}/);
  assert.match(r.headers.get('content-security-policy'), /upgrade-insecure-requests/);
  amb.chiudi();
});

test('PEN altri siti: nessuna intestazione CORS, quindi nessun sito può leggere le risposte', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  for (const [m, u] of [['GET', '/api/io'], ['GET', '/api/operatori'], ['OPTIONS', '/api/operatori'], ['GET', '/']]) {
    const r = await adm(m, u, undefined, { Origin: 'https://evil.example' });
    for (const h of ['access-control-allow-origin', 'access-control-allow-credentials', 'access-control-allow-methods']) assert.equal(r.headers.get(h), null, `${m} ${u}: ${h}`);
    assert.match(r.headers.get('cross-origin-resource-policy'), /same-origin/);
  }
  // la risposta dell'API è sempre JSON (mai HTML interpretabile) e non si memorizza
  const r = await adm('GET', '/api/operatori');
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.match(r.headers.get('cache-control'), /no-store/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  amb.chiudi();
});

test('PEN accesso: il tempo di risposta non rivela se il nome utente esiste', async () => {
  const amb = await avvia({ app: { fiduciaProxy: true } });
  const c = amb.client();
  const misura = async (login, n) => {
    const t = [];
    for (let i = 0; i < n; i++) {
      const t0 = process.hrtime.bigint();
      await c('POST', '/api/accesso', { login, password: 'SbagliataXyz987' }, { 'X-Forwarded-For': `4.4.${n}.${i + login.length}` });
      t.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    return t.sort((a, b) => a - b)[Math.floor(t.length / 2)]; // mediana
  };
  // lascio un account vero con un nome diverso da quello che si blocca: ne uso uno inventato e due che non esistono
  const esistente = await misura('coordinatrice', 4);
  const inesistente = await misura('persona-che-non-esiste', 4);
  // entrambi fanno lo stesso calcolo di password: la differenza deve restare piccola rispetto al calcolo (circa 100+ ms)
  assert.ok(Math.abs(esistente - inesistente) < Math.max(60, Math.min(esistente, inesistente) * 0.5), `esistente ${esistente.toFixed(0)} ms, inesistente ${inesistente.toFixed(0)} ms`);
  amb.chiudi();
});

test('PEN configurazione: togliere o ripristinare senza la frase giusta, con file ostili o da un operatore non cambia niente', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const { c: op } = await nuovoOperatore(amb, adm, 1);
  await adm('PUT', '/api/griglia', { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: 1, tipo: 'RECEPTION', etichetta: 'RECEPTION 1', ore: 0 });
  const fotografia = () => JSON.stringify([amb.db.prepare('SELECT COUNT(*) n FROM operatori').get().n, amb.db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, amb.db.prepare('SELECT COUNT(*) n FROM utenti').get().n]);
  const prima = fotografia();
  // un operatore non può fare niente di tutto questo
  for (const [m, u, corpo] of [['GET', '/api/configurazione'], ['POST', '/api/configurazione/svuota', { conferma: 'TOGLI TUTTO' }], ['POST', '/api/configurazione/ripristina', { conferma: 'RIPRISTINA', file: {} }], ['POST', '/api/configurazione/anteprima', { file: {} }]]) {
    assert.equal((await op(m, u, corpo)).stato, 403, `${m} ${u} da operatore`);
  }
  // frasi sbagliate, tipi strani, maiuscole e minuscole diverse
  for (const conferma of [undefined, '', 'togli tutto', 'TOGLI  TUTTO', 'TOGLI TUTTO ', ['TOGLI TUTTO'], { a: 1 }, true, 1, 'RIPRISTINA']) {
    const r = await adm('POST', '/api/configurazione/svuota', { conferma });
    assert.ok(r.stato === 400, `svuota con ${JSON.stringify(conferma)} -> ${r.stato}`);
  }
  for (const corpo of [{}, { conferma: 'RIPRISTINA' }, { conferma: 'RIPRISTINA', file: null }, { conferma: 'RIPRISTINA', file: [] }, { conferma: 'RIPRISTINA', file: 'x' }, { conferma: 'TOGLI TUTTO', file: {} },
    { conferma: 'RIPRISTINA', file: { formato: 'turni-ufficio-configurazione', versione: 1, creato_il: 1, contenuto: {}, controllo: 'x' } }]) {
    const r = await adm('POST', '/api/configurazione/ripristina', corpo);
    assert.ok(r.stato === 400, `ripristina con ${JSON.stringify(corpo).slice(0, 80)} -> ${r.stato}`);
    assert.doesNotMatch(r.testo, perdita);
  }
  assert.equal(fotografia(), prima, 'non è cambiato niente');
  // un file salvato davvero, ma da un altro sito (CSRF) o senza token, non passa
  const file = (await adm('GET', '/api/configurazione')).j;
  assert.equal((await adm('POST', '/api/configurazione/ripristina', { file, conferma: 'RIPRISTINA' }, { Origin: 'https://evil.example' })).stato, 403);
  assert.equal((await adm('POST', '/api/configurazione/svuota', { conferma: 'TOGLI TUTTO' }, { 'X-CSRF': null })).stato, 403);
  assert.equal(fotografia(), prima);
  // il file salvato contiene i dati ma nessun segreto
  assert.doesNotMatch(JSON.stringify(file), /scrypt|pw_hash|totp|ViolinoRosso/);
  // con la frase giusta invece funziona, e il file salvato si può rimettere
  assert.equal((await adm('POST', '/api/configurazione/svuota', { conferma: 'TOGLI TUTTO' })).stato, 200);
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 0);
  assert.equal((await adm('POST', '/api/configurazione/ripristina', { file, conferma: 'RIPRISTINA' })).stato, 200);
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 1);
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, 1);
  amb.chiudi();
});

test('PEN modalità di prova: il sito lo dice a chi è dentro, e il codice 000000 non esiste altrove', async () => {
  const salvato = [process.env.INSECURE_LOCAL, process.env.NODE_ENV];
  delete process.env.INSECURE_LOCAL; delete process.env.NODE_ENV;
  const amb = await avvia();
  const c = amb.client();
  await entraAdmin(c, { mfa: false });
  assert.equal((await c('GET', '/api/io')).j.modalita_prova, false);
  process.env.INSECURE_LOCAL = '1';
  assert.equal((await c('GET', '/api/io')).j.modalita_prova, true, 'con INSECURE_LOCAL lo dice');
  process.env.NODE_ENV = 'production';
  assert.equal((await c('GET', '/api/io')).j.modalita_prova, false, 'in produzione non esiste');
  [process.env.INSECURE_LOCAL, process.env.NODE_ENV] = salvato;
  for (const k of ['INSECURE_LOCAL', 'NODE_ENV']) if (process.env[k] === undefined) delete process.env[k];
  amb.chiudi();
});

test('PEN dati di prova: si possono creare solo a database vuoto, solo dalla coordinatrice', async () => {
  const amb = await avvia();
  const adm = amb.client();
  await entraAdmin(adm);
  const r1 = await adm('POST', '/api/dati-demo', {});
  assert.equal(r1.stato, 200);
  assert.equal(r1.j.operatori, 15);
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 15);
  const celle = amb.db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n;
  const r2 = await adm('POST', '/api/dati-demo', {});
  assert.equal(r2.stato, 409);
  assert.equal(r2.j.errore, 'DATABASE_NON_VUOTO');
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, celle, 'la seconda richiesta non cambia niente');
  amb.chiudi();
});
