'use strict';
// Test "cattivi": invece di provare pochi casi scelti da me, qui si fanno migliaia di operazioni casuali
// e dopo ognuna si controlla che le regole del programma siano ancora vere.
// I numeri casuali sono ripetibili (si parte da un "seme"): se qualcosa fallisce, il messaggio dice quale seme usare.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { apri, verificaRegistro } = require('../src/db');
const A = require('../src/servizi/accesso');
const AS = require('../src/servizi/assenze');
const P = require('../src/servizi/programma');
const N = require('../src/servizi/notifiche');
const R = require('../src/servizi/riepilogo');
const CH = require('../src/servizi/chiusure');
const { motivoChiusura } = require('../src/servizi/calendario');
const { nomeFestivo } = require('../src/domain/festivi');
const X = require('../src/servizi/excel');
const { ErroreApp } = require('../src/errori');
const { oggi } = require('../src/domain/oggi');
const { lunediDi, aggiungiGiorni, giornoSettimana, settimanaTipo, numeroCiclo, parseData } = require('../src/domain/ciclo');
const { fasceDi, verificaMassimale } = require('../src/domain/assenze');
const { proponiVerde, aMezzeOre } = require('../src/domain/riassegnazione');
const { ruotaIncarichi } = require('../src/domain/rotazione');

const PW = 'ViolinoRosso4719';
const CLI = path.join(__dirname, '..', 'src', 'cli.js');

