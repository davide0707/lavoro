'use strict';

const { FASCE, TIPI_ASSENZA } = require('./costanti');
const { parseData } = require('./ciclo');

function fasceDi(tipo) {
  if (!TIPI_ASSENZA.includes(tipo)) throw new RangeError(`tipo assenza non valido: ${tipo}`);
  return tipo === 'GIORNO' ? [...FASCE] : [tipo];
}

// conta gli assenti (solo assenze approvate) per ogni fascia di un giorno
// uno con più record nella stessa fascia conta una volta sola
function assentiPerFascia(assenze, data) {
  const out = { M: new Set(), P: new Set() };
  for (const a of assenze) {
    if (a.stato !== 'approvata' || a.data !== data) continue;
    for (const f of fasceDi(a.tipo)) out[f].add(a.operatore_id);
  }
  return { M: out.M.size, P: out.P.size };
}

// controlla il massimale per una nuova assenza. Dà { ok, saturate }: saturate sono le fasce dove il massimale è già pieno.
// se la persona è già assente in quella fascia non la conto di nuovo
function verificaMassimale(assenze, massimale, { operatore_id, data, tipo }) {
  parseData(data);
  if (!Number.isInteger(massimale) || massimale < 0) {
    throw new RangeError('massimale non valido');
  }
  const gia = { M: new Set(), P: new Set() };
  for (const a of assenze) {
    if (a.stato !== 'approvata' || a.data !== data) continue;
    for (const f of fasceDi(a.tipo)) gia[f].add(a.operatore_id);
  }
  const saturate = [];
  for (const f of fasceDi(tipo)) {
    if (gia[f].has(operatore_id)) continue;
    if (gia[f].size >= massimale) saturate.push({ data, fascia: f, assenti: gia[f].size, massimale });
  }
  return { ok: saturate.length === 0, saturate };
}

module.exports = { fasceDi, assentiPerFascia, verificaMassimale };
