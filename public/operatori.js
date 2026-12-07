'use strict';
// coordinamento: persone. Qui ci sono gli operatori (elenco, inviti, schede); i coordinatori sono in coordinatori.js

// propongo il codice di accesso dal nome: "Mario Rossi" -> "mrossi"
function suggerisciCodice(nome) {
  const parti = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/).map((p) => p.replace(/[^a-z0-9]/g, '')).filter(Boolean);
  if (!parti.length) return '';
  return (parti.length === 1 ? parti[0] : parti[0][0] + parti[parti.length - 1]).slice(0, 20);
}

const QUANDO_ASSENZA = { GIORNO: 'Giorno intero', M: 'Mattina', P: 'Pomeriggio' };
// da un orario del server alla data di quel giorno: "giovedì 3 dicembre"
const giornoDiTs = (ts) => dataFrase(new Date(ts).toLocaleDateString('sv-SE'));
const scadenzaTxt = (ts) => giornoDiTs(ts);

// accesso di un operatore: da invitare -> invitato (codice dato, non ancora usato) -> attivo.
// «reimposta» = nuovo codice per chi ha già l'accesso; «coordinatore» = la riga del coordinatore relativo, il cui accesso sta in «Coordinatori»
const statoAccesso = (o) => {
  if (o.coordinatore) return 'coordinatore';
  return o.registrato ? (o.invito_scade ? 'reimposta' : 'attivo') : (o.invito_scade ? 'invitato' : 'da_invitare');
};
function pillAccesso(o) {
  const s = statoAccesso(o);
  if (s === 'attivo') return badge('ok', 'Accesso attivo', 'spunta');
  if (s === 'da_invitare') return badge('neutro', 'Da invitare', 'busta');
  if (s === 'coordinatore') return badge('info', 'Coordinatore relativo', 'chiave');
  return badge('attesa', s === 'invitato' ? 'Invito in attesa' : 'Nuova password in attesa', 'orologio');
}
// per chi ha un codice in giro: fino a quando vale
const notaAccesso = (o) => (o.invito_scade && !o.coordinatore ? `Il codice vale fino a ${giornoDiTs(o.invito_scade)}` : null);

// il messaggio da mandare alla persona. coordinatore: aggiunge il secondo passaggio; nuovaPassword: chi ha già l'accesso
function testoInvito({ nome, login, codice, scade, coordinatore = false, nuovaPassword = false }) {
  const sito = location.origin;
  return [`Ciao ${nome},`,
    nuovaPassword ? 'ecco il codice per scegliere una nuova password su Turni ufficio.' : 'ecco come entrare in Turni ufficio.', '',
    `Sito: ${sito}`, `Codice utente: ${login}`,
    `Codice di invito: ${codice}`, `(si usa una volta sola, ${scade ? `vale fino a ${giornoDiTs(scade)}` : 'vale 7 giorni'})`, '',
    'Apri questo link e scegli la tua password:', `${sito}/?invito=${codice}`, '',
    'Se preferisci: apri il sito, tocca «Ho un codice di invito», incolla il codice e scegli una password di almeno 12 caratteri, con maiuscole, minuscole e numeri.',
    coordinatore ? 'Al primo accesso ti verrà chiesto di attivare anche la verifica a due passaggi, con un\'app sul telefono.' : null,
  ].filter((r) => r !== null).join('\n');
}

// copia un testo e lo dice sul tasto stesso (un messaggio in basso resterebbe sotto la finestra aperta)
async function copiaConEsito(tasto, testo, esito, area) {
  const ok = await copia(testo);
  const prima = [...tasto.childNodes];
  if (ok) {
    esito.textContent = '';
    tasto.replaceChildren(icona('spunta'), 'Copiato');
    setTimeout(() => tasto.replaceChildren(...prima), 2200);
  } else {
    esito.textContent = 'La copia non è riuscita. Seleziona il testo qui sotto e copialo a mano (sul telefono tieni premuto e scegli «Copia»).';
    const dettagli = area?.closest('details');
    if (dettagli) dettagli.open = true;
    area?.focus(); area?.select();
  }
}