// generatore di numeri casuali ripetibile (mulberry32)
function casuale(seme) {
  let a = seme >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const scegli = (rnd, v) => v[Math.floor(rnd() * v.length)];
const intero = (rnd, a, b) => a + Math.floor(rnd() * (b - a + 1));

// la data di oggi

test('data di oggi: si calcola sull\'ora italiana, anche a cavallo di mezzanotte e del cambio ora', (t) => {
  // 23:30 UTC del 24 novembre = 00:30 del 25 in Italia (ora solare, UTC+1)
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-24T23:30:00Z') });
  assert.equal(oggi(), '2026-11-25');
  t.mock.timers.setTime(Date.parse('2026-11-24T22:59:59Z'));
  assert.equal(oggi(), '2026-11-24');
  // estate (UTC+2): 22:00 UTC del 30 giugno = 00:00 del 1 luglio
  t.mock.timers.setTime(Date.parse('2026-06-30T22:00:00Z'));
  assert.equal(oggi(), '2026-07-01');
  t.mock.timers.setTime(Date.parse('2026-06-30T21:59:59Z'));
  assert.equal(oggi(), '2026-06-30');
  // giorni del cambio ora (29 marzo e 25 ottobre 2026) e capodanno
  t.mock.timers.setTime(Date.parse('2026-03-28T23:30:00Z'));
  assert.equal(oggi(), '2026-03-29');
  t.mock.timers.setTime(Date.parse('2026-10-25T21:59:00Z'));
  assert.equal(oggi(), '2026-10-25');
  t.mock.timers.setTime(Date.parse('2026-12-31T23:00:00Z'));
  assert.equal(oggi(), '2027-01-01');
});

// date e cicli

test('date: calendario, anni bisestili, cicli a cavallo dell\'anno e prima dell\'inizio', () => {
  for (const ok of ['2024-02-29', '2000-02-29', '2026-12-31']) assert.doesNotThrow(() => parseData(ok), ok);
  for (const ko of ['2026-02-29', '2100-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-1-1', '26-01-01', '2026-01-01T00:00', ' 2026-01-01', '', null, undefined, 20260101, '2026/01/01']) {
    assert.throws(() => parseData(ko), RangeError, String(ko));
  }
  const ancora = '2026-09-14';
  // il ciclo si ripete ogni 21 giorni e la settimana tipo sempre tra 1 e 3, anche per date prima dell'ancora
  for (let i = -400; i <= 800; i += 3) {
    const d = aggiungiGiorni('2026-01-05', i);
    assert.ok([1, 2, 3].includes(settimanaTipo(d, ancora)), d);
    assert.equal(settimanaTipo(aggiungiGiorni(d, 21), ancora), settimanaTipo(d, ancora), d);
    assert.equal(numeroCiclo(aggiungiGiorni(d, 21), ancora), numeroCiclo(d, ancora) + 1, d);
    // tutta la settimana (lunedì-domenica) ha lo stesso valore
    const lun = lunediDi(d);
    assert.equal(settimanaTipo(aggiungiGiorni(lun, 6), ancora), settimanaTipo(lun, ancora));
    assert.equal(giornoSettimana(lun), 0);
  }
  assert.equal(settimanaTipo('2026-09-14', ancora), 1);
  assert.equal(settimanaTipo('2026-09-21', ancora), 2);
  assert.equal(settimanaTipo('2026-09-28', ancora), 3);
  assert.equal(settimanaTipo('2026-10-05', ancora), 1);
  assert.equal(settimanaTipo('2026-09-13', ancora), 3, 'la domenica prima dell\'ancora è l\'ultima settimana del ciclo precedente');
  assert.equal(numeroCiclo('2026-09-13', ancora), -1);
  assert.equal(aggiungiGiorni('2026-12-31', 1), '2027-01-01');
  assert.equal(aggiungiGiorni('2024-02-28', 1), '2024-02-29');
});

test('massimale: confronto con un conteggio fatto in modo indipendente su mille casi casuali', () => {
  const rnd = casuale(7);
  for (let k = 0; k < 1000; k++) {
    const massimale = intero(rnd, 0, 3);
    const assenze = Array.from({ length: intero(rnd, 0, 6) }, () => ({ operatore_id: intero(rnd, 1, 5), data: '2026-12-01', tipo: scegli(rnd, ['GIORNO', 'M', 'P']), stato: scegli(rnd, ['approvata', 'approvata', 'in_attesa_admin', 'rifiutata']) }));
    const nuova = { operatore_id: intero(rnd, 1, 5), data: '2026-12-01', tipo: scegli(rnd, ['GIORNO', 'M', 'P']) };
    const v = verificaMassimale(assenze, massimale, nuova);
    // conteggio a mano: per ogni fascia chiesta, quante persone diverse (non la stessa) sono già assenti
    const attese = [];
    for (const f of nuova.tipo === 'GIORNO' ? ['M', 'P'] : [nuova.tipo]) {
      const persone = new Set(assenze.filter((a) => a.stato === 'approvata' && (a.tipo === 'GIORNO' || a.tipo === f)).map((a) => a.operatore_id));
      if (persone.has(nuova.operatore_id)) continue;
      if (persone.size >= massimale) attese.push(f);
    }
    assert.deepEqual(v.saturate.map((s) => s.fascia), attese, JSON.stringify({ massimale, assenze, nuova }));
    assert.equal(v.ok, attese.length === 0);
  }
});

// calcoli delle ore e della rotazione

test('verde: la ripartizione delle ore non perde né inventa mezze ore, usa solo pezzi da 1,5 o 3, e rispetta il tetto', () => {
  const rnd = casuale(11);
  for (let k = 0; k < 2000; k++) {
    const n = intero(rnd, 0, 8);
    const tetto = scegli(rnd, [1, 2, 3, 3.5, 5]);
    const presenti = Array.from({ length: n }, (_, i) => ({ id: i + 1, oreSettimana: intero(rnd, 0, 12) / 2 }));
    const ore = intero(rnd, 0, 16) / 2;
    const pezzo = scegli(rnd, [0.5, 1, 1.5, 2]);
    const r = proponiVerde(ore, presenti, tetto, pezzo);
    const dato = r.entro_tetto.assegnazioni.reduce((s, x) => s + aMezzeOre(x.ore), 0);
    const ctx = JSON.stringify({ ore, tetto, pezzo, presenti });
    // ognuno prende un pezzo piccolo o il doppio; le ore che non fanno un pezzo le prende una persona sola, intere.
    // Nessuna persona compare due volte
    const avanzo = aMezzeOre(ore) % aMezzeOre(pezzo);
    for (const lista of [r.entro_tetto.assegnazioni, r.oltre_tetto?.assegnazioni ?? []]) {
      const diversi = lista.filter((x) => x.ore !== pezzo && x.ore !== pezzo * 2);
      assert.ok(diversi.length <= 1, `avanzo diviso tra più persone: ${ctx}`);
      for (const x of diversi) assert.ok([0, 1, 2].some((k) => aMezzeOre(x.ore) === k * aMezzeOre(pezzo) + avanzo), `pezzo strano ${x.ore}: ${ctx}`);
      assert.equal(new Set(lista.map((x) => x.operatore_id)).size, lista.length, `doppioni: ${ctx}`);
    }
    // non si perdono ore: quello che si dà più quello che resta fa il totale
    assert.equal(dato + aMezzeOre(r.entro_tetto.scoperte), aMezzeOre(ore), `somma: ${ctx}`);
    for (const x of r.entro_tetto.assegnazioni) {
      const base = presenti.find((p) => p.id === x.operatore_id).oreSettimana;
      assert.ok(base + x.ore <= tetto + 1e-9, `tetto superato: ${ctx}`);
    }
    // quello che resta scoperto sono pezzi interi non dati, più l'avanzo se nessuno ha spazio per prenderlo
    const nonDati = aMezzeOre(r.entro_tetto.scoperte);
    assert.ok([0, avanzo].some((a) => nonDati - a >= 0 && (nonDati - a) % aMezzeOre(pezzo) === 0), `pezzi non dati sbagliati: ${ctx}`);
    // se entro il tetto restano pezzi da dare, la versione oltre il tetto ne copre di più senza superare le ore
    if (nonDati > 0 && n > 0 && r.oltre_tetto) {
      const oltre = r.oltre_tetto.assegnazioni.reduce((s, x) => s + aMezzeOre(x.ore), 0);
      assert.ok(oltre > dato && oltre <= aMezzeOre(ore), `oltre il tetto non copre di più: ${ctx}`);
      assert.equal(oltre + aMezzeOre(r.oltre_tetto.scoperte), aMezzeOre(ore), `somma oltre tetto: ${ctx}`);
    }
    if (n === 0) assert.equal(r.oltre_tetto, null);
  }
});

test('rotazione: nessuno è in due posti insieme, i limiti sono rispettati, e a parità di dati il risultato è lo stesso', () => {
  const rnd = casuale(23);
  for (let k = 0; k < 300; k++) {
    const nOp = intero(rnd, 3, 10);
    const operatori = Array.from({ length: nOp }, (_, i) => ({ id: i + 1, in_rotazione: rnd() > 0.15, storico: { verde: intero(rnd, 0, 20) / 2, rosso: intero(rnd, 0, 4), reception: intero(rnd, 0, 4), extra: intero(rnd, 0, 6) / 2 } }));
    const slot = [];
    let id = 1;
    for (let s = 1; s <= 3; s++) for (let g = 0; g < 5; g++) for (const f of ['M', 'P']) {
      const tipo = scegli(rnd, ['RECEPTION', 'VERDE ROSSO', 'VERDE', 'VERDE', null, null]);
      if (tipo) slot.push({ id: id++, settimana: s, giorno: g, fascia: f, tipo, ore: tipo === 'RECEPTION' ? 0 : intero(rnd, 1, 4) / 2 });
    }
    const occupati = new Set();
    for (let i = 0; i < 20; i++) occupati.add(`${intero(rnd, 1, nOp)}|${intero(rnd, 1, 3)}|${intero(rnd, 0, 4)}|${scegli(rnd, ['M', 'P'])}`);
    const imp = { tetto_ore_verde: scegli(rnd, [2, 3, 4]) };
    const r = ruotaIncarichi(slot, operatori, occupati, imp);
    const ctx = `k=${k}`;
    const perChiave = new Set();
    const rec = new Set(), rosso = new Set();
    const verde = new Map();
    for (const a of r.assegnazioni) {
      const s = slot.find((x) => x.id === a.slot_id);
      const op = operatori.find((o) => o.id === a.operatore_id);
      assert.ok(op.in_rotazione, `${ctx}: operatore fuori rotazione`);
      const chiave = `${a.operatore_id}|${s.settimana}|${s.giorno}|${s.fascia}`;
      assert.ok(!perChiave.has(chiave), `${ctx}: due incarichi nello stesso momento`);
      assert.ok(!occupati.has(chiave), `${ctx}: posto già occupato da un incarico fisso`);
      perChiave.add(chiave);
      const w = `${a.operatore_id}|${s.settimana}`;
      if (s.tipo === 'RECEPTION') { assert.ok(!rec.has(w), `${ctx}: due reception nella settimana`); rec.add(w); }
      if (s.tipo === 'VERDE ROSSO') { assert.ok(!rosso.has(w), `${ctx}: due linee rosse nella settimana`); rosso.add(w); }
      if (s.tipo !== 'RECEPTION') verde.set(w, (verde.get(w) ?? 0) + s.ore);
    }
    for (const [w, ore] of verde) assert.ok(ore <= imp.tetto_ore_verde + 1e-9, `${ctx}: ${w} ha ${ore} ore, tetto ${imp.tetto_ore_verde}`);
    // ogni incarico o è assegnato o è tra gli scoperti, mai tutti e due, mai nessuno dei due
    const assegnati = new Set(r.assegnazioni.map((a) => a.slot_id)), scoperti = new Set(r.scoperti.map((x) => x.slot_id));
    for (const s of slot) assert.equal(assegnati.has(s.id) !== scoperti.has(s.id), true, `${ctx}: incarico ${s.id}`);
    assert.deepEqual(ruotaIncarichi(slot, operatori, occupati, imp), r, `${ctx}: non è ripetibile`);
  }
});

// simulazione di un'intera gestione, con controllo delle regole dopo ogni passo

// controlli che devono valere SEMPRE, qualunque cosa si faccia; restituisce l'elenco dei problemi trovati
function controllaRegole(db, imp) {
  const guai = [];
  const cicloDi = (data) => numeroCiclo(data, imp.ancora_ciclo);
  const sost = db.prepare('SELECT * FROM sostituzioni').all();
  const cop = db.prepare('SELECT * FROM coperture').all();
  const ass = db.prepare("SELECT * FROM assenze WHERE stato = 'approvata'").all();
  const copre = (a, f) => fasceDi(a.tipo).includes(f);

  // 1. i contatori per la rotazione coincidono con le sostituzioni davvero decise
  const attesi = new Map();
  for (const s of sost) {
    const k = `${s.operatore_id}|${cicloDi(s.data)}`;
    const v = attesi.get(k) ?? { extra: 0, reception: 0, rosso: 0 };
    if (s.tipo === 'VERDE') v.extra += s.ore;
    if (s.tipo === 'RECEPTION') v.reception += 1;
    if (s.tipo === 'ROSSO') v.rosso += 1;
    attesi.set(k, v);
  }
  for (const c of db.prepare('SELECT * FROM conteggi').all()) {
    const v = attesi.get(`${c.operatore_id}|${c.ciclo}`) ?? { extra: 0, reception: 0, rosso: 0 };
    if (Math.abs(c.extra_ore - v.extra) > 1e-9 || c.reception !== v.reception || c.rosso !== v.rosso) guai.push(`contatori sbagliati per operatore ${c.operatore_id} ciclo ${c.ciclo}: ${JSON.stringify(c)} invece di ${JSON.stringify(v)}`);
  }
  for (const [k, v] of attesi) {
    const [op, ciclo] = k.split('|').map(Number);
    if ((v.extra || v.reception || v.rosso) && !db.prepare('SELECT 1 FROM conteggi WHERE operatore_id = ? AND ciclo = ?').get(op, ciclo)) guai.push(`mancano i contatori di ${k}`);
  }
  // 2. ogni sostituzione appartiene a una decisione, e ogni decisione "sostituito" ha sostituzioni (quella "scoperto" nessuna)
  for (const s of sost) if (!cop.some((c) => c.id === s.copertura_id)) guai.push(`sostituzione ${s.id} senza decisione`);
  for (const c of cop) {
    const n = sost.filter((s) => s.copertura_id === c.id).length;
    if (c.esito === 'sostituito' && n === 0) guai.push(`decisione ${c.id} «sostituito» senza sostituti`);
    if (c.esito === 'scoperto' && n > 0) guai.push(`decisione ${c.id} «scoperto» con sostituti`);
    // 3. ogni decisione si riferisce a un'assenza approvata che copre quella fascia
    if (!ass.some((a) => a.operatore_id === c.operatore_assente_id && a.data === c.data && copre(a, c.fascia))) guai.push(`decisione ${c.id} per ${c.data} ${c.fascia} ma ${c.operatore_assente_id} non è assente`);
  }
  // 4. chi è assente non può essere assegnato come sostituto nello stesso momento
  for (const s of sost) if (ass.some((a) => a.operatore_id === s.operatore_id && a.data === s.data && copre(a, s.fascia))) guai.push(`operatore ${s.operatore_id} è assente ma sostituisce il ${s.data} (${s.fascia})`);
  // 5. nessuna persona ha due assenze (o richieste) sulla stessa fascia dello stesso giorno
  const viva = db.prepare("SELECT * FROM assenze WHERE stato <> 'rifiutata'").all();
  const visto = new Set();
  for (const a of viva) for (const f of fasceDi(a.tipo)) {
    const k = `${a.operatore_id}|${a.data}|${f}`;
    if (visto.has(k)) guai.push(`assenza doppia ${k}`);
    visto.add(k);
  }
  // 6. gli avvisi non visti si riferiscono a sostituzioni che esistono
  for (const n of db.prepare("SELECT * FROM notifiche WHERE tipo = 'sostituzione_assegnata' AND letto_il IS NULL").all()) {
    if (!db.prepare('SELECT 1 FROM sostituzioni WHERE id = ?').get(n.sostituzione_id)) guai.push(`avviso ${n.id} senza sostituzione`);
  }
  // 8. nei giorni di chiusura non ci sono decisioni; chi è disattivato non è né sostituto né assente nelle decisioni
  for (const c of cop) if (motivoChiusura(db, c.data)) guai.push(`decisione ${c.id} in un giorno di chiusura (${c.data})`);
  const inattivi = new Set(db.prepare('SELECT id FROM operatori WHERE attivo = 0').all().map((x) => x.id));
  for (const x of sost) if (inattivi.has(x.operatore_id)) guai.push(`l'operatore disattivato ${x.operatore_id} fa il sostituto il ${x.data}`);
  for (const c of cop) if (inattivi.has(c.operatore_assente_id)) guai.push(`decisione ${c.id} per un assente disattivato (${c.operatore_assente_id})`);
  // 7. nessun incarico viene assegnato due volte per la stessa fascia della stessa persona nello stesso giorno (stesso tipo)
  const doppie = new Set();
  for (const s of sost) {
    const k = `${s.operatore_id}|${s.data}|${s.fascia}|${s.tipo}|${s.etichetta}|${s.copertura_id}`;
    if (s.tipo !== 'VERDE' && doppie.has(k)) guai.push(`sostituzione doppia ${k}`);
    doppie.add(k);
  }
  // 9. avvisi di esito: ogni assenza sta al massimo in un avviso per tipo, e solo in quelli del suo operatore
  const inAvviso = new Map();
  for (const n of db.prepare("SELECT operatore_id, tipo, dettaglio FROM notifiche WHERE tipo NOT LIKE 'sostituzione%'").all()) {
    for (const g of JSON.parse(n.dettaglio).giorni) {
      const k = `${n.tipo}|${g.id}`;
      if (inAvviso.has(k)) guai.push(`l'assenza ${g.id} è in due avvisi «${n.tipo}»`);
      inAvviso.set(k, true);
      if (db.prepare('SELECT operatore_id FROM assenze WHERE id = ?').get(g.id)?.operatore_id !== n.operatore_id) guai.push(`avviso «${n.tipo}» all'operatore ${n.operatore_id} per l'assenza ${g.id} di un altro`);
    }
  }
  // 10. e ogni esito deciso da un coordinatore ha il suo avviso: approvata, inserita a mano, annullata dal coordinamento
  for (const a of db.prepare("SELECT id, origine, stato, motivazione FROM assenze WHERE deciso_da IS NOT NULL").all()) {
    const atteso = a.stato === 'approvata' ? (a.origine === 'admin' ? 'assenza_inserita' : 'richiesta_approvata')
      : a.motivazione === 'annullata dal coordinamento' ? 'assenza_annullata' : null;
    if (atteso && !inAvviso.has(`${atteso}|${a.id}`)) guai.push(`all'assenza ${a.id} (${a.stato}) manca l'avviso «${atteso}»`);
  }
  return guai;
}

// variazioni = false: niente chiusure né operatori disattivati (il confronto del riepilogo non li prevede)
function simula(seme, passi, { variazioni = true } = {}) {
  const rnd = casuale(seme);
  const db = apri(':memory:');
  const adminId = A.creaAdmin(db, 'coordinatrice', PW);
  const admin = { ruolo: 'admin', mfa_ok: 1, utente_id: adminId };
  const nOp = intero(rnd, 5, 8);
  const ops = Array.from({ length: nOp }, (_, i) => P.creaOperatore(db, admin, { nome: `Op ${i + 1}`, codice: `op${i + 1}`, posizione: i + 1 }).id);
  const sessOp = (id) => ({ ruolo: 'operatore', operatore_id: id, utente_id: 1000 + id });
  const lun = aggiungiGiorni(lunediDi(oggi()), 7);
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun, massimale_assenti: intero(rnd, 1, 3) });
  const imp = { ancora_ciclo: lun };
  // quindici giorni lavorativi, cioè le tre settimane tipo
  const giorni = [];
  for (let i = 0; i < 21; i++) { const d = aggiungiGiorni(lun, i); if (giornoSettimana(d) <= 4) giorni.push(d); }
  // griglia di partenza casuale
  for (let s = 1; s <= 3; s++) for (let g = 0; g < 5; g++) for (const f of ['M', 'P']) for (const o of ops) {
    if (rnd() > 0.55) continue;
    const tipo = scegli(rnd, ['VERDE', 'VERDE', 'VERDE ROSSO', 'RECEPTION', 'SPORTELLO', 'ALTRO']);
    try { P.impostaCella(db, admin, { settimana_tipo: s, giorno: g, fascia: f, operatore_id: o, tipo, etichetta: tipo === 'SPORTELLO' ? `Comune ${intero(rnd, 1, 4)}` : tipo, ore: tipo.startsWith('VERDE') ? intero(rnd, 1, 4) / 2 : 0, forza_tetto: true }); } catch (e) { if (!(e instanceof ErroreApp)) throw e; }
  }
  const registro = [];
  const tentativo = (nome, fn) => { try { fn(); registro.push(nome); } catch (e) { if (!(e instanceof ErroreApp)) throw new Error(`seme ${seme}: ${nome} ha dato un errore interno: ${e.stack}`); registro.push(`${nome} (rifiutato: ${e.codice})`); } };
  const azioni = [
    () => { const o = scegli(rnd, ops), d = scegli(rnd, giorni); tentativo(`richiesta ${o} ${d}`, () => AS.segnaAssenzaOperatore(db, sessOp(o), { data: d, tipo: scegli(rnd, ['GIORNO', 'GIORNO', 'M', 'P']), motivo: 'Ferie' })); },
    () => { const p = db.prepare("SELECT id FROM assenze WHERE stato = 'in_attesa_admin'").all(); if (!p.length) return; const x = scegli(rnd, p).id; const si = rnd() < 0.75; tentativo(`${si ? 'approva' : 'rifiuta'} ${x}`, () => AS.decidiRichiesta(db, admin, x, si, 'motivazione di prova', rnd() < 0.5)); },
    () => { const o = scegli(rnd, ops), d = scegli(rnd, giorni); tentativo(`admin assenza ${o} ${d}`, () => AS.assenzaAdmin(db, admin, { operatore_id: o, data: d, tipo: scegli(rnd, ['GIORNO', 'M', 'P']), autorizza_oltre_massimale: true, motivazione: 'serve così', motivo: 'Permesso' })); },
    () => { const v = db.prepare("SELECT id, operatore_id FROM assenze WHERE stato <> 'rifiutata'").all(); if (!v.length) return; const x = scegli(rnd, v); const chi = rnd() < 0.5 ? admin : sessOp(x.operatore_id); tentativo(`annulla ${x.id}`, () => AS.annullaAssenza(db, chi, x.id)); },
    () => { const conAssenze = db.prepare("SELECT DISTINCT data FROM assenze WHERE stato = 'approvata'").all().map((x) => x.data);
      const d = conAssenze.length && rnd() < 0.85 ? scegli(rnd, conAssenze) : scegli(rnd, giorni); const pr = P.proposteGiorno(db, admin, d); if (!pr.voci.length) return; const i = intero(rnd, 0, pr.voci.length - 1); const v = pr.voci[i];
      const presenti = pr.presenti[v.fascia]; let voce;
      if (rnd() < 0.15 || !presenti.length) voce = { indice: i, scoperto: true };
      else if (v.tipo === 'VERDE' || v.tipo === 'VERDE ROSSO') voce = { indice: i, verde: [{ operatore_id: scegli(rnd, presenti).id, ore: v.ore > 0 ? Math.min(v.ore, 1) : 0.5 }], persona: v.tipo === 'VERDE ROSSO' ? scegli(rnd, presenti).id : undefined };
      else voce = { indice: i, persona: scegli(rnd, presenti).id };
      tentativo(`decidi ${d} voce ${i}`, () => P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [voce] })); },
    () => { const c = db.prepare('SELECT id FROM coperture').all(); if (!c.length) return; const x = scegli(rnd, c).id; tentativo(`annulla decisione ${x}`, () => P.annullaDecisione(db, admin, x)); },
    () => { const o = scegli(rnd, ops); const n = N.notificheNonLette(db, sessOp(o)); if (n.length) tentativo(`avvisi letti da ${o}`, () => N.segnaNotificheLette(db, sessOp(o), n.map((x) => x.id))); },
    () => { const o = scegli(rnd, ops); tentativo('cella', () => P.impostaCella(db, admin, { settimana_tipo: intero(rnd, 1, 3), giorno: intero(rnd, 0, 4), fascia: scegli(rnd, ['M', 'P']), operatore_id: o, tipo: scegli(rnd, ['VERDE', 'RECEPTION', 'SPORTELLO', '']), etichetta: 'Comune 9', ore: intero(rnd, 1, 4) / 2, forza_tetto: true })); },
  ];
  // le decisioni e le approvazioni sono le azioni che contano di più: le rendo più frequenti
  azioni.push(azioni[4], azioni[4], azioni[4], azioni[1], azioni[2]);
  if (variazioni) {
    // chiusure e disattivazioni sono rare, altrimenti si chiude tutto
    azioni.push(
      () => { if (rnd() > 0.15) return; const d = scegli(rnd, giorni); tentativo(`chiusura ${d}`, () => CH.aggiungiChiusura(db, admin, { data: d, motivo: 'Ponte' })); },
      () => { if (rnd() > 0.1) return; const d = db.prepare('SELECT data FROM chiusure').all(); if (d.length) tentativo('toglie chiusura', () => CH.togliChiusura(db, admin, scegli(rnd, d).data)); },
      () => { if (rnd() > 0.2) return; const o = scegli(rnd, ops); const attivo = rnd() < 0.5; tentativo(`${attivo ? 'riattiva' : 'disattiva'} ${o}`, () => P.impostaAttivo(db, admin, o, attivo)); },
    );
  }
  for (let p = 0; p < passi; p++) {
    scegli(rnd, azioni)();
    const guai = controllaRegole(db, imp);
    if (guai.length) throw new Error(`seme ${seme}, passo ${p} (${registro.at(-1)}):\n  - ${guai.join('\n  - ')}\nultime azioni: ${registro.slice(-6).join(' | ')}`);
  }
  assert.deepEqual(verificaRegistro(db), { ok: true }, `seme ${seme}: registro`);
  return { db, admin, ops, giorni, lun, registro };
}

