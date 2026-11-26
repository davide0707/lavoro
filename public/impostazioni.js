'use strict';
// coordinamento: impostazioni, copie di sicurezza, giorni di chiusura

// impostazioni raggruppate: ogni gruppo è una sezione che si apre da sola. Ogni voce ha una frase corta e, a scomparsa, la spiegazione completa
const persone = (x) => (x === 1 ? 'persona' : 'persone');
const turni = (x) => (x === 1 ? 'turno' : 'turni');
const GRUPPI_IMPOSTAZIONI = [
  { chiave: 'assenze', gruppo: 'Assenze', icona: 'calendario-x', voci: [
    { k: 'massimale_assenti', breve: 'Massimo di assenti', titolo: 'Quante persone possono mancare insieme', unita: persone, passo: 1, min: 0, max: 50, intero: true,
      frase: 'Si conta la mattina e il pomeriggio separatamente. Raggiunto il massimo, le nuove richieste aspettano la decisione del coordinamento.',
      descr: 'Chi è assente tutto il giorno conta in tutte e due le fasce. Raggiunto il massimo, l\'operatore non può più segnarsi assente da solo: la richiesta arriva al coordinamento, in «Richieste», che decide.' },
  ] },
  { chiave: 'verde', gruppo: 'Numero verde', icona: 'orologio', voci: [
    { k: 'tetto_ore_verde', breve: 'Ore di verde a testa', titolo: 'Massimo di ore di numero verde a testa, in una settimana', unita: () => 'ore', passo: 0.5, min: 0.5, max: 40,
      frase: 'Quando qualcuno è assente, il programma divide le sue ore tra i presenti senza superare questo limite.',
      descr: 'Se nella griglia superi il limite, il programma ti chiede conferma prima di salvare.' },
    { k: 'ore_minime_verde', breve: 'Ore minime a persona', titolo: 'Pezzo di verde per chi sostituisce: queste ore, o il doppio', unita: () => 'ore', passo: 0.5, min: 0.5, max: 40,
      frase: 'Chi sostituisce un assente prende un pezzo di queste ore o del doppio, mai meno.',
      descr: 'Con 1,5: pezzi da 1,5 o da 3 ore (se chi è assente faceva 3 ore, una persona ne prende 1,5 e un\'altra 1,5, non mezz\'ora a sei persone). Le ore che non fanno un pezzo intero, per esempio la mezz\'ora di 2 ore, le decidi tu. La linea rossa non si divide mai: va con le sue ore a una persona sola.' },
  ] },
  { chiave: 'settimana', gruppo: 'Obiettivi della settimana', icona: 'griglia', voci: [
    { k: 'ore_verde_settimanali', breve: 'Ore di verde a settimana', titolo: 'Ore di numero verde in una settimana (tutto l\'ufficio)', unita: () => 'ore', passo: 0.5, min: 0, max: 200, conta: 'verde',
      frase: 'Le ore di tutti gli operatori insieme, comprese quelle con la linea rossa.',
      descr: 'Servono come controllo: il programma confronta ogni settimana tipo della griglia con questi numeri e ti segnala le differenze. Tocca una settimana per aprirla nella griglia.' },
    { k: 'rosso_settimanali', breve: 'Linee rosse a settimana', titolo: 'Linee rosse in una settimana', unita: turni, passo: 1, min: 0, max: 50, intero: true, conta: 'rosso',
      frase: 'Quante volte in una settimana tipo ci deve essere la linea rossa.',
      descr: 'Sono le caselle «verde + linea rossa» (VR) della settimana tipo. Con 5 c\'è una linea rossa ogni mattina e il programma ti segnala le mattine che ne sono senza.' },
    { k: 'reception_settimanali', breve: 'Reception a settimana', titolo: 'Reception in una settimana', unita: turni, passo: 1, min: 0, max: 50, intero: true, conta: 'reception',
      frase: 'Quante volte in una settimana tipo ci deve essere la reception.',
      descr: 'Sono le caselle di reception (REC) della settimana tipo.' },
  ] },
  { chiave: 'ciclo', gruppo: 'Ciclo delle 3 settimane', icona: 'rotazione', voci: [
    { k: 'ancora_ciclo', breve: 'Inizio del ciclo', titolo: 'Lunedì da cui parte la settimana tipo 1', data: true,
      frase: 'Le settimane tipo si ripetono sempre nello stesso ordine: 1, 2, 3 e poi di nuovo 1.',
      descr: 'Cambialo solo se in ufficio il ciclo riparte da capo: cambia quale settimana tipo vale per ogni giorno.' },
  ] },
];
const VOCI_IMPOSTAZIONI = GRUPPI_IMPOSTAZIONI.flatMap((g) => g.voci);
const valoreTxt = (v, x) => (v.data ? dataFrase(x) : `${numIt(x)} ${v.unita(x)}`);
function erroreImpostazione(v, x) {
  if (v.data) return !isoValida(x) ? 'Scegli una data' : giornoDi(x) !== 0 ? 'Deve essere un lunedì' : '';
  if (!Number.isFinite(x)) return 'Scrivi un numero positivo, senza lettere né segni (per esempio 3)';
  if (v.intero && !Number.isInteger(x)) return 'Serve un numero intero, senza virgola';
  if (!v.intero && !mezzeOre(x)) return 'Usa le mezz\'ore (per esempio 2,5)';
  if (x < v.min || x > v.max) return `Deve essere tra ${numIt(v.min)} e ${numIt(v.max)}`;
  return '';
}
const ICONE_EFFETTO = { ok: 'ok-cerchio', info: 'info', attenzione: 'allerta' };