// la finestra con i codici appena creati. righe = [{ nome, login, codice, scade, coordinatore, nuovaPassword }]
function foglioInviti(righe) {
  const esito = h('p', { class: 'pe-esito', role: 'status', 'aria-live': 'polite' });
  const uno = righe.length === 1;
  const carta = (r) => {
    const testo = testoInvito(r);
    const area = h('textarea', { readonly: true, rows: 9, class: 'mono', 'aria-label': `Messaggio per ${r.nome}` }, testo);
    const copiaMessaggio = h('button', { type: 'button', class: 'primario', onclick: () => copiaConEsito(copiaMessaggio, testo, esito, area) }, icona('copia'), 'Copia il messaggio');
    const copiaCodice = h('button', { type: 'button', onclick: () => copiaConEsito(copiaCodice, r.codice, esito, null) }, 'Copia solo il codice');
    return h('section', { class: 'pe-invito' },
      h('div', { class: 'pe-invito-testa' }, avatar(r.nome), h('div', null, h('strong', null, r.nome), h('div', { class: 'aiuto' }, `Codice utente: ${r.login}`))),
      h('div', { class: 'pe-codice-grande' }, h('span', { class: 'aiuto' }, 'Codice di invito'), h('code', null, r.codice),
        h('span', { class: 'aiuto' }, r.scade ? `Si usa una volta sola, vale fino a ${giornoDiTs(r.scade)}` : 'Si usa una volta sola, vale 7 giorni')),
      h('div', { class: 'riga' }, copiaMessaggio, copiaCodice),
      h('details', { class: 'pe-dettagli', open: uno && !mobile() }, h('summary', null, 'Leggi il messaggio', icona('chevron-giu')), area));
  };
  const tutti = h('button', { type: 'button', class: 'primario', onclick: () => copiaConEsito(tutti, righe.map(testoInvito).join('\n\n----------\n\n'), esito, null) }, icona('copia'), 'Copia tutti i messaggi');
  const d = dialogo(uno ? `Invito per ${righe[0].nome}` : `${righe.length} inviti pronti`,
    avviso('attenzione', 'Il codice si vede solo adesso', uno ? `Copia il messaggio e mandalo a ${righe[0].nome}. Se lo perdi, ne crei uno nuovo.` : 'Copia i messaggi e mandali alle persone. Se ne perdi uno, ne crei uno nuovo.'),
    uno ? null : h('div', { class: 'riga' }, tutti),
    esito, righe.map(carta),
    h('div', { class: 'riga' }, h('button', { type: 'button', onclick: () => d.close() }, 'Chiudi')));
  return d;
}

// crea un invito (o un nuovo codice, se ha già l'accesso) per ognuno e mostra i codici da copiare
let invitiInCorso = false;
async function creaInviti(ops) {
  if (invitiInCorso) return;
  invitiInCorso = true;
  try {
    const fatti = [];
    for (const o of ops) {
      const r = await prova(() => api('POST', '/api/inviti', { operatore_id: o.id, reimposta: Boolean(o.registrato) }));
      if (r) fatti.push({ id: o.id, nome: o.nome, login: String(o.codice).toLowerCase(), codice: r.codice, nuovaPassword: Boolean(o.registrato) });
    }
    if (!fatti.length) return;
    await vistaAdmin(); // la scadenza arriva dal server: ricarico l'elenco prima di mostrare i codici
    foglioInviti(fatti.map((f) => ({ ...f, scade: stato.operatori.find((x) => x.id === f.id)?.invito_scade })));
  } finally { invitiInCorso = false; }
}
// l'invito di una persona dall'elenco: se ne esiste già uno o ha già l'accesso chiedo prima
async function invitaPersona(o) {
  const s = statoAccesso(o);
  if (s === 'attivo' && !(await conferma(`Con il nuovo codice ${o.nome} sceglie una nuova password. Quando lo usa, la vecchia smette di valere e le sue sessioni aperte si chiudono.`,
    { titolo: `Reimpostare l'accesso di ${o.nome}?`, ok: 'Crea il codice' }))) return;
  if ((s === 'invitato' || s === 'reimposta') && !(await conferma('Il codice che aveva smette di valere. Il nuovo si vede una volta sola.',
    { titolo: `Nuovo codice per ${o.nome}?`, ok: 'Crea il codice' }))) return;
  creaInviti([o]);
}
const verboInvito = (o) => ({ da_invitare: 'Crea l\'invito', attivo: 'Reimposta l\'accesso' }[statoAccesso(o)] ?? 'Nuovo codice di invito');

// nome utente e simili: errore sotto il campo o in cima alla finestra
function mostraErroreForm(box, campi, e) {
  const sulCampo = { CODICE_USATO: campi.codice, LOGIN_USATO: campi.login };
  if (e.codice === 'CODICE_USATO' && campi.codice) campi.codice.errore('Questo codice è già usato da un\'altra persona: scegline un altro');
  else if (sulCampo[e.codice]) sulCampo[e.codice].errore(e.message);
  else mostraErrore(box, e);
}

