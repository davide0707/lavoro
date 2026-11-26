'use strict';
// coordinamento: riepilogo mensile

const spostaMese = (ym, n) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const nomeMese = (ym) => `${MESI[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const cifra = (x) => (x ? numIt(x) : '–'); // lo zero lo scrivo come trattino, così i numeri che contano si vedono meglio
const pesoGiorno = (a) => (a.tipo === 'GIORNO' ? 1 : 0.5);
const contaMotivi = (assenze) => {
  const m = new Map();
  for (const a of assenze) { const k = (a.motivo || 'non indicato').split(':')[0].trim() || 'non indicato'; m.set(k, (m.get(k) ?? 0) + pesoGiorno(a)); }
  return [...m].map(([k, n]) => `${k} (${numIt(n)} ${n === 1 ? 'giorno' : 'giorni'})`).join(', ');
};

async function sRiepilogo(el) {
  stato.meseRiepilogo ??= oggi().slice(0, 7);
  const mese = stato.meseRiepilogo;
  azioniPagina({ testo: 'Stampa o salva in PDF', icona: 'stampa', primario: true, azione: () => print() });
  const r = await prova(() => api('GET', `/api/riepilogo?mese=${mese}`));
  if (!r) return;
  const t = r.totali;
  const colAltro = t.altro > 0;
  const vai = (m) => { stato.meseRiepilogo = m; vistaAdmin(); };
  const questoMese = oggi().slice(0, 7);
  const cont = h('div', { class: 'riepilogo' });

  // cosa mostrare e stampare
  const motivi = interruttore('Mostra i motivi delle assenze', { acceso: stato.riepilogoMotivi === true, cambia: (si) => { stato.riepilogoMotivi = si; disegna(); } });
  const dettaglio = interruttore('Aggiungi il dettaglio giorno per giorno', { acceso: stato.riepilogoDettaglio !== false, cambia: (si) => { stato.riepilogoDettaglio = si; disegna(); } });

  const kpi = (valore, etichetta) => h('div', { class: 'sc-kpi' }, h('div', { class: 'sc-kpi-valore' }, valore), h('div', { class: 'sc-kpi-etichetta' }, etichetta));
  const num = (v) => h('td', { class: 'num', 'data-v': String(v) }, cifra(v));
  const intestazioni = ['Persona',
    { t: 'Assenze (giorni)', num: true, title: 'Giorni di assenza approvati nel mese (la mezza giornata vale 0,5)' },
    { t: 'Verde (ore)', num: true, title: 'Ore di numero verde del mese: quelle della griglia, tolti i giorni di assenza, più le ore extra' },
    { t: 'di cui extra', num: true, title: 'Ore di verde fatte in più per sostituire un collega assente' },
    { t: 'Linea rossa', num: true, title: 'Turni di linea rossa, anche come sostituto' },
    { t: 'Reception', num: true, title: 'Turni di reception, anche come sostituto' },
    { t: 'Sportelli', num: true, title: 'Turni di sportello, anche come sostituto' },
    ...(colAltro ? [{ t: 'Altro', num: true, title: 'Altri incarichi' }] : []),
    { t: 'Sostituzioni', num: true, title: 'Incarichi in più presi al posto di colleghi assenti' }];
  const tab = tabella(intestazioni, r.operatori.map((o) => h('tr', null,
    h('td', null, h('span', { class: 'cella-operatore' }, avatar(o.nome), h('span', { class: 'nome-op' }, o.nome))),
    num(o.assenza_giorni), num(o.verde_totale), num(o.verde_extra), num(o.rosso), num(o.reception), num(o.sportelli), colAltro ? num(o.altro) : null, num(o.sostituzioni))),
  'Nessuna persona.');
  const tot = (v) => h('td', { class: 'num' }, cifra(v));
  tab.append(h('tfoot', null, h('tr', null, h('th', null, 'Totale'),
    tot(t.assenza_giorni), tot(t.verde_totale), tot(t.verde_extra), tot(t.rosso), tot(t.reception), tot(t.sportelli), colAltro ? tot(t.altro) : null, tot(t.sostituzioni))));

  // sul telefono ogni persona è una scheda con i numeri grandi
  const stat = (valore, etichetta) => h('div', { class: `sc-stat${valore ? '' : ' sc-zero'}` }, h('b', null, cifra(valore)), h('span', null, etichetta));
  const schede = r.operatori.length ? h('div', { class: 'sc-elenco-schede' }, r.operatori.map((o) => h('section', { class: 'scheda compatta sc-persona-mese', 'aria-label': o.nome },
    h('div', { class: 'sc-persona-testa' }, avatar(o.nome), h('strong', null, o.nome)),
    h('div', { class: 'sc-stats' }, stat(o.assenza_giorni, 'Assenze (giorni)'), stat(o.verde_totale, 'Verde (ore)'), stat(o.verde_extra, 'di cui extra'),
      stat(o.rosso, 'Linea rossa'), stat(o.reception, 'Reception'), stat(o.sportelli, 'Sportelli'), colAltro ? stat(o.altro, 'Altro') : null, stat(o.sostituzioni, 'Sostituzioni')))))
    : h('p', { class: 'aiuto' }, 'Nessuna persona.');

  // cosa è ancora aperto: i numeri sono affidabili solo a cose decise
  const aperti = [];
  if (r.da_decidere) {
    aperti.push(avviso('attenzione', `${r.da_decidere} ${r.da_decidere === 1 ? 'incarico lasciato da un assente non è ancora deciso' : 'incarichi lasciati da assenti non sono ancora decisi'}`,
      'Le sostituzioni mancano da questo riepilogo.', bottone('Decidi', { classe: 'primario', azione: () => { stato.dataProposte = r.prima_da_decidere; apri('proposte'); } })));
  }
  if (r.in_attesa) {
    aperti.push(avviso('attenzione', `${r.in_attesa} ${r.in_attesa === 1 ? 'richiesta di assenza è ancora da decidere' : 'richieste di assenza sono ancora da decidere'}`,
      `${r.in_attesa === 1 ? 'Non è contata' : 'Non sono contate'} in questo riepilogo.`, bottone('Vai alle richieste', { classe: 'primario', azione: () => apri('richieste') })));
  }
  const nota = ['I numeri seguono le settimane tipo di adesso, giorno per giorno, senza i turni delle fasce in cui la persona era assente; si aggiungono le sostituzioni decise. ',
    'Le feste e le chiusure non sono contate, e nemmeno le richieste ancora in attesa.',
    r.da_decidere || r.in_attesa ? ` Attenzione: ${[r.da_decidere ? `${r.da_decidere} ${r.da_decidere === 1 ? 'incarico' : 'incarichi'} da decidere` : '', r.in_attesa ? `${r.in_attesa} ${r.in_attesa === 1 ? 'richiesta' : 'richieste'} in attesa` : ''].filter(Boolean).join(' e ')}: i numeri possono ancora cambiare.` : ''];

  function disegna() {
    const persone = r.operatori.filter((o) => o.assenze.length || o.elenco_sostituzioni.length);
    const quando = (s) => `${GIORNI_TUTTI[giornoDi(s.data)].slice(0, 3)} ${dataBreve(s.data)}, ${fasciaEstesa(s.fascia)}`;
    cont.replaceChildren(
      h('div', { class: 'stampa-periodo' }, `Riepilogo di ${nomeMese(mese)} · stampato il ${fmt(oggi())}`),
      aperti.length ? h('div', { class: 'sc-avvisi' }, aperti) : avviso('ok', 'Tutto deciso per questo mese', 'Nessuna richiesta in attesa e nessun incarico da coprire.'),
      h('div', { class: 'sc-kpi-riga' },
        kpi(r.giorni_lavorativi, 'giorni lavorativi'),
        kpi(numIt(t.assenza_giorni), t.assenza_giorni === 1 ? 'giorno di assenza' : 'giorni di assenza'),
        kpi(`${numIt(t.verde_totale)} h`, 'di numero verde'),
        kpi(`${numIt(t.verde_extra)} h`, 'di ore extra'),
        kpi(t.sostituzioni, t.sostituzioni === 1 ? 'sostituzione' : 'sostituzioni')),
      r.giorni_chiusi?.length ? h('p', { class: 'sc-nota-riepilogo' }, `Giorni di chiusura (non contati): ${r.giorni_chiusi.map((x) => `${dataBreve(x.data)} ${x.motivo}`).join(', ')}.`) : null,
      h('div', { class: 'scheda piatta sc-solo-tabella' }, tab), h('div', { class: 'sc-solo-schede' }, schede),
      h('p', { class: 'sc-nota-riepilogo' }, nota),
      stato.riepilogoDettaglio !== false ? h('div', { class: 'dettagli-riepilogo' },
        h('h2', { class: 'sezione-titolo sc-titolo-dettaglio' }, 'Dettaglio per persona'),
        persone.length ? persone.map((o) => h('section', { class: 'scheda compatta dettaglio-op' },
          h('h3', null, o.nome),
          o.assenze.length ? h('div', { class: 'riga-dettaglio' }, h('b', null, 'Assenze: '), descriviGiorni(o.assenze).join(' + '),
            stato.riepilogoMotivi === true ? ` · motivi: ${contaMotivi(o.assenze)}` : '') : null,
          o.elenco_sostituzioni.length ? h('div', { class: 'riga-dettaglio' }, h('b', null, 'Sostituzioni fatte:'),
            h('ul', null, o.elenco_sostituzioni.map((s) => h('li', null, `${quando(s)}: ${nomeIncarico(s)}${s.ore ? ` · ${numIt(s.ore)} h` : ''}`)))) : null))
          : h('p', { class: 'muto' }, 'In questo mese nessuna assenza e nessuna sostituzione.')) : null);
  }
  const opzioni = h('details', { class: 'sc-opzioni no-stampa', open: !mobile() },
    h('summary', null, 'Cosa mostrare e stampare', icona('chevron-giu', { classe: 'sc-chevron' })), h('div', { class: 'sc-opzioni-corpo' }, motivi, dettaglio));
  aggiungi(el,
    h('div', { class: 'sc-mese no-stampa' },
      bottone('Mese precedente', { icona: 'chevron-sinistra', soloIcona: true, classe: 'discreto', azione: () => vai(spostaMese(mese, -1)) }),
      h('h2', { class: 'sc-mese-nome' }, nomeMese(mese)),
      bottone('Mese successivo', { icona: 'chevron-destra', soloIcona: true, classe: 'discreto', azione: () => vai(spostaMese(mese, 1)) }),
      mese !== questoMese ? bottone('Questo mese', { classe: 'piccolo', azione: () => vai(questoMese) }) : null),
    opzioni, cont);
  disegna();
}