async function sImpostazioni(el) {
  el.classList.add('piatto');
  const salvato = { ...stato.imp };
  const valori = { ...stato.imp };
  const note = {}; // spiegazioni provvisorie, per esempio la data spostata al lunedì
  const [griglie, assenze, registro, chiusure] = await Promise.all([
    Promise.all([1, 2, 3].map((n) => api('GET', `/api/griglia/${n}`).catch(() => []))),
    api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 60)}`).catch(() => []),
    api('GET', '/api/registro').catch(() => []),
    api('GET', `/api/chiusure?da=${oggi()}&a=${piu(oggi(), 365)}`).catch(() => []),
  ]);
  const nomeDi = (id) => stato.operatori.find((o) => o.id === id)?.nome ?? `operatore ${id}`;
  // cosa c'è davvero nella griglia, settimana tipo per settimana tipo
  const eVerde = (c) => c.tipo === 'VERDE' || c.tipo === 'VERDE ROSSO';
  const totali = griglie.map((g) => ({
    verde: g.filter(eVerde).reduce((s, c) => s + (c.ore || 0), 0),
    rosso: g.filter((c) => c.tipo === 'VERDE ROSSO').length,
    reception: g.filter((c) => c.tipo === 'RECEPTION').length,
  }));
  const oreTesta = griglie.flatMap((g, i) => {
    const m = new Map();
    for (const c of g.filter(eVerde)) m.set(c.operatore_id, (m.get(c.operatore_id) || 0) + (c.ore || 0));
    return [...m].map(([id, ore]) => ({ settimana: i + 1, id, ore }));
  });
  const maxTesta = Math.max(0, ...oreTesta.map((x) => x.ore));
  // assenti per fascia nei prossimi 2 mesi (solo assenze già segnate)
  const perFascia = new Map();
  for (const a of assenze.filter((x) => x.stato === 'approvata')) {
    for (const f of fasceAssenza(a.tipo)) {
      const k = `${a.data}|${f}`;
      if (!perFascia.has(k)) perFascia.set(k, new Set());
      perFascia.get(k).add(a.operatore_id);
    }
  }
  const fasce = [...perFascia].map(([k, s]) => ({ data: k.slice(0, 10), f: k.slice(11), n: s.size })).sort((a, b) => b.n - a.n || a.data.localeCompare(b.data));
  const quando = (x) => `${dataFrase(x.data)} ${fasciaEstesa(x.f)}`;

  // ogni effetto dice [tipo, contenuto]: tipo = ok (tutto a posto), info (spiegazione), attenzione (c'è qualcosa da sapere)
  const effetti = {
    massimale_assenti: (x) => {
      const regola = x === 0 ? 'Con 0 nessuno può segnarsi assente da solo: ogni richiesta arriva al coordinamento.'
        : `Con ${x}: quando in una fascia ci sono già ${x} ${x === 1 ? 'assente' : 'assenti'}, dalla ${x + 1}ª persona in poi la richiesta arriva al coordinamento.`;
      const oltre = fasce.filter((y) => y.n > x);
      if (oltre.length) {
        return ['attenzione', `${regola} Attenzione: nei prossimi 2 mesi ${oltre.length === 1 ? 'c\'è già 1 fascia' : `ci sono già ${oltre.length} fasce`} con più di ${x} ${x === 1 ? 'assente' : 'assenti'} (per esempio ${quando(oltre[0])}: ${oltre[0].n}). Quelle assenze restano valide.`];
      }
      const piena = fasce.length ? `Nei prossimi 2 mesi la fascia più piena ha ${fasce[0].n} ${fasce[0].n === 1 ? 'assente' : 'assenti'} (${quando(fasce[0])}).` : 'Nei prossimi 2 mesi non ci sono assenze segnate.';
      return ['info', `${regola} ${piena} Operatori attivi: ${stato.operatori.length}.`];
    },
    tetto_ore_verde: (x) => {
      const oltre = oreTesta.filter((y) => y.ore > x).sort((a, b) => b.ore - a.ore);
      if (!oltre.length) return ['ok', `Nella griglia nessuno supera ${numIt(x)} ore in nessuna settimana tipo${maxTesta ? ` (il massimo oggi è ${numIt(maxTesta)} ore)` : ''}.`];
      const nomi = oltre.slice(0, 4).map((y) => `${nomeDi(y.id)} ${numIt(y.ore)} ore nella settimana ${y.settimana}`).join(', ');
      return ['attenzione', `Nella griglia ${oltre.length === 1 ? '1 caso supera' : `${oltre.length} casi superano`} ${numIt(x)} ore: ${nomi}${oltre.length > 4 ? ` e altri ${oltre.length - 4}` : ''}. La griglia non cambia da sola: il limite vale per le prossime modifiche e per dividere le ore di chi è assente.`];
    },
    ore_minime_verde: (x) => {
      // un esempio con 3 ore da coprire, come lo calcola il programma: pezzi interi da x ore, quello che avanza resta da decidere
      const pezzi = Math.floor(6 / Math.round(x * 2));
      const avanzo = (6 - pezzi * Math.round(x * 2)) / 2;
      const esempio = pezzi ? `3 ore diventano ${pezzi} ${pezzi === 1 ? 'pezzo' : 'pezzi'} da ${numIt(x)} ore${avanzo ? ` e ${numIt(avanzo)} ore che scegli tu` : ''}` : '3 ore non fanno nemmeno un pezzo, le scegli tu';
      const regola = `Con ${numIt(x)} ore i pezzi sono da ${numIt(x)} o da ${numIt(x * 2)} ore.`;
      if (x > salvato.tetto_ore_verde) return ['attenzione', `${regola} ${esempio}. Attenzione: un pezzo è più grande del limite di ${numIt(salvato.tetto_ore_verde)} ore a testa, quindi le ore andrebbero quasi sempre oltre il limite.`];
      return ['info', `${regola} Esempio: ${esempio}.`];
    },
    ancora_ciclo: (x) => {
      const lun = lunedi(oggi());
      const ora = tipoSettimana(lun, salvato.ancora_ciclo), dopo = tipoSettimana(lun, x);
      const chips = h('div', { class: 'pe-settimane' }, [-1, 0, 1, 2, 3, 4].map((k) => piu(lun, 7 * k)).map((s) => h('span', { class: `pe-chip${s === lun ? ' attuale' : ''}` },
        `${dataBreve(s)}: settimana ${tipoSettimana(s, x)}${s === lun ? ' (questa)' : ''}`)));
      if (x === salvato.ancora_ciclo) return ['info', [h('div', null, `Questa settimana (dal ${dataFrase(lun)}) è la settimana tipo ${ora}. Così vanno le prossime:`), chips]];
      return ['attenzione', [h('div', null, ora === dopo ? `Questa settimana resta la settimana tipo ${dopo}.`
        : `Attenzione: questa settimana diventerebbe la settimana tipo ${dopo} (ora è la ${ora}). Cambia quale griglia vale per ogni giorno, anche per le sostituzioni già decise.`), chips]];
    },
  };
  // obiettivi settimanali: li confronto con le tre settimane tipo della griglia
  const controlloSettimane = (v, x) => {
    const u = v.conta === 'verde' ? ' ore' : '';
    const diff = (t) => Math.round((t[v.conta] - x) * 2) / 2;
    const diverse = totali.filter((t) => diff(t) !== 0).length;
    return [diverse ? 'attenzione' : 'ok', [
      h('div', null, diverse ? `${diverse === 1 ? '1 settimana tipo non corrisponde' : `${diverse} settimane tipo non corrispondono`}: controlla la griglia.` : 'Tutte e tre le settimane tipo della griglia corrispondono.'),
      h('div', { class: 'pe-settimane' }, totali.map((t, i) => {
        const d = diff(t);
        return h('button', { type: 'button', class: `pe-chip pe-chip-tasto${d === 0 ? '' : ' diversa'}`, title: 'Apri questa settimana nella griglia',
          onclick: () => { settimanaGriglia = i + 1; stato.cambiamenti = false; apri('griglia'); } },
        `Settimana ${i + 1}: ${numIt(t[v.conta])}${u}`, d === 0 ? icona('spunta') : ` (${numIt(Math.abs(d))}${u} ${d > 0 ? 'in più' : 'in meno'})`);
      })),
    ]];
  };

  const aggiornatori = [];
  const voce = (v) => {
    const id = `imp-${v.k}`;
    const errore = h('div', { class: 'campo-errore', id: `${id}-errore`, role: 'alert' });
    const effetto = h('div', { class: 'pe-effetto-box', 'aria-live': 'polite' });
    const prima = h('p', { class: 'pe-salvato' });
    const unita = h('span', { class: 'pe-unita' });
    let controllo, input;
    if (v.data) {
      input = h('input', { id, type: 'date', value: valori[v.k], 'aria-describedby': errore.id });
      input.addEventListener('change', () => {
        let x = input.value;
        delete note[v.k];
        if (isoValida(x) && giornoDi(x) !== 0) { note[v.k] = `Hai scelto ${dataFrase(x)}: uso il lunedì di quella settimana, ${dataFrase(lunedi(x))}.`; x = lunedi(x); input.value = x; }
        valori[v.k] = x; aggiorna();
      });
      controllo = h('div', { class: 'pe-passo' }, input);
    } else {
      input = h('input', { id, class: 'num', inputmode: v.intero ? 'numeric' : 'decimal', autocomplete: 'off', value: numIt(valori[v.k]), 'aria-describedby': errore.id });
      input.addEventListener('input', () => { valori[v.k] = leggiNumero(input.value); aggiorna(); });
      input.addEventListener('blur', () => { if (Number.isFinite(valori[v.k])) input.value = numIt(valori[v.k]); });
      const passo = (d) => () => {
        const x = Number.isFinite(valori[v.k]) ? valori[v.k] : salvato[v.k];
        valori[v.k] = Math.min(v.max, Math.max(v.min, v.intero ? Math.round(x) + d : Math.round((x + d) * 2) / 2));
        input.value = numIt(valori[v.k]); aggiorna();
      };
      controllo = h('div', { class: 'pe-passo' },
        bottone(`Diminuisci: ${v.breve}`, { icona: 'meno', soloIcona: true, azione: passo(-v.passo) }), input,
        bottone(`Aumenta: ${v.breve}`, { icona: 'piu', soloIcona: true, azione: passo(v.passo) }), unita);
    }
    const riquadro = h('div', { class: 'pe-voce' },
      h('label', { class: 'pe-voce-titolo', for: id }, v.titolo), h('p', { class: 'aiuto' }, v.frase),
      controllo, errore, prima, effetto,
      h('details', { class: 'pe-dettagli' }, h('summary', null, 'Come funziona', icona('chevron-giu')), h('p', { class: 'aiuto' }, v.descr)));
    aggiornatori.push(() => {
      const x = valori[v.k];
      const err = erroreImpostazione(v, x);
      const cambiata = x !== salvato[v.k];
      errore.replaceChildren(...(err ? [icona('allerta'), h('span', null, err)] : []));
      if (err) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
      riquadro.classList.toggle('errata', Boolean(err));
      riquadro.classList.toggle('cambiata', cambiata);
      prima.textContent = cambiata ? `Valore salvato: ${valoreTxt(v, salvato[v.k])}` : '';
      if (!v.data) unita.textContent = v.unita(Number.isFinite(x) ? x : salvato[v.k]);
      if (err) { effetto.replaceChildren(h('div', { class: 'pe-effetto info' }, icona('info'), h('div', { class: 'pe-effetto-testo' }, 'Correggi il valore per vedere che effetto ha.'))); return; }
      const [tipo, contenuto] = v.conta ? controlloSettimane(v, x) : effetti[v.k](x);
      effetto.replaceChildren(h('div', { class: `pe-effetto ${tipo}` }, icona(ICONE_EFFETTO[tipo]),
        h('div', { class: 'pe-effetto-testo' }, ...(note[v.k] ? [h('div', { class: 'pe-nota-data' }, note[v.k])] : []), ...[contenuto].flat())));
    });
    return riquadro;
  };

  const modifiche = () => VOCI_IMPOSTAZIONI.filter((v) => valori[v.k] !== salvato[v.k]);
  const errate = () => VOCI_IMPOSTAZIONI.filter((v) => erroreImpostazione(v, valori[v.k]));
  const num = (k) => (Number.isFinite(valori[k]) ? valori[k] : salvato[k]);
  const dataCiclo = () => (isoValida(valori.ancora_ciclo) ? valori.ancora_ciclo : salvato.ancora_ciclo);
  const mieChiusure = chiusure.filter((c) => c.tipo !== 'festivo').length;
  const riassunti = {
    assenze: () => (num('massimale_assenti') === 0 ? 'Ogni assenza va approvata dal coordinamento' : `Al massimo ${num('massimale_assenti')} ${persone(num('massimale_assenti'))} assenti insieme`),
    verde: () => `Fino a ${numIt(num('tetto_ore_verde'))} ore a testa · pezzi da ${numIt(num('ore_minime_verde'))} ore`,
    settimana: () => `${numIt(num('ore_verde_settimanali'))} ore di verde · ${num('rosso_settimanali')} ${num('rosso_settimanali') === 1 ? 'linea rossa' : 'linee rosse'} · ${num('reception_settimanali')} reception`,
    ciclo: () => `La settimana 1 parte dal ${dataFrase(dataCiclo())}`,
    chiusure: () => (mieChiusure ? `${mieChiusure} ${mieChiusure === 1 ? 'giorno aggiunto' : 'giorni aggiunti'} da te, più le feste nazionali` : 'Ci sono le feste nazionali; aggiungi ponti e feste del paese'),
    salvataggio: () => 'Copia di sicurezza, ripristino, ricomincia da zero',
  };

  // le sezioni: una sola aperta alla volta
  const sezioni = [];
  let aperta = stato.sezioneImp ?? null;
  const sezione = ({ chiave, titolo, icona: nomeIcona, voci = [], corpo }) => {
    const sintesi = h('span', { class: 'pe-sez-sintesi' });
    const mod = h('span', { class: 'pe-sez-mod', hidden: true }, badge('info', 'Modificato'));
    const id = `imp-sez-${chiave}`;
    const testa = h('button', { type: 'button', class: 'pe-sez-testa', 'aria-expanded': 'false', 'aria-controls': id, onclick: () => scegli(chiave) },
      h('span', { class: 'pe-sez-icona' }, icona(nomeIcona)), h('span', { class: 'pe-sez-testo' }, h('strong', null, titolo), sintesi), mod, icona('chevron-giu', { classe: 'pe-sez-freccia' }));
    const contenuto = h('div', { class: 'pe-sez-corpo', id, role: 'region', 'aria-label': titolo, hidden: true }, corpo);
    const box = h('section', { class: 'pe-sez' }, testa, contenuto);
    const s = { chiave, box, testa,
      disegna: () => {
        sintesi.textContent = riassunti[chiave]();
        mod.hidden = !voci.some((v) => valori[v.k] !== salvato[v.k]);
        const si = aperta === chiave;
        testa.setAttribute('aria-expanded', String(si)); contenuto.hidden = !si; box.classList.toggle('aperta', si);
      } };
    sezioni.push(s);
    return box;
  };
  const scegli = (k) => {
    aperta = aperta === k ? null : k;
    stato.sezioneImp = aperta;
    sezioni.forEach((s) => s.disegna());
    if (aperta) requestAnimationFrame(() => sezioni.find((s) => s.chiave === aperta)?.testa.scrollIntoView({ block: 'nearest' }));
  };

  const testoBarra = h('div', { class: 'pe-barra-testo', 'aria-live': 'polite' });
  const btnSalva = h('button', { type: 'button', class: 'primario', onclick: () => salva() }, 'Salva');
  const btnAnnulla = h('button', { type: 'button', onclick: () => { stato.nonSalvato = null; vistaAdmin(); } }, 'Annulla');
  const barra = h('div', { class: 'pe-barra-salva', hidden: true, role: 'region', 'aria-label': 'Salvataggio delle modifiche' }, testoBarra, h('div', { class: 'riga' }, btnAnnulla, btnSalva));
  function aggiorna() {
    for (const f of aggiornatori) f();
    sezioni.forEach((s) => s.disegna());
    const m = modifiche(), e = errate();
    barra.hidden = !m.length;
    barra.classList.toggle('con-errori', e.length > 0);
    btnSalva.disabled = !m.length || e.length > 0;
    testoBarra.replaceChildren(e.length
      ? h('span', { class: 'pe-barra-err' }, icona('allerta'), `Correggi ${e.length === 1 ? 'il valore segnato' : 'i valori segnati'} in rosso prima di salvare.`)
      : h('span', null, h('strong', null, m.length === 1 ? '1 modifica da salvare' : `${m.length} modifiche da salvare`),
        h('span', { class: 'pe-barra-elenco' }, m.slice(0, 2).map((v) => `${v.breve}: da ${valoreTxt(v, salvato[v.k])} a ${valoreTxt(v, valori[v.k])}`).join(' · '), m.length > 2 ? ` · e altre ${m.length - 2}` : '')));
  }
  async function salva() {
    const m = modifiche();
    if (!m.length || errate().length) return;
    if (m.some((v) => v.k === 'ancora_ciclo')) {
      const lun = lunedi(oggi());
      const ok = await conferma(`Cambi l'inizio del ciclo dal ${dataFrase(salvato.ancora_ciclo)} al ${dataFrase(valori.ancora_ciclo)}: questa settimana diventerà la settimana tipo ${tipoSettimana(lun, valori.ancora_ciclo)} (ora è la ${tipoSettimana(lun, salvato.ancora_ciclo)}). Vuoi continuare?`,
        { titolo: 'Cambiare l\'inizio del ciclo?', ok: 'Cambia' });
      if (!ok) return;
    }
    btnSalva.disabled = true;
    const r = await prova(() => api('PUT', '/api/impostazioni', Object.fromEntries(m.map((v) => [v.k, valori[v.k]]))));
    if (!r) { aggiorna(); return; }
    stato.imp = r;
    stato.nonSalvato = null;
    messaggio(m.length === 1 ? 'Impostazione salvata' : 'Impostazioni salvate');
    vistaAdmin();
  }

  const ultima = registro.find((x) => x.azione === 'impostazioni_modificate');
  el.append(
    h('p', { class: 'pe-intro' }, 'Tocca una voce per aprirla. Sotto ogni valore vedi subito che effetto ha: non cambia niente finché non premi «Salva».'),
    h('div', { class: 'pe-sezioni' },
      ...GRUPPI_IMPOSTAZIONI.map((g) => sezione({ chiave: g.chiave, titolo: g.gruppo, icona: g.icona, voci: g.voci, corpo: g.voci.map(voce) })),
      sezione({ chiave: 'chiusure', titolo: 'Giorni di chiusura', icona: 'calendario', corpo: corpoChiusure(chiusure) }),
      sezione({ chiave: 'salvataggio', titolo: 'Copie e ripristino', icona: 'scarica', corpo: corpoSalvataggio() })),
    h('p', { class: 'pe-piede' }, ultima ? `Ultima modifica: ${quandoTs(ultima.ts)}${ultima.nome ? ` (${ultima.nome})` : ''}. ` : '', 'Ogni modifica resta nel Registro modifiche.'),
    h('div', { class: 'riga' }, bottone('Apri il registro', { icona: 'registro', classe: 'piccolo', azione: () => apri('registro') })),
    barra);
  stato.nonSalvato = () => modifiche().length > 0;
  aggiorna();
}

