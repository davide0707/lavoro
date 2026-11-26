'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { apri, verificaRegistro } = require('../src/db');
const { creaApp } = require('../src/server');
const A = require('../src/servizi/accesso');
const S = require('../src/sicurezza');
const { LimitatoreTentativi } = require('../src/sicurezza');

const PW = 'ViolinoRosso4719';
const codiceErrore = (fn) => { try { fn(); } catch (e) { return e.codice; } return null; };

// richiesta HTTP scritta a mano, così scelgo Host, Origin e le altre intestazioni (con fetch non si può)
function chiedi(porta, { metodo = 'GET', percorso = '/', intestazioni = {}, corpo } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: percorso, headers: intestazioni }, (res) => {
      const parti = [];
      res.on('data', (c) => parti.push(c));
      res.on('end', () => resolve({ stato: res.statusCode, headers: res.headers, testo: Buffer.concat(parti).toString('utf8') }));
    });
    req.on('error', reject);
    if (corpo !== undefined) req.write(corpo);
    req.end();
  });
}
async function avvia(opzioni = {}) {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const srv = creaApp({ db, secure: false, ...opzioni });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { db, srv, porta: srv.address().port, chiudi: () => { srv.closeAllConnections(); srv.close(); } };
}
const json = (o) => JSON.stringify(o);
const JSON_H = { 'Content-Type': 'application/json' };

test('intestazioni: tutto vietato tranne lo stesso sito; HSTS solo online', async () => {
  const locale = await avvia();
  let r = await chiedi(locale.porta, { percorso: '/' });
  const csp = r.headers['content-security-policy'];
  for (const voce of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'"]) assert.ok(csp.includes(voce), voce);
  assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval'));
  assert.equal(r.headers['cross-origin-embedder-policy'], 'require-corp');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['strict-transport-security'], undefined);
  locale.chiudi();
  const online = await avvia({ secure: true });
  r = await chiedi(online.porta, { percorso: '/' });
  assert.match(r.headers['strict-transport-security'], /max-age=63072000/);
  assert.match(r.headers['content-security-policy'], /upgrade-insecure-requests/);
  online.chiudi();
});

test('host: il sito risponde solo ai nomi previsti (contro il DNS rebinding)', async () => {
  const { porta, chiudi } = await avvia({ hostConsentiti: ['turni.esempio.it'] });
  assert.equal((await chiedi(porta, { intestazioni: { Host: 'turni.esempio.it' } })).stato, 200);
  assert.equal((await chiedi(porta, { intestazioni: { Host: 'TURNI.esempio.it' } })).stato, 200);
  for (const host of ['evil.example', 'turni.esempio.it.evil.example', `127.0.0.1:${porta}`]) {
    const r = await chiedi(porta, { intestazioni: { Host: host } });
    assert.equal(r.stato, 400, host);
    assert.equal(JSON.parse(r.testo).errore, 'HOST_NON_VALIDO');
  }
  chiudi();
});

