'use strict';
// coordinamento: assenze e richieste

const QUANDO_BREVE = { GIORNO: 'Giorno intero', M: 'Mattina', P: 'Pomeriggio' };
const SC_QUANDO_FRASE = { GIORNO: 'tutto il giorno', M: 'la mattina', P: 'il pomeriggio' };
const SC_LIVELLI = { assoluto: 'Coordinatore assoluto', relativo: 'Coordinatore relativo' };

// "Mario Rossi" -> "MR"; "Operatore 10" -> "O10" (prima era "O1", uguale a "Operatore 1")
const iniziali = (nome) => {
  const parole = nome.trim().split(/\s+/);
  if (parole.length > 1 && /^\d+$/.test(parole[parole.length - 1])) return `${parole[0][0]?.toUpperCase() ?? ''}${parole[parole.length - 1]}`.slice(0, 3);
  return parole.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
};
const coloreAvatar = (nome) => [...nome].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 8, 7);
const avatar = (nome) => h('span', { class: `avatar av${coloreAvatar(nome)}`, 'aria-hidden': 'true' }, iniziali(nome));

// "Carla Neri (Coordinatore assoluto)"
const scChi = (nome, livello) => `${nome}${SC_LIVELLI[livello] ? ` (${SC_LIVELLI[livello]})` : ''}`;
// "oggi alle 10:32", "ieri alle 10:32", "25 nov alle 10:32"
function scQuando(ts) {
  const d = new Date(ts);
  const giorno = d.toLocaleDateString('sv-SE');
  const ora = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  if (giorno === oggi()) return `oggi alle ${ora}`;
  if (giorno === piu(oggi(), -1)) return `ieri alle ${ora}`;
  return `${dataBreve(giorno)}${giorno.slice(0, 4) === oggi().slice(0, 4) ? '' : ` ${giorno.slice(0, 4)}`} alle ${ora}`;
}
const scGiorniA = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${oggi()}T00:00:00Z`)) / 86400000);
const scTraQuanto = (n) => (n < 0 ? 'Giorno già passato' : n === 0 ? 'Oggi' : n === 1 ? 'Domani' : `Tra ${n} giorni`);
const scGiornoLavDopo = (iso) => {
  let d = piu(iso, 1);
  for (let i = 0; i < 14 && (giornoDi(d) > 4 || chiuso(d)); i++) d = piu(d, 1);
  return d;
};
const scTipoClasse = (tipo) => String(tipo).replace(' ', '-');
// un incarico con la sua sigla colorata: «V Numero verde · 3 h»
const scIncarico = (c) => h('span', { class: `incarico sc-incarico ${scTipoClasse(c.tipo)}` },
  h('span', { class: 'sigla' }, SIGLE[c.tipo] ?? ''), `${nomeIncarico(c)}${c.ore ? ` · ${numIt(c.ore)} h` : ''}`);
// titolo di un gruppo di elementi che si possono cercare con la lente in alto
function scFiltroRicerca(radice) {
  const q = $('#cerca')?.value.trim().toLowerCase() ?? '';
  for (const x of radice.querySelectorAll('[data-cerca]')) x.hidden = Boolean(q) && !x.dataset.cerca.includes(q);
  for (const g of radice.querySelectorAll('[data-gruppo-cerca]')) g.hidden = Boolean(q) && !g.querySelector('[data-cerca]:not([hidden])');
  const vuoto = radice.querySelector('.sc-nessun-risultato');
  if (vuoto) vuoto.hidden = !q || Boolean(radice.querySelector('[data-cerca]:not([hidden])')) || !radice.querySelector('[data-cerca]');
}
const scSezione = (titolo, frase, ...contenuto) => h('section', { class: 'sezione' },
  h('div', { class: 'sezione-testa' }, h('div', null, h('h2', { class: 'sezione-titolo' }, titolo), frase ? h('p', { class: 'sezione-frase' }, frase) : null)), ...contenuto);

// i giorni chiesti insieme da una persona sono un'unica richiesta
function raggruppaRichieste(lista) {
  const gruppi = new Map();
  for (const r of lista) {
    const k = `${r.operatore_id}|${r.gruppo ?? `solo${r.id}`}`;
    if (!gruppi.has(k)) gruppi.set(k, { chiave: k, operatore_id: r.operatore_id, nome: r.nome, motivo: r.motivo, creato_il: r.creato_il, righe: [], puoi_decidere: true, del_relativo: false });
    const g = gruppi.get(k);
    g.righe.push(r);
    g.creato_il = Math.min(g.creato_il, r.creato_il);
    if (r.puoi_decidere === false) g.puoi_decidere = false;
    if (r.del_coordinatore_relativo) g.del_relativo = true;
  }
  return [...gruppi.values()].sort((a, b) => a.righe[0].data.localeCompare(b.righe[0].data) || a.creato_il - b.creato_il);
}
// quante richieste può decidere chi guarda (quelle del coordinatore relativo le decide solo l'assoluto)
const richiesteDaDecidere = (lista) => raggruppaRichieste((lista || []).filter((r) => r.puoi_decidere !== false));

// i giorni lavorativi di fila con lo stesso orario diventano un periodo: [{ dal, al, tipo, n }]
function periodiGiorni(righe) {
  const periodi = [];
  for (const r of [...righe].sort((a, b) => a.data.localeCompare(b.data) || a.tipo.localeCompare(b.tipo))) {
    const p = periodi.find((x) => x.tipo === r.tipo && scGiornoLavDopo(x.al) === r.data);
    if (p) { p.al = r.data; p.n += 1; } else periodi.push({ dal: r.data, al: r.data, tipo: r.tipo, n: 1 });
  }
  return periodi;
}
const scQuandoPeriodo = (p) => (p.n === 1 ? dataFrase(p.dal) : `da ${dataFrase(p.dal)} a ${dataFrase(p.al)}`);
// "da lunedì 14 a mercoledì 16 dicembre · 3 giorni, tutto il giorno"
const descriviGiorni = (righe) => periodiGiorni(righe).map((p) => `${scQuandoPeriodo(p)} · ${p.n > 1 ? `${p.n} giorni, ` : ''}${SC_QUANDO_FRASE[p.tipo]}`);
const contaGiorni = (righe) => new Set(righe.map((r) => r.data)).size;

// finestra con una nota scritta (motivazione o motivo del rifiuto): dà { testo } oppure null se annullo
function chiediNota({ titolo, testo, etichetta, aiuto, obbligatoria = false, ok, pericolo = false }) {
  return new Promise((risolvi) => {
    let fatto = false;
    const area = h('textarea', { rows: 3, maxlength: 300 });
    const c = campo(etichetta, area, { aiuto });
    const invia = () => {
      const t = area.value.trim();
      if (obbligatoria && t.length < 5) { c.errore('Scrivi almeno 5 caratteri.'); area.focus(); return; }
      fatto = true; risolvi({ testo: t }); d.close();
    };
    const d = dialogo(titolo, testo ? h('p', { class: 'sc-testo-finestra' }, testo) : null, c,
      h('div', { class: 'riga' }, bottone(ok, { classe: pericolo ? 'pericolo' : 'primario', azione: invia }), bottone('Annulla', { azione: () => d.close() })));
    d.addEventListener('close', () => { if (!fatto) risolvi(null); });
    area.addEventListener('input', () => c.errore(''));
    area.focus();
  });
}

// annullamenti e ritiri degli operatori che il coordinamento deve ancora vedere: più giorni annullati insieme sono un avviso solo
function raggruppaAnnulli(lista) {
  const gruppi = new Map();
  for (const v of lista) {
    const d = v.dettaglio;
    const k = `${v.operatore_id}|${d.stato_prima}|${d.gruppo ?? `solo${v.id}`}`;
    if (!gruppi.has(k)) gruppi.set(k, { chiave: k, operatore_id: v.operatore_id, nome: v.nome, stato_prima: d.stato_prima, motivo: d.motivo, ts: v.ts, ids: [], righe: [], tolte: [] });
    const g = gruppi.get(k);
    g.ids.push(v.id); g.ts = Math.max(g.ts, v.ts);
    g.righe.push({ data: d.data, tipo: d.tipo });
    for (const t of d.sostituzioni_tolte || []) g.tolte.push({ ...t, data: d.data });
  }
  return [...gruppi.values()].sort((a, b) => a.righe[0].data.localeCompare(b.righe[0].data) || a.ts - b.ts);
}
async function vistoAnnulli(ids) {
  if (!(await prova(() => api('POST', '/api/avvisi/letti', { ids })))) return;
  stato.annulli = (stato.annulli || []).filter((a) => !ids.includes(a.id));
  disegnaMenu(); disegnaBannerRichieste();
  if (sezione === 'richieste') vistaAdmin();
}
const scCosaAnnullo = (g) => (g.stato_prima === 'approvata' ? 'ha annullato un\'assenza già approvata' : 'ha ritirato una richiesta di assenza');
// in cima alle altre schermate: una riga sola, i dettagli stanno in «Assenze e richieste»
function avvisoAnnulli() {
  const gruppi = raggruppaAnnulli(stato.annulli || []);
  if (!gruppi.length) return null;
  const solo = gruppi.length === 1 ? gruppi[0] : null;
  const daAvvisare = gruppi.some((g) => g.tolte.length);
  return avviso('attenzione',
    solo ? `${solo.nome} ${scCosaAnnullo(solo)}` : `${gruppi.length} operatori hanno annullato o ritirato delle assenze`,
    daAvvisare ? 'Alcune sostituzioni già decise sono state tolte: va avvisato chi le doveva fare.' : (solo ? descriviGiorni(solo.righe).join(' · ') : null),
    bottone('Vedi', { classe: 'primario', azione: () => apri('richieste') }));
}
// nella pagina delle richieste: una scheda per ogni annullamento, con le sostituzioni tolte da comunicare
function boxAnnulli() {
  const gruppi = raggruppaAnnulli(stato.annulli || []);
  if (!gruppi.length) return null;
  const tolteTxt = (t) => {
    const chi = t.esito === 'scoperto' ? 'era stato lasciato scoperto' : t.sostituti.map((s) => `${s.nome}${s.tipo === 'VERDE' ? ` (${numIt(s.ore)} h)` : ''}`).join(', ');
    return `${dataFrase(t.data)}, ${fasciaEstesa(t.fascia)}: ${nomeIncarico(t)}, ${chi}`;
  };
  return h('section', { class: 'sezione', 'aria-label': 'Annullamenti da vedere' },
    h('div', { class: 'sezione-testa' },
      h('h2', { class: 'sezione-titolo' }, `Annullamenti da vedere (${gruppi.length})`),
      gruppi.length > 1 ? bottone('Ho visto tutto', { classe: 'piccolo', azione: () => vistoAnnulli(gruppi.flatMap((g) => g.ids)) }) : null),
    h('div', { class: 'sc-elenco-schede' }, gruppi.map((g) => {
      const btn = bottone('Ho visto', { classe: 'primario', azione: () => { btn.disabled = true; vistoAnnulli(g.ids); } });
      return h('div', { class: 'scheda compatta sc-annullo' },
        h('div', { class: 'sc-annullo-testa' }, avatar(g.nome),
          h('div', null, h('strong', null, `${g.nome} ${scCosaAnnullo(g)}`),
            h('div', { class: 'sc-sotto' }, descriviGiorni(g.righe).join(' + ')),
            h('div', { class: 'sc-sotto' }, `${g.motivo ? `Motivo: ${g.motivo} · ` : ''}${scQuando(g.ts)}`))),
        g.tolte.length ? h('div', { class: 'sc-tolte' },
          h('strong', null, 'Sostituzioni tolte: avvisa chi doveva sostituire'),
          h('ul', null, g.tolte.map((t) => h('li', null, tolteTxt(t))))) : null,
        h('div', { class: 'sc-azioni' }, btn,
          g.tolte.length ? bottone('Apri le proposte', { azione: () => { stato.dataProposte = g.tolte[0].data; apri('proposte'); } }) : null));
    })));
}

// l'altro coordinatore (o chi aveva fatto la richiesta) ha già chiuso la questione: lo dico con gentilezza
function scFraseGiaDecisa(e) {
  const d = e.dati || {};
  if (e.codice === 'RICHIESTA_RITIRATA') return 'Chi aveva fatto la richiesta l\'ha ritirata: non c\'è più niente da decidere. Ho aggiornato l\'elenco.';
  const esito = { approvata: 'approvata', rifiutata: 'rifiutata', annullata: 'annullata' }[d.stato] ?? 'decisa';
  const chi = d.deciso_da_nome ? ` da ${scChi(d.deciso_da_nome, d.deciso_da_livello)}` : '';
  return `Questa richiesta è già stata ${esito}${chi}${d.deciso_il ? ` ${scQuando(d.deciso_il)}` : ''}. Ho aggiornato l'elenco.`;
}

