'use strict';
// coordinamento: i due coordinatori (assoluto e relativo). L'assoluto li gestisce, il relativo vede il proprio profilo

const TESTI_LIVELLI = [
  ['Coordinatore assoluto', 'Responsabile di tutto il sistema. Non partecipa ai turni. Decide le assenze di tutti, anche quelle del coordinatore relativo, e sceglie chi può entrare.'],
  ['Coordinatore relativo', 'Fa le stesse cose di gestione (griglia, richieste, impostazioni). Se è assente, chiede l\'autorizzazione al coordinatore assoluto. Può partecipare ai turni, se vuole.'],
];
const spiegaLivelli = (aperta) => h('details', { class: 'pe-dettagli', open: aperta },
  h('summary', null, 'Che differenza c\'è tra assoluto e relativo?', icona('chevron-giu')),
  h('dl', { class: 'pe-livelli' }, TESTI_LIVELLI.flatMap(([titolo, frase]) => [h('dt', null, titolo), h('dd', null, frase)])));

// nome da mostrare: lo leggono gli operatori negli avvisi («Approvata da Rita Bassi»)
function cambiaNomeCoordinatore(c) {
  const nome = h('input', { id: 'cn-nome', value: c.nome, maxlength: 80, required: true, autocomplete: 'off' });
  const cNome = campo('Nome e cognome', nome, { aiuto: 'È il nome che gli operatori leggono negli avvisi, per esempio «Approvata da Rita Bassi».' });
  const errore = erroreModulo();
  const salva = h('button', { class: 'primario' }, 'Salva');
  const d = dialogo('Cambia il nome', h('form', { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    errore.replaceChildren();
    cNome.errore(nome.value.trim().length < 2 ? 'Scrivi almeno 2 caratteri' : '');
    if (nome.value.trim().length < 2) return;
    salva.disabled = true;
    try {
      const r = await api('PUT', `/api/coordinatori/${c.id}`, { nome: nome.value.trim() });
      if (c.id === stato.io?.utente_id) { stato.io.nome = r.nome; $('#utente').textContent = r.nome; }
      d.close(); messaggio('Nome cambiato'); vistaAdmin();
    } catch (e) { mostraErrore(errore, e); salva.disabled = false; }
  } }, cNome, errore, h('div', { class: 'riga' }, salva, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
  if (!mobile()) { nome.focus(); nome.select(); }
}

// «Partecipo ai turni»: acceso mette la persona nella griglia, spento la toglie (con conferma, perché le sostituzioni future tornano da decidere)
function interruttoreTurni(c, { suo }) {
  const url = suo ? '/api/io/calendario' : `/api/coordinatori/${c.id}/calendario`;
  const chi = suo ? 'Sei' : `${c.nome} è`;
  const tu = (a, b) => (suo ? a : b);
  const r = interruttore(tu('Partecipo ai turni', 'Partecipa ai turni'), {
    acceso: c.in_calendario,
    aiuto: tu('Acceso: compari nella griglia e puoi chiedere assenze, che approva il coordinatore assoluto. Spento: non compari e non fai incarichi.',
      'Acceso: compare nella griglia e può chiedere assenze, che approvi tu. Spento: non compare e non fa incarichi.'),
    cambia: async (si) => {
      const inp = r.querySelector('input');
      if (!si && !(await conferma(tu('Esci dalla griglia: le sostituzioni future che dovevi fare tornano da decidere e le tue richieste in attesa vengono chiuse. Lo storico resta e puoi rientrare quando vuoi.',
        `${c.nome} esce dalla griglia: le sostituzioni future che doveva fare tornano da decidere e le sue richieste in attesa vengono chiuse. Lo storico resta e può rientrare quando vuole.`),
      { titolo: tu('Uscire dai turni?', `Togliere ${c.nome} dai turni?`), ok: tu('Esci dai turni', 'Toglilo dai turni'), pericolo: true }))) { inp.checked = true; return; }
      inp.disabled = true;
      const x = await prova(() => api('POST', url, { partecipa: si }));
      if (!x) { inp.checked = !si; inp.disabled = false; return; }
      messaggio(si ? `${chi} nei turni` : `${chi} fuori dai turni`);
      if (!si && x.incarichi_in_griglia) messaggio(`${tu('Hai', 'Ha')} ancora ${x.incarichi_in_griglia} ${x.incarichi_in_griglia === 1 ? 'casella' : 'caselle'} nella griglia: restano scritte, ma non valgono finché ${tu('sei', 'è')} fuori dai turni`, false, 9000);
      if (x.decisioni_tolte?.length) mostraDecisioniTolte(x.decisioni_tolte, 'disattivato');
      vistaAdmin();
    } });
  return r;
}

// l'assoluto invita il relativo: nome e se partecipa ai turni (persona nuova, già presente, oppure no)
function invitaRelativo(pre = {}) {
  const nome = h('input', { id: 'ir-nome', value: pre.nome ?? '', maxlength: 80, required: true, autocomplete: 'off', placeholder: 'es. Rita Bassi' });
  const login = h('input', { id: 'ir-login', maxlength: 40, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'lo propongo io dal nome' });
  const cNome = campo('Nome e cognome', nome);
  const cLogin = campo('Codice utente', login, { aiuto: 'Da 3 a 40 caratteri: lettere, cifre, punto, trattino. Lo comunichi alla persona insieme al codice di invito.' });
  const liberi = stato.operatori.filter((o) => !o.registrato && !o.coordinatore);
  let scelta = pre.calendario ?? 'fuori';
  if (scelta === 'esistente' && !liberi.some((o) => o.id === pre.operatore_id)) scelta = 'fuori';
  const chi = h('select', { id: 'ir-chi', 'aria-label': 'Persona già nei turni' }, liberi.map((o) => h('option', { value: o.id, selected: o.id === pre.operatore_id }, o.nome)));
  const cChi = campo('Quale persona?', chi, { aiuto: 'Solo chi non ha ancora un accesso. Il suo storico resta com\'è.' });
  const opzioni = [['fuori', 'No, fa solo il coordinatore', 'Non compare nella griglia e non chiede assenze.'],
    ['nuovo', 'Sì, è una persona nuova', 'Entra nella griglia in fondo all\'elenco, quando si registra.'],
    ...(liberi.length ? [['esistente', 'Sì, è già tra gli operatori', 'Si collega alla persona che sceglierai: i suoi incarichi restano.']] : [])];
  const gruppo = h('div', { class: 'pe-scelte-radio', role: 'radiogroup', 'aria-label': 'Partecipa ai turni?' });
  const mostra = () => { cChi.hidden = scelta !== 'esistente'; };
  gruppo.append(opzioni.map(([valore, titolo, frase]) => {
    const r = h('input', { type: 'radio', name: 'ir-turni', value: valore, checked: valore === scelta, onchange: () => { scelta = valore; mostra(); } });
    return h('label', { class: 'pe-scelta' }, r, h('span', { class: 'pe-scelta-testo' }, h('strong', null, titolo), h('small', null, frase)), h('span', { class: 'pe-pallino' }));
  }));
  const errore = erroreModulo();
  const invia = h('button', { class: 'primario' }, 'Crea l\'invito');
  const d = dialogo('Invita il coordinatore relativo', h('form', { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    errore.replaceChildren(); cNome.errore(''); cLogin.errore('');
    if (nome.value.trim().length < 2) { cNome.errore('Scrivi nome e cognome'); return; }
    invia.disabled = true;
    try {
      const corpo = { nome: nome.value.trim(), calendario: scelta };
      if (login.value.trim()) corpo.login = login.value.trim();
      if (scelta === 'esistente') corpo.operatore_id = Number(chi.value);
      const r = await api('POST', '/api/coordinatori/inviti', corpo);
      d.close();
      messaggio('Invito creato');
      stato.schedaPersone = 'coordinatori';
      await vistaAdmin();
      foglioInviti([{ nome: corpo.nome, login: r.login, codice: r.codice, scade: r.scade_il, coordinatore: true }]);
    } catch (e) {
      if (e.codice === 'LOGIN_USATO' || e.codice === 'LOGIN_NON_VALIDO') { cLogin.errore(e.message); login.closest('details').open = true; } else mostraErrore(errore, e);
      invia.disabled = false;
    }
  } },
  cNome, h('p', { class: 'pe-domanda' }, 'Partecipa anche ai turni?'), gruppo, cChi,
  h('details', { class: 'pe-dettagli' }, h('summary', null, 'Scegli tu il codice utente (facoltativo)', icona('chevron-giu')), cLogin),
  errore, h('div', { class: 'riga' }, invia, h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
  mostra();
  if (!mobile()) nome.focus();
}

// stato dell'accesso di un coordinatore già registrato
function badgeCoordinatore(c) {
  if (!c.attivo) return badge('no', 'Disattivato', 'lucchetto');
  if (c.invito_scade) return badge('attesa', 'Nuovo codice in attesa', 'orologio');
  if (!c.verifica_attiva) return badge('attesa', 'Primo accesso da fare', 'orologio');
  return badge('ok', 'Accesso attivo', 'spunta');
}
const notaCoordinatore = (c) => (!c.attivo ? 'Non può entrare finché non lo riattivi.'
  : c.invito_scade ? `Il codice vale fino a ${giornoDiTs(c.invito_scade)}. Fino ad allora vale ancora la vecchia password.`
    : !c.verifica_attiva ? 'Ha scelto la password ma non ha ancora fatto il primo accesso.' : null);

async function ripristinaAccessoRelativo(c) {
  if (!(await conferma(`Con il nuovo codice ${c.nome} sceglie una nuova password e rifà la verifica a due passaggi. Quando lo usa, la vecchia password smette di valere e le sue sessioni aperte si chiudono.`,
    { titolo: `Ripristinare l'accesso di ${c.nome}?`, ok: 'Crea il codice' }))) return;
  const r = await prova(() => api('POST', `/api/coordinatori/${c.id}/accesso`, {}));
  if (!r) return;
  await vistaAdmin();
  foglioInviti([{ nome: c.nome, login: r.login, codice: r.codice, scade: r.scade_il, coordinatore: true, nuovaPassword: true }]);
}
async function disattivaRelativo(c) {
  if (!(await conferma(`${c.nome} non può più entrare e se era nei turni esce dalla griglia. Lo storico resta. Potrai riattivarlo, ma ci può essere un solo coordinatore relativo attivo.`,
    { titolo: `Disattivare ${c.nome}?`, ok: 'Disattiva', pericolo: true }))) return;
  const r = await prova(() => api('POST', `/api/coordinatori/${c.id}/attivo`, { attivo: false }));
  if (!r) return;
  messaggio(`${c.nome} è stato disattivato`);
  if (r.decisioni_tolte?.length) mostraDecisioniTolte(r.decisioni_tolte, 'disattivato');
  vistaAdmin();
}
async function riattivaRelativo(c) {
  if (await prova(() => api('POST', `/api/coordinatori/${c.id}/attivo`, { attivo: true }))) { messaggio(`${c.nome} è di nuovo attivo. Per rientrare nei turni deve riaccenderli.`, false, 7000); vistaAdmin(); }
}
async function annullaInvitoRelativo(i) {
  if (!(await conferma(`Il codice dato a ${i.nome} smette di valere.`, { titolo: 'Annullare l\'invito?', ok: 'Annulla l\'invito', annulla: 'Lascia com\'è', pericolo: true }))) return;
  if (await prova(() => api('DELETE', `/api/coordinatori/inviti/${i.id}`))) { messaggio('Invito annullato'); vistaAdmin(); }
}

const rigaDato = (titolo, ...valore) => [h('dt', null, titolo), h('dd', null, ...valore)];

// scheda di una persona che coordina
function schedaCoordinatore(c, { gestisce }) {
  const assoluto = c.livello === 'assoluto';
  const suo = c.io;
  const menu = [{ testo: 'Cambia il nome', icona: 'modifica', azione: () => cambiaNomeCoordinatore(c) }];
  if (gestisce && !assoluto && c.attivo) menu.push(null, { testo: 'Disattiva', icona: 'lucchetto', pericolo: true, azione: () => disattivaRelativo(c) });
  const nota = suo && assoluto ? null : notaCoordinatore(c);
  return h('section', { class: 'scheda pe-coord', 'aria-label': c.nome },
    h('div', { class: 'pe-coord-testa' }, avatar(c.nome),
      h('div', { class: 'pe-nome' }, h('strong', null, c.nome, suo ? h('span', { class: 'pe-tu' }, 'Sei tu') : null), h('span', { class: 'pe-sub' }, `Codice utente: ${c.login}`)),
      bottone(`Altre azioni per ${c.nome}`, { icona: 'altro', classe: 'discreto pe-menu', soloIcona: true, azione: () => menuAzioni(c.nome, menu, { sotto: assoluto ? 'Coordinatore assoluto' : 'Coordinatore relativo' }) })),
    h('div', { class: 'pe-stato' }, badge(assoluto ? 'info' : 'neutro', assoluto ? 'Coordinatore assoluto' : 'Coordinatore relativo', 'chiave'), assoluto ? null : badgeCoordinatore(c)),
    nota ? h('p', { class: 'aiuto' }, nota) : null,
    assoluto ? h('p', { class: 'aiuto' }, 'Non partecipa ai turni: si occupa di tutto il sistema.')
      : c.attivo ? interruttoreTurni(c, { suo }) : h('p', { class: 'aiuto' }, 'Per rientrare nei turni deve prima essere riattivato.'),
    gestisce && !assoluto ? h('div', { class: 'riga' },
      c.attivo ? bottone('Ripristina l\'accesso', { icona: 'chiave', azione: () => ripristinaAccessoRelativo(c) })
        : bottone('Riattiva', { icona: 'aggiorna', classe: 'primario', azione: () => riattivaRelativo(c) })) : null);
}

function schedaInvito(i) {
  const turni = { fuori: 'Non partecipa ai turni', nuovo: 'Entrerà nei turni come persona nuova', esistente: `Entrerà nei turni come ${i.operatore_nome ?? 'persona già presente'}` }[i.calendario];
  return h('section', { class: 'scheda pe-coord', 'aria-label': `Invito per ${i.nome}` },
    h('div', { class: 'pe-coord-testa' }, avatar(i.nome), h('div', { class: 'pe-nome' }, h('strong', null, i.nome), h('span', { class: 'pe-sub' }, `Codice utente: ${i.login}`))),
    h('div', { class: 'pe-stato' }, badge('neutro', 'Coordinatore relativo', 'chiave'), badge('attesa', 'Invito in attesa', 'orologio')),
    h('p', { class: 'aiuto' }, `${turni}. Il codice vale fino a ${giornoDiTs(i.scade_il)}.`),
    h('div', { class: 'riga' },
      bottone('Rifai l\'invito', { icona: 'busta', azione: () => invitaRelativo({ nome: i.nome, calendario: i.calendario, operatore_id: i.operatore_id }) }),
      bottone('Annulla l\'invito', { icona: 'chiudi', classe: 'discreto', azione: () => annullaInvitoRelativo(i) })));
}

async function sCoordinatori(el) {
  const io = stato.io;
  // il relativo vede solo il proprio profilo: l'elenco è riservato all'assoluto
  if (!io?.puo_gestire_coordinatori) {
    const io2 = { id: io.utente_id, nome: io.nome || io.login, login: io.login, livello: io.livello, in_calendario: io.in_calendario, attivo: true, io: true, verifica_attiva: true };
    aggiungi(el,
      h('section', { class: 'sezione' }, h('div', { class: 'sezione-testa' }, h('div', null, h('h2', { class: 'sezione-titolo' }, 'Il tuo profilo'), h('p', { class: 'sezione-frase' }, 'Come ti vedono gli altri e se partecipi ai turni.'))),
        schedaCoordinatore(io2, { gestisce: false })),
      h('section', { class: 'sezione' }, h('div', { class: 'sezione-testa' }, h('h2', { class: 'sezione-titolo' }, 'Coordinatore assoluto')),
        h('div', { class: 'scheda compatta' }, h('p', { class: 'pe-vuoto-testo' }, `${io.assoluto_nome ? io.assoluto_nome + ' è' : 'È'} il responsabile di tutto il sistema e non partecipa ai turni. Decide le tue assenze e gestisce i coordinatori.`))),
      spiegaLivelli(false));
    return;
  }
  const dati = await prova(() => api('GET', '/api/coordinatori'));
  if (!dati) { aggiungi(el, avviso('errore', 'Non riesco a caricare i coordinatori', 'Controlla la connessione e riprova.', bottone('Riprova', { azione: () => vistaAdmin() }))); return; }
  const assoluti = dati.coordinatori.filter((c) => c.livello === 'assoluto');
  const relativi = dati.coordinatori.filter((c) => c.livello === 'relativo');
  const attivi = relativi.filter((c) => c.attivo);
  const puoInvitare = attivi.length < dati.massimo_relativi;
  if (puoInvitare) azioniPagina({ testo: 'Invita il coordinatore relativo', icona: 'utente-piu', primario: true, azione: () => invitaRelativo() });
  aggiungi(el,
    h('section', { class: 'sezione' }, h('div', { class: 'sezione-testa' }, h('div', null, h('h2', { class: 'sezione-titolo' }, 'Chi coordina'),
      h('p', { class: 'sezione-frase' }, 'Il coordinatore assoluto e il coordinatore relativo (uno solo).'))),
    assoluti.map((c) => schedaCoordinatore(c, { gestisce: true })),
    relativi.map((c) => schedaCoordinatore(c, { gestisce: true })),
    dati.inviti.map(schedaInvito),
    !relativi.length && !dati.inviti.length ? statoVuoto({ icona: 'utente-piu', titolo: 'Non c\'è ancora un coordinatore relativo',
      testo: 'È una persona che ti aiuta nella gestione e ti sostituisce quando non ci sei. Se vuoi, può anche partecipare ai turni.',
      azioni: [bottone('Invita il coordinatore relativo', { icona: 'piu', classe: 'primario', azione: () => invitaRelativo() })] }) : null,
    !puoInvitare ? avviso('info', 'Il coordinatore relativo è già uno', `Può essercene uno solo alla volta (${attivi.map((c) => c.nome).join(', ')}). Per cambiarlo, prima disattiva quello attuale.`) : null),
    spiegaLivelli(!relativi.length));
}
