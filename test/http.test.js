'use strict';
// i giorni di prova saltano sabato, domenica e le feste (l'8 dicembre l'ufficio è chiuso)
const { nomeFestivo } = require('../src/domain/festivi');
const test = require('node:test');
const assert = require('node:assert/strict');
const { apri } = require('../src/db');
const { creaApp } = require('../src/server');
const A = require('../src/servizi/accesso');
const P = require('../src/servizi/programma');
const X = require('../src/servizi/excel');
const { codiceTotp, LimitatoreTentativi } = require('../src/sicurezza');

const PW = 'ViolinoRosso4719';

async function avvia() {
  const db = apri(':memory:');
  A.creaAdmin(db, 'coordinatrice', PW);
  const srv = creaApp({ db, secure: false });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const client = () => {
    let cookie = '', csrf = '';
    const f = async (metodo, url, corpo, extra = {}) => {
      const r = await fetch(base + url, {
        method: metodo,
        headers: { ...(corpo !== undefined && !Buffer.isBuffer(corpo) ? { 'Content-Type': 'application/json' } : {}), ...(Buffer.isBuffer(corpo) ? { 'Content-Type': 'application/octet-stream' } : {}), Cookie: cookie, 'X-CSRF': csrf, ...extra },
        body: corpo === undefined ? undefined : Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo),
      });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const t = await r.text();
      let j; try { j = JSON.parse(t); } catch { j = t; }
      return { stato: r.status, j, headers: r.headers };
    };
    f.setCsrf = (c) => { csrf = c; };
    return f;
  };
  return { db, srv, client, chiudi: () => { srv.closeAllConnections(); srv.close(); } };
}

async function accessoAdmin(c, db) {
  let r = await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW });
  assert.equal(r.stato, 200); c.setCsrf(r.j.csrf);
  r = await c('POST', '/api/mfa/inizia', {});
  r = await c('POST', '/api/mfa/conferma', { codice: codiceTotp(r.j.segreto) });
  assert.equal(r.stato, 200);
}

test('header di sicurezza, cookie HttpOnly/SameSite, niente accesso senza sessione', async () => {
  const { client, chiudi } = await avvia();
  const c = client();
  let r = await c('GET', '/api/operatori');
  assert.equal(r.stato, 401);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  r = await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW });
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
  chiudi();
});

test('percorsi file: nessuna uscita dalla cartella public', async () => {
  const { srv, chiudi } = await avvia();
  const base = `http://127.0.0.1:${srv.address().port}`;
  for (const p of ['/..%2f..%2fpackage.json', '/../package.json', '/%2e%2e/src/db.js']) {
    const r = await fetch(base + p);
    assert.notEqual(r.status, 200, p);
  }
  assert.equal((await fetch(base + '/')).status, 200);
  chiudi();
});

test('CSRF: scrittura senza token rifiutata; admin senza MFA non può leggere dati', async () => {
  const { client, chiudi } = await avvia();
  const c = client();
  let r = await c('POST', '/api/accesso', { login: 'coordinatrice', password: PW });
  c.setCsrf(r.j.csrf);
  r = await c('GET', '/api/operatori');
  assert.equal(r.stato, 403); assert.equal(r.j.errore, 'MFA_RICHIESTA');
  c.setCsrf('sbagliato');
  r = await c('POST', '/api/mfa/inizia', {});
  assert.equal(r.stato, 403); assert.equal(r.j.errore, 'CSRF');
  chiudi();
});

