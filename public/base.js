'use strict';
// funzioni comuni: icone, componenti grafici, finestre, tabelle, date, numeri, avvisi

/* niente innerHTML con dati che cambiano: tutto il testo passa da textContent */

const GIORNI = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì'];
const TIPI = ['VERDE', 'VERDE ROSSO', 'RECEPTION', 'SPORTELLO', 'ALTRO'];
const stato = { csrf: null, io: null, operatori: [], imp: null };

function h(tag, attrs, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) { if (v) e.addEventListener(k.slice(2), v); }
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const f of figli.flat()) if (f != null && f !== false) e.append(f.nodeType ? f : document.createTextNode(String(f)));
  return e;
}
// Element.append e replaceChildren scriverebbero la parola "null" per i valori nulli: li faccio comportare come h(),
// cioè saltano null e false e aprono gli elenchi
for (const metodo of ['append', 'replaceChildren']) {
  const originale = Element.prototype[metodo];
  Element.prototype[metodo] = function (...figli) { return originale.apply(this, figli.flat().filter((f) => f != null && f !== false)); };
}
const $ = (s) => document.querySelector(s);
const app = () => $('#app');
// telefono: sotto i 720 px le schermate cambiano forma (griglia a giorno, tabelle a schede, menu in basso)
const mobile = () => window.matchMedia('(max-width: 720px)').matches;
function mostra(...n) { app().replaceChildren(...n); }

