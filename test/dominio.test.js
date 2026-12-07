'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { settimanaTipo, numeroCiclo, lunediDi, giornoSettimana } = require('../src/domain/ciclo');
const { assentiPerFascia, verificaMassimale } = require('../src/domain/assenze');
const { proponiVerde, proponiPerConteggio, classificaCandidati } = require('../src/domain/riassegnazione');
const { ruotaIncarichi } = require('../src/domain/rotazione');

const ANCORA = '2026-09-14';

test('ciclo di 3 settimane: dalla 4a si ricomincia dalla 1a', () => {
  assert.equal(settimanaTipo('2026-09-14', ANCORA), 1);
  assert.equal(settimanaTipo('2026-09-20', ANCORA), 1);
  assert.equal(settimanaTipo('2026-09-21', ANCORA), 2);
  assert.equal(settimanaTipo('2026-09-28', ANCORA), 3);
  assert.equal(settimanaTipo('2026-10-05', ANCORA), 1);
  assert.equal(numeroCiclo('2026-10-04', ANCORA), 0);
  assert.equal(numeroCiclo('2026-10-05', ANCORA), 1);
  // prima dell'ancora il ciclo va avanti all'indietro
  assert.equal(settimanaTipo('2026-09-07', ANCORA), 3);
});

test('date non valide sono rifiutate', () => {
  assert.throws(() => lunediDi('2026-02-30'));
  assert.throws(() => giornoSettimana('boh'));
});

const ass = (operatore_id, data, tipo, stato = 'approvata') => ({ operatore_id, data, tipo, stato });

test('massimale: conta per fascia, il giorno intero vale per entrambe', () => {
  const lista = [ass(1, '2026-11-24', 'GIORNO'), ass(2, '2026-11-24', 'M'), ass(3, '2026-11-24', 'P')];
  assert.deepEqual(assentiPerFascia(lista, '2026-11-24'), { M: 2, P: 2 });
  const r = verificaMassimale(lista, 2, { operatore_id: 9, data: '2026-11-24', tipo: 'M' });
  assert.equal(r.ok, false);
  assert.equal(r.saturate[0].fascia, 'M');
  assert.equal(verificaMassimale(lista, 3, { operatore_id: 9, data: '2026-11-24', tipo: 'M' }).ok, true);
});

