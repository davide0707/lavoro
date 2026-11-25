'use strict';

// lavoro sempre in mezze ore (numeri interi) per non avere errori di arrotondamento
const aMezzeOre = (ore) => {
  const u = Math.round(ore * 2);
  if (Math.abs(u / 2 - ore) > 1e-9) throw new RangeError(`ore non multiple di 0,5: ${ore}`);
  return u;
};
const daMezzeOre = (u) => u / 2;

function cmpId(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// verde: a chi sostituisce si dà un pezzo da 1,5 ore oppure da 3 (il doppio), mai altro.
// Le ore dell'assente si dividono tra più persone possibile: prima un pezzo da 1,5 a testa, e solo se i pezzi sono più delle persone
// chi ha meno ore ne prende due (3 ore). 3 ore diventano 1,5 a uno e 1,5 a un altro.
// Nessuno supera il tetto settimanale. Le ore che non entrano in pezzi da 1,5 (per esempio la mezz'ora di 2 ore) restano da decidere a mano.
// Se entro il tetto non si coprono tutti i pezzi propongo anche la versione che lo supera.
// oreDaCoprire = ore dell'assente; presenti = {id, oreSettimana} con le ore di verde già fatte; tetto = massimo a testa; pezzo = ore del pezzo piccolo
function proponiVerde(oreDaCoprire, presenti, tetto, pezzo = 1.5) {
  const totale = aMezzeOre(oreDaCoprire);
  const capTot = aMezzeOre(tetto);
  const p = Math.max(1, aMezzeOre(pezzo));
  if (totale === 0) return { entro_tetto: { assegnazioni: [], scoperte: 0 }, oltre_tetto: null };

  const unita = Math.floor(totale / p);
  const avanzo = totale - unita * p;
  const ops = [...presenti].sort((a, b) => cmpId(a.id, b.id));
  const base = new Map(ops.map((o) => [o.id, aMezzeOre(o.oreSettimana)]));
  // chi ha meno ore viene per primo, a parità l'id
  const perCarico = [...ops].sort((a, b) => base.get(a.id) - base.get(b.id) || cmpId(a.id, b.id));

  // dà i pezzi: un pezzo piccolo a testa a chi ha spazio, poi un secondo pezzo (pezzo da 3 ore) a chi può ancora
  const distribuisci = (limite) => {
    const pezzi = new Map();
    let mancano = unita;
    for (const o of perCarico) {
      if (!mancano) break;
      if (base.get(o.id) + p <= limite) { pezzi.set(o.id, 1); mancano--; }
    }
    for (const o of perCarico) {
      if (!mancano) break;
      if (pezzi.get(o.id) === 1 && base.get(o.id) + 2 * p <= limite) { pezzi.set(o.id, 2); mancano--; }
    }
    return { pezzi, mancano };
  };
  const elenco = ({ pezzi }, conOltre) => perCarico.filter((o) => pezzi.has(o.id)).map((o) => ({
    operatore_id: o.id,
    ore: daMezzeOre(pezzi.get(o.id) * p),
    ...(conOltre ? { oltre_tetto: daMezzeOre(Math.max(0, base.get(o.id) + pezzi.get(o.id) * p - capTot)) } : {}),
  }));

  const entro = distribuisci(capTot);
  const risultato = { entro_tetto: { assegnazioni: elenco(entro), scoperte: daMezzeOre(entro.mancano * p + avanzo) }, oltre_tetto: null };
  // se entro il tetto restano pezzi da dare, la versione che lo supera ne copre di più
  if (entro.mancano > 0 && ops.length) {
    const oltre = distribuisci(Infinity);
    if (oltre.mancano < entro.mancano) {
      risultato.oltre_tetto = { assegnazioni: elenco(oltre, true), scoperte: daMezzeOre(oltre.mancano * p + avanzo), supera_tetto: true };
    }
  }
  return risultato;
}

// rosso e reception: propongo chi ne ha fatte meno nelle 3 settimane. Il primo della lista è la proposta.
function proponiPerConteggio(candidati) {
  return [...candidati].sort(
    (a, b) => a.conteggio - b.conteggio || (a.extra ?? 0) - (b.extra ?? 0) || cmpId(a.id, b.id)
  );
}

// sportelli: solo consigli, non cambio niente da solo. Ordino i presenti liberi dal meno carico.
function consigliSportello(presentiLiberi) {
  return [...presentiLiberi]
    .sort((a, b) => (a.carico ?? 0) - (b.carico ?? 0) || cmpId(a.id, b.id))
    .map((o) => ({ operatore_id: o.id, solo_consiglio: true }));
}

// migliore scelta per un incarico da coprire, dal migliore al peggiore. Prima chi è libero nella fascia, poi:
// - rosso e reception: chi ne ha fatte meno nelle 3 settimane, poi meno ore extra (come dice la scaletta)
//   (per la linea rossa con ore di verde, chi non ha spazio per quelle ore sotto il tetto viene dopo: haSpazio = false)
// - sportello e altro: chi conosce già l'incarico (ce l'ha in un'altra settimana tipo), poi chi ha fatto meno sostituzioni nel ciclo
// a parità: chi conosce l'incarico, meno ore di verde, meno incarichi quel giorno
function classificaCandidati(candidati, categoria) {
  const perConteggio = categoria === 'rosso' || categoria === 'reception';
  const chiave = (c) => (perConteggio
    ? [c.libero ? 0 : 1, c.haSpazio === false ? 1 : 0, c.conteggio ?? 0, c.extra ?? 0, c.conosce ? 0 : 1, c.oreVerde ?? 0, c.incarichiGiorno ?? 0]
    : [c.libero ? 0 : 1, c.conosce ? 0 : 1, c.sostituzioni ?? 0, c.oreVerde ?? 0, c.incarichiGiorno ?? 0]);
  return [...candidati].sort((a, b) => {
    const x = chiave(a), y = chiave(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return cmpId(a.id, b.id);
  });
}

module.exports = { proponiVerde, proponiPerConteggio, consigliSportello, classificaCandidati, aMezzeOre, daMezzeOre };