test('simulazione: 40 gestioni casuali da 120 operazioni, con le regole controllate dopo ogni operazione', () => {
  const fatte = { decisioni: 0, assenze: 0, sostituzioni: 0, chiusure: 0, disattivazioni: 0 };
  for (let seme = 1; seme <= 40; seme++) {
    const { db } = simula(seme, 120);
    fatte.decisioni += db.prepare('SELECT COUNT(*) n FROM registro WHERE azione IN (\'proposta_decisa\')').get().n;
    fatte.assenze += db.prepare("SELECT COUNT(*) n FROM assenze WHERE stato = 'approvata'").get().n;
    fatte.sostituzioni += db.prepare('SELECT COUNT(*) n FROM sostituzioni').get().n;
    fatte.chiusure += db.prepare("SELECT COUNT(*) n FROM registro WHERE azione = 'chiusura_aggiunta'").get().n;
    fatte.disattivazioni += db.prepare("SELECT COUNT(*) n FROM registro WHERE azione = 'operatore_disattivato'").get().n;
  }
  // se la simulazione non fa quasi nulla il test non vale: controllo che abbia davvero lavorato
  assert.ok(fatte.decisioni > 100 && fatte.assenze > 100 && fatte.sostituzioni > 100 && fatte.chiusure > 10 && fatte.disattivazioni > 10, `la simulazione ha fatto poco: ${JSON.stringify(fatte)}`);
});