test('massimale: giorno intero bloccato se anche una sola fascia è satura', () => {
  const lista = [ass(1, '2026-11-24', 'M'), ass(2, '2026-11-24', 'M')];
  const r = verificaMassimale(lista, 2, { operatore_id: 9, data: '2026-11-24', tipo: 'GIORNO' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.saturate.map((s) => s.fascia), ['M']);
  assert.equal(verificaMassimale(lista, 2, { operatore_id: 9, data: '2026-11-24', tipo: 'P' }).ok, true);
});

test('massimale: assenze in attesa o rifiutate non contano; chi è già assente non si conta due volte', () => {
  const lista = [ass(1, '2026-11-24', 'M'), ass(2, '2026-11-24', 'M', 'in_attesa_admin'), ass(3, '2026-11-24', 'M', 'rifiutata')];
  assert.deepEqual(assentiPerFascia(lista, '2026-11-24'), { M: 1, P: 0 });
  assert.equal(verificaMassimale(lista, 1, { operatore_id: 1, data: '2026-11-24', tipo: 'M' }).ok, true);
});

test('massimale 0 blocca tutto', () => {
  assert.equal(verificaMassimale([], 0, { operatore_id: 1, data: '2026-11-24', tipo: 'P' }).ok, false);
});

const liberi = (n, da = 1) => Array.from({ length: n }, (_, i) => ({ id: da + i, oreSettimana: 0 }));
const come = (r) => r.entro_tetto.assegnazioni.map((a) => [a.operatore_id, a.ore]);

test('verde: 3 ore di un assente diventano 1,5 + 1,5 (mai pezzi da mezz\'ora), anche se i presenti sono tanti', () => {
  // l\'operatore 1 è assente e ne faceva 3: le prendono l\'operatore 2 e il 3, con un\'ora e mezza a testa
  const r = proponiVerde(3, liberi(5, 2), 3);
  assert.deepEqual(come(r), [[2, 1.5], [3, 1.5]]);
  assert.equal(r.entro_tetto.scoperte, 0);
  assert.equal(r.oltre_tetto, null);
});

test('verde: i pezzi sono solo da 1,5 ore o da 3, mai altro', () => {
  assert.deepEqual(come(proponiVerde(1.5, liberi(5), 3)), [[1, 1.5]]);
  assert.deepEqual(come(proponiVerde(4.5, liberi(5), 3)), [[1, 1.5], [2, 1.5], [3, 1.5]]);
  assert.deepEqual(come(proponiVerde(6, liberi(5), 3)), [[1, 1.5], [2, 1.5], [3, 1.5], [4, 1.5]]);
  // 6 ore e solo 3 persone: chi ha meno ore prende un pezzo doppio (3 ore), gli altri 1,5
  assert.deepEqual(come(proponiVerde(6, liberi(3), 3)), [[1, 3], [2, 1.5], [3, 1.5]]);
  // una persona sola: 3 ore tutte a lei
  assert.deepEqual(come(proponiVerde(3, liberi(1), 3)), [[1, 3]]);
  // pezzo diverso nelle impostazioni: con 1 ora i pezzi sono da 1 o da 2
  assert.deepEqual(come(proponiVerde(3, liberi(5), 3, 1)), [[1, 1], [2, 1], [3, 1]]);
});

test('verde: le ore che non fanno un pezzo intero le prende una persona sola', () => {
  // 2 ore: un pezzo da 1,5 e la mezz'ora alla stessa persona
  const due = proponiVerde(2, liberi(5), 3);
  assert.deepEqual(come(due), [[1, 2]]);
  assert.equal(due.entro_tetto.scoperte, 0);
  assert.equal(due.oltre_tetto, null);
  // 1 ora: nessun pezzo, l'ora va a chi ha meno ore
  const una = proponiVerde(1, [{ id: 1, oreSettimana: 1.5 }, { id: 2, oreSettimana: 0 }], 3);
  assert.deepEqual(come(una), [[2, 1]]);
  assert.equal(una.entro_tetto.scoperte, 0);
  // 3,5 ore: 1,5 + 1,5 e la mezz'ora a uno dei due, non a una terza persona
  const tre = proponiVerde(3.5, liberi(5), 3);
  assert.deepEqual(come(tre), [[1, 2], [2, 1.5]]);
  assert.equal(tre.entro_tetto.scoperte, 0);
  // chi ha il pezzo non ha spazio per la mezz'ora: la prende un altro, intera
  const altro = proponiVerde(2, [{ id: 1, oreSettimana: 1.5 }, { id: 2, oreSettimana: 2.5 }], 3);
  assert.deepEqual(come(altro), [[1, 1.5], [2, 0.5]]);
  assert.equal(altro.entro_tetto.scoperte, 0);
  // nessuno ha spazio: la mezz'ora resta scoperta e la versione oltre il tetto la dà a chi ha il pezzo
  const pieno = proponiVerde(2, [{ id: 1, oreSettimana: 1.5 }], 3);
  assert.deepEqual(come(pieno), [[1, 1.5]]);
  assert.equal(pieno.entro_tetto.scoperte, 0.5);
  assert.deepEqual(pieno.oltre_tetto.assegnazioni.map((a) => [a.operatore_id, a.ore]), [[1, 2]]);
});

test('giretto: chi deve ore all\'assente viene prima, anche se ha più ore degli altri', () => {
  const r = proponiVerde(1.5, [{ id: 1, oreSettimana: 0 }, { id: 2, oreSettimana: 1.5, debito: 1.5 }], 3);
  assert.deepEqual(come(r), [[2, 1.5]]);
  // ma non oltre il tetto: se non ha spazio tocca agli altri
  assert.deepEqual(come(proponiVerde(1.5, [{ id: 1, oreSettimana: 0 }, { id: 2, oreSettimana: 3, debito: 1.5 }], 3)), [[1, 1.5]]);
  // linea rossa: chi deve ore viene prima di chi ne ha fatte meno
  const c = classificaCandidati([{ id: 1, libero: true, conteggio: 0 }, { id: 2, libero: true, conteggio: 2, debito: 1.5 }], 'rosso');
  assert.equal(c[0].id, 2);
});

test('verde: chi è vicino al tetto non prende un pezzo che lo supererebbe', () => {
  const presenti = [{ id: 1, oreSettimana: 2.5 }, { id: 2, oreSettimana: 0 }, { id: 3, oreSettimana: 0 }];
  const r = proponiVerde(3, presenti, 3);
  assert.deepEqual(come(r), [[2, 1.5], [3, 1.5]]);
  assert.equal(r.entro_tetto.scoperte, 0);
});

test('verde: chi ha spazio per un solo pezzo prende 1,5, e chi può prendere il pezzo doppio lo prende solo se serve', () => {
  // 4,5 ore = 3 pezzi; l\'operatore 3 ha già 2 ore e non ha spazio: il terzo pezzo va doppio a chi ha meno ore
  const r = proponiVerde(4.5, [{ id: 1, oreSettimana: 0 }, { id: 2, oreSettimana: 1.5 }, { id: 3, oreSettimana: 2 }], 3);
  assert.deepEqual(come(r), [[1, 3], [2, 1.5]]);
  assert.equal(r.entro_tetto.scoperte, 0);
  assert.equal(r.oltre_tetto, null);
});

test('verde: pezzi che entro il tetto non si riescono a dare -> propone anche la versione oltre il tetto, sempre a pezzi da 1,5 o 3', () => {
  const presenti = [{ id: 1, oreSettimana: 3 }, { id: 2, oreSettimana: 2.5 }];
  const r = proponiVerde(3, presenti, 3);
  assert.equal(r.entro_tetto.scoperte, 3);
  assert.deepEqual(come(r), []);
  assert.ok(r.oltre_tetto && r.oltre_tetto.supera_tetto);
  assert.deepEqual(r.oltre_tetto.assegnazioni.map((a) => [a.operatore_id, a.ore, a.oltre_tetto]), [[2, 1.5, 1], [1, 1.5, 1.5]]);
  assert.equal(r.oltre_tetto.scoperte, 0);
  // un pezzo entro il tetto e l\'altro no
  const p = proponiVerde(3, [{ id: 1, oreSettimana: 1 }, { id: 2, oreSettimana: 2.5 }], 3);
  assert.deepEqual(come(p), [[1, 1.5]]);
  assert.equal(p.entro_tetto.scoperte, 1.5);
  assert.deepEqual(p.oltre_tetto.assegnazioni.map((a) => [a.operatore_id, a.ore]), [[1, 1.5], [2, 1.5]]);
  assert.equal(p.oltre_tetto.scoperte, 0);
});

test('verde: nessun presente -> tutto scoperto', () => {
  const r = proponiVerde(2, [], 3);
  assert.equal(r.entro_tetto.scoperte, 2);
  assert.equal(r.oltre_tetto, null);
});

test('verde: ore non multiple di 0,5 rifiutate', () => {
  assert.throws(() => proponiVerde(1.3, [{ id: 1, oreSettimana: 0 }], 3));
});

test('rosso/reception: propone chi ne ha fatte meno', () => {
  const r = proponiPerConteggio([{ id: 1, conteggio: 2 }, { id: 2, conteggio: 0, extra: 3 }, { id: 3, conteggio: 0, extra: 1 }]);
  assert.deepEqual(r.map((x) => x.id), [3, 2, 1]);
});

function operatori(n, storici = {}) {
  return Array.from({ length: n }, (_, i) => ({ id: i + 1, in_rotazione: true, storico: storici[i + 1] ?? {} }));
}
const IMP = { tetto_ore_verde: 3 };

// in 3 settimane: 5 reception, 5 verde-rosso (3 h), 7 verde (3 h) a settimana
function slotTipo() {
  const slot = [];
  let id = 1;
  for (let sett = 1; sett <= 3; sett++) {
    for (let g = 0; g < 5; g++) slot.push({ id: id++, settimana: sett, giorno: g, fascia: 'M', tipo: 'RECEPTION', ore: 0 });
    for (let g = 0; g < 5; g++) slot.push({ id: id++, settimana: sett, giorno: g, fascia: 'P', tipo: 'VERDE ROSSO', ore: 2 });
    for (let k = 0; k < 13; k++) slot.push({ id: id++, settimana: sett, giorno: k % 5, fascia: k < 5 ? 'M' : 'P', tipo: 'VERDE', ore: 1.5 });
  }
  return slot;
}
const perTipo = (slot, r, tipo) => r.assegnazioni.filter((a) => slot.find((s) => s.id === a.slot_id).tipo === tipo);

test('rotazione: ogni incarico ha una persona e i vincoli sono rispettati', () => {
  const slot = slotTipo();
  const r = ruotaIncarichi(slot, operatori(14), new Set(), IMP);
  assert.equal(r.scoperti.length, 0);
  assert.equal(r.assegnazioni.length, slot.length);
  const ore = new Map();
  const visti = new Set();
  for (const a of r.assegnazioni) {
    const s = slot.find((x) => x.id === a.slot_id);
    const k = `${a.operatore_id}|${s.settimana}|${s.giorno}|${s.fascia}`;
    assert.ok(!visti.has(k), 'stessa persona in due incarichi nella stessa fascia');
    visti.add(k);
    if (s.tipo !== 'RECEPTION') ore.set(`${a.operatore_id}|${s.settimana}`, (ore.get(`${a.operatore_id}|${s.settimana}`) ?? 0) + s.ore);
  }
  for (const v of ore.values()) assert.ok(v <= 3, 'tetto verde superato');
});

test('rotazione: chi ha lavorato di più nel ciclo precedente riceve meno', () => {
  const slot = slotTipo();
  const storici = { 1: { reception: 3, rosso: 3 }, 2: { reception: 3, rosso: 3 } };
  const r = ruotaIncarichi(slot, operatori(14, storici), new Set(), IMP);
  const n = (id, tipo) => perTipo(slot, r, tipo).filter((a) => a.operatore_id === id).length;
  assert.equal(n(1, 'RECEPTION') + n(1, 'VERDE ROSSO'), 0);
  assert.equal(n(2, 'RECEPTION') + n(2, 'VERDE ROSSO'), 0);
});

test('rotazione: reception e rosso distribuiti in modo equo', () => {
  const slot = slotTipo();
  const r = ruotaIncarichi(slot, operatori(14), new Set(), IMP);
  for (const tipo of ['RECEPTION', 'VERDE ROSSO']) {
    const m = new Map();
    for (const a of perTipo(slot, r, tipo)) m.set(a.operatore_id, (m.get(a.operatore_id) ?? 0) + 1);
    const v = [...m.values()];
    assert.equal(v.reduce((x, y) => x + y, 0), 15);
    assert.ok(Math.max(...v) <= 2, `${tipo}: troppi incarichi a una persona`);
  }
});

test('rotazione: i comuni fissi occupano la fascia e non vengono sovrapposti', () => {
  const slot = slotTipo();
  const occupati = new Set(['1|1|0|M', '2|1|0|M']);
  const r = ruotaIncarichi(slot, operatori(14), occupati, IMP);
  const dentro = r.assegnazioni.filter((a) => {
    const s = slot.find((x) => x.id === a.slot_id);
    return s.settimana === 1 && s.giorno === 0 && s.fascia === 'M' && (a.operatore_id === 1 || a.operatore_id === 2);
  });
  assert.equal(dentro.length, 0);
});

test('rotazione: pochi operatori -> incarichi scoperti segnalati, tetto mai violato', () => {
  const slot = slotTipo();
  const r = ruotaIncarichi(slot, operatori(4), new Set(), IMP);
  assert.ok(r.scoperti.length > 0);
  const ore = new Map();
  for (const a of r.assegnazioni) {
    const s = slot.find((x) => x.id === a.slot_id);
    if (s.tipo !== 'RECEPTION') ore.set(`${a.operatore_id}|${s.settimana}`, (ore.get(`${a.operatore_id}|${s.settimana}`) ?? 0) + s.ore);
  }
  for (const v of ore.values()) assert.ok(v <= 3);
});

test('rotazione: operatori fuori rotazione non ricevono incarichi', () => {
  const ops = operatori(14);
  ops[0].in_rotazione = false;
  const r = ruotaIncarichi(slotTipo(), ops, new Set(), IMP);
  assert.ok(!r.assegnazioni.some((a) => a.operatore_id === 1));
});

test('migliore scelta: prima chi è libero; per lo sportello chi lo conosce, per la reception chi ne ha fatte meno', () => {
  const { classificaCandidati } = require('../src/domain/riassegnazione');
  const cand = [
    { id: 1, libero: false, conosce: true, conteggio: 0, sostituzioni: 0, oreVerde: 0 },
    { id: 2, libero: true, conosce: false, conteggio: 0, sostituzioni: 0, oreVerde: 0 },
    { id: 3, libero: true, conosce: true, conteggio: 2, sostituzioni: 1, oreVerde: 3 },
    { id: 4, libero: true, conosce: false, conteggio: 1, sostituzioni: 2, oreVerde: 0 },
  ];
  assert.deepEqual(classificaCandidati(cand, 'sportello').map((c) => c.id), [3, 2, 4, 1]);
  assert.deepEqual(classificaCandidati(cand, 'reception').map((c) => c.id), [2, 4, 3, 1]);
});
