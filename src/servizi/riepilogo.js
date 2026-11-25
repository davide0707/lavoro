'use strict';

const { ErroreApp } = require('../errori');
const { impostazioni } = require('../db');
const { richiediAdmin } = require('./assenze');
const { motivoChiusura } = require('./calendario');
const { incarichiScoperti } = require('./programma');
const { fasceDi } = require('../domain/assenze');
const { settimanaTipo, giornoSettimana, aggiungiGiorni } = require('../domain/ciclo');

const pesoAssenza = (tipo) => (tipo === 'GIORNO' ? 1 : 0.5);
const vuoto = () => ({ verde_griglia: 0, verde_extra: 0, rosso: 0, reception: 0, sportelli: 0, altro: 0, sostituzioni: 0, non_svolti: 0 });

// riepilogo di un mese per ogni operatore: giorni di assenza approvati, ore di verde (griglia più sostituzioni), linee rosse, reception,
// sportelli e sostituzioni fatte. Solo per la coordinatrice.
// gli incarichi "da griglia" li calcolo con le settimane tipo di adesso, giorno per giorno, saltando le fasce in cui era assente:
// se la griglia è cambiata nel mese vale quella attuale. Le festività non le tolgo perché non c'è ancora un calendario dei festivi.
function riepilogoMensile(db, sess, mese) {
  richiediAdmin(sess);
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(mese ?? ''));
  if (!m || Number(m[1]) < 2000 || Number(m[1]) > 2100) throw new ErroreApp('DATI_NON_VALIDI', 'Mese non valido');
  const da = `${mese}-01`;
  const ultimo = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
  const a = `${mese}-${String(ultimo).padStart(2, '0')}`;
  const imp = impostazioni(db);

  const giorni = [];
  const chiusi = []; // giorni lavorativi in cui l'ufficio era chiuso: non contano
  for (let d = da; d <= a; d = aggiungiGiorni(d, 1)) {
    if (giornoSettimana(d) > 4) continue;
    const motivo = motivoChiusura(db, d);
    if (motivo) chiusi.push({ data: d, motivo }); else giorni.push(d);
  }
  const chiuso = new Set(chiusi.map((x) => x.data));

  const operatori = db.prepare('SELECT id, nome FROM operatori WHERE attivo = 1 ORDER BY COALESCE(posizione, 999), nome, id').all();
  const righe = new Map(operatori.map((o) => [o.id, { operatore_id: o.id, nome: o.nome, ...vuoto(), assenza_giorni: 0, assenze: [], elenco_sostituzioni: [] }]));

  // assenze approvate del mese (le richieste in attesa non le conto)
  const assenze = db.prepare("SELECT operatore_id, data, tipo, motivo FROM assenze WHERE data BETWEEN ? AND ? AND stato = 'approvata' ORDER BY data, id").all(da, a);
  const assenteFascia = new Map(); // "operatore|data" -> fasce in cui è assente
  for (const x of assenze) {
    const r = righe.get(x.operatore_id);
    if (!r || chiuso.has(x.data)) continue;
    r.assenza_giorni += pesoAssenza(x.tipo);
    r.assenze.push({ data: x.data, tipo: x.tipo, motivo: x.motivo });
    const k = `${x.operatore_id}|${x.data}`;
    assenteFascia.set(k, new Set([...(assenteFascia.get(k) ?? []), ...fasceDi(x.tipo)]));
  }

  // incarichi della griglia nei giorni del mese
  const celle = new Map();
  for (const c of db.prepare('SELECT * FROM assegnazioni').all()) {
    const k = `${c.settimana_tipo}|${c.giorno}`;
    celle.set(k, [...(celle.get(k) ?? []), c]);
  }
  for (const d of giorni) {
    for (const c of celle.get(`${settimanaTipo(d, imp.ancora_ciclo)}|${giornoSettimana(d)}`) ?? []) {
      const r = righe.get(c.operatore_id);
      if (!r) continue;
      if (assenteFascia.get(`${c.operatore_id}|${d}`)?.has(c.fascia)) { r.non_svolti += 1; continue; }
      if (c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO') r.verde_griglia += c.ore;
      if (c.tipo === 'VERDE ROSSO') r.rosso += 1;
      else if (c.tipo === 'RECEPTION') r.reception += 1;
      else if (c.tipo === 'SPORTELLO') r.sportelli += 1;
      else if (c.tipo === 'ALTRO') r.altro += 1;
    }
  }

  // sostituzioni fatte nel mese (incarichi in più decisi dalla coordinatrice)
  for (const s of db.prepare('SELECT data, fascia, operatore_id, tipo, etichetta, ore FROM sostituzioni WHERE data BETWEEN ? AND ? ORDER BY data, fascia, id').all(da, a)) {
    const r = righe.get(s.operatore_id);
    if (!r || chiuso.has(s.data)) continue;
    r.sostituzioni += 1;
    r.elenco_sostituzioni.push({ data: s.data, fascia: s.fascia, tipo: s.tipo, etichetta: s.etichetta, ore: s.ore });
    if (s.tipo === 'VERDE') r.verde_extra += s.ore;
    else if (s.tipo === 'ROSSO') r.rosso += 1;
    else if (s.tipo === 'RECEPTION') r.reception += 1;
    else if (s.tipo === 'SPORTELLO') r.sportelli += 1;
    else if (s.tipo === 'ALTRO') r.altro += 1;
  }

  const daDecidere = incarichiScoperti(db, sess, da, a);
  const lista = [...righe.values()].map((r) => ({ ...r, verde_totale: r.verde_griglia + r.verde_extra }));
  const somma = (k) => lista.reduce((t, r) => t + r[k], 0);
  const totali = Object.fromEntries(['assenza_giorni', 'verde_griglia', 'verde_extra', 'verde_totale', 'rosso', 'reception', 'sportelli', 'altro', 'sostituzioni'].map((k) => [k, somma(k)]));

  return {
    mese, da, a,
    giorni_lavorativi: giorni.length,
    giorni_chiusi: chiusi,
    operatori: lista,
    totali,
    // cosa è ancora aperto: da sapere prima di fidarsi dei numeri
    in_attesa: db.prepare("SELECT COUNT(*) n FROM assenze WHERE data BETWEEN ? AND ? AND stato = 'in_attesa_admin'").get(da, a).n,
    da_decidere: daDecidere.length,
    prima_da_decidere: daDecidere[0]?.data ?? null,
    scoperti: db.prepare("SELECT COUNT(*) n FROM coperture WHERE data BETWEEN ? AND ? AND esito = 'scoperto'").get(da, a).n,
  };
}

module.exports = { riepilogoMensile };