test('sostituzioni: se chi era stato scelto come sostituto risulta assente, la decisione torna da decidere', () => {
  for (const via of ['inserita dalla coordinatrice', 'richiesta approvata']) {
    const db = apri(':memory:');
    const adminId = A.creaAdmin(db, 'coordinatrice', PW);
    const admin = { ruolo: 'admin', mfa_ok: 1, utente_id: adminId };
    const ops = [1, 2, 3].map((i) => P.creaOperatore(db, admin, { nome: `Op ${i}`, codice: `op${i}`, posizione: i }).id);
    const lun = aggiungiGiorni(lunediDi(oggi()), 7);
    P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun });
    P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION', etichetta: 'RECEPTION 1' });
    AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: lun, tipo: 'GIORNO' });
    const pr = P.proposteGiorno(db, admin, lun);
    P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: ops[1] }] });
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sostituzioni').get().n, 1);
    // il sostituto ha visto l'avviso, poi risulta assente quel giorno
    const sess = { ruolo: 'operatore', operatore_id: ops[1], utente_id: 777 };
    N.segnaNotificheLette(db, sess, N.notificheNonLette(db, sess).map((x) => x.id));
    let esito;
    if (via === 'inserita dalla coordinatrice') esito = AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: lun, tipo: 'M' });
    else {
      const id = AS.segnaAssenzaOperatore(db, sess, { data: lun, tipo: 'GIORNO', motivo: 'Permesso' }).id;
      esito = AS.decidiRichiesta(db, admin, id, true, '');
    }
    assert.equal(esito.decisioni_tolte.length, 1, via);
    assert.deepEqual([esito.decisioni_tolte[0].assente, esito.decisioni_tolte[0].sostituto, esito.decisioni_tolte[0].tipo], ['Op 1', 'Op 2', 'RECEPTION'], via);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sostituzioni').get().n, 0, 'la sostituzione è sparita');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM coperture').get().n, 0);
    assert.equal(db.prepare('SELECT reception FROM conteggi WHERE operatore_id = ?').get(ops[1]).reception, 0, 'il conteggio per la rotazione è tornato indietro');
    assert.equal(P.proposteGiorno(db, admin, lun).voci.length, 1, "l'incarico di Op 1 è di nuovo da decidere");
    // chi aveva visto l'avviso riceve "non devi più farlo" (e, a parte, l'esito della sua assenza)
    const nuove = N.notificheNonLette(db, sess).map((x) => x.tipo);
    assert.deepEqual(nuove.filter((t) => t.startsWith('sostituzione')), ['sostituzione_tolta']);
    assert.deepEqual(nuove.filter((t) => !t.startsWith('sostituzione')), [via === 'inserita dalla coordinatrice' ? 'assenza_inserita' : 'richiesta_approvata']);
    // la richiesta di un'altra fascia non tocca la decisione
  }
  // un'assenza solo del pomeriggio non toglie un incarico del mattino
  const db = apri(':memory:');
  const adminId = A.creaAdmin(db, 'coordinatrice', PW);
  const admin = { ruolo: 'admin', mfa_ok: 1, utente_id: adminId };
  const ops = [1, 2].map((i) => P.creaOperatore(db, admin, { nome: `Op ${i}`, codice: `op${i}`, posizione: i }).id);
  const lun = aggiungiGiorni(lunediDi(oggi()), 7);
  P.aggiornaImpostazioni(db, admin, { ancora_ciclo: lun });
  P.impostaCella(db, admin, { settimana_tipo: 1, giorno: 0, fascia: 'M', operatore_id: ops[0], tipo: 'RECEPTION' });
  AS.assenzaAdmin(db, admin, { operatore_id: ops[0], data: lun, tipo: 'GIORNO' });
  const pr = P.proposteGiorno(db, admin, lun);
  P.decidiProposta(db, admin, pr.proposta_id, { azione: 'conferma', voci: [{ indice: 0, persona: ops[1] }] });
  assert.equal(AS.assenzaAdmin(db, admin, { operatore_id: ops[1], data: lun, tipo: 'P' }).decisioni_tolte.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sostituzioni').get().n, 1);
});

