'use strict';
// coordinamento: rotazione del ciclo

const nomeOp = (id) => stato.operatori.find((o) => o.id === id)?.nome ?? `#${id}`;

// un ciclo = 3 settimane di fila dal lunedì di inizio ciclo (impostazioni). Il ciclo 1 è il primo
const cicloDi = (iso) => Math.floor(Math.round((Date.parse(lunedi(iso)) - Date.parse(lunedi(stato.imp.ancora_ciclo))) / 604800000) / 3);
const inizioCiclo = (n) => piu(lunedi(stato.imp.ancora_ciclo), n * 21);
const periodoCiclo = (n) => `dal ${fmt(inizioCiclo(n)).slice(0, 5)} al ${fmt(piu(inizioCiclo(n), 18)).slice(0, 5)}`;

// un passo della rotazione: numero, titolo, frase e contenuto
const scPasso = (n, titolo, frase, ...contenuto) => h('section', { class: 'sc-passo', 'aria-label': `Passo ${n}: ${titolo}` },
  h('div', { class: 'sc-passo-testa' }, h('span', { class: 'sc-passo-n', 'aria-hidden': 'true' }, n),
    h('div', null, h('h2', { class: 'sezione-titolo' }, titolo), frase ? h('p', { class: 'sezione-frase' }, frase) : null)),
  h('div', { class: 'sc-passo-corpo' }, ...contenuto));

