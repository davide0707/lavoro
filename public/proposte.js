'use strict';
// coordinamento: proposte del giorno

async function sProposte(el) {
  if (!stato.dataProposte) stato.dataProposte = oggi();
  const out = h('div', { class: 'sc-proposte' });
  const testoGiorno = h('span', { class: 'sc-giorno-testo' });
  const data = h('input', { type: 'date', class: 'sc-data-nascosta', 'aria-label': 'Scegli il giorno', value: stato.dataProposte, onchange: () => vai(data.value) });
  data.addEventListener('click', () => { try { data.showPicker(); } catch { /* il browser apre il calendario da solo */ } });
  const oggiBtn = bottone('Oggi', { classe: 'discreto', azione: () => vai(oggi()) });
  let giro = 0;
  const testa = () => {
    testoGiorno.textContent = dataLunga(data.value);
    oggiBtn.hidden = data.value === oggi();
  };
  const vai = (d) => { if (!d) return; data.value = d; stato.dataProposte = d; testa(); carica(); };
  // frecce: giorno lavorativo precedente / successivo
  const sposta = (n) => { let d = piu(data.value || oggi(), n); for (let i = 0; i < 14 && (giornoDi(d) > 4 || chiuso(d)); i++) d = piu(d, n); vai(d); };
  async function carica() {
    const mio = ++giro;
    out.replaceChildren(scheletro(5));
    let r;
    try { r = await api('GET', `/api/proposte?data=${data.value}`); } catch (e) {
      if (mio !== giro) return;
      out.replaceChildren(e.codice === 'GIORNO_NON_LAVORATIVO'
        ? statoVuoto({ icona: 'calendario', titolo: 'Sabato e domenica non si lavora', testo: 'Scegli un giorno da lunedì a venerdì.', azioni: [bottone('Vai al prossimo giorno di lavoro', { classe: 'primario', azione: () => sposta(1) })] })
        : statoVuoto({ icona: 'errore-cerchio', titolo: 'Non riesco a calcolare le proposte', testo: e.message, azioni: [bottone('Riprova', { icona: 'aggiorna', azione: carica })] }));
      return;
    }
    if (mio !== giro) return;
    out.replaceChildren(...vistaProposte(r));
  }
  testa();
  el.append(h('div', { class: 'sc-navigatore' },
    bottone('Giorno precedente', { icona: 'chevron-sinistra', soloIcona: true, classe: 'discreto', azione: () => sposta(-1) }),
    h('label', { class: 'sc-giorno-scelto' }, testoGiorno, icona('calendario'), data),
    bottone('Giorno successivo', { icona: 'chevron-destra', soloIcona: true, classe: 'discreto', azione: () => sposta(1) }),
    oggiBtn), out);
  carica();
}