// icone a tratto, disegnate su una griglia 24x24 con lo stesso spessore: niente emoji né simboli, che cambiano da un telefono all'altro.
// Ogni icona è un elenco di percorsi; quelli con { pieno } sono riempiti invece che a tratto
const cerchio = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const CALENDARIO = 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4';
const ICONE = {
  calendario: [CALENDARIO],
  'calendario-piu': [CALENDARIO, 'M12 13v5.5M9.25 15.75h5.5'],
  'calendario-x': [CALENDARIO, 'M9.75 13.5l4.5 4.5M14.25 13.5l-4.5 4.5'],
  griglia: ['M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 9.5h18M3 14.75h18M9 9.5V20M15 9.5V20'],
  tabella: ['M5 3.5h14A1.5 1.5 0 0 1 20.5 5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5zM3.5 9h17M3.5 14.5h17M9.5 9v11.5'],
  persone: [cerchio(9, 8, 3.5), 'M2.5 20a6.5 6.5 0 0 1 13 0M15.5 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8'],
  utente: [cerchio(12, 8, 4), 'M4 21a8 8 0 0 1 16 0'],
  'utente-piu': [cerchio(10, 8, 4), 'M3 21a7 7 0 0 1 12.5-4.3M19 14v6M16 17h6'],
  campanello: ['M6 9.5a6 6 0 0 1 12 0c0 5.5 2.5 7.5 2.5 7.5h-17S6 15 6 9.5zM10.2 20.5a2 2 0 0 0 3.6 0'],
  posta: ['M3 13h5l1.5 3h5l1.5-3h5M5.4 5.6A2 2 0 0 1 7.2 4.5h9.6a2 2 0 0 1 1.8 1.1L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z'],
  busta: ['M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM3.5 6.5L12 13l8.5-6.5'],
  lampadina: ['M9 18h6M10 21.5h4M12 2.5a6.5 6.5 0 0 0-4 11.6c.6.5 1 1.2 1 2v.4h6v-.4c0-.8.4-1.6 1-2.1A6.5 6.5 0 0 0 12 2.5z'],
  rotazione: ['M17 2.5L20.5 6 17 9.5M3.5 11.5V10a4 4 0 0 1 4-4h13M7 21.5L3.5 18 7 14.5M20.5 12.5V14a4 4 0 0 1-4 4h-13'],
  aggiorna: ['M20.5 12a8.5 8.5 0 0 1-15 5.5M3.5 12a8.5 8.5 0 0 1 15-5.5M18.5 2.5v4h-4M5.5 21.5v-4h4'],
  documento: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6'],
  impostazioni: ['M4 7h8M16 7h4M4 17h3M11 17h9', cerchio(14, 7, 2), cerchio(9, 17, 2)],
  registro: ['M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5M3.5 3.5v5h5M12 7.5V12l3 2'],
  orologio: [cerchio(12, 12, 9), 'M12 7v5l3 2'],
  'freccia-sinistra': ['M19 12H5M11 6l-6 6 6 6'],
  'freccia-destra': ['M5 12h14M13 6l6 6-6 6'],
  'freccia-su': ['M12 19V5M6 11l6-6 6 6'],
  'freccia-giu': ['M12 5v14M6 13l6 6 6-6'],
  'chevron-sinistra': ['M15 5l-7 7 7 7'],
  'chevron-destra': ['M9 5l7 7-7 7'],
  'chevron-su': ['M5 15l7-7 7 7'],
  'chevron-giu': ['M5 9l7 7 7-7'],
  piu: ['M12 5v14M5 12h14'],
  meno: ['M5 12h14'],
  chiudi: ['M6 6l12 12M18 6L6 18'],
  spunta: ['M4.5 12.5l5 5L19.5 7'],
  'ok-cerchio': [cerchio(12, 12, 9), 'M8 12.5l2.7 2.7L16 9.8'],
  'errore-cerchio': [cerchio(12, 12, 9), 'M9 9l6 6M15 9l-6 6'],
  allerta: ['M10.3 3.9L2.4 17.6a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4.5M12 17.2v.1'],
  info: [cerchio(12, 12, 9), 'M12 11v5.5M12 7.8v.1'],
  aiuto: [cerchio(12, 12, 9), 'M9.4 9.2a2.7 2.7 0 0 1 5.2 1c0 1.8-2.6 2.4-2.6 3.8M12 17.2v.1'],
  modifica: ['M4 20l1.2-4.6L15.8 4.8a2.1 2.1 0 0 1 3 0l.4.4a2.1 2.1 0 0 1 0 3L8.6 18.8zM13.5 7l3.5 3.5'],
  cestino: ['M4 7h16M10 11v6M14 11v6M5.5 7l1 12.2a2 2 0 0 0 2 1.8h7a2 2 0 0 0 2-1.8l1-12.2M9 7V4.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V7'],
  scarica: ['M12 3.5v12M7 10.5l5 5 5-5M4.5 20.5h15'],
  carica: ['M12 15.5v-12M7 8.5l5-5 5 5M4.5 20.5h15'],
  stampa: ['M7 9V3.5h10V9M7 17.5H5a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2h-2M7 14h10v7H7z'],
  cerca: [cerchio(11, 11, 7), 'M20.5 20.5L16 16'],
  menu: ['M4 6h16M4 12h16M4 18h16'],
  altro: [{ pieno: `${cerchio(5, 12, 1.8)}${cerchio(12, 12, 1.8)}${cerchio(19, 12, 1.8)}` }],
  esci: ['M9.5 20.5H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2h3.5M16 16.5l4.5-4.5L16 7.5M20.5 12H9.5'],
  sole: [cerchio(12, 12, 4), 'M12 2.5v2M12 19.5v2M4.6 4.6L6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4'],
  luna: ['M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.6 6.6 0 0 0 10.7 10.7z'],
  'tema-auto': [cerchio(12, 12, 9), { pieno: 'M12 3a9 9 0 0 0 0 18z' }],
  'testo-grande': ['M3 19.5L8.2 5.5h1.6L15 19.5M5.2 14.5h7.6M19 7v6M16 10h6'],
  filtro: ['M3.5 5h17l-6.5 8v6l-4 2v-8z'],
  copia: ['M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM5 15h-.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5'],
  annulla: ['M9 14.5l-5-5 5-5M4 9.5h10.5a5.5 5.5 0 0 1 0 11H11'],
  scambio: ['M7 3.5L3.5 7 7 10.5M3.5 7h13M17 13.5l3.5 3.5-3.5 3.5M20.5 17h-13'],
  occhio: ['M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z', cerchio(12, 12, 3)],
  'occhio-chiuso': ['M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6 0 9.5 7 9.5 7a16 16 0 0 1-2.6 3.6M6.6 6.6C3.9 8.4 2.5 12 2.5 12s3.5 7 9.5 7a9.3 9.3 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2'],
  casa: ['M3.5 10.5L12 3.5l8.5 7M5.5 9v10.5a1 1 0 0 0 1 1h4v-6h3v6h4a1 1 0 0 0 1-1V9'],
  lucchetto: ['M6.5 10.5h11a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5V12a1.5 1.5 0 0 1 1.5-1.5zM8 10.5V7a4 4 0 0 1 8 0v3.5'],
  chiave: [cerchio(8, 15.5, 4.5), 'M11.2 12.3L20 3.5M17 6.5l2.5 2.5M14.5 9l2 2'],
  invia: ['M21 3L10.5 13.5M21 3l-6.5 18-4-7.5-7.5-4z'],
  immagine: ['M5 3.5h14A1.5 1.5 0 0 1 20.5 5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5zM3.5 16L8 11.5l4 4 3-3 5.5 5.5', cerchio(15.5, 8.5, 1.5)],
  link: ['M10 13.5a4.5 4.5 0 0 0 6.4.4l2.8-2.8a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2M14 10.5a4.5 4.5 0 0 0-6.4-.4l-2.8 2.8a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2'],
};
const SVG_NS = 'http://www.w3.org/2000/svg';
// icona('campanello') -> <svg> decorativo; con { etichetta } viene letto dai lettori di schermo; { dimensione: 16 } in pixel
function icona(nome, { dimensione, classe, etichetta } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', classe ? `icona ${classe}` : 'icona');
  svg.setAttribute('focusable', 'false');
  if (etichetta) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', etichetta); } else svg.setAttribute('aria-hidden', 'true');
  if (dimensione) { svg.style.width = `${dimensione}px`; svg.style.height = `${dimensione}px`; }
  for (const parte of ICONE[nome] ?? ICONE.info) {
    const p = document.createElementNS(SVG_NS, 'path');
    if (typeof parte === 'string') p.setAttribute('d', parte);
    else { p.setAttribute('d', parte.pieno); p.setAttribute('class', 'pieno'); }
    svg.append(p);
  }
  return svg;
}