async function sRotazione(el) {
  const attuale = Math.max(0, cicloDi(oggi()));
  let ciclo = Math.min(Math.max(stato.cicloRotazione ?? attuale, 0), attuale);
  let conteggiCiclo = [];
  let corrente = null; // la proposta calcolata e non ancora applicata
  const dettaglio = h('div', { class: 'sc-conteggi' });
  const proposta = h('div', { class: 'sc-proposta' });
  const scelta = h('select', { onchange: () => { ciclo = Number(scelta.value); stato.cicloRotazione = ciclo; corrente = null; proposta.replaceChildren(); aggiornaPasso3(); carica(); } },
    Array.from({ length: Math.min(attuale, 8) + 1 }, (_, i) => attuale - i).map((n) =>
      h('option', { value: n, selected: n === ciclo }, `Ciclo ${n + 1} · ${periodoCiclo(n)}${n === attuale ? ' (in corso)' : ''}`)));

  async function carica() {
    dettaglio.replaceChildren(scheletro(4));
    const [conteggi, sett] = await Promise.all([
      api('GET', `/api/conteggi?ciclo=${ciclo}`).catch(() => []),
      api('GET', `/api/cambiamenti?da=${inizioCiclo(ciclo)}&a=${piu(inizioCiclo(ciclo), 20)}`).catch(() => null),
    ]);
    conteggiCiclo = conteggi;
    // chi ha sostituito chi nel ciclo (da qui vengono le ore extra)
    const fatte = new Map();
    for (const c of sett?.decise ?? []) {
      if (c.esito !== 'sostituito') continue;
      for (const s of c.sostituti) {
        if (!fatte.has(s.operatore_id)) fatte.set(s.operatore_id, []);
        fatte.get(s.operatore_id).push({ data: c.data, fascia: c.fascia, per: c.assente, tipo: s.tipo, ore: s.ore, etichetta: c.etichetta });
      }
    }
    const extraTot = conteggi.reduce((s, c) => s + c.extra, 0);
    const conExtra = conteggi.filter((c) => c.extra > 0).length;
    const carico = conteggi.map((c) => c.verde + c.extra);
    const massimo = Math.max(1, ...carico);
    const apriRiga = (c) => dettaglioOperatore(c, fatte.get(c.operatore_id) ?? []);
    const righe = conteggi.map((c, i) => {
      const barra = h('span', { class: 'sc-barra', 'aria-hidden': 'true' }, h('span'));
      barra.firstChild.style.width = `${Math.round((carico[i] / massimo) * 100)}%`;
      return h('tr', { 'data-id': c.operatore_id, tabindex: '0', onclick: () => apriRiga(c), onkeydown: (e) => { if (e.key === 'Enter') apriRiga(c); } },
        h('td', null, h('div', { class: 'cella-operatore' }, avatar(c.nome), h('span', { class: 'nome-op' }, c.nome))),
        h('td', { class: 'num' }, numIt(c.verde)),
        h('td', { class: `num${c.extra ? ' sc-extra' : ' muto'}` }, c.extra ? `+${numIt(c.extra)}` : '0'),
        h('td', { class: 'num sc-totale', 'data-v': String(carico[i]).padStart(8, '0') }, h('b', null, numIt(carico[i])), barra),
        h('td', { class: 'num' }, c.rosso), h('td', { class: 'num' }, c.reception));
    });
    const tab = tabella(['Persona',
      { t: 'Verde in griglia', num: true, title: 'Ore di numero verde nelle 3 settimane tipo (compresa la linea rossa)' },
      { t: 'Ore extra', num: true, title: 'Ore di verde fatte in più come sostituto nel ciclo scelto' },
      { t: 'Verde totale', num: true, title: 'Verde in griglia + ore extra: è quello che la rotazione usa per decidere chi ha lavorato di più' },
      { t: 'Linee rosse', num: true, title: 'Nelle 3 settimane tipo, più le sostituzioni del ciclo' },
      { t: 'Reception', num: true, title: 'Nelle 3 settimane tipo, più le sostituzioni del ciclo' }], righe, 'Nessuna persona.');
    const schede = conteggi.length ? h('ul', { class: 'elenco' }, conteggi.map((c, i) => voceElenco({ inizio: avatar(c.nome), titolo: c.nome,
      sotto: `Verde ${numIt(c.verde)} h${c.extra ? ` + ${numIt(c.extra)} h extra` : ''} · Rosse ${c.rosso} · Reception ${c.reception}`,
      fine: h('span', { class: 'sc-totale-voce' }, h('b', null, `${numIt(carico[i])} h`), h('span', { class: 'sc-sotto' }, 'verde totale')), azione: () => apriRiga(c) })))
      : h('p', { class: 'aiuto' }, 'Nessuna persona.');
    dettaglio.replaceChildren(
      h('p', { class: 'sc-riassunto' }, extraTot
        ? `In questo ciclo ${numIt(extraTot)} h di verde extra, fatte da ${conExtra} ${conExtra === 1 ? 'persona' : 'persone'}. Tocca una riga per vedere da dove vengono.`
        : `In questo ciclo nessuna sostituzione di verde è stata ancora confermata: le ore extra sono 0.${ciclo !== attuale ? ` Il ciclo in corso è il ${attuale + 1}.` : ''}`),
      h('div', { class: 'scheda piatta sc-solo-tabella' }, tab), h('div', { class: 'sc-solo-schede' }, schede),
      h('details', { class: 'sc-dettagli' }, h('summary', null, 'Come si contano le ore extra', icona('chevron-giu', { classe: 'sc-chevron' })),
        h('ul', null,
          h('li', null, 'Un ciclo sono 3 settimane di fila (settimana tipo 1, 2, 3). Finito il ciclo si ricomincia dalla 1.'),
          h('li', null, 'Le ore extra sono le ore di numero verde fatte in più da chi sostituisce un collega assente. Si contano quando confermi la sostituzione nelle proposte, e si tolgono se la annulli.'),
          h('li', null, 'La rotazione le somma al verde della griglia: chi ne ha fatte di più riceve meno verde nel ciclo dopo.'),
          h('li', null, 'Linee rosse e reception contano già anche le sostituzioni fatte nel ciclo.'))));
    applicaRicerca();
  }

  function dettaglioOperatore(c, lista) {
    document.querySelectorAll('tr.scelta').forEach((r) => r.classList.remove('scelta'));
    document.querySelector(`tr[data-id="${c.operatore_id}"]`)?.classList.add('scelta');
    const nomeTipo = (x) => (x.tipo === 'VERDE' ? `verde ${numIt(x.ore)} h` : x.tipo === 'ROSSO' ? 'linea rossa' : nomeIncarico(x).toLowerCase());
    apriCassetto(c.nome,
      h('div', { class: 'scheda-op-testa' }, avatar(c.nome), h('div', null, h('b', null, c.nome), h('div', { class: 'muto' }, `Ciclo ${ciclo + 1} · ${periodoCiclo(ciclo)}`))),
      h('dl', { class: 'dettagli' },
        h('dt', null, 'Verde in griglia'), h('dd', null, `${numIt(c.verde)} h`),
        h('dt', null, 'Ore extra'), h('dd', null, `${numIt(c.extra)} h`),
        h('dt', null, 'Verde totale'), h('dd', null, h('b', null, `${numIt(c.verde + c.extra)} h`)),
        h('dt', null, 'Linee rosse'), h('dd', null, c.rosso),
        h('dt', null, 'Reception'), h('dd', null, c.reception)),
      h('section', { class: 'blocco-cassetto' }, h('h4', null, 'Sostituzioni fatte nel ciclo'),
        lista.length ? h('ul', { class: 'lista-semplice' }, lista.map((x) => h('li', null, `${dataLunga(x.data)}, ${fasciaEstesa(x.fascia)}: ${nomeTipo(x)}, al posto di ${x.per}`)))
          : h('p', { class: 'aiuto' }, 'Nessuna sostituzione confermata in questo ciclo.')));
  }

  // prima e dopo per ogni persona coinvolta: verde (ore), linee rosse, reception
  function confronto(r) {
    const per = new Map();
    const dati = (id, nome) => {
      if (!per.has(id)) {
        const c = conteggiCiclo.find((x) => x.operatore_id === id) ?? { verde: 0, rosso: 0, reception: 0 };
        per.set(id, { id, nome, prima: { verde: c.verde, rosso: c.rosso, reception: c.reception }, dopo: { verde: c.verde, rosso: c.rosso, reception: c.reception }, cambi: 0 });
      }
      return per.get(id);
    };
    const muovi = (p, c, segno) => {
      if (c.tipo !== 'RECEPTION') p.dopo.verde += segno * (c.ore || 0);
      if (c.tipo === 'VERDE ROSSO') p.dopo.rosso += segno;
      if (c.tipo === 'RECEPTION') p.dopo.reception += segno;
      p.cambi += 1;
    };
    for (const c of r.cambi) { muovi(dati(c.da_id, c.da), c, -1); muovi(dati(c.operatore_id, c.a), c, 1); }
    return [...per.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  }
  const frecciaTesto = (prima, dopo, unita = '') => (prima === dopo ? `${numIt(dopo)}${unita}` : h('span', { class: 'sc-prima-dopo' }, `${numIt(prima)}${unita}`, icona('freccia-destra', { dimensione: 14 }), `${numIt(dopo)}${unita}`));
  const classeDelta = (prima, dopo) => (prima === dopo ? 'muto' : dopo > prima ? 'sc-su' : 'sc-giu');

  const btnProponi = bottone('Calcola la proposta', { classe: 'primario', icona: 'rotazione', azione: async () => {
    btnProponi.disabled = true;
    proposta.replaceChildren(scheletro(3));
    const r = await prova(() => api('POST', '/api/rotazione', { ciclo }));
    btnProponi.disabled = false;
    corrente = null;
    if (!r) { proposta.replaceChildren(); aggiornaPasso3(); return; }
    if (!r.cambi.length) {
      proposta.replaceChildren(avviso('ok', 'Niente da cambiare', 'Con questi conteggi gli incarichi sono già distribuiti in modo equo.'));
      aggiornaPasso3();
      return;
    }
    corrente = r;
    const righe = confronto(r);
    const tab = tabella(['Persona', { t: 'Verde (ore)', num: true }, { t: 'Linee rosse', num: true }, { t: 'Reception', num: true }, { t: 'Incarichi che cambiano', num: true }],
      righe.map((p) => h('tr', null, h('td', null, h('div', { class: 'cella-operatore' }, avatar(p.nome), h('span', { class: 'nome-op' }, p.nome))),
        h('td', { class: `num ${classeDelta(p.prima.verde, p.dopo.verde)}` }, frecciaTesto(p.prima.verde, p.dopo.verde)),
        h('td', { class: `num ${classeDelta(p.prima.rosso, p.dopo.rosso)}` }, frecciaTesto(p.prima.rosso, p.dopo.rosso)),
        h('td', { class: `num ${classeDelta(p.prima.reception, p.dopo.reception)}` }, frecciaTesto(p.prima.reception, p.dopo.reception)),
        h('td', { class: 'num' }, p.cambi))), 'Nessuno.');
    const schede = h('ul', { class: 'elenco' }, righe.map((p) => h('li', null, h('div', { class: 'sc-confronto' },
      h('div', { class: 'sc-confronto-testa' }, avatar(p.nome), h('strong', null, p.nome), h('span', { class: 'sc-sotto' }, `${p.cambi} ${p.cambi === 1 ? 'incarico cambia' : 'incarichi cambiano'}`)),
      h('dl', null,
        h('dt', null, 'Verde'), h('dd', { class: classeDelta(p.prima.verde, p.dopo.verde) }, frecciaTesto(p.prima.verde, p.dopo.verde, ' h')),
        h('dt', null, 'Linee rosse'), h('dd', { class: classeDelta(p.prima.rosso, p.dopo.rosso) }, frecciaTesto(p.prima.rosso, p.dopo.rosso)),
        h('dt', null, 'Reception'), h('dd', { class: classeDelta(p.prima.reception, p.dopo.reception) }, frecciaTesto(p.prima.reception, p.dopo.reception)))))));
    proposta.replaceChildren(
      h('p', { class: 'sc-riassunto' }, `Propongo ${r.cambi.length} ${r.cambi.length === 1 ? 'cambio' : 'cambi'} nelle settimane tipo, che toccano ${righe.length} persone. Le persone cambiano posto, gli incarichi (giorno, fascia, ore) restano quelli.${r.invariati ? ` ${r.invariati === 1 ? "Un altro incarico resta" : `Altri ${r.invariati} incarichi restano`} alla stessa persona.` : ''}`),
      r.scoperti.length ? avviso('attenzione', `${r.scoperti.length} ${r.scoperti.length === 1 ? 'incarico non si riesce' : 'incarichi non si riescono'} a riassegnare`, 'Restano a chi li ha adesso, perché spostarli romperebbe una regola.') : null,
      r.scoperti.length ? h('details', { class: 'sc-dettagli' }, h('summary', null, 'Vedi quali', icona('chevron-giu', { classe: 'sc-chevron' })),
        h('ul', null, r.scoperti.map((x) => h('li', null, `Settimana ${x.settimana}, ${GIORNI[x.giorno].toLowerCase()} ${fasciaEstesa(x.fascia)}: ${nomeIncarico(x)}${x.persona ? ` (resta a ${x.persona})` : ''}. Perché: ${x.motivo}.`)))) : null,
      h('div', { class: 'scheda piatta sc-solo-tabella' }, tab), h('div', { class: 'sc-solo-schede' }, schede),
      h('details', { class: 'sc-dettagli' }, h('summary', null, `Tutti i cambi, uno per uno (${r.cambi.length})`, icona('chevron-giu', { classe: 'sc-chevron' })),
        h('ul', { class: 'sc-lista-cambi' }, r.cambi.map((c) => h('li', null,
          h('strong', null, `Settimana ${c.settimana} · ${GIORNI[c.giorno].toLowerCase()} · ${fasciaEstesa(c.fascia)}`),
          h('span', null, scIncarico(c)), h('span', { class: 'sc-sotto' }, `${c.da} passa l'incarico a ${c.a}`))))));
    aggiornaPasso3();
  } });

  const btnApplica = bottone('Applica la rotazione', { classe: 'primario', icona: 'spunta', disabilitato: true, azione: async () => {
    if (!corrente) return;
    if (!(await conferma(`Applichi i ${corrente.cambi.length} cambi? Le settimane tipo cambiano subito.`, { titolo: 'Applicare la rotazione?', ok: 'Applica la rotazione' }))) return;
    btnApplica.disabled = true;
    const x = await prova(() => api('POST', `/api/rotazione/${corrente.proposta_id}`, { azione: 'accetta' }));
    if (x) { messaggio('Rotazione applicata: le settimane tipo sono cambiate.'); vistaAdmin(); } else btnApplica.disabled = false;
  } });
  const btnScarta = bottone('Non applicare', { disabilitato: true, azione: async () => {
    if (!corrente) return;
    await prova(() => api('POST', `/api/rotazione/${corrente.proposta_id}`, { azione: 'rifiuta' }));
    corrente = null; proposta.replaceChildren(); aggiornaPasso3();
  } });
  const frase3 = h('p', { class: 'sc-sotto' });
  function aggiornaPasso3() {
    btnApplica.disabled = !corrente; btnScarta.disabled = !corrente;
    frase3.textContent = corrente ? 'Non cambia niente finché non premi «Applica la rotazione».' : 'Prima calcola la proposta e controllala.';
  }
  aggiornaPasso3();

  aggiungi(el,
    scPasso(1, 'Scegli il ciclo', 'Per la rotazione scegli il ciclo che sta per finire o è appena finito.',
      campo('Ciclo', scelta), dettaglio),
    scPasso(2, 'Guarda la proposta', 'Il programma ridistribuisce numero verde, linea rossa e reception in modo equo: chi ha lavorato di più riceve meno incarichi nel ciclo dopo. Gli sportelli restano fissi.',
      h('div', { class: 'riga' }, btnProponi), proposta),
    scPasso(3, 'Applica', null, frase3, h('div', { class: 'barra-azioni sc-fissa' }, btnScarta, h('span', { class: 'spazio' }), btnApplica)));
  carica();
}
