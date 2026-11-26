'use strict';
// schermata dell'operatore (telefono e computer) e «I miei turni» del coordinatore relativo

const ORARI = { M: '9:00–13:00', P: '14:30–16:30' };
const NOMI_FASCIA = { M: 'Mattina', P: 'Pomeriggio' };
const NOMI_TIPO = { VERDE: 'Numero verde', 'VERDE ROSSO': 'Numero verde + linea rossa', ROSSO: 'Linea rossa', RECEPTION: 'Reception', SPORTELLO: 'Sportello', ALTRO: 'Altro incarico' };
const MOTIVI = ['Ferie', 'Permesso', 'Assenza', 'Altro']; // niente motivi di salute: sono dati che al coordinamento non servono
const TITOLI_SCHEDE_OP = { turni: 'I miei turni', assenze: 'Assenze', avvisi: 'Avvisi' };
const fasceAssenza = (t) => (t === 'GIORNO' ? ['M', 'P'] : [t]);
const descrAssenza = (t) => (t === 'GIORNO' ? 'tutto il giorno' : t === 'M' ? 'la mattina' : 'il pomeriggio');
const maiuscola = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// il relativo che è nei turni decide le sue richieste solo con l'assoluto
const aChiRisponde = () => (stato.io?.ruolo === 'admin' ? 'il coordinatore assoluto' : 'il coordinamento');
const delCoordinamento = () => (stato.io?.ruolo === 'admin' ? 'del coordinatore assoluto' : 'del coordinamento');
const livelloTesto = (l) => (l === 'assoluto' ? 'coordinatore assoluto' : l === 'relativo' ? 'coordinatore relativo' : 'coordinamento');
// «da Maria Rossi, coordinatore assoluto» oppure «dal coordinamento»
const daChi = (d) => (d?.deciso_da_nome ? `da ${d.deciso_da_nome}${d.deciso_da_livello ? `, ${livelloTesto(d.deciso_da_livello)}` : ''}` : 'dal coordinamento');
// una mezza giornata dentro un giorno intero è un doppione: la mostro una volta e si annulla insieme
const doppia = (a, tutte) => a.stato === 'approvata' && a.tipo !== 'GIORNO' && tutte.some((b) => b.stato === 'approvata' && b.tipo === 'GIORNO' && b.data === a.data);
const giornoDopo = (iso) => { let d = piu(iso, 1); while (giornoDi(d) > 4 || chiuso(d)) d = piu(d, 1); return d; };
// il giorno di cui parlo in cima: oggi, oppure lunedì se è sabato o domenica
const giornoInCima = () => { const o = oggi(); return giornoDi(o) <= 4 ? o : piu(o, 7 - giornoDi(o)); };

const op = { radice: null, incorporato: false, sett: null, dati: null, datiOggi: null, assenze: [], giorno: null, errore: null, occupato: false, seq: 0 };
let timerNotifiche = null;

// "RECEPTION 2" -> "Reception 2", "Reana del R." -> "Sportello · Reana del R."
function nomeIncarico(v) {
  const base = NOMI_TIPO[v.tipo] ?? v.tipo;
  const e = String(v.etichetta ?? '').trim();
  if (!e || e.toUpperCase() === v.tipo) return base;
  return e.toUpperCase().startsWith(v.tipo) ? `${base} ${e.slice(v.tipo.length).trim()}` : `${base} · ${e}`;
}

// conteggio della settimana, senza le fasce in cui è assente
function riepilogoSettimana(giorni) {
  const n = { verde: 0, rosso: 0, reception: 0, sportelli: 0, altro: 0, sost: 0 };
  let saltati = 0;
  for (const g of giorni) {
    const assente = new Set(g.assenze.filter((a) => a.stato === 'approvata').flatMap((a) => fasceAssenza(a.tipo)));
    for (const [v, sost] of [...g.incarichi.map((x) => [x, false]), ...g.sostituzioni.map((x) => [x, true])]) {
      if (assente.has(v.fascia)) { saltati += 1; continue; }
      if (sost) n.sost += 1;
      if (v.tipo === 'VERDE' || v.tipo === 'VERDE ROSSO') n.verde += v.ore || 0;
      if (v.tipo === 'VERDE ROSSO' || v.tipo === 'ROSSO') n.rosso += 1;
      else if (v.tipo === 'RECEPTION') n.reception += 1;
      else if (v.tipo === 'SPORTELLO') n.sportelli += 1;
      else if (v.tipo === 'ALTRO') n.altro += 1;
    }
  }
  const voci = [
    [n.verde, `${numIt(n.verde)} h`, 'di numero verde'], [n.rosso, n.rosso, n.rosso === 1 ? 'linea rossa' : 'linee rosse'],
    [n.reception, n.reception, 'reception'], [n.sportelli, n.sportelli, n.sportelli === 1 ? 'sportello' : 'sportelli'],
    [n.altro, n.altro, n.altro === 1 ? 'altro incarico' : 'altri incarichi'], [n.sost, n.sost, n.sost === 1 ? 'sostituzione' : 'sostituzioni'],
  ].filter(([x]) => x);
  return h('div', { class: 'op-riepilogo', 'aria-label': 'Riepilogo della settimana' }, voci.length
    ? voci.map(([, b, t]) => h('span', { class: 'op-conto' }, h('b', null, b), ` ${t}`))
    : h('span', { class: 'op-conto' }, saltati ? 'Nessun incarico da fare: sei assente' : 'Nessun incarico in questa settimana'));
}

const incaricoOp = (v, sost) => h('div', { class: `op-inc ${v.tipo.replace(' ', '-')}` },
  h('span', { class: 'op-sigla', 'aria-hidden': 'true' }, SIGLE[v.tipo] ?? ''),
  h('span', { class: 'op-inc-nome' }, nomeIncarico(v), sost ? h('span', { class: 'badge sost' }, 'sostituzione') : null),
  v.ore ? h('span', { class: 'op-ore' }, `${numIt(v.ore)} h`) : null);