// periodo di una richiesta in due righe: «lunedì 30 novembre» e «2 giorni · tutto il giorno»
function scBloccoQuando(righe) {
  return h('div', { class: 'sc-quando' }, periodiGiorni(righe).map((p) => h('div', { class: 'sc-periodo' },
    h('strong', null, scQuandoPeriodo(p)),
    h('span', { class: 'sc-sotto' }, `${p.n > 1 ? `${p.n} giorni · ` : ''}${SC_QUANDO_FRASE[p.tipo]}`))));
}

function cartaRichiesta(g) {
  const giorni = contaGiorni(g.righe);
  const max = stato.imp.massimale_assenti;
  const oltre = g.righe.filter((r) => r.fasce.some((f) => f.oltre));
  const piuPieno = Math.max(0, ...g.righe.flatMap((r) => r.fasce.map((f) => f.assenti.length + 1)));
  const traQuanto = scGiorniA(g.righe[0].data);
  const urgente = traQuanto <= 3;
  const conIncarichi = g.righe.filter((r) => r.incarichi.length);
  const nIncarichi = conIncarichi.reduce((n, r) => n + r.incarichi.length, 0);

  const btnSi = bottone(giorni > 1 ? `Approva ${giorni} giorni` : 'Approva', { classe: 'primario grande', azione: () => decidi(true) });
  const btnNo = bottone('Rifiuta', { classe: 'grande', azione: () => decidi(false) });
  const occupato = (si) => { btnSi.disabled = si; btnNo.disabled = si; };
  async function decidi(approva) {
    let nota = '';
    if (approva && oltre.length) {
      const r = await chiediNota({ titolo: 'Approvare oltre il massimo?',
        testo: `Con questa assenza ci sarebbero più di ${max} ${max === 1 ? 'assente' : 'assenti'} nella stessa fascia. Per approvarla scrivi perché: la nota resta nel registro.`,
        etichetta: 'Perché la approvi', aiuto: 'La leggono solo i coordinatori.', obbligatoria: true, ok: 'Approva comunque' });
      if (!r) return;
      nota = r.testo;
    } else if (!approva) {
      const r = await chiediNota({ titolo: `Rifiuti la richiesta di ${g.nome}?`, testo: 'Puoi spiegare il motivo: lo leggerà tra i suoi avvisi.',
        etichetta: 'Motivo del rifiuto (facoltativo)', ok: 'Rifiuta la richiesta', pericolo: true });
      if (!r) return;
      nota = r.testo;
    }
    occupato(true);
    let x;
    try { x = await api('POST', `/api/richieste/${g.righe[0].id}`, { approva, motivazione: nota, gruppo: true }); } catch (e) {
      occupato(false);
      if (e.codice === 'GIA_DECISA' || e.codice === 'RICHIESTA_RITIRATA') { messaggio(scFraseGiaDecisa(e), false, 9000); vistaAdmin(); } else if (e.codice !== 'NON_AUTENTICATO') messaggio(e.message, true, e.stato === 429 ? 12000 : 0);
      return;
    }
    messaggio(approva ? `Assenza approvata. Ho avvisato ${g.nome}: vedrà l'esito nei suoi avvisi.` : `Richiesta rifiutata. Ho avvisato ${g.nome}: vedrà l'esito${nota ? ' e il motivo' : ''} nei suoi avvisi.`, false, 6000);
    const tolte = mostraDecisioniTolte(x.decisioni_tolte);
    if (approva && !tolte) proponiDecisioni(nIncarichi, conIncarichi[0]?.data);
    vistaAdmin();
  }

  const chiSei = g.del_relativo ? badge('info', 'Coordinatore relativo', 'utente') : null;
  const scadenza = urgente ? badge(traQuanto < 0 ? 'no' : 'attesa', scTraQuanto(traQuanto), traQuanto < 0 ? 'allerta' : 'orologio') : null;
  const chips = h('div', { class: 'sc-chips-riga' },
    oltre.length ? badge('no', `${piuPieno} su ${max} assenti`, 'allerta') : badge('ok', `${piuPieno} su ${max} assenti`, 'spunta'),
    nIncarichi ? badge('neutro', `${nIncarichi} ${nIncarichi === 1 ? 'incarico da coprire' : 'incarichi da coprire'}`, 'persone') : badge('neutro', 'Nessun incarico da coprire', 'spunta'));
  const azioni = g.puoi_decidere
    ? h('div', { class: 'sc-azioni' }, btnNo, btnSi)
    : avviso('info', 'La decide il Coordinatore assoluto', 'Questa richiesta è tua: non puoi approvarla da solo. Quando l\'avrà decisa vedrai l\'esito tra i tuoi avvisi.');
  return h('section', { class: `scheda compatta sc-richiesta${oltre.length ? ' sc-oltre' : ''}${g.del_relativo && g.puoi_decidere ? ' sc-del-relativo' : ''}`,
    'aria-label': `Richiesta di ${g.nome}`, 'data-cerca': `${g.nome} ${g.motivo ?? ''}`.toLowerCase() },
  h('header', { class: 'sc-richiesta-testa' }, avatar(g.nome),
    h('div', { class: 'sc-chi' }, h('strong', null, g.nome),
      h('span', { class: 'sc-sotto' }, g.del_relativo && g.puoi_decidere ? `Coordinatore relativo · richiesta del ${scQuando(g.creato_il)}` : `Richiesta ${scQuando(g.creato_il)}`)),
    h('div', { class: 'sc-stati' }, scadenza, g.del_relativo && !g.puoi_decidere ? badge('attesa', 'In attesa', 'orologio') : chiSei)),
  scBloccoQuando(g.righe),
  h('p', { class: 'sc-motivo' }, g.motivo ? h('span', null, h('span', { class: 'sc-sotto' }, 'Motivo: '), g.motivo) : h('span', { class: 'sc-sotto' }, 'Nessun motivo indicato')),
  chips,
  oltre.length ? h('p', { class: 'sc-nota-attenzione' }, icona('allerta'), h('span', null,
    `Supera il massimo di ${max} ${max === 1 ? 'assente' : 'assenti'} per fascia: `,
    oltre.slice(0, 3).map((r) => `${dataFrase(r.data)} (già ${r.fasce.filter((f) => f.oltre).flatMap((f) => f.assenti).filter((n, i, a) => a.indexOf(n) === i).join(', ') || 'nessuno'})`).join('; '),
    oltre.length > 3 ? ` e altri ${oltre.length - 3} giorni` : '', '. Per approvarla serve una motivazione.')) : null,
  conIncarichi.length ? h('details', { class: 'sc-dettagli' },
    h('summary', null, 'Incarichi che lascia', icona('chevron-giu', { classe: 'sc-chevron' })),
    h('ul', null, conIncarichi.map((r) => h('li', null, h('span', { class: 'sc-data' }, dataFrase(r.data)),
      r.incarichi.map((c) => h('span', { class: 'sc-inc' }, scIncarico(c), h('span', { class: 'sc-sotto' }, fasciaEstesa(c.fascia)))))))) : null,
  azioni);
}