function vistaProposte(r) {
  const nodi = [];
  if (r.chiuso) return [statoVuoto({ icona: 'calendario-x', titolo: 'Ufficio chiuso', testo: `${r.chiuso}: in questo giorno non c'è niente da coprire.` })];
  if (r.voci.length) {
    const btn = bottone('Conferma', { classe: 'primario', azione: async () => {
      const voci = carte.map((c) => c.decisione()).filter(Boolean);
      if (!voci.length) return;
      btn.disabled = true;
      const x = await prova(() => api('POST', `/api/proposte/${r.proposta_id}`, { azione: 'conferma', voci }));
      if (x) {
        const base = `Fatto: ${x.decise} ${x.decise === 1 ? 'decisione registrata' : 'decisioni registrate'}`;
        // chi sostituisce trova l'avviso nel sito; chi non ha ancora l'accesso lo deve avvisare il coordinamento
        if (x.senza_accesso?.length) messaggio(`${base}. Non hanno ancora l'accesso al sito, avvisali tu: ${x.senza_accesso.join(', ')}`, false, 12000);
        else messaggio(`${base}. Ho avvisato chi sostituisce: troverà l'incarico tra i suoi avvisi.`, false, 5000);
        await vistaAdmin();
      } else btn.disabled = false;
    } });
    const riepilogo = h('span', { class: 'sc-barra-testo' });
    const aggiorna = () => {
      const stati = carte.map((c) => c.stato());
      const n = stati.filter((s) => s === 'pronta' || s === 'scoperto').length;
      const errori = stati.includes('errore');
      const restano = r.voci.length - n;
      btn.disabled = !n || errori;
      btn.textContent = n ? `Conferma ${n} ${n === 1 ? 'decisione' : 'decisioni'}` : 'Conferma';
      riepilogo.className = `sc-barra-testo${errori ? ' sc-errore' : ''}`;
      riepilogo.textContent = errori ? 'Correggi le voci segnate in rosso.'
        : restano ? `${restano} ${restano === 1 ? 'resta' : 'restano'} da decidere: ${restano === 1 ? 'rimane' : 'rimangono'} tra gli avvisi.` : 'Hai deciso tutto per questo giorno.';
    };
    const carte = r.voci.map((v, i) => cartaVoce(v, i, r, aggiorna));
    // un gruppo per persona assente
    const persone = new Map();
    carte.forEach((c, i) => { const v = r.voci[i]; if (!persone.has(v.assente)) persone.set(v.assente, { v, carte: [] }); persone.get(v.assente).carte.push(c); });
    nodi.push(h('div', { class: 'sezione-testa' },
      h('h2', { class: 'sezione-titolo' }, `Da decidere (${r.voci.length})`),
      bottone('Usa le scelte consigliate', { icona: 'lampadina', classe: 'piccolo', azione: () => {
        const n = carte.filter((c) => c.usaMigliore()).length;
        messaggio(n ? `Ho messo la scelta consigliata in ${n} ${n === 1 ? 'voce' : 'voci'}: controlla e conferma.` : 'Nessuna scelta possibile: nessuno è libero.', !n);
      } })),
    [...persone.values()].map(({ v, carte: cs }) => h('section', { class: 'sc-persona', 'aria-label': `Incarichi lasciati da ${v.assente}` },
      h('div', { class: 'sc-persona-testa' }, avatar(v.assente), h('div', null, h('strong', null, v.assente), h('span', { class: 'sc-sotto' }, `Assente: ${SC_QUANDO_FRASE[v.tipo_assenza] ?? 'tutto il giorno'}`))),
      h('div', { class: 'sc-elenco-voci' }, cs.map((c) => c.el)))),
    h('div', { class: 'barra-azioni sc-fissa' }, riepilogo, h('span', { class: 'spazio' }), btn));
    aggiorna();
  } else {
    nodi.push(statoVuoto({ icona: 'ok-cerchio', titolo: 'Niente da decidere',
      testo: r.decise.length ? 'Tutti gli incarichi scoperti di questo giorno sono già stati decisi.' : 'In questo giorno nessuna assenza lascia incarichi da coprire.' }));
  }
  if (r.decise.length) {
    // accanto a ogni sostituto: ha visto l'avviso nella sua pagina?
    const AVVISO = { visto: ['ok', 'Ha visto l\'avviso', 'spunta'], non_visto: ['attesa', 'Avviso non ancora visto', 'orologio'], senza_accesso: ['no', 'Avvisalo tu: non ha l\'accesso', 'allerta'] };
    const sostituto = (s) => h('span', { class: 'sc-sostituto' }, `${s.nome}${s.tipo === 'VERDE' ? ` · ${numIt(s.ore)} h di verde` : s.tipo === 'ROSSO' ? ' · linea rossa' : ''}`,
      AVVISO[s.avviso] ? badge(...AVVISO[s.avviso]) : null);
    nodi.push(h('section', { class: 'sezione sc-decise' },
      h('div', { class: 'sezione-testa' }, h('h2', { class: 'sezione-titolo' }, `Già decise (${r.decise.length})`)),
      h('ul', { class: 'elenco' }, r.decise.map((c) => voceElenco({ inizio: avatar(c.assente), titolo: `${c.assente} · ${fasciaEstesa(c.fascia)}`,
        sotto: [h('span', { class: 'sc-riga' }, scIncarico(c)),
          c.esito === 'scoperto' ? h('span', { class: 'sc-riga' }, 'Lasciato scoperto') : h('span', { class: 'sc-riga' }, 'Sostituito da ', c.sostituti.map((s) => sostituto(s)))],
        fine: h('button', { type: 'button', 'aria-label': `Annulla la decisione su ${c.assente}, ${fasciaEstesa(c.fascia)}`, onclick: async () => {
          if (!(await conferma(`Annulli la decisione su ${c.assente} (${fasciaEstesa(c.fascia)})? Le sostituzioni vengono tolte e l'incarico torna da decidere.`, { titolo: 'Annullare la decisione?', ok: 'Annulla la decisione', annulla: 'Non annullare', pericolo: true }))) return;
          const x = await prova(() => api('DELETE', `/api/coperture/${c.id}`));
          if (x) { messaggio('Decisione annullata: l\'incarico è tornato da decidere.'); vistaAdmin(); }
        } }, 'Annulla') })))));
  }
  return nodi;
}

