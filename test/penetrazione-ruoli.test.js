'use strict';
// Penetration test dei due coordinatori: qui il coordinatore relativo (e un operatore) provano a fare quello che non possono,
// passando dal sito vero (HTTP, cookie, token anti-CSRF, verifica a due passaggi). Se un test fallisce c'è un buco da chiudere.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { apri, verificaRegistro } = require('../src/db');
const { creaApp } = require('../src/server');
const A = require('../src/servizi/accesso');
const { codiceTotp, sha256 } = require('../src/sicurezza');
const { aggiungiGiorni } = require('../src/domain/ciclo');

const PW = 'ViolinoRosso4719';
const PW_REL = 'GlicineBlu-Nord2749';
const LUN = '2099-03-02';
const CLI = path.join(__dirname, '..', 'src', 'cli.js');
// niente dettagli interni nelle risposte
const perdita = /node:|\.js:\d+|SQLITE|sqlite|at (Object|Function|Module)|ERR_|TypeError|RangeError|\\Users\\|\/home\//;

async function avvia() {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW, 'Carla Neri');
  const srv = creaApp({ db, secure: false, richiesteAlMinuto: 1e9 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const client = () => {
    let cookie = '', csrf = '';
    const f = async (metodo, url, corpo, extra = {}) => {
      const intest = { Cookie: cookie, 'X-CSRF': csrf, ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extra };
      for (const k of Object.keys(intest)) if (intest[k] === null) delete intest[k];
      const r = await fetch(base + url, { method: metodo, headers: intest, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const t = await r.text();
      let j; try { j = JSON.parse(t); } catch { j = t; }
      return { stato: r.status, j, testo: t, headers: r.headers };
    };
    f.setCsrf = (c) => { csrf = c; };
    return f;
  };
  // entra un coordinatore (con la verifica a due passaggi, se mfa = true)
  const entra = async (login, password, { mfa = true } = {}) => {
    const c = client();
    const r = await c('POST', '/api/accesso', { login, password });
    assert.equal(r.stato, 200, `accesso ${login}`);
    c.setCsrf(r.j.csrf);
    if (!mfa) return c;
    const segreto = r.j.mfa === 'richiesta' ? db.prepare('SELECT totp_segreto FROM utenti WHERE login = ?').get(login).totp_segreto : (await c('POST', '/api/mfa/inizia', {})).j.segreto;
    assert.equal((await c('POST', '/api/mfa/conferma', { codice: codiceTotp(segreto) })).stato, 200, `verifica ${login}`);
    return c;
  };
  const ass = await entra('coordinatrice', PW);
  // quattro operatori; il relativo «Rita Bassi» nei turni
  const ops = [];
  for (let i = 1; i <= 4; i++) ops.push((await ass('POST', '/api/operatori', { nome: `Op ${i}`, codice: `op${i}`, posizione: i })).j.id);
  const inv = await ass('POST', '/api/coordinatori/inviti', { nome: 'Rita Bassi', login: 'rbassi', calendario: 'nuovo' });
  assert.equal(inv.stato, 200);
  const reg = await client()('POST', '/api/registrazione', { invito: inv.j.codice, password: PW_REL });
  assert.deepEqual([reg.stato, reg.j.login, reg.j.coordinatore], [200, 'rbassi', true]);
  const rel = await entra('rbassi', PW_REL);
  const relId = db.prepare("SELECT id FROM utenti WHERE login = 'rbassi'").get().id;
  const mio = db.prepare('SELECT operatore_id FROM utenti WHERE id = ?').get(relId).operatore_id;
  const operatore = async (i) => {
    const codice = (await ass('POST', '/api/inviti', { operatore_id: ops[i] })).j.codice;
    assert.equal((await client()('POST', '/api/registrazione', { invito: codice, password: PW })).stato, 200);
    const c = client();
    const l = await c('POST', '/api/accesso', { login: `op${i + 1}`, password: PW });
    c.setCsrf(l.j.csrf);
    return c;
  };
  return { db, srv, base, client, entra, ass, rel, relId, mio, ops, operatore, chiudi: () => { srv.closeAllConnections(); srv.close(); } };
}

test('PEN ruoli: il relativo prova ad approvarsi l\'assenza in tutti i modi e non ci riesce', async () => {
  const amb = await avvia();
  const { db, rel, ass, mio, relId } = amb;
  // la richiesta per sé: con campi inventati per farla nascere già approvata
  const r = await rel('POST', '/api/assenze', { data: LUN, tipo: 'GIORNO', motivo: 'Ferie', stato: 'approvata', origine: 'admin', deciso_da: relId, ruolo: 'admin', livello: 'assoluto' });
  assert.equal(r.stato, 200);
  assert.equal(r.j.esito, 'in_attesa');
  // decidere la propria: da sola, con il gruppo, rifiutandola, con un corpo pieno di campi in più
  for (const corpo of [{ approva: true }, { approva: true, gruppo: true }, { approva: false }, { approva: true, motivazione: 'lo autorizzo io', operatore_id: amb.ops[0], livello: 'assoluto' }]) {
    const x = await rel('POST', `/api/richieste/${r.j.id}`, corpo);
    assert.deepEqual([x.stato, x.j.errore], [403, 'SOLO_COORDINATORE_ASSOLUTO'], JSON.stringify(corpo));
  }
  // inserirsi un'assenza già approvata, anche oltre il massimale
  for (const corpo of [{ operatore_id: mio, data: aggiungiGiorni(LUN, 1), tipo: 'GIORNO' }, { operatore_id: mio, data: aggiungiGiorni(LUN, 1), tipo: 'M', autorizza_oltre_massimale: true, motivazione: 'serve davvero' }]) {
    const x = await rel('POST', '/api/assenze', corpo);
    assert.deepEqual([x.stato, x.j.errore], [403, 'SOLO_COORDINATORE_ASSOLUTO']);
  }
  // la richiesta di un altro con il gruppo della sua (manomesso nel database): si decide solo quella dell'altro
  const o1 = await amb.operatore(0);
  const altra = await o1('POST', '/api/assenze', { data: LUN, tipo: 'M', motivo: 'Permesso', gruppo: r.j.id });
  db.prepare('UPDATE assenze SET gruppo = ? WHERE id = ?').run(r.j.id, altra.j.id);
  assert.equal((await rel('POST', `/api/richieste/${altra.j.id}`, { approva: true, gruppo: true })).stato, 200);
  // id strani nell'indirizzo
  for (const id of [`${r.j.id}.0`, `${r.j.id}%20`, `0${r.j.id}`, '-1', '99999999999999999999']) {
    const x = await rel('POST', `/api/richieste/${id}`, { approva: true });
    assert.ok(x.stato === 404 || x.stato === 403, `${id} -> ${x.stato}`);
  }
  // un file di configurazione fatto apposta
  const file = (await rel('GET', '/api/configurazione')).j;
  file.contenuto.assenze.push({ id: 99999, operatore_id: mio, data: aggiungiGiorni(LUN, 2), tipo: 'GIORNO', stato: 'approvata', oltre_massimale: 0, motivazione: null, origine: 'admin', creato_il: 1, deciso: 1, deciso_il: 1, motivo: 'Ferie', gruppo: null });
  file.controllo = sha256(JSON.stringify(file.contenuto));
  assert.equal((await rel('POST', '/api/configurazione/anteprima', { file })).j.serve_assoluto, true);
  const rip = await rel('POST', '/api/configurazione/ripristina', { file, conferma: 'RIPRISTINA' });
  assert.deepEqual([rip.stato, rip.j.errore], [403, 'SOLO_COORDINATORE_ASSOLUTO']);
  // uscire e rientrare dai turni non approva niente
  assert.equal((await rel('POST', '/api/io/calendario', { partecipa: false })).stato, 200);
  assert.equal((await rel('POST', '/api/io/calendario', { partecipa: true })).stato, 200);
  // alla fine: nessuna sua assenza approvata
  assert.equal(db.prepare("SELECT COUNT(*) n FROM assenze WHERE operatore_id = ? AND stato = 'approvata'").get(mio).n, 0);
  // l'assoluto invece la può decidere
  const nuova = await rel('POST', '/api/assenze', { data: aggiungiGiorni(LUN, 3), tipo: 'P', motivo: 'Ferie' });
  assert.equal((await ass('POST', `/api/richieste/${nuova.j.id}`, { approva: true })).stato, 200);
  assert.deepEqual(verificaRegistro(db), { ok: true });
  amb.chiudi();
});

test('PEN ruoli: il relativo non tocca l\'account dell\'assoluto e non gestisce i coordinatori', async () => {
  const amb = await avvia();
  const { db, rel, relId, mio } = amb;
  const assoluto = () => ({ ...db.prepare("SELECT pw_hash, totp_segreto, totp_attivo, attivo, nome, livello, operatore_id FROM utenti WHERE login = 'coordinatrice'").get() });
  const prima = assoluto();
  const sessioniAssoluto = () => db.prepare("SELECT COUNT(*) n FROM sessioni s JOIN utenti u ON u.id = s.utente_id WHERE u.login = 'coordinatrice'").get().n;
  const nSess = sessioniAssoluto();
  const idAss = db.prepare("SELECT id FROM utenti WHERE login = 'coordinatrice'").get().id;
  for (const [m, u, corpo] of [
    ['GET', '/api/coordinatori'], ['POST', '/api/coordinatori/inviti', { nome: 'Complice Mio' }], ['DELETE', '/api/coordinatori/inviti/1'],
    ['POST', `/api/coordinatori/${idAss}/attivo`, { attivo: false }], ['POST', `/api/coordinatori/${idAss}/accesso`, {}],
    ['POST', `/api/coordinatori/${idAss}/calendario`, { partecipa: true }], ['PUT', `/api/coordinatori/${idAss}`, { nome: 'Hackerata' }],
    ['POST', `/api/coordinatori/${relId}/attivo`, { attivo: true }], ['POST', `/api/coordinatori/${relId}/accesso`, {}],
  ]) {
    const r = await rel(m, u, corpo);
    assert.deepEqual([r.stato, r.j.errore], [403, 'SOLO_COORDINATORE_ASSOLUTO'], `${m} ${u}`);
  }
  // nemmeno passando dalla pagina operatori: la sua riga non riceve inviti da operatore
  const inv = await rel('POST', '/api/inviti', { operatore_id: mio, reimposta: true });
  assert.deepEqual([inv.stato, inv.j.errore], [409, 'COORDINATORE_COLLEGATO']);
  assert.deepEqual(assoluto(), prima, 'l\'account dell\'assoluto è com\'era');
  assert.equal(sessioniAssoluto(), nSess, 'e le sue sessioni pure');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM inviti_coordinatori WHERE usato_il IS NULL').get().n, 0);
  // il suo nome e i suoi turni sì
  assert.equal((await rel('PUT', `/api/coordinatori/${relId}`, { nome: 'Rita B.' })).stato, 200);
  assert.equal((await rel('POST', `/api/coordinatori/${relId}/calendario`, { partecipa: false })).stato, 200);
  amb.chiudi();
});

test('PEN ruoli: un operatore non legge avvisi, richieste o coordinatori di altri', async () => {
  const amb = await avvia();
  const { db, ass, rel } = amb;
  const o1 = await amb.operatore(0);
  const o2 = await amb.operatore(1);
  const r = await o1('POST', '/api/assenze', { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  assert.equal((await rel('POST', `/api/richieste/${r.j.id}`, { approva: true })).stato, 200);
  for (const u of ['/api/richieste', '/api/richieste?decise=1', '/api/coordinatori', '/api/avvisi']) assert.equal((await o2('GET', u)).stato, 403, u);
  // l'avviso di o1 non si vede né si chiude da o2
  const n1 = (await o1('GET', '/api/notifiche')).j;
  assert.deepEqual(n1.map((x) => [x.tipo, x.dettaglio.deciso_da_nome, x.dettaglio.deciso_da_livello]), [['richiesta_approvata', 'Rita Bassi', 'relativo']]);
  assert.deepEqual((await o2('GET', '/api/notifiche')).j, []);
  assert.equal((await o2('POST', '/api/notifiche/lette', { ids: n1.map((x) => x.id) })).j.letti, 0);
  assert.equal(db.prepare('SELECT letto_il FROM notifiche WHERE id = ?').get(n1[0].id).letto_il, null);
  // mie=1 o parametri inventati non allargano la vista dell'operatore
  for (const u of [`/api/assenze?da=${LUN}&a=${LUN}`, `/api/assenze?da=${LUN}&a=${LUN}&mie=1`, `/api/assenze?da=${LUN}&a=${LUN}&mie=0&operatore_id=${amb.ops[0]}`]) {
    assert.deepEqual((await o2('GET', u)).j, [], u);
  }
  // o1 lo chiude: è suo
  assert.equal((await o1('POST', '/api/notifiche/lette', { ids: n1.map((x) => x.id) })).j.letti, 1);
  // l'assoluto non ha avvisi da operatore
  assert.equal((await ass('GET', '/api/notifiche')).stato, 403);
  amb.chiudi();
});

test('PEN ruoli: verifica a due passaggi e token anti-CSRF valgono anche per il relativo, anche nelle cose da operatore', async () => {
  const amb = await avvia();
  const senza = await amb.entra('rbassi', PW_REL, { mfa: false });
  for (const [m, u, corpo] of [['GET', `/api/miei-incarichi?da=${LUN}`], ['GET', '/api/notifiche'], ['POST', '/api/assenze', { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' }],
    ['POST', '/api/notifiche/lette', { ids: [1] }], ['POST', '/api/io/calendario', { partecipa: false }], ['GET', '/api/richieste'], ['GET', `/api/assenze?da=${LUN}&a=${LUN}&mie=1`]]) {
    const r = await senza(m, u, corpo);
    assert.deepEqual([r.stato, r.j.errore], [403, 'MFA_RICHIESTA'], `${m} ${u}`);
  }
  // con la verifica ma senza token, con un token sbagliato o da un altro sito
  for (const extra of [{ 'X-CSRF': null }, { 'X-CSRF': 'x'.repeat(22) }, { Origin: 'https://evil.example' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    for (const [u, corpo] of [['/api/assenze', { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' }], ['/api/io/calendario', { partecipa: false }], ['/api/notifiche/lette', { ids: [1] }]]) {
      const r = await amb.rel('POST', u, corpo, extra);
      assert.equal(r.stato, 403, `${u} ${JSON.stringify(extra)}`);
    }
  }
  assert.equal(amb.db.prepare('SELECT COUNT(*) n FROM assenze').get().n, 0);
  assert.equal(amb.db.prepare('SELECT attivo FROM operatori WHERE id = ?').get(amb.mio).attivo, 1);
  amb.chiudi();
});

test('PEN ruoli: il coordinatore disattivato perde subito le sessioni e non entra più', async () => {
  const amb = await avvia();
  const { ass, rel, relId, client } = amb;
  const seconda = await amb.entra('rbassi', PW_REL);
  assert.equal((await rel('GET', '/api/operatori')).stato, 200);
  assert.equal((await ass('POST', `/api/coordinatori/${relId}/attivo`, { attivo: false })).stato, 200);
  for (const c of [rel, seconda]) {
    assert.equal((await c('GET', '/api/operatori')).stato, 401);
    assert.equal((await c('GET', '/api/io')).stato, 401);
  }
  const c = client();
  const r = await c('POST', '/api/accesso', { login: 'rbassi', password: PW_REL });
  const nessuno = await client()('POST', '/api/accesso', { login: 'nessuno-qui', password: PW_REL });
  assert.deepEqual([r.stato, r.j], [nessuno.stato, nessuno.j], 'stessa risposta di un nome che non esiste');
  amb.chiudi();
});

test('PEN ruoli: inviti del relativo riusati, scaduti o indovinati non funzionano', async () => {
  const amb = await avvia();
  const { db, ass, relId, client } = amb;
  // ridare l'accesso: il codice vale una volta
  const acc = (await ass('POST', `/api/coordinatori/${relId}/accesso`, {})).j;
  assert.equal((await client()('POST', '/api/registrazione', { invito: acc.codice, password: 'TramontoVerde-Lago58' })).stato, 200);
  assert.equal((await client()('POST', '/api/registrazione', { invito: acc.codice, password: 'TramontoVerde-Lago59' })).j.errore, 'INVITO_NON_VALIDO');
  // invito per un nuovo relativo, scaduto
  assert.equal((await ass('POST', `/api/coordinatori/${relId}/attivo`, { attivo: false })).stato, 200);
  const inv = (await ass('POST', '/api/coordinatori/inviti', { nome: 'Gino Verdi' })).j;
  db.prepare('UPDATE inviti_coordinatori SET scade_il = ? WHERE usato_il IS NULL').run(Date.now() - 1000);
  assert.equal((await client()('POST', '/api/registrazione', { invito: inv.codice, password: PW_REL })).j.errore, 'INVITO_NON_VALIDO');
  // il codice non è nel database, solo il suo hash
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM inviti_coordinatori').all()).includes(inv.codice.replace(/-/g, '')));
  // codici a caso: dopo 10 per indirizzo si viene fermati
  const c = client();
  const stati = [];
  for (let i = 0; i < 12; i++) stati.push((await c('POST', '/api/registrazione', { invito: `ZZZZ-YYYY-XXXX-${2000 + i}`, password: PW_REL })).stato);
  assert.ok(stati.slice(10).every((s) => s === 429), `limite: ${stati}`);
  amb.chiudi();
});

test('PEN ruoli: niente secondo assoluto né secondo relativo, nemmeno inventando i campi', async () => {
  const amb = await avvia();
  const { db, ass, relId, client } = amb;
  const r = await ass('POST', '/api/coordinatori/inviti', { nome: 'Secondo Relativo', livello: 'assoluto' });
  assert.deepEqual([r.stato, r.j.errore, r.j.attivi], [409, 'LIMITE_COORDINATORI', ['Rita Bassi']]);
  // con il relativo disattivato si può invitare, ma il livello resta «relativo» qualunque cosa si scriva
  await ass('POST', `/api/coordinatori/${relId}/attivo`, { attivo: false });
  const inv = (await ass('POST', '/api/coordinatori/inviti', { nome: 'Gino Verdi', livello: 'assoluto', ruolo: 'admin' })).j;
  assert.equal((await client()('POST', '/api/registrazione', { invito: inv.codice, password: PW_REL, livello: 'assoluto', ruolo: 'admin', login: 'capo' })).stato, 200);
  assert.deepEqual(db.prepare("SELECT login, livello FROM utenti WHERE ruolo = 'admin' ORDER BY id").all().map((x) => [x.login, x.livello]), [['coordinatrice', 'assoluto'], ['rbassi', 'relativo'], ['gverdi', 'relativo']]);
  // riattivare il primo relativo adesso non si può: ce n'è già uno attivo
  assert.equal((await ass('POST', `/api/coordinatori/${relId}/attivo`, { attivo: true })).j.errore, 'LIMITE_COORDINATORI');
  amb.chiudi();
});

test('PEN ruoli: due coordinatori decidono insieme la stessa richiesta: una sola decisione, un solo avviso', async () => {
  const amb = await avvia();
  const { db, ass, rel } = amb;
  const o1 = await amb.operatore(0);
  const r = await o1('POST', '/api/assenze', { data: LUN, tipo: 'GIORNO', motivo: 'Ferie' });
  const tutte = await Promise.all([...Array.from({ length: 5 }, () => rel('POST', `/api/richieste/${r.j.id}`, { approva: true })), ...Array.from({ length: 5 }, () => ass('POST', `/api/richieste/${r.j.id}`, { approva: false, motivazione: 'no' }))]);
  assert.equal(tutte.filter((x) => x.stato === 200).length, 1, 'una sola decisione');
  const perse = tutte.filter((x) => x.stato !== 200);
  assert.ok(perse.every((x) => x.stato === 409 && x.j.errore === 'GIA_DECISA' && x.j.deciso_da_nome && x.j.deciso_da_livello && x.j.deciso_il), JSON.stringify(perse[0].j));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notifiche').get().n, 1, 'un solo avviso');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM registro WHERE azione IN ('assenza_approvata','assenza_rifiutata')").get().n, 1);
  // la stessa assenza annullata dieci volte insieme dai due coordinatori: un solo annullo, un solo avviso
  const ins = await ass('POST', '/api/assenze', { operatore_id: amb.ops[0], data: aggiungiGiorni(LUN, 1), tipo: 'GIORNO' });
  const ann = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? ass : rel)('DELETE', `/api/assenze/${ins.j.id}`)));
  assert.equal(ann.filter((x) => x.stato === 200).length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifiche WHERE tipo = 'assenza_annullata'").get().n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM registro WHERE azione = 'assenza_annullata_admin'").get().n, 1);
  amb.chiudi();
});

test('PEN ruoli: nomi lunghi o con caratteri strani restano testo e non rompono niente', async () => {
  const amb = await avvia();
  const { ass, relId } = amb;
  await ass('POST', `/api/coordinatori/${relId}/attivo`, { attivo: false });
  for (const nome of ['<script>alert(1)</script>', '"); DROP TABLE utenti;--', 'é'.repeat(80), 'Anna\u0000Rossi', '‮gnirts', '😀😀😀']) {
    const r = await ass('POST', '/api/coordinatori/inviti', { nome });
    assert.ok(r.stato < 500, `${nome} -> ${r.stato}`);
    assert.doesNotMatch(r.testo, perdita);
    assert.match(r.headers.get('content-type'), /^application\/json/);
  }
  for (const nome of ['é'.repeat(81), '', ' ', 'x', 12, null, ['Anna'], { toString: 'x' }]) {
    const r = await ass('POST', '/api/coordinatori/inviti', { nome });
    assert.equal(r.stato, 400, `${JSON.stringify(nome)} -> ${r.stato}`);
  }
  const lista = (await ass('GET', '/api/coordinatori')).j;
  assert.ok(lista.inviti.length <= 1, 'un invito alla volta');
  assert.equal((await ass('PUT', `/api/coordinatori/${relId}`, { nome: '<b>Rita</b> & "co"' })).stato, 200);
  assert.equal((await ass('GET', '/api/coordinatori')).j.coordinatori.find((c) => c.id === relId).nome, '<b>Rita</b> & "co"');
  amb.chiudi();
});

test('PEN ruoli: /api/io dice a ognuno chi è e cosa può fare', async () => {
  const amb = await avvia();
  const o1 = await amb.operatore(0);
  const io = async (c) => { const j = (await c('GET', '/api/io')).j; return [j.ruolo, j.livello, j.nome, j.in_calendario, j.puo_gestire_coordinatori, j.operatore_id]; };
  assert.deepEqual(await io(amb.ass), ['admin', 'assoluto', 'Carla Neri', false, true, null]);
  assert.deepEqual(await io(amb.rel), ['admin', 'relativo', 'Rita Bassi', true, false, amb.mio]);
  assert.deepEqual(await io(o1), ['operatore', null, 'Op 1', true, false, amb.ops[0]]);
  await amb.rel('POST', '/api/io/calendario', { partecipa: false });
  assert.deepEqual(await io(amb.rel), ['admin', 'relativo', 'Rita Bassi', false, false, amb.mio]);
  // e il relativo fuori dai turni non fa più cose da operatore
  assert.equal((await amb.rel('GET', `/api/miei-incarichi?da=${LUN}`)).j.errore, 'FUORI_DAL_CALENDARIO');
  amb.chiudi();
});

test('PEN ruoli: da terminale niente secondo assoluto; la password si reimposta per tutti e due i coordinatori', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turni-ruoli-cli-'));
  const cli = (comando, env = {}) => spawnSync(process.execPath, ['--no-warnings', CLI, comando], { env: { PATH: process.env.PATH, DB_PATH: path.join(dir, 'p.sqlite'), ...env }, encoding: 'utf8', timeout: 20000 });
  try {
    assert.equal(cli('crea-admin', { ADMIN_LOGIN: 'capo', ADMIN_PASSWORD: PW, ADMIN_NOME: 'Carla Neri' }).status, 0);
    const due = cli('crea-admin', { ADMIN_LOGIN: 'altro', ADMIN_PASSWORD: PW });
    assert.equal(due.status, 1);
    assert.match(due.stderr, /già il coordinatore assoluto.*Coordinatori → Invita/s);
    let db = apri(path.join(dir, 'p.sqlite'));
    assert.deepEqual({ ...db.prepare("SELECT livello, nome FROM utenti WHERE login = 'capo'").get() }, { livello: 'assoluto', nome: 'Carla Neri' });
    // un relativo registrato con un invito, con la verifica già configurata
    const sess = { ruolo: 'admin', mfa_ok: 1, utente_id: 1 };
    const inv = require('../src/servizi/coordinatori').invitaCoordinatore(db, sess, { nome: 'Rita Bassi', login: 'rbassi' });
    A.registraOperatore(db, inv.codice, PW_REL);
    db.prepare("UPDATE utenti SET totp_segreto = 'ABCDEF', totp_attivo = 1 WHERE login = 'rbassi'").run();
    db.close();
    assert.equal(cli('reimposta-password', { ADMIN_LOGIN: 'rbassi', ADMIN_PASSWORD: 'TramontoVerde-Lago58' }).status, 0);
    db = apri(path.join(dir, 'p.sqlite'));
    assert.equal(db.prepare("SELECT totp_attivo FROM utenti WHERE login = 'rbassi'").get().totp_attivo, 1, 'senza AZZERA_VERIFICA la verifica resta');
    db.close();
    // telefono perso: si rifà anche la verifica (per l'assoluto non c'è nessuno nell'app che lo possa fare)
    assert.equal(cli('reimposta-password', { ADMIN_LOGIN: 'capo', ADMIN_PASSWORD: 'ArancioneVelo2938', AZZERA_VERIFICA: '1' }).status, 0);
    db = apri(path.join(dir, 'p.sqlite'));
    assert.deepEqual({ ...db.prepare("SELECT totp_segreto, totp_attivo FROM utenti WHERE login = 'capo'").get() }, { totp_segreto: null, totp_attivo: 0 });
    assert.deepEqual(verificaRegistro(db), { ok: true });
    db.close();
    // un operatore non è un coordinatore
    assert.equal(cli('reimposta-password', { ADMIN_LOGIN: 'nessuno', ADMIN_PASSWORD: 'ArancioneVelo2938' }).status, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