// dopo aver approvato o inserito un'assenza: se lascia incarichi da coprire propongo di decidere subito,
// così il percorso è uno solo: assenza -> incarichi scoperti -> proposte -> conferma
function proponiDecisioni(n, primo) {
  if (!n) return false;
  avvisoFlottante({ titolo: 'Assenza registrata',
    testo: `Lascia ${n} ${n === 1 ? 'incarico' : 'incarichi'} da coprire (il primo ${dataFrase(primo)}). Il programma propone già una scelta: devi solo controllare e confermare.`,
    bottoni: [{ testo: 'Decidi ora', primario: true, azione: () => { stato.dataProposte = primo; apri('proposte'); } }, { testo: 'Più tardi' }] });
  return true;
}

// perche: 'assente' (il sostituto è risultato assente), 'chiusura' (ufficio chiuso quel giorno), 'disattivato' (operatore disattivato)
function mostraDecisioniTolte(tolte, perche = 'assente') {
  if (!tolte?.length) return false;
  const frase = {
    assente: tolte.length === 1 ? 'Una persona che era stata scelta come sostituto risulta assente. Ho annullato quella decisione: l\'incarico è tornato da decidere.'
      : `${tolte.length} decisioni sono state annullate perché il sostituto risulta assente: gli incarichi sono tornati da decidere.`,
    chiusura: 'In quel giorno l\'ufficio è chiuso, quindi ho annullato le sostituzioni già decise. Chi le aveva già viste riceve un avviso.',
    disattivato: 'Ho annullato le decisioni che riguardavano questa persona. Gli incarichi che lascia, se servono ancora, sono tornati da decidere.',
  }[perche];
  const d = dialogo('Sostituzioni annullate',
    h('p', { class: 'sc-testo-finestra' }, frase),
    h('ul', { class: 'sc-elenco-semplice' }, tolte.map((t) => h('li', null, `${dataFrase(t.data)}, ${fasciaEstesa(t.fascia)}: ${nomeIncarico(t)}${t.assente ? ` (al posto di ${t.assente})` : ''}${t.sostituto ? `, sostituto ${t.sostituto}` : ''}`))),
    h('div', { class: 'riga' },
      perche === 'chiusura' ? null : bottone('Vai alle proposte', { classe: 'primario', azione: () => { d.close(); stato.dataProposte = tolte[0].data; apri('proposte'); } }),
      bottone('Chiudi', { azione: () => d.close() })));
  return true;
}