// una voce da decidere: chi sostituisce (proposta del programma, modificabile), lasciare scoperto o decidere dopo
function cartaVoce(v, i, r, onChange) {
  const presenti = r.presenti[v.fascia];
  const occupati = new Set(r.occupati[v.fascia]);
  const carico = (id) => r.carico_verde[id] ?? 0;
  const tetto = r.tetto_ore_verde;
  const minimo = r.minimo_ore_verde ?? 1.5;
  const haVerde = v.tipo === 'VERDE' || v.tipo === 'VERDE ROSSO';
  const haPersona = v.tipo !== 'VERDE';
  const proposti = (v.candidato ? [v.candidato, ...(v.alternative || [])] : v.consigli || []).map((c) => c.operatore_id);
  const nomeDi = (id) => presenti.find((o) => o.id === id)?.nome ?? nomeOp(id);
  // classifica del programma: la prima persona libera è la migliore scelta
  const classifica = v.classifica || [];
  const migliore = classifica.find((c) => c.libero) ?? null;
  const cosa = { 'VERDE ROSSO': 'la linea rossa', RECEPTION: 'la reception', SPORTELLO: `lo sportello ${v.etichetta || ''}`.trim(), ALTRO: 'l\'incarico' }[v.tipo];

  // persona per rosso, reception, sportello e altro: prima quelli proposti dal programma, poi gli altri presenti
  let persona = null;
  if (haPersona) {
    const opz = (o) => h('option', { value: o.id }, `${o.nome}${o.id === migliore?.operatore_id ? ' · consigliata' : ''}${occupati.has(o.id) ? ' · ha già un incarico' : ''}`);
    const consigliati = proposti.map((id) => presenti.find((o) => o.id === id)).filter(Boolean);
    persona = h('select', { 'aria-label': `Chi prende ${cosa}` },
      h('option', { value: '' }, 'Scegli chi'),
      consigliati.length ? h('optgroup', { label: 'Consigliati' }, consigliati.map(opz)) : null,
      h('optgroup', { label: 'Altri presenti' }, presenti.filter((o) => !proposti.includes(o.id)).map(opz)));
    persona.value = v.candidato ? String(v.candidato.operatore_id) : '';
    // la linea rossa e le sue ore di verde vanno insieme: se le ore erano tutte alla stessa persona, seguono la nuova scelta
    let ultimaPersona = v.candidato?.operatore_id ?? null;
    persona.addEventListener('change', () => {
      if (persona.value) modo = 'sostituisci';
      const solaRiga = righe.children.length === 1 ? righe.children[0] : null;
      if (v.tipo === 'VERDE ROSSO' && persona.value && solaRiga && ultimaPersona !== null && solaRiga.leggi().operatore_id === ultimaPersona) solaRiga.sel.value = persona.value;
      ultimaPersona = persona.value ? Number(persona.value) : null;
      cambia();
    });
  }

  // verde: righe persona + ore, a partire dalla divisione proposta dal programma
  const righe = h('div', { class: 'sc-righe-verde' });
  const totale = h('div', { class: 'sc-totale-verde' });
  function rigaVerde(opId, ore) {
    const ordinati = [...presenti].sort((a, b) => carico(a.id) - carico(b.id));
    const sel = h('select', { 'aria-label': 'Chi fa le ore di verde' }, ordinati.map((o) => h('option', { value: o.id }, `${o.nome} · ${numIt(carico(o.id))} h in settimana`)));
    const giaDentro = new Set([...righe.children].map((rg) => rg.leggi().operatore_id));
    sel.value = String(opId ?? (ordinati.find((o) => !giaDentro.has(o.id)) ?? presenti[0])?.id ?? '');
    const inp = h('input', { type: 'number', min: '0.5', step: '0.5', value: ore, 'aria-label': 'Ore', inputmode: 'decimal' });
    const nota = h('span', { class: 'sc-nota-riga' });
    const riga = h('div', { class: 'sc-riga-verde' }, sel, h('span', { class: 'sc-ore' }, inp, h('span', null, 'h')),
      bottone('Togli questa persona', { icona: 'chiudi', soloIcona: true, classe: 'discreto', azione: () => { riga.remove(); modo = 'sostituisci'; cambia(); } }), nota);
    riga.leggi = () => ({ operatore_id: Number(sel.value), ore: Number(inp.value) });
    riga.sel = sel; riga.nota = nota;
    sel.addEventListener('change', () => { modo = 'sostituisci'; cambia(); });
    inp.addEventListener('input', () => { modo = 'sostituisci'; cambia(); });
    return riga;
  }
  const metti = (assegnazioni) => righe.replaceChildren(...assegnazioni.map((a) => rigaVerde(a.operatore_id, a.ore)));
  const proposta = haVerde ? v.verde.entro_tetto.assegnazioni : [];
  // giretto: chi restituisce ore all'assente
  const restituisce = new Map([...proposta, ...(v.verde?.oltre_tetto?.assegnazioni ?? [])].filter((a) => a.restituisce).map((a) => [a.operatore_id, a.restituisce]));
  const stessaProposta = () => {
    const ora = [...righe.children].map((rg) => rg.leggi());
    return ora.length === proposta.length && ora.every((x, k) => x.operatore_id === proposta[k].operatore_id && x.ore === proposta[k].ore);
  };
  let oltre = null;
  if (haVerde) {
    metti(proposta);
    if (v.verde.oltre_tetto) {
      oltre = interruttore('Copri tutte le ore, anche oltre il limite', { acceso: false,
        aiuto: v.verde.oltre_tetto.assegnazioni.map((a) => `${nomeDi(a.operatore_id)} ${numIt(a.ore)} h`).join(', '),
        cambia: (si) => { metti(si ? v.verde.oltre_tetto.assegnazioni : proposta); modo = 'sostituisci'; cambia(); } });
    }
  }

  let modo = (haVerde && proposta.length) || persona?.value ? 'sostituisci' : 'dopo';
  const bottoni = [['sostituisci', 'Sostituisci'], ['scoperto', v.tipo === 'SPORTELLO' ? 'Lascia chiuso' : 'Lascia scoperto'], ['dopo', 'Decidi dopo']].map(([k, t]) =>
    h('button', { type: 'button', 'aria-pressed': 'false', 'data-k': k, onclick: () => { modo = k; cambia(); } }, t));
  const segmenti = h('div', { class: 'segmentato largo', role: 'group', 'aria-label': 'Cosa fai' }, bottoni);
  const corpo = h('div', { class: 'sc-corpo-voce' });
  const note = h('div', { class: 'sc-note' });
  const statoNodo = h('span', { class: 'sc-stato-voce' });
  const sugg = h('div', { class: 'sc-sugg' });

  const spiega = {
    VERDE: v.ore
      ? `Da coprire: ${numIt(v.ore)} h di numero verde, a pezzi da ${numIt(minimo)} h o da ${numIt(minimo * 2)} h. Nessuno supera ${numIt(tetto)} h di verde a settimana.${Math.round(v.ore * 2) % Math.round(minimo * 2) ? ' Le ore che avanzano le prende una persona sola.' : ''}`
      : 'Nella griglia questo verde non ha ore indicate: scegli tu chi lo fa e per quante ore, oppure lascialo scoperto.',
    'VERDE ROSSO': `${v.ore ? `Da coprire: ${numIt(v.ore)} h di verde` : 'Ore di verde non indicate nella griglia'}, più la linea rossa. La linea rossa non si divide: la prende una sola persona, con le sue ore di verde.`,
    RECEPTION: 'Il programma propone chi ha fatto meno reception in questo ciclo.',
    SPORTELLO: 'Per gli sportelli decidi tu: ti indico la scelta migliore e perché. Oppure lascialo chiuso.',
    ALTRO: 'Scegli tu chi lo sostituisce, oppure lascialo scoperto.',
  }[v.tipo];
  const sezVerde = haVerde ? h('div', { class: 'sc-parte' },
    h('div', { class: 'sc-parte-titolo' }, v.ore ? `Chi fa le ${numIt(v.ore)} h di verde` : 'Chi fa il verde, e per quante ore'),
    righe, totale,
    h('div', { class: 'riga' }, bottone('Aggiungi una persona', { icona: 'piu', classe: 'piccolo', azione: () => { righe.append(rigaVerde(null, 0.5)); modo = 'sostituisci'; cambia(); } }),
      v.tipo === 'VERDE' && proposta.length ? bottone('Usa la divisione consigliata', { icona: 'lampadina', classe: 'piccolo discreto', azione: () => { metti(proposta); modo = 'sostituisci'; cambia(); } }) : null),
    oltre) : null;
  const chi = { 'VERDE ROSSO': 'Chi prende la linea rossa', RECEPTION: 'Chi prende la reception', SPORTELLO: `Chi va allo sportello ${v.etichetta || ''}`.trim(), ALTRO: 'Chi lo sostituisce' }[v.tipo];
  const sezPersona = haPersona ? h('div', { class: 'sc-parte' }, h('div', { class: 'sc-parte-titolo' }, chi), persona, sugg) : null;

  const el = h('section', { class: 'scheda compatta sc-voce', 'aria-label': `${v.assente}, ${fasciaEstesa(v.fascia)}, ${nomeIncarico(v)}` },
    h('header', { class: 'sc-voce-testa' }, h('div', { class: 'sc-voce-cosa' }, scIncarico(v), h('span', { class: 'sc-sotto' }, fasciaEstesa(v.fascia))), statoNodo),
    h('p', { class: 'sc-sotto sc-spiega' }, spiega), segmenti, corpo, note);

  let errore = false;
  let stat = 'dopo';
  // chi è consigliato e perché; un tasto per sceglierlo se non è già scelto
  function disegnaSugg() {
    if (!haPersona) return;
    const scelto = persona.value ? classifica.find((c) => String(c.operatore_id) === persona.value) : null;
    const righeS = [];
    if (migliore) {
      const giaScelta = modo === 'sostituisci' && persona.value === String(migliore.operatore_id);
      righeS.push(h('div', { class: 'sc-sugg-riga' },
        h('div', null, h('strong', null, giaScelta ? `Scelta consigliata: ${migliore.nome}` : `Consigliata: ${migliore.nome}`), h('span', { class: 'sc-sotto' }, migliore.motivi.join(' · '))),
        giaScelta ? badge('ok', 'Scelta', 'spunta') : bottone('Scegli', { classe: 'piccolo', azione: () => { persona.value = String(migliore.operatore_id); persona.dispatchEvent(new Event('change')); } })));
    } else if (classifica.length) righeS.push(h('p', { class: 'sc-sotto' }, 'Nessuno è libero in questa fascia: chi è in elenco ha già un incarico.'));
    if (scelto && scelto !== migliore && modo === 'sostituisci') righeS.push(h('p', { class: 'sc-sotto' }, `${scelto.nome}: ${scelto.motivi.join(' · ')}`));
    sugg.replaceChildren(...righeS);
  }
  function cambia() {
    for (const b of bottoni) b.setAttribute('aria-pressed', String(b.dataset.k === modo));
    errore = false;
    note.replaceChildren();
    const avvisi = [];
    const errori = [];
    if (modo === 'dopo') corpo.replaceChildren(sezPersona && !persona.value ? sezPersona : h('p', { class: 'sc-sotto' }, 'Non cambia niente: l\'incarico resta tra gli avvisi finché non decidi.'));
    else if (modo === 'scoperto') corpo.replaceChildren(h('p', { class: 'sc-sotto' }, v.tipo === 'SPORTELLO' ? 'Con «Conferma» lo sportello resta chiuso e l\'avviso sparisce.' : 'Con «Conferma» l\'incarico resta scoperto (lo hai deciso tu) e l\'avviso sparisce.'));
    else corpo.replaceChildren(sezVerde, sezPersona);
    if (modo === 'sostituisci') {
      let parti = 0;
      if (haVerde) {
        const lette = [...righe.children].map((rg) => ({ rg, ...rg.leggi() }));
        let tot = 0;
        const viste = new Set();
        for (const x of lette) {
          x.rg.nota.textContent = ''; x.rg.nota.classList.remove('info');
          x.rg.classList.remove('sc-errata');
          if (!(x.ore > 0) || Math.abs(Math.round(x.ore * 2) / 2 - x.ore) > 1e-9) { errore = true; x.rg.classList.add('sc-errata'); x.rg.nota.textContent = 'Scrivi le ore a mezz\'ora: 0,5 · 1 · 1,5 …'; continue; }
          if (viste.has(x.operatore_id)) { errore = true; x.rg.classList.add('sc-errata'); x.rg.nota.textContent = 'Questa persona è già nell\'elenco.'; continue; }
          viste.add(x.operatore_id);
          tot += x.ore; parti += 1;
          const dopo = carico(x.operatore_id) + x.ore;
          if (dopo > tetto) x.rg.nota.textContent = `Supera il limite: arriva a ${numIt(dopo)} h in settimana.`;
          else if (restituisce.has(x.operatore_id)) {
            x.rg.nota.textContent = `Restituisce ${numIt(restituisce.get(x.operatore_id))} h a ${v.assente} (giretto).`;
            x.rg.nota.classList.add('info');
          }
          else if (v.tipo === 'VERDE' && x.ore !== minimo && x.ore !== minimo * 2 && !proposta.some((a) => a.operatore_id === x.operatore_id && a.ore === x.ore)) x.rg.nota.textContent = `Di solito ${numIt(minimo)} h o ${numIt(minimo * 2)} h.`;
        }
        if (v.tipo === 'VERDE ROSSO' && persona?.value && lette.some((x) => x.ore > 0 && x.operatore_id !== Number(persona.value))) avvisi.push('Le ore di verde vanno a una persona diversa da chi prende la linea rossa: di solito si danno insieme.');
        const manca = v.ore ? v.ore - tot : 0;
        totale.replaceChildren(badge(manca > 1e-9 ? 'attesa' : 'ok', v.ore ? `${numIt(tot)} h su ${numIt(v.ore)} h` : `${numIt(tot)} h`, manca > 1e-9 ? 'orologio' : 'spunta'),
          manca > 1e-9 ? h('span', { class: 'sc-sotto' }, `Restano ${numIt(manca)} h: da decidere a mano.`) : null);
        if (v.ore && tot > v.ore + 1e-9) { errore = true; errori.push(`Hai assegnato ${numIt(tot)} h, ne servono ${numIt(v.ore)}.`); }
        if (v.tipo === 'VERDE' && !stessaProposta() && proposta.length) avvisi.push('Hai cambiato la divisione consigliata.');
      }
      if (persona?.value) parti += 1;
      else if (v.tipo === 'VERDE ROSSO') avvisi.push('La linea rossa resta scoperta: scegli chi la prende.');
      if (errore && !errori.length) errori.push('Controlla le righe segnate in rosso.');
      if (!errore && !parti) avvisi.push('Scegli almeno una persona, oppure «Lascia scoperto» o «Decidi dopo».');
      stat = errore ? 'errore' : parti ? 'pronta' : 'dopo';
    } else stat = modo === 'scoperto' ? 'scoperto' : 'dopo';
    disegnaSugg();
    note.replaceChildren(...errori.map((t) => h('p', { class: 'sc-nota-errore' }, icona('allerta'), t)), ...avvisi.map((t) => h('p', { class: 'sc-nota-attenzione' }, icona('allerta'), t)));
    statoNodo.replaceChildren({ errore: badge('no', 'Da correggere', 'allerta'), pronta: badge('ok', 'Pronta', 'spunta'), scoperto: badge('neutro', 'Resta scoperto', 'chiudi'), dopo: badge('attesa', 'Da decidere', 'orologio') }[stat]);
    onChange();
  }

  const decisione = () => {
    if (modo === 'dopo' || errore) return null;
    if (modo === 'scoperto') return { indice: i, scoperto: true };
    const verde = haVerde ? [...righe.children].map((rg) => rg.leggi()).filter((x) => x.ore > 0) : [];
    const p = persona?.value ? Number(persona.value) : null;
    return verde.length || p ? { indice: i, verde, persona: p } : null;
  };
  // primo calcolo senza avvisare la pagina, che non è ancora pronta
  const avvisa = onChange;
  onChange = () => {};
  cambia();
  onChange = avvisa;
  const usaMigliore = () => {
    let fatto = false;
    if (haVerde && proposta.length) {
      metti(proposta);
      const casella = oltre?.querySelector('input');
      if (casella) casella.checked = false;
      fatto = true;
    }
    if (haPersona && migliore) { persona.value = String(migliore.operatore_id); fatto = true; }
    if (fatto) modo = 'sostituisci';
    cambia();
    return fatto;
  };
  return { el, decisione, errore: () => errore, usaMigliore, stato: () => stat };
}