function nuovoOperatore() {
  const nome = h('input', { id: 'no-nome', maxlength: 80, required: true, autocomplete: 'off', placeholder: 'es. Mario Rossi' });
  const codice = h('input', { id: 'no-codice', maxlength: 20, required: true, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'es. mrossi' });
  const pos = h('input', { id: 'no-pos', type: 'number', min: 1, inputmode: 'numeric' });
  const conInvito = interruttore('Crea subito l\'invito', { acceso: true, aiuto: 'Ottieni il codice da mandare alla persona per farla entrare nel sito' });
  const cNome = campo('Nome e cognome', nome);
  const cCodice = campo('Codice utente', codice, { aiuto: 'È il nome con cui entra nel sito (2-20 caratteri: lettere, cifre, punto, trattino). Si propone da solo, dopo la registrazione non si cambia più.' });
  const cPos = campo('Posizione nell\'Excel', pos, { aiuto: 'Il numero d\'ordine nel file Excel delle settimane tipo. Puoi lasciarla vuota.' });
  const errore = erroreModulo();
  const invia = h('button', { class: 'primario' }, 'Aggiungi');
  let codiceModificato = false;
  codice.addEventListener('input', () => { codiceModificato = true; cCodice.errore(''); });
  nome.addEventListener('input', () => { cNome.errore(''); if (!codiceModificato) codice.value = suggerisciCodice(nome.value); });
  const d = dialogo('Nuovo operatore', h('form', { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    errore.replaceChildren();
    cNome.errore(nome.value.trim().length < 2 ? 'Scrivi nome e cognome' : '');
    cCodice.errore(codice.value.trim().length < 2 ? 'Scrivi un codice di almeno 2 caratteri' : '');
    if (nome.value.trim().length < 2 || codice.value.trim().length < 2) return;
    invia.disabled = true;
    try {
      const r = await api('POST', '/api/operatori', { nome: nome.value.trim(), codice: codice.value.trim(), posizione: pos.value ? Number(pos.value) : undefined });
      const nuovo = { id: r.id, nome: nome.value.trim(), codice: codice.value.trim().toLowerCase(), registrato: false };
      d.close();
      messaggio(`${nuovo.nome} è stato aggiunto`);
      if (conInvito.querySelector('input').checked) creaInviti([nuovo]); else vistaAdmin();
    } catch (e) { mostraErroreForm(errore, { codice: cCodice }, e); invia.disabled = false; }
  } },
  cNome, cCodice,
  conInvito,
  h('details', { class: 'pe-dettagli' }, h('summary', null, 'Altre opzioni', icona('chevron-giu')), cPos),
  errore,
  h('div', { class: 'riga' }, invia, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
  if (!mobile()) nome.focus();
}

// aggiungere tanti operatori in una volta: un nome per riga (codice e posizione si propongono da soli)
function piuOperatori() {
  const area = h('textarea', { id: 'po-nomi', rows: 9, placeholder: 'Un nome per riga, per esempio:\nMario Rossi\nAnna Bianchi\nLuca Verdi', autocapitalize: 'words' });
  const posizioni = interruttore('Dai un numero d\'ordine', { acceso: true, aiuto: 'Le posizioni 1, 2, 3… in fila, per l\'Excel delle settimane tipo' });
  const crea = h('button', { class: 'primario', disabled: true }, 'Aggiungi');
  const nomiScritti = () => [...new Set(area.value.split('\n').map((x) => x.trim()).filter(Boolean))];
  const conta = h('p', { class: 'aiuto', 'aria-live': 'polite' });
  const cArea = campo('Nomi, uno per riga', area, { aiuto: 'Il codice di accesso si propone da solo dal nome (mrossi, abianchi…). Gli inviti li crei dopo, dall\'elenco.' });
  const errore = erroreModulo();
  const aggiornaConta = () => {
    const n = nomiScritti().length;
    conta.textContent = !n ? '' : n > 60 ? `${n} nomi: al massimo 60 alla volta` : `${n} ${n === 1 ? 'persona da aggiungere' : 'persone da aggiungere'}`;
    crea.disabled = !n || n > 60;
  };
  area.addEventListener('input', aggiornaConta);
  const d = dialogo('Più operatori insieme', h('form', { onsubmit: async (ev) => {
    ev.preventDefault();
    const nomi = nomiScritti();
    if (!nomi.length || nomi.length > 60) return;
    crea.disabled = true; area.disabled = true;
    let ultima = Math.max(0, ...stato.operatori.map((o) => o.posizione ?? 0));
    const conPosizione = posizioni.querySelector('input').checked;
    const esiti = { ok: [], errori: [] };
    for (const [i, nome] of nomi.entries()) {
      crea.textContent = `Aggiungo ${i + 1} di ${nomi.length}…`;
      const base = suggerisciCodice(nome);
      let fatto = false;
      for (let k = 0; k < 8 && !fatto; k++) {
        try {
          await api('POST', '/api/operatori', { nome, codice: k ? `${base.slice(0, 17)}${k + 1}` : base, posizione: conPosizione ? ultima + 1 : undefined });
          esiti.ok.push(nome); fatto = true; if (conPosizione) ultima += 1;
        } catch (e) {
          if (e.codice === 'RETE') { esiti.errori.push(`${nome}: ${e.message}`); fatto = true; break; }
          if (e.codice !== 'CODICE_USATO') { esiti.errori.push(`${nome}: ${e.message}`); fatto = true; }
        }
      }
      if (!fatto) esiti.errori.push(`${nome}: non trovo un codice libero`);
    }
    d.close();
    messaggio(`${esiti.ok.length === 1 ? 'Aggiunta 1 persona' : `Aggiunte ${esiti.ok.length} persone`}${esiti.errori.length ? `, ${esiti.errori.length} non aggiunte` : ''}`, esiti.errori.length > 0);
    if (esiti.ok.length) stato.filtroOperatori = 'da_invitare';
    await vistaAdmin();
    if (esiti.errori.length) {
      const e = dialogo('Alcuni nomi non sono stati aggiunti', h('ul', null, esiti.errori.map((x) => h('li', null, x))), h('div', { class: 'riga' }, h('button', { class: 'primario', onclick: () => e.close() }, 'Chiudi')));
    }
  } }, cArea, conta, posizioni, errore,
  h('div', { class: 'riga' }, crea, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
  aggiornaConta();
  area.focus();
}

// scelgo chi invitare tra quelli che non hanno ancora l'accesso
function invitaPiuPersone() {
  const daInvitare = stato.operatori.filter((o) => statoAccesso(o) === 'da_invitare');
  if (!daInvitare.length) { messaggio('Tutti hanno già un invito o l\'accesso'); return; }
  const scelti = new Set(daInvitare.map((o) => o.id));
  const crea = h('button', { type: 'button', class: 'primario' });
  const tutti = h('button', { type: 'button', class: 'discreto piccolo' });
  const caselle = daInvitare.map((o) => {
    const c = h('input', { type: 'checkbox', checked: true, onchange: () => { if (c.checked) scelti.add(o.id); else scelti.delete(o.id); aggiorna(); } });
    return { c, riga: h('li', null, h('label', { class: 'pe-scelta-riga' }, c, avatar(o.nome), h('span', { class: 'pe-nome' }, h('strong', null, o.nome), h('span', { class: 'pe-codice' }, o.codice)),
      h('span', { class: 'pe-casella' }, icona('spunta')))) };
  });
  function aggiorna() {
    const n = scelti.size;
    crea.disabled = !n;
    crea.textContent = n === 1 ? 'Crea 1 invito' : `Crea ${n} inviti`;
    tutti.textContent = n === daInvitare.length ? 'Togli tutti' : 'Scegli tutti';
  }
  tutti.addEventListener('click', () => {
    const tuttiScelti = scelti.size === daInvitare.length;
    daInvitare.forEach((o, i) => { caselle[i].c.checked = !tuttiScelti; if (tuttiScelti) scelti.delete(o.id); else scelti.add(o.id); });
    aggiorna();
  });
  crea.addEventListener('click', () => { const ops = daInvitare.filter((o) => scelti.has(o.id)); d.close(); creaInviti(ops); });
  const d = dialogo('Chi vuoi invitare?', h('p', { class: 'aiuto' }, 'Ogni persona riceve un codice da usare una volta sola, valido 7 giorni. I codici si vedono subito dopo.'),
    h('div', { class: 'riga' }, tutti),
    h('ul', { class: 'elenco pe-scelte' }, caselle.map((x) => x.riga)),
    h('div', { class: 'riga' }, crea, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla')));
  aggiorna();
}

// disattivare e riattivare
async function disattivaOperatore(o) {
  const incarichi = o.incarichi ? ` Ha ${o.incarichi} ${o.incarichi === 1 ? 'incarico' : 'incarichi'} nelle settimane tipo: non compaiono più nella griglia, quindi conviene darli prima a qualcun altro.` : '';
  if (!(await conferma(`Non può più entrare e sparisce da griglia e proposte. Lo storico resta e lo puoi riattivare quando vuoi.${incarichi} Le sue richieste di assenza in attesa vengono chiuse e le sostituzioni future che doveva fare tornano da decidere.`,
    { titolo: `Disattivare ${o.nome}?`, ok: 'Disattiva', pericolo: true }))) return;
  const r = await prova(() => api('POST', `/api/operatori/${o.id}/attivo`, { attivo: false }));
  if (!r) return;
  chiudiCassetto();
  messaggio(`${o.nome} è stato disattivato`);
  mostraDecisioniTolte(r.decisioni_tolte, 'disattivato');
  vistaAdmin();
}
async function riattivaOperatore(o) {
  if (await prova(() => api('POST', `/api/operatori/${o.id}/attivo`, { attivo: true }))) { messaggio(`${o.nome} è di nuovo attivo`); vistaAdmin(); }
}

// chi ha già l'accesso da operatore diventa coordinatore relativo (lo fa solo l'assoluto)
async function promuoviOperatore(o) {
  if (!(await conferma(`${o.nome} potrà gestire assenze, richieste e griglia come te, e resta nei turni. Se adesso è dentro il sito dovrà rientrare.`,
    { titolo: `${o.nome} diventa coordinatore relativo?`, ok: 'Sì, fallo coordinatore' }))) return;
  const r = await prova(() => api('POST', `/api/operatori/${o.id}/promuovi`, {}));
  if (!r) return;
  chiudiCassetto();
  messaggio(`${o.nome} ora è coordinatore relativo. Entra con il nome utente «${r.login}» e la password di sempre.`);
  vistaAdmin();
}

// scheda laterale di un operatore: accesso, dati e prossime assenze
async function schedaOperatore(o, tr) {
  document.querySelectorAll('tr.scelta').forEach((r) => r.classList.remove('scelta'));
  tr?.classList.add('scelta');
  const s = statoAccesso(o);
  const nome = h('input', { id: 'so-nome', value: o.nome, maxlength: 80, required: true });
  const codice = h('input', { id: 'so-codice', value: o.codice, maxlength: 20, disabled: Boolean(o.registrato), autocapitalize: 'none', spellcheck: 'false' });
  const pos = h('input', { id: 'so-pos', type: 'number', min: 1, inputmode: 'numeric', value: o.posizione ?? '' });
  const assenze = (await api('GET', `/api/assenze?da=${oggi()}&a=${piu(oggi(), 60)}`).catch(() => [])).filter((x) => x.operatore_id === o.id);
  const spiega = {
    da_invitare: 'Non ha ancora un accesso. Crea un invito: ottieni un codice da usare una volta sola, valido 7 giorni.',
    invitato: `Invito creato e non ancora usato: il codice vale fino a ${o.invito_scade ? giornoDiTs(o.invito_scade) : '…'}. Il codice si vede solo alla creazione: se l'hai perso, creane uno nuovo (quello di prima smette di valere).`,
    attivo: 'Ha l\'accesso. Se ha dimenticato la password, crea un nuovo codice: con quello ne sceglie una nuova.',
    reimposta: `Sta per scegliere una nuova password: il codice vale fino a ${o.invito_scade ? giornoDiTs(o.invito_scade) : '…'}. Fino ad allora vale ancora la vecchia.`,
    coordinatore: 'Questa persona è anche il coordinatore relativo. Il suo accesso si gestisce dalla scheda «Coordinatori».',
  }[s];
  const bottoneAccesso = s === 'coordinatore'
    ? bottone('Vai a «Coordinatori»', { icona: 'persone', azione: () => { stato.schedaPersone = 'coordinatori'; vistaAdmin(); } })
    : bottone(verboInvito(o), { icona: 'chiave', classe: s === 'da_invitare' ? 'primario' : '', azione: () => invitaPersona(o) });
  const salva = h('button', { class: 'primario' }, 'Salva');
  apriCassetto(o.nome,
    h('div', { class: 'pe-scheda-testa' }, avatar(o.nome), h('div', { class: 'pe-nome' }, h('strong', null, o.nome), h('span', { class: 'pe-codice' }, `codice ${o.codice}`)), pillAccesso(o)),
    h('section', { class: 'pe-blocco' }, h('h3', null, 'Accesso'), h('p', { class: 'aiuto' }, spiega), h('div', { class: 'riga' }, bottoneAccesso)),
    // solo l'assoluto: chi ha già il suo accesso può diventare coordinatore relativo
    stato.io?.puo_gestire_coordinatori && o.registrato && s !== 'coordinatore' ? h('section', { class: 'pe-blocco' }, h('h3', null, 'Coordinatore relativo'),
      h('p', { class: 'aiuto' }, 'Può diventare coordinatore relativo: gestisce assenze, richieste e griglia come te e resta nei turni. Entra con lo stesso nome utente e la stessa password; la prima volta attiva la verifica a due passaggi.'),
      h('div', { class: 'riga' }, bottone('Fai coordinatore relativo', { icona: 'persone', azione: () => promuoviOperatore(o) }))) : null,
    h('form', { class: 'pe-blocco', onsubmit: async (ev) => {
      ev.preventDefault();
      salva.disabled = true;
      const r = await prova(() => api('PUT', `/api/operatori/${o.id}`, { nome: nome.value, codice: codice.value, posizione: pos.value ? Number(pos.value) : null }));
      salva.disabled = false;
      if (r) { messaggio('Dati aggiornati'); vistaAdmin(); }
    } },
    h('h3', null, 'Dati'),
    campo('Nome e cognome', nome),
    campo('Codice utente', codice, { aiuto: o.registrato ? 'Dopo la registrazione non si può più cambiare.' : null }),
    campo('Posizione nell\'Excel', pos, { aiuto: 'Il numero d\'ordine nel file Excel delle settimane tipo.' }),
    h('div', { class: 'riga' }, salva)),
    h('section', { class: 'pe-blocco' }, h('h3', null, 'Assenze nei prossimi 60 giorni'),
      assenze.length ? h('ul', { class: 'elenco senza-bordo' }, assenze.slice(0, 8).map((x) => voceElenco({ titolo: dataFrase(x.data), sotto: QUANDO_ASSENZA[x.tipo],
        fine: x.stato === 'in_attesa_admin' ? badge('attesa', 'Da approvare', 'orologio') : badge('ok', 'Approvata', 'spunta') })))
        : h('p', { class: 'aiuto' }, 'Nessuna assenza segnata.'),
      assenze.length > 8 ? h('p', { class: 'aiuto' }, `… e altre ${assenze.length - 8}`) : null),
    s === 'coordinatore' ? null : h('section', { class: 'pe-blocco pe-delicato' }, h('h3', null, 'Non lavora più qui?'),
      h('p', { class: 'aiuto' }, 'Disattivandolo non si cancella niente: non può più entrare e sparisce da griglia e proposte. Lo storico resta e lo puoi riattivare quando vuoi.'),
      h('div', { class: 'riga' }, bottone('Disattiva', { icona: 'lucchetto', classe: 'pericolo', azione: () => disattivaOperatore(o) }))));
  if (!mobile()) nome.focus();
}

// menu dei tre puntini di una riga
function menuPersona(o, disattivata) {
  if (disattivata) { menuAzioni(o.nome, [{ testo: 'Riattiva', icona: 'aggiorna', azione: () => riattivaOperatore(o) }], { sotto: 'Persona disattivata' }); return; }
  const s = statoAccesso(o);
  menuAzioni(o.nome, [
    { testo: 'Modifica i dati', icona: 'modifica', azione: () => schedaOperatore(o, document.querySelector(`tr[data-id="${o.id}"]`)) },
    s === 'coordinatore' ? { testo: 'Gestisci l\'accesso', icona: 'chiave', azione: () => { stato.schedaPersone = 'coordinatori'; vistaAdmin(); } }
      : { testo: verboInvito(o), icona: 'chiave', azione: () => invitaPersona(o) },
    ...(s === 'coordinatore' ? [] : [null, { testo: 'Disattiva', icona: 'lucchetto', pericolo: true, azione: () => disattivaOperatore(o) }]),
  ], { sotto: `Codice utente: ${o.codice}` });
}

async function sOperatori(el) {
  el.classList.add('piatto');
  const scheda = stato.schedaPersone === 'coordinatori' ? 'coordinatori' : 'operatori';
  el.append(linguette([{ chiave: 'operatori', testo: 'Operatori' }, { chiave: 'coordinatori', testo: 'Coordinatori' }], scheda,
    (k) => { stato.schedaPersone = k; vistaAdmin(); }, 'Persone'));
  if (scheda === 'coordinatori') return sCoordinatori(el);
  return elencoOperatori(el);
}

async function elencoOperatori(el) {
  const [assenze, inattivi] = await Promise.all([
    api('GET', `/api/assenze?da=${oggi()}&a=${oggi()}`).catch(() => []),
    api('GET', '/api/operatori?inattivi=1').catch(() => []),
  ]);
  const assenteOggi = new Set(assenze.filter((x) => x.data === oggi() && x.stato === 'approvata').map((x) => x.operatore_id));
  const attivi = stato.operatori;
  const tot = attivi.length;
  const daInvitare = attivi.filter((o) => statoAccesso(o) === 'da_invitare').length;

  azioniPagina(
    { testo: 'Altro', icona: 'altro', azione: () => menuAzioni('Operatori', [
      { testo: 'Più operatori insieme', icona: 'persone', azione: piuOperatori },
      { testo: 'Invita più persone', icona: 'busta', azione: invitaPiuPersone, conta: daInvitare || null, disabilitato: !daInvitare },
    ]) },
    { testo: 'Nuovo operatore', icona: 'utente-piu', primario: true, azione: nuovoOperatore });

  if (!tot && !inattivi.length) {
    aggiungi(el, statoVuoto({ icona: 'persone', titolo: 'Non c\'è ancora nessun operatore', testo: 'Aggiungi la prima persona: bastano nome e cognome. Poi crei l\'invito e glielo mandi.',
      azioni: [bottone('Nuovo operatore', { icona: 'piu', classe: 'primario', azione: nuovoOperatore }), bottone('Più operatori insieme', { azione: piuOperatori })] }));
    return;
  }

  const GRUPPI = {
    tutti: () => true,
    da_invitare: (o) => statoAccesso(o) === 'da_invitare',
    invito: (o) => ['invitato', 'reimposta'].includes(statoAccesso(o)),
    attivo: (o) => ['attivo', 'coordinatore'].includes(statoAccesso(o)),
    assenti: (o) => assenteOggi.has(o.id),
  };
  const NOMI = { tutti: 'Tutti', da_invitare: 'Da invitare', invito: 'Invito in attesa', attivo: 'Con accesso', assenti: 'Assenti oggi', disattivati: 'Disattivati' };
  const numero = (k) => (k === 'disattivati' ? inattivi.length : attivi.filter(GRUPPI[k]).length);
  const chiaviFiltri = Object.keys(NOMI).filter((k) => k === 'tutti' || numero(k));
  if (!chiaviFiltri.includes(stato.filtroOperatori)) stato.filtroOperatori = 'tutti';

  // posizioni uguali: nell'Excel non si capisce più chi è «OPERATORE n»
  const perPosizione = new Map();
  for (const o of attivi) if (o.posizione != null) perPosizione.set(o.posizione, [...(perPosizione.get(o.posizione) ?? []), o]);
  const doppie = [...perPosizione].filter(([, l]) => l.length > 1);

  // una riga per persona: sul computer riga di tabella, sul telefono scheda
  const righe = new Map();
  const costruisciRiga = (o, disattivata) => {
    const s = statoAccesso(o);
    const apri = () => schedaOperatore(o, tr);
    const inline = disattivata ? bottone('Riattiva', { classe: 'piccolo pe-invita', azione: (e) => { e.stopPropagation(); riattivaOperatore(o); } })
      : s === 'da_invitare' ? bottone('Crea invito', { classe: 'piccolo pe-invita', azione: (e) => { e.stopPropagation(); invitaPersona(o); } }) : null;
    const nota = disattivata ? null : notaAccesso(o);
    const tr = h('tr', { class: 'pe-riga', 'data-id': o.id, tabindex: disattivata ? null : '0', onclick: disattivata ? null : apri,
      onkeydown: disattivata ? null : (e) => { if (e.key === 'Enter' && e.target === tr) apri(); } },
    h('td', { class: 'pe-td-chi' }, h('div', { class: 'pe-chi' }, avatar(o.nome), h('span', { class: 'pe-nome' }, h('strong', null, o.nome), h('span', { class: 'pe-codice' }, o.codice)))),
    h('td', { class: 'pe-td-stato' }, h('div', { class: 'pe-stato' }, disattivata ? badge('neutro', 'Disattivato', 'lucchetto') : pillAccesso(o),
      !disattivata && assenteOggi.has(o.id) ? badge('no', 'Assente oggi', 'calendario-x') : null, nota ? h('span', { class: 'pe-nota' }, nota) : null)),
    h('td', { class: 'pe-td-azioni' }, h('div', { class: 'pe-azioni' }, inline, disattivata ? null
      : bottone(`Altre azioni per ${o.nome}`, { icona: 'altro', classe: 'discreto pe-menu', soloIcona: true, azione: (e) => { e.stopPropagation(); menuPersona(o, false); } }))));
    return tr;
  };
  for (const o of attivi) righe.set(o.id, costruisciRiga(o, false));
  for (const o of inattivi) righe.set(o.id, costruisciRiga(o, true));

  // ordine: nessuno = quello del server (per nome)
  let ordine = null;
  const grado = { da_invitare: 0, invitato: 1, reimposta: 2, attivo: 3, coordinatore: 4 };
  const confronta = (a, b) => (ordine.chiave === 'accesso' ? (grado[statoAccesso(a)] ?? 9) - (grado[statoAccesso(b)] ?? 9) : 0) || a.nome.localeCompare(b.nome, 'it');
  const intestazioni = [];
  const testa = (testo, chiave) => {
    const tasto = h('button', { type: 'button', class: 'pe-ordina', onclick: () => { ordine = ordine?.chiave === chiave && ordine.verso === 1 ? { chiave, verso: -1 } : { chiave, verso: 1 }; disegna(); } });
    const th = h('th', { scope: 'col', 'aria-sort': 'none' }, tasto);
    intestazioni.push({ th, tasto, testo, chiave });
    return th;
  };

  // controlli: ricerca (sul telefono, sul computer c'è quella in alto), filtri
  const campoRicerca = h('input', { type: 'search', placeholder: 'Cerca per nome o codice', autocomplete: 'off', 'aria-label': 'Cerca un operatore', oninput: () => disegna() });
  const filtri = h('div', { class: 'pe-filtri', role: 'group', 'aria-label': 'Mostra solo' },
    chiaviFiltri.map((k) => h('button', { type: 'button', class: 'pe-filtro', 'data-k': k, onclick: () => { stato.filtroOperatori = k; disegna(); } }, NOMI[k], h('span', { class: 'n' }, numero(k)))));
  const selezione = h('select', { class: 'pe-seleziona', 'aria-label': 'Mostra solo', onchange: () => { stato.filtroOperatori = selezione.value; disegna(); } },
    chiaviFiltri.map((k) => h('option', { value: k }, `Mostra: ${NOMI[k]} (${numero(k)})`)));

  const corpo = h('tbody');
  const tabella = h('table', { class: 'pe-tabella' },
    h('thead', null, h('tr', null, testa('Persona', 'nome'), testa('Accesso', 'accesso'), h('th', { scope: 'col', 'aria-label': 'Azioni' }))), corpo);
  const piede = h('p', { class: 'pe-piede', 'aria-live': 'polite' });
  const nessuno = h('div', { class: 'pe-nessuno' }, statoVuoto({ icona: 'cerca', titolo: 'Nessuna persona trovata', testo: 'Prova con un altro nome o cambia il filtro.',
    azioni: [bottone('Mostra tutti', { azione: () => { stato.filtroOperatori = 'tutti'; campoRicerca.value = ''; const g = $('#cerca'); if (g) g.value = ''; disegna(); } })] }));
  const invitaTutti = h('div', { class: 'pe-invita-tutti' });
  const elenco = h('div', { class: 'pe-elenco' }, tabella);

  function disegna() {
    const q = (mobile() ? campoRicerca.value : $('#cerca').value).trim().toLowerCase();
    const filtro = stato.filtroOperatori;
    const fonte = filtro === 'disattivati' ? inattivi : attivi;
    let visibili = fonte.filter((o) => (filtro === 'disattivati' || GRUPPI[filtro](o)) && (!q || `${o.nome} ${o.codice}`.toLowerCase().includes(q)));
    if (ordine) visibili = [...visibili].sort((a, b) => ordine.verso * confronta(a, b));
    corpo.replaceChildren(...visibili.map((o) => righe.get(o.id)));
    elenco.hidden = !visibili.length;
    nessuno.hidden = Boolean(visibili.length);
    piede.textContent = `${visibili.length} di ${fonte.length} ${filtro === 'disattivati' ? 'persone disattivate' : 'operatori'}`;
    for (const b of filtri.children) b.setAttribute('aria-pressed', String(b.dataset.k === filtro));
    selezione.value = filtro;
    for (const { th, tasto, testo, chiave } of intestazioni) {
      const attiva = ordine?.chiave === chiave;
      th.setAttribute('aria-sort', attiva ? (ordine.verso === 1 ? 'ascending' : 'descending') : 'none');
      tasto.replaceChildren(testo, attiva ? icona(ordine.verso === 1 ? 'chevron-su' : 'chevron-giu') : null);
    }
    const n = attivi.filter(GRUPPI.da_invitare).length;
    invitaTutti.replaceChildren(filtro === 'da_invitare' && n ? avviso('info', null, n === 1 ? 'Una persona non ha ancora un accesso.' : `${n} persone non hanno ancora un accesso.`,
      bottone('Crea gli inviti', { classe: 'primario', azione: invitaPiuPersone })) : null);
    if (invitaTutti.firstChild) invitaTutti.firstChild.classList.add('compatto');
  }
  stato.dopoRicerca = disegna;

  const sintesi = [`${tot} ${tot === 1 ? 'operatore' : 'operatori'}`, `${numero('attivo')} con accesso`, daInvitare ? `${daInvitare} da invitare` : null, numero('invito') ? `${numero('invito')} con invito in attesa` : null].filter(Boolean).join(' · ');
  aggiungi(el,
    h('p', { class: 'pe-sintesi' }, sintesi),
    doppie.length ? avviso('attenzione', doppie.length === 1 ? 'Due operatori hanno la stessa posizione' : 'Alcuni operatori hanno la stessa posizione',
      `La posizione collega ognuno alla sua riga «OPERATORE n» del file Excel: conviene che sia diversa per ognuno. Posizione ${doppie[0][0]}: ${doppie[0][1].map((o) => o.nome).join(', ')}${doppie.length > 1 ? `, e altre ${doppie.length - 1}` : ''}.`,
      doppie[0][1].map((o) => bottone(`Correggi ${o.nome}`, { classe: 'piccolo', azione: () => schedaOperatore(o, righe.get(o.id)) }))) : null,
    h('div', { class: 'pe-strumenti' }, h('div', { class: 'pe-ricerca' }, icona('cerca'), campoRicerca), selezione, filtri),
    invitaTutti, elenco, nessuno, piede,
    h('details', { class: 'pe-dettagli pe-guida', open: numero('attivo') === 0 },
      h('summary', null, 'Come far entrare una persona nel sito', icona('chevron-giu')),
      h('ol', { class: 'pe-passi' },
        h('li', null, h('strong', null, 'Aggiungi la persona.'), ' Bastano nome e cognome: il codice utente si propone da solo.'),
        h('li', null, h('strong', null, 'Crea l\'invito.'), ' Ottieni un codice da usare una volta sola, valido 7 giorni.'),
        h('li', null, h('strong', null, 'Mandale il messaggio.'), ' Con il codice si registra e sceglie la sua password.'))),
    h('div', { class: 'barra-azioni pe-solo-telefono' }, bottone('Nuovo operatore', { icona: 'utente-piu', classe: 'primario', azione: nuovoOperatore })));
  disegna();
}
