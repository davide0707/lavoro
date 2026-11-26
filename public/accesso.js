'use strict';
// accesso, registrazione, verifica a due passaggi, tema, testo grande

// cornice delle schermate senza accesso: marchio in alto, scheda al centro, piede con testo grande e tema
function paginaAccesso(...contenuto) {
  chrome(false);
  $('#titolo-mobile').textContent = '';
  const grande = bottone('Testo grande', { icona: 'testo-grande', classe: 'discreto piccolo', azione: () => { testoGrande = !testoGrande; applicaTesto(); grande.setAttribute('aria-pressed', String(testoGrande)); } });
  grande.setAttribute('aria-pressed', String(testoGrande));
  mostra(h('div', { class: 'accesso' },
    h('div', { class: 'accesso-marchio' }, h('span', { class: 'logo' }, icona('calendario')), 'Turni ufficio'),
    ...contenuto,
    h('div', { class: 'accesso-piede' }, h('div', { class: 'riga' }, grande,
      bottone(`Tema: ${TEMI[tema]}`, { icona: ICONE_TEMA[tema], classe: 'discreto piccolo', azione: (e) => { cambiaTema(); e.currentTarget.replaceChildren(icona(ICONE_TEMA[tema]), `Tema: ${TEMI[tema]}`); } })))));
}
// password con il tasto «Mostra» dentro il campo: sul telefono aiuta a non sbagliare
function campoPassword(inp) {
  const occhio = h('button', { type: 'button', class: 'discreto piccolo dentro-campo', 'aria-pressed': 'false' },
    icona('occhio'), 'Mostra');
  occhio.addEventListener('click', () => {
    const vedi = inp.type === 'password';
    inp.type = vedi ? 'text' : 'password';
    occhio.setAttribute('aria-pressed', String(vedi));
    occhio.replaceChildren(icona(vedi ? 'occhio-chiuso' : 'occhio'), vedi ? 'Nascondi' : 'Mostra');
    inp.focus();
  });
  return occhio;
}
// errore dentro il modulo, vicino al tasto: dice cosa fare
const erroreModulo = () => h('div', { class: 'errore-modulo', 'aria-live': 'assertive' });
const COSA_FARE = {
  CREDENZIALI_ERRATE: 'Controlla codice utente e password, anche maiuscole e minuscole. Se non ricordi la password, chiedi al coordinamento un nuovo codice di invito.',
  RETE: 'Se usi il telefono, controlla di essere collegato a internet.',
};
function mostraErrore(box, e) {
  if (e.codice === 'NON_AUTENTICATO') return;
  box.replaceChildren(COSA_FARE[e.codice] ? avviso('errore', e.message, COSA_FARE[e.codice]) : avviso('errore', null, e.message));
}