// componenti: pulsanti, avvisi, campi, interruttori, segmenti, linguette, elenchi (vedi docs/DESIGN.md)
// bottone('Nuovo', { icona: 'piu', classe: 'primario', azione }); con soloIcona il testo diventa il nome letto e il suggerimento
function bottone(testo, { icona: nomeIcona, classe, azione, soloIcona = false, tipo = 'button', disabilitato = false, titolo } = {}) {
  return h('button', { type: tipo, class: [classe, soloIcona ? 'solo-icona' : ''].filter(Boolean).join(' ') || null, onclick: azione, disabled: disabilitato,
    'aria-label': soloIcona ? testo : null, title: titolo ?? (soloIcona ? testo : null) },
  nomeIcona ? icona(nomeIcona) : null, soloIcona ? null : testo);
}
const ICONE_AVVISO = { info: 'info', ok: 'ok-cerchio', attenzione: 'allerta', errore: 'allerta' };
// avviso dentro la pagina: tipo info | ok | attenzione | errore; titolo e frase brevi, poi i pulsanti
function avviso(tipo, titolo, testo, ...azioni) {
  const pulsanti = azioni.flat().filter(Boolean);
  return h('div', { class: `avviso ${tipo}`, role: tipo === 'errore' ? 'alert' : null },
    icona(ICONE_AVVISO[tipo] ?? 'info'),
    h('div', { class: 'avviso-testo' }, titolo ? h('strong', null, titolo) : null, testo ? h('p', null, testo) : null),
    pulsanti.length ? h('div', { class: 'avviso-azioni' }, pulsanti) : null);
}
// stato vuoto: cosa manca e cosa fare
function statoVuoto({ icona: nomeIcona = 'info', titolo, testo, azioni = [] }) {
  return h('div', { class: 'vuoto' }, icona(nomeIcona), h('strong', null, titolo), testo ? h('p', null, testo) : null,
    azioni.length ? h('div', { class: 'riga' }, azioni) : null);
}
// campo con etichetta sopra, aiuto e messaggio d'errore sotto (collegati per i lettori di schermo).
// Restituisce il contenitore; contenitore.errore('testo') mostra l'errore, contenitore.errore('') lo toglie
let numeroCampi = 0;
function campo(etichetta, controllo, { aiuto, errore, pulsante } = {}) {
  if (!controllo.id) controllo.id = `campo-${++numeroCampi}`;
  const id = controllo.id;
  const err = h('div', { class: 'campo-errore', id: `${id}-errore`, 'aria-live': 'polite' });
  controllo.setAttribute('aria-describedby', [aiuto ? `${id}-aiuto` : null, `${id}-errore`].filter(Boolean).join(' '));
  const el = h('div', { class: 'campo' }, h('label', { for: id }, etichetta),
    pulsante ? h('div', { class: 'con-pulsante' }, controllo, pulsante) : controllo,
    aiuto ? h('div', { class: 'campo-aiuto', id: `${id}-aiuto` }, aiuto) : null, err);
  el.errore = (t) => {
    err.replaceChildren(...(t ? [icona('allerta'), h('span', null, t)] : []));
    el.classList.toggle('errato', Boolean(t));
    if (t) controllo.setAttribute('aria-invalid', 'true'); else controllo.removeAttribute('aria-invalid');
  };
  if (errore) el.errore(errore);
  return el;
}
// interruttore acceso/spento: cambia(true|false) a ogni tocco
function interruttore(testo, { acceso = false, cambia, aiuto } = {}) {
  const inp = h('input', { type: 'checkbox', role: 'switch', checked: acceso });
  inp.addEventListener('change', () => cambia?.(inp.checked));
  return h('label', { class: 'interruttore' }, h('span', { class: 'interruttore-testo' }, testo, aiuto ? h('small', null, aiuto) : null), inp);
}
// segmenti: opzioni = [[valore, testo], ...]
function segmentato(opzioni, valore, cambia, { etichetta, largo = false } = {}) {
  const el = h('div', { class: `segmentato${largo ? ' largo' : ''}`, role: 'group', 'aria-label': etichetta ?? null });
  const disegna = (v) => el.replaceChildren(...opzioni.map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(k === v),
    onclick: () => { if (k !== v) { disegna(k); cambia(k); } } }, t)));
  disegna(valore);
  return el;
}
// linguette: voci = [{ chiave, testo, conta }]; le frecce della tastiera passano da una all'altra
function linguette(voci, attiva, cambia, etichetta) {
  const el = h('div', { class: 'linguette', role: 'tablist', 'aria-label': etichetta ?? null });
  const disegna = (a) => el.replaceChildren(...voci.map((v) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(v.chiave === a), tabindex: v.chiave === a ? '0' : '-1',
    'data-chiave': v.chiave, onclick: () => { if (v.chiave !== a) { disegna(v.chiave); cambia(v.chiave); } } },
  v.testo, v.conta ? h('span', { class: 'conta', 'aria-label': `(${v.conta})` }, v.conta) : null)));
  el.addEventListener('keydown', (e) => {
    const passo = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!passo) return;
    const tasti = [...el.children];
    const i = tasti.indexOf(document.activeElement);
    const dopo = tasti[(i + passo + tasti.length) % tasti.length];
    if (dopo) { e.preventDefault(); dopo.focus(); dopo.click(); }
  });
  disegna(attiva);
  return el;
}
// riga di un elenco: inizio (avatar o icona), titolo, sotto (frase), fine (stato), azione (tutta la riga si tocca)
function voceElenco({ titolo, sotto, inizio, fine, azione, freccia = Boolean(azione), etichetta }) {
  const parti = [inizio ? h('span', { class: 'voce-inizio' }, inizio) : null,
    h('span', { class: 'voce-testo' }, h('span', { class: 'voce-titolo' }, titolo), sotto ? h('span', { class: 'voce-sotto' }, sotto) : null),
    fine || freccia ? h('span', { class: 'voce-fine' }, fine, freccia ? icona('chevron-destra', { classe: 'voce-freccia' }) : null) : null];
  return h('li', null, azione
    ? h('button', { type: 'button', class: 'elenco-voce', onclick: azione, 'aria-label': etichetta ?? null }, parti)
    : h('div', { class: 'elenco-voce' }, parti));
}
// stato con icona e parola: badge('ok', 'approvata', 'spunta')
function badge(tipo, testo, nomeIcona) {
  return h('span', { class: `badge ${tipo}` }, nomeIcona ? icona(nomeIcona) : null, testo);
}
function scheletro(righe = 6) {
  return h('div', { class: 'scheletro', 'aria-busy': 'true', 'aria-label': 'Caricamento' }, Array.from({ length: righe }, () => h('div', { class: 'barra-s' })));
}