test('flusso completo via HTTP: invito, assenza, massimale, autorizzazione solo admin', async () => {
  const { db, client, chiudi } = await avvia();
  const adm = client();
  await accessoAdmin(adm, db);
  assert.equal((await adm('PUT', '/api/impostazioni', { massimale_assenti: 1 })).stato, 200);
  const ids = [];
  for (const n of [1, 2]) ids.push((await adm('POST', '/api/operatori', { nome: `Op ${n}`, codice: `op${n}`, posizione: n })).j.id);
  const registra = async (id, n) => {
    const inv = (await adm('POST', '/api/inviti', { operatore_id: id })).j.codice;
    assert.equal((await client()('POST', '/api/registrazione', { invito: inv, password: PW })).stato, 200);
    const c = client();
    const r = await c('POST', '/api/accesso', { login: `op${n}`, password: PW });
    c.setCsrf(r.j.csrf);
    return c;
  };
  const o1 = await registra(ids[0], 1), o2 = await registra(ids[1], 2);
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(d.getUTCDay()) || nomeFestivo(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() + 1);
  const data = d.toISOString().slice(0, 10);
  // ogni richiesta parte "in attesa" e vuole un motivo
  assert.equal((await o1('POST', '/api/assenze', { data, tipo: 'GIORNO' })).j.errore, 'MOTIVO_OBBLIGATORIO');
  const r1 = await o1('POST', '/api/assenze', { data, tipo: 'GIORNO', motivo: 'Ferie' });
  assert.equal(r1.stato, 200); assert.equal(r1.j.esito, 'in_attesa');
  // l'operatore non può né vedere né decidere le richieste
  assert.equal((await o1('GET', '/api/richieste')).stato, 403);
  assert.equal((await o1('POST', `/api/richieste/${r1.j.id}`, { approva: true })).stato, 403);
  let pend = (await adm('GET', '/api/richieste')).j;
  assert.equal(pend.length, 1); assert.equal(pend[0].motivo, 'Ferie'); assert.equal(pend[0].nome, 'Op 1');
  assert.equal((await adm('POST', `/api/richieste/${pend[0].id}`, { approva: true })).stato, 200);
  // secondo operatore: il massimale (1) è già pieno, per approvare serve una motivazione
  const r2 = await o2('POST', '/api/assenze', { data, tipo: 'M', motivo: 'Permesso' });
  assert.equal(r2.stato, 200); assert.equal(r2.j.oltre_massimale, true);
  pend = (await adm('GET', '/api/richieste')).j;
  assert.deepEqual([pend[0].fasce[0].oltre, pend[0].fasce[0].assenti], [true, ['Op 1']]);
  const senza = await adm('POST', `/api/richieste/${pend[0].id}`, { approva: true });
  assert.equal(senza.stato, 400); assert.equal(senza.j.errore, 'MOTIVAZIONE_OBBLIGATORIA');
  assert.equal((await adm('POST', `/api/richieste/${pend[0].id}`, { approva: true, motivazione: 'esigenza documentata' })).stato, 200);
  const mie = (await o2('GET', `/api/assenze?da=${data}&a=${data}`)).j;
  assert.equal(mie.length, 1); assert.equal(mie[0].stato, 'approvata');
  const settimana = (await o2('GET', `/api/miei-incarichi?da=${data}`)).j;
  assert.equal(settimana.nome, 'Op 2');
  assert.deepEqual(settimana.giorni.find((g) => g.data === data).assenze.map((a) => a.stato), ['approvata']);
  // se l'operatore annulla la coordinatrice trova l'avviso (e lui non lo può leggere)
  assert.equal((await o2('DELETE', `/api/assenze/${mie[0].id}`)).stato, 200);
  assert.equal((await o2('GET', '/api/avvisi')).stato, 403);
  const avvisi = (await adm('GET', '/api/avvisi')).j;
  assert.equal(avvisi.length, 1); assert.equal(avvisi[0].nome, 'Op 2'); assert.equal(avvisi[0].dettaglio.stato_prima, 'approvata');
  assert.equal((await adm('POST', '/api/avvisi/letti', { ids: [avvisi[0].id] })).j.letti, 1);
  assert.equal((await adm('GET', '/api/avvisi')).j.length, 0);
  chiudi();
});