// finestra che chiede di scrivere una frase prima di un'operazione che cambia molti dati. Risolve true solo se la frase è giusta.
// bloccato: l'operazione non si può fare (il tasto resta spento)
function dialogoFrase({ titolo, corpo, frase, ok, bloccato = false }) {
  return new Promise((risolvi) => {
    const campoFrase = h('input', { id: 'frase', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters' });
    const btn = h('button', { class: 'pericolo', disabled: true }, ok);
    campoFrase.addEventListener('input', () => { btn.disabled = bloccato || campoFrase.value !== frase; });
    const d = h('dialog', { class: 'dialogo-frase' }, h('form', { method: 'dialog', onsubmit: (ev) => { ev.preventDefault(); if (!bloccato && campoFrase.value === frase) { risolvi(true); d.close(); } } },
      h('h3', null, titolo), corpo,
      campo(`Per confermare scrivi ${frase}`, campoFrase),
      h('div', { class: 'riga' }, btn, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
    d.addEventListener('close', () => { risolvi(false); d.remove(); });
    mostraModale(d); if (!mobile()) campoFrase.focus();
  });
}

// dopo aver cambiato tutto: ricarico quello che la pagina tiene in memoria
async function dopoCambioDati(testoMessaggio, copiaFatta, usciti) {
  storiaGriglia.length = 0;
  stato.voceScelta = null; stato.cambiamenti = false;
  await caricaChiusure();
  const uscito = usciti?.length ? ` ${usciti.join(', ')} ${usciti.length === 1 ? 'è uscito' : 'sono usciti'} dai turni.` : '';
  messaggio(`${testoMessaggio}${uscito}${copiaFatta?.length ? ` Prima ho salvato una copia di sicurezza nella cartella backup (${copiaFatta[0]}).` : ''}`, false, 12000);
  vistaAdmin();
}

// salva tutto quello che serve in un file (niente password né accessi)
async function salvaConfigurazioneFile() {
  const file = await prova(() => api('GET', '/api/configurazione'));
  if (!file) return;
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' })), download: `turni-configurazione-${oggi()}.json` });
  document.body.append(a); a.click(); a.remove();
  messaggio('Copia salvata nel file. Dentro ci sono nomi e motivi delle assenze: conservala in un posto sicuro.', false, 9000);
}

async function togliTutto() {
  const riporta = interruttore('Riporta anche le impostazioni ai valori iniziali', { acceso: false });
  const ok = await dialogoFrase({ titolo: 'Togliere tutto?', frase: 'TOGLI TUTTO', ok: 'Togli tutto',
    corpo: h('div', null,
      avviso('attenzione', 'Vengono tolti', 'Operatori (e i loro accessi), griglia, assenze e richieste, decisioni e sostituzioni, conteggi della rotazione, giorni di chiusura.'),
      h('p', null, h('strong', null, 'Restano: '), 'il tuo accesso e quello degli altri coordinatori, le impostazioni (a meno che tu scelga di riportarle ai valori iniziali) e il Registro modifiche, che non si può cancellare. Se il coordinatore relativo partecipa ai turni, la sua riga resta, vuota.'),
      riporta,
      h('p', { class: 'aiuto' }, 'Prima di togliere salvo una copia automatica nella cartella backup, che puoi rimettere con «Ripristina da file». Se vuoi tenerne una anche tu, salva prima la copia.')) });
  if (!ok) return;
  const r = await prova(() => api('POST', '/api/configurazione/svuota', { conferma: 'TOGLI TUTTO', impostazioni: riporta.querySelector('input').checked }));
  if (r) await dopoCambioDati('Fatto: è tutto vuoto.', r.copia);
}

// ripristina da un file salvato: prima mostro cosa c'è dentro e cosa cambierebbe
async function ripristinaDaFile(ev) {
  const f = ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  if (f.size > 2 * 1024 * 1024) { messaggio('Il file è troppo grande per essere una copia salvata da qui', true); return; }
  let file;
  try { file = JSON.parse(await f.text()); } catch { messaggio('Questo file non è una copia salvata da qui', true); return; }
  const a = await prova(() => api('POST', '/api/configurazione/anteprima', { file }));
  if (!a) return;
  const riga = (c) => `${c.operatori} operatori, ${c.incarichi} incarichi, ${c.assenze} assenze, ${c.decisioni} decisioni, ${c.chiusure} chiusure`;
  const nei = a.coordinatori_nei_turni ?? [];
  const ok = await dialogoFrase({ titolo: `Ripristinare la copia del ${quandoTs(a.salvato_il)}?`, frase: 'RIPRISTINA', ok: 'Ripristina', bloccato: Boolean(a.serve_assoluto),
    corpo: h('div', null,
      a.serve_assoluto ? avviso('errore', 'Lo può fare solo il coordinatore assoluto', 'Questo file darebbe al coordinatore relativo delle assenze approvate che adesso non ha.') : null,
      avviso('attenzione', 'Tutto viene sostituito', 'Operatori, griglia, assenze, decisioni, impostazioni e chiusure di adesso diventano quelli del file.'),
      h('dl', { class: 'pe-livelli' }, h('dt', null, 'Nel file'), h('dd', null, riga(a.nel_file)), h('dt', null, 'Adesso'), h('dd', null, riga(a.ora))),
      a.operatori_che_spariscono.length ? h('p', null, h('strong', null, 'Spariscono: '), a.operatori_che_spariscono.slice(0, 8).join(', '), a.operatori_che_spariscono.length > 8 ? ` e altri ${a.operatori_che_spariscono.length - 8}` : '', '.') : null,
      a.account_che_restano + a.account_che_si_perdono ? h('p', null, `Accessi degli operatori: ${a.account_che_restano} restano uguali`, a.account_che_si_perdono ? `, ${a.account_che_si_perdono} vanno invitati di nuovo.` : '.') : null,
      nei.map((c) => h('p', null, c.resta ? `${c.nome} resta nei turni.` : `${c.nome} esce dai turni: nel file il suo posto è di un'altra persona.`)),
      h('p', { class: 'aiuto' }, 'Prima di ripristinare salvo una copia automatica di quello che c\'è adesso nella cartella backup.')) });
  if (!ok) return;
  const r = await prova(() => api('POST', '/api/configurazione/ripristina', { file, conferma: 'RIPRISTINA' }));
  if (r) await dopoCambioDati('Fatto: copia ripristinata.', r.copia, r.coordinatori_usciti_dai_turni);
}

// tre azioni: salva una copia, rimettila, ricomincia da zero
function corpoSalvataggio() {
  const azione = (titolo, frase, extra, ...controlli) => h('div', { class: `pe-azione${extra ? ` ${extra}` : ''}` },
    h('div', { class: 'pe-azione-testo' }, h('strong', null, titolo), h('p', { class: 'aiuto' }, frase)), h('div', { class: 'riga' }, controlli));
  return h('div', null,
    azione('Salva una copia', 'Un file con operatori, griglia, assenze, decisioni, impostazioni e chiusure. Non ci sono password né accessi.', '',
      bottone('Salva la copia', { icona: 'scarica', classe: 'primario', azione: salvaConfigurazioneFile })),
    azione('Rimetti una copia salvata', 'Se sbagli o se hai tolto tutto, scegli il file e torna com\'era. Prima ti faccio vedere cosa cambia.', '',
      h('label', { class: 'bottone pe-file' }, icona('carica'), 'Scegli il file…', h('input', { type: 'file', accept: '.json,application/json', onchange: ripristinaDaFile }))),
    azione('Togli tutto', 'Per ricominciare da zero. Prima salvo una copia automatica, che puoi rimettere.', 'pe-delicato',
      bottone('Togli tutto', { icona: 'cestino', classe: 'pericolo', azione: togliTutto })));
}

// giorni di chiusura: le feste nazionali ci sono già, qui si aggiungono ponti e feste del paese
function corpoChiusure(elenco) {
  const data = h('input', { id: 'ch-data', type: 'date', min: oggi() });
  const motivo = h('input', { id: 'ch-motivo', maxlength: 80, autocomplete: 'off', placeholder: 'es. Ponte, festa del patrono' });
  const cData = campo('Giorno', data);
  const aggiungiChiusura = async () => {
    cData.errore(!isoValida(data.value) ? 'Scegli il giorno' : '');
    if (!isoValida(data.value)) return;
    const r = await prova(() => api('POST', '/api/chiusure', { data: data.value, motivo: motivo.value }));
    if (!r) return;
    messaggio('Chiusura segnata');
    await caricaChiusure();
    mostraDecisioniTolte(r.decisioni_tolte, 'chiusura');
    vistaAdmin();
  };
  const togli = async (c) => {
    if (!(await conferma(`Il ${dataFrase(c.data)} (${c.motivo}) tornerà un giorno di lavoro.`, { titolo: 'Togliere la chiusura?', ok: 'Togli la chiusura' }))) return;
    if (await prova(() => api('DELETE', `/api/chiusure/${c.data}`))) { messaggio('Chiusura tolta'); await caricaChiusure(); vistaAdmin(); }
  };
  return h('div', null,
    h('p', { class: 'aiuto' }, 'In un giorno di chiusura non ci sono incarichi, non si chiedono assenze e non c\'è niente da coprire. Le feste nazionali ci sono già (anche la Pasquetta); qui aggiungi i ponti e le feste del tuo paese.'),
    h('form', { class: 'pe-form-chiusura', novalidate: true, onsubmit: (ev) => { ev.preventDefault(); aggiungiChiusura(); } },
      h('div', { class: 'campi' }, cData, campo('Motivo', motivo)),
      h('div', { class: 'riga' }, h('button', { class: 'primario' }, 'Segna la chiusura'))),
    h('ul', { class: 'elenco senza-bordo' }, elenco.map((c) => voceElenco({ titolo: dataLunga(c.data), sotto: c.motivo,
      fine: c.tipo === 'festivo' ? badge('neutro', 'Festa nazionale') : bottone('Togli', { classe: 'piccolo', azione: () => togli(c) }) }))));
}