// cosa succede nel giorno: fasce in cui sono assente o in attesa, ecc.
function statoGiorno(g) {
  const assenze = g.assenze.map((a) => ({ ...a, data: g.data }));
  const approvate = assenze.filter((a) => a.stato === 'approvata');
  const inAttesa = assenze.filter((a) => a.stato === 'in_attesa_admin');
  const assente = new Set(approvate.flatMap((a) => fasceAssenza(a.tipo)));
  const attesa = new Set(inAttesa.flatMap((a) => fasceAssenza(a.tipo)));
  const occupate = new Set([...assente, ...attesa]);
  // un «no» resta visibile finché non c'è una nuova assenza sulle stesse fasce
  const rifiutate = assenze.filter((a) => a.stato === 'rifiutata' && !fasceAssenza(a.tipo).every((f) => occupate.has(f)));
  return { assenze, approvate, inAttesa, rifiutate, assente, attesa, occupate, nIncarichi: g.incarichi.length + g.sostituzioni.length };
}

function fasciaOp(g, f, st) {
  const voci = [...g.incarichi.filter((i) => i.fascia === f).map((i) => incaricoOp(i, false)), ...g.sostituzioni.filter((s) => s.fascia === f).map((s) => incaricoOp(s, true))];
  const assente = st.assente.has(f);
  return h('div', { class: `op-fascia${assente ? ' assente' : ''}` },
    h('div', { class: 'op-fascia-testa' }, h('span', { class: 'op-fascia-nome' }, NOMI_FASCIA[f]), h('span', { class: 'op-fascia-ore' }, ORARI[f]),
      assente ? badge('no', 'Assente', 'calendario-x') : st.attesa.has(f) ? badge('attesa', 'Richiesta in attesa', 'orologio') : null),
    voci.length ? h('div', { class: 'op-incarichi' }, voci) : h('p', { class: 'op-libero' }, 'Nessun incarico'),
    assente && voci.length ? h('p', { class: 'op-nota' }, 'Sei assente: a chi ti sostituisce pensa il coordinamento.') : null);
}

async function togliAssenza({ ids, approvata, periodo }) {
  if (op.occupato) return;
  const chi = aChiRisponde();
  const ok = await conferma(approvata
    ? `Annulli l'assenza approvata ${periodo}? Torni presente e ${chi} riceve un avviso.`
    : `Ritiri la richiesta di assenza ${periodo}? ${maiuscola(chi)} viene avvisato.`,
  { titolo: approvata ? 'Annullare l\'assenza?' : 'Ritirare la richiesta?', ok: approvata ? 'Annulla l\'assenza' : 'Ritira la richiesta', annulla: 'Lascia com\'è', pericolo: true });
  if (!ok) return;
  op.occupato = true;
  let tutte = true;
  for (const id of ids) if (!(await prova(() => api('DELETE', `/api/assenze/${id}`)))) { tutte = false; break; }
  op.occupato = false;
  if (tutte) messaggio(approvata ? 'Assenza annullata' : 'Richiesta ritirata');
  caricaOp(op.sett);
}

function cartaGiorno(g) {
  const o = oggi();
  const passato = g.data < o;
  const classi = ['scheda', 'op-giorno', g.data === o ? 'oggi' : '', passato ? 'passato' : '', g.chiuso ? 'chiuso' : '', g.data === op.giorno ? 'sel' : ''].filter(Boolean).join(' ');
  const testa = h('header', { class: 'op-giorno-testa' }, h('h3', { class: 'op-giorno-nome' }, dataLunga(g.data)),
    g.data === o ? badge('oggi', 'Oggi') : passato ? badge('neutro', 'Passato') : null);
  // i giorni passati sul computer si aprono toccando l'intestazione
  if (passato) {
    testa.setAttribute('role', 'button'); testa.tabIndex = 0; testa.setAttribute('aria-expanded', String(g.data === op.giorno));
    testa.addEventListener('click', () => scegliGiorno(g.data));
    testa.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); scegliGiorno(g.data); } });
  }
  if (g.chiuso) {
    return h('section', { class: classi, 'data-data': g.data, 'aria-label': dataLunga(g.data) }, testa,
      h('div', { class: 'op-chiuso' }, icona('lucchetto'), h('div', null, h('strong', null, 'Ufficio chiuso'), h('p', null, g.chiuso))));
  }
  const st = statoGiorno(g);
  const chiediQui = () => apriRichiesta(g.data, st.occupate);
  const riga = (a) => {
    const approvata = a.stato === 'approvata';
    const periodo = `di ${dataFrase(g.data)} (${descrAssenza(a.tipo)})`;
    const insieme = a.tipo === 'GIORNO' && approvata ? st.approvate : [a];
    return h('div', { class: 'op-stato' },
      approvata ? badge('ok', 'Approvata', 'spunta') : a.stato === 'rifiutata' ? badge('no', 'Non approvata', 'errore-cerchio') : badge('attesa', 'In attesa', 'orologio'),
      h('span', { class: 'op-stato-testo' }, `Assenza ${descrAssenza(a.tipo)}`,
        a.stato === 'in_attesa_admin' && stato.io?.ruolo === 'admin' ? ' · La decide il coordinatore assoluto' : '',
        a.stato === 'rifiutata' && a.motivazione ? ` · Nota: ${a.motivazione}` : ''),
      passato || a.stato === 'rifiutata' ? null : bottone(approvata ? 'Annulla' : 'Ritira', { classe: 'discreto piccolo no-stampa', azione: () => togliAssenza({ ids: insieme.map((x) => x.id), approvata, periodo }) }));
  };
  const righe = [...st.approvate.filter((a) => !doppia(a, st.approvate)), ...st.inAttesa, ...(passato ? [] : st.rifiutate)].map(riga);
  const puoSegnare = !passato && !(st.occupate.has('M') && st.occupate.has('P'));
  return h('section', { class: classi, 'data-data': g.data, 'aria-label': dataLunga(g.data) }, testa,
    h('div', { class: 'op-fasce' }, fasciaOp(g, 'M', st), fasciaOp(g, 'P', st)),
    righe.length || puoSegnare ? h('footer', { class: 'op-giorno-piede' }, righe,
      puoSegnare ? bottone(st.occupate.size ? 'Chiedi anche l\'altra metà del giorno' : 'Chiedi un\'assenza per questo giorno', { icona: 'calendario-piu', classe: 'discreto piccolo op-solo-pc no-stampa', azione: chiediQui }) : null) : null);
}