// il riepilogo mensile contro un conteggio fatto in modo indipendente

test('riepilogo mensile: coincide con un conteggio fatto a mano su gestioni casuali (mesi di 28, 30 e 31 giorni)', () => {
  for (let seme = 100; seme < 112; seme++) {
    const { db, admin, ops } = simula(seme, 70, { variazioni: false });
    const imp = db.prepare("SELECT valore FROM impostazioni WHERE chiave = 'ancora_ciclo'").get();
    const ancora = JSON.parse(imp.valore);
    const base = parseData(ancora);
    for (const mese of [aggiungiGiorni(ancora, 0).slice(0, 7), aggiungiGiorni(ancora, 31).slice(0, 7), '2027-02', '2026-12']) {
      const r = R.riepilogoMensile(db, admin, mese);
      const [anno, m] = mese.split('-').map(Number);
      const ultimo = new Date(Date.UTC(anno, m, 0)).getUTCDate();
      const giorniLav = [];
      for (let g = 1; g <= ultimo; g++) { const d = new Date(Date.UTC(anno, m - 1, g)); const iso = `${mese}-${String(g).padStart(2, '0')}`; if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && !nomeFestivo(iso)) giorniLav.push(iso); }
      assert.equal(r.giorni_lavorativi, giorniLav.length, `${mese}: giorni lavorativi`);
      const celle = db.prepare('SELECT * FROM assegnazioni').all();
      const assenze = db.prepare("SELECT * FROM assenze WHERE stato = 'approvata' AND data LIKE ?").all(`${mese}-%`);
      const sost = db.prepare('SELECT * FROM sostituzioni WHERE data LIKE ?').all(`${mese}-%`);
      for (const o of ops) {
        const riga = r.operatori.find((x) => x.operatore_id === o);
        const atteso = { assenza_giorni: 0, verde: 0, extra: 0, rosso: 0, reception: 0, sportelli: 0, altro: 0, sost: 0 };
        for (const a of assenze.filter((x) => x.operatore_id === o)) atteso.assenza_giorni += a.tipo === 'GIORNO' ? 1 : 0.5;
        for (const d of giorniLav) {
          // settimana tipo calcolata con un'aritmetica diversa da quella del programma
          const giorni = Math.round((Date.UTC(...d.split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x)))) - base.getTime()) / 86400000);
          const sett = ((Math.floor(Math.floor(giorni / 7)) % 3) + 3) % 3 + 1;
          const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
          for (const c of celle.filter((x) => x.operatore_id === o && x.settimana_tipo === sett && x.giorno === dow)) {
            const assente = assenze.some((a) => a.operatore_id === o && a.data === d && (a.tipo === 'GIORNO' || a.tipo === c.fascia));
            if (assente) continue;
            if (c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO') atteso.verde += c.ore;
            if (c.tipo === 'VERDE ROSSO') atteso.rosso++;
            if (c.tipo === 'RECEPTION') atteso.reception++;
            if (c.tipo === 'SPORTELLO') atteso.sportelli++;
            if (c.tipo === 'ALTRO') atteso.altro++;
          }
        }
        for (const s of sost.filter((x) => x.operatore_id === o)) {
          atteso.sost++;
          if (s.tipo === 'VERDE') { atteso.verde += s.ore; atteso.extra += s.ore; }
          if (s.tipo === 'ROSSO') atteso.rosso++;
          if (s.tipo === 'RECEPTION') atteso.reception++;
          if (s.tipo === 'SPORTELLO') atteso.sportelli++;
          if (s.tipo === 'ALTRO') atteso.altro++;
        }
        const ctx = `seme ${seme}, ${mese}, operatore ${o}`;
        assert.equal(riga.assenza_giorni, atteso.assenza_giorni, `${ctx}: giorni di assenza`);
        assert.equal(riga.verde_totale, atteso.verde, `${ctx}: ore di verde`);
        assert.equal(riga.verde_extra, atteso.extra, `${ctx}: ore extra`);
        assert.equal(riga.rosso, atteso.rosso, `${ctx}: linee rosse`);
        assert.equal(riga.reception, atteso.reception, `${ctx}: reception`);
        assert.equal(riga.sportelli, atteso.sportelli, `${ctx}: sportelli`);
        assert.equal(riga.altro, atteso.altro, `${ctx}: altro`);
        assert.equal(riga.sostituzioni, atteso.sost, `${ctx}: sostituzioni`);
      }
    }
  }
});