// accesso
function schermataAccesso() {
  const login = h('input', { id: 'login', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
  const pw = h('input', { id: 'pw', type: 'password', autocomplete: 'current-password', required: true });
  const errore = erroreModulo();
  const entra = h('button', { class: 'primario largo grande' }, 'Entra');
  paginaAccesso(h('form', { class: 'scheda', onsubmit: async (ev) => {
    ev.preventDefault();
    errore.replaceChildren();
    entra.disabled = true;
    try {
      const r = await api('POST', '/api/accesso', { login: login.value, password: pw.value });
      stato.csrf = r.csrf; avvia();
    } catch (e) { mostraErrore(errore, e); entra.disabled = false; }
  } },
  h('h1', null, 'Accedi'),
  h('p', { class: 'sottotitolo' }, 'Entra con il codice utente e la password.'),
  campo('Codice utente', login),
  campo('Password', pw, { pulsante: campoPassword(pw) }),
  errore, entra,
  h('div', { class: 'separatore' }, 'Prima volta qui?'),
  // senza le parentesi la funzione riceverebbe l'evento del clic al posto del codice
  h('button', { type: 'button', class: 'largo', onclick: () => schermataRegistrazione() }, 'Ho un codice di invito')));
  if (!mobile()) login.focus();
}

const DA_LINK = new URLSearchParams(location.search).get('invito');
if (DA_LINK) history.replaceState(null, '', location.pathname); // il codice d'invito non deve restare nella barra degli indirizzi
// dal testo incollato (anche un messaggio o un link intero) prendo il codice a 4 gruppi di 4 caratteri
const estraiInvito = (t) => {
  const testo = typeof t === 'string' ? t : '';
  return (/[A-Za-z0-9]{4}(?:-[A-Za-z0-9]{4}){3}/.exec(testo) || [testo.trim()])[0].toUpperCase();
};
function schermataRegistrazione(precompilato = '') {
  const dalLink = typeof precompilato === 'string' && precompilato;
  const inv = h('input', { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', required: true, placeholder: 'XXXX-XXXX-XXXX-XXXX', value: dalLink ? estraiInvito(precompilato) : '' });
  inv.addEventListener('paste', (e) => { const t = e.clipboardData?.getData('text'); if (t) { e.preventDefault(); inv.value = estraiInvito(t); } });
  const incolla = async () => { try { inv.value = estraiInvito(await navigator.clipboard.readText()); } catch { messaggio('Incolla a mano: tieni premuto nel campo e scegli «Incolla» (sul computer Ctrl+V)', true); inv.focus(); } };
  const pw = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 12 });
  const errore = erroreModulo();
  const invia = h('button', { class: 'primario largo grande' }, 'Registrati');
  paginaAccesso(h('form', { class: 'scheda', onsubmit: async (ev) => {
    ev.preventDefault();
    errore.replaceChildren();
    invia.disabled = true;
    try {
      await api('POST', '/api/registrazione', { invito: inv.value, password: pw.value });
      messaggio('Registrazione completata: ora puoi accedere'); schermataAccesso();
    } catch (e) { mostraErrore(errore, e); invia.disabled = false; }
  } },
  h('h1', null, 'Primo accesso'),
  h('p', { class: 'sottotitolo' }, 'Serve il codice di invito che ti ha mandato il coordinamento. Vale anche per scegliere una password nuova.'),
  campo('Codice di invito', inv, { aiuto: dalLink ? 'Codice inserito dal link: controlla e prosegui.' : 'Si usa una volta sola. Puoi incollare anche tutto il messaggio ricevuto.',
    pulsante: h('button', { type: 'button', onclick: incolla }, icona('copia'), 'Incolla') }),
  campo('Scegli una password', pw, { aiuto: 'Almeno 12 caratteri, con maiuscole, minuscole e numeri.', pulsante: campoPassword(pw) }),
  errore, invia,
  h('div', { class: 'riga' }, h('button', { type: 'button', class: 'discreto largo', onclick: schermataAccesso }, icona('freccia-sinistra'), 'Torna all\'accesso'))));
}

async function schermataMfa() {
  const io = stato.io;
  let info = null;
  const codice = h('input', { class: 'codice-6', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 6, autocomplete: 'one-time-code', required: true });
  const blocco = h('div');
  if (!io.mfa_attiva) {
    info = await prova(() => api('POST', '/api/mfa/inizia'));
    if (info) {
      const copiaChiave = async () => { if (await copia(info.segreto)) messaggio('Chiave copiata'); else messaggio('Copia non riuscita: scrivi la chiave a mano', true); };
      blocco.append(
        h('p', null, 'Per sicurezza, oltre alla password serve un codice che cambia ogni volta. Si imposta una volta sola:'),
        h('ol', { class: 'passi-mfa' },
          h('li', null, 'Sul telefono scarica un\'app che crea i codici, per esempio «Google Authenticator» o «Microsoft Authenticator».'),
          h('li', null, 'Nell\'app scegli «Aggiungi» e poi «Inserisci una chiave».'),
          h('li', null, 'Scrivi questa chiave:', h('div', { class: 'chiave-mfa' }, h('code', null, info.segreto), h('button', { type: 'button', class: 'piccolo', onclick: copiaChiave }, icona('copia'), 'Copia'))),
          h('li', null, 'L\'app mostra un codice di 6 cifre: scrivilo qui sotto.')),
        h('details', null, h('summary', null, 'Per chi sa usarlo: indirizzo completo per l\'app'), h('p', { class: 'mono' }, info.uri)));
    }
  } else blocco.append(h('p', { class: 'sottotitolo' }, 'Apri l\'app dei codici sul telefono e scrivi il codice di 6 cifre che mostra adesso.'));
  const errore = erroreModulo();
  const conferma = h('button', { class: 'primario largo grande' }, 'Conferma');
  paginaAccesso(h('form', { class: 'scheda', onsubmit: async (ev) => {
    ev.preventDefault();
    errore.replaceChildren();
    conferma.disabled = true;
    try { await api('POST', '/api/mfa/conferma', { codice: codice.value }); avvia(); } catch (e) { mostraErrore(errore, e); conferma.disabled = false; codice.select(); }
  } }, h('h1', null, 'Verifica a due passaggi'), blocco,
  io.modalita_prova ? avviso('info', null, 'Modalità di prova: qui il codice 000000 vale come verifica a due passaggi. Online non esiste.') : null,
  campo('Codice a 6 cifre', codice), errore, conferma,
  h('div', { class: 'riga' }, h('button', { type: 'button', class: 'discreto largo', onclick: esci }, icona('freccia-sinistra'), 'Esci e torna all\'accesso'))));
  if (!mobile()) codice.focus();
}

async function avvia() {
  const io = await api('GET', '/api/io').catch(() => null);
  if (!io) return DA_LINK ? schermataRegistrazione(DA_LINK) : schermataAccesso();
  stato.io = io; stato.csrf = io.csrf;
  $('#modo-prova').hidden = !io.modalita_prova;
  $('#utente').textContent = io.nome || io.login;
  $('#utente').title = io.ruolo === 'admin' ? `${descriviLivello()} · codice utente: ${io.login}` : `Codice utente: ${io.login}`;
  if (io.ruolo === 'admin' && !io.mfa_ok) { chrome(false); return schermataMfa(); }
  chrome(true, io.ruolo !== 'admin');
  $('#titolo-mobile').textContent = io.ruolo === 'admin' ? TITOLI_BREVI[sezione] : 'I miei turni';
  await caricaChiusure();
  if (io.ruolo === 'admin') { avviaControlloRichieste(); return vistaAdmin(); }
  $('#menu').replaceChildren();
  avviaControlloNotifiche();
  await vistaOperatore();
  disegnaNavOperatore();
}

$('#cerca').addEventListener('input', applicaRicerca);
const TEMI = { auto: 'automatico', chiaro: 'chiaro', scuro: 'scuro' };
const ICONE_TEMA = { auto: 'tema-auto', chiaro: 'sole', scuro: 'luna' };
let tema = 'auto';
try { tema = localStorage.getItem('tema') || 'auto'; } catch { /* archivio non disponibile */ }
if (!TEMI[tema]) tema = 'auto';
function applicaTema() {
  if (tema === 'auto') delete document.documentElement.dataset.tema; else document.documentElement.dataset.tema = tema;
  $('#tema').replaceChildren(icona(ICONE_TEMA[tema]));
  $('#tema').title = `Tema: ${TEMI[tema]} (clic per cambiare)`;
  $('#tema').setAttribute('aria-label', `Tema: ${TEMI[tema]}`);
  try { localStorage.setItem('tema', tema); } catch { /* archivio non disponibile */ }
}
function cambiaTema() { const k = Object.keys(TEMI); tema = k[(k.indexOf(tema) + 1) % k.length]; applicaTema(); }
$('#tema').addEventListener('click', cambiaTema);
applicaTema();
let testoGrande = false;
try { testoGrande = localStorage.getItem('testo') === 'grande'; } catch { /* archivio non disponibile */ }
function applicaTesto() {
  if (testoGrande) document.documentElement.dataset.testo = 'grande'; else delete document.documentElement.dataset.testo;
  $('#testo').setAttribute('aria-pressed', String(testoGrande));
  $('#testo').title = testoGrande ? 'Testo grande: clic per tornare al testo normale' : 'Testo normale: clic per ingrandire';
  try { localStorage.setItem('testo', testoGrande ? 'grande' : 'normale'); } catch { /* archivio non disponibile */ }
}
$('#testo').replaceChildren(icona('testo-grande'));
$('#testo').addEventListener('click', () => { testoGrande = !testoGrande; applicaTesto(); });
applicaTesto();
// testo grande e tema dentro i fogli del telefono (profilo, «Altro»), dove i due tasti in alto non ci sono
function controlliAspetto() {
  return [
    h('div', { class: 'interruttore-foglio' }, interruttore('Testo grande', { acceso: testoGrande, aiuto: 'Lettere più grandi in tutte le pagine', cambia: (v) => { testoGrande = v; applicaTesto(); } })),
    h('div', { class: 'foglio-riga' }, h('span', null, icona('tema-auto'), 'Tema'),
      segmentato([['auto', 'Auto'], ['chiaro', 'Chiaro'], ['scuro', 'Scuro']], tema, (v) => { tema = v; applicaTema(); }, { etichetta: 'Tema' })),
  ];
}
document.addEventListener('keydown', (ev) => {
  const inCampo = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (ev.key === '/' && !inCampo && document.body.classList.contains('autenticato')) { ev.preventDefault(); $('#cerca').focus(); }
  else if (ev.key === 'Escape') { if (inCampo || $('#cerca').value) { $('#cerca').value = ''; applicaRicerca(); } chiudiCassetto(); chiudiMenu(); }
  else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !inCampo && !document.querySelector('dialog[open]') && sezione === 'griglia' && stato.io?.ruolo === 'admin') { ev.preventDefault(); annullaUltima(); }
  else if (ev.altKey && /^[1-8]$/.test(ev.key) && stato.io?.ruolo === 'admin' && stato.io.mfa_ok) { ev.preventDefault(); apri(SEZIONI[Number(ev.key) - 1][0]); }
});

// menu laterale come pannello (tablet)
function chiudiMenu() { document.body.classList.remove('menu-aperto'); $('#apri-menu').setAttribute('aria-expanded', 'false'); }
$('#apri-menu').replaceChildren(icona('menu'));
$('#apri-menu').addEventListener('click', () => {
  const aperto = document.body.classList.toggle('menu-aperto');
  $('#apri-menu').setAttribute('aria-expanded', String(aperto));
  if (aperto) ($('#menu button.attivo') ?? $('#menu button'))?.focus();
});
// un tocco fuori dal menu (sullo sfondo scuro) lo chiude
document.body.addEventListener('click', (ev) => { if (ev.target === document.body) chiudiMenu(); });
for (const l of document.querySelectorAll('.logo')) l.replaceChildren(icona('calendario'));
$('#cerca').before(icona('cerca'));

async function esci() {
  await prova(() => api('POST', '/api/esci'));
  stato.csrf = null; document.title = 'Turni ufficio';
  document.querySelector('.avviso-flottante')?.remove();
  schermataAccesso();
}
$('#esci').replaceChildren(icona('esci'), h('span', null, 'Esci'));
$('#profilo').replaceChildren(icona('utente'));
$('#profilo').addEventListener('click', () => foglioProfilo());
$('#esci').addEventListener('click', esci);