test('richieste che cambiano dati: solo dal nostro stesso sito', async () => {
  const { porta, chiudi } = await avvia();
  const login = (extra) => chiedi(porta, { metodo: 'POST', percorso: '/api/accesso', corpo: json({ login: 'coordinatrice', password: PW }), intestazioni: { ...JSON_H, ...extra } });
  assert.equal((await login({ Origin: `http://127.0.0.1:${porta}` })).stato, 200);
  assert.equal((await login({ 'Sec-Fetch-Site': 'same-origin' })).stato, 200);
  for (const extra of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { Origin: 'non-un-indirizzo' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) {
    const r = await login(extra);
    assert.equal(r.stato, 403, JSON.stringify(extra));
    assert.equal(JSON.parse(r.testo).errore, 'CSRF');
  }
  chiudi();
});

test('richieste malformate: errori chiari, mai un errore interno', async () => {
  const { porta, chiudi } = await avvia();
  const post = (corpo, intestazioni = JSON_H) => chiedi(porta, { metodo: 'POST', percorso: '/api/accesso', corpo, intestazioni });
  // accesso con valori che non sono testo
  for (const corpo of [json({ login: { $ne: '' }, password: PW }), json({ login: 'coordinatrice', password: 12345678 }), json({ login: ['coordinatrice'], password: [PW] }), json({ login: 'x'.repeat(500), password: PW })]) {
    const r = await post(corpo);
    assert.equal(r.stato, 401, corpo.slice(0, 40));
  }
  // il corpo dev'essere un oggetto
  for (const corpo of ['[]', 'null', '42', '"testo"']) assert.equal((await post(corpo)).stato, 400, corpo);
  assert.equal((await post('{non json')).stato, 400);
  assert.equal((await post(json({ login: 'a', password: 'b' }), { 'Content-Type': 'text/plain' })).stato, 415);
  // indirizzi strani
  assert.equal((await chiedi(porta, { percorso: '/' + 'a'.repeat(3000) })).stato, 414);
  for (const p of ['/.env', '/%2e%2e/src/db.js', '/..%2fpackage.json', '/base.js%00', '/index.html/', '/src/db.js']) assert.ok([404, 400].includes((await chiedi(porta, { percorso: p })).stato), p);
  assert.equal((await chiedi(porta, { metodo: 'PUT', percorso: '/' })).stato, 405);
  assert.equal((await chiedi(porta, { percorso: '/stile.css' })).stato, 200);
  chiudi();
});

test('limite di richieste per indirizzo: oltre il tetto 429; un proxy non fidato non può falsificare l\'indirizzo', async () => {
  const { porta, chiudi } = await avvia({ richiesteAlMinuto: 400 });
  let ultimo;
  for (let i = 0; i < 405; i++) ultimo = await chiedi(porta, { percorso: '/api/io', intestazioni: { 'X-Forwarded-For': `10.0.0.${i % 250}` } });
  assert.equal(ultimo.stato, 429);
  assert.equal(ultimo.headers['retry-after'], '60');
  chiudi();
});

test('accessi: limite per indirizzo anche cambiando utente; con proxy fidato conta l\'indirizzo vero', async () => {
  const prova = async (opzioni, ip) => {
    const { porta, chiudi } = await avvia(opzioni);
    const stati = [];
    for (let i = 0; i < 14; i++) {
      stati.push((await chiedi(porta, { metodo: 'POST', percorso: '/api/accesso', corpo: json({ login: `utente${i}`, password: PW }), intestazioni: { ...JSON_H, 'X-Forwarded-For': ip(i) } })).stato);
    }
    chiudi();
    return stati;
  };
  // senza proxy fidato ignoro l'intestazione: dopo 10 tentativi sbagliati mi fermo, qualunque nome provi
  const senza = await prova({}, (i) => `10.1.1.${i}`);
  assert.deepEqual([senza.slice(0, 10).every((s) => s === 401), senza.slice(10).every((s) => s === 429)], [true, true]);
  // con il proxy fidato ogni indirizzo vero ha il suo conteggio
  const con = await prova({ fiduciaProxy: true }, (i) => `66.6.6.6, 10.1.1.${i}`);
  assert.ok(con.every((s) => s === 401));
});

test('password: elenco di parole vietate, nome utente, ripetizioni, lunghezza', () => {
  assert.equal(S.validaPassword('ViolinoRosso4719'), null);
  assert.match(S.validaPassword('Password12345!'), /prevedibile/);
  assert.match(S.validaPassword('TurniUfficio2031'), /prevedibile/);
  assert.match(S.validaPassword('Qwerty123456Ab'), /prevedibile/);
  assert.match(S.validaPassword('Aaaaaa1bcdefgh'), /ripetuto/);
  assert.match(S.validaPassword('MarioRossi2024xy', { login: 'mariorossi' }), /nome utente/);
  assert.match(S.validaPassword('Abc1'), /almeno 12/);
  assert.match(S.validaPassword(`Aa1${'x'.repeat(130)}`), /lunga/);
  assert.match(S.validaPassword('tuttominuscolo123'), /maiuscole/);
});

test('password salvata con il metodo precedente: vale ancora e viene rifatta più forte al primo accesso', () => {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  // faccio finta di avere un hash del formato vecchio: scrypt$sale$hash con N=2^15, p=1
  const sale = crypto.randomBytes(16);
  const vecchio = `scrypt$${sale.toString('hex')}$${crypto.scryptSync(PW, sale, 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }).toString('hex')}`;
  db.prepare("UPDATE utenti SET pw_hash = ? WHERE login = 'coordinatrice'").run(vecchio);
  assert.equal(S.verificaPassword(PW, vecchio), true);
  assert.equal(S.serveNuovoHash(vecchio), true);
  A.login(db, { login: 'coordinatrice', password: PW }, new LimitatoreTentativi(), '1.1.1.1');
  const nuovo = db.prepare("SELECT pw_hash FROM utenti WHERE login = 'coordinatrice'").get().pw_hash;
  assert.match(nuovo, /^scrypt\$65536\$8\$2\$/);
  assert.equal(S.serveNuovoHash(nuovo), false);
  assert.equal(S.verificaPassword(PW, nuovo), true);
  assert.equal(S.verificaPassword('ViolinoRosso4710', nuovo), false);
  // un hash con parametri assurdi (manomesso) non lo calcolo nemmeno
  const sale32 = 'ab'.repeat(16), hash64 = 'cd'.repeat(64);
  for (const x of ['scrypt$99999999999$8$2$' + sale32 + '$' + hash64, 'scrypt$1048576$8$2$' + sale32 + '$' + hash64, 'scrypt$65535$8$2$' + sale32 + '$' + hash64,
    'scrypt$65536$8$2$zz$bb', 'scrypt$65536$8$2$aa', 'altro$1$2', '', 'scrypt$1$1$1$aa$bb', 'scrypt$65536$8$99$' + sale32 + '$' + hash64]) assert.equal(S.verificaPassword(PW, x), false, x);
});

test('sessioni: si chiudono per inattività, le richieste automatiche non le allungano, poche per utente', () => {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi(100);
  const entra = () => A.login(db, { login: 'coordinatrice', password: PW }, lim, '1.1.1.1');
  // al massimo 2 sessioni insieme per l'admin: chiudo la più vecchia
  const t1 = entra().token; const t2 = entra().token; const t3 = entra().token;
  assert.equal(A.sessione(db, t1), null);
  assert.ok(A.sessione(db, t2) && A.sessione(db, t3));
  // 20 minuti fermo: l'admin (limite 15) è fuori
  const ora = Date.now();
  db.prepare('UPDATE sessioni SET ultimo_uso = ?').run(ora - 20 * 60 * 1000);
  assert.equal(A.sessione(db, t2), null);
  // con 10 minuti di pausa è ancora dentro; una richiesta automatica non allunga la sessione, una vera sì
  db.prepare('UPDATE sessioni SET ultimo_uso = ?').run(ora - 10 * 60 * 1000);
  assert.ok(A.sessione(db, t3, { passivo: true }));
  assert.ok(db.prepare('SELECT ultimo_uso FROM sessioni').get().ultimo_uso <= ora - 10 * 60 * 1000 + 1);
  assert.ok(A.sessione(db, t3));
  assert.ok(db.prepare('SELECT ultimo_uso FROM sessioni').get().ultimo_uso >= ora);
  // token strani non fanno danni
  for (const t of [undefined, null, '', 'x'.repeat(500), 12, {}]) assert.equal(A.sessione(db, t), null);
});

test('account: bloccato dopo 5 errori anche con la password giusta; accessi e blocchi nel registro', () => {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const lim = new LimitatoreTentativi(100);
  for (let i = 0; i < 5; i++) assert.equal(codiceErrore(() => A.login(db, { login: 'coordinatrice', password: 'sbagliata' }, lim, '2.2.2.2')), 'CREDENZIALI_ERRATE');
  assert.equal(codiceErrore(() => A.login(db, { login: 'coordinatrice', password: PW }, lim, '2.2.2.2')), 'ACCOUNT_BLOCCATO');
  const azioni = db.prepare("SELECT azione FROM registro WHERE azione IN ('login_fallito','account_bloccato','login') ORDER BY id").all().map((x) => x.azione);
  assert.deepEqual(azioni, ['login_fallito', 'login_fallito', 'login_fallito', 'login_fallito', 'account_bloccato']);
  assert.deepEqual(verificaRegistro(db), { ok: true });
  // tipi sbagliati: li rifiuto prima di toccare il database
  assert.equal(codiceErrore(() => A.login(db, { login: { a: 1 }, password: PW }, lim, '3.3.3.3')), 'CREDENZIALI_ERRATE');
  assert.equal(codiceErrore(() => A.login(db, { login: 'coordinatrice', password: null }, lim, '3.3.3.3')), 'CREDENZIALI_ERRATE');
});

test('registro: il controllo periodico segnala l\'alterazione alla sola coordinatrice (con verifica completata)', async () => {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const srv = creaApp({ db, secure: false, monitoraRegistro: true });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const porta = srv.address().port;
  const entra = await chiedi(porta, { metodo: 'POST', percorso: '/api/accesso', corpo: json({ login: 'coordinatrice', password: PW }), intestazioni: JSON_H });
  const cookie = entra.headers['set-cookie'][0].split(';')[0];
  const csrf = JSON.parse(entra.testo).csrf;
  const io = async () => JSON.parse((await chiedi(porta, { percorso: '/api/io', intestazioni: { Cookie: cookie } })).testo);
  // prima della verifica a due passaggi l'informazione non si vede
  assert.equal((await io()).registro_ok, undefined);
  const inizia = JSON.parse((await chiedi(porta, { metodo: 'POST', percorso: '/api/mfa/inizia', corpo: '{}', intestazioni: { ...JSON_H, Cookie: cookie, 'X-CSRF': csrf } })).testo);
  await chiedi(porta, { metodo: 'POST', percorso: '/api/mfa/conferma', corpo: json({ codice: S.codiceTotp(inizia.segreto) }), intestazioni: { ...JSON_H, Cookie: cookie, 'X-CSRF': csrf } });
  assert.equal((await io()).registro_ok, true);
  srv.closeAllConnections(); srv.close();
});