let timerMsg;
function messaggio(testo, errore = false, durata = 0) {
  const m = $('#messaggio');
  m.replaceChildren(icona(errore ? 'allerta' : 'ok-cerchio'), h('span', null, testo));
  m.className = errore ? 'errore' : ''; m.hidden = false;
  m.setAttribute('role', errore ? 'alert' : 'status');
  // un clic lo toglie subito, senza aspettare
  m.title = 'Clicca per chiudere'; m.onclick = () => { m.hidden = true; };
  clearTimeout(timerMsg); timerMsg = setTimeout(() => { m.hidden = true; }, durata || (errore ? 7000 : 3000));
}
// append che salta null e false (Element.append scriverebbe la parola "null" in pagina)
function aggiungi(el, ...figli) {
  for (const f of figli.flat()) if (f != null && f !== false) el.append(f);
  return el;
}

async function api(metodo, url, corpo, binario) {
  const opz = { method: metodo, headers: {}, credentials: 'same-origin' };
  if (metodo !== 'GET') opz.headers['X-CSRF'] = stato.csrf || '';
  if (binario) { opz.body = corpo; opz.headers['Content-Type'] = 'application/octet-stream'; }
  else if (corpo !== undefined) { opz.body = JSON.stringify(corpo); opz.headers['Content-Type'] = 'application/json'; }
  let r;
  try { r = await fetch(url, opz); } catch {
    // il sito non risponde (spento, riavviato o senza rete): lo dico in italiano
    const e = new Error('Non riesco a raggiungere il sito: controlla che sia acceso e che la connessione funzioni, poi riprova.'); e.codice = 'RETE'; throw e;
  }
  if (r.headers.get('content-type')?.includes('spreadsheetml')) return r.blob();
  const dati = await r.json().catch(() => ({}));
  if (!r.ok) {
    // sessione chiusa dal server (inattività o scaduta): torno all'accesso invece di far apparire errori dappertutto
    if (dati.errore === 'NON_AUTENTICATO' && stato.csrf) sessioneScaduta();
    const e = new Error(dati.messaggio || 'Errore'); e.codice = dati.errore; e.dati = dati; e.stato = r.status; throw e;
  }
  return dati;
}
function sessioneScaduta() {
  stato.csrf = null; stato.io = null;
  clearInterval(timerRichieste);
  clearInterval(timerNotifiche);
  stato.notifiche = [];
  document.title = 'Turni ufficio';
  stato.nonSalvato = null;
  document.querySelector('.avviso-flottante')?.remove();
  // le finestre aperte resterebbero sopra la schermata di accesso
  codaModali.length = 0;
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  schermataAccesso();
  messaggio('La sessione è scaduta per inattività: accedi di nuovo', true, 9000);
}
// se la sessione è chiusa ci pensa già sessioneScaduta(), qui non aggiungo un secondo messaggio
// quando il sito dice «troppe richieste» il messaggio resta più a lungo: dice cosa non è stato fatto e quanto aspettare
const prova = async (fn) => { try { return await fn(); } catch (e) { if (e.codice !== 'NON_AUTENTICATO') messaggio(e.message, true, e.stato === 429 ? 12000 : 0); return undefined; } };