// la scheda «Oggi» in cima (solo telefono, quando il giorno scelto sotto è un altro)
function schedaOggi() {
  const quando = giornoInCima();
  const g = op.datiOggi?.giorni.find((x) => x.data === quando);
  if (!g) return null;
  const titolo = quando === oggi() ? 'Oggi' : 'Prossimo giorno';
  const testa = h('div', { class: 'op-oggi-testa' }, h('span', { class: 'op-oggi-titolo' }, titolo), h('span', { class: 'op-oggi-data' }, dataLunga(quando)));
  if (g.chiuso) return h('section', { class: 'scheda op-oggi', 'aria-label': titolo }, testa, h('div', { class: 'op-chiuso' }, icona('lucchetto'), h('div', null, h('strong', null, 'Ufficio chiuso'), h('p', null, g.chiuso))));
  const st = statoGiorno(g);
  return h('section', { class: 'scheda op-oggi', 'aria-label': titolo }, testa, h('div', { class: 'op-fasce' }, fasciaOp(g, 'M', st), fasciaOp(g, 'P', st)));
}

function selettoreGiorni(giorni) {
  const o = oggi();
  return h('div', { class: 'op-strip', role: 'group', 'aria-label': 'Giorni della settimana' }, giorni.map((g) => {
    const st = statoGiorno(g);
    const parole = [g.data === o ? 'oggi' : '', g.chiuso ? 'ufficio chiuso' : st.assente.size ? 'assente' : st.nIncarichi ? `${st.nIncarichi} ${st.nIncarichi === 1 ? 'incarico' : 'incarichi'}` : 'nessun incarico'].filter(Boolean).join(', ');
    return h('button', { type: 'button', class: `op-gg${g.data === o ? ' oggi' : ''}${g.data < o ? ' passato' : ''}`, 'data-data': g.data, 'aria-pressed': String(g.data === op.giorno),
      'aria-label': `${dataLunga(g.data)}, ${parole}`, onclick: () => scegliGiorno(g.data) },
    h('span', { class: 'op-gg-nome' }, GIORNI[giornoDi(g.data)].slice(0, 3)),
    h('span', { class: 'op-gg-num' }, String(Number(g.data.slice(8, 10)))),
    h('span', { class: 'op-gg-segno' }, g.chiuso ? icona('lucchetto', { dimensione: 14 }) : st.assente.size ? icona('calendario-x', { dimensione: 14 }) : st.nIncarichi ? h('span', { class: 'op-punto' }) : null));
  }));
}

// cambio il giorno scelto senza ridisegnare tutto
function scegliGiorno(iso) {
  op.giorno = iso;
  const r = op.radice;
  if (!r) return;
  for (const b of r.querySelectorAll('.op-gg')) b.setAttribute('aria-pressed', String(b.dataset.data === iso));
  for (const c of r.querySelectorAll('.op-giorno')) {
    c.classList.toggle('sel', c.dataset.data === iso);
    c.querySelector('.op-giorno-testa[role="button"]')?.setAttribute('aria-expanded', String(c.dataset.data === iso));
  }
  r.querySelector('.op-int')?.classList.toggle('op-sel-oggi', iso === giornoInCima());
}

function cambiaSettimana(da) { op.giorno = null; caricaOp(da); }

function navSettimana() {
  const lunOggi = lunedi(giornoInCima());
  return h('div', { class: 'op-settimana no-stampa' },
    bottone('Settimana precedente', { icona: 'chevron-sinistra', soloIcona: true, azione: () => cambiaSettimana(piu(op.sett, -7)) }),
    h('div', { class: 'op-settimana-testo' }, h('strong', null, intervalloBreve(op.sett)), h('span', null, op.sett === lunOggi ? `Questa settimana · tipo ${op.dati.settimana_tipo}` : `Settimana tipo ${op.dati.settimana_tipo}`)),
    bottone('Settimana successiva', { icona: 'chevron-destra', soloIcona: true, azione: () => cambiaSettimana(piu(op.sett, 7)) }),
    op.sett === lunOggi ? null : bottone('Oggi', { classe: 'piccolo', azione: () => cambiaSettimana(lunOggi) }),
    bottone('Stampa', { icona: 'stampa', soloIcona: true, classe: 'discreto op-solo-pc', azione: () => print() }));
}

// striscia breve in cima ai turni finché ci sono avvisi da leggere
function strisciaAvvisi() {
  const l = stato.notifiche || [];
  if (!l.length) return null;
  const ultimo = [...l].sort((a, b) => b.ts - a.ts)[0];
  const d = descriviNotifica(ultimo);
  const striscia = avviso('info', l.length === 1 ? d.titolo : `Hai ${l.length} avvisi da leggere`, null,
    bottone('Leggi', { classe: 'piccolo', azione: () => cambiaSchedaOperatore('avvisi') }),
    bottone('Ho visto', { classe: 'piccolo', azione: () => vistoNotifiche() }));
  striscia.classList.add('compatto');
  return striscia;
}

