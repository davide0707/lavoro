'use strict';

const { aMezzeOre, daMezzeOre } = require('./riassegnazione');

function cmpId(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

const PRIORITA = { RECEPTION: 0, 'VERDE ROSSO': 1, VERDE: 2 };

// rotazione a ogni nuovo ciclo (dalla 4a settimana). Giorno, fascia e ore degli incarichi restano quelli della settimana tipo, cambiano le persone.
// chi ha lavorato di più nel ciclo prima riceve meno incarichi. Gli sportelli restano fissi.
// slot = incarichi che ruotano {id, settimana, giorno, fascia, tipo, ore, operatore_id (chi li ha adesso)}
// operatori = {id, in_rotazione, storico}; occupati = chiavi operatore|settimana|giorno|fascia già impegnate (sportelli e simili)
// Un incarico che non si riesce a riassegnare resta a chi lo ha adesso e finisce in "scoperti" con il motivo.
// Il risultato non mette mai una persona in due incarichi nello stesso momento (la griglia lo vieta): se un incarico rimasto
// a chi lo ha adesso si scontra con uno spostamento, lo spostamento salta.
function ruotaIncarichi(slot, operatori, occupati, imp) {
  const ops = operatori.filter((o) => o.in_rotazione).sort((a, b) => cmpId(a.id, b.id));
  const tetto = aMezzeOre(imp.tetto_ore_verde);

  const c = new Map(
    ops.map((o) => [
      o.id,
      {
        verde: aMezzeOre(o.storico?.verde ?? 0) + aMezzeOre(o.storico?.extra ?? 0),
        rosso: o.storico?.rosso ?? 0,
        reception: o.storico?.reception ?? 0,
      },
    ])
  );
  const carico = (id) => {
    const x = c.get(id);
    return x.verde / 2 + x.rosso + x.reception;
  };

  const occ = new Set(occupati);
  const verdeSett = new Map(); // chiave operatore|settimana -> mezze ore
  const recSett = new Set(); // chiave operatore|settimana
  const rossoSett = new Set();

  const ordinati = [...slot].sort(
    (a, b) =>
      a.settimana - b.settimana ||
      PRIORITA[a.tipo] - PRIORITA[b.tipo] ||
      a.giorno - b.giorno ||
      (a.fascia < b.fascia ? -1 : a.fascia > b.fascia ? 1 : 0) ||
      cmpId(a.id, b.id)
  );

  const nuova = new Map(); // slot_id -> operatore scelto
  const scoperti = new Map(); // slot_id -> motivo

  for (const s of ordinati) {
    const ore = aMezzeOre(s.ore ?? 0);
    const chiaveSlot = (o) => `${o.id}|${s.settimana}|${s.giorno}|${s.fascia}`;
    // perché una persona non va bene per questo incarico (null = va bene)
    const ostacolo = (o) => {
      if (occ.has(chiaveSlot(o))) return 'impegnato';
      if (s.tipo === 'RECEPTION' && recSett.has(`${o.id}|${s.settimana}`)) return 'reception';
      if (s.tipo === 'VERDE ROSSO' && rossoSett.has(`${o.id}|${s.settimana}`)) return 'rossa';
      if (s.tipo !== 'RECEPTION' && (verdeSett.get(`${o.id}|${s.settimana}`) ?? 0) + ore > tetto) return 'tetto';
      return null;
    };
    const idonei = ops.filter((o) => ostacolo(o) === null);
    const chiave = s.tipo === 'RECEPTION' ? 'reception' : s.tipo === 'VERDE ROSSO' ? 'rosso' : 'verde';
    idonei.sort((a, b) => c.get(a.id)[chiave] - c.get(b.id)[chiave] || carico(a.id) - carico(b.id) || cmpId(a.id, b.id));
    const scelto = idonei[0];
    if (!scelto) {
      const motivi = new Set(ops.map(ostacolo));
      const spiegazione = {
        impegnato: 'sono tutti già impegnati in quella fascia',
        reception: 'chi è libero ha già una reception in quella settimana',
        rossa: 'chi è libero ha già la linea rossa in quella settimana',
        tetto: `chi è libero supererebbe il massimo di ${imp.tetto_ore_verde} h di verde a settimana`,
      };
      scoperti.set(s.id, motivi.size === 1 ? spiegazione[[...motivi][0]] : 'nessuno è libero e rispetta i vincoli (una reception e una linea rossa a settimana, tetto di ore di verde)');
      continue;
    }
    nuova.set(s.id, scelto.id);
    occ.add(chiaveSlot(scelto));
    const k = `${scelto.id}|${s.settimana}`;
    if (s.tipo === 'RECEPTION') {
      recSett.add(k);
      c.get(scelto.id).reception += 1;
    } else {
      if (s.tipo === 'VERDE ROSSO') {
        rossoSett.add(k);
        c.get(scelto.id).rosso += 1;
      }
      verdeSett.set(k, (verdeSett.get(k) ?? 0) + ore);
      c.get(scelto.id).verde += ore;
    }
  }

  // controllo finale: chi tiene il suo incarico (perché non c'era un sostituto) non deve essere stato spostato anche altrove
  // nello stesso momento. Se succede si annulla lo spostamento e l'incarico resta a chi lo aveva. Ogni giro annulla uno spostamento,
  // quindi finisce sempre (al peggio non si sposta niente e la griglia resta com'è, che è valida)
  for (let giro = 0; giro <= slot.length; giro++) {
    const quando = new Map();
    let daRimettere = null;
    for (const s of slot) {
      const chi = nuova.get(s.id) ?? s.operatore_id;
      if (chi === undefined) continue;
      const k = `${chi}|${s.settimana}|${s.giorno}|${s.fascia}`;
      const altro = quando.get(k);
      if (altro) {
        daRimettere = [s, altro].find((x) => nuova.has(x.id) && nuova.get(x.id) !== x.operatore_id) ?? null;
        break;
      }
      quando.set(k, s);
    }
    if (!daRimettere) break;
    nuova.delete(daRimettere.id);
    scoperti.set(daRimettere.id, 'riassegnarlo avrebbe messo una persona in due incarichi nella stessa fascia');
  }

  return {
    assegnazioni: slot.filter((s) => nuova.has(s.id)).map((s) => ({ slot_id: s.id, operatore_id: nuova.get(s.id) })),
    scoperti: slot.filter((s) => scoperti.has(s.id) && !nuova.has(s.id)).map((s) => ({
      slot_id: s.id, settimana: s.settimana, giorno: s.giorno, fascia: s.fascia, tipo: s.tipo, operatore_id: s.operatore_id, motivo: scoperti.get(s.id),
    })),
  };
}

module.exports = { ruotaIncarichi, daMezzeOre };
