'use strict';

const { ErroreApp } = require('../errori');
const { statoCella } = require('../db');
const { parseData } = require('../domain/ciclo');

// una riga per ogni cella della settimana tipo che cambia, da qualunque parte arrivi la modifica
function segnaCambioCella(db, utenteId, origine, { settimana_tipo, giorno, fascia, operatore_id }, prima, dopo) {
  const a = statoCella(prima), b = statoCella(dopo);
  if (a === b) return;
  db.prepare('INSERT INTO storico_griglia(ts, utente_id, origine, settimana_tipo, giorno, fascia, operatore_id, prima, dopo) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(Date.now(), utenteId ?? null, origine, settimana_tipo, giorno, fascia, operatore_id, a, b);
}

// cambiamenti netti di una settimana tipo da una data in poi: com'era la cella all'inizio e com'è adesso
function modificheGriglia(db, settimana, da) {
  let ts;
  try { ts = parseData(da).getTime(); } catch { throw new ErroreApp('DATA_NON_VALIDA', 'Data non valida'); }
  const celle = new Map();
  const righe = db
    .prepare('SELECT s.*, u.login FROM storico_griglia s LEFT JOIN utenti u ON u.id = s.utente_id WHERE s.settimana_tipo = ? AND s.ts >= ? ORDER BY s.id')
    .all(settimana, ts);
  for (const r of righe) {
    const k = `${r.operatore_id}|${r.giorno}|${r.fascia}`;
    const c = celle.get(k) ?? { operatore_id: r.operatore_id, giorno: r.giorno, fascia: r.fascia, prima: r.prima };
    Object.assign(c, { dopo: r.dopo, ts: r.ts, chi: r.login ?? null, origine: r.origine });
    celle.set(k, c);
  }
  return [...celle.values()]
    .filter((c) => c.prima !== c.dopo)
    .map((c) => ({ ...c, prima: c.prima ? JSON.parse(c.prima) : null, dopo: c.dopo ? JSON.parse(c.dopo) : null }));
}

module.exports = { segnaCambioCella, modificheGriglia };