function corpoTurni() {
  const giorni = op.dati.giorni;
  return [
    strisciaAvvisi(),
    schedaOggi(),
    navSettimana(),
    h('div', { class: 'stampa-periodo' }, `Settimana ${periodoSettimana(op.sett)} · settimana tipo ${op.dati.settimana_tipo}`),
    riepilogoSettimana(giorni),
    selettoreGiorni(giorni),
    h('div', { class: 'op-giorni' }, giorni.map(cartaGiorno)),
  ];
}

function periodoSettimana(lun) {
  const [a1, m1, g1] = lun.split('-').map(Number);
  const [a2, m2, g2] = piu(lun, 4).split('-').map(Number);
  if (a1 !== a2) return `dal ${g1} ${MESI[m1 - 1]} ${a1} al ${g2} ${MESI[m2 - 1]} ${a2}`;
  return m1 !== m2 ? `dal ${g1} ${MESI[m1 - 1]} al ${g2} ${MESI[m2 - 1]} ${a2}` : `dal ${g1} al ${g2} ${MESI[m2 - 1]} ${a2}`;
}

// le assenze future: i giorni lavorativi di fila con lo stesso stato diventano una riga («dal ... al ...»)
function raggruppaAssenze(elenco) {
  const prossime = elenco.filter((a) => a.data >= oggi()).sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
  const gruppi = [];
  for (const a of prossime.filter((x) => !doppia(x, prossime))) {
    const ids = [a.id, ...prossime.filter((x) => x !== a && x.data === a.data && doppia(x, prossime)).map((x) => x.id)];
    const g = gruppi.find((x) => x.tipo === a.tipo && x.stato === a.stato && x.motivo === a.motivo && giornoDopo(x.al) === a.data);
    if (g) { g.al = a.data; g.n += 1; g.ids.push(...ids); } else gruppi.push({ dal: a.data, al: a.data, tipo: a.tipo, stato: a.stato, motivo: a.motivo, motivazione: a.motivazione, da: a, n: 1, ids });
  }
  return gruppi;
}

function corpoAssenze() {
  const gruppi = raggruppaAssenze(op.assenze);
  const inAttesa = gruppi.filter((g) => g.stato === 'in_attesa_admin').length;
  const chiedi = () => apriRichiesta(op.giorno ?? giornoInCima());
  const testa = h('div', { class: 'sezione-testa' },
    h('div', null, h('h2', { class: 'sezione-titolo' }, 'Assenze e richieste'), h('p', { class: 'sezione-frase' }, 'Quello che hai chiesto e cosa ha risposto il coordinamento.')),
    bottone('Chiedi un\'assenza', { icona: 'calendario-piu', classe: 'primario op-solo-pc', azione: chiedi }));
  if (!gruppi.length) return [testa, statoVuoto({ icona: 'calendario', titolo: 'Nessuna assenza o richiesta', testo: 'Quando ti serve un giorno libero chiedilo qui: la risposta la trovi in questa pagina.',
    azioni: [bottone('Chiedi un\'assenza', { icona: 'calendario-piu', classe: 'primario', azione: chiedi })] })];
  return [testa,
    inAttesa ? avviso('info', null, `${inAttesa} ${inAttesa === 1 ? 'richiesta aspetta' : 'richieste aspettano'} la risposta ${delCoordinamento()}.`) : null,
    h('ul', { class: 'op-lista' }, gruppi.map((g) => {
      const approvata = g.stato === 'approvata';
      const rifiutata = g.stato === 'rifiutata';
      const periodo = g.n === 1 ? `di ${dataFrase(g.dal)} (${descrAssenza(g.tipo)})` : `da ${dataFrase(g.dal)} a ${dataFrase(g.al)} (${descrAssenza(g.tipo)})`;
      const decisa = g.da.deciso_da_nome ? `${approvata ? 'Approvata' : 'Non approvata'} ${daChi(g.da)}` : '';
      return h('li', { class: 'scheda op-ass' },
        h('div', { class: 'op-ass-testa' },
          h('div', null, h('div', { class: 'op-ass-titolo' }, g.n === 1 ? dataLunga(g.dal) : `Da ${dataFrase(g.dal)} a ${dataFrase(g.al)}`),
            h('p', { class: 'op-ass-sotto' }, g.n === 1 ? maiuscola(descrAssenza(g.tipo)) : `${g.n} giorni, ${descrAssenza(g.tipo)}`)),
          approvata ? badge('ok', 'Approvata', 'spunta') : rifiutata ? badge('no', 'Non approvata', 'errore-cerchio') : badge('attesa', 'In attesa', 'orologio')),
        g.motivo ? h('p', { class: 'op-ass-meta' }, `Motivo: ${g.motivo}`) : null,
        g.stato === 'in_attesa_admin' ? h('p', { class: 'op-ass-meta' }, stato.io?.ruolo === 'admin' ? 'La decide il coordinatore assoluto.' : 'Aspetta la risposta del coordinamento.') : null,
        decisa ? h('p', { class: 'op-ass-meta' }, decisa) : null,
        g.motivazione ? h('p', { class: 'op-ass-meta' }, `Nota: ${g.motivazione}`) : null,
        h('div', { class: 'op-ass-azioni' },
          bottone('Vedi nei turni', { icona: 'calendario', classe: 'discreto piccolo', azione: () => vaiAlGiorno(g.dal) }),
          rifiutata ? null : bottone(approvata ? 'Annulla l\'assenza' : 'Ritira la richiesta', { icona: 'annulla', classe: 'piccolo', azione: () => togliAssenza({ ids: g.ids, approvata, periodo }) })));
    }))];
}