// finestre (prompt, confirm e alert non vanno nei browser incorporati, quindi faccio da me)
// una sola finestra modale alla volta: se ce n'è già una aperta la nuova aspetta il suo turno
// (prima potevano sovrapporsi, per esempio «Esito dell'inserimento» sopra «Annulli l'assenza?»)
const codaModali = [];
function mostraModale(d) {
  // ogni finestra ha il tasto per chiuderla; lo metto in fondo così il primo campo resta il primo a ricevere il cursore
  if (!d.querySelector(':scope > .finestra-chiudi')) d.append(h('button', { type: 'button', class: 'finestra-chiudi', 'aria-label': 'Chiudi', title: 'Chiudi', onclick: () => d.close() }, icona('chiudi')));
  document.body.append(d);
  d.addEventListener('close', prossimaModale);
  if (document.querySelector('dialog[open]') || codaModali.length) codaModali.push(d); else d.showModal();
}
function prossimaModale() {
  while (codaModali.length) {
    const n = codaModali.shift();
    if (n.isConnected) { n.showModal(); return; }
  }
}
// un tocco sullo sfondo scuro chiude la finestra (solo dove non si perde niente: fogli e menu)
function chiudiConSfondo(d) {
  d.addEventListener('click', (e) => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
}

// avviso che non blocca niente: sta in alto a destra finché non lo chiudi o premi un pulsante.
// Si usa per i suggerimenti ("Decidi ora"), dove una finestra che copre la pagina intercetterebbe i clic
function avvisoFlottante({ titolo, testo, bottoni = [] }) {
  document.querySelector('.avviso-flottante')?.remove();
  const el = h('div', { class: 'avviso-flottante no-stampa', role: 'status' },
    h('strong', null, titolo), testo ? h('p', null, testo) : null,
    h('div', { class: 'riga' }, bottoni.map((b) => h('button', { class: b.primario ? 'primario' : '', onclick: () => { el.remove(); b.azione?.(); } }, b.testo))),
    h('button', { class: 'chiudi-avviso', 'aria-label': 'Chiudi l\'avviso', title: 'Chiudi', onclick: () => el.remove() }, icona('chiudi')));
  document.body.append(el);
  setTimeout(() => el.remove(), 40000);
  return el;
}

function dialogo(titolo, ...contenuto) {
  const d = h('dialog', null, h('h3', null, titolo), ...contenuto);
  d.addEventListener('close', () => d.remove());
  mostraModale(d);
  return d;
}
function chiedi(testo) {
  return new Promise((risolvi) => {
    const inp = h('input', { required: true, autocomplete: 'off', 'aria-label': testo });
    const d = h('dialog', null, h('form', { method: 'dialog', onsubmit: (ev) => { ev.preventDefault(); risolvi(inp.value.trim() || null); d.close(); } },
      h('h3', null, testo), inp,
      h('div', { class: 'riga' }, h('button', { class: 'primario' }, 'OK'), h('button', { type: 'button', onclick: () => d.close() }, 'Annulla'))));
    d.addEventListener('close', () => { risolvi(null); d.remove(); });
    mostraModale(d); inp.focus();
  });
}
// conferma('Annulli l\'assenza?') -> true/false. Con { ok: 'Annulla l\'assenza', pericolo: true } il tasto dice cosa succede
function conferma(testo, { titolo, ok = 'Continua', annulla = 'Annulla', pericolo = false } = {}) {
  return new Promise((risolvi) => {
    const d = h('dialog', { class: 'conferma' }, titolo ? h('h3', null, titolo) : null, h('p', null, testo),
      h('div', { class: 'riga' }, h('button', { class: pericolo ? 'pericolo' : 'primario', onclick: () => { risolvi(true); d.close(); } }, ok), h('button', { onclick: () => d.close() }, annulla)));
    d.addEventListener('close', () => { risolvi(false); d.remove(); });
    mostraModale(d);
  });
}
// foglio di azioni («Altro», menu di una riga): sul telefono sale dal basso, sul computer è una piccola finestra.
// voci = [{ testo, icona, azione, pericolo, conta, attiva, file: { accept, onchange } }] oppure un nodo qualunque; null = separatore
function menuAzioni(titolo, voci, { sotto } = {}) {
  const gruppi = [[]];
  for (const v of voci) { if (v === null) gruppi.push([]); else gruppi[gruppi.length - 1].push(v); }
  const d = h('dialog', { class: 'foglio' });
  const voce = (v) => {
    if (v.nodeType) return v;
    if (v.file) {
      return h('label', { class: 'foglio-voce' }, icona(v.icona ?? 'carica'), h('span', null, v.testo),
        h('input', { type: 'file', accept: v.file.accept, onchange: (e) => { d.close(); v.file.onchange(e); } }));
    }
    return h('button', { type: 'button', class: `foglio-voce${v.pericolo ? ' voce-pericolo' : ''}`, disabled: v.disabilitato ?? false, 'aria-current': v.attiva ? 'page' : null,
      onclick: () => { d.close(); v.azione?.(); } }, icona(v.icona ?? 'chevron-destra'), h('span', null, v.testo), v.conta ? h('span', { class: 'conta' }, v.conta) : null);
  };
  d.append(h('h3', null, titolo), sotto ? h('p', { class: 'foglio-sotto' }, sotto) : null,
    ...gruppi.filter((g) => g.length).map((g) => h('div', { class: 'foglio-gruppo' }, g.map(voce))));
  d.addEventListener('close', () => d.remove());
  chiudiConSfondo(d);
  mostraModale(d);
  return d;
}
async function copia(testo) {
  try { await navigator.clipboard.writeText(testo); return true; } catch { /* browser incorporato: si prova il metodo alternativo */ }
  const t = h('textarea', { readonly: true, class: 'nascosta' }, testo);
  document.body.append(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  t.remove();
  return ok;
}
// righe = [nome, codiceUtente, codiceInvito]
function messaggioCredenziali([nome, login, invito]) {
  const sito = location.origin;
  return [`Ciao ${nome},`, 'ecco i dati per accedere a Turni ufficio:', '',
    `Sito: ${sito}`, `Codice utente: ${login}`, `Codice di invito (monouso, valido 7 giorni): ${invito}`, '',
    `Link diretto alla registrazione: ${sito}/?invito=${invito}`,
    'Oppure: apri il sito, clicca "Ho un codice di invito", incolla il codice e scegli una password (almeno 12 caratteri, con maiuscole, minuscole e numeri).'].join('\n');
}
function mostraCodici(righe) {
  const tutto = righe.map(messaggioCredenziali).join('\n\n----------\n\n');
  const area = h('textarea', { readonly: true, rows: 9, class: 'mono', 'aria-label': 'Credenziali da copiare' }, tutto);
  const prova = async (testo, cosa) => { if (await copia(testo)) messaggio(`${cosa} copiato negli appunti`); else { area.focus(); area.select(); messaggio('Copia automatica non disponibile: il testo è selezionato, premi Ctrl+C', true); } };
  const d = dialogo('Credenziali di accesso',
    h('p', null, 'Il codice di invito vale 7 giorni, è monouso e non verrà più mostrato. Copia il messaggio e invialo all\'operatore.'),
    h('table', { class: 'dati' }, h('tbody', null, righe.map((r) => h('tr', null, h('td', null, r[0]), h('td', null, h('code', null, r[1])), h('td', null, h('code', null, r[2])),
      h('td', null, h('button', { onclick: () => prova(messaggioCredenziali(r), 'Messaggio') }, icona('copia'), 'Copia')))))),
    h('label', null, 'Messaggio pronto da incollare'), area,
    h('div', { class: 'riga' },
      h('button', { class: 'primario', onclick: () => prova(tutto, righe.length > 1 ? 'Tutto il testo' : 'Messaggio') }, icona('copia'), righe.length > 1 ? 'Copia tutti i messaggi' : 'Copia messaggio'),
      h('button', { onclick: () => prova(righe.map((r) => r[2]).join('\n'), righe.length > 1 ? 'Codici' : 'Codice') }, righe.length > 1 ? 'Copia solo i codici' : 'Copia solo il codice'),
      h('button', { onclick: () => d.close() }, 'Chiudi')));
}

// struttura: guscio, ricerca, tabelle, pannello laterale
function chrome(acceso, operatore = false) {
  document.body.classList.toggle('autenticato', acceso);
  document.body.classList.toggle('operatore', operatore);
  if (!acceso) { chiudiCassetto(); document.body.classList.remove('menu-aperto'); }
}
function apriCassetto(titolo, ...contenuto) {
  const c = $('#cassetto');
  c.replaceChildren(h('div', { class: 'testa' }, h('span', null, titolo),
    h('button', { type: 'button', class: 'solo-icona discreto', onclick: chiudiCassetto, 'aria-label': 'Chiudi pannello', title: 'Chiudi' }, icona('chiudi'))),
  h('div', { class: 'corpo-cassetto' }, ...contenuto));
  c.hidden = false;
}
function chiudiCassetto() {
  $('#cassetto').hidden = true;
  document.querySelectorAll('tr.scelta').forEach((r) => r.classList.remove('scelta'));
}
function applicaRicerca() {
  const q = $('#cerca').value.trim().toLowerCase();
  for (const r of document.querySelectorAll('#app table.dati tbody tr')) r.hidden = r.dataset.nascosto === '1' || (Boolean(q) && !r.textContent.toLowerCase().includes(q));
  stato.dopoRicerca?.();
}
function ordinabile(tab) {
  const ths = [...tab.tHead.rows[0].cells];
  ths.forEach((th, i) => {
    if (th.dataset.nosort !== undefined) return;
    th.classList.add('ord');
    th.addEventListener('click', () => {
      const dir = th.dataset.dir === 'asc' ? 'desc' : 'asc';
      ths.forEach((x) => { delete x.dataset.dir; });
      th.dataset.dir = dir;
      const val = (r) => r.cells[i]?.dataset.v ?? r.cells[i]?.textContent.trim() ?? '';
      const num = (s) => /^-?\d+([.,]\d+)?$/.test(s);
      const righe = [...tab.tBodies[0].rows].sort((a, b) => {
        const x = val(a), y = val(b);
        const r = num(x) && num(y) ? parseFloat(x.replace(',', '.')) - parseFloat(y.replace(',', '.')) : x.localeCompare(y, 'it');
        return dir === 'asc' ? r : -r;
      });
      tab.tBodies[0].append(...righe);
    });
  });
  return tab;
}
// intestazioni: testo oppure { t, num, nosort, cls, telefono: 'titolo' | 'nascondi' }
// con { schede: true } la tabella sul telefono diventa da sola un elenco di schede (ogni cella ha la sua etichetta)
function tabella(intestazioni, righe, vuoto = 'Nessun dato da mostrare.', { schede = false } = {}) {
  const vuota = !righe.length;
  if (vuota) righe = [h('tr', { class: 'riga-vuota' }, h('td', { colspan: intestazioni.length }, vuoto))];
  const tab = h('table', { class: schede ? 'dati responsiva' : 'dati' },
    h('thead', null, h('tr', null, intestazioni.map((i) => (typeof i === 'string'
      ? h('th', null, i)
      : h('th', { class: [i.num ? 'num' : '', i.cls || ''].filter(Boolean).join(' '), 'data-nosort': i.nosort ? '' : null, title: i.title ?? null }, i.t))))),
    h('tbody', null, righe));
  if (schede && !vuota) {
    const testo = (i) => (typeof i === 'string' ? i : i.t ?? '');
    const scelto = intestazioni.findIndex((i) => i.telefono === 'titolo');
    const titolo = scelto >= 0 ? scelto : intestazioni.findIndex((i) => testo(i));
    for (const tr of righe) {
      [...tr.cells].forEach((td, i) => {
        const col = intestazioni[i] ?? '';
        td.dataset.label = td.colSpan > 1 ? '' : testo(col);
        if (i === titolo && td.colSpan <= 1) td.dataset.titolo = '';
        if (col.telefono === 'nascondi') td.classList.add('stretta-nascondi');
      });
    }
  }
  return ordinabile(tab);
}

// incarichi lasciati dagli assenti nei prossimi 28 giorni e ancora da decidere (stessa logica delle proposte),
// raggruppati per persona e giorno
async function calcolaAvvisi() {
  const da = oggi();
  const r = await api('GET', `/api/cambiamenti?da=${da}&a=${piu(da, 27)}`).catch(() => null);
  const voci = r?.da_decidere ?? [];
  // mi servono per il messaggio "tutto a posto": giorni di assenza e decisioni già prese
  stato.riepilogoAvvisi = { giorniAssenza: new Set((r?.assenze ?? []).filter((a) => a.stato === 'approvata').map((a) => `${a.operatore_id}|${a.data}`)).size, decise: r?.decise?.length ?? 0 };
  const gruppi = new Map();
  for (const v of voci) {
    const k = `${v.data}|${v.operatore_assente_id}`;
    if (!gruppi.has(k)) gruppi.set(k, { data: v.data, nome: v.assente, assenze: new Set(), incarichi: [] });
    gruppi.get(k).assenze.add(v.tipo_assenza);
    gruppi.get(k).incarichi.push(v);
  }
  return [...gruppi.values()];
}
const descrIncarico = (v) => `${v.tipo}${v.etichetta && v.etichetta !== v.tipo ? ` ${v.etichetta}` : ''}${v.ore ? ` ${numIt(v.ore)} h` : ''}`;
function bloccoAvvisi() {
  const l = stato.avvisi || [];
  if (!l.length) {
    const ri = stato.riepilogoAvvisi || {};
    const a = avviso('ok', null, ri.decise
      ? `Tutto a posto: gli incarichi lasciati dalle assenze delle prossime 4 settimane sono già tutti decisi (${ri.decise} ${ri.decise === 1 ? 'decisione' : 'decisioni'}).`
      : ri.giorniAssenza ? 'Nelle prossime 4 settimane ci sono assenze, ma nessuna lascia incarichi da coprire.'
        : 'Nessuna assenza approvata nelle prossime 4 settimane: niente da coprire.');
    a.classList.add('compatto');
    return a;
  }
  const quando = (d) => (d === oggi() ? 'OGGI' : d === piu(oggi(), 1) ? 'domani' : `${GIORNI[giornoDi(d)].toLowerCase()} ${fmt(d)}`);
  const assenza = (s) => (s.has('GIORNO') || (s.has('M') && s.has('P')) ? 'giorno intero' : s.has('M') ? 'mattina' : 'pomeriggio');
  const mostrate = l.slice(0, 8);
  return h('div', { class: 'allerta' },
    h('div', { class: 'testa-allerta' },
      h('strong', null, `Attenzione: ${l.length} ${l.length === 1 ? 'assenza lascia' : 'assenze lasciano'} incarichi da coprire`),
      h('span', { class: 'aiuto' }, 'L\'avviso sparisce quando decidi chi sostituisce, o di lasciare scoperto, in «Proposte del giorno».')),
    ...mostrate.map((x) => h('div', { class: `voce${x.data <= piu(oggi(), 1) ? ' urgente' : ''}` },
      h('span', null, h('b', null, x.nome), ` non c'è ${quando(x.data)} (${assenza(x.assenze)}) — ha: ${x.incarichi.map((c) => `${descrIncarico(c)} (${c.fascia})`).join(', ')}`),
      h('button', { onclick: () => { stato.dataProposte = x.data; apri('proposte'); } }, 'Decidi', icona('chevron-destra')))),
    l.length > mostrate.length ? h('div', { class: 'aiuto' }, `... e altre ${l.length - mostrate.length}`) : null);
}

const oggi = () => new Date().toLocaleDateString('sv-SE');
function lunedi(iso) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
function piu(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const fmt = (iso) => iso.split('-').reverse().join('/');
const giornoDi = (iso) => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7;
const GIORNI_TUTTI = [...GIORNI, 'Sabato', 'Domenica'];
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const dataLunga = (iso) => `${GIORNI_TUTTI[giornoDi(iso)]} ${Number(iso.slice(8, 10))} ${MESI[Number(iso.slice(5, 7)) - 1]}`;
const dataFrase = (iso) => dataLunga(iso).toLowerCase(); // per le frasi: "martedì 24 novembre"
// data corta con numero e mese ("24 nov") e settimana corta ("23–27 nov", "30 nov – 4 dic")
const MESI_BREVI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const dataBreve = (iso) => `${Number(iso.slice(8, 10))} ${MESI_BREVI[Number(iso.slice(5, 7)) - 1]}`;
const intervalloBreve = (lun) => {
  const fine = piu(lun, 4);
  return lun.slice(5, 7) === fine.slice(5, 7) ? `${Number(lun.slice(8, 10))}–${dataBreve(fine)}` : `${dataBreve(lun)} – ${dataBreve(fine)}`;
};
const quandoTs = (ts) => `${new Date(ts).toLocaleDateString('it-IT')} alle ${new Date(ts).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
const isoValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
// numeri all'italiana, 2,5 (accetto anche 2.5 scritto a mano)
const numIt = (n) => String(n).replace('.', ',');
// (prima mancavano le barre: cambiava "d d" in "d,d" dentro le parole e lasciava 37.5 col punto)
const virgola = (testo) => String(testo).replace(/(\d)\.(\d)/g, '$1,$2');
const leggiNumero = (t) => { const s = String(t).trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN; };
const mezzeOre = (x) => Number.isFinite(x) && Math.abs(Math.round(x * 2) / 2 - x) < 1e-9;
// settimana tipo (1, 2, 3) di una data, partendo dal lunedì della settimana tipo 1
const tipoSettimana = (iso, ancora) => ((((Math.round((Date.parse(lunedi(iso)) - Date.parse(lunedi(ancora))) / 604800000)) % 3) + 3) % 3) + 1;

// giorni di chiusura (feste nazionali e chiusure dell'ufficio): li chiedo al server una volta e li tengo qui
async function caricaChiusure() {
  const l = await api('GET', `/api/chiusure?da=${piu(oggi(), -40)}&a=${piu(oggi(), 360)}`).catch(() => []);
  stato.chiusure = new Map(l.map((x) => [x.data, x]));
}
const chiuso = (iso) => stato.chiusure?.get(iso)?.motivo ?? null;