// file Excel

test('Excel: esportare e reimportare conserva incarichi, comuni e ore su griglie casuali', () => {
  for (let seme = 200; seme < 215; seme++) {
    const rnd = casuale(seme);
    const db = apri(':memory:');
    const adminId = A.creaAdmin(db, 'coordinatrice', PW);
    const admin = { ruolo: 'admin', mfa_ok: 1, utente_id: adminId };
    const ops = Array.from({ length: 6 }, (_, i) => P.creaOperatore(db, admin, { nome: `Op ${i + 1}`, codice: `op${i + 1}`, posizione: i + 1 }).id);
    for (let s = 1; s <= 3; s++) for (let g = 0; g < 5; g++) for (const f of ['M', 'P']) for (const o of ops) {
      if (rnd() > 0.3) continue;
      const tipo = scegli(rnd, ['VERDE', 'VERDE ROSSO', 'RECEPTION', 'SPORTELLO']);
      P.impostaCella(db, admin, { settimana_tipo: s, giorno: g, fascia: f, operatore_id: o, tipo, etichetta: tipo === 'RECEPTION' ? `RECEPTION ${intero(rnd, 1, 4)}` : tipo === 'SPORTELLO' ? `Comune ${scegli(rnd, ['A & B', 'Sant\'Anna', 'Più "alto"', '<x>'])}` : tipo, ore: tipo.startsWith('VERDE') ? 0.5 : 0, forza_tetto: true });
    }
    const prima = db.prepare('SELECT settimana_tipo s, giorno g, fascia f, operatore_id o, tipo t, etichetta e FROM assegnazioni ORDER BY s,g,f,o').all().map((r) => ({ ...r }));
    const oreRiga = (settimana) => new Map(ops.map((o) => [o, db.prepare("SELECT COALESCE(SUM(ore),0) t FROM assegnazioni WHERE settimana_tipo = ? AND operatore_id = ? AND tipo IN ('VERDE','VERDE ROSSO')").get(settimana, o).t]));
    const oreAttese = [1, 2, 3].map(oreRiga);
    const xlsx = X.esporta(db);
    db.prepare('DELETE FROM assegnazioni').run();
    const r = X.importa(db, admin, xlsx);
    const dopo = db.prepare('SELECT settimana_tipo s, giorno g, fascia f, operatore_id o, tipo t, etichetta e FROM assegnazioni ORDER BY s,g,f,o').all().map((x) => ({ ...x }));
    assert.deepEqual(dopo, prima, `seme ${seme}: le celle non coincidono`);
    // le ore di ogni riga si dividono tra le celle di verde, ma il totale della riga resta uguale
    [1, 2, 3].forEach((s, i) => { for (const [o, ore] of oreAttese[i]) assert.equal(oreRiga(s).get(o), ore, `seme ${seme}: ore di verde di ${o} nella settimana ${s}`); });
    assert.deepEqual(verificaRegistro(db), { ok: true });
    void r;
  }
});