// foglio per inserire un'assenza a mano: vale subito, senza richiesta. Il relativo non può inserirne una per sé
function apriInserisciAssenza() {
  const max = stato.imp.massimale_assenti;
  const propria = stato.io?.livello === 'relativo' ? stato.io.operatore_id : null;
  const persone = stato.operatori.filter((o) => o.id !== propria);
  const op = h('select', null, h('option', { value: '' }, 'Scegli la persona'), persone.map((o) => h('option', { value: o.id }, o.nome)));
  const dal = h('input', { type: 'date', value: oggi() });
  const al = h('input', { type: 'date' });
  let tipo = 'GIORNO';
  const cOp = campo('Chi è assente', op);
  const cDal = campo('Dal giorno', dal);
  const cAl = campo('Fino al giorno', al, { aiuto: 'Solo se sono più giorni.' });
  const motivo = h('input', { maxlength: 150, autocomplete: 'off', placeholder: 'es. Ferie' });
  const cMotivo = campo('Motivo', motivo, { aiuto: 'Non scrivere motivi di salute.' });
  const quando = h('div', { class: 'campo' }, h('label', null, 'Quando'),
    segmentato(Object.entries(QUANDO_BREVE), tipo, (k) => { tipo = k; }, { etichetta: 'Quando', largo: true }));
  const btn = bottone('Inserisci assenza', { classe: 'primario', azione: () => inserisci() });
  const d = dialogo('Inserisci un\'assenza',
    h('p', { class: 'sc-testo-finestra' }, 'Per un\'assenza già concordata: vale subito, senza richiesta.'),
    cOp, h('div', { class: 'campi' }, cDal, cAl), quando, cMotivo,
    h('div', { class: 'riga' }, btn, bottone('Annulla', { azione: () => d.close() })));
  op.focus();

  async function inserisci() {
    cOp.errore(''); cDal.errore(''); cAl.errore('');
    const idOp = Number(op.value);
    if (!idOp) { cOp.errore('Scegli la persona che è assente.'); op.focus(); return; }
    if (!isoValida(dal.value)) { cDal.errore('Scegli il primo giorno.'); dal.focus(); return; }
    if (al.value && !isoValida(al.value)) { cAl.errore('Il giorno non è valido.'); return; }
    if (al.value && al.value < dal.value) { cAl.errore('Deve venire dopo il primo giorno.'); al.focus(); return; }
    const fine = al.value || dal.value;
    const giorni = [];
    for (let g = dal.value; g <= fine && giorni.length < 80; g = piu(g, 1)) if (giornoDi(g) < 5 && !chiuso(g)) giorni.push(g);
    if (!giorni.length) { cDal.errore('Sabato, domenica e giorni di chiusura non contano: scegli un giorno di lavoro.'); return; }
    btn.disabled = true;
    const persona = persone.find((o) => o.id === idOp);
    const base = { operatore_id: idOp, tipo, motivo: motivo.value.trim() };
    d.close();
    const esiti = { ok: [], gia: [], massimale: [], errori: [] };
    const tolte = []; // decisioni annullate perché la persona era stata scelta come sostituto
    let gruppo; // più giorni inseriti insieme: la persona riceve un avviso solo
    const manda = async (data, extra = {}) => {
      const r = await api('POST', '/api/assenze', { ...base, data, ...(gruppo ? { gruppo } : {}), ...extra });
      gruppo ??= r.gruppo ?? r.id;
      esiti.ok.push(data); tolte.push(...(r.decisioni_tolte || []));
    };
    for (const data of giorni) {
      try { await manda(data); } catch (e) {
        if (e.codice === 'MASSIMALE_RAGGIUNTO') esiti.massimale.push(data);
        else if (e.codice === 'DUPLICATA') esiti.gia.push(data);
        else if (e.codice === 'NON_AUTENTICATO') return;
        else esiti.errori.push(`${dataLunga(data)}: ${e.message}`);
      }
    }
    if (esiti.massimale.length) {
      const r = await chiediNota({ titolo: 'Massimo di assenti raggiunto',
        testo: `${esiti.massimale.map(dataFrase).join(', ')}: ci sono già ${max} ${max === 1 ? 'assente' : 'assenti'} nella stessa fascia. Vuoi inserire comunque l'assenza di ${persona.nome}?`,
        etichetta: 'Perché la inserisci', aiuto: 'La leggono solo i coordinatori.', obbligatoria: true, ok: 'Inserisci comunque' });
      if (r) {
        for (const data of esiti.massimale) {
          try { await manda(data, { autorizza_oltre_massimale: true, motivazione: r.testo }); } catch (e) { esiti.errori.push(`${dataLunga(data)}: ${e.message}`); }
        }
      } else esiti.errori.push(...esiti.massimale.map((x) => `${dataLunga(x)}: non inserita (massimo di assenti raggiunto)`));
    }
    const avvisata = persona.registrato ? `Ho avvisato ${persona.nome}: vedrà l'assenza nei suoi avvisi.` : `${persona.nome} non ha ancora l'accesso al sito: avvisa tu.`;
    if (esiti.gia.length || esiti.errori.length) {
      const elenco = (l) => h('ul', { class: 'sc-elenco-semplice' }, l.map((x) => h('li', null, isoValida(x) ? dataLunga(x) : x)));
      const f = dialogo('Esito dell\'inserimento',
        esiti.ok.length ? h('div', { class: 'sc-esito' }, h('strong', null, `Inserite (${esiti.ok.length})`), elenco(esiti.ok), h('p', { class: 'sc-sotto' }, avvisata)) : null,
        esiti.gia.length ? h('div', { class: 'sc-esito' }, h('strong', null, `Già presenti (${esiti.gia.length})`), elenco(esiti.gia)) : null,
        esiti.errori.length ? h('div', { class: 'sc-esito sc-esito-errore' }, h('strong', null, `Non inserite (${esiti.errori.length})`), elenco(esiti.errori)) : null,
        h('div', { class: 'riga' }, bottone('Chiudi', { classe: 'primario', azione: () => f.close() })));
    } else if (esiti.ok.length) messaggio(`${esiti.ok.length === 1 ? 'Assenza inserita' : `${esiti.ok.length} assenze inserite`}. ${avvisata}`, false, 6000);
    const eraTolte = mostraDecisioniTolte(tolte);
    // se l'assenza lascia incarichi da coprire, propongo di decidere subito
    if (!eraTolte && !esiti.gia.length && !esiti.errori.length && esiti.ok.length) {
      const scoperti = await api('GET', `/api/scoperti?da=${esiti.ok[0]}&a=${esiti.ok[esiti.ok.length - 1]}`).catch(() => []);
      proponiDecisioni(scoperti.length, scoperti[0]?.data);
    }
    if (esiti.ok.length) vistaAdmin();
  }
}

