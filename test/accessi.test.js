'use strict';
// accessi e limiti: i messaggi dicono quanto aspettare, la password nuova sblocca l'account, e in ufficio ci si può registrare in tanti
const test = require('node:test');
const assert = require('node:assert/strict');
const { apri } = require('../src/db');
const { creaApp } = require('../src/server');
const A = require('../src/servizi/accesso');
const P = require('../src/servizi/programma');
const { LimitatoreTentativi, attesaInChiaro } = require('../src/sicurezza');

const PW = 'ViolinoRosso4719';
const NUOVA = 'GlicineBlu-Nord2749';
const errore = (fn) => { try { fn(); } catch (e) { return e; } return null; };

test('il limitatore dice quanto manca prima di poter riprovare', () => {
  const l = new LimitatoreTentativi(3, 1000);
  assert.equal(l.attesaMs('x', 0), 0);
  l.registra('x', 0); l.registra('x', 100); l.registra('x', 200);
  assert.equal(l.controlla('x', 300), false);
  assert.equal(l.attesaMs('x', 300), 700, 'si libera un posto quando scade il primo tentativo');
  assert.equal(l.attesaMs('x', 1001), 0);
  assert.equal(l.attesaMs('altro', 300), 0);
});

test('l\'attesa si scrive in parole: secondi fino a un minuto e mezzo, poi minuti', () => {
  assert.equal(attesaInChiaro(400), '1 secondo');
  assert.equal(attesaInChiaro(30 * 1000), '30 secondi');
  assert.equal(attesaInChiaro(89 * 1000), '89 secondi');
  assert.equal(attesaInChiaro(90 * 1000), '2 minuti');
  assert.equal(attesaInChiaro(12 * 60 * 1000), '12 minuti');
});

function ambiente() {
  const db = apri(':memory:');
  const adminId = A.creaAdmin(db, 'coordinatrice', PW);
  const admin = { ruolo: 'admin', mfa_ok: 1, utente_id: adminId };
  const op = (nome, codice) => P.creaOperatore(db, admin, { nome, codice }).id;
  return { db, adminId, admin, op };
}

test('dopo 5 password sbagliate il messaggio dice per quanto tempo l\'accesso è bloccato e cosa fare, e una password nuova lo sblocca', () => {
  const { db, adminId, op } = ambiente();
  const id = op('Anna Bianchi', 'abianchi');
  A.registraOperatore(db, A.creaInvito(db, adminId, id), PW);
  const lim = new LimitatoreTentativi(100);
  for (let i = 0; i < 5; i++) assert.equal(errore(() => A.login(db, { login: 'abianchi', password: 'Sbagliata-Xyz987' }, lim, `ip${i}`)).codice, 'CREDENZIALI_ERRATE');
  const e = errore(() => A.login(db, { login: 'abianchi', password: PW }, lim, 'ip9'));
  assert.equal(e.codice, 'ACCOUNT_BLOCCATO');
  assert.equal(e.http, 423);
  assert.match(e.message, /bloccato per altri 15 minuti/);
  assert.match(e.message, /nuovo codice/);
  // la coordinatrice manda un nuovo codice: scegliendo la nuova password l'account si sblocca subito
  A.registraOperatore(db, A.creaInvito(db, adminId, id, true), NUOVA);
  assert.equal(A.login(db, { login: 'abianchi', password: NUOVA }, lim, 'ip10').ruolo, 'operatore');
});

test('troppi tentativi di accesso: il messaggio dice tra quanto riprovare', () => {
  const { db } = ambiente();
  const lim = new LimitatoreTentativi(10, 15 * 60 * 1000);
  for (let i = 0; i < 10; i++) errore(() => A.login(db, { login: 'nessuno', password: 'Sbagliata-Xyz987' }, lim, '1.1.1.1'));
  const e = errore(() => A.login(db, { login: 'nessuno', password: 'Sbagliata-Xyz987' }, lim, '1.1.1.1'));
  assert.equal(e.codice, 'TROPPI_TENTATIVI');
  assert.equal(e.http, 429);
  assert.match(e.message, /riprova tra 15 minuti/);
  assert.ok(e.extra.riprova_tra_secondi > 800 && e.extra.riprova_tra_secondi <= 900);
});

async function sito(db, opzioni = {}) {
  const srv = creaApp({ db, secure: false, ...opzioni });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const chiedi = async (u, corpo) => {
    const r = await fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    return { stato: r.status, j: await r.json().catch(() => ({})), retry: r.headers.get('retry-after') };
  };
  return { chiedi, chiudi: () => { srv.closeAllConnections(); srv.close(); } };
}

test('registrazioni: in ufficio tutti escono dallo stesso indirizzo, quindi chi si registra bene non viene mai fermato', async () => {
  const { db, adminId, op } = ambiente();
  const s = await sito(db);
  const stati = [];
  for (let i = 0; i < 14; i++) {
    const id = op(`Operatore ${i + 1}`, `op${i + 1}`);
    stati.push((await s.chiedi('/api/registrazione', { invito: A.creaInvito(db, adminId, id), password: PW })).stato);
  }
  s.chiudi();
  assert.deepEqual(stati, Array(14).fill(200), 'tutte e 14 le registrazioni passano');
});

test('registrazioni: le password troppo deboli non contano come tentativi, i codici sbagliati sì e il messaggio dice quanto aspettare', async () => {
  const { db, adminId, op } = ambiente();
  const id = op('Anna Bianchi', 'abianchi');
  const invito = A.creaInvito(db, adminId, id);
  const s = await sito(db);
  // 15 password deboli di fila: sempre «password debole», mai 429
  for (let i = 0; i < 15; i++) {
    const r = await s.chiedi('/api/registrazione', { invito, password: 'corta' });
    assert.equal(r.stato, 400);
    assert.equal(r.j.errore, 'PASSWORD_DEBOLE');
  }
  // codici sbagliati: dal decimo in poi 429 con il tempo da aspettare
  const stati = [];
  let ultimo;
  for (let i = 0; i < 12; i++) { ultimo = await s.chiedi('/api/registrazione', { invito: `AAAA-BBBB-CCCC-${1000 + i}`, password: PW }); stati.push(ultimo.stato); }
  assert.deepEqual([stati.slice(0, 10).every((x) => x === 400), stati.slice(10).every((x) => x === 429)], [true, true]);
  assert.match(ultimo.j.messaggio, /riprova tra \d+ minuti/);
  assert.ok(Number(ultimo.retry) > 3000 && Number(ultimo.retry) <= 3600, `Retry-After ${ultimo.retry}`);
  s.chiudi();
});

test('troppe richieste in poco tempo: il messaggio dice che l\'ultima operazione non è stata eseguita e tra quanto riprovare', async () => {
  const { db } = ambiente();
  const s = await sito(db, { richiesteAlMinuto: 5 });
  let r;
  for (let i = 0; i < 7; i++) r = await s.chiedi('/api/accesso', { login: 'x', password: 'y' });
  s.chiudi();
  assert.equal(r.stato, 429);
  assert.match(r.j.messaggio, /l'ultima operazione non è stata eseguita/);
  assert.match(r.j.messaggio, /Riprova tra \d+ second/);
});