// comandi da terminale

function cli(dir, comando, env = {}) {
  return spawnSync(process.execPath, ['--no-warnings', CLI, comando], { env: { PATH: process.env.PATH, DB_PATH: path.join(dir, 'prova.sqlite'), BACKUP_DIR: path.join(dir, 'copie'), ...env }, encoding: 'utf8', timeout: 20000 });
}

test('comandi: crea-admin, reimposta-password, seed, backup e verifica-registro funzionano e rifiutano i dati sbagliati', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turni-cli-'));
  try {
    assert.equal(cli(dir, 'crea-admin').status, 1, 'senza variabili non crea nulla');
    assert.equal(cli(dir, 'crea-admin', { ADMIN_LOGIN: 'capo', ADMIN_PASSWORD: 'corta' }).status, 1, 'password debole');
    assert.equal(cli(dir, 'crea-admin', { ADMIN_LOGIN: 'capo', ADMIN_PASSWORD: PW }).status, 0);
    assert.equal(cli(dir, 'crea-admin', { ADMIN_LOGIN: 'capo', ADMIN_PASSWORD: PW }).status === 0, false, 'lo stesso nome non si crea due volte');
    assert.equal(cli(dir, 'seed').status, 0);
    assert.equal(cli(dir, 'seed').status, 0, 'il seed si può ripetere senza doppioni');
    let db = apri(path.join(dir, 'prova.sqlite'));
    assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 15);
    // reimposta: password debole o utente inesistente rifiutati; poi una buona cambia l'hash e chiude le sessioni
    assert.equal(cli(dir, 'reimposta-password', { ADMIN_LOGIN: 'capo', ADMIN_PASSWORD: 'password123' }).status, 1);
    assert.equal(cli(dir, 'reimposta-password', { ADMIN_LOGIN: 'nessuno', ADMIN_PASSWORD: 'ArancioneVelo2938' }).status, 1);
    const vecchio = db.prepare("SELECT pw_hash FROM utenti WHERE login = 'capo'").get().pw_hash;
    db.prepare("INSERT INTO sessioni(token_hash, utente_id, csrf, mfa_ok, scade_il, creato_il, ultimo_uso) VALUES ('x', (SELECT id FROM utenti WHERE login = 'capo'), 'c', 1, ?, 0, 0)").run(Date.now() + 1e6);
    db.close();
    assert.equal(cli(dir, 'reimposta-password', { ADMIN_LOGIN: 'capo', ADMIN_PASSWORD: 'ArancioneVelo2938' }).status, 0);
    db = apri(path.join(dir, 'prova.sqlite'));
    assert.notEqual(db.prepare("SELECT pw_hash FROM utenti WHERE login = 'capo'").get().pw_hash, vecchio);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sessioni').get().n, 0);
    db.close();
    // backup: la copia si apre, ha gli stessi dati e il registro è integro
    const b = cli(dir, 'backup');
    assert.equal(b.status, 0, b.stderr);
    const file = fs.readdirSync(path.join(dir, 'copie')).find((x) => x.endsWith('.sqlite'));
    const copia = apri(path.join(dir, 'copie', file));
    assert.equal(copia.prepare('SELECT COUNT(*) n FROM operatori').get().n, 15);
    assert.equal(copia.prepare('SELECT COUNT(*) n FROM utenti').get().n, 1);
    assert.deepEqual(verificaRegistro(copia), { ok: true });
    const righe = copia.prepare('SELECT COUNT(*) n FROM registro').get().n;
    copia.close();
    assert.equal(cli(dir, 'verifica-registro').status, 0);
    // manomissione: tolgo la protezione, cambio una riga del registro, il controllo deve dare errore
    db = apri(path.join(dir, 'prova.sqlite'));
    db.exec('DROP TRIGGER registro_no_update');
    db.prepare("UPDATE registro SET azione = 'login' WHERE id = 1").run();
    db.close();
    const v = cli(dir, 'verifica-registro');
    assert.equal(v.status, 2);
    assert.match(v.stderr, /manomesso/);
    assert.ok(righe >= 2);
    assert.equal(cli(dir, 'comando-inesistente').status, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('database: un file creato dalla versione precedente (senza le colonne e le tabelle nuove) si aggiorna da solo e non perde dati', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turni-mig-'));
  try {
    const { DatabaseSync } = require('node:sqlite');
    const file = path.join(dir, 'vecchio.sqlite');
    const v = new DatabaseSync(file);
    // schema "vecchio": senza notifiche, senza motivo/gruppo nelle assenze, senza creato_il nelle sessioni
    v.exec(`CREATE TABLE operatori (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, ruolo TEXT NOT NULL DEFAULT 'operatore', codice TEXT NOT NULL UNIQUE, posizione INTEGER, in_rotazione INTEGER NOT NULL DEFAULT 1, attivo INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE assenze (id INTEGER PRIMARY KEY, operatore_id INTEGER NOT NULL, data TEXT NOT NULL, tipo TEXT NOT NULL, stato TEXT NOT NULL, oltre_massimale INTEGER NOT NULL DEFAULT 0, motivazione TEXT, origine TEXT NOT NULL DEFAULT 'operatore', creato_il INTEGER NOT NULL, deciso_da INTEGER, deciso_il INTEGER);
      CREATE TABLE sessioni (token_hash TEXT PRIMARY KEY, utente_id INTEGER NOT NULL, csrf TEXT NOT NULL, mfa_ok INTEGER NOT NULL DEFAULT 0, scade_il INTEGER NOT NULL);
      CREATE TABLE utenti (id INTEGER PRIMARY KEY, ruolo TEXT NOT NULL CHECK (ruolo IN ('admin','operatore')), login TEXT NOT NULL UNIQUE, operatore_id INTEGER UNIQUE REFERENCES operatori(id), pw_hash TEXT NOT NULL, totp_segreto TEXT, totp_attivo INTEGER NOT NULL DEFAULT 0, tentativi_falliti INTEGER NOT NULL DEFAULT 0, bloccato_fino INTEGER NOT NULL DEFAULT 0, creato_il INTEGER NOT NULL);
      CREATE TABLE notifiche (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, operatore_id INTEGER NOT NULL REFERENCES operatori(id), tipo TEXT NOT NULL CHECK (tipo IN ('sostituzione_assegnata','sostituzione_tolta')), dettaglio TEXT NOT NULL, sostituzione_id INTEGER, letto_il INTEGER);
      INSERT INTO operatori(nome, codice, posizione) VALUES ('Mario', 'mario', 1), ('Anna', 'anna', 2);
      INSERT INTO assenze(operatore_id, data, tipo, stato, creato_il) VALUES (1, '2026-12-01', 'GIORNO', 'approvata', 1);
      INSERT INTO utenti(ruolo, login, pw_hash, creato_il) VALUES ('admin', 'coordinatrice', 'x', 1);
      INSERT INTO utenti(ruolo, login, operatore_id, pw_hash, creato_il) VALUES ('operatore', 'mario', 1, 'y', 2);
      INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio, sostituzione_id) VALUES (1, 2, 'sostituzione_assegnata', '{"data":"2099-01-05","fascia":"M"}', 7);`);
    v.close();
    const db = apri(file);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM operatori').get().n, 2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM assenze').get().n, 1);
    for (const col of ['motivo', 'gruppo']) assert.ok(db.prepare('PRAGMA table_info(assenze)').all().some((c) => c.name === col), col);
    for (const col of ['creato_il', 'ultimo_uso']) assert.ok(db.prepare('PRAGMA table_info(sessioni)').all().some((c) => c.name === col), col);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'notifiche'").get());
    // due coordinatori: l'admin di prima è l'assoluto; la notifica vecchia c'è ancora e quelle nuove (esiti delle assenze) si possono scrivere
    assert.deepEqual(db.prepare('SELECT login, livello, attivo FROM utenti ORDER BY id').all().map((x) => [x.login, x.livello, x.attivo]), [['coordinatrice', 'assoluto', 1], ['mario', null, 1]]);
    assert.deepEqual({ ...db.prepare('SELECT operatore_id, tipo, sostituzione_id, letto_il FROM notifiche').get() }, { operatore_id: 2, tipo: 'sostituzione_assegnata', sostituzione_id: 7, letto_il: null });
    assert.doesNotThrow(() => db.prepare("INSERT INTO notifiche(ts, operatore_id, tipo, dettaglio, chiave) VALUES (1, 1, 'assenza_inserita', '{}', 'k')").run());
    db.prepare("DELETE FROM notifiche WHERE chiave = 'k'").run();
    // riaprire non cambia nulla e il registro parte vuoto ma integro
    db.close();
    const di_nuovo = apri(file);
    assert.equal(di_nuovo.prepare('SELECT COUNT(*) n FROM operatori').get().n, 2);
    assert.equal(di_nuovo.prepare('SELECT COUNT(*) n FROM notifiche').get().n, 1);
    assert.deepEqual(verificaRegistro(di_nuovo), { ok: true });
    di_nuovo.close(); // su Windows un file aperto non si può cancellare
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// la rotazione deve lasciare la griglia valida: dopo aver applicato la proposta nessuno può essere in due incarichi nello stesso momento,
// nemmeno per gli incarichi che restano a chi li ha (quelli che la rotazione non riesce a riassegnare)
test('rotazione: la griglia che ne risulta non ha mai nessuno in due incarichi insieme', () => {
  const rnd = casuale(31);
  let conScoperti = 0, conRimessi = 0;
  for (let k = 0; k < 600; k++) {
    const nOp = intero(rnd, 3, 7);
    const operatori = Array.from({ length: nOp }, (_, i) => ({ id: i + 1, in_rotazione: rnd() > 0.2, storico: { verde: intero(rnd, 0, 10) / 2, rosso: intero(rnd, 0, 3), reception: intero(rnd, 0, 3), extra: 0 } }));
    const inRot = new Set(operatori.filter((o) => o.in_rotazione).map((o) => o.id));
    // griglia di partenza valida: in ogni momento ognuno ha al massimo un incarico
    const slot = [], occupati = new Set();
    let id = 1;
    for (let s = 1; s <= 3; s++) for (let g = 0; g < 5; g++) for (const f of ['M', 'P']) {
      const liberi = operatori.map((o) => o.id).sort(() => rnd() - 0.5);
      for (let i = intero(rnd, 0, 2); i > 0 && liberi.length; i--) occupati.add(`${liberi.pop()}|${s}|${g}|${f}`);
      for (let i = intero(rnd, 0, 3); i > 0 && liberi.length; i--) {
        const tipo = scegli(rnd, ['RECEPTION', 'VERDE ROSSO', 'VERDE', 'VERDE']);
        const chi = liberi.pop();
        // chi non è in rotazione tiene il suo incarico: per la rotazione è un posto occupato, non un incarico da riassegnare
        if (!inRot.has(chi)) occupati.add(`${chi}|${s}|${g}|${f}`);
        else slot.push({ id: id++, settimana: s, giorno: g, fascia: f, tipo, ore: tipo === 'RECEPTION' ? 0 : intero(rnd, 1, 4) / 2, operatore_id: chi });
      }
    }
    const r = ruotaIncarichi(slot, operatori, occupati, { tetto_ore_verde: scegli(rnd, [2, 3, 4]) });
    const nuova = new Map(r.assegnazioni.map((a) => [a.slot_id, a.operatore_id]));
    const visti = new Set(occupati);
    for (const s of slot) {
      const chi = nuova.get(s.id) ?? s.operatore_id;
      const chiave = `${chi}|${s.settimana}|${s.giorno}|${s.fascia}`;
      assert.ok(!visti.has(chiave), `k=${k}: l'operatore ${chi} finirebbe in due incarichi il giorno ${s.giorno} ${s.fascia} della settimana ${s.settimana}`);
      visti.add(chiave);
    }
    // ogni incarico è o riassegnato o tra quelli rimasti, e quelli rimasti dicono chi li ha e perché
    const rimasti = new Set(r.scoperti.map((x) => x.slot_id));
    for (const s of slot) assert.equal(nuova.has(s.id) !== rimasti.has(s.id), true, `k=${k}: incarico ${s.id}`);
    for (const x of r.scoperti) assert.ok(x.motivo && x.operatore_id === slot.find((s) => s.id === x.slot_id).operatore_id, `k=${k}: manca il motivo o chi lo ha`);
    if (r.scoperti.length) conScoperti++;
    if (r.scoperti.some((x) => /due incarichi/.test(x.motivo))) conRimessi++;
  }
  // il test vale solo se i casi difficili capitano davvero
  assert.ok(conScoperti > 100 && conRimessi > 5, `casi difficili troppo pochi: ${conScoperti} con incarichi rimasti, ${conRimessi} rimessi`);
});