test('corpo troppo grande rifiutato, JSON non valido rifiutato', async () => {
  const { srv, chiudi } = await avvia();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const ok = await fetch(base + '/api/accesso', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{non json' });
  assert.equal(ok.status, 400);
  const grande = await fetch(base + '/api/accesso', { method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify({ login: 'x'.repeat(3 * 1024 * 1024) }) }).catch(() => ({ status: 'chiusa' }));
  assert.ok(grande.status === 413 || grande.status === 'chiusa');
  chiudi();
});

test('export/import Excel: andata e ritorno', async () => {
  const { db, client, chiudi } = await avvia();
  const adm = client();
  await accessoAdmin(adm, db);
  const ids = [];
  for (let n = 1; n <= 3; n++) ids.push((await adm('POST', '/api/operatori', { nome: `Op ${n}`, codice: `op${n}`, posizione: n })).j.id);
  const sess = { ruolo: 'admin', mfa_ok: 1, utente_id: 1 };
  P.impostaCella(db, sess, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ids[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  P.impostaCella(db, sess, { settimana_tipo: 1, giorno: 2, fascia: 'P', operatore_id: ids[1], tipo: 'VERDE ROSSO', etichetta: 'VERDE ROSSO', ore: 3 });
  P.impostaCella(db, sess, { settimana_tipo: 2, giorno: 4, fascia: 'M', operatore_id: ids[2], tipo: 'SPORTELLO', etichetta: 'Codroipo & C.' });
  const xlsx = X.esporta(db);
  db.exec('DELETE FROM assegnazioni');
  const rep = X.importa(db, sess, xlsx);
  assert.deepEqual(rep.settimane, [1, 2, 3].filter((s) => rep.settimane.includes(s)));
  const righe = db.prepare('SELECT settimana_tipo s, giorno g, fascia f, operatore_id o, tipo t, etichetta e, ore FROM assegnazioni ORDER BY s,g,f').all();
  assert.equal(righe.length, 3);
  assert.deepEqual(righe.map((r) => r.t), ['RECEPTION', 'VERDE ROSSO', 'SPORTELLO']);
  assert.equal(righe[1].ore, 3);
  assert.equal(righe[2].e, 'Codroipo & C.');
  // avevo svuotato la tabella, quindi sono tutte "aggiunte"; se reimporto lo stesso file non ci sono differenze
  assert.equal(rep.differenze.length, 3);
  assert.ok(rep.differenze.every((d) => d.tipo === 'aggiunta'));
  assert.equal(X.importa(db, sess, xlsx).differenze.length, 0);
  db.prepare("UPDATE assegnazioni SET tipo = 'ALTRO', etichetta = 'ALTRO' WHERE giorno = 0").run();
  const d2 = X.importa(db, sess, xlsx).differenze;
  assert.equal(d2.length, 1);
  assert.deepEqual([d2[0].tipo, d2[0].prima, d2[0].dopo.startsWith('RECEPTION')], ['modificata', 'ALTRO', true]);
  // un file che non è xlsx lo rifiuto senza danni
  assert.throws(() => X.importa(db, sess, Buffer.from('questo non è un file excel, ma è abbastanza lungo da superare il controllo minimo di lunghezza.................')));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assegnazioni').get().n, 3);
  chiudi();
});

test('cambiamenti: rotte per le decisioni della settimana e per le modifiche alla settimana tipo', async () => {
  const { db, client, chiudi } = await avvia();
  const adm = client();
  await accessoAdmin(adm, db);
  const ids = [];
  for (let n = 1; n <= 3; n++) ids.push((await adm('POST', '/api/operatori', { nome: `Op ${n}`, codice: `op${n}`, posizione: n })).j.id);
  const r1 = await adm('PUT', '/api/griglia', { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ids[0], tipo: 'SPORTELLO', etichetta: 'Nimis' });
  assert.equal(r1.stato, 200);
  await adm('PUT', '/api/griglia', { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ids[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
  const oggi = new Date().toISOString().slice(0, 10);
  let r = await adm('GET', `/api/griglia/1/modifiche?da=${oggi}`);
  assert.equal(r.stato, 200);
  // due modifiche alla stessa cella: conta solo il risultato (vuota -> reception)
  assert.equal(r.j.length, 1);
  assert.equal(r.j[0].prima, null);
  assert.equal(r.j[0].dopo.tipo, 'RECEPTION');
  assert.equal(r.j[0].chi, 'coordinatrice');
  r = await adm('GET', `/api/cambiamenti?da=${oggi}&a=${oggi}`);
  assert.equal(r.stato, 200);
  assert.deepEqual(Object.keys(r.j).sort(), ['assenze', 'da_decidere', 'decise']);
  assert.equal((await adm('GET', '/api/griglia/4/modifiche?da=' + oggi)).stato, 400);
  chiudi();
});

test('avvisi ai sostituti e riepilogo mensile: rotte e permessi', async () => {
  const { db, client, chiudi } = await avvia();
  const adm = client();
  await accessoAdmin(adm, db);
  const ids = [];
  for (const n of [1, 2]) ids.push((await adm('POST', '/api/operatori', { nome: `Op ${n}`, codice: `op${n}`, posizione: n })).j.id);
  const inv = (await adm('POST', '/api/inviti', { operatore_id: ids[0] })).j.codice;
  assert.equal((await client()('POST', '/api/registrazione', { invito: inv, password: PW })).stato, 200);
  const op = client();
  const l = await op('POST', '/api/accesso', { login: 'op1', password: PW });
  op.setCsrf(l.j.csrf);
  // l'operatore legge i suoi avvisi (nessuno) e li segna; la coordinatrice questa rotta non la usa
  let r = await op('GET', '/api/notifiche');
  assert.equal(r.stato, 200); assert.deepEqual(r.j, []);
  assert.equal((await adm('GET', '/api/notifiche')).stato, 403);
  assert.equal((await op('POST', '/api/notifiche/lette', { ids: [1] })).j.letti, 0);
  assert.equal((await op('POST', '/api/notifiche/lette', { ids: 'tutti' })).stato, 400);
  // riepilogo del mese: solo la coordinatrice
  r = await adm('GET', '/api/riepilogo?mese=2026-11');
  assert.equal(r.stato, 200);
  assert.deepEqual([r.j.mese, r.j.operatori.length, r.j.giorni_lavorativi], ['2026-11', 2, 21]);
  assert.equal((await op('GET', '/api/riepilogo?mese=2026-11')).stato, 403);
  assert.equal((await adm('GET', '/api/riepilogo?mese=novembre')).stato, 400);
  assert.equal((await adm('GET', '/api/riepilogo')).stato, 400);
  chiudi();
});