// in che gruppo sta una richiesta: «da decidere subito» (data vicina) oppure la sua settimana
function scGruppoRichiesta(g) {
  const primo = g.righe[0].data;
  if (scGiorniA(primo) <= 3) return ['0', 'Da decidere subito'];
  const lun = lunedi(primo);
  const n = Math.round((Date.parse(lun) - Date.parse(lunedi(oggi()))) / 604800000);
  return [String(1 + n), n <= 0 ? 'Questa settimana' : n === 1 ? 'La settimana prossima' : `Settimana dal ${Number(lun.slice(8))} ${MESI[Number(lun.slice(5, 7)) - 1]}`];
}

function scPannelloDaDecidere(gruppi) {
  const decidibili = gruppi.filter((g) => g.puoi_decidere);
  const proprie = gruppi.filter((g) => !g.puoi_decidere);
  const nodi = [];
  if (!decidibili.length) {
    nodi.push(statoVuoto({ icona: 'ok-cerchio', titolo: 'Nessuna richiesta da decidere',
      testo: 'Quando qualcuno chiede un\'assenza la vedi qui, e in cima alle altre pagine, con il motivo.',
      azioni: [bottone('Inserisci un\'assenza', { icona: 'calendario-piu', azione: apriInserisciAssenza })] }));
  } else {
    const parti = new Map();
    for (const g of decidibili) {
      const [k, nome] = scGruppoRichiesta(g);
      if (!parti.has(k)) parti.set(k, { nome, lista: [] });
      parti.get(k).lista.push(g);
    }
    const ordinate = [...parti.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map((x) => x[1]);
    for (const p of ordinate) {
      nodi.push(h('section', { class: 'sc-gruppo', 'data-gruppo-cerca': '' },
        ordinate.length > 1 ? h('h2', { class: 'sc-gruppo-titolo' }, p.nome, h('span', { class: 'sc-gruppo-n' }, p.lista.length)) : null,
        h('div', { class: 'sc-elenco-schede' }, p.lista.map(cartaRichiesta))));
    }
  }
  if (proprie.length) {
    nodi.push(h('section', { class: 'sc-gruppo', 'data-gruppo-cerca': '' },
      h('h2', { class: 'sc-gruppo-titolo' }, 'Le tue richieste', h('span', { class: 'sc-gruppo-n' }, proprie.length)),
      h('div', { class: 'sc-elenco-schede' }, proprie.map(cartaRichiesta))));
  }
  return nodi;
}

// assenze già approvate di oggi e dei giorni dopo, un riquadro per giorno
function scPannelloProssime(approvate) {
  if (!approvate.length) return [statoVuoto({ icona: 'calendario', titolo: 'Nessuna assenza nelle prossime settimane', testo: 'Le assenze approvate compaiono qui, giorno per giorno.' })];
  const giorni = new Map();
  for (const x of approvate) { if (!giorni.has(x.data)) giorni.set(x.data, []); giorni.get(x.data).push(x); }
  const propria = stato.io?.livello === 'relativo';
  const annulla = async (x) => {
    if (!(await conferma(`Annulli l'assenza di ${x.nome} (${dataFrase(x.data)}, ${SC_QUANDO_FRASE[x.tipo]})? Tornerà presente e le sostituzioni già decise per questa persona verranno annullate.`,
      { titolo: 'Annullare l\'assenza?', ok: 'Annulla l\'assenza', annulla: 'Non annullare', pericolo: true }))) return;
    const r = await prova(() => api('DELETE', `/api/assenze/${x.id}`));
    if (!r) return;
    // se c'erano sostituzioni già decise sono state tolte: dico chi le aveva così le può avvisare
    const chi = [...new Set((r.sostituzioni_tolte || []).flatMap((t) => t.sostituti.map((s) => s.nome)))];
    messaggio(chi.length ? `Assenza annullata. Sostituzioni tolte: avvisa ${chi.join(', ')}.` : 'Assenza annullata.', false, chi.length ? 10000 : 0);
    vistaAdmin();
  };
  const apriVoce = (x) => {
    const chi = x.deciso_da_nome ? `${x.origine === 'admin' ? 'Inserita' : 'Approvata'} da ${scChi(x.deciso_da_nome, x.deciso_da_livello)}${x.deciso_il ? ` ${scQuando(x.deciso_il)}` : ''}.` : '';
    const sotto = [`${dataFrase(x.data)}, ${SC_QUANDO_FRASE[x.tipo]}.`, x.motivo ? `Motivo: ${x.motivo}.` : '', chi, x.oltre_massimale ? 'Approvata oltre il massimo di assenti.' : ''].filter(Boolean).join(' ');
    const dellaPropria = propria && x.del_coordinatore_relativo;
    menuAzioni(x.nome, dellaPropria ? [] : [{ testo: 'Annulla l\'assenza', icona: 'calendario-x', pericolo: true, azione: () => annulla(x) }],
      { sotto: dellaPropria ? `${sotto} La può annullare solo il Coordinatore assoluto.` : sotto });
  };
  return [...giorni.entries()].map(([data, lista]) => {
    const n = scGiorniA(data);
    return h('section', { class: 'sc-gruppo', 'data-gruppo-cerca': '' },
      h('h2', { class: 'sc-gruppo-titolo' }, dataLunga(data), n <= 1 ? badge(n === 0 ? 'oggi' : 'info', n === 0 ? 'Oggi' : 'Domani') : null),
      h('ul', { class: 'elenco' }, lista.map((x) => {
        const doppione = x.tipo !== 'GIORNO' && lista.some((y) => y.operatore_id === x.operatore_id && y.tipo === 'GIORNO');
        const li = voceElenco({ inizio: avatar(x.nome), titolo: x.nome,
          sotto: [h('span', { class: 'sc-riga' }, `${QUANDO_BREVE[x.tipo]}${x.motivo ? ` · ${x.motivo}` : ''}`),
            x.deciso_da_nome ? h('span', { class: 'sc-riga' }, `${x.origine === 'admin' ? 'Inserita' : 'Approvata'} da ${x.deciso_da_nome}`) : null],
          fine: [x.oltre_massimale ? badge('attesa', 'Oltre il massimo', 'allerta') : null, doppione ? badge('no', 'Doppione', 'allerta') : null],
          azione: () => apriVoce(x), etichetta: `${x.nome}, ${dataFrase(x.data)}, ${SC_QUANDO_FRASE[x.tipo]}: apri` });
        li.dataset.cerca = `${x.nome} ${x.motivo ?? ''}`.toLowerCase();
        return li;
      })));
  });
}

// richieste già decise negli ultimi 30 giorni, con chi le ha decise
function scPannelloDecise(decise) {
  if (!decise.length) return [statoVuoto({ icona: 'registro', titolo: 'Ancora niente', testo: 'Le richieste decise negli ultimi 30 giorni compaiono qui.' })];
  const gruppi = new Map();
  for (const r of decise) {
    const k = `${r.operatore_id}|${r.gruppo ?? `solo${r.id}`}|${r.esito}`;
    if (!gruppi.has(k)) gruppi.set(k, { ...r, righe: [] });
    gruppi.get(k).righe.push(r);
  }
  const ESITO = { approvata: ['ok', 'Approvata', 'spunta', 'Approvata'], rifiutata: ['no', 'Rifiutata', 'chiudi', 'Rifiutata'], annullata: ['neutro', 'Annullata', 'annulla', 'Annullata dal coordinamento'] };
  const voci = [...gruppi.values()];
  let mostrate = 20;
  const lista = h('ul', { class: 'elenco' });
  const altre = h('div', { class: 'riga sc-altre' });
  const disegna = () => {
    lista.replaceChildren(...voci.slice(0, mostrate).map((g) => {
      const [tipo, parola, ic, verbo] = ESITO[g.esito] ?? ESITO.approvata;
      const chi = g.deciso_da_nome ? `${verbo} da ${scChi(g.deciso_da_nome, g.deciso_da_livello)}` : verbo;
      const li = voceElenco({ inizio: avatar(g.nome), titolo: g.nome,
        sotto: [h('span', { class: 'sc-riga' }, descriviGiorni(g.righe).join(' + ')),
          h('span', { class: 'sc-riga' }, `${chi} · ${scQuando(g.deciso_il)}`),
          g.motivazione && g.esito === 'rifiutata' ? h('span', { class: 'sc-riga' }, `Motivo del rifiuto: ${g.motivazione}`) : null],
        fine: badge(tipo, parola, ic) });
      li.dataset.cerca = `${g.nome} ${g.deciso_da_nome ?? ''} ${g.motivo ?? ''}`.toLowerCase();
      return li;
    }));
    altre.replaceChildren(voci.length > mostrate ? bottone(`Mostra altre ${Math.min(20, voci.length - mostrate)}`, { azione: () => { mostrate += 20; disegna(); stato.dopoRicerca?.(); } }) : null);
  };
  disegna();
  return [h('section', { class: 'sc-gruppo' }, lista, altre)];
}

async function sRichieste(el) {
  azioniPagina({ testo: 'Inserisci assenza', icona: 'calendario-piu', primario: true, azione: apriInserisciAssenza });
  const pend = (await prova(() => api('GET', '/api/richieste'))) || [];
  stato.richieste = pend;
  const approvate = ((await prova(() => api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 35)}`))) || []).filter((x) => x.stato === 'approvata');
  const gruppi = raggruppaRichieste(pend);
  const nDecidere = gruppi.filter((g) => g.puoi_decidere).length;
  if (!['decidere', 'prossime', 'decise'].includes(stato.schedaRichieste)) stato.schedaRichieste = 'decidere';
  const pannello = h('div', { class: 'sc-pannello', role: 'tabpanel' });
  let decise = null;
  let giro = 0;
  const disegna = async (k) => {
    const mio = ++giro;
    let nodi;
    if (k === 'decidere') nodi = scPannelloDaDecidere(gruppi);
    else if (k === 'prossime') nodi = scPannelloProssime(approvate);
    else {
      if (!decise) {
        pannello.replaceChildren(scheletro(5));
        decise = (await prova(() => api('GET', '/api/richieste?decise=1&giorni=30'))) || [];
        if (mio !== giro) return;
      }
      nodi = scPannelloDecise(decise);
    }
    pannello.replaceChildren(...nodi, h('p', { class: 'sc-nessun-risultato aiuto', hidden: true }, 'Nessun risultato per questa ricerca.'));
    scFiltroRicerca(pannello);
  };
  stato.dopoRicerca = () => scFiltroRicerca(pannello);
  aggiungi(el,
    boxAnnulli(),
    linguette([{ chiave: 'decidere', testo: 'Da decidere', conta: nDecidere }, { chiave: 'prossime', testo: 'Assenze' }, { chiave: 'decise', testo: 'Decise' }],
      stato.schedaRichieste, (k) => { stato.schedaRichieste = k; disegna(k); }, 'Che cosa vuoi vedere'),
    pannello);
  await disegna(stato.schedaRichieste);
}
