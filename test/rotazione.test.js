'use strict';
// la rotazione proposta si deve poter sempre applicare: niente "Errore interno", niente persone in due incarichi insieme
const test = require('node:test');
const assert = require('node:assert/strict');
const { apri, verificaRegistro } = require('../src/db');
const { creaApp } = require('../src/server');
const A = require('../src/servizi/accesso');
const P = require('../src/servizi/programma');
const { codiceTotp } = require('../src/sicurezza');

const PW = 'ViolinoRosso4719';
const errore = (fn) => { try { fn(); } catch (e) { return e; } return null; };

function casuale(seme) {
  let a = seme >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function ambiente(seme, nOp) {
  const rnd = casuale(seme);
  const db = apri(':memory:');
  const adminId = A.creaAdmin(db, 'coordinatrice', PW);
  const admin = { ruolo: 'admin', mfa_ok: 1, utente_id: adminId };
  const ops = Array.from({ length: nOp }, (_, i) => P.creaOperatore(db, admin, { nome: `Op ${i + 1}`, codice: `op${i + 1}`, posizione: i + 1 }).id);
  // griglia di partenza valida (il database non permette due incarichi alla stessa persona nello stesso momento)
  for (let s = 1; s <= 3; s++) for (let g = 0; g < 5; g++) for (const f of ['M', 'P']) {
    const liberi = [...ops].sort(() => rnd() - 0.5);
    for (let i = Math.floor(rnd() * 4); i > 0 && liberi.length; i--) {
      const tipo = ['RECEPTION', 'VERDE ROSSO', 'VERDE', 'VERDE', 'SPORTELLO'][Math.floor(rnd() * 5)];
      P.impostaCella(db, admin, { settimana_tipo: s, giorno: g, fascia: f, operatore_id: liberi.pop(), tipo, etichetta: tipo === 'SPORTELLO' ? 'Comune A' : tipo, ore: tipo.startsWith('VERDE') ? Math.ceil(rnd() * 4) / 2 : 0, forza_tetto: true });
    }
  }
  return { db, admin, ops, rnd };
}

const celle = (db) => db.prepare('SELECT id, settimana_tipo s, giorno g, fascia f, operatore_id o, tipo t, ore FROM assegnazioni ORDER BY id').all().map((x) => ({ ...x }));

test('rotazione: la proposta si applica sempre, senza errori, e non mette nessuno in due incarichi insieme', () => {
  let conScoperti = 0, conInvariati = 0;
  for (let seme = 1; seme <= 40; seme++) {
    const { db, admin } = ambiente(seme, 4 + (seme % 5));
    const prima = celle(db);
    const prop = P.proponiRotazione(db, admin, 0);
    // le righe che non cambiano niente non sono cambi
    for (const c of prop.cambi) assert.notEqual(c.da_id, c.operatore_id, `seme ${seme}: «${c.da} -> ${c.a}» non cambia niente`);
    assert.equal(prop.cambi.length + prop.invariati > 0 || prop.scoperti.length > 0 || !prima.length, true);
    // gli incarichi rimasti dicono quale sono, chi li ha e perché
    for (const x of prop.scoperti) {
      assert.ok(x.motivo && x.persona && x.tipo && x.fascia, `seme ${seme}: incarico rimasto senza dettagli ${JSON.stringify(x)}`);
      assert.equal(prima.find((c) => c.id === x.slot_id).o, x.operatore_id);
    }
    if (prop.scoperti.length) conScoperti++;
    if (prop.invariati) conInvariati++;
    const r = P.decidiRotazione(db, admin, prop.proposta_id, { azione: 'accetta' });
    assert.equal(r.stato, 'accettata', `seme ${seme}`);
    const dopo = celle(db);
    assert.equal(dopo.length, prima.length, 'nessun incarico perso o aggiunto');
    // ogni incarico è andato a chi diceva la proposta; gli altri sono rimasti dove erano
    const nuovo = new Map(prop.cambi.map((c) => [c.slot_id, c.operatore_id]));
    const perTipo = (lista) => lista.map((c) => `${c.s}|${c.g}|${c.f}|${c.t}|${c.ore}`).sort().join(',');
    assert.equal(perTipo(dopo), perTipo(prima), 'giorno, fascia, tipo e ore restano quelli della settimana tipo');
    for (const c of prima) {
      const atteso = nuovo.get(c.id) ?? c.o;
      assert.ok(dopo.some((d) => d.s === c.s && d.g === c.g && d.f === c.f && d.t === c.t && d.o === atteso), `seme ${seme}: incarico ${c.id} non è andato a ${atteso}`);
    }
    // nessuno in due incarichi insieme
    const visti = new Set();
    for (const d of dopo) { const k = `${d.o}|${d.s}|${d.g}|${d.f}`; assert.ok(!visti.has(k), `seme ${seme}: doppio incarico ${k}`); visti.add(k); }
    assert.deepEqual(verificaRegistro(db), { ok: true });
  }
  assert.ok(conScoperti > 3 && conInvariati > 3, `prove troppo facili: ${conScoperti} con incarichi rimasti, ${conInvariati} con righe invariate`);
});

test('rotazione: se la griglia cambia dopo il calcolo, applicare la proposta dà un messaggio chiaro e non cambia niente', () => {
  const { db, admin, ops } = ambiente(7, 6);
  const prop = P.proponiRotazione(db, admin, 0);
  assert.ok(prop.cambi.length > 0, 'serve almeno un cambio per provare');
  // qualcuno modifica la griglia: la persona di uno dei cambi non è più quella prevista
  const c = prop.cambi[0];
  const altro = ops.find((o) => o !== c.da_id && o !== c.operatore_id);
  db.prepare('UPDATE assegnazioni SET operatore_id = ? WHERE id = ?').run(altro, c.slot_id);
  const prima = celle(db);
  const e = errore(() => P.decidiRotazione(db, admin, prop.proposta_id, { azione: 'accetta' }));
  assert.equal(e.codice, 'PROPOSTA_OBSOLETA');
  assert.equal(e.http, 409);
  assert.match(e.message, /Proponi la nuova rotazione/);
  assert.deepEqual(celle(db), prima, 'la griglia non è stata toccata');
  // la proposta resta aperta e si può rifiutare; una nuova si calcola senza problemi
  assert.equal(P.decidiRotazione(db, admin, prop.proposta_id, { azione: 'rifiuta' }).stato, 'rifiutata');
  const nuova = P.proponiRotazione(db, admin, 0);
  assert.equal(P.decidiRotazione(db, admin, nuova.proposta_id, { azione: 'accetta' }).stato, 'accettata');
});

test('rotazione: una proposta rovinata che metterebbe due incarichi alla stessa persona viene rifiutata prima di toccare la griglia', () => {
  const { db, admin } = ambiente(11, 6);
  const prop = P.proponiRotazione(db, admin, 0);
  const x = prop.cambi.find((c) => prop.cambi.some((d) => d !== c && d.settimana === c.settimana && d.giorno === c.giorno && d.fascia === c.fascia));
  assert.ok(x, 'serve una fascia con due cambi per provare');
  // costruisco a mano una proposta sbagliata: i due cambi nella stessa fascia vanno alla stessa persona
  const altro = prop.cambi.find((d) => d !== x && d.settimana === x.settimana && d.giorno === x.giorno && d.fascia === x.fascia);
  const det = JSON.parse(db.prepare('SELECT dettaglio FROM proposte WHERE id = ?').get(prop.proposta_id).dettaglio);
  det.cambi.find((c) => c.slot_id === altro.slot_id).operatore_id = x.operatore_id;
  db.prepare('UPDATE proposte SET dettaglio = ? WHERE id = ?').run(JSON.stringify(det), prop.proposta_id);
  const prima = celle(db);
  const e = errore(() => P.decidiRotazione(db, admin, prop.proposta_id, { azione: 'accetta' }));
  assert.equal(e?.codice, 'PROPOSTA_OBSOLETA');
  assert.deepEqual(celle(db), prima);
});

test('un conflitto con un vincolo del database dà un messaggio che si capisce, non «Errore interno»', async () => {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  // faccio finta che il database rifiuti il prossimo inserimento in una tabella per un vincolo di unicità che il servizio non aveva previsto
  db.exec("CREATE TRIGGER finto_conflitto BEFORE INSERT ON chiusure BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: chiusure.data'); END;");
  const srv = creaApp({ db, secure: false, richiesteAlMinuto: 1e9 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  let cookie = '', csrf = '';
  const f = async (m, u, corpo) => {
    const r = await fetch(base + u, { method: m, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF': csrf }, body: corpo ? JSON.stringify(corpo) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { stato: r.status, j: await r.json().catch(() => ({})) };
  };
  const l = await f('POST', '/api/accesso', { login: 'coordinatrice', password: PW });
  csrf = l.j.csrf;
  const m = await f('POST', '/api/mfa/inizia', {});
  await f('POST', '/api/mfa/conferma', { codice: codiceTotp(m.j.segreto) });
  const r = await f('POST', '/api/chiusure', { data: '2027-03-16', motivo: 'Formazione del personale' });
  srv.closeAllConnections(); srv.close();
  assert.equal(r.stato, 409);
  assert.equal(r.j.errore, 'CONFLITTO_DATI');
  assert.match(r.j.messaggio, /Ricarica la pagina e riprova/);
  assert.doesNotMatch(JSON.stringify(r.j), /chiusure\.data|SQLITE/, 'nessun dettaglio interno');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM chiusure').get().n, 0, 'e la chiusura non è stata salvata a metà');
});