// giorni di una richiesta: «giovedì 26 novembre (tutto il giorno)» oppure «3 giorni, da lunedì 7 dicembre a mercoledì 9 dicembre»
function periodoGiorni(d) {
  const g = d.giorni ?? [];
  const primo = d.data, ultimo = d.a ?? d.data;
  if (g.length <= 1 || primo === ultimo) return `${dataFrase(primo)}${g[0] ? ` (${descrAssenza(g[0].tipo)})` : ''}`;
  const tipi = new Set(g.map((x) => x.tipo));
  return `${g.length} giorni, da ${dataFrase(primo)} a ${dataFrase(ultimo)}${tipi.size === 1 ? ` (${descrAssenza([...tipi][0])})` : ''}`;
}

// testo di ogni tipo di avviso: sostituzioni e, nuovi, gli esiti decisi dal coordinamento
function descriviNotifica(n) {
  const d = n.dettaglio ?? {};
  const fascia = d.fascia === 'M' ? 'mattina' : 'pomeriggio';
  const incarico = d.tipo ? `${dataLunga(d.data)}, ${fascia} (${ORARI[d.fascia] ?? ''}): ${nomeIncarico(d)}${d.ore ? ` · ${numIt(d.ore)} h` : ''}` : '';
  switch (n.tipo) {
    case 'richiesta_approvata':
      return { icona: 'ok-cerchio', tono: 'ok', titolo: 'Richiesta approvata', testo: `La tua richiesta per ${periodoGiorni(d)} è stata approvata ${daChi(d)}.`, extra: d.motivo ? `Motivo: ${d.motivo}` : '' };
    case 'richiesta_rifiutata':
      return { icona: 'errore-cerchio', tono: 'no', titolo: 'Richiesta non approvata', testo: `La tua richiesta per ${periodoGiorni(d)} non è stata approvata ${daChi(d)}.`, extra: d.nota ? `Nota: ${d.nota}` : '' };
    case 'assenza_inserita':
      return { icona: 'calendario-x', tono: 'info', titolo: 'Assenza inserita', testo: `Per ${periodoGiorni(d)} risulti assente. L'assenza è stata inserita ${daChi(d)}.`, extra: d.motivo ? `Motivo: ${d.motivo}` : '' };
    case 'assenza_annullata':
      return { icona: 'annulla', tono: 'attenzione', titolo: d.stato_prima === 'in_attesa_admin' ? 'Richiesta annullata' : 'Assenza annullata',
        testo: d.stato_prima === 'in_attesa_admin' ? `La tua richiesta di assenza per ${periodoGiorni(d)} è stata annullata ${daChi(d)}.` : `La tua assenza per ${periodoGiorni(d)} è stata annullata ${daChi(d)}: quel giorno torni a essere presente.`, extra: '' };
    case 'sostituzione_assegnata':
      return { icona: 'scambio', tono: 'info', titolo: 'Hai un incarico in più', testo: incarico, extra: d.assente ? `Al posto di ${d.assente}${d.motivo ? ` · motivo dell'assenza: ${d.motivo}` : ''}` : 'Stai sostituendo un collega assente.' };
    case 'sostituzione_tolta':
      return { icona: 'scambio', tono: 'attenzione', titolo: 'Un incarico in più non è più tuo', testo: incarico,
        extra: d.assente ? `Era al posto di ${d.assente}: ${d.perche === 'assenza_annullata' ? 'l\'assenza è stata annullata' : d.perche === 'ufficio_chiuso' ? 'quel giorno l\'ufficio è chiuso' : 'il coordinamento ha cambiato la decisione'}` : '' };
    default:
      return { icona: 'campanello', tono: 'info', titolo: 'Novità', testo: '', extra: '' };
  }
}

function corpoAvvisi() {
  const l = [...(stato.notifiche || [])].sort((a, b) => b.ts - a.ts);
  if (!l.length) return statoVuoto({ icona: 'campanello', titolo: 'Nessun avviso da leggere', testo: 'Quando il coordinamento risponde a una richiesta o cambia qualcosa nei tuoi incarichi, lo trovi qui.' });
  return [
    h('div', { class: 'sezione-testa' },
      h('div', null, h('h2', { class: 'sezione-titolo' }, l.length === 1 ? 'Un avviso da leggere' : `${l.length} avvisi da leggere`), h('p', { class: 'sezione-frase' }, 'Restano qui finché non premi «Ho visto».')),
      l.length > 1 ? bottone('Ho visto tutto', { icona: 'spunta', classe: 'piccolo', azione: () => vistoNotifiche() }) : null),
    h('ul', { class: 'op-lista' }, l.map((n) => {
      const d = descriviNotifica(n);
      return h('li', { class: `scheda op-avv ${d.tono}` },
        h('span', { class: 'op-avv-ic' }, icona(d.icona)),
        h('div', { class: 'op-avv-testo' },
          h('strong', null, d.titolo), d.testo ? h('p', null, d.testo) : null, d.extra ? h('p', { class: 'op-avv-extra' }, d.extra) : null,
          h('p', { class: 'op-avv-quando' }, `Ricevuto ${quandoTs(n.ts)}`),
          h('div', { class: 'op-avv-azioni' },
            bottone('Ho visto', { icona: 'spunta', classe: 'piccolo', azione: () => vistoNotifiche([n.id]) }),
            n.dettaglio?.data && isoValida(n.dettaglio.data) ? bottone('Vedi nei turni', { classe: 'discreto piccolo', azione: () => vaiAlGiorno(n.dettaglio.data) }) : null)));
    }))];
}

function vaiAlGiorno(iso) {
  stato.schedaOp = 'turni';
  op.giorno = iso;
  if (!op.incorporato) disegnaNavOperatore();
  window.scrollTo(0, 0);
  caricaOp(lunedi(iso));
}

function cambiaSchedaOperatore(k) {
  stato.schedaOp = TITOLI_SCHEDE_OP[k] ? k : 'turni';
  ridisegnaOp();
  window.scrollTo(0, 0);
  if (!op.incorporato) disegnaNavOperatore();
}

function ridisegnaOp() {
  const r = op.radice;
  if (!r) return;
  const scheda = stato.schedaOp ?? 'turni';
  const eraTab = document.activeElement?.closest?.('.op-linguette');
  const nAvvisi = (stato.notifiche || []).length;
  if (!op.incorporato) $('#titolo-mobile').textContent = TITOLI_SCHEDE_OP[scheda];
  document.title = nAvvisi ? `(${nAvvisi}) Turni ufficio` : 'Turni ufficio';
  const chiedi = () => apriRichiesta(op.giorno ?? giornoInCima());
  const testata = op.incorporato ? null : h('div', { class: 'testata testata-pagina' },
    h('div', { class: 'testata-testo' }, h('h1', null, op.dati?.nome ? `Ciao, ${op.dati.nome}` : 'I miei turni'),
      h('p', { class: 'sottotitolo' }, 'I tuoi incarichi giorno per giorno e le tue assenze.')));
  let corpo;
  if (op.errore && !op.dati) {
    corpo = [statoVuoto({ icona: 'allerta', titolo: 'Non riesco a caricare i tuoi turni', testo: op.errore, azioni: [bottone('Riprova', { icona: 'aggiorna', classe: 'primario', azione: () => caricaOp(op.sett) })] })];
  } else if (!op.dati) {
    corpo = [scheletro(8)];
  } else {
    scegliGiornoPredefinito();
    corpo = scheda === 'assenze' ? corpoAssenze() : scheda === 'avvisi' ? corpoAvvisi() : corpoTurni();
  }
  const pronto = Boolean(op.dati);
  const int = h('div', { class: `op-int${op.giorno === giornoInCima() ? ' op-sel-oggi' : ''}${op.incorporato ? ' incorporato' : ''}` },
    testata,
    pronto ? linguette([{ chiave: 'turni', testo: 'Turni' }, { chiave: 'assenze', testo: 'Assenze' }, { chiave: 'avvisi', testo: 'Avvisi', conta: nAvvisi || undefined }], scheda, cambiaSchedaOperatore, 'Sezioni') : null,
    h('div', { class: 'op-corpo' }, corpo),
    pronto && scheda !== 'avvisi' ? h('div', { class: 'op-barra no-stampa' }, bottone('Chiedi un\'assenza', { icona: 'calendario-piu', classe: 'primario grande', azione: chiedi })) : null);
  // sul computer la richiesta sta in alto, sulla stessa riga delle linguette
  const tab = int.querySelector('.linguette');
  if (tab) {
    tab.classList.add('op-linguette');
    const sup = h('div', { class: 'op-sup no-stampa' });
    tab.replaceWith(sup);
    sup.append(tab);
    if (scheda !== 'avvisi') sup.append(h('div', { class: 'op-azione-pc' }, bottone('Chiedi un\'assenza', { icona: 'calendario-piu', classe: 'primario', azione: chiedi })));
  }
  r.replaceChildren(int);
  if (eraTab) r.querySelector('.op-linguette [aria-selected="true"]')?.focus();
}

function scegliGiornoPredefinito() {
  const date = op.dati.giorni.map((g) => g.data);
  if (op.giorno && date.includes(op.giorno)) return;
  const quando = giornoInCima();
  op.giorno = date.includes(quando) ? quando : date[0];
}

async function caricaOp(da = op.sett) {
  if (!op.radice) return;
  const mio = ++op.seq;
  op.sett = da;
  stato.settimanaOp = da;
  if (!op.dati) ridisegnaOp();
  const lunOggi = lunedi(giornoInCima());
  const mie = stato.io?.ruolo === 'admin' ? '&mie=1' : '';
  let dati, datiOggi = null, assenze, notifiche;
  try {
    [dati, datiOggi, assenze, notifiche] = await Promise.all([
      api('GET', `/api/miei-incarichi?da=${da}`),
      da === lunOggi ? null : api('GET', `/api/miei-incarichi?da=${lunOggi}`).catch(() => null),
      api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 120)}${mie}`).catch(() => null),
      api('GET', '/api/notifiche').catch(() => null),
    ]);
  } catch (e) {
    if (mio !== op.seq || e.codice === 'NON_AUTENTICATO') return;
    if (op.dati) { op.sett = lunedi(op.dati.giorni[0].data); messaggio(e.message, true); return; }
    op.errore = e.message;
    ridisegnaOp();
    return;
  }
  if (mio !== op.seq) return;
  op.errore = null;
  op.dati = dati;
  op.datiOggi = da === lunOggi ? dati : (datiOggi ?? op.datiOggi);
  if (assenze) op.assenze = assenze;
  if (notifiche) { stato.notifiche = notifiche; op.primoControllo = false; }
  if (dati.nome && !op.incorporato) $('#utente').textContent = dati.nome;
  ridisegnaOp();
  aggiornaMenuRelativo();
}

// il coordinatore relativo vede il numeretto degli avvisi anche nel menu del coordinamento
function aggiornaMenuRelativo() {
  if (stato.io?.ruolo === 'admin' && typeof disegnaMenu === 'function') disegnaMenu();
}

// operatore: la pagina intera
async function vistaOperatore(da = lunedi(giornoInCima())) {
  op.incorporato = false;
  op.dati = null; op.giorno = null; op.errore = null;
  op.radice = h('div', { class: 'op' });
  mostra(op.radice);
  await caricaOp(da);
}
// coordinatore relativo nei turni: la stessa schermata dentro «I miei turni»
async function sMieiTurni(el) {
  op.incorporato = true;
  op.dati = null; op.giorno = null; op.errore = null;
  el.classList.replace('pannello', 'op');
  op.radice = el;
  avviaControlloNotifiche();
  await caricaOp(lunedi(giornoInCima()));
}

async function apriRichiesta(dataIniziale, occupate = new Set()) {
  const min = oggi();
  let prima = dataIniziale && dataIniziale >= min ? dataIniziale : min;
  while (giornoDi(prima) > 4 || chiuso(prima)) prima = piu(prima, 1);
  const fisso = occupate.size > 0; // una metà del giorno è già chiesta: posso completare solo quel giorno
  let modo = 'uno';
  let tipo = fisso ? (occupate.has('M') ? 'P' : 'M') : 'GIORNO';
  let motivo = MOTIVI[0];
  const dal = h('input', { type: 'date', value: prima, min, required: true });
  const al = h('input', { type: 'date', value: prima, min });
  const nota = h('input', { maxlength: 150, autocomplete: 'off' });
  const campoAl = campo('Fino al giorno', al);
  campoAl.hidden = true;
  const campoDal = campo('Giorno', dal);
  const campoNota = campo('Nota', nota, { aiuto: 'Non scrivere motivi di salute: il sito li rifiuta, al coordinamento basta sapere che non ci sei.' });
  const orari = h('p', { class: 'op-orari' });
  const riepilogo = h('div', { class: 'op-riepilogo-richiesta', 'aria-live': 'polite' });
  const invia = h('button', { type: 'submit', class: 'primario grande' }, 'Invia la richiesta');
  const chipMotivi = h('div', { class: 'op-chips', role: 'group', 'aria-label': 'Motivo' });
  const disegnaChip = () => chipMotivi.replaceChildren(...MOTIVI.map((m) => h('button', { type: 'button', class: 'op-chip', 'aria-pressed': String(m === motivo), onclick: () => { motivo = m; disegnaChip(); aggiorna(); } }, m)));
  const testoMotivo = () => {
    const n = nota.value.trim();
    return motivo === 'Altro' ? n : n ? `${motivo}: ${n}` : motivo;
  };
  const fine = () => (fisso || modo === 'uno' || !al.value || al.value < dal.value ? dal.value : al.value);
  const giorni = () => {
    const out = [];
    if (!dal.value) return out;
    for (let d = dal.value; d <= fine() && out.length < 80; d = piu(d, 1)) if (giornoDi(d) < 5 && !chiuso(d)) out.push(d);
    return out;
  };
  function aggiorna() {
    const l = giorni();
    let errore = '';
    campoNota.querySelector('label').textContent = motivo === 'Altro' ? 'Scrivi il motivo' : 'Nota (facoltativa)';
    campoDal.querySelector('label').textContent = modo === 'uno' ? 'Giorno' : 'Dal giorno';
    orari.textContent = tipo === 'GIORNO' ? `${ORARI.M} e ${ORARI.P}` : ORARI[tipo];
    campoAl.hidden = fisso || modo === 'uno';
    if (!dal.value) errore = 'Scegli il giorno';
    else if (dal.value < min) errore = 'Non puoi chiedere assenze nei giorni passati: rivolgiti al coordinamento';
    else if (!fisso && modo === 'piu' && al.value && al.value < dal.value) errore = 'Il giorno finale viene prima di quello iniziale';
    else if (!l.length) errore = chiuso(dal.value) ? `Quel giorno l'ufficio è chiuso (${chiuso(dal.value)})` : 'Sabato e domenica non sono giorni di lavoro: scegli un altro giorno';
    else if ((Date.parse(fine()) - Date.parse(dal.value)) / 864e5 > 62) errore = 'Puoi chiedere al massimo 2 mesi alla volta';
    else if (testoMotivo().length < 2) errore = 'Scrivi il motivo nella nota';
    const frase = !l.length ? '' : l.length === 1
      ? `${dataLunga(l[0])}, ${descrAssenza(tipo)}.`
      : `${l.length} giorni di lavoro, da ${dataFrase(l[0])} a ${dataFrase(l[l.length - 1])}, ${descrAssenza(tipo)}. Sabato, domenica e giorni di chiusura sono esclusi.`;
    riepilogo.replaceChildren(errore ? avviso('attenzione', null, errore) : avviso('info', 'Stai chiedendo', `${frase} ${maiuscola(aChiRisponde())} deve approvarla.`));
    invia.disabled = Boolean(errore);
    invia.textContent = l.length > 1 ? `Invia la richiesta (${l.length} giorni)` : 'Invia la richiesta';
  }
  dal.addEventListener('input', () => { if (al.value && al.value < dal.value) al.value = dal.value; aggiorna(); });
  al.addEventListener('input', aggiorna);
  nota.addEventListener('input', aggiorna);
  const opzioniTipo = [['GIORNO', 'Giorno intero'], ['M', 'Mattina'], ['P', 'Pomeriggio']].filter(([t]) => (fisso ? !occupate.has(t) && t !== 'GIORNO' : true));
  const corpo = h('div', { class: 'op-foglio-corpo' });
  const d = h('dialog', { class: 'op-foglio' }, h('h3', null, 'Chiedi un\'assenza'), corpo);
  d.addEventListener('close', () => d.remove());

  const modulo = h('form', { onsubmit: async (ev) => {
    ev.preventDefault();
    const l = giorni();
    if (!l.length || invia.disabled) return;
    invia.disabled = true; invia.textContent = 'Invio in corso…';
    const esiti = { richieste: [], gia: [], errori: [] };
    let gruppo; // i giorni chiesti insieme restano insieme: il coordinamento li approva in una volta
    for (const data of l) {
      try {
        const r = await api('POST', '/api/assenze', { data, tipo, motivo: testoMotivo(), gruppo });
        gruppo ??= r.id;
        esiti.richieste.push(data);
      } catch (e) {
        if (e.codice === 'DUPLICATA') esiti.gia.push(data);
        else { esiti.errori.push(`${dataLunga(data)}: ${e.message}`); if (e.codice === 'RETE' || e.codice === 'NON_AUTENTICATO') break; }
      }
    }
    mostraEsito(esiti);
    if (esiti.richieste.length) {
      if ((stato.schedaOp ?? 'turni') === 'turni') { op.giorno = esiti.richieste[0]; caricaOp(lunedi(op.giorno)); } else caricaOp(op.sett);
    }
  } },
  fisso ? h('p', { class: 'op-orari' }, `Giorno: ${dataLunga(prima)}`) : segmentato([['uno', 'Un giorno'], ['piu', 'Più giorni']], modo, (v) => { modo = v; aggiorna(); }, { etichetta: 'Quanti giorni', largo: true }),
  fisso ? null : h('div', { class: 'op-date' }, campoDal, campoAl),
  h('fieldset', { class: 'op-gruppo' }, h('legend', null, 'Per quanto tempo?'),
    segmentato(opzioniTipo, tipo, (v) => { tipo = v; aggiorna(); }, { etichetta: 'Per quanto tempo', largo: true }), orari),
  h('fieldset', { class: 'op-gruppo' }, h('legend', null, 'Motivo'), chipMotivi),
  campoNota,
  riepilogo,
  h('div', { class: 'riga' }, invia, h('button', { type: 'button', class: 'grande', onclick: () => d.close() }, 'Annulla')));
  corpo.append(modulo);

  function mostraEsito({ richieste, gia, errori }) {
    d.querySelector('h3').textContent = richieste.length ? 'Richiesta inviata' : 'Richiesta non inviata';
    const elenco = (l) => (l.length <= 5 ? h('ul', { class: 'op-giorni-lista' }, l.map((x) => h('li', null, isoValida(x) ? dataLunga(x) : x)))
      : h('p', null, `Da ${dataFrase(l[0])} a ${dataFrase(l[l.length - 1])}`));
    corpo.replaceChildren(
      richieste.length ? avviso('ok', richieste.length === 1 ? 'Richiesta inviata' : `${richieste.length} giorni richiesti`, `${maiuscola(aChiRisponde())} deve approvarla. Quando risponde trovi un avviso nella sezione Avvisi.`) : null,
      richieste.length ? elenco(richieste) : null,
      gia.length ? avviso('info', `Erano già segnati (${gia.length})`, null) : null, gia.length ? elenco(gia) : null,
      errori.length ? avviso('errore', `Non inviati (${errori.length})`, 'Controlla e riprova.') : null, errori.length ? elenco(errori) : null,
      h('div', { class: 'riga' }, bottone('Fatto', { classe: 'primario grande', azione: () => d.close() })));
  }
  mostraModale(d);
  disegnaChip();
  aggiorna();
}

// avvisi per chi sostituisce un collega o per chi ha avuto una risposta: restano finché non premi «Ho visto»
function aggiornaTitolo() {
  const n = (stato.notifiche || []).length;
  document.title = n ? `(${n}) Turni ufficio` : 'Turni ufficio';
}
async function vistoNotifiche(ids = (stato.notifiche || []).map((n) => n.id)) {
  if (!ids.length || op.occupato) return;
  op.occupato = true;
  const ok = await prova(() => api('POST', '/api/notifiche/lette', { ids }));
  op.occupato = false;
  if (!ok) return;
  stato.notifiche = (stato.notifiche || []).filter((n) => !ids.includes(n.id));
  ridisegnaOp();
  aggiornaMenuRelativo();
  messaggio(ids.length > 1 ? 'Fatto: hai letto tutti gli avvisi' : 'Fatto: avviso letto');
}
// ogni mezzo minuto guardo se c'è qualcosa di nuovo, senza ricaricare la pagina
function avviaControlloNotifiche() {
  if (timerNotifiche && op.sessione === stato.csrf) return;
  clearInterval(timerNotifiche);
  op.sessione = stato.csrf;
  op.primoControllo = true;
  timerNotifiche = setInterval(controllaNotifiche, 30000);
  controllaNotifiche();
}
const TESTI_NUOVI = {
  richiesta_approvata: 'La tua richiesta di assenza è stata approvata', richiesta_rifiutata: 'La tua richiesta di assenza non è stata approvata',
  assenza_inserita: 'Ti è stata inserita un\'assenza', assenza_annullata: 'Una tua assenza è stata annullata',
  sostituzione_assegnata: 'Hai un nuovo incarico in più', sostituzione_tolta: 'Un incarico in più è stato tolto',
};
async function controllaNotifiche() {
  if (!stato.csrf || !(stato.io?.ruolo === 'operatore' || stato.io?.in_calendario)) return;
  const nuove = await api('GET', '/api/notifiche').catch(() => null);
  if (!nuove) return;
  const viste = new Set((stato.notifiche || []).map((n) => n.id));
  const arrivate = nuove.filter((n) => !viste.has(n.id));
  stato.notifiche = nuove;
  aggiornaTitolo();
  aggiornaMenuRelativo();
  // la prima volta gli avvisi già presenti non sono una novità: non li annuncio
  const silenzioso = op.primoControllo;
  op.primoControllo = false;
  if (!arrivate.length || silenzioso) return;
  messaggio(`${arrivate.length === 1 ? (TESTI_NUOVI[arrivate[0].tipo] ?? 'Hai un avviso nuovo') : `Hai ${arrivate.length} avvisi nuovi`}: guarda in Avvisi`, false, 10000);
  if (op.radice?.isConnected && !op.occupato) caricaOp(op.sett);
}
// riaprendo l'app guardo subito, senza aspettare il prossimo giro
document.addEventListener('visibilitychange', () => { if (!document.hidden) controllaNotifiche(); });
